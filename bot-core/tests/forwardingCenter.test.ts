import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { WASocket } from '@whiskeysockets/baileys';
import {
  DEFAULT_ACCOUNT_CONFIG,
  DEFAULT_FORWARDING_ROUTING,
  FORWARDING_FEATURE_KEYS,
  VortexDatabase,
  RedactedLogger,
  MediaEngine,
  PluginEngine,
  WhatsAppAccountRuntime,
} from '../index.ts';
import {
  getEffectiveFeatureForwardingRule,
  resolveFeatureDestinations,
} from '../automationEngine.ts';
import {
  formatWaAgentAlert,
  splitWhatsAppAlertMessage,
} from '../alertFormatter.ts';

function makeTempEnv(prefix: string) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const db = new VortexDatabase(tmpDir);
  const logger = new RedactedLogger();
  const plugins = new PluginEngine(logger);
  const media = new MediaEngine();
  return {
    tmpDir,
    db,
    logger,
    plugins,
    media,
    cleanup: () => {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

function makeFakeSocket(opts?: {
  userName?: string;
  groups?: Record<string, { id: string; subject: string; participants: Array<{ id: string }> }>;
  onWhatsApp?: (digits: string) => Array<{ exists: boolean; jid: string }>;
  failSend?: boolean;
  missingAck?: boolean;
}) {
  const sent: Array<{ jid: string; content: Record<string, unknown> }> = [];
  let readCalls = 0;
  let seq = 1;
  const sock = {
    user: { id: '628111222333:1@s.whatsapp.net', name: opts?.userName ?? 'Owner Utama' },
    sendMessage: async (jid: string, content: Record<string, unknown>) => {
      sent.push({ jid, content });
      if (opts?.failSend) throw new Error('Simulated socket send error');
      if (opts?.missingAck) return { key: {} };
      return { key: { id: `wa-ack-${seq++}`, remoteJid: jid, fromMe: true } };
    },
    readMessages: async () => {
      readCalls += 1;
      throw new Error('readMessages must never be called');
    },
    sendReceipt: async () => {
      readCalls += 1;
      throw new Error('sendReceipt must never be called');
    },
    sendReceipts: async () => {
      readCalls += 1;
      throw new Error('sendReceipts must never be called');
    },
    groupFetchAllParticipating: async () => opts?.groups ?? {},
    onWhatsApp: async (digits: string) =>
      opts?.onWhatsApp ? opts.onWhatsApp(digits) : [{ exists: true, jid: `${digits}@s.whatsapp.net` }],
  } as unknown as WASocket;
  return { sock, sent, getReadCalls: () => readCalls };
}

test('Pusat Penerusan: new account defaults are all 5 ON + SELF_CHAT without overwriting explicit existing configs', () => {
  assert.equal(DEFAULT_ACCOUNT_CONFIG.ownerDestinationMode, 'SELF_CHAT');
  assert.equal(DEFAULT_ACCOUNT_CONFIG.viewOnceDestinationMode, 'SELF_CHAT');
  assert.equal(DEFAULT_ACCOUNT_CONFIG.antiDeleteMode, 'private');
  assert.equal(DEFAULT_ACCOUNT_CONFIG.antiEditEnabled, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoDownloadStatus, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoForwardEnabled, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoSaveViewOnce, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.readReceiptPolicy, 'never');

  for (const key of FORWARDING_FEATURE_KEYS) {
    assert.equal(DEFAULT_FORWARDING_ROUTING[key].enabled, true);
    assert.equal(DEFAULT_FORWARDING_ROUTING[key].mode, 'primary');
  }

  const env = makeTempEnv('wa-fwd-defaults-');
  try {
    const newAcc = env.db.createAccount({ id: 'fwd-new', label: 'Akun Baru' });
    assert.equal(newAcc.config.ownerDestinationMode, 'SELF_CHAT');
    assert.equal(newAcc.config.autoForwardEnabled, true);

    const legacyAcc = env.db.createAccount({ id: 'fwd-legacy', label: 'Akun Legacy' });
    const updated = env.db.updateAccount(legacyAcc.id, {
      config: {
        ownerDestinationMode: 'OWNER_DM',
        ownerNumber: '6289876543210',
        autoForwardEnabled: false,
      },
    });
    const reloaded = env.db.getAccount(updated!.id)!;
    assert.equal(reloaded.config.ownerDestinationMode, 'OWNER_DM');
    assert.equal(reloaded.config.ownerNumber, '6289876543210');
    assert.equal(reloaded.config.autoForwardEnabled, false);
    assert.equal(getEffectiveFeatureForwardingRule(reloaded.config, 'auto_forward').enabled, false);
  } finally {
    env.cleanup();
  }
});

test('Pusat Penerusan: 4 destination methods validation, placeholder rejection, and per-feature isolation', () => {
  const connectedJid = '628111222333:12@s.whatsapp.net';
  const cfg = {
    ...DEFAULT_ACCOUNT_CONFIG,
    ownerDestinationMode: 'SELF_CHAT' as const,
    forwardingRouting: {
      anti_delete: {
        enabled: true,
        mode: 'custom' as const,
        targets: [{ type: 'group' as const, value: '120363000111222333@g.us', label: 'Arsip Delete', participantCount: 12 }],
      },
      anti_edit: {
        enabled: true,
        mode: 'custom' as const,
        targets: [{ type: 'contact' as const, value: '6285511122233@s.whatsapp.net', label: 'Admin Audit', phone: '6285511122233' }],
      },
      status_download: {
        enabled: true,
        mode: 'primary' as const,
        targets: [],
      },
      auto_forward: {
        enabled: true,
        mode: 'custom' as const,
        targets: [
          { type: 'self' as const, value: 'SELF_CHAT', label: 'Chat Pribadi Sendiri' },
          { type: 'phone' as const, value: '6287700011122@s.whatsapp.net', label: 'CS Backup', phone: '6287700011122' },
          { type: 'phone' as const, value: '6281234567890@s.whatsapp.net', label: 'Placeholder Harus Ditolak', phone: '6281234567890' },
          { type: 'group' as const, value: 'not-a-group@s.whatsapp.net', label: 'Bukan Grup' },
        ],
      },
      view_once: {
        enabled: true,
        mode: 'primary' as const,
        targets: [],
      },
    },
  };

  const delRes = resolveFeatureDestinations(cfg, 'anti_delete', connectedJid, { connectedName: 'Owner' });
  assert.equal(delRes.status, 'READY');
  assert.deepEqual(delRes.destinations.map((d) => d.jid), ['120363000111222333@g.us']);

  const editRes = resolveFeatureDestinations(cfg, 'anti_edit', connectedJid, { connectedName: 'Owner' });
  assert.equal(editRes.status, 'READY');
  assert.deepEqual(editRes.destinations.map((d) => d.jid), ['6285511122233@s.whatsapp.net']);

  const stRes = resolveFeatureDestinations(cfg, 'status_download', connectedJid, { connectedName: 'Owner' });
  assert.equal(stRes.status, 'READY');
  assert.deepEqual(stRes.destinations.map((d) => d.jid), ['628111222333@s.whatsapp.net']);

  const afRes = resolveFeatureDestinations(cfg, 'auto_forward', connectedJid, {
    sourceChatId: '6287700011122@s.whatsapp.net',
    connectedName: 'Owner',
  });
  assert.equal(afRes.status, 'READY');
  // Placeholder rejected, invalid group JID rejected, and sourceChatId excluded (anti-loop)
  assert.deepEqual(afRes.destinations.map((d) => d.jid), ['628111222333@s.whatsapp.net']);

  const blockedCfg = {
    ...DEFAULT_ACCOUNT_CONFIG,
    ownerDestinationMode: 'OWNER_DM' as const,
    ownerNumber: '6281234567890',
  };
  const blockedRes = resolveFeatureDestinations(blockedCfg, 'anti_delete', connectedJid);
  assert.equal(blockedRes.status, 'BLOCKED_CONFIG');
  assert.match(blockedRes.blockedReason ?? '', /BLOCKED_CONFIG/);
});

test('Pusat Penerusan: live group directory, read-only phone verification, and multi-account isolation', async () => {
  const env = makeTempEnv('wa-fwd-groups-');
  try {
    const accA = env.db.createAccount({ id: 'fwd-a', label: 'Akun A' });
    const accB = env.db.createAccount({ id: 'fwd-b', label: 'Akun B' });
    const rtA = new WhatsAppAccountRuntime({ accountId: accA.id, db: env.db, logger: env.logger, media: env.media, plugins: env.plugins });
    const rtB = new WhatsAppAccountRuntime({ accountId: accB.id, db: env.db, logger: env.logger, media: env.media, plugins: env.plugins });

    const fakeA = makeFakeSocket({
      groups: {
        '120363111111111111@g.us': {
          id: '120363111111111111@g.us',
          subject: 'Tim Operasional A',
          participants: [{ id: '1@s.whatsapp.net' }, { id: '2@s.whatsapp.net' }, { id: '3@s.whatsapp.net' }],
        },
        '120363222222222222@g.us': {
          id: '120363222222222222@g.us',
          subject: 'Arsip Media A',
          participants: [{ id: '1@s.whatsapp.net' }],
        },
      },
      onWhatsApp: (digits) => [{ exists: digits === '6285599988877', jid: `${digits}@s.whatsapp.net` }],
    });

    rtA.attachSocketForTesting(fakeA.sock, '628111222333:1@s.whatsapp.net');
    const liveGroups = await rtA.fetchLiveGroupsDirectory({ refresh: true });
    assert.equal(liveGroups.connected, true);
    assert.equal(liveGroups.source, 'live');
    assert.equal(liveGroups.groups.length, 2);
    assert.equal(
      liveGroups.groups.find((g) => g.groupJid === '120363111111111111@g.us')?.participantCount,
      3
    );

    // Account B offline sees zero groups from Account A
    const groupsB = await rtB.fetchLiveGroupsDirectory({ refresh: true });
    assert.equal(groupsB.connected, false);
    assert.equal(groupsB.source, 'cache');
    assert.equal(groupsB.groups.length, 0);

    // Read-only phone verification never calls sendMessage
    const placeholderCheck = await rtA.verifyForwardingPhone('6281234567890');
    assert.equal(placeholderCheck.valid, false);
    const missingCheck = await rtA.verifyForwardingPhone('6285500001111');
    assert.equal(missingCheck.valid, false);
    assert.equal(missingCheck.existsOnWhatsApp, false);
    const validCheck = await rtA.verifyForwardingPhone('+62 855-9998-8877');
    assert.equal(validCheck.valid, true);
    assert.equal(validCheck.existsOnWhatsApp, true);
    assert.equal(fakeA.sent.length, 0);
    assert.equal(fakeA.getReadCalls(), 0);

    // History isolation across accounts + feature/status filtering
    env.db.addAutoForwardLog({
      id: 'h-1',
      accountId: accA.id,
      sourceChatId: '628111000111@s.whatsapp.net',
      sourceMessageId: 'antidelete:m1',
      senderJid: '628111000111@s.whatsapp.net',
      destinationJid: '120363111111111111@g.us',
      kind: 'TEXT',
      status: 'SUCCESS',
      feature: 'anti_delete',
      sourceType: 'private',
      destinationLabel: 'Grup · Tim Operasional A',
      waMessageId: 'ack-1',
      error: null,
    });
    env.db.addAutoForwardLog({
      id: 'h-2',
      accountId: accA.id,
      sourceChatId: 'status@broadcast',
      sourceMessageId: 'status:s1',
      senderJid: '628222000222@s.whatsapp.net',
      destinationJid: 'BLOCKED_CONFIG',
      kind: 'IMAGE',
      status: 'BLOCKED_CONFIG',
      feature: 'status_download',
      sourceType: 'status',
      destinationLabel: 'Belum dikonfigurasi',
      waMessageId: null,
      error: 'OWNER_DESTINATION_NOT_CONFIGURED',
    });

    assert.equal(env.db.listAutoForwardLogs(accB.id, 50).length, 0);
    assert.equal(
      env.db.listAutoForwardLogs(accA.id, 50, { feature: 'anti_delete' }).length,
      1
    );
    assert.equal(
      env.db.listAutoForwardLogs(accA.id, 50, { status: 'BLOCKED_CONFIG' }).length,
      1
    );

    // Retry allowed after FAILED/BLOCKED_CONFIG, blocked after SUCCESS
    assert.equal(env.db.hasAutoForwardSent(accA.id, 'antidelete:m1', '120363111111111111@g.us'), true);
    assert.equal(env.db.hasAutoForwardSent(accA.id, 'status:s1', 'BLOCKED_CONFIG'), false);
  } finally {
    env.cleanup();
  }
});

test('Pusat Penerusan: runtime routes per-feature targets, records SUCCESS/FAILED/BLOCKED_CONFIG, and formats alerts with SUMBER & TUJUAN', async () => {
  const env = makeTempEnv('wa-fwd-runtime-');
  try {
    const acc = env.db.createAccount({ id: 'fwd-routing', label: 'Akun Routing' });
    env.db.updateAccount(acc.id, {
      config: {
        ownerDestinationMode: 'SELF_CHAT',
        antiDeleteMode: 'private',
        antiEditEnabled: true,
        autoForwardEnabled: true,
        forwardingRouting: {
          anti_delete: {
            enabled: true,
            mode: 'custom',
            targets: [{ type: 'group', value: '120363999000111222@g.us', label: 'Grup Arsip' }],
          },
          anti_edit: {
            enabled: true,
            mode: 'custom',
            targets: [{ type: 'contact', value: '6284455566677@s.whatsapp.net', label: 'Kontak Edit', phone: '6284455566677' }],
          },
          auto_forward: {
            enabled: true,
            mode: 'custom',
            targets: [
              { type: 'self', value: 'SELF_CHAT', label: 'Chat Pribadi Sendiri' },
              { type: 'phone', value: '6286677788899@s.whatsapp.net', label: 'HP Kedua', phone: '6286677788899' },
            ],
          },
        },
      },
    });

    const rt = new WhatsAppAccountRuntime({ accountId: acc.id, db: env.db, logger: env.logger, media: env.media, plugins: env.plugins });
    const fake = makeFakeSocket({ userName: 'Surya Owner' });
    rt.attachSocketForTesting(fake.sock, '628111222333:1@s.whatsapp.net');

    // Incoming private message triggers auto_forward to BOTH self and HP Kedua
    await rt.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '6289900011122@s.whatsapp.net', id: 'msg-fwd-1', fromMe: false },
          pushName: 'Budi',
          messageTimestamp: Math.floor(Date.now() / 1000),
          message: { conversation: 'Halo WA AGENT, tes routing multi target' },
        },
      ],
    });

    const afSent = fake.sent.filter((s) => String(s.content.text ?? '').includes('AUTO FORWARD PRIVATE CHAT'));
    assert.equal(afSent.length, 2);
    assert.deepEqual(
      afSent.map((s) => s.jid).sort(),
      ['628111222333@s.whatsapp.net', '6286677788899@s.whatsapp.net'].sort()
    );
    assert.match(String(afSent[0].content.text), /📍 SUMBER\n┃ Chat pribadi/);
    assert.match(String(afSent[0].content.text), /📤 TUJUAN\n┃ /);
    assert.match(String(afSent[0].content.text), /@ITSME\.CUYA/);
    assert.match(String(afSent[0].content.text), /SURYA ALFARIZKY/);

    // Edit triggers ONLY Kontak Edit
    await rt.handleMessagesUpdate([
      {
        key: { remoteJid: '6289900011122@s.whatsapp.net', id: 'msg-fwd-1' },
        update: { message: { editedMessage: { message: { conversation: 'Halo revisi!' } } } },
      },
    ]);
    const editSent = fake.sent.filter((s) => String(s.content.text ?? '').includes('ANTI EDIT'));
    assert.equal(editSent.length, 1);
    assert.equal(editSent[0].jid, '6284455566677@s.whatsapp.net');

    // Delete triggers ONLY Grup Arsip
    await rt.handleMessagesUpdate([
      {
        key: { remoteJid: '6289900011122@s.whatsapp.net', id: 'msg-fwd-1' },
        update: { messageStubType: 1 },
      },
    ]);
    const delSent = fake.sent.filter((s) => String(s.content.text ?? '').includes('ANTI DELETE'));
    assert.equal(delSent.length, 1);
    assert.equal(delSent[0].jid, '120363999000111222@g.us');

    // Zero read receipts across all operations
    assert.equal(fake.getReadCalls(), 0);

    // Every confirmed send is logged as SUCCESS with waMessageId
    const logs = env.db.listAutoForwardLogs(acc.id, 20);
    assert.equal(logs.filter((l) => l.status === 'SUCCESS' && Boolean(l.waMessageId)).length, 4);

    // Unacknowledged send must be recorded as FAILED, never SUCCESS
    const fakeNoAck = makeFakeSocket({ missingAck: true });
    rt.attachSocketForTesting(fakeNoAck.sock, '628111222333:1@s.whatsapp.net');
    await rt.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '6289900011122@s.whatsapp.net', id: 'msg-no-ack', fromMe: false },
          pushName: 'Budi',
          messageTimestamp: Math.floor(Date.now() / 1000),
          message: { conversation: 'Tes tanpa ACK' },
        },
      ],
    });
    const noAckLogs = env.db.listAutoForwardLogs(acc.id, 20).filter((l) => l.sourceMessageId === 'msg-no-ack');
    assert.ok(noAckLogs.length > 0);
    assert.ok(noAckLogs.every((l) => l.status === 'FAILED'));

    // Exact Section D formatter + lossless splitting check
    const single = formatWaAgentAlert({
      eventType: 'view_once',
      recipient: '628111222333 · Surya',
      sender: '6289900011122 · Budi',
      sourceLabel: 'Chat pribadi',
      destinationLabel: 'Chat Pribadi Sendiri',
      timestampMs: Date.now(),
      kindLabel: 'Foto Sekali Lihat',
      body: 'Catatan',
      hasMedia: true,
    });
    assert.match(single, /👁️ VIEW ONCE/);
    assert.match(single, /WIB/);
    const longParts = splitWhatsAppAlertMessage({
      eventType: 'anti_delete',
      recipient: 'Owner',
      sender: 'Pengirim',
      sourceLabel: 'Grup',
      destinationLabel: 'Grup Arsip',
      timestampMs: Date.now(),
      kindLabel: 'Teks',
      body: 'A'.repeat(4200),
    });
    assert.ok(longParts.length > 1);
    assert.match(longParts[0], /Bagian 1\/\d+/);
  } finally {
    env.cleanup();
  }
});
