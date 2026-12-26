import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import JSZip from 'jszip';
import {
  buildReadReceiptKeys,
  buildStudioReadReceiptStatus,
  canManualMarkRead,
  checkCommandPermission,
  computeDynamicCapacity,
  isOwnerSender,
  isSudoSender,
  parseCommandText,
  PluginEngine,
  RedactedLogger,
  redactSecrets,
  resolveSafeSubpath,
  safeEvaluateArithmetic,
  sanitizeAccountId,
  SecretVault,
  shouldAutoSendReceipt,
  StudioInboxService,
  validateExternalHttpUrl,
  VortexDatabase,
} from '../index.ts';
import { DEFAULT_ACCOUNT_CONFIG, type VortexPlugin } from '../types.ts';
import { validateApkFile } from '../../scripts/validate-apk.mjs';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('command parser & permission enforcement', () => {
  const parsed = parseCommandText('  .ping arg1   arg2 ', '.');
  assert.deepEqual(parsed, {
    prefix: '.',
    command: 'ping',
    args: ['arg1', 'arg2'],
    rawArgs: 'arg1   arg2',
  });
  assert.equal(parseCommandText('hello world', '.'), null);

  const cfg = {
    ...DEFAULT_ACCOUNT_CONFIG,
    mode: 'private' as const,
    ownerNumber: '628123456789',
    sudoNumbers: ['628111111111'],
  };
  assert.equal(isOwnerSender('628123456789', false, cfg), true);
  assert.equal(isSudoSender('628111111111', false, cfg), true);
  assert.equal(isSudoSender('628999999999', false, cfg), false);

  const res = checkCommandPermission({
    spec: { name: 'ping', description: '', category: 'General', permission: 'all' },
    config: cfg,
    isOwner: false,
    isSudo: false,
    isGroup: false,
    isGroupAdmin: false,
  });
  assert.equal(res.allowed, false);
});

test('plugin engine isolates crashing plugins', async () => {
  const logger = new RedactedLogger(50);
  const engine = new PluginEngine(logger);
  const replies: string[] = [];

  const crasher: VortexPlugin = {
    id: 'crasher',
    name: 'Crasher',
    description: 'Throws intentionally',
    category: 'Tools',
    enabledByDefault: true,
    commands: [
      {
        name: 'boom',
        description: 'boom',
        category: 'Tools',
        permission: 'all',
        handler: async () => {
          throw new Error('simulated plugin failure');
        },
      },
    ],
  };
  engine.register(crasher);

  const out = await engine.dispatch(
    'boom',
    {
      accountId: 'acc1',
      config: { ...DEFAULT_ACCOUNT_CONFIG, mode: 'public', reactionCommands: false },
      command: 'boom',
      prefix: '.',
      args: [],
      rawArgs: '',
      text: '.boom',
      chatId: '123@s.whatsapp.net',
      senderJid: '123@s.whatsapp.net',
      senderDigits: '123',
      senderName: 'Tester',
      isGroup: false,
      isOwner: false,
      isSudo: false,
      isFromMe: false,
      isGroupAdmin: false,
      isBotGroupAdmin: false,
      messageId: 'm1',
      quoted: null,
      capabilities: { ffmpeg: null, ffprobe: null, magick: null, ytDlp: null, geminiAvailable: false },
      geminiApiKey: null,
      reply: async (t) => {
        replies.push(t);
      },
      sendMedia: async (p) => ({
        messageId: 'core-test-media-1',
        confirmed: true,
        targetJid: p.toJid ?? 'test@s.whatsapp.net',
      }),
      react: async () => undefined,
      downloadMedia: async () => null,
      groupOps: {
        getMetadata: async () => null,
        updateParticipants: async () => undefined,
        updateSetting: async () => undefined,
        getInviteCode: async () => null,
        deleteMessage: async () => undefined,
      },
      updateConfig: () => DEFAULT_ACCOUNT_CONFIG,
      getOwnerJid: () => null,
      getUptimeSeconds: () => 0,
      getPluginSummaries: () => [],
    },
    {}
  );

  assert.equal(out.handled, true);
  assert.ok(out.error?.includes('simulated plugin failure'));
  assert.ok(replies[0]?.includes('simulated plugin failure'));
});

