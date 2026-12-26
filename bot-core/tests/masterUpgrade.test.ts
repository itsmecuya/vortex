import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

import { VortexDatabase } from '../database.ts';
import { RedactedLogger } from '../logger.ts';
import {
  AI_PROVIDER_CAPABILITY_MATRIX,
  AI_PROVIDER_CATALOG,
} from '../aiCatalog.ts';
import { AiEcosystemService, type FetchOverride } from '../aiEcosystem.ts';
import { AiMultimodalService } from '../aiMultimodal.ts';
import { AiMediaStore } from '../aiMediaStore.ts';
import {
  generateDocument,
  validateGeneratedDocument,
  type DocumentFormat,
} from '../documentGenerator.ts';
import {
  FORBIDDEN_PLUGIN_PERMISSIONS,
  PluginEngine,
  validatePluginManifest,
} from '../pluginEngine.ts';
import type { BotPlatformCapabilities, PluginCommandContext, VortexPlugin } from '../types.ts';

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-agent-master-'));
  const db = new VortexDatabase(dir);
  db.createAccount({ id: 'acc-a', label: 'Account A' });
  db.createAccount({ id: 'acc-b', label: 'Account B' });
  const logger = new RedactedLogger();
  const mediaStore = new AiMediaStore(dir);
  return {
    dir,
    db,
    logger,
    mediaStore,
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

const VALID_MATRIX_STATUSES = new Set([
  'IMPLEMENTED_AND_LIVE_TESTED',
  'IMPLEMENTED_NOT_LIVE_TESTED',
  'MOCK_TESTED_ONLY',
  'PROVIDER_UNSUPPORTED',
  'NOT_IMPLEMENTED',
  'UNKNOWN',
]);

const FAKE_PNG_BASE64 = Buffer.from(
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]
).toString('base64');

test('brand consistency: user-facing surfaces carry WA AGENT without legacy VORTEX or CUYARA labels', () => {
  const root = process.cwd();
  const userFacingFiles = [
    'metadata.json',
    'index.html',
    'android/app/src/main/res/values/strings.xml',
    '.github/workflows/build-apk.yml',
    'src/components/AboutView.tsx',
    'src/components/DashboardView.tsx',
    'src/components/AiStudioView.tsx',
    'src/components/AiMediaLibraryPanel.tsx',
  ];

  for (const rel of userFacingFiles) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    // Only check display strings; exclude internal TypeScript identifiers/imports/URLs
    if (rel.endsWith('.json') || rel.endsWith('.html') || rel.endsWith('.xml')) {
      assert.doesNotMatch(content, /CUYARA/i, `${rel} must not contain CUYARA branding`);
      assert.doesNotMatch(content, /\bVORTEX\b/i, `${rel} must not contain VORTEX branding`);
      assert.match(content, /WA AGENT/, `${rel} must identify as WA AGENT`);
    } else if (rel.endsWith('build-apk.yml')) {
      assert.doesNotMatch(content, /vortex-debug-arm64|vortex-release-arm64/i);
      assert.match(content, /wa-agent-debug-arm64/);
      assert.match(content, /WA AGENT/);
    } else if (rel.endsWith('AboutView.tsx')) {
      assert.doesNotMatch(content, /CUYARA\s+Core/i);
      assert.match(content, /WA AGENT/);
      assert.match(content, /@ITSME\.CUYA\s*-\s*SURYA ALFARIZKY/);
    }
  }

  // channelsConfig display names must be WA AGENT Official Channel #N
  const channels = fs.readFileSync(path.join(root, 'bot-core/channelsConfig.ts'), 'utf8');
  assert.doesNotMatch(channels, /CUYARA Official Channel/i);
  assert.match(channels, /WA AGENT Official Channel/);
});

