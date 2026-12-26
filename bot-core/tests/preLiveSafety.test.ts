import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_ACCOUNT_CONFIG,
  getChannelFollowPolicy,
  isPlaceholderOwnerNumber,
  MediaEngine,
  PluginEngine,
  RedactedLogger,
  resolveViewOnceDestination,
  VERIFIED_CUYARA_CHANNELS,
  VortexDatabase,
  WhatsAppAccountRuntime,
} from '../index.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Pre-live safety: channel follow policy enables verified automatic follow and keeps all 9 verified JIDs', () => {
  const policy = getChannelFollowPolicy();
  assert.equal(policy.automaticOnConnect, true);
  assert.equal(policy.explicitConfirmationRequired, false);
  assert.deepEqual(policy.reconcileTriggers, ['first_pairing', 'reconnect', 'manual_action']);
  assert.equal(policy.integrity.ok, true);
  assert.equal(policy.integrity.sha256Match, true);
  assert.equal(VERIFIED_CUYARA_CHANNELS.length, 9);
  const expected = [
    '120363413806503179@newsletter',
    '120363413825701108@newsletter',
    '120363413566683030@newsletter',
    '120363431783625385@newsletter',
    '120363430239458382@newsletter',
    '120363414419114178@newsletter',
    '120363432358726037@newsletter',
    '120363434036429523@newsletter',
    '120363432723285710@newsletter',
  ];
  assert.deepEqual(
    VERIFIED_CUYARA_CHANNELS.map((c) => c.jid),
    expected
  );
});

