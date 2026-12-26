import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import {
  DEFAULT_ACCOUNT_CONFIG,
  MediaEngine,
  PluginEngine,
  RedactedLogger,
  VortexDatabase,
  WhatsAppAccountRuntime,
  evaluateNotificationReadiness,
  formatAlertIdentity,
  formatAlertMediaKindLabel,
  formatAlertTimestampWib,
  formatWaAgentAlert,
  resolveOwnerDestination,
  splitWhatsAppAlertMessage,
} from '../index.ts';
import { DEFAULT_BOT_CONFIG } from '../../src/core/designTokens.ts';

interface SentCall {
  jid: string;
  content: Record<string, unknown>;
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createMockEnv(opts?: {
  ownerNumber?: string;
  ownerDestinationMode?: 'OWNER_DM' | 'SELF_CHAT' | 'CUSTOM_JID';
  connectedJid?: string;
  connectedName?: string;
  ackIds?: boolean;
  customConfig?: Record<string, unknown>;
}) {
  const dir = makeTempDir('wa-alerts-test-');
  const db = new VortexDatabase(dir);
  const logger = new RedactedLogger();
  const plugins = new PluginEngine(logger);
  const media = new MediaEngine();
  const accountId = 'acc-alert-1';
  db.createAccount({
    id: accountId,
    label: 'Test Account',
    config: {
      ...DEFAULT_ACCOUNT_CONFIG,
      ownerNumber: opts?.ownerNumber ?? '6287778889990',
      ownerDestinationMode: opts?.ownerDestinationMode ?? 'OWNER_DM',
      viewOnceDestinationMode: opts?.ownerDestinationMode ?? 'OWNER_DM',
      ...(opts?.customConfig ?? {}),
    },
  });

  const sent: SentCall[] = [];
  let seq = 1;
  let ackEnabled = opts?.ackIds !== false;
  let receiptCalls = 0;
  let downloaderFn: ((m: WAMessage) => Promise<Buffer>) | null = null;

  const sock = {
    user: {
      id: opts?.connectedJid ?? '6281112223334:5@s.whatsapp.net',
      name: opts?.connectedName ?? 'Surya Owner',
    },
    sendMessage: async (jid: string, content: Record<string, unknown>) => {
      sent.push({ jid, content });
      if (!ackEnabled) return undefined;
      return { key: { id: `OUT-${seq++}`, remoteJid: jid, fromMe: true } };
    },
    readMessages: async () => {
      receiptCalls += 1;
      throw new Error('FORBIDDEN: readMessages must never be called');
    },
    sendReceipt: async () => {
      receiptCalls += 1;
      throw new Error('FORBIDDEN: sendReceipt must never be called');
    },
    sendReceipts: async () => {
      receiptCalls += 1;
      throw new Error('FORBIDDEN: sendReceipts must never be called');
    },
    updateMediaMessage: async (m: WAMessage) => m,
    groupMetadata: async (jid: string) => ({ id: jid, subject: 'Grup Keluarga', participants: [] }),
  } as unknown as WASocket;

  const runtime = new WhatsAppAccountRuntime({
    accountId,
    db,
    logger,
    plugins,
    media,
    events: {},
    mediaDownloader: async (m) => {
      if (!downloaderFn) throw new Error('No mock mediaDownloader configured');
      return downloaderFn(m);
    },
  });
  runtime.attachSocketForTesting(sock, opts?.connectedJid ?? '6281112223334:5@s.whatsapp.net');

  return {
    dir,
    db,
    runtime,
    accountId,
    sent,
    setAckEnabled: (v: boolean) => {
      ackEnabled = v;
    },
    setMediaDownloader: (fn: (m: WAMessage) => Promise<Buffer>) => {
      downloaderFn = fn;
    },
    getReceiptCalls: () => receiptCalls,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeFakeImagePayload(bufText = 'FAKE_PNG_BYTES'): WAMessage {
  return {
    key: { remoteJid: '6285556667778@s.whatsapp.net', id: 'IMG-1', fromMe: false },
    pushName: 'Budi Santoso',
    messageTimestamp: Math.floor(Date.UTC(2026, 11, 26, 7, 35, 20) / 1000), // 2026-12-26 14:35:20 WIB
    message: {
      imageMessage: {
        mimetype: 'image/jpeg',
        caption: 'Foto uji',
        url: 'https://mmg.whatsapp.net/fake',
        mediaKey: Buffer.alloc(32, 7),
      },
    },
  } as unknown as WAMessage;
}

test('1 & 15. Defaults ON for all 5 features in backend and UI designTokens', () => {
  assert.equal(DEFAULT_ACCOUNT_CONFIG.antiDeleteMode, 'private');
  assert.equal(DEFAULT_ACCOUNT_CONFIG.antiEditEnabled, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoDownloadStatus, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoForwardEnabled, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoSaveViewOnce, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.readReceiptPolicy, 'never');
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoReadStatus, false);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.timezone, 'Asia/Jakarta');

  assert.equal(DEFAULT_BOT_CONFIG.antiDeleteMode, 'private');
  assert.equal(DEFAULT_BOT_CONFIG.antiEditEnabled, true);
  assert.equal(DEFAULT_BOT_CONFIG.autoDownloadStatus, true);
  assert.equal(DEFAULT_BOT_CONFIG.autoForwardEnabled, true);
  assert.equal(DEFAULT_BOT_CONFIG.autoSaveViewOnce, true);
});

test('2 & 4. Existing accounts explicitly saved OFF remain OFF across DB reload/migration', () => {
  const dir = makeTempDir('wa-mig-test-');
  try {
    const db1 = new VortexDatabase(dir);
    db1.createAccount({
      id: 'legacy-off',
      label: 'Legacy OFF',
      config: {
        antiDeleteMode: 'off',
        antiEditEnabled: false,
        autoDownloadStatus: false,
        autoForwardEnabled: false,
        autoSaveViewOnce: false,
      },
    });
    db1.createAccount({
      id: 'fresh-new',
      label: 'Fresh New',
    });
    db1.close();

    const db2 = new VortexDatabase(dir);
    const legacy = db2.getAccount('legacy-off')!;
    assert.equal(legacy.config.antiDeleteMode, 'off');
    assert.equal(legacy.config.antiEditEnabled, false);
    assert.equal(legacy.config.autoDownloadStatus, false);
    assert.equal(legacy.config.autoForwardEnabled, false);
    assert.equal(legacy.config.autoSaveViewOnce, false);

    const fresh = db2.getAccount('fresh-new')!;
    assert.equal(fresh.config.antiDeleteMode, 'private');
    assert.equal(fresh.config.antiEditEnabled, true);
    assert.equal(fresh.config.autoDownloadStatus, true);
    assert.equal(fresh.config.autoForwardEnabled, true);
    assert.equal(fresh.config.autoSaveViewOnce, true);
    db2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('10. Owner Destination Resolver returns OWNER_DESTINATION_NOT_CONFIGURED on missing/placeholder and never falls back', () => {
  const empty = resolveOwnerDestination(
    {
      ownerNumber: '',
      ownerDestinationMode: 'OWNER_DM',
      ownerCustomJid: '',
      viewOnceDestinationMode: 'OWNER_DM',
      viewOnceCustomJid: '',
    },
    '6281112223334:1@s.whatsapp.net'
  );
  assert.equal(empty.status, 'BLOCKED_CONFIG');
  assert.equal(empty.jid, null);
  assert.match(empty.error ?? '', /OWNER_DESTINATION_NOT_CONFIGURED/);

  const placeholder = resolveOwnerDestination(
    {
      ownerNumber: '6281234567890',
      ownerDestinationMode: 'OWNER_DM',
      ownerCustomJid: '',
      viewOnceDestinationMode: 'OWNER_DM',
      viewOnceCustomJid: '',
    },
    '6281112223334:1@s.whatsapp.net'
  );
  assert.equal(placeholder.status, 'BLOCKED_CONFIG');
  assert.equal(placeholder.jid, null);
  assert.match(placeholder.error ?? '', /OWNER_DESTINATION_NOT_CONFIGURED/);

  const selfChat = resolveOwnerDestination(
    {
      ownerNumber: '',
      ownerDestinationMode: 'SELF_CHAT',
      ownerCustomJid: '',
      viewOnceDestinationMode: 'SELF_CHAT',
      viewOnceCustomJid: '',
    },
    '6281112223334:1@s.whatsapp.net'
  );
  assert.equal(selfChat.status, 'READY');
  assert.equal(selfChat.jid, '6281112223334@s.whatsapp.net');

  const readiness = evaluateNotificationReadiness(
    {
      ...DEFAULT_ACCOUNT_CONFIG,
      ownerNumber: '',
      ownerDestinationMode: 'OWNER_DM',
      viewOnceDestinationMode: 'OWNER_DM',
    },
    '6281112223334:1@s.whatsapp.net'
  );
  assert.equal(readiness.antiDelete.status, 'BLOCKED_CONFIG');
  assert.equal(readiness.antiEdit.status, 'BLOCKED_CONFIG');
  assert.equal(readiness.viewOnce.status, 'BLOCKED_CONFIG');
  assert.equal(readiness.autoDownloadStatus?.status, 'BLOCKED_CONFIG');
  assert.equal(readiness.autoForward?.status, 'BLOCKED_CONFIG');
});

test('11 & 12. Standard WA AGENT ALERT format, WIB timestamp, identity rules, and lossless long-message splitting', () => {
  // 2026-12-26 07:35:20 UTC === Sabtu, 26 Desember 2026 14:35:20 WIB
  const ts = Date.UTC(2026, 11, 26, 7, 35, 20);
  const wib = formatAlertTimestampWib(ts);
  assert.equal(wib.dateLine, 'Sabtu, 26 Desember 2026');
  assert.equal(wib.timeLine, '14:35:20 WIB');

  assert.equal(
    formatAlertIdentity({ phone: '6281112223334', name: 'Nama Profil Owner' }),
    '6281112223334 · Nama Profil Owner'
  );
  assert.equal(
    formatAlertIdentity({ jid: '6285556667778@s.whatsapp.net', name: '' }),
    '6285556667778'
  );
  assert.equal(formatAlertMediaKindLabel('TEXT'), 'Pesan teks');
  assert.equal(formatAlertMediaKindLabel('IMAGE', { isStatus: true }), 'Status foto');
  assert.equal(formatAlertMediaKindLabel('VIDEO', { isViewOnce: true }), 'View Once · Video');

  const noCaptionAlert = formatWaAgentAlert({
    eventType: 'status_download',
    recipient: '6281112223334 · Surya',
    sender: '6285556667778 · Budi',
    timestampMs: ts,
    kindLabel: 'Status foto',
    body: '',
    hasMedia: true,
  });
  assert.match(noCaptionAlert, /╭━━━〔 🛡️ WA AGENT ALERT 〕/);
  assert.match(noCaptionAlert, /┃ 📥 AUTO DOWNLOAD STATUS/);
  assert.match(noCaptionAlert, /┃ Sab?tu, 26 Desember 2026/);
  assert.match(noCaptionAlert, /┃ 14:35:20 WIB/);
  assert.match(noCaptionAlert, /┃ Tidak ada caption/);
  assert.match(noCaptionAlert, /@ITSME\.CUYA/);
  assert.match(noCaptionAlert, /SURYA ALFARIZKY/);

  // Long message splitting must preserve every single word across numbered parts without truncation.
  const segments = Array.from({ length: 120 }, (_, i) => `BARIS_${String(i + 1).padStart(3, '0')}_KONTEN_PANJANG`);
  const longText = segments.join('\n');
  const parts = splitWhatsAppAlertMessage(
    {
      eventType: 'anti_delete',
      recipient: '6281112223334 · Surya',
      sender: '6285556667778 · Budi',
      timestampMs: ts,
      kindLabel: 'Pesan teks',
      body: longText,
    },
    1200
  );
  assert.ok(parts.length >= 2, 'Expected long message to split into >= 2 parts');
  for (let i = 0; i < parts.length; i += 1) {
    assert.match(parts[i], new RegExp(`Bagian ${i + 1}/${parts.length}`));
    assert.match(parts[i], /6281112223334 · Surya/);
    assert.match(parts[i], /6285556667778 · Budi/);
    assert.match(parts[i], /SURYA ALFARIZKY/);
  }
  const joined = parts.join('\n');
  for (const seg of segments) {
    assert.ok(joined.includes(seg), `Missing segment ${seg} — truncation detected!`);
  }
});

test('5, 6, 3 & 14. Anti Delete (text + real media + dedupe), Anti Edit (before/after), toggle OFF, zero read receipts', async () => {
  const env = createMockEnv({ ownerDestinationMode: 'OWNER_DM', ownerNumber: '6287778889990' });
  const fakePhoto = Buffer.from('REAL_DELETED_IMAGE_BYTES_123');
  env.setMediaDownloader(async () => fakePhoto);
  try {
    // Incoming image message saved before sender revokes it
    await env.runtime.handleMessagesUpsert({
      type: 'notify',
      messages: [makeFakeImagePayload()],
    });
    // Auto Forward also runs (default ON) — verify it sent the real image to Owner DM
    assert.equal(env.sent.length, 1);
    assert.equal(env.sent[0].jid, '6287778889990@s.whatsapp.net');
    assert.ok(Buffer.isBuffer(env.sent[0].content.image));
    assert.deepEqual(env.sent[0].content.image, fakePhoto);
    assert.match(String(env.sent[0].content.caption), /🔁 AUTO FORWARD PRIVATE CHAT/);
    assert.match(String(env.sent[0].content.caption), /Foto uji/);

    // Now simulate sender revoking that image message twice (replay dedupe check)
    await env.runtime.handleMessagesUpdate([
      { key: { remoteJid: '6285556667778@s.whatsapp.net', id: 'IMG-1' }, update: { messageStubType: 1 } },
      { key: { remoteJid: '6285556667778@s.whatsapp.net', id: 'IMG-1' }, update: { messageStubType: 1 } },
    ]);
    assert.equal(env.sent.length, 2, 'Revoke replay must be deduplicated');
    assert.ok(Buffer.isBuffer(env.sent[1].content.image), 'Anti Delete must forward real media buffer');
    assert.deepEqual(env.sent[1].content.image, fakePhoto);
    assert.match(String(env.sent[1].content.caption), /🗑️ ANTI DELETE/);

    // Incoming text message followed by edit
    await env.runtime.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '6285556667778@s.whatsapp.net', id: 'TXT-1', fromMe: false },
          pushName: 'Budi Santoso',
          messageTimestamp: Math.floor(Date.UTC(2026, 11, 26, 7, 40, 0) / 1000),
          message: { conversation: 'Harga awal 100rb' },
        } as unknown as WAMessage,
      ],
    });
    await env.runtime.handleMessagesUpdate([
      {
        key: { remoteJid: '6285556667778@s.whatsapp.net', id: 'TXT-1' },
        update: { message: { editedMessage: { message: { conversation: 'Harga revisi 150rb' } } } },
      },
    ]);
    const editMsg = env.sent[env.sent.length - 1];
    assert.match(String(editMsg.content.text), /✏️ ANTI EDIT/);
    assert.match(String(editMsg.content.text), /SEBELUM:\n┃ Harga awal 100rb/);
    assert.match(String(editMsg.content.text), /SESUDAH:\n┃ Harga revisi 150rb/);

    // Toggle OFF stops forwarding
    env.db.updateAccount(env.accountId, { config: { autoForwardEnabled: false, antiEditEnabled: false } });
    const countBeforeOff = env.sent.length;
    await env.runtime.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '6285556667778@s.whatsapp.net', id: 'TXT-2', fromMe: false },
          pushName: 'Budi Santoso',
          messageTimestamp: Math.floor(Date.UTC(2026, 11, 26, 7, 45, 0) / 1000),
          message: { conversation: 'Tidak boleh diteruskan' },
        } as unknown as WAMessage,
      ],
    });
    assert.equal(env.sent.length, countBeforeOff);
    assert.equal(env.getReceiptCalls(), 0, 'ZERO read receipts must ever be sent');
  } finally {
    env.cleanup();
  }
});

