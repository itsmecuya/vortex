import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  AI_PROVIDER_CATALOG,
  AiEcosystemService,
  AiSpecializedService,
  VortexDatabase,
  RedactedLogger,
  maskSecretKey,
  redactPiiForAi,
  redactSecrets,
  sanitizeAuthHeaderName,
  validateAiBaseUrl,
  type FetchOverride,
  type GeminiClientLike,
} from '../index.ts';

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-ai-eco-'));
  const db = new VortexDatabase(dir);
  const logger = new RedactedLogger();
  db.createAccount({ id: 'acc-a', label: 'Account A' });
  db.createAccount({ id: 'acc-b', label: 'Account B' });
  return {
    dir,
    db,
    logger,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function makeResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

test('aiCatalog: no deprecated Gemini models, trial credits separated from free tier', () => {
  const gemini = AI_PROVIDER_CATALOG.find((p) => p.id === 'gemini');
  assert.ok(gemini);
  const ids = gemini.models.map((m) => m.id);
  for (const banned of ['gemini-1.5-flash', 'gemini-1.5-pro', 'gemini-pro', 'gemini-2.0-flash', 'gemini-2.0-pro']) {
    assert.equal(ids.includes(banned), false, `Deprecated model ${banned} must not be present`);
  }
  const neon = gemini.models.find((m) => m.id === 'gemini-4-neon');
  assert.equal(neon?.tier, 'paid');

  const cohere = AI_PROVIDER_CATALOG.find((p) => p.id === 'cohere');
  assert.equal(cohere?.freeTierStatus, 'trial_credit');
  const groq = AI_PROVIDER_CATALOG.find((p) => p.id === 'groq');
  assert.equal(groq?.freeTierStatus, 'free_tier');
  const ollama = AI_PROVIDER_CATALOG.find((p) => p.id === 'ollama');
  assert.equal(ollama?.freeTierStatus, 'local_free');
});

test('aiSecurity: SSRF protection, local opt-in, auth header allowlist, key masking, and log redaction', () => {
  // Remote HTTPS allowed
  assert.equal(validateAiBaseUrl('https://api.groq.com/openai/v1').ok, true);
  // Remote HTTP rejected
  assert.equal(validateAiBaseUrl('http://api.groq.com/openai/v1').ok, false);
  // Loopback blocked without allowLocal
  assert.equal(validateAiBaseUrl('http://127.0.0.1:11434').ok, false);
  assert.equal(validateAiBaseUrl('http://localhost:11434').ok, false);
  // Loopback allowed ONLY with allowLocal: true
  assert.equal(validateAiBaseUrl('http://127.0.0.1:11434', { allowLocal: true }).ok, true);
  assert.equal(validateAiBaseUrl('http://[::1]:11434', { allowLocal: true }).ok, true);
  // Private, link-local, metadata ALWAYS blocked even with allowLocal: true
  for (const bad of [
    'http://169.254.169.254/latest/meta-data',
    'https://10.0.0.5/v1',
    'https://192.168.1.10/v1',
    'https://172.16.0.9/v1',
    'https://metadata.google.internal/computeMetadata',
    'https://user:pass@api.openai.com/v1',
  ]) {
    assert.equal(validateAiBaseUrl(bad, { allowLocal: true }).ok, false, `Must block ${bad}`);
  }

  assert.equal(sanitizeAuthHeaderName('Authorization'), 'Authorization');
  assert.equal(sanitizeAuthHeaderName('x-api-key'), 'x-api-key');
  assert.throws(() => sanitizeAuthHeaderName('X-Evil-Header'));

  assert.equal(maskSecretKey('gsk_1234567890abcdef'), 'gsk_••••cdef');
  assert.equal(maskSecretKey('short'), 'sh••••');

  // Expanded secret redaction patterns
  const redacted = redactSecrets(
    'groq=gsk_abcdefghijklmnopqrstuvwxyz openrouter=sk-or-v1-abcdefghijklmnopqrstuvwxyz hf=hf_abcdefghijklmnopqrstuvwxyz nv=nvapi-abcdefghijklmnopqrstuvwxyz cb=csk-abcdefghijklmnopqrstuvwxyz g=AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ12345'
  );
  assert.equal(redacted.includes('gsk_abcd'), false);
  assert.equal(redacted.includes('sk-or-v1-abcd'), false);
  assert.equal(redacted.includes('hf_abcd'), false);
  assert.equal(redacted.includes('nvapi-abcd'), false);
  assert.equal(redacted.includes('csk-abcd'), false);
  assert.equal(redacted.includes('AIzaSyABCD'), false);

  // PII redaction
  const pii = redactPiiForAi('Email me at alice@example.com or +62 812-3456-7890 NIK 3174012345678901');
  assert.equal(pii.includes('alice@example.com'), false);
  assert.equal(pii.includes('3456-7890'), false);
  assert.equal(pii.includes('3174012345678901'), false);
});

test('aiStorage: API key encryption at rest, rotation, deletion, and strict per-account isolation', () => {
  const env = makeTempEnv();
  try {
    const ai = new AiEcosystemService(env.db, env.logger);
    const plainKey = 'gsk_SUPERSECRET_TEST_KEY_987654321';
    const saved = ai.saveProvider('acc-a', {
      catalogId: 'groq',
      apiKey: plainKey,
      defaultModel: 'llama-3.1-8b-instant',
    });

    assert.equal(saved.hasApiKey, true);
    assert.equal(saved.status, 'CONFIGURED');
    assert.ok(saved.keyMasked && !saved.keyMasked.includes('SUPERSECRET'));
    assert.equal(JSON.stringify(saved).includes(plainKey), false);

    // Verify raw SQLite storage is encrypted (no plaintext key!)
    const rawDb = new DatabaseSync(path.join(env.dir, 'vortex.sqlite'), { readOnly: true });
    const row = rawDb.prepare('SELECT encrypted_api_key, key_masked FROM ai_providers WHERE account_id = ?').get('acc-a') as {
      encrypted_api_key: string;
      key_masked: string;
    };
    rawDb.close();
    assert.ok(row.encrypted_api_key.startsWith('v1:'));
    assert.equal(row.encrypted_api_key.includes(plainKey), false);
    assert.equal(row.key_masked.includes(plainKey), false);

    // Rotation
    const rotated = ai.saveProvider('acc-a', {
      id: 'groq',
      catalogId: 'groq',
      apiKey: 'gsk_ROTATED_TEST_KEY_111122223333',
    });
    assert.equal(rotated.keyMasked, 'gsk_••••3333');

    // Account B cannot see Account A's providers, settings, or audit logs
    const overviewB = ai.getOverview('acc-b');
    assert.equal(overviewB.providers.length, 0);
    assert.equal(overviewB.auditLogs.length, 0);

    // Deletion wipes provider & key
    assert.equal(ai.deleteProvider('acc-a', 'groq'), true);
    assert.equal(ai.listProviders('acc-a').length, 0);
    assert.equal(env.db.getAiProviderApiKey('acc-a', 'groq'), null);
  } finally {
    env.cleanup();
  }
});

test('aiRouter: Free-Only blocks paid models, Free-First falls back on 429, honors limits, consent, private chat, capability mismatch, and dedup', async () => {
  const env = makeTempEnv();
  try {
    let callLog: Array<{ url: string; model: string }> = [];
    const mockFetch: FetchOverride = async (url, init) => {
      const body = JSON.parse(String(init.body || '{}')) as { model?: string };
      const u = url.toString();
      callLog.push({ url: u, model: body.model ?? '' });

      if (u.includes('groq.com')) {
        return makeResponse(429, { error: 'rate limit' }, { 'x-ratelimit-remaining-requests': '0' });
      }
      if (u.includes('openrouter.ai')) {
        await new Promise((r) => setTimeout(r, 40));
        return makeResponse(200, {
          choices: [{ message: { content: 'Fallback OK from OpenRouter free' } }],
          usage: { prompt_tokens: 12, completion_tokens: 6 },
        });
      }
      if (u.includes('cerebras.ai')) {
        return makeResponse(401, { error: 'invalid api key' });
      }
      if (u.includes('mistral.ai')) {
        return makeResponse(402, { error: 'insufficient_quota' });
      }
      return makeResponse(500, { error: 'unexpected' });
    };

    const ai = new AiEcosystemService(env.db, env.logger, mockFetch);

    // 1. Paid provider blocked in default FREE_ONLY mode
    ai.saveProvider('acc-a', {
      id: 'gemini-paid',
      catalogId: 'gemini',
      defaultModel: 'gemini-4-neon',
      apiKey: 'AIza_PAID_TEST_KEY_123456789012345',
      priority: 1,
    });
    const paidBlocked = await ai.generate({
      accountId: 'acc-a',
      feature: 'general_chat',
      prompt: 'Hello',
      consentGranted: true,
    });
    assert.equal(paidBlocked.ok, false);
    assert.equal(paidBlocked.code, 'PAID_BLOCKED');

    // 2. Test connection honestly reports INVALID_KEY & QUOTA_EXHAUSTED
    ai.saveProvider('acc-a', { catalogId: 'cerebras', apiKey: 'csk_bad_key_000000000000', priority: 90 });
    const badTest = await ai.testConnection('acc-a', 'cerebras');
    assert.equal(badTest.ok, false);
    assert.equal(badTest.status, 'INVALID_KEY');

    ai.saveProvider('acc-a', { catalogId: 'mistral', apiKey: 'mis_quota_key_000000000000', priority: 91 });
    const quotaTest = await ai.testConnection('acc-a', 'mistral');
    assert.equal(quotaTest.ok, false);
    assert.equal(quotaTest.status, 'QUOTA_EXHAUSTED');

    // 3. Free-First fallback: Groq 429 -> OpenRouter :free 200
    ai.saveProvider('acc-a', { catalogId: 'groq', apiKey: 'gsk_test_primary_12345678', defaultModel: 'llama-3.1-8b-instant', priority: 5 });
    ai.saveProvider('acc-a', { catalogId: 'openrouter', apiKey: 'sk-or-v1-fallback_12345678', defaultModel: 'openrouter/free', priority: 10 });

    // In-flight dedup: two identical concurrent requests invoke upstream sequence once
    callLog = [];
    const [r1, r2] = await Promise.all([
      ai.generate({ accountId: 'acc-a', feature: 'general_chat', prompt: 'Hi there!', consentGranted: true }),
      ai.generate({ accountId: 'acc-a', feature: 'general_chat', prompt: 'Hi there!', consentGranted: true }),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r1.providerId, 'openrouter');
    assert.equal(r1.tokensEstimated, false);
    assert.equal(callLog.filter((c) => c.url.includes('openrouter.ai')).length, 1);

    // 4. Consent enforcement & private chat exclusion
    const noConsent = await ai.generate({
      accountId: 'acc-a',
      feature: 'smart_reply',
      prompt: 'Draft a reply',
      consentGranted: false,
    });
    assert.equal(noConsent.ok, false);
    assert.equal(noConsent.code, 'CONSENT_REQUIRED');

    const privBlocked = await ai.generate({
      accountId: 'acc-a',
      feature: 'smart_reply',
      prompt: 'Secret DM',
      isPrivateChat: true,
      consentGranted: true,
    });
    assert.equal(privBlocked.ok, false);
    assert.equal(privBlocked.code, 'PRIVATE_CHAT_EXCLUDED');

    // 5. Capability mismatch (audio_transcription requires STT model, not chat model)
    ai.updateSettings('acc-a', {
      featureRoutes: {
        audio_transcription: { enabled: true },
      },
    });
    const sttMismatch = await ai.generate({
      accountId: 'acc-a',
      feature: 'audio_transcription',
      prompt: 'transcribe this',
      consentGranted: true,
    });
    assert.equal(sttMismatch.ok, false);
    assert.equal(sttMismatch.code, 'CAPABILITY_MISMATCH');

    // 6. Daily request limit
    ai.updateSettings('acc-a', { dailyRequestLimit: 1 });
    const limited = await ai.generate({
      accountId: 'acc-a',
      feature: 'general_chat',
      prompt: 'Another prompt',
      consentGranted: true,
    });
    assert.equal(limited.ok, false);
    assert.equal(limited.code, 'LIMIT_EXCEEDED');

    // 7. Emergency Disable AI
    ai.updateSettings('acc-a', { emergencyDisableAi: true });
    const disabled = await ai.generate({
      accountId: 'acc-a',
      feature: 'general_chat',
      prompt: 'Blocked?',
      consentGranted: true,
    });
    assert.equal(disabled.ok, false);
    assert.equal(disabled.code, 'AI_DISABLED');
  } finally {
    env.cleanup();
  }
});

test('aiAdapters: verifies request schema, auth header, response parsing, timeout, and error mapping across all 13 catalog presets', async () => {
  const env = makeTempEnv();
  try {
    const captured: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const mockFetch: FetchOverride = async (url, init) => {
      const u = url.toString();
      const headers = (init.headers ?? {}) as Record<string, string>;
      const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
      captured.push({ url: u, headers, body });

      if (u.includes('api.cohere.com/v2/chat')) {
        return makeResponse(200, {
          message: { role: 'assistant', content: [{ type: 'text', text: 'Cohere v2 OK' }] },
          usage: { tokens: { input_tokens: 10, output_tokens: 5 } },
        });
      }
      if (u.includes('accounts/acc123/ai/run/@cf/meta/llama-3.1-8b-instruct')) {
        return makeResponse(200, {
          success: true,
          errors: [],
          result: { response: 'Cloudflare legacy OK' },
        });
      }
      if (u.includes('accounts/acc123/ai/run/@cf/openai-chat')) {
        return makeResponse(200, {
          success: true,
          errors: [],
          result: {
            choices: [{ message: { content: 'Cloudflare choices OK' } }],
            usage: { prompt_tokens: 8, completion_tokens: 4 },
          },
        });
      }
      if (u.includes('accounts/acc123/ai/run/@cf/fail')) {
        return makeResponse(200, {
          success: false,
          errors: [{ message: 'Model quota reached' }],
        });
      }
      if (u.includes('127.0.0.1:11434/api/chat')) {
        return makeResponse(200, {
          message: { role: 'assistant', content: 'Ollama OK' },
          prompt_eval_count: 9,
          eval_count: 3,
        });
      }
      if (u.includes('timeout.example.com')) {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      }
      if (u.endsWith('/chat/completions')) {
        return makeResponse(200, {
          choices: [{ message: { content: `Compat OK (${u})` } }],
          usage: { prompt_tokens: 7, completion_tokens: 3 },
        });
      }
      return makeResponse(404, { error: 'not found' });
    };

    const ai = new AiEcosystemService(env.db, env.logger, mockFetch);

    // Confirm catalog contains exactly 13 providers
    assert.equal(AI_PROVIDER_CATALOG.length, 13);

    // Cloudflare rejects Base URL missing /accounts/<ID>/ai on save
    assert.throws(() =>
      ai.saveProvider('acc-a', {
        catalogId: 'cloudflare_ai',
        apiKey: 'cf_test_token_123456',
      })
    );

    // Test all OpenAI-compatible presets (9 providers: groq, openrouter, mistral, sambanova, nvidia_nim, cerebras, huggingface, local_openai, custom_openai)
    const openAiCompatPresets = [
      { id: 'groq', expectedPath: 'https://api.groq.com/openai/v1/chat/completions', apiKey: 'gsk_test_1234567890' },
      { id: 'openrouter', expectedPath: 'https://openrouter.ai/api/v1/chat/completions', apiKey: 'sk-or-v1-test_1234567890' },
      { id: 'mistral', expectedPath: 'https://api.mistral.ai/v1/chat/completions', apiKey: 'mis_test_1234567890' },
      { id: 'sambanova', expectedPath: 'https://api.sambanova.ai/v1/chat/completions', apiKey: 'sn_test_1234567890' },
      { id: 'nvidia_nim', expectedPath: 'https://integrate.api.nvidia.com/v1/chat/completions', apiKey: 'nvapi-test_1234567890' },
      { id: 'cerebras', expectedPath: 'https://api.cerebras.ai/v1/chat/completions', apiKey: 'csk-test_1234567890' },
      { id: 'huggingface', expectedPath: 'https://router.huggingface.co/v1/chat/completions', apiKey: 'hf_test_1234567890' },
      { id: 'local_openai', expectedPath: 'http://127.0.0.1:1234/v1/chat/completions', apiKey: undefined, allowLocal: true },
      {
        id: 'custom_openai',
        expectedPath: 'https://custom.example.com/v1/chat/completions',
        baseUrl: 'https://custom.example.com/v1',
        authHeader: 'x-api-key',
        defaultModel: 'my-model',
        apiKey: 'cust_test_1234567890',
      },
    ];

    for (const preset of openAiCompatPresets) {
      ai.saveProvider('acc-a', {
        catalogId: preset.id,
        baseUrl: preset.baseUrl,
        authHeader: preset.authHeader,
        defaultModel: preset.defaultModel,
        apiKey: preset.apiKey,
        allowLocal: preset.allowLocal,
      });
      const res = await ai.testConnection('acc-a', preset.id);
      assert.equal(res.ok, true, `${preset.id} should pass fixture test`);
      assert.equal(res.status, 'CONNECTED');
      const last = captured[captured.length - 1];
      assert.equal(last.url, preset.expectedPath);
      if (preset.authHeader === 'x-api-key') {
        assert.equal(last.headers['x-api-key'], preset.apiKey);
      } else if (preset.apiKey) {
        assert.equal(last.headers.Authorization, `Bearer ${preset.apiKey}`);
      }
    }

    // Cohere v2 (custom auth header respected + usage.tokens parsed)
    ai.saveProvider('acc-a', {
      catalogId: 'cohere',
      authHeader: 'x-api-key',
      apiKey: 'coh_test_1234567890',
    });
    const coh = await ai.testConnection('acc-a', 'cohere');
    assert.equal(coh.ok, true);
    assert.equal(coh.sampleReply, 'Cohere v2 OK');
    assert.equal(captured[captured.length - 1].headers['x-api-key'], 'coh_test_1234567890');

    // Cloudflare Workers AI (legacy result.response + OpenAI choices + success=false envelope)
    ai.saveProvider('acc-a', {
      catalogId: 'cloudflare_ai',
      baseUrl: 'https://api.cloudflare.com/client/v4/accounts/acc123/ai',
      apiKey: 'cf_test_token_12345678',
      defaultModel: '@cf/meta/llama-3.1-8b-instruct',
    });
    const cf1 = await ai.testConnection('acc-a', 'cloudflare_ai');
    assert.equal(cf1.ok, true);
    assert.equal(cf1.sampleReply, 'Cloudflare legacy OK');

    const cf2 = await ai.testConnection('acc-a', 'cloudflare_ai', '@cf/openai-chat');
    assert.equal(cf2.ok, true);
    assert.equal(cf2.sampleReply, 'Cloudflare choices OK');

    const cfFail = await ai.testConnection('acc-a', 'cloudflare_ai', '@cf/fail');
    assert.equal(cfFail.ok, false);
    assert.equal(cfFail.status, 'ERROR');
    assert.match(cfFail.error ?? '', /quota reached/i);

    // Ollama local loopback adapter (stream=false + prompt_eval_count)
    ai.saveProvider('acc-a', { catalogId: 'ollama', allowLocal: true });
    const ol = await ai.testConnection('acc-a', 'ollama');
    assert.equal(ol.ok, true);
    assert.equal(ol.sampleReply, 'Ollama OK');
    assert.equal(captured[captured.length - 1].body.stream, false);

    // Gemini missing-key path returns NOT_CONFIGURED cleanly
    const gemMissing = await ai.invokeAdapter({
      provider: {
        ...ai.listProviders('acc-a')[0],
        id: 'gemini',
        catalogId: 'gemini',
        adapter: 'gemini',
        defaultModel: 'gemini-helium',
      },
      apiKey: null,
      model: 'gemini-helium',
      prompt: 'test',
    });
    assert.equal(gemMissing.ok, false);
    assert.equal(gemMissing.failureStatus, 'NOT_CONFIGURED');

    // Timeout AbortError mapped cleanly
    ai.saveProvider('acc-a', {
      id: 'timeout-prov',
      catalogId: 'custom_openai',
      baseUrl: 'https://timeout.example.com/v1',
      defaultModel: 'm1',
      apiKey: 'to_test_1234567890',
      tierOverride: 'free',
    });
    const toRes = await ai.testConnection('acc-a', 'timeout-prov');
    assert.equal(toRes.ok, false);
    assert.equal(toRes.status, 'UNAVAILABLE');
    assert.match(toRes.error ?? '', /timed out/i);

    // Legacy Gemini key removal wipes accounts.encrypted_gemini_key too
    env.db.setAccountGeminiKey('acc-b', 'AIza_LEGACY_KEY_1234567890123456');
    assert.equal(ai.listProviders('acc-b').some((p) => p.id === 'gemini' && p.hasApiKey), true);
    ai.saveProvider('acc-b', { id: 'gemini', catalogId: 'gemini', apiKey: null });
    assert.equal(env.db.getAccountGeminiKey('acc-b'), null);
    assert.equal(ai.listProviders('acc-b').find((p) => p.id === 'gemini')?.hasApiKey, false);

    // Circuit breaker opens after 3 consecutive failures
    const provBefore = env.db.getAiProvider('acc-a', 'timeout-prov')!;
    assert.equal(provBefore.consecutiveFailures, 1);
    await ai.generate({
      accountId: 'acc-a',
      feature: 'general_chat',
      providerId: 'timeout-prov',
      prompt: 'trigger circuit',
      consentGranted: true,
    });
    const provAfter = env.db.getAiProvider('acc-a', 'timeout-prov')!;
    assert.equal(provAfter.consecutiveFailures, 3);
    assert.ok(provAfter.circuitOpenUntil && provAfter.circuitOpenUntil > Date.now());
  } finally {
    env.cleanup();
  }
});

test('aiFeatures: all 21 features enforce draftOnly, specialized endpoints fail honestly, text features route cleanly', async () => {
  const env = makeTempEnv();
  try {
    const mockFetch: FetchOverride = async () =>
      makeResponse(200, {
        choices: [{ message: { content: 'Draft output OK' } }],
        usage: { prompt_tokens: 5, completion_tokens: 4 },
      });

    const ai = new AiEcosystemService(env.db, env.logger, mockFetch);
    ai.saveProvider('acc-a', {
      catalogId: 'groq',
      apiKey: 'gsk_features_test_1234567890',
      defaultModel: 'llama-3.3-70b-versatile',
      priority: 1,
    });

    const features = ai.getFeatures();
    assert.equal(features.length, 21);

    // Enable all 21 features explicitly to test routing behavior
    const routePatch = Object.fromEntries(features.map((f) => [f.key, { enabled: true }]));
    ai.updateSettings('acc-a', { featureRoutes: routePatch, dailyRequestLimit: 100 });

    const pendingSpecialized = new Set([
      'vision',
      'audio_transcription',
      'tts',
      'document',
      'embedding',
      'rerank',
      'image_generation',
      'image_editing',
      'document_generation',
    ]);

    for (const f of features) {
      const res = await ai.generate({
        accountId: 'acc-a',
        feature: f.key,
        prompt: `Test prompt for ${f.key}`,
        consentGranted: true,
      });
      assert.equal(res.draftOnly, true, `${f.key} must remain draftOnly`);
      assert.equal(res.requiresExplicitSendApproval, true, `${f.key} must require explicit send approval`);
      if (pendingSpecialized.has(f.requiredCapability)) {
        assert.equal(res.ok, false, `${f.key} (${f.requiredCapability}) must not pretend text endpoint supports it`);
        assert.equal(res.code, 'CAPABILITY_MISMATCH');
        assert.match(res.error ?? '', /dedicated \/ai\/specialized\//i);
      } else {
        assert.equal(res.ok, true, `${f.key} text feature should route cleanly`);
        assert.equal(res.text, 'Draft output OK');
      }
    }
  } finally {
    env.cleanup();
  }
});

test('per-feature model selector validates compatibility, routes fallback, enforces daily limits, and resets without wiping keys', async () => {
  const env = makeTempEnv();
  const calledModels: string[] = [];
  const mockFetch: FetchOverride = async (url, init) => {
    const body = JSON.parse(String(init.body || '{}')) as { model?: string };
    calledModels.push(`${url.hostname}:${body.model}`);
    if (url.hostname === 'api.groq.com') {
      return new Response(JSON.stringify({ error: 'rate limit' }), { status: 429 });
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: 'Fallback draft OK' } }] }),
      { status: 200 }
    );
  };

  try {
    const ai = new AiEcosystemService(env.db, env.logger, mockFetch);
    ai.saveProvider('acc-a', {
      id: 'groq',
      catalogId: 'groq',
      apiKey: 'gsk_primary_1234567890',
      defaultModel: 'llama-3.3-70b-versatile',
      priority: 1,
    });
    ai.saveProvider('acc-a', {
      id: 'openrouter',
      catalogId: 'openrouter',
      apiKey: 'sk-or-fallback-1234567890',
      defaultModel: 'openrouter/free',
      priority: 2,
    });

    // Compatible models matrix includes expected specialized/text capabilities
    const overview = ai.getOverview('acc-a');
    assert.ok(overview.compatibleModelsByFeature.audio_transcription.some((m) => m.modelId === 'whisper-large-v3-turbo'));
    assert.ok(overview.compatibleModelsByFeature.media_understanding.some((m) => m.modelId === 'qwen/qwen2.5-vl-72b-instruct:free'));
    assert.equal(overview.compatibleModelsByFeature.reranking.length, 0);

    // Reject incompatible explicit model override (whisper STT cannot run general_chat)
    assert.throws(
      () =>
        ai.updateSettings('acc-a', {
          featureRoutes: {
            general_chat: { enabled: true, providerId: 'groq', modelId: 'whisper-large-v3-turbo' },
          },
        }),
      /Incompatible primary model/i
    );

    // Configure primary + fallback + per-feature dailyLimit = 1
    ai.updateSettings('acc-a', {
      featureRoutes: {
        smart_reply: {
          enabled: true,
          providerId: 'groq',
          modelId: 'llama-3.1-8b-instant',
          fallbackProviderId: 'openrouter',
          fallbackModelId: 'meta-llama/llama-3.3-70b-instruct:free',
          dailyLimit: 1,
        },
      },
    });

    const first = await ai.generate({
      accountId: 'acc-a',
      feature: 'smart_reply',
      prompt: 'Reply kindly to customer',
      consentGranted: true,
    });
    assert.equal(first.ok, true);
    assert.equal(first.providerId, 'openrouter');
    assert.equal(first.model, 'meta-llama/llama-3.3-70b-instruct:free');
    assert.equal(calledModels[0], 'api.groq.com:llama-3.1-8b-instant');
    assert.equal(calledModels[1], 'openrouter.ai:meta-llama/llama-3.3-70b-instruct:free');

    // Second request blocked by per-feature dailyLimit (1)
    const second = await ai.generate({
      accountId: 'acc-a',
      feature: 'smart_reply',
      prompt: 'Another reply',
      consentGranted: true,
    });
    assert.equal(second.ok, false);
    assert.equal(second.code, 'LIMIT_EXCEEDED');

    // Reset feature route clears override/limit while preserving saved API keys
    const afterReset = ai.resetFeatureRoute('acc-a', 'smart_reply');
    assert.equal(afterReset.featureRoutes.smart_reply?.providerId, undefined);
    assert.equal(afterReset.featureRoutes.smart_reply?.dailyLimit, undefined);
    assert.equal(ai.listProviders('acc-a').find((p) => p.id === 'groq')?.hasApiKey, true);
    assert.equal(ai.listProviders('acc-a').find((p) => p.id === 'openrouter')?.hasApiKey, true);
  } finally {
    env.cleanup();
  }
});

