import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { VortexDatabase } from '../database.ts';
import { RedactedLogger } from '../logger.ts';
import { AiEcosystemService, type FetchOverride } from '../aiEcosystem.ts';
import { AiCredentialManager } from '../aiCredentialManager.ts';
import {
  classifyTaskComplexity,
  compressContext,
  TokenOptimizer,
} from '../tokenOptimizer.ts';
import {
  detectConflicts,
  FORBIDDEN_AGENT_PERMISSIONS,
  MultiAgentOrchestrator,
} from '../multiAgentOrchestrator.ts';
import { MCP_PREPARED_CONNECTORS, McpEcosystemService } from '../mcpEcosystem.ts';
import {
  classifyExecError,
  cleanupPartialArtifacts,
  inspectBinary,
  MediaExecError,
  resolveYtDlpInvocation,
  runMediaCommand,
  verifyMediaFile,
} from '../mediaExecEngine.ts';
import { classifyYtDlpError } from '../plugins/ytdlpHelper.ts';

function makeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-agent-cont-'));
  const db = new VortexDatabase(dir);
  db.createAccount({ id: 'acc-1', label: 'Account 1' });
  db.createAccount({ id: 'acc-2', label: 'Account 2' });
  const logger = new RedactedLogger();
  return {
    dir,
    db,
    logger,
    cleanup() {
      try {
        db.close();
      } catch {
        // ignore
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('mediaExecEngine: inspects real bin/yt-dlp python zipapp and falls back to python3 on noexec/missing +x', () => {
  const realYtDlp = path.resolve(process.cwd(), 'bin', 'yt-dlp');
  assert.ok(fs.existsSync(realYtDlp), 'bin/yt-dlp must exist');
  const info = inspectBinary(realYtDlp);
  assert.equal(info.kind, 'python_zipapp');
  assert.equal(info.archCompatible, true);

  // Simulated noexec filesystem must NOT fail with EACCES — uses python3 interpreter fallback!
  const noExecRes = resolveYtDlpInvocation(null, {
    overridePath: realYtDlp,
    simulateNoExec: true,
  });
  assert.equal(noExecRes.ok, true);
  assert.equal(noExecRes.mode, 'python_interpreter');
  assert.match(path.basename(noExecRes.command), /python/i);
  assert.deepEqual(noExecRes.prefixArgs, [realYtDlp]);
});

test('mediaExecEngine: handles EACCES, ENOENT, ARCH_MISMATCH, MISSING_INTERPRETER, TIMEOUT, CANCELLED, and cleanup', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-agent-med-'));
  try {
    // 1. Non-executable native ELF x86_64 binary -> EACCES
    const elfX64 = path.join(tmp, 'fake-x64');
    const hdr = Buffer.alloc(64);
    hdr[0] = 0x7f; hdr[1] = 0x45; hdr[2] = 0x4c; hdr[3] = 0x46;
    hdr.writeUInt16LE(62, 18); // EM_X86_64
    fs.writeFileSync(elfX64, hdr, { mode: 0o644 });
    const eaccesRes = resolveYtDlpInvocation(null, { overridePath: elfX64, hostArch: 'x64', strictOverride: true });
    assert.equal(eaccesRes.ok, false);
    assert.equal(eaccesRes.errorCode, 'EACCES');

    // 2. Architecture mismatch (ELF ARM64 on x64 host) -> ARCH_MISMATCH
    const elfArm = path.join(tmp, 'fake-arm64');
    const hdrArm = Buffer.alloc(64);
    hdrArm[0] = 0x7f; hdrArm[1] = 0x45; hdrArm[2] = 0x4c; hdrArm[3] = 0x46;
    hdrArm.writeUInt16LE(183, 18); // EM_AARCH64
    fs.writeFileSync(elfArm, hdrArm, { mode: 0o755 });
    const archRes = resolveYtDlpInvocation(null, { overridePath: elfArm, hostArch: 'x64', strictOverride: true });
    assert.equal(archRes.ok, false);
    assert.equal(archRes.errorCode, 'ARCH_MISMATCH');

    // 3. classifyExecError + classifyYtDlpError
    const errEacces = classifyExecError(Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }), 'yt-dlp');
    assert.equal(errEacces.code, 'EACCES');
    assert.equal(classifyYtDlpError(errEacces).category, 'EACCES');

    const errEnoent = classifyExecError(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }), 'ffmpeg');
    assert.equal(errEnoent.code, 'FFMPEG_MISSING');
    assert.equal(classifyYtDlpError(errEnoent).category, 'FFMPEG_MISSING');

    const errTimeout = classifyExecError(Object.assign(new Error('timed out'), { killed: true }), 'yt-dlp');
    assert.equal(errTimeout.code, 'TIMEOUT');

    // 4. Mocked successful download + retry + cancellation
    let calls = 0;
    const okRes = await runMediaCommand('mock-yt-dlp', ['--version'], {
      retries: 1,
      retryDelayMs: 10,
      execImpl: async () => {
        calls += 1;
        if (calls === 1) throw new Error('temporary network glitch');
        return { stdout: '2026.12.12\n', stderr: '' };
      },
    });
    assert.equal(okRes.attempts, 2);
    assert.match(okRes.stdout, /2026\.12\.12/);

    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () => runMediaCommand('mock-yt-dlp', ['--version'], { signal: ac.signal }),
      (e: unknown) => e instanceof MediaExecError && e.code === 'CANCELLED'
    );

    // 5. Partial artifact cleanup & file integrity check
    fs.writeFileSync(path.join(tmp, 'clip.mp4.part'), 'partial');
    fs.writeFileSync(path.join(tmp, 'clip.ytdl'), '{}');
    fs.writeFileSync(path.join(tmp, 'empty.mp4'), '');
    fs.writeFileSync(path.join(tmp, 'ok.mp4'), 'VALID_MP4_BYTES');
    assert.equal(cleanupPartialArtifacts(tmp), 2);
    assert.equal(verifyMediaFile(path.join(tmp, 'empty.mp4')).ok, false);
    assert.equal(verifyMediaFile(path.join(tmp, 'ok.mp4')).ok, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('multi API key manager: unlimited encrypted credentials, masking, isolation, cooldown, policy block, and legacy compat', () => {
  const env = makeEnv();
  try {
    const cm = new AiCredentialManager(env.db);

    // Legacy single key compatibility
    env.db.upsertAiProvider({
      id: 'groq',
      accountId: 'acc-1',
      catalogId: 'groq',
      displayName: 'Groq',
      adapter: 'openai_compat',
      baseUrl: 'https://api.groq.com/openai/v1',
      authHeader: 'Authorization',
      defaultModel: 'llama-3.3-70b-versatile',
      customModels: [],
      apiKey: 'gsk_legacy_key_9999999999',
      keyMasked: 'gsk_...9999',
      enabled: true,
      priority: 1,
      tierOverride: null,
      allowLocal: false,
      status: 'CONFIGURED',
    });
    const legacySel = cm.selectCredential('acc-1', 'groq');
    assert.equal(legacySel.credential?.source, 'legacy_provider');
    assert.equal(legacySel.secret, 'gsk_legacy_key_9999999999');

    // Add 4 separate credentials for gemini (no arbitrary cap)
    const ids: string[] = [];
    for (let i = 1; i <= 4; i++) {
      const rec = cm.addCredential({
        accountId: 'acc-1',
        providerId: 'gemini',
        label: `Gemini Key ${i}`,
        secret: `AIzaFakeSecretKeyNumber${i}XYZ`,
        priority: i * 10,
      });
      ids.push(rec.id);
      assert.doesNotMatch(JSON.stringify(rec), /AIzaFakeSecretKeyNumber/, 'Masked DTO must never leak secret');
    }

    // Account isolation
    assert.equal(cm.listCredentials('acc-1', 'gemini').length, 4);
    assert.equal(cm.listCredentials('acc-2', 'gemini').length, 0);

    // Secret stored encrypted in SQLite
    const rawRow = env.db.getRawDb().prepare('SELECT encrypted_secret FROM ai_credentials WHERE id = ?').get(ids[0]) as { encrypted_secret: string };
    assert.doesNotMatch(rawRow.encrypted_secret, /AIzaFakeSecretKeyNumber/);

    // First priority selected
    assert.equal(cm.selectCredential('acc-1', 'gemini').credential?.id, ids[0]);

    // Put key 1 in cooldown -> picks key 2
    cm.recordOutcome('acc-1', ids[0], { ok: false, healthStatus: 'RATE_LIMITED', cooldownMs: 60_000 });
    assert.equal(cm.selectCredential('acc-1', 'gemini').credential?.id, ids[1]);

    // If all remaining keys are POLICY_BLOCKED -> refuses rotation honestly
    for (const id of ids) {
      cm.recordOutcome('acc-1', id, { ok: false, healthStatus: 'POLICY_BLOCKED' });
    }
    const blocked = cm.selectCredential('acc-1', 'gemini');
    assert.equal(blocked.credential, null);
    assert.equal(blocked.blockedReason, 'POLICY_BLOCKED');

    // Safe delete
    assert.equal(cm.deleteCredential('acc-1', ids[3]), true);
    assert.equal(cm.listCredentials('acc-1', 'gemini').length, 3);
  } finally {
    env.cleanup();
  }
});

test('tokenOptimizer & multiAgentOrchestrator: classification, compression, caching, permissions, conflicts, and consensus', async () => {
  const env = makeEnv();
  let callCount = 0;
  try {
    const mockFetch: FetchOverride = async (_url, init) => {
      callCount += 1;
      const bodyStr = String(init.body ?? '');
      const text = bodyStr.includes('Analyst Agent')
        ? 'I recommend you avoid this approach; it is unsafe and unsupported.'
        : 'I recommend we proceed; this approach is safe and supported.';
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: text } }],
          usage: { prompt_tokens: 20, completion_tokens: 15 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ai = new AiEcosystemService(env.db, env.logger, mockFetch);
    ai.saveProvider('acc-1', {
      catalogId: 'groq',
      apiKey: 'gsk_orch_test_1234567890',
      defaultModel: 'llama-3.3-70b-versatile',
      priority: 1,
    });

    const opt = new TokenOptimizer(env.db);
    assert.equal(classifyTaskComplexity('What is 2+2?').complexity, 'simple');
    assert.equal(
      classifyTaskComplexity('Perform a comprehensive security review and architecture trade-off audit comparing multi-agent consensus strategies and root cause mitigations? What are the risks? What is the plan?').complexity,
      'complex'
    );

    const history = Array.from({ length: 20 }, (_, i) => ({
      role: 'user' as const,
      content: i === 3 ? 'Important note about sqlite backup strategy' : `Unrelated chatter message number ${i} `.repeat(15),
    }));
    const comp = compressContext(history, 'Explain the sqlite backup strategy', 200);
    assert.ok(comp.finalTokens <= comp.originalTokens);

    const orch = new MultiAgentOrchestrator(env.db, ai, opt);
    const defaults = orch.ensureDefaultAgents('acc-1');
    assert.equal(defaults.length, 7);

    // Forbidden agent permissions rejected
    for (const perm of FORBIDDEN_AGENT_PERMISSIONS) {
      assert.throws(
        () => orch.saveAgent('acc-1', { name: 'Bad', role: 'specialist', permissions: [perm] }),
        /forbidden/i
      );
    }

    // Conflict detector surfaces disagreement honestly
    const conflicts = detectConflicts([
      { agentId: '1', agentName: 'Research Agent', role: 'research', providerId: 'groq', modelId: 'm', ok: true, output: 'Yes, safe to proceed.', estimatedTokens: 10, latencyMs: 5 },
      { agentId: '2', agentName: 'Analyst Agent', role: 'analyst', providerId: 'groq', modelId: 'm', ok: true, output: 'Avoid this, unsafe and do not proceed.', estimatedTokens: 10, latencyMs: 5 },
    ]);
    assert.equal(conflicts.length, 1);

    // CONSENSUS mode invokes multiple agents and returns draftOnly=true
    const res1 = await orch.execute({
      accountId: 'acc-1',
      prompt: 'Audit and compare our caching strategy?',
      mode: 'CONSENSUS',
      consentGranted: true,
    });
    assert.equal(res1.draftOnly, true);
    assert.equal(res1.requiresExplicitSendApproval, true);
    assert.ok(res1.agentsInvoked.length >= 3);
    assert.ok(res1.conflicts.length >= 1, 'Conflicting agent stances must be surfaced');
    const callsAfterFirst = callCount;

    // Second identical run hits SQLite cache with ZERO extra API calls!
    const res2 = await orch.execute({
      accountId: 'acc-1',
      prompt: 'Audit and compare our caching strategy?',
      mode: 'CONSENSUS',
      consentGranted: true,
    });
    assert.equal(res2.cacheHit, true);
    assert.equal(callCount, callsAfterFirst);
    assert.ok(opt.getAnalytics('acc-1').totalCacheHits >= 1);
  } finally {
    env.cleanup();
  }
});