test('7 & 13. Auto Download Status downloads real media, forwards to Owner, dedupes replays, retries after FAILED', async () => {
  const env = createMockEnv({ ownerDestinationMode: 'SELF_CHAT' });
  const statusBytes = Buffer.from('REAL_STATUS_VIDEO_BYTES');
  let dlCalls = 0;
  env.setMediaDownloader(async () => {
    dlCalls += 1;
    return statusBytes;
  });

  const statusMsg = {
    key: {
      remoteJid: 'status@broadcast',
      participant: '6289990001112@s.whatsapp.net',
      id: 'ST-001',
      fromMe: false,
    },
    pushName: 'Rani',
    messageTimestamp: Math.floor(Date.UTC(2026, 11, 26, 8, 0, 0) / 1000),
    message: {
      videoMessage: {
        mimetype: 'video/mp4',
        caption: 'Status sore',
        url: 'https://mmg.whatsapp.net/status-fake',
        mediaKey: Buffer.alloc(32, 3),
      },
    },
  } as unknown as WAMessage;

  try {
    // First attempt without WhatsApp ack -> must record FAILED, NOT SENT
    env.setAckEnabled(false);
    await env.runtime.handleMessagesUpsert({ type: 'notify', messages: [statusMsg] });
    assert.equal(dlCalls, 1);
    assert.equal(
      env.db.hasAutoForwardSent(env.accountId, 'status:ST-001', '6281112223334@s.whatsapp.net'),
      false,
      'Unconfirmed send must NOT be marked SENT'
    );

    // Second attempt with ack -> must reuse downloaded file (dlCalls stays 1) and confirm forward!
    env.setAckEnabled(true);
    await env.runtime.handleMessagesUpsert({ type: 'notify', messages: [statusMsg] });
    assert.equal(dlCalls, 1, 'Already-downloaded status must not re-download from CDN');
    assert.equal(
      env.db.hasAutoForwardSent(env.accountId, 'status:ST-001', '6281112223334@s.whatsapp.net'),
      true
    );
    const lastSent = env.sent[env.sent.length - 1];
    assert.equal(lastSent.jid, '6281112223334@s.whatsapp.net');
    assert.deepEqual(lastSent.content.video, statusBytes);
    assert.match(String(lastSent.content.caption), /📥 AUTO DOWNLOAD STATUS/);
    assert.match(String(lastSent.content.caption), /Status sore/);

    // Third replay -> strictly deduplicated (no extra send)
    const beforeReplay = env.sent.length;
    await env.runtime.handleMessagesUpsert({ type: 'notify', messages: [statusMsg] });
    assert.equal(env.sent.length, beforeReplay);
    assert.equal(env.getReceiptCalls(), 0);
  } finally {
    env.cleanup();
  }
});

