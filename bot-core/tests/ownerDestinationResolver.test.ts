import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_ACCOUNT_CONFIG,
  MediaEngine,
  PluginEngine,
  RedactedLogger,
  VortexDatabase,
  WhatsAppAccountRuntime,
} from '../index.ts';
import {
  evaluateNotificationReadiness,
  resolveOwnerDestination,
} from '../automationEngine.ts';

function makeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-owner-dest-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const db = new VortexDatabase(dbPath);
  const logger = new RedactedLogger();
  const media = new MediaEngine();
  const plugins = new PluginEngine(logger);
  return {
    dir,
    dbPath,
    db,
    logger,
    media,
    plugins,
    cleanup: () => {
      try {
        db.close();
      } catch {
        // ignore
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('resolveOwnerDestination: enforces OWNER_DM, SELF_CHAT, and CUSTOM_JID strictly with no silent fallbacks', () => {
  // Missing owner number -> BLOCKED_CONFIG even when connectedJid exists
  const missing = resolveOwnerDestination(
    { ...DEFAULT_ACCOUNT_CONFIG, ownerNumber: '', ownerDestinationMode: 'OWNER_DM' },
    '6289911122233@s.whatsapp.net'
  );
  assert.equal(missing.status, 'BLOCKED_CONFIG');
  assert.equal(missing.reasonCode, 'MISSING_OWNER_NUMBER');
  assert.equal(missing.jid, null);

  // Placeholder owner number -> BLOCKED_CONFIG
  for (const ph of ['628000000000', '6281234567890', '0000000000', '1234567890']) {
    const blocked = resolveOwnerDestination(
      { ...DEFAULT_ACCOUNT_CONFIG, ownerNumber: ph, ownerDestinationMode: 'OWNER_DM' },
      '6289911122233@s.whatsapp.net'
    );
    assert.equal(blocked.status, 'BLOCKED_CONFIG', `Placeholder ${ph} must be blocked`);
    assert.equal(blocked.jid, null);
  }

  // Repeated digits -> INVALID_OWNER_NUMBER
  const repeated = resolveOwnerDestination(
    { ...DEFAULT_ACCOUNT_CONFIG, ownerNumber: '66666666666', ownerDestinationMode: 'OWNER_DM' },
    null
  );
  assert.equal(repeated.status, 'BLOCKED_CONFIG');
  assert.equal(repeated.reasonCode, 'INVALID_OWNER_NUMBER');

  // Valid OWNER_DM normalizes local format & warns when matching active bot JID
  const sameAsBot = resolveOwnerDestination(
    { ...DEFAULT_ACCOUNT_CONFIG, ownerNumber: '085712345678', ownerDestinationMode: 'OWNER_DM' },
    '6285712345678:4@s.whatsapp.net'
  );
  assert.equal(sameAsBot.status, 'READY');
  assert.equal(sameAsBot.jid, '6285712345678@s.whatsapp.net');
  assert.equal(sameAsBot.warnings.length, 1);

  // SELF_CHAT blocked when disconnected or non-@s.whatsapp.net (@lid)
  const selfOffline = resolveOwnerDestination(
    { ...DEFAULT_ACCOUNT_CONFIG, ownerDestinationMode: 'SELF_CHAT' },
    null
  );
  assert.equal(selfOffline.status, 'BLOCKED_CONFIG');
  assert.equal(selfOffline.reasonCode, 'SELF_CHAT_NOT_CONNECTED');

  const selfLid = resolveOwnerDestination(
    { ...DEFAULT_ACCOUNT_CONFIG, ownerDestinationMode: 'SELF_CHAT' },
    '123456789@lid'
  );
  assert.equal(selfLid.status, 'BLOCKED_CONFIG');

  const selfReady = resolveOwnerDestination(
    { ...DEFAULT_ACCOUNT_CONFIG, ownerDestinationMode: 'SELF_CHAT' },
    '6289911122233:2@s.whatsapp.net'
  );
  assert.equal(selfReady.status, 'READY');
  assert.equal(selfReady.jid, '6289911122233@s.whatsapp.net');

  // CUSTOM_JID rejects placeholder & invalid domain, allows valid @s.whatsapp.net and @g.us
  const customPlaceholder = resolveOwnerDestination(
    { ...DEFAULT_ACCOUNT_CONFIG, ownerDestinationMode: 'CUSTOM_JID', ownerCustomJid: '628000000000@s.whatsapp.net' },
    null
  );
  assert.equal(customPlaceholder.status, 'BLOCKED_CONFIG');
  assert.equal(customPlaceholder.reasonCode, 'CUSTOM_JID_PLACEHOLDER');

  const customBad = resolveOwnerDestination(
    { ...DEFAULT_ACCOUNT_CONFIG, ownerDestinationMode: 'CUSTOM_JID', ownerCustomJid: 'invalid@newsletter' },
    null
  );
  assert.equal(customBad.status, 'BLOCKED_CONFIG');
  assert.equal(customBad.reasonCode, 'INVALID_CUSTOM_JID');

  const customGroup = resolveOwnerDestination(
    { ...DEFAULT_ACCOUNT_CONFIG, ownerDestinationMode: 'CUSTOM_JID', ownerCustomJid: '120363000123456@g.us' },
    null
  );
  assert.equal(customGroup.status, 'READY');
  assert.equal(customGroup.jid, '120363000123456@g.us');
});

test('evaluateNotificationReadiness: unified readiness across Anti-Delete, Anti-Edit, Startup, and View Once', () => {
  const blocked = evaluateNotificationReadiness(
    {
      ...DEFAULT_ACCOUNT_CONFIG,
      ownerNumber: '',
      ownerDestinationMode: 'OWNER_DM',
      antiDeleteMode: 'private',
      antiEditEnabled: true,
      startupMessage: true,
      autoSaveViewOnce: true,
    },
    null
  );
  assert.equal(blocked.antiDelete.status, 'BLOCKED_CONFIG');
  assert.equal(blocked.antiEdit.status, 'BLOCKED_CONFIG');
  assert.equal(blocked.startupNotification.status, 'BLOCKED_CONFIG');
  assert.equal(blocked.viewOnce.status, 'BLOCKED_CONFIG');

  // Anti-Delete chat mode is READY even when OWNER_DM is blocked
  const chatAntiDelete = evaluateNotificationReadiness(
    {
      ...DEFAULT_ACCOUNT_CONFIG,
      ownerNumber: '',
      ownerDestinationMode: 'OWNER_DM',
      antiDeleteMode: 'chat',
      antiEditEnabled: false,
      startupMessage: false,
      autoSaveViewOnce: false,
    },
    null
  );
  assert.equal(chatAntiDelete.antiDelete.status, 'READY');
  assert.equal(chatAntiDelete.antiEdit.status, 'DISABLED');
  assert.equal(chatAntiDelete.startupNotification.status, 'DISABLED');
  assert.equal(chatAntiDelete.viewOnce.status, 'DISABLED');

  // SELF_CHAT connected makes all active owner notifications READY
  const selfReady = evaluateNotificationReadiness(
    {
      ...DEFAULT_ACCOUNT_CONFIG,
      ownerNumber: '',
      ownerDestinationMode: 'SELF_CHAT',
      viewOnceDestinationMode: 'SELF_CHAT',
      antiDeleteMode: 'private',
      antiEditEnabled: true,
      startupMessage: true,
      autoSaveViewOnce: true,
    },
    '6287711223344@s.whatsapp.net'
  );
  assert.equal(selfReady.antiDelete.destinationJid, '6287711223344@s.whatsapp.net');
  assert.equal(selfReady.antiEdit.destinationJid, '6287711223344@s.whatsapp.net');
  assert.equal(selfReady.startupNotification.destinationJid, '6287711223344@s.whatsapp.net');
  assert.equal(selfReady.viewOnce.destinationJid, '6287711223344@s.whatsapp.net');
});

test('WhatsAppAccountRuntime: Anti-Delete, Anti-Edit, testOwnerDestination dry-run, ack check, and persistence isolation', async () => {
  const env = makeEnv();
  try {
    env.db.createAccount({
      id: 'acc-self',
      label: 'Self Chat Account',
      config: {
        ...DEFAULT_ACCOUNT_CONFIG,
        ownerNumber: '',
        ownerDestinationMode: 'SELF_CHAT',
        viewOnceDestinationMode: 'SELF_CHAT',
        antiDeleteMode: 'private',
        antiEditEnabled: true,
        startupMessage: true,
      },
    });
    env.db.createAccount({
      id: 'acc-other',
      label: 'Isolated Account',
      config: {
        ...DEFAULT_ACCOUNT_CONFIG,
        ownerNumber: '',
        ownerDestinationMode: 'OWNER_DM',
      },
    });

    const sentPayloads: Array<{ jid: string; text: string }> = [];
    let returnAckId = true;
    const fakeSock = {
      sendMessage: async (jid: string, content: { text?: string }) => {
        sentPayloads.push({ jid, text: content.text ?? '' });
        return returnAckId ? { key: { id: `ACK-${sentPayloads.length}` } } : { key: {} };
      },
    };

    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-self',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
    });
    const r = rt as unknown as { sock: unknown; state: string; connectedJid: string | null };
    r.sock = fakeSock;
    r.state = 'CONNECTED';
    r.connectedJid = '6289988776655@s.whatsapp.net';

    // Dry-run testOwnerDestination NEVER sends a message
    const dry = await rt.testOwnerDestination();
    assert.equal(dry.dryRun, true);
    assert.equal(dry.sent, false);
    assert.equal(dry.requiresConfirmation, true);
    assert.equal(sentPayloads.length, 0);

    // Explicit confirmSend sends and verifies ackConfirmed=true
    const live = await rt.testOwnerDestination({ confirmSend: true });
    assert.equal(live.sent, true);
    assert.equal(live.ackConfirmed, true);
    assert.equal(live.waMessageId, 'ACK-1');
    assert.equal(sentPayloads[0]?.jid, '6289988776655@s.whatsapp.net');

    // Unacknowledged send returns ackConfirmed=false (never false success)
    returnAckId = false;
    const unacked = await rt.testOwnerDestination({ confirmSend: true });
    assert.equal(unacked.sent, false);
    assert.equal(unacked.ackConfirmed, false);
    assert.equal(unacked.waMessageId, null);

    // Anti-Delete & Anti-Edit route to SELF_CHAT (previously impossible without ownerNumber!)
    returnAckId = true;
    env.db.upsertMessage({
      id: 'm1',
      accountId: 'acc-self',
      chatId: '628111222333@s.whatsapp.net',
      chatType: 'PRIVATE',
      displayName: 'Sender',
      waMessageId: 'WA-DEL-1',
      senderJid: '628111222333@s.whatsapp.net',
      senderName: 'Sender',
      fromMe: false,
      isGroup: false,
      kind: 'TEXT',
      text: 'Secret text before delete',
      caption: null,
      isViewOnce: false,
      timestampMs: Date.now(),
    });
    env.db.upsertMessage({
      id: 'm2',
      accountId: 'acc-self',
      chatId: '628111222333@s.whatsapp.net',
      chatType: 'PRIVATE',
      displayName: 'Sender',
      waMessageId: 'WA-EDIT-1',
      senderJid: '628111222333@s.whatsapp.net',
      senderName: 'Sender',
      fromMe: false,
      isGroup: false,
      kind: 'TEXT',
      text: 'Original text',
      caption: null,
      isViewOnce: false,
      timestampMs: Date.now(),
    });

    await rt.handleMessagesUpdate([
      { key: { remoteJid: '628111222333@s.whatsapp.net', id: 'WA-DEL-1' }, update: { messageStubType: 1 } },
      {
        key: { remoteJid: '628111222333@s.whatsapp.net', id: 'WA-EDIT-1' },
        update: { message: { editedMessage: { message: { conversation: 'Edited text' } } } },
      },
    ]);

    const delMsg = sentPayloads.find((p) => p.text.includes('Anti-Delete'));
    const editMsg = sentPayloads.find((p) => p.text.includes('Anti-Edit'));
    assert.ok(delMsg && delMsg.jid === '6289988776655@s.whatsapp.net', 'Anti-Delete must route via shared resolver');
    assert.ok(editMsg && editMsg.jid === '6289988776655@s.whatsapp.net', 'Anti-Edit must route via shared resolver');

    // Account isolation & restart persistence check
    env.db.close();
    const reopened = new VortexDatabase(env.dbPath);
    try {
      const selfReloaded = reopened.getAccount('acc-self')!;
      const otherReloaded = reopened.getAccount('acc-other')!;
      assert.equal(selfReloaded.config.ownerDestinationMode, 'SELF_CHAT');
      assert.equal(otherReloaded.config.ownerDestinationMode, 'OWNER_DM');
      assert.equal(
        resolveOwnerDestination(otherReloaded.config, null).status,
        'BLOCKED_CONFIG'
      );
    } finally {
      reopened.close();
    }
  } finally {
    fs.rmSync(env.dir, { recursive: true, force: true });
  }
});