test('mcpEcosystem: handshake, discovery, approval gate, SSRF block, restricted stdio, permission ceiling, and manifests', async () => {
  const env = makeEnv();
  try {
    const mockFetch: FetchOverride = async (_url, init) => {
      const body = JSON.parse(String(init.body ?? '{}')) as { method?: string };
      if (body.method === 'initialize') {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: '1', result: { protocolVersion: '2025-03-26' } }), { status: 200 });
      }
      if (body.method === 'tools/list') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: '2',
            result: { tools: [{ name: 'search_docs', description: 'Search docs', inputSchema: { type: 'object' } }] },
          }),
          { status: 200 }
        );
      }
      if (body.method === 'tools/call') {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: '3', result: { items: ['doc-1'] } }), { status: 200 });
      }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: '4', result: {} }), { status: 200 });
    };

    const mcp = new McpEcosystemService(env.db, mockFetch);

    // All 9 prepared connectors honestly labeled manifest_ready
    assert.equal(MCP_PREPARED_CONNECTORS.length, 9);
    assert.ok(MCP_PREPARED_CONNECTORS.every((c) => c.status === 'manifest_ready'));

    // SSRF / non-HTTPS endpoint blocked
    assert.throws(
      () => mcp.addServer('acc-1', { name: 'Internal', transport: 'streamable_http', endpointOrCmd: 'http://127.0.0.1:9999/mcp' }),
      /SSRF|URL/i
    );

    // Valid Streamable HTTP server starts unapproved
    const srv = mcp.addServer('acc-1', {
      name: 'Docs MCP',
      transport: 'streamable_http',
      endpointOrCmd: 'https://mcp.example.com/rpc',
      riskLevel: 'high',
    });
    assert.equal(srv.approved, false);
    assert.equal(srv.status, 'APPROVAL_REQUIRED');
    assert.throws(() => mcp.setServerEnabled('acc-1', srv.id, true), /approved/i);

    // Approve + enable + connect + discover tools
    mcp.approveServer('acc-1', srv.id, true, 'Owner approved');
    mcp.setServerEnabled('acc-1', srv.id, true);
    const disc = await mcp.connectAndDiscover('acc-1', srv.id);
    assert.equal(disc.server.status, 'CONNECTED');
    assert.equal(disc.tools.length, 1);
    assert.equal(disc.tools[0].name, 'search_docs');

    // Permission ceiling: caller without document_analysis is BLOCKED
    const denied = await mcp.invokeTool({
      accountId: 'acc-1',
      serverId: srv.id,
      toolName: 'search_docs',
      args: { q: 'wa' },
      agentPermissions: ['read_only_research'],
    });
    assert.equal(denied.ok, false);
    assert.match(denied.error ?? '', /Permission denied/i);

    // Caller with required permission succeeds & writes execution log
    const allowed = await mcp.invokeTool({
      accountId: 'acc-1',
      serverId: srv.id,
      toolName: 'search_docs',
      args: { q: 'wa' },
      agentPermissions: ['document_analysis'],
    });
    assert.equal(allowed.ok, true);
    assert.equal(mcp.listExecutionLogs('acc-1').length, 2);

    // stdio transport stays restricted in Preview/Android
    const stdioSrv = mcp.addServer('acc-1', {
      name: 'Local Shell',
      transport: 'stdio',
      endpointOrCmd: '/bin/sh',
    });
    mcp.approveServer('acc-1', stdioSrv.id, true);
    const stdioRes = await mcp.connectAndDiscover('acc-1', stdioSrv.id);
    assert.equal(stdioRes.server.status, 'RESTRICTED');
    assert.equal(stdioRes.tools.length, 0);
  } finally {
    env.cleanup();
  }
});