test('8. Auto Forward sends real GIF/PTT/Sticker/Document, preserves replyContext, skips fromMe and groups', async () => {
  const env = createMockEnv({ ownerDestinationMode: 'OWNER_DM', ownerNumber: '6287778889990' });
  const mediaBytes = Buffer.from('MEDIA_REAL_CONTENT');
  env.setMediaDownloader(async () => mediaBytes);

  try {
    // 1. Outgoing message (fromMe=true) -> skipped
    await env.runtime.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '6285556667778@s.whatsapp.net', id: 'ME-1', fromMe: true },
          message: { conversation: 'Pesan keluar sendiri' },
        } as unknown as WAMessage,
      ],
    });
    assert.equal(env.sent.length, 0);

    // 2. Group message -> skipped by Auto Forward Private Chat
    await env.runtime.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '120363000111@g.us', participant: '6285556667778@s.whatsapp.net', id: 'GRP-1', fromMe: false },
          pushName: 'Budi',
          message: { conversation: 'Halo grup' },
        } as unknown as WAMessage,
      ],
    });
    assert.equal(env.sent.length, 0);

    // 3. GIF message -> forwarded with gifPlayback: true
    await env.runtime.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '6285556667778@s.whatsapp.net', id: 'GIF-1', fromMe: false },
          pushName: 'Budi',
          messageTimestamp: Math.floor(Date.UTC(2026, 11, 26, 8, 5, 0) / 1000),
          message: {
            videoMessage: {
              mimetype: 'video/mp4',
              gifPlayback: true,
              url: 'https://mmg.whatsapp.net/gif',
              mediaKey: Buffer.alloc(32, 2),
            },
          },
        } as unknown as WAMessage,
      ],
    });
    assert.equal(env.sent.length, 1);
    assert.equal(env.sent[0].content.gifPlayback, true);
    assert.deepEqual(env.sent[0].content.video, mediaBytes);
    assert.match(String(env.sent[0].content.caption), /GIF/);

    // 4. Voice note (ptt=true) -> sends real audio with ptt=true AND alert text message
    await env.runtime.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '6285556667778@s.whatsapp.net', id: 'VN-1', fromMe: false },
          pushName: 'Budi',
          messageTimestamp: Math.floor(Date.UTC(2026, 11, 26, 8, 6, 0) / 1000),
          message: {
            audioMessage: {
              mimetype: 'audio/ogg; codecs=opus',
              ptt: true,
              url: 'https://mmg.whatsapp.net/vn',
              mediaKey: Buffer.alloc(32, 4),
            },
          },
        } as unknown as WAMessage,
      ],
    });
    assert.equal(env.sent.length, 3);
    assert.equal(env.sent[1].content.ptt, true);
    assert.deepEqual(env.sent[1].content.audio, mediaBytes);
    assert.match(String(env.sent[2].content.text), /Voice note/);

    // 5. Document with fileName + replyContext
    await env.runtime.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '6285556667778@s.whatsapp.net', id: 'DOC-1', fromMe: false },
          pushName: 'Budi',
          messageTimestamp: Math.floor(Date.UTC(2026, 11, 26, 8, 7, 0) / 1000),
          message: {
            documentMessage: {
              mimetype: 'application/pdf',
              fileName: 'laporan.pdf',
              caption: 'Tolong cek',
              url: 'https://mmg.whatsapp.net/doc',
              mediaKey: Buffer.alloc(32, 5),
              contextInfo: {
                stanzaId: 'PREV-1',
                participant: '6287778889990@s.whatsapp.net',
                quotedMessage: { conversation: 'Kirim file ya' },
              },
            },
          },
        } as unknown as WAMessage,
      ],
    });
    assert.equal(env.sent.length, 4);
    assert.equal(env.sent[3].content.fileName, 'laporan.pdf');
    assert.match(String(env.sent[3].content.caption), /laporan\.pdf/);
    assert.match(String(env.sent[3].content.caption), /Kirim file ya/);
    assert.equal(env.getReceiptCalls(), 0);
  } finally {
    env.cleanup();
  }
});

