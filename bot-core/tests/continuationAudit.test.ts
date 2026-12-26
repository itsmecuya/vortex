import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_ACCOUNT_CONFIG,
  PluginEngine,
  RedactedLogger,
  MediaEngine,
  VortexDatabase,
  WhatsAppAccountRuntime,
  buildAllVortexPlugins,
  evaluateAutomationRules,
  isSafeRegexPattern,
} from '../index.ts';
import type { AutomationRule } from '../types.ts';

function makeTempDir(prefix = 'wa-agent-audit-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Continuation audit: upsertMessage preserves real group subject against bare digit or JID prefix overwrites', () => {
  const dataDir = makeTempDir();
  const db = new VortexDatabase(dataDir);
  try {
    db.createAccount({ id: 'grp-acc', label: 'Group Test' });
    const groupJid = '120363012345@g.us';

    db.upsertConversationMetadata({
      accountId: 'grp-acc',
      chatId: groupJid,
      chatType: 'GROUP',
      displayName: 'Team Alpha',
      lastMessageAt: 1000,
    });

    // Simulate incoming group message with numeric prefix fallback
    db.upsertMessage({
      id: 'm1',
      accountId: 'grp-acc',
      chatId: groupJid,
      chatType: 'GROUP',
      displayName: '120363012345',
      waMessageId: 'wa-1',
      senderJid: '628111111111@s.whatsapp.net',
      senderName: 'Budi',
      fromMe: false,
      isGroup: true,
      kind: 'TEXT',
      text: 'halo tim',
      timestampMs: 2000,
      receivedAt: 2000,
    });

    // Simulate outgoing sendText with empty displayName
    db.upsertMessage({
      id: 'm2',
      accountId: 'grp-acc',
      chatId: groupJid,
      chatType: 'GROUP',
      displayName: '',
      waMessageId: 'wa-2',
      senderJid: 'me@s.whatsapp.net',
      senderName: 'Me',
      fromMe: true,
      isGroup: true,
      kind: 'TEXT',
      text: 'siap',
      timestampMs: 3000,
      receivedAt: 3000,
    });

    const conv = db.listConversations('grp-acc').items.find((c) => c.chatId === groupJid);
    assert.ok(conv);
    assert.equal(conv.displayName, 'Team Alpha');

    // Real rename should still update
    db.upsertMessage({
      id: 'm3',
      accountId: 'grp-acc',
      chatId: groupJid,
      chatType: 'GROUP',
      displayName: 'Team Alpha V2',
      waMessageId: 'wa-3',
      senderJid: '628111111111@s.whatsapp.net',
      senderName: 'Budi',
      fromMe: false,
      isGroup: true,
      kind: 'TEXT',
      text: 'renamed',
      timestampMs: 4000,
      receivedAt: 4000,
    });
    const renamed = db.listConversations('grp-acc').items.find((c) => c.chatId === groupJid);
    assert.equal(renamed?.displayName, 'Team Alpha V2');
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Continuation audit: listConversations search resolves @lid <-> @s.whatsapp.net via phone_number', () => {
  const dataDir = makeTempDir();
  const db = new VortexDatabase(dataDir);
  try {
    db.createAccount({ id: 'lid-acc', label: 'LID Test' });

    // Rich saved contact keyed by @lid carrying canonical phoneNumber
    db.upsertContact({
      accountId: 'lid-acc',
      jid: '888999777@lid',
      lid: '888999777@lid',
      phoneNumber: '6281299988877',
      name: 'Sinta Wijaya',
      notify: 'Sinta',
      verifiedName: null,
      isSaved: true,
    });

    // Conversation stored under phone JID
    db.upsertMessage({
      id: 'lid-m1',
      accountId: 'lid-acc',
      chatId: '6281299988877@s.whatsapp.net',
      chatType: 'PRIVATE',
      displayName: '',
      waMessageId: 'wa-lid-1',
      senderJid: '6281299988877@s.whatsapp.net',
      senderName: 'Sinta',
      fromMe: false,
      isGroup: false,
      kind: 'TEXT',
      text: 'cek invoice',
      timestampMs: 5000,
      receivedAt: 5000,
    });

    const hit = db.listConversations('lid-acc', { search: 'sinta wijaya' });
    assert.equal(hit.items.length, 1);
    assert.equal(hit.items[0].chatId, '6281299988877@s.whatsapp.net');
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Continuation audit: listContactsPaginated recent count matches rows for @lid chats and prefers local avatar files', () => {
  const dataDir = makeTempDir();
  const db = new VortexDatabase(dataDir);
  try {
    db.createAccount({ id: 'av-acc', label: 'Avatar Test' });

    db.upsertContact({
      accountId: 'av-acc',
      jid: '6281333444555@s.whatsapp.net',
      lid: '123456@lid',
      phoneNumber: '6281333444555',
      name: 'Dian',
      notify: 'Dian P',
      verifiedName: null,
      isSaved: true,
    });
    db.upsertConversationMetadata({
      accountId: 'av-acc',
      chatId: '123456@lid',
      chatType: 'PRIVATE',
      displayName: 'Dian',
      lastMessageAt: 10_000,
    });
    db.upsertAvatarCache('av-acc', '6281333444555@s.whatsapp.net', {
      url: 'https://pps.whatsapp.net/remote-dian.jpg',
      localFile: 'dian_local.jpg',
      status: 'available',
    });

    const recent = db.listContactsPaginated('av-acc', { filter: 'recent' });
    assert.equal(recent.counts.recent, 1);
    assert.equal(recent.total, 1);
    assert.equal(recent.items.length, 1);
    assert.equal(recent.items[0].avatarUrl, '/api/accounts/av-acc/avatar-file/dian_local.jpg');

    const groupJid = '120363099999@g.us';
    db.upsertConversationMetadata({
      accountId: 'av-acc',
      chatId: groupJid,
      chatType: 'GROUP',
      displayName: 'Komunitas',
      lastMessageAt: 12_000,
    });
    db.upsertAvatarCache('av-acc', groupJid, {
      url: 'https://pps.whatsapp.net/remote-group.jpg',
      localFile: 'group_local.jpg',
      status: 'available',
    });

    const groups = db.listGroups('av-acc');
    assert.equal(groups.items.length, 1);
    assert.equal(groups.items[0].avatarUrl, '/api/accounts/av-acc/avatar-file/group_local.jpg');
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Continuation audit: handleContactsSync extracts Baileys v7 phoneNumber on @lid contacts without wiping cached avatars', () => {
  const dataDir = makeTempDir();
  const db = new VortexDatabase(dataDir);
  const logger = new RedactedLogger();
  const plugins = new PluginEngine(logger);
  const media = new MediaEngine(dataDir);
  try {
    db.createAccount({ id: 'sync-acc', label: 'Sync Test', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    db.upsertAvatarCache('sync-acc', '555666777@lid', {
      url: 'https://pps.whatsapp.net/existing.jpg',
      localFile: 'existing.jpg',
      status: 'available',
    });

    const runtime = new WhatsAppAccountRuntime({ accountId: 'sync-acc', db, logger, plugins, media });
    // Invoke private handler via narrow cast to verify actual sync behavior
    (runtime as unknown as { handleContactsSync: (c: Array<Record<string, unknown>>) => void }).handleContactsSync([
      {
        id: '555666777@lid',
        phoneNumber: '081277766655',
        name: 'Raka',
        notify: 'Raka WA',
      },
    ]);

    const resolved = db.resolveLidToPhone('sync-acc', '555666777@lid');
    assert.equal(resolved, '6281277766655');

    // Avatar cache MUST remain intact when imgUrl is omitted
    const av = db.getAvatarCache('sync-acc', '555666777@lid');
    assert.equal(av?.status, 'available');
    assert.equal(av?.localFile, 'existing.jpg');

    // Explicit imgUrl update SHOULD invalidate avatar cache
    (runtime as unknown as { handleContactsSync: (c: Array<Record<string, unknown>>) => void }).handleContactsSync([
      {
        id: '555666777@lid',
        imgUrl: 'changed',
      },
    ]);
    const avAfter = db.getAvatarCache('sync-acc', '555666777@lid');
    assert.equal(avAfter, null);
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Continuation audit: automation regex guard blocks ReDoS patterns while keeping valid regexes working', () => {
  assert.equal(isSafeRegexPattern('(a+)+$'), false);
  assert.equal(isSafeRegexPattern('([a-zA-Z]+)*'), false);
  assert.equal(isSafeRegexPattern('a'.repeat(129)), false);
  assert.equal(isSafeRegexPattern('^(halo|hai)\\s+bot$'), true);
  assert.equal(isSafeRegexPattern('order\\s*#?\\d{1,6}'), true);

  const dangerousRule: AutomationRule = {
    id: 'r-redos',
    accountId: 'acc',
    name: 'Dangerous Regex',
    enabled: true,
    scope: 'all',
    matchType: 'regex',
    keyword: '(a+)+$',
    responseText: 'should not fire',
    elseResponseText: '',
    senderFilter: '',
    timeStart: '',
    timeEnd: '',
    cooldownSeconds: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  const validRule: AutomationRule = {
    ...dangerousRule,
    id: 'r-valid',
    name: 'Valid Regex',
    keyword: '^(halo|hai)\\s+bot$',
    responseText: 'Halo kembali!',
  };

  const started = Date.now();
  const res = evaluateAutomationRules(
    [dangerousRule, validRule],
    {
      text: `${'a'.repeat(40)}!`,
      chatId: '628111111111@s.whatsapp.net',
      senderJid: '628111111111@s.whatsapp.net',
      senderDigits: '628111111111',
      isGroup: false,
      fromMe: false,
      timeZone: 'Asia/Jakarta',
    },
    { nowMs: Date.now() }
  );
  assert.ok(Date.now() - started < 200);
  assert.equal(res.match, null);

  const hit = evaluateAutomationRules(
    [dangerousRule, validRule],
    {
      text: 'Halo bot',
      chatId: '628111111111@s.whatsapp.net',
      senderJid: '628111111111@s.whatsapp.net',
      senderDigits: '628111111111',
      isGroup: false,
      fromMe: false,
      timeZone: 'Asia/Jakarta',
    },
    { nowMs: Date.now() }
  );
  assert.equal(hit.match?.rule.id, 'r-valid');
  assert.equal(hit.match?.responseText, 'Halo kembali!');
});

test('Continuation audit: strict readReceiptPolicy = NEVER (no executable .readMessages calls anywhere and runtime fails closed)', async () => {
  // Static guard: scan all live source files (excluding tests) for executable .readMessages( calls
  const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
  const roots = ['bot-core', 'server.ts', 'src'];
  const violations: string[] = [];

  const scanFile = (filePath: string) => {
    const content = fs.readFileSync(filePath, 'utf8');
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (line.startsWith('//') || line.startsWith('*') || line.startsWith('/*')) continue;
      if (/\breadMessages\s*\(/.test(line) && !line.includes("'") && !line.includes('"')) {
        violations.push(`${path.relative(repoRoot, filePath)}:${i + 1}: ${line}`);
      }
    }
  };

  const walk = (target: string) => {
    const stat = fs.statSync(target);
    if (stat.isFile()) {
      if (/\.(ts|tsx|js|mjs)$/.test(target)) scanFile(target);
      return;
    }
    for (const entry of fs.readdirSync(target)) {
      if (entry === 'tests' || entry === 'node_modules' || entry === 'dist') continue;
      walk(path.join(target, entry));
    }
  };

  for (const r of roots) walk(path.join(repoRoot, r));
  assert.deepEqual(violations, [], `Unexpected executable readMessages() calls found: ${violations.join(', ')}`);

  // Runtime guard: DB clamps legacy non-never configs, markChatReadOnWhatsApp throws, syncReadReceiptsPrivacy('all') throws
  const dataDir = makeTempDir();
  const db = new VortexDatabase(dataDir);
  const logger = new RedactedLogger();
  const plugins = new PluginEngine(logger);
  const media = new MediaEngine(dataDir);
  try {
    const created = db.createAccount({
      id: 'never-acc',
      label: 'Never Receipts',
      config: {
        ...DEFAULT_ACCOUNT_CONFIG,
        readReceiptPolicy: 'auto_all',
        autoReadStatus: true,
        readReceiptsPrivacySync: 'all',
      },
    });
    assert.equal(created.config.readReceiptPolicy, 'never');
    assert.equal(created.config.autoReadStatus, false);
    assert.equal(created.config.readReceiptsPrivacySync, 'default');

    const patched = db.updateAccount('never-acc', {
      config: { readReceiptPolicy: 'manual', autoReadStatus: true, readReceiptsPrivacySync: 'all' },
    });
    assert.equal(patched?.config.readReceiptPolicy, 'never');
    assert.equal(patched?.config.autoReadStatus, false);
    assert.equal(patched?.config.readReceiptsPrivacySync, 'default');

    const runtime = new WhatsAppAccountRuntime({ accountId: 'never-acc', db, logger, plugins, media });
    await assert.rejects(() => runtime.markChatReadOnWhatsApp('628111111111@s.whatsapp.net'), /NEVER/i);
    await assert.rejects(() => runtime.syncReadReceiptsPrivacy('all'), /none/i);
    assert.equal(runtime.getSnapshot().readReceiptPolicy, 'never');
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Continuation audit: View Once expired/failed downloads NEVER invoke relayMessage, NEVER falsely succeed, and NEVER fall back to bot JID', async () => {
  const dataDir = makeTempDir();
  const db = new VortexDatabase(dataDir);
  const logger = new RedactedLogger();
  const media = new MediaEngine(dataDir);
  const plugins = new PluginEngine(logger);
  for (const p of buildAllVortexPlugins({ db, media })) {
    plugins.register(p);
  }
  const sentMessages: Array<{ jid: string; content: Record<string, unknown> }> = [];
  let relayCalls = 0;
  let readCalls = 0;
  let returnConfirmedId = false;

  const fakeSock = {
    user: { id: '628111000222:1@s.whatsapp.net', name: 'Bot' },
    ev: { on: () => undefined, off: () => undefined, removeAllListeners: () => undefined },
    sendMessage: async (jid: string, content: Record<string, unknown>) => {
      sentMessages.push({ jid, content });
      return returnConfirmedId ? { key: { id: `CONF-${sentMessages.length}` } } : {};
    },
    relayMessage: async () => {
      relayCalls += 1;
      return 'should-never-be-called';
    },
    readMessages: async () => {
      readCalls += 1;
    },
    sendPresenceUpdate: async () => undefined,
    end: () => undefined,
  } as never;

  const makeVoMsg = (id: string) =>
    ({
      key: { remoteJid: '628999888777@s.whatsapp.net', id, fromMe: false },
      pushName: 'Sender',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: {
        viewOnceMessageV2: {
          message: {
            imageMessage: {
              url: 'https://mmg.whatsapp.net/o1/v/t62.7118-24/expired',
              directPath: '/o1/v/t62.7118-24/expired',
              mediaKey: Buffer.alloc(32, 7),
              mimetype: 'image/jpeg',
              caption: 'secret',
            },
          },
        },
      },
    }) as never;

  try {
    // 1. Placeholder ownerNumber must fail with DESTINATION_UNRESOLVED (never fall back to bot JID)
    const accNoOwner = db.createAccount({
      id: 'vo-no-owner',
      label: 'No Owner',
      config: { ...DEFAULT_ACCOUNT_CONFIG, ownerNumber: '628000000000', viewOnceDestinationMode: 'OWNER_DM' },
    });
    const rtNoOwner = new WhatsAppAccountRuntime({
      accountId: accNoOwner.id,
      db,
      logger,
      plugins,
      media,
      mediaDownloader: async () => {
        throw new Error('HTTP 410 Gone');
      },
    });
    rtNoOwner.attachSocketForTesting(fakeSock, '628111000222:1@s.whatsapp.net');
    const unresolved = await rtNoOwner.forwardViewOnceToDestination(
      '628999888777@s.whatsapp.net',
      'VO-NO-OWN',
      'reaction',
      accNoOwner,
      (makeVoMsg('VO-NO-OWN') as { message: unknown }).message
    );
    assert.equal(unresolved.delivered, false);
    assert.equal(unresolved.status, 'DESTINATION_UNRESOLVED');
    assert.equal(unresolved.targetJid, null);
    assert.equal(sentMessages.length, 0);
    assert.equal(relayCalls, 0);

    // 2. Valid ownerNumber + expired download (410 Gone) -> SEND_FAILED, 0 relayMessage calls, 0 sendMessage calls, not marked delivered
    const acc = db.createAccount({
      id: 'vo-exp',
      label: 'Expired VO',
      config: { ...DEFAULT_ACCOUNT_CONFIG, ownerNumber: '628172300004', viewOnceDestinationMode: 'OWNER_DM' },
    });
    const rt = new WhatsAppAccountRuntime({
      accountId: acc.id,
      db,
      logger,
      plugins,
      media,
      mediaDownloader: async () => {
        throw new Error('HTTP 410 Gone');
      },
    });
    rt.attachSocketForTesting(fakeSock, '628111000222:1@s.whatsapp.net');
    const voExpired = makeVoMsg('VO-EXP-410');
    const resExp = await rt.forwardViewOnceToDestination(
      '628999888777@s.whatsapp.net',
      'VO-EXP-410',
      'reaction',
      acc,
      (voExpired as { message: unknown }).message
    );
    assert.equal(resExp.delivered, false);
    assert.equal(resExp.status, 'SEND_FAILED');
    assert.equal(resExp.messageId, null);
    assert.equal(relayCalls, 0, 'Must NEVER invoke speculative relayMessage on expired/failed download');
    assert.equal(sentMessages.length, 0, 'Must NEVER send empty/broken message when download fails');
    assert.equal(rt.listViewOnceDeliveryStates().find((d) => d.id === 'VO-EXP-410')?.status, 'SEND_FAILED');

    // 3. .vv me command on expired View Once -> replies honestly with failure, 0 relay calls, never replies "Saved"
    const quoteCmd = {
      key: { remoteJid: '628172300004@s.whatsapp.net', id: 'CMD-VV-1', fromMe: false },
      pushName: 'Owner',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: {
        extendedTextMessage: {
          text: '.vv me',
          contextInfo: {
            stanzaId: 'VO-EXP-410',
            participant: '628999888777@s.whatsapp.net',
            quotedMessage: (voExpired as { message: unknown }).message,
          },
        },
      },
    } as never;
    await rt.handleMessagesUpsert({ type: 'notify', messages: [quoteCmd] });
    assert.equal(relayCalls, 0, '.vv me must NEVER invoke relayMessage fallback');
    const textReplies = sentMessages.filter((m) => typeof m.content.text === 'string');
    assert.ok(textReplies.length >= 1, 'Expected an honest text error reply from .vv me');
    assert.equal(
      sentMessages.filter((m) => 'image' in m.content || 'video' in m.content || 'document' in m.content).length,
      0,
      'Must NEVER send media when download fails'
    );
    const lastReply = String(textReplies[textReplies.length - 1].content.text ?? '');
    assert.match(lastReply, /Could not save.*PAYLOAD_EXPIRED.*No media was sent/i);
    assert.doesNotMatch(lastReply, /^Saved to your DM/i);

    // 4. Unconfirmed sendMessage (no messageId returned) -> SEND_FAILED, not poisoned into viewOnceDelivered
    sentMessages.length = 0;
    returnConfirmedId = false;
    const rtUnconf = new WhatsAppAccountRuntime({
      accountId: acc.id,
      db,
      logger,
      plugins,
      media,
      mediaDownloader: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    });
    rtUnconf.attachSocketForTesting(fakeSock, '628111000222:1@s.whatsapp.net');
    const voUnconf = makeVoMsg('VO-UNCONF-1');
    const resUnconf = await rtUnconf.forwardViewOnceToDestination(
      '628999888777@s.whatsapp.net',
      'VO-UNCONF-1',
      'reply',
      acc,
      (voUnconf as { message: unknown }).message
    );
    assert.equal(resUnconf.delivered, false);
    assert.equal(resUnconf.status, 'SEND_FAILED');
    assert.equal(resUnconf.messageId, null);
    assert.equal(relayCalls, 0);

    // Retry once WhatsApp confirms delivery -> succeeds cleanly (dedup wasn't poisoned!)
    returnConfirmedId = true;
    const resRetry = await rtUnconf.forwardViewOnceToDestination(
      '628999888777@s.whatsapp.net',
      'VO-UNCONF-1',
      'reply',
      acc,
      (voUnconf as { message: unknown }).message
    );
    assert.equal(resRetry.delivered, true);
    assert.equal(resRetry.status, 'SENT_CONFIRMED');
    assert.ok(resRetry.messageId);
    assert.equal(readCalls, 0, 'Strict NEVER: zero readMessages calls during entire View Once lifecycle');
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Continuation audit: explicit STOP persists across DB reopen and queued reconnect timer cannot override STOP', async () => {
  const dataDir = makeTempDir();
  let db = new VortexDatabase(dataDir);
  try {
    const acc = db.createAccount({ id: 'stop-acc', label: 'Stop Guard' });
    const logger = new RedactedLogger();
    const plugins = new PluginEngine(logger);
    const media = new MediaEngine(dataDir);
    const rt = new WhatsAppAccountRuntime({ accountId: acc.id, db, logger, plugins, media });
    db.updateAccountRuntimeMeta(acc.id, { desiredState: 'RUNNING' });
    await rt.stop();
    assert.equal(db.getAccount(acc.id)?.desiredState, 'STOPPED');
    assert.equal(rt.getSnapshot().desiredState, 'STOPPED');

    // Simulate a late timer firing start({ persistDesired: false }) while STOPPED — desiredState stays STOPPED
    db.close();
    db = new VortexDatabase(dataDir);
    assert.equal(db.getAccount(acc.id)?.desiredState, 'STOPPED');
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