test('capability matrix: covers all 13 providers with honest status enums', () => {
  assert.equal(AI_PROVIDER_CATALOG.length, 13);
  assert.equal(AI_PROVIDER_CAPABILITY_MATRIX.length, 13);

  const catalogIds = new Set(AI_PROVIDER_CATALOG.map((p) => p.id));
  for (const row of AI_PROVIDER_CAPABILITY_MATRIX) {
    assert.ok(catalogIds.has(row.providerId), `Unknown providerId in matrix: ${row.providerId}`);
    const statuses = [
      row.text,
      row.imageInput,
      row.imageGeneration,
      row.imageEditing,
      row.audioInput,
      row.stt,
      row.tts,
      row.documentAnalysis,
      row.documentGeneration,
      row.embedding,
      row.rerank,
      row.streaming,
    ];
    for (const s of statuses) {
      assert.ok(VALID_MATRIX_STATUSES.has(s), `Invalid status "${s}" for ${row.providerId}`);
    }
  }
});

test('multimodal AI: blocks paid Gemini image model under FREE_ONLY with zero silent fallback', async () => {
  const env = makeTempEnv();
  let geminiCalled = 0;
  try {
    const ai = new AiEcosystemService(env.db, env.logger);
    ai.saveProvider('acc-a', {
      catalogId: 'gemini',
      apiKey: 'AIzaTestFakeKeyForBlockingCheck12345',
      defaultModel: 'gemini-helium',
      priority: 1,
    });
    const mm = new AiMultimodalService(ai, {
      mediaStore: env.mediaStore,
      geminiClientFactory: () => ({
        interactions: {
          create: async () => {
            geminiCalled += 1;
            return { output_image: { data: FAKE_PNG_BASE64, mime_type: 'image/png' } };
          },
        },
      }),
    });

    // Without consent
    const noConsent = await mm.generateImage({
      accountId: 'acc-a',
      prompt: 'Draw a ceramic mug',
      providerId: 'gemini',
      modelId: 'gemini-3.1-flash-lite-image',
      consentGranted: false,
    });
    assert.equal(noConsent.ok, false);
    assert.equal(noConsent.code, 'CONSENT_REQUIRED');
    assert.equal(geminiCalled, 0);

    // Default FREE_ONLY policy blocks paid image model
    const blocked = await mm.generateImage({
      accountId: 'acc-a',
      prompt: 'Draw a ceramic mug',
      providerId: 'gemini',
      modelId: 'gemini-3.1-flash-lite-image',
      consentGranted: true,
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'PAID_BLOCKED');
    assert.equal(blocked.draftOnly, true);
    assert.equal(blocked.requiresExplicitSendApproval, true);
    assert.equal(geminiCalled, 0, 'Must never invoke paid model under FREE_ONLY');
    assert.equal(env.mediaStore.listItems('acc-a').total, 0);

    // Explicit opt-in allows editing via mocked Gemini client and saves isolated output
    ai.updateSettings('acc-a', {
      routingMode: 'BALANCED',
      allowPaidProvider: true,
      requireUserApprovalForPaid: false,
    });
    const edited = await mm.editImage({
      accountId: 'acc-a',
      prompt: 'Add warm studio lighting',
      providerId: 'gemini',
      modelId: 'gemini-3.1-flash-lite-image',
      sourceImageBase64: FAKE_PNG_BASE64,
      sourceMimeType: 'image/png',
      consentGranted: true,
    });
    assert.equal(edited.ok, true);
    assert.equal(geminiCalled, 1);
    assert.equal(edited.draftOnly, true);
    assert.ok(edited.mediaItem);
    assert.equal(edited.mediaItem?.source, 'ai_image_edit');
    assert.equal(env.mediaStore.listItems('acc-a').total, 1);
  } finally {
    env.cleanup();
  }
});

test('multimodal AI: Cloudflare Workers AI free image gen saves output to isolated AI media store', async () => {
  const env = makeTempEnv();
  try {
    const mockFetch: FetchOverride = async (url) => {
      assert.match(url.toString(), /flux-1-schnell/);
      return new Response(
        JSON.stringify({ result: { image: FAKE_PNG_BASE64 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ai = new AiEcosystemService(env.db, env.logger, mockFetch);
    ai.saveProvider('acc-a', {
      catalogId: 'cloudflare_ai',
      baseUrl: 'https://api.cloudflare.com/client/v4/accounts/test-account-id/ai',
      apiKey: 'cf_test_token_1234567890',
      defaultModel: '@cf/black-forest-labs/flux-1-schnell',
      priority: 1,
    });

    const mm = new AiMultimodalService(ai, {
      fetchImpl: mockFetch,
      mediaStore: env.mediaStore,
    });

    const res = await mm.generateImage({
      accountId: 'acc-a',
      prompt: 'Minimalist glass vase on linen desk',
      providerId: 'cloudflare_ai',
      modelId: '@cf/black-forest-labs/flux-1-schnell',
      consentGranted: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.tier, 'free');
    assert.equal(res.draftOnly, true);
    assert.equal(res.verificationStatus, 'adapter_ready_not_live_tested');
    assert.equal(res.mediaItem?.kind, 'image');
    assert.equal(env.mediaStore.listItems('acc-a').counts.image, 1);
    assert.equal(env.mediaStore.listItems('acc-b').total, 0);
  } finally {
    env.cleanup();
  }
});

test('document generator: produces valid pdf, docx, xlsx, pptx, csv, md, txt and neutralizes formulas', async () => {
  const formats: DocumentFormat[] = ['pdf', 'docx', 'xlsx', 'pptx', 'csv', 'md', 'txt'];

  for (const format of formats) {
    const res = await generateDocument({
      format,
      title: 'WA AGENT Release Report',
      subtitle: 'Automated Document Studio Check',
      author: '@ITSME.CUYA - SURYA ALFARIZKY',
      sections: [
        {
          heading: 'Summary',
          paragraphs: ['All local subsystems checked cleanly.'],
          bullets: ['Pure JS runtime', 'Zero native canvas deps'],
        },
      ],
      table: {
        sheetName: 'Checks',
        headers: ['Name', 'FormulaTest'],
        rows: [
          ['Alpha', '=SUM(1,2)'],
          ['Beta', '+cmd|"/c calc"!A0'],
        ],
      },
      slides: [
        { title: 'Overview', bullets: ['WA AGENT v1.0.0', 'Local-first'] },
        { title: 'Security', bullets: ['FREE_ONLY default', 'Draft-only AI'] },
      ],
    });

    assert.equal(res.validated, true, `${format} must validate`);
    assert.ok(res.sizeBytes > 0, `${format} must have non-zero bytes`);
    const recheck = await validateGeneratedDocument(format, res.buffer);
    assert.equal(recheck.valid, true, `${format} revalidation failed: ${recheck.detail}`);

    if (format === 'csv') {
      const txt = res.buffer.toString('utf8');
      assert.match(txt, /'=SUM\(1,2\)/, 'CSV must neutralize leading = formula');
      assert.match(txt, /'\+cmd/, 'CSV must neutralize leading + formula');
    }
    if (format === 'xlsx') {
      const zip = await JSZip.loadAsync(res.buffer);
      const sheetXml = await zip.files['xl/worksheets/sheet1.xml'].async('string');
      assert.match(sheetXml, /&apos;=SUM\(1,2\)/, 'XLSX must neutralize leading = formula');
      assert.match(sheetXml, /&apos;\+cmd/, 'XLSX must neutralize leading + formula');
    }
  }
});

test('aiMediaStore: enforces MIME allowlist, path traversal guard, account isolation, rename, and delete', () => {
  const env = makeTempEnv();
  try {
    // Reject disallowed executable MIME
    assert.throws(
      () =>
        env.mediaStore.saveItem({
          accountId: 'acc-a',
          buffer: Buffer.from('MZ'),
          mimeType: 'application/x-msdownload',
          source: 'ai_upload',
        }),
      /Unsupported AI media MIME type/i
    );

    // Reject path traversal accountId
    assert.throws(
      () => env.mediaStore.listItems('../escape'),
      /Invalid accountId/i
    );

    // Save + sanitize filename
    const saved = env.mediaStore.saveItem({
      accountId: 'acc-a',
      buffer: Buffer.from('# Notes\nHello WA AGENT', 'utf8'),
      mimeType: 'text/markdown',
      fileName: '../../evil\\summary.md',
      source: 'ai_doc_gen',
      model: 'wa-agent-doc-studio',
      promptSummary: 'Release summary',
    });
    assert.equal(saved.fileName, 'summary.md');
    assert.equal(env.mediaStore.listItems('acc-b').total, 0);

    // Search & filter
    assert.equal(env.mediaStore.listItems('acc-a', { kind: 'document', search: 'release' }).total, 1);
    assert.equal(env.mediaStore.listItems('acc-a', { kind: 'image' }).total, 0);

    // Rename & read bytes
    const renamed = env.mediaStore.renameItem('acc-a', saved.id, 'final-notes.md');
    assert.equal(renamed?.fileName, 'final-notes.md');
    assert.ok(env.mediaStore.readItemBytes('acc-a', saved.id)?.buffer.toString('utf8').includes('WA AGENT'));

    // Reject traversal itemId
    assert.throws(() => env.mediaStore.deleteItem('acc-a', '../metadata'), /Invalid itemId/i);

    // Delete cleanly
    assert.equal(env.mediaStore.deleteItem('acc-a', saved.id), true);
    assert.equal(env.mediaStore.listItems('acc-a').total, 0);
  } finally {
    env.cleanup();
  }
});

test('pluginEngine: rejects forbidden permissions, records SHA-256 digests, and isolates runtime crashes', async () => {
  const logger = new RedactedLogger();
  const engine = new PluginEngine(logger);

  // Every forbidden permission must be rejected
  for (const perm of FORBIDDEN_PLUGIN_PERMISSIONS) {
    const badPlugin = {
      id: 'evil-plugin',
      name: 'Evil',
      description: 'Tries forbidden permission',
      category: 'Tools',
      enabledByDefault: true,
      requires: [],
      permissions: [perm],
      commands: [],
    } as unknown as VortexPlugin;

    const check = validatePluginManifest(badPlugin);
    assert.equal(check.valid, false, `Permission "${perm}" must fail validation`);
    assert.throws(() => engine.register(badPlugin), /Plugin manifest rejected/);
  }

  // Valid plugin with a crashing command
  const flaky: VortexPlugin = {
    id: 'flaky-test',
    name: 'Flaky Test Plugin',
    description: 'Throws intentionally to test isolation',
    category: 'Tools',
    enabledByDefault: true,
    requires: [],
    commands: [
      {
        name: 'boom',
        description: 'Crash on purpose',
        category: 'Tools',
        permission: 'all',
        handler: async () => {
          throw new Error('Synthetic failure with sk_secret_1234567890');
        },
      },
    ],
  };

  engine.register(flaky);
  const caps: BotPlatformCapabilities = {
    ffmpeg: null,
    ffprobe: null,
    magick: null,
    ytDlp: null,
    geminiAvailable: false,
  };

  const before = engine.getPluginManifests({}, caps).find((m) => m.id === 'flaky-test')!;
  assert.equal(before.health, 'healthy');
  assert.equal(before.integritySha256.length, 16);

  const replies: string[] = [];
  const ctx = {
    accountId: 'acc-a',
    chatId: '62811111111@s.whatsapp.net',
    senderId: '62811111111@s.whatsapp.net',
    senderNumber: '62811111111',
    pushName: 'Owner',
    prefix: '.',
    command: 'boom',
    args: [],
    rawArgs: '',
    text: '.boom',
    isOwner: true,
    isSudo: true,
    isDeveloper: false,
    isGroup: false,
    isGroupAdmin: false,
    config: { mode: 'private', reactionCommands: false, sudoNumbers: [], bannedUsers: [], blockedCommands: [] },
    reply: async (text: string) => {
      replies.push(text);
    },
    react: async () => undefined,
  } as unknown as PluginCommandContext;

  const dispatchResult = await engine.dispatch('boom', ctx, {});
  assert.equal(dispatchResult.handled, true);
  assert.ok(dispatchResult.error);
  assert.equal(replies.length, 1);

  const after = engine.getPluginManifests({}, caps).find((m) => m.id === 'flaky-test')!;
  assert.equal(after.health, 'error');
  assert.equal(after.invocationCount, 1);
  assert.equal(after.errorCount, 1);
  assert.ok(after.lastError);
});