test('9. View Once uses standardized alert, rejects non-View-Once messages, and fails closed when unconfirmed', async () => {
  const env = createMockEnv({ ownerDestinationMode: 'OWNER_DM', ownerNumber: '6287778889990' });
  const voBytes = Buffer.from('REAL_VO_SECRET_IMAGE');
  env.setMediaDownloader(async () => voBytes);
  try {
    // Ordinary non-View-Once message -> MUST NOT trigger View Once alert
    await env.runtime.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '6285556667778@s.whatsapp.net', id: 'ORD-1', fromMe: false },
          pushName: 'Budi',
          message: { conversation: 'Biasa aja' },
        } as unknown as WAMessage,
      ],
    });
    const acct = env.db.getAccount(env.accountId)!;
    const rejected = await env.runtime.forwardViewOnceToDestination(
      '6285556667778@s.whatsapp.net',
      'ORD-1',
      'reaction',
      acct
    );
    assert.equal(rejected.delivered, false);
    assert.equal(rejected.status, 'NOT_ATTEMPTED');

    // Genuine View Once image -> succeeds with standardized VIEW ONCE alert
    env.sent.length = 0;
    const voMsg = {
      key: { remoteJid: '6285556667778@s.whatsapp.net', id: 'VO-1', fromMe: false },
      pushName: 'Budi',
      messageTimestamp: Math.floor(Date.UTC(2026, 11, 26, 8, 10, 0) / 1000),
      message: {
        viewOnceMessageV2: {
          message: {
            imageMessage: {
              viewOnce: true,
              mimetype: 'image/jpeg',
              caption: 'Rahasia VO',
              url: 'https://mmg.whatsapp.net/vo',
              mediaKey: Buffer.alloc(32, 9),
            },
          },
        },
      },
    } as unknown as WAMessage;

    await env.runtime.handleMessagesUpsert({ type: 'notify', messages: [voMsg] });
    const voRes = await env.runtime.forwardViewOnceToDestination(
      '6285556667778@s.whatsapp.net',
      'VO-1',
      'autosave',
      acct
    );
    assert.equal(voRes.delivered, true);
    assert.equal(voRes.status, 'SENT_CONFIRMED');
    const lastVo = env.sent[env.sent.length - 1];
    assert.deepEqual(lastVo.content.image, voBytes);
    assert.match(String(lastVo.content.caption), /👁️ VIEW ONCE/);
    assert.match(String(lastVo.content.caption), /Rahasia VO/);
    assert.equal(env.getReceiptCalls(), 0);
  } finally {
    env.cleanup();
  }
});