test('security helpers: redaction, path confinement, SSRF, safe math, SecretVault', () => {
  const redacted = redactSecrets(
    'token=AIzaSyDummyKey12345678901234567890 bearer Bearer eyJhbGciOiJIUzI1NiJ9.abcdef VORTEX:~abcdef1234567890'
  );
  assert.ok(!redacted.includes('AIzaSyDummy'));
  assert.ok(!redacted.includes('VORTEX:~abcdef'));
  assert.ok(!redacted.includes('eyJhbGciOiJIUzI1NiJ9'));

  const base = makeTempDir('vortex-sec-');
  try {
    assert.ok(resolveSafeSubpath(base, 'accounts', 'main').startsWith(base));
    assert.throws(() => resolveSafeSubpath(base, '..', 'etc', 'passwd'));
    assert.equal(sanitizeAccountId(' Main Account! '), 'main-account-');

    assert.equal(validateExternalHttpUrl('http://127.0.0.1:8080/a').ok, false);
    assert.equal(validateExternalHttpUrl('http://169.254.169.254/latest/meta-data').ok, false);
    assert.equal(validateExternalHttpUrl('http://192.168.1.5/test').ok, false);
    assert.equal(validateExternalHttpUrl('file:///etc/passwd').ok, false);
    assert.equal(validateExternalHttpUrl('https://example.com/file').ok, true);

    const calc = safeEvaluateArithmetic('(10 + 5) * 2 - 4 / 2');
    assert.deepEqual(calc, { ok: true, value: 28 });
    assert.equal(safeEvaluateArithmetic('process.exit(1)').ok, false);

    const vault = new SecretVault(base);
    const enc = vault.encrypt('super-secret-value');
    assert.notEqual(enc, 'super-secret-value');
    assert.equal(vault.decrypt(enc), 'super-secret-value');
    assert.equal(vault.decrypt('v1:bad:bad:bad'), null);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('SQLite persistence, deduplication, multi-account isolation & read-receipt governance', () => {
  const dir = makeTempDir('vortex-db-');
  const db = new VortexDatabase(dir);
  const inbox = new StudioInboxService(db);

  try {
    const a1 = db.createAccount({ id: 'acc-one', label: 'Personal' });
    const a2 = db.createAccount({ id: 'acc-two', label: 'Store' });
    assert.equal(a1.config.readReceiptPolicy, 'never');
    assert.equal(a2.config.readReceiptPolicy, 'never');

    // Insert & deduplicate message in acc-one
    const first = db.upsertMessage({
      id: 'msg-1',
      accountId: 'acc-one',
      chatId: 'group1@g.us',
      chatType: 'GROUP',
      displayName: 'Dev Group',
      waMessageId: 'WA-ABC-1',
      senderJid: '628111@s.whatsapp.net',
      senderName: 'Alice',
      participantJid: '628111@s.whatsapp.net',
      fromMe: false,
      isGroup: true,
      kind: 'TEXT',
      text: 'Hello Vortex',
      timestampMs: 1_700_000_000_000,
    });
    const dup = db.upsertMessage({
      id: 'msg-dup',
      accountId: 'acc-one',
      chatId: 'group1@g.us',
      chatType: 'GROUP',
      displayName: 'Dev Group',
      waMessageId: 'WA-ABC-1',
      senderJid: '628111@s.whatsapp.net',
      senderName: 'Alice',
      participantJid: '628111@s.whatsapp.net',
      fromMe: false,
      isGroup: true,
      kind: 'TEXT',
      text: 'Hello Vortex',
      timestampMs: 1_700_000_000_000,
    });
    assert.equal(first.inserted, true);
    assert.equal(dup.inserted, false);

    // Multi-account isolation: acc-two cannot see acc-one chats
    assert.equal(inbox.listConversations('acc-two')?.items.length, 0);
    assert.equal(inbox.listConversations('acc-one')?.items.length, 1);

    // Opening in Studio Inbox updates ONLY viewedInInboxAt, NEVER receiptSentAt
    const view = inbox.getMessages('acc-one', 'group1@g.us', { markViewedLocally: true });
    assert.equal(view?.markedViewedCount, 1);
    assert.ok(view?.items[0].viewedInInboxAt);
    assert.equal(view?.items[0].receiptSentAt, null);

    // Strict NEVER compliance checks — no read receipts under any policy value
    assert.equal(canManualMarkRead('never').allowed, false);
    assert.equal(canManualMarkRead('manual').allowed, false);
    assert.equal(shouldAutoSendReceipt('never', true, false), false);
    assert.equal(shouldAutoSendReceipt('manual', true, false), false);
    assert.equal(shouldAutoSendReceipt('auto_commands', true, false), false);
    assert.equal(shouldAutoSendReceipt('auto_commands', false, false), false);
    assert.equal(shouldAutoSendReceipt('auto_all', false, false), false);
    assert.equal(buildStudioReadReceiptStatus('never', false).studioNeverSendsReadReceipts, true);
    assert.equal(buildStudioReadReceiptStatus('auto_all', true).policy, 'never');
    assert.equal(buildStudioReadReceiptStatus('auto_all', true).autoReadStatusEnabled, false);

    // Group participant key helper remains pure and never invokes sock.readMessages()
    const keys = buildReadReceiptKeys(db.getMessagesPendingReadReceipt('acc-one', 'group1@g.us'));
    assert.deepEqual(keys, [
      { remoteJid: 'group1@g.us', id: 'WA-ABC-1', participant: '628111@s.whatsapp.net' },
    ]);

    const cap = computeDynamicCapacity(1, 2);
    assert.ok(cap.estimatedMaxAccounts >= 1);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('APK validator flags leaked secrets and accepts valid structure', async () => {
  const dir = makeTempDir('vortex-apk-');
  try {
    const validZip = new JSZip();
    validZip.file('AndroidManifest.xml', '<manifest/>');
    validZip.file('classes.dex', 'dex');
    validZip.file('lib/arm64-v8a/libjavet.so', 'so');
    validZip.file('assets/bot-runtime/entry.mjs', 'console.log("ok")');
    validZip.file('assets/bot-runtime/config/channels.manifest.json', fs.readFileSync(path.resolve(process.cwd(), 'config/channels.manifest.json'), 'utf8'));
    validZip.file('assets/bot-runtime/config/channels.manifest.sha256', fs.readFileSync(path.resolve(process.cwd(), 'config/channels.manifest.sha256'), 'utf8'));
    validZip.file('assets/bot-runtime/config/channels.manifest.sig', fs.readFileSync(path.resolve(process.cwd(), 'config/channels.manifest.sig'), 'utf8'));
    const validPath = path.join(dir, 'valid.apk');
    fs.writeFileSync(validPath, await validZip.generateAsync({ type: 'nodebuffer' }));
    const okRes = await validateApkFile(validPath);
    assert.equal(okRes.ok, true);

    const leakyZip = new JSZip();
    leakyZip.file('AndroidManifest.xml', '<manifest/>');
    leakyZip.file('classes.dex', 'dex');
    leakyZip.file('assets/bot-runtime/config.json', '{"key":"AIzaSyLeakedTestKey000000000000000000"}');
    const leakyPath = path.join(dir, 'leaky.apk');
    fs.writeFileSync(leakyPath, await leakyZip.generateAsync({ type: 'nodebuffer' }));
    const badRes = await validateApkFile(leakyPath);
    assert.equal(badRes.ok, false);
    assert.ok(badRes.errors.some((e: string) => e.includes('Google API key')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