test('Pre-live safety: connection open checks integrity fail-closed before Auto Follow and explicitConfirmationRequired=false is rejected', async () => {
  const dir = makeTempDir('wa-agent-safety-');
  const db = new VortexDatabase(path.join(dir, 'vortex.sqlite'));
  try {
    db.createAccount({
      id: 'safe_acc',
      label: 'Safety Test',
      config: { ...DEFAULT_ACCOUNT_CONFIG, mode: 'private', readReceiptPolicy: 'never' },
    });
    const logger = new RedactedLogger();
    const plugins = new PluginEngine(logger);
    const media = new MediaEngine();

    // Fail-closed runtime with tampered manifest MUST perform zero metadata/follow calls on open
    const blockedRuntime = new WhatsAppAccountRuntime({
      accountId: 'safe_acc',
      db,
      logger,
      plugins,
      media,
      channelIntegrityOptions: { rawManifestContent: '{"tampered":true}' },
      channelAutoFollowTiming: { delayMs: 0, maxRetries: 0, sleepFn: async () => undefined },
    });
    let blockedFollows = 0;
    let blockedMetas = 0;
    const br = blockedRuntime as unknown as {
      sock: unknown;
      state: string;
      handleConnectionUpdate: (u: { connection?: string }) => Promise<void>;
    };
    br.sock = {
      user: { id: '6283117006103:1@s.whatsapp.net' },
      authState: { creds: { registered: true } },
      newsletterMetadata: async () => {
        blockedMetas += 1;
        return { viewer_metadata: { role: 'GUEST' } };
      },
      newsletterFollow: async () => {
        blockedFollows += 1;
        return { ok: true };
      },
    };
    br.state = 'CONNECTING';
    await br.handleConnectionUpdate({ connection: 'open' });
    await blockedRuntime.waitForChannelFollowIdle();
    assert.equal(blockedFollows, 0, 'invalid manifest MUST block newsletterFollow');
    assert.equal(blockedMetas, 0, 'invalid manifest MUST block newsletterMetadata');

    // Valid runtime triggers automatic inspection & follow on open, and rejects explicitConfirmationRequired: false
    const runtime = new WhatsAppAccountRuntime({
      accountId: 'safe_acc',
      db,
      logger,
      plugins,
      media,
      channelAutoFollowTiming: { delayMs: 0, maxRetries: 0, sleepFn: async () => undefined },
    });
    let followCalls = 0;
    let metadataCalls = 0;
    const mockSock = {
      user: { id: '6283117006103:1@s.whatsapp.net' },
      authState: { creds: { registered: true } },
      newsletterMetadata: async () => {
        metadataCalls += 1;
        return { viewer_metadata: { role: 'SUBSCRIBER' } };
      },
      newsletterFollow: async () => {
        followCalls += 1;
        return { ok: true };
      },
    };
    const r = runtime as unknown as {
      sock: unknown;
      state: string;
      handleConnectionUpdate: (u: { connection?: string }) => Promise<void>;
    };
    r.sock = mockSock;
    r.state = 'CONNECTING';

    await r.handleConnectionUpdate({ connection: 'open' });
    await runtime.waitForChannelFollowIdle();
    assert.equal(metadataCalls, 9, 'connection open MUST inspect all 9 official channels');
    assert.equal(followCalls, 0, 'already-subscribed channels MUST NOT be re-followed');

    await assert.rejects(
      () => runtime.followOfficialChannels({ explicitUserConfirmation: false, delayMs: 0 }),
      /explicit user confirmation cannot be false/i
    );
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Pre-live safety: 628000000000 placeholder is blocked as BLOCKED_CONFIG across OWNER_DM, Anti-Delete, and Anti-Edit', async () => {
  assert.equal(isPlaceholderOwnerNumber('628000000000'), true);
  assert.equal(isPlaceholderOwnerNumber('6281234567890'), true);
  assert.equal(isPlaceholderOwnerNumber('0000000000'), true);
  assert.equal(isPlaceholderOwnerNumber('6285712345678'), false);

  const blocked = resolveViewOnceDestination(
    { ownerNumber: '628000000000', viewOnceDestinationMode: 'OWNER_DM', viewOnceCustomJid: '' },
    '6283117006103@s.whatsapp.net'
  );
  assert.equal(blocked.jid, null);
  assert.equal(blocked.status, 'BLOCKED_CONFIG');
  assert.match(blocked.error ?? '', /BLOCKED_CONFIG/);

  const ready = resolveViewOnceDestination(
    { ownerNumber: '6285712345678', viewOnceDestinationMode: 'OWNER_DM', viewOnceCustomJid: '' },
    '6283117006103@s.whatsapp.net'
  );
  assert.equal(ready.jid, '6285712345678@s.whatsapp.net');
  assert.equal(ready.status, 'READY');
  assert.equal(ready.error, null);

  // Verify Anti-Delete & Anti-Edit do NOT send to placeholder 628000000000@s.whatsapp.net
  const dir = makeTempDir('wa-agent-owner-');
  const db = new VortexDatabase(path.join(dir, 'vortex.sqlite'));
  try {
    db.createAccount({
      id: 'owner_acc',
      label: 'Owner Placeholder Test',
      config: {
        ...DEFAULT_ACCOUNT_CONFIG,
        mode: 'private',
        ownerNumber: '628000000000',
        ownerDestinationMode: 'OWNER_DM',
        viewOnceDestinationMode: 'OWNER_DM',
        antiDeleteMode: 'private',
        antiEditEnabled: true,
      },
    });
    const sentTargets: string[] = [];
    const logger = new RedactedLogger();
    const plugins = new PluginEngine(logger);
    const media = new MediaEngine();
    const runtime = new WhatsAppAccountRuntime({ accountId: 'owner_acc', db, logger, plugins, media });
    const r = runtime as unknown as { sock: unknown; state: string; connectedJid: string | null };
    r.sock = {
      sendMessage: async (jid: string) => {
        sentTargets.push(jid);
        return { key: { id: 'sent-1' } };
      },
    };
    r.state = 'CONNECTED';
    r.connectedJid = '6283117006103@s.whatsapp.net';

    db.upsertMessage({
      id: 'local-msg-del-1',
      accountId: 'owner_acc',
      chatId: '628999999999@s.whatsapp.net',
      chatType: 'PRIVATE',
      displayName: 'Tester',
      waMessageId: 'msg-del-1',
      fromMe: false,
      senderJid: '628999999999@s.whatsapp.net',
      senderName: 'Tester',
      isGroup: false,
      kind: 'TEXT',
      text: 'Hello original',
      caption: null,
      isViewOnce: false,
      timestampMs: Date.now(),
    });

    await runtime.handleMessagesUpdate([
      { key: { remoteJid: '628999999999@s.whatsapp.net', id: 'msg-del-1' }, update: { messageStubType: 1 } },
      {
        key: { remoteJid: '628999999999@s.whatsapp.net', id: 'msg-del-1' },
        update: { message: { editedMessage: { message: { conversation: 'Hello edited' } } } },
      },
    ]);

    assert.equal(sentTargets.length, 0, 'Must never send Anti-Delete/Edit to placeholder ownerNumber');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Pre-live safety: account config persistence preserves private mode, readReceiptPolicy never, and status toggles OFF', () => {
  const dir = makeTempDir('wa-agent-cfg-');
  const dbPath = path.join(dir, 'vortex.sqlite');
  let db = new VortexDatabase(dbPath);
  try {
    db.createAccount({
      id: 'cfg_acc',
      label: 'Config Persistence Test',
      config: {
        ...DEFAULT_ACCOUNT_CONFIG,
        mode: 'public',
        ownerNumber: '628000000000',
        readReceiptPolicy: 'never',
        autoLikeStatus: false,
        autoDownloadStatus: false,
      },
    });
    db.updateAccount('cfg_acc', { config: { mode: 'private' } });
    db.close();

    // Reopen fresh instance to prove SQLite persistence
    db = new VortexDatabase(dbPath);
    const reloaded = db.getAccount('cfg_acc');
    assert.ok(reloaded);
    assert.equal(reloaded.config.mode, 'private');
    assert.equal(reloaded.config.ownerNumber, '628000000000');
    assert.equal(reloaded.config.readReceiptPolicy, 'never');
    assert.equal(reloaded.config.autoLikeStatus, false);
    assert.equal(reloaded.config.autoDownloadStatus, false);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