test('all 6 specialized AI capability adapters pass mock/fixture, validation, and FREE_ONLY checks', async () => {
  const env = makeTempEnv();
  const seenRequests: Array<{ url: string; method?: string; isFormData?: boolean }> = [];

  const mockFetch: FetchOverride = async (url, init) => {
    seenRequests.push({
      url: url.toString(),
      method: init.method,
      isFormData: init.body instanceof FormData,
    });
    const s = url.toString();
    if (s.includes('openrouter.ai/api/v1/chat/completions')) {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Vision: cat on desk' } }] }),
        { status: 200 }
      );
    }
    if (s.includes('api.groq.com/openai/v1/audio/transcriptions')) {
      return new Response(JSON.stringify({ text: 'Halo dunia dari voice note' }), { status: 200 });
    }
    if (s.includes('api.cohere.com/v2/embed')) {
      return new Response(JSON.stringify({ embeddings: { float: [[0.1, 0.2, 0.3]] } }), { status: 200 });
    }
    if (s.includes('api.cohere.com/v2/rerank')) {
      return new Response(
        JSON.stringify({
          results: [
            { index: 1, relevance_score: 0.92 },
            { index: 0, relevance_score: 0.21 },
          ],
        }),
        { status: 200 }
      );
    }
    if (s.includes('api.cloudflare.com') && s.includes('@cf/baai/bge-m3')) {
      return new Response(JSON.stringify({ success: true, result: { data: [[0.5, 0.6]] } }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };

  const mockGeminiFactory = ({ apiVersion }: { apiKey: string; apiVersion?: string; timeoutMs: number }): GeminiClientLike => ({
    interactions: {
      create: async (params) => {
        if (params.model === 'gemini-3.8-flash-lite-tts') {
          assert.equal(apiVersion, 'v1beta');
          return { output_audio: { data: Buffer.from('FAKE_WAV').toString('base64'), mime_type: 'audio/wav' } };
        }
        if (params.model === 'gemini-3.5-transcribe') {
          assert.equal(apiVersion, 'v1beta');
          return { output_text: 'Transcribed by Gemini v1beta' };
        }
        return { output_text: 'Gemini multimodal OK' };
      },
    },
    models: {
      embedContent: async () => ({ embeddings: [{ values: [0.25, 0.75, 1.0] }] }),
    },
  });

  try {
    const ai = new AiEcosystemService(env.db, env.logger, mockFetch);
    const spec = new AiSpecializedService(ai, { fetchImpl: mockFetch, geminiClientFactory: mockGeminiFactory });

    // No compatible provider -> honest PROVIDER_UNSUPPORTED
    const noProv = await spec.rerankDocuments({
      accountId: 'acc-a',
      query: 'invoice',
      documents: ['doc A', 'doc B'],
      consentGranted: true,
    });
    assert.equal(noProv.ok, false);
    assert.equal(noProv.code, 'FEATURE_DISABLED'); // specialized features default OFF

    // Configure providers and enable all 6 specialized features
    ai.saveProvider('acc-a', { id: 'gemini', catalogId: 'gemini', apiKey: 'AIzaTestSpecialized12345', defaultModel: 'gemini-helium' });
    ai.saveProvider('acc-a', { id: 'groq', catalogId: 'groq', apiKey: 'gsk_specialized_12345', defaultModel: 'llama-3.3-70b-versatile' });
    ai.saveProvider('acc-a', { id: 'openrouter', catalogId: 'openrouter', apiKey: 'sk-or-spec-12345', defaultModel: 'openrouter/free' });
    ai.saveProvider('acc-a', { id: 'cohere', catalogId: 'cohere', apiKey: 'co_spec_12345', defaultModel: 'command-a-03-2025' });
    ai.saveProvider('acc-a', {
      id: 'cloudflare_ai',
      catalogId: 'cloudflare_ai',
      baseUrl: 'https://api.cloudflare.com/client/v4/accounts/abc123/ai',
      apiKey: 'cf_spec_12345',
      defaultModel: '@cf/meta/llama-3.1-8b-instruct',
    });

    ai.updateSettings('acc-a', {
      featureRoutes: {
        media_understanding: { enabled: true },
        audio_transcription: { enabled: true },
        audio_generation: { enabled: true },
        document_analysis: { enabled: true },
        semantic_search: { enabled: true },
        reranking: { enabled: true },
      },
    });

    const tinyImg = Buffer.from('tiny-png').toString('base64');
    const tinyAudio = Buffer.from('tiny-ogg').toString('base64');

    // Validation: unsupported MIME
    const badMime = await spec.analyzeMedia({ accountId: 'acc-a', imageBase64: tinyImg, mimeType: 'application/x-msdownload', prompt: 'describe', consentGranted: true });
    assert.equal(badMime.ok, false);
    assert.equal(badMime.code, 'UNSUPPORTED_MIME');

    // 1. Vision: Gemini + OpenRouter Qwen VL :free
    const visGem = await spec.analyzeMedia({ accountId: 'acc-a', providerId: 'gemini', modelId: 'gemini-helium', imageBase64: tinyImg, mimeType: 'image/png', prompt: 'describe', consentGranted: true });
    assert.equal(visGem.ok, true);
    assert.equal(visGem.text, 'Gemini multimodal OK');
    assert.equal(visGem.verificationStatus, 'adapter_ready_not_live_tested');

    const visOr = await spec.analyzeMedia({ accountId: 'acc-a', providerId: 'openrouter', modelId: 'qwen/qwen2.5-vl-72b-instruct:free', imageBase64: tinyImg, mimeType: 'image/png', prompt: 'describe', consentGranted: true });
    assert.equal(visOr.ok, true);
    assert.equal(visOr.text, 'Vision: cat on desk');

    // FREE_ONLY blocks paid gemini-4-neon vision model
    const visPaid = await spec.analyzeMedia({ accountId: 'acc-a', providerId: 'gemini', modelId: 'gemini-4-neon', imageBase64: tinyImg, mimeType: 'image/png', prompt: 'describe', consentGranted: true });
    assert.equal(visPaid.ok, false);
    assert.equal(visPaid.code, 'PAID_BLOCKED');

    // 2. STT: Gemini v1beta + Groq Whisper multipart
    const sttGem = await spec.transcribeAudio({ accountId: 'acc-a', providerId: 'gemini', modelId: 'gemini-3.5-transcribe', audioBase64: tinyAudio, mimeType: 'audio/ogg', consentGranted: true });
    assert.equal(sttGem.ok, true);
    assert.equal(sttGem.text, 'Transcribed by Gemini v1beta');

    const sttGroq = await spec.transcribeAudio({ accountId: 'acc-a', providerId: 'groq', modelId: 'whisper-large-v3-turbo', audioBase64: tinyAudio, mimeType: 'audio/ogg', consentGranted: true });
    assert.equal(sttGroq.ok, true);
    assert.equal(sttGroq.text, 'Halo dunia dari voice note');
    assert.ok(seenRequests.some((r) => r.url.includes('/audio/transcriptions') && r.isFormData === true));

    // 3. TTS: Gemini v1beta audio output
    const ttsRes = await spec.synthesizeSpeech({ accountId: 'acc-a', providerId: 'gemini', modelId: 'gemini-3.8-flash-lite-tts', text: 'Selamat pagi', consentGranted: true });
    assert.equal(ttsRes.ok, true);
    assert.equal(ttsRes.mimeType, 'audio/wav');
    assert.ok(ttsRes.audioBase64);

    // 4. Document analysis
    const docRes = await spec.analyzeDocument({ accountId: 'acc-a', providerId: 'gemini', modelId: 'gemini-helium', mimeType: 'application/pdf', documentBase64: Buffer.from('%PDF-1.4').toString('base64'), prompt: 'Summarize', consentGranted: true });
    assert.equal(docRes.ok, true);
    assert.equal(docRes.text, 'Gemini multimodal OK');

    // 5. Embeddings: Gemini + Cohere v2 + Cloudflare BGE-M3
    const embGem = await spec.embedTexts({ accountId: 'acc-a', providerId: 'gemini', modelId: 'gemini-embedding-2', texts: ['hello'], consentGranted: true });
    assert.equal(embGem.ok, true);
    assert.equal(embGem.dimensions, 3);

    const embCoh = await spec.embedTexts({ accountId: 'acc-a', providerId: 'cohere', modelId: 'embed-multilingual-v3.0', texts: ['hello'], consentGranted: true });
    assert.equal(embCoh.ok, true);
    assert.equal(embCoh.dimensions, 3);

    const embCf = await spec.embedTexts({ accountId: 'acc-a', providerId: 'cloudflare_ai', modelId: '@cf/baai/bge-m3', texts: ['hello'], consentGranted: true });
    assert.equal(embCf.ok, true);
    assert.equal(embCf.dimensions, 2);

    // 6. Rerank: Cohere v2
    const rerankRes = await spec.rerankDocuments({ accountId: 'acc-a', query: 'best doc', documents: ['low', 'high'], consentGranted: true });
    assert.equal(rerankRes.ok, true);
    assert.equal(rerankRes.results?.[0].index, 1);
    assert.equal(rerankRes.results?.[0].relevanceScore, 0.92);
  } finally {
    env.cleanup();
  }
});

test('server-side Owner Permission Gate (Migration v8) persists, syncs KV lists, isolates accounts, and rejects send_whatsapp scope', () => {
  const env = makeTempEnv();
  try {
    // Reject invalid scope (AI approval must never grant WhatsApp send)
    assert.throws(
      () =>
        env.db.createAiPermissionRequest({
          id: 'perm-bad',
          accountId: 'acc-a',
          senderJid: '628123456789@s.whatsapp.net',
          requestText: '.send hello',
          scope: 'send_whatsapp' as never,
        }),
      /Invalid permission scope/i
    );

    const created = env.db.createAiPermissionRequest({
      id: 'perm-1',
      accountId: 'acc-a',
      senderJid: '628123456789@s.whatsapp.net',
      requestText: '.ai ringkas pesan grup',
      scope: 'ai_chat',
    });
    assert.equal(created.status, 'pending');
    assert.equal(created.senderDigits, '628123456789');

    // Cross-account isolation
    assert.equal(env.db.getAiPermissionState('acc-b').requests.length, 0);
    assert.equal(env.db.decideAiPermissionRequest('acc-b', 'perm-1', 'approved'), null);

    // Approve syncs ai_allow KV
    const approved = env.db.decideAiPermissionRequest('acc-a', 'perm-1', 'approved', 'owner');
    assert.equal(approved?.request.status, 'approved');
    assert.deepEqual(JSON.parse(env.db.getKv('ai_allow:acc-a') || '[]'), ['628123456789']);
    assert.deepEqual(JSON.parse(env.db.getKv('ai_deny:acc-a') || '[]'), []);

    // Revoke moves from allow to deny KV
    const revoked = env.db.decideAiPermissionRequest('acc-a', 'perm-1', 'revoked', 'owner');
    assert.equal(revoked?.request.status, 'revoked');
    assert.deepEqual(JSON.parse(env.db.getKv('ai_allow:acc-a') || '[]'), []);
    assert.deepEqual(JSON.parse(env.db.getKv('ai_deny:acc-a') || '[]'), ['628123456789']);

    // Remove rule & delete request
    const removed = env.db.removeAiPermissionRule('acc-a', '628123456789');
    assert.equal(removed.removed, true);
    assert.deepEqual(removed.denyList, []);
    assert.equal(env.db.deleteAiPermissionRequest('acc-a', 'perm-1'), true);
    assert.equal(env.db.getAiPermissionState('acc-a').requests.length, 0);

    // Migration v8 recorded cleanly
    const raw = new DatabaseSync(path.join(env.dir, 'vortex.sqlite'), { readOnly: true });
    const migs = raw.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all() as Array<{ version: number }>;
    raw.close();
    assert.ok(migs.some((m) => m.version === 8));
  } finally {
    env.cleanup();
  }
});

test('independent audit regressions: IPv4-mapped IPv6 SSRF blocked, duplicate/expired permissions rejected, rerank bounds checked', async () => {
  const env = makeTempEnv();
  try {
    // 1. Hex-form IPv4-mapped IPv6 & NAT64 SSRF addresses must be blocked
    assert.equal(validateAiBaseUrl('http://[::ffff:127.0.0.1]/v1', { allowLocal: false }).ok, false);
    assert.equal(validateAiBaseUrl('http://[::ffff:169.254.169.254]/latest/meta-data', { allowLocal: true }).ok, false);
    assert.equal(validateAiBaseUrl('https://[::ffff:10.0.0.1]/v1', { allowLocal: true }).ok, false);
    assert.equal(validateAiBaseUrl('https://[64:ff9b::127.0.0.1]/v1', { allowLocal: true }).ok, false);

    // 2. Duplicate pending permission request blocked
    env.db.createAiPermissionRequest({
      id: 'perm-dup-1',
      accountId: 'acc-a',
      senderJid: '628999000111@s.whatsapp.net',
      requestText: '.ai halo',
      scope: 'ai_chat',
    });
    assert.throws(
      () =>
        env.db.createAiPermissionRequest({
          id: 'perm-dup-2',
          accountId: 'acc-a',
          senderJid: '628999000111@s.whatsapp.net',
          requestText: '.ai spam duplicate',
          scope: 'ai_chat',
        }),
      /pending.*already exists/i
    );

    // 3. Past expiresAt rejected at creation time
    assert.throws(
      () =>
        env.db.createAiPermissionRequest({
          id: 'perm-past',
          accountId: 'acc-a',
          senderJid: '628999000222@s.whatsapp.net',
          requestText: '.ai expired',
          scope: 'ai_chat',
          expiresAt: Date.now() - 10_000,
        }),
      /future/i
    );

    // 4. Expired pending request cannot be approved
    const expiring = env.db.createAiPermissionRequest({
      id: 'perm-exp-ok',
      accountId: 'acc-a',
      senderJid: '628999000333@s.whatsapp.net',
      requestText: '.ai soon expired',
      scope: 'ai_media',
      expiresAt: Date.now() + 20,
    });
    assert.equal(expiring.status, 'pending');
    await new Promise((r) => setTimeout(r, 40));
    assert.throws(
      () => env.db.decideAiPermissionRequest('acc-a', 'perm-exp-ok', 'approved', 'owner'),
      /expired/i
    );
    // Denying/revoking an expired request remains allowed
    const deniedExp = env.db.decideAiPermissionRequest('acc-a', 'perm-exp-ok', 'denied', 'owner');
    assert.equal(deniedExp?.request.status, 'denied');

    // 5. Rerank filters out-of-bounds indices and non-finite scores
    const ai = new AiEcosystemService(env.db, env.logger, async () =>
      new Response(
        JSON.stringify({
          results: [
            { index: 99, relevance_score: 0.99 },
            { index: -1, relevance_score: 0.98 },
            { index: 0, relevance_score: Number.NaN },
            { index: 1, relevance_score: 0.85 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    ai.saveProvider('acc-a', {
      id: 'cohere',
      catalogId: 'cohere',
      apiKey: 'cohere-test-key-123456789',
      enabled: true,
    });
    ai.updateSettings('acc-a', {
      featureRoutes: {
        reranking: { enabled: true, providerId: 'cohere', modelId: 'rerank-v3.5' },
      },
    });
    const spec = new AiSpecializedService(ai);
    const rerankOut = await spec.rerankDocuments({
      accountId: 'acc-a',
      modelId: 'rerank-v3.5',
      query: 'test',
      documents: ['doc0', 'doc1'],
      consentGranted: true,
    });
    assert.equal(rerankOut.ok, true);
    assert.equal(rerankOut.results?.length, 1);
    assert.equal(rerankOut.results?.[0].index, 1);
    assert.equal(rerankOut.results?.[0].document, 'doc1');
  } finally {
    env.cleanup();
  }
});

