import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import { VortexDatabase } from '../database.ts';
import { RedactedLogger } from '../logger.ts';
import { MediaEngine } from '../mediaEngine.ts';
import { PluginEngine } from '../pluginEngine.ts';
import { buildAllVortexPlugins } from '../plugins/index.ts';
import { WhatsAppAccountRuntime, unwrapMessageContent } from '../whatsappRuntime.ts';
import { isViewOnceEnvelope } from '../messageCache.ts';

function createTempEnv(label: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `vortex-vo-race-${label}-`));
  const db = new VortexDatabase(dir);
  const logger = new RedactedLogger(200);
  const media = new MediaEngine();
  const plugins = new PluginEngine(logger);
  for (const p of buildAllVortexPlugins({ db, media })) {
    plugins.register(p);
  }
  return {
    dir,
    db,
    logger,
    media,
    plugins,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeFakeSocket() {
  const sent: Array<{ jid: string; content: Record<string, unknown> }> = [];
  const relayed: Array<{ jid: string; msg: Record<string, unknown> }> = [];
  const readCalls: unknown[] = [];
  let endCount = 0;
  let logoutCount = 0;
  const sock = {
    user: { id: '628111000111:1@s.whatsapp.net' },
    sendMessage: async (jid: string, content: Record<string, unknown>) => {
      sent.push({ jid, content });
      return { key: { id: `sent-${sent.length}`, remoteJid: jid, fromMe: true } };
    },
    relayMessage: async (jid: string, msg: Record<string, unknown>) => {
      relayed.push({ jid, msg });
      return 'relayed-1';
    },
    readMessages: async (keys: unknown[]) => {
      readCalls.push(keys);
    },
    updateMediaMessage: async (m: WAMessage) => m,
    end: () => {
      endCount += 1;
    },
    logout: async () => {
      logoutCount += 1;
    },
    ev: {
      removeAllListeners: () => undefined,
    },
  } as unknown as WASocket;
  return {
    sock,
    sent,
    relayed,
    readCalls,
    getEndCount: () => endCount,
    getLogoutCount: () => logoutCount,
  };
}

const VALID_KEY_32 = Buffer.alloc(32, 7);

function makeViewOnceImageMsg(id: string, chatId: string, opts?: { withPayload?: boolean; caption?: string }): WAMessage {
  const withPayload = opts?.withPayload !== false;
  return {
    key: { remoteJid: chatId, id, fromMe: false },
    pushName: 'Alice',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: {
      viewOnceMessageV2: {
        message: {
          imageMessage: {
            mimetype: 'image/jpeg',
            caption: opts?.caption ?? 'Secret pic',
            ...(withPayload
              ? {
                  url: 'https://mmg.whatsapp.net/o1/v/t62.7118-24/sample',
                  directPath: '/o1/v/t62.7118-24/sample',
                  mediaKey: VALID_KEY_32,
                }
              : {}),
          },
        },
      },
    },
  } as unknown as WAMessage;
}

function makeVvCommandMsg(cmdId: string, chatId: string, targetId: string, cmdText = '.vv'): WAMessage {
  return {
    key: { remoteJid: chatId, id: cmdId, fromMe: true },
    pushName: 'Owner',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: {
      extendedTextMessage: {
        text: cmdText,
        contextInfo: {
          stanzaId: targetId,
          participant: chatId,
          quotedMessage: {
            viewOnceMessageV2: {
              message: {
                imageMessage: {
                  mimetype: 'image/jpeg',
                  // Intentionally stripped (no url, directPath, mediaKey) like a real quoted view-once reply
                },
              },
            },
          },
        },
      },
    },
  } as unknown as WAMessage;
}

test('V01: race condition — .vv fired while view-once pre-download is still in flight awaits single download', async () => {
  const env = createTempEnv('v01');
  try {
    env.db.createAccount({ id: 'acc-1', label: 'A1' });
    env.db.updateAccount('acc-1', { config: { autoSaveViewOnce: false, ownerNumber: '628111000111' } });
    const fake = makeFakeSocket();
    let downloadCalls = 0;
    const expectedBytes = Buffer.from('FAKE_JPEG_BYTES_RACE_SAFE_TEST');

    let releaseDownload!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseDownload = resolve;
    });

    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-1',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => {
        downloadCalls += 1;
        await gate;
        return expectedBytes;
      },
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');

    const chatId = '628999000111@s.whatsapp.net';
    const voId = 'VO-RACE-1';

    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg(voId, chatId)] });
    assert.equal(rt.getViewOnceStatus(voId)?.status, 'DOWNLOAD_IN_PROGRESS');

    // Immediately trigger .vv AND .retrieve while pre-download is still blocked
    const vvPromise = rt.handleMessagesUpsert({ type: 'notify', messages: [makeVvCommandMsg('CMD-1', chatId, voId, '.vv')] });
    const retPromise = rt.handleMessagesUpsert({ type: 'notify', messages: [makeVvCommandMsg('CMD-2', chatId, voId, '.retrieve')] });

    // Release the single in-flight download
    releaseDownload();
    await Promise.all([vvPromise, retPromise]);

    assert.equal(downloadCalls, 1, 'Expected exactly 1 download call despite concurrent pre-download, .vv, and .retrieve');
    assert.equal(rt.getViewOnceStatus(voId)?.status, 'DOWNLOAD_SUCCESS');
    assert.equal(rt.voCache.has(voId), true);
    const mediaSends = fake.sent.filter((s) => Buffer.isBuffer(s.content.image));
    assert.equal(mediaSends.length, 2, 'Both .vv and .retrieve should receive recovered bytes');
    assert.deepEqual(mediaSends[0].content.image, expectedBytes);
    assert.deepEqual(mediaSends[1].content.image, expectedBytes);
  } finally {
    env.cleanup();
  }
});

test('V02: concurrent .vv, .save, and emoji reaction share 1 single download and persist to voCache', async () => {
  const env = createTempEnv('v02');
  try {
    env.db.createAccount({ id: 'acc-1', label: 'A1' });
    env.db.updateAccount('acc-1', { config: { autoSaveViewOnce: false, ownerNumber: '628111000111', saveEmojis: ['❤️'] } });
    const fake = makeFakeSocket();
    let downloadCalls = 0;
    const expectedBytes = Buffer.from('FAKE_BYTES_SHARED_CACHE');

    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-1',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => {
        downloadCalls += 1;
        await new Promise((r) => setTimeout(r, 30));
        return expectedBytes;
      },
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');

    const chatId = '628999000222@s.whatsapp.net';
    const voId = 'VO-SHARED-1';
    const reactionMsg = {
      key: { remoteJid: chatId, id: 'REACT-1', fromMe: true },
      message: {
        reactionMessage: {
          text: '❤️',
          key: { remoteJid: chatId, id: voId },
        },
      },
    } as unknown as WAMessage;

    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg(voId, chatId)] });
    await Promise.all([
      rt.handleMessagesUpsert({ type: 'notify', messages: [makeVvCommandMsg('CMD-A', chatId, voId, '.vv')] }),
      rt.handleMessagesUpsert({ type: 'notify', messages: [makeVvCommandMsg('CMD-B', chatId, voId, '.save')] }),
      rt.handleMessagesUpsert({ type: 'notify', messages: [reactionMsg] }),
    ]);
    await new Promise((r) => setTimeout(r, 60));

    assert.equal(downloadCalls, 1);
    assert.equal(rt.getViewOnceStatus(voId)?.status, 'DOWNLOAD_SUCCESS');
    assert.equal(rt.voCache.has(voId), true);
  } finally {
    env.cleanup();
  }
});

test('V03: missing media payload marks PAYLOAD_UNAVAILABLE and never treats metadata as DOWNLOAD_SUCCESS', async () => {
  const env = createTempEnv('v03');
  try {
    env.db.createAccount({ id: 'acc-1', label: 'A1' });
    env.db.updateAccount('acc-1', { config: { autoSaveViewOnce: false, ownerNumber: '628111000111' } });
    const fake = makeFakeSocket();
    let downloadCalls = 0;

    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-1',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => {
        downloadCalls += 1;
        return Buffer.from('should-not-run');
      },
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');

    const chatId = '628999000333@s.whatsapp.net';
    const voId = 'VO-MISSING-PAYLOAD';

    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg(voId, chatId, { withPayload: false })] });
    assert.equal(rt.getViewOnceStatus(voId)?.status, 'PAYLOAD_UNAVAILABLE');
    assert.equal(rt.voCache.has(voId), false);
    assert.equal(downloadCalls, 0);

    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeVvCommandMsg('CMD-M', chatId, voId, '.vv')] });
    assert.equal(rt.getViewOnceStatus(voId)?.status, 'PAYLOAD_UNAVAILABLE');
    const textReplies = fake.sent.filter((s) => typeof s.content.text === 'string').map((s) => String(s.content.text));
    assert.ok(textReplies.some((t) => t.includes('PAYLOAD_UNAVAILABLE')));
  } finally {
    env.cleanup();
  }
});

test('V04: expired CDN error sets PAYLOAD_EXPIRED; generic error sets DOWNLOAD_FAILED', async () => {
  const env = createTempEnv('v04');
  try {
    env.db.createAccount({ id: 'acc-1', label: 'A1' });
    env.db.updateAccount('acc-1', { config: { autoSaveViewOnce: false, ownerNumber: '628111000111' } });
    const fake = makeFakeSocket();
    let mode: 'expired' | 'network' = 'expired';

    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-1',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => {
        if (mode === 'expired') throw new Error('Request failed with status code 410 Gone (expired)');
        throw new Error('ECONNRESET socket hang up');
      },
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');

    const chatId = '628999000444@s.whatsapp.net';

    mode = 'expired';
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg('VO-EXP', chatId)] });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(rt.getViewOnceStatus('VO-EXP')?.status, 'PAYLOAD_EXPIRED');
    assert.equal(rt.voCache.has('VO-EXP'), false);

    mode = 'network';
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg('VO-ERR', chatId)] });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(rt.getViewOnceStatus('VO-ERR')?.status, 'DOWNLOAD_FAILED');
    assert.equal(rt.voCache.has('VO-ERR'), false);
  } finally {
    env.cleanup();
  }
});

test('V05: restart persistence — new runtime instance recovers bytes from disk voCache without downloading again', async () => {
  const env = createTempEnv('v05');
  try {
    env.db.createAccount({ id: 'acc-1', label: 'A1' });
    env.db.updateAccount('acc-1', { config: { autoSaveViewOnce: true, ownerNumber: '628111000111' } });
    const fake1 = makeFakeSocket();
    let downloads1 = 0;
    const expectedBytes = Buffer.from('PERSISTED_ACROSS_RESTART_BYTES');

    const rt1 = new WhatsAppAccountRuntime({
      accountId: 'acc-1',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => {
        downloads1 += 1;
        return expectedBytes;
      },
    });
    rt1.attachSocketForTesting(fake1.sock, '628111000111:1@s.whatsapp.net');
    const chatId = '628999000555@s.whatsapp.net';
    await rt1.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg('VO-PERSIST', chatId)] });
    assert.equal(downloads1, 1);
    await rt1.stop();

    // Create a brand new runtime instance simulating app restart
    const fake2 = makeFakeSocket();
    let downloads2 = 0;
    const rt2 = new WhatsAppAccountRuntime({
      accountId: 'acc-1',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => {
        downloads2 += 1;
        throw new Error('Should not hit network on disk cache hit');
      },
    });
    rt2.attachSocketForTesting(fake2.sock, '628111000111:1@s.whatsapp.net');
    await rt2.handleMessagesUpsert({ type: 'notify', messages: [makeVvCommandMsg('CMD-AFTER-RESTART', chatId, 'VO-PERSIST', '.vv')] });

    assert.equal(downloads2, 0);
    assert.equal(rt2.getViewOnceStatus('VO-PERSIST')?.status, 'DOWNLOAD_SUCCESS');
    const mediaSends = fake2.sent.filter((s) => Buffer.isBuffer(s.content.image));
    assert.equal(mediaSends.length, 1);
    assert.deepEqual(mediaSends[0].content.image, expectedBytes);
  } finally {
    env.cleanup();
  }
});

test('V06: unknown message structures are never classified as View Once', () => {
  const unknownPayload = {
    futureUnknownMessage: { foo: 'bar', viewOnce: true },
  };
  assert.equal(isViewOnceEnvelope(unknownPayload), false);
  assert.equal(unwrapMessageContent(unknownPayload).isViewOnce, false);

  const nonBoolViewOnce = {
    imageMessage: { mimetype: 'image/jpeg', viewOnce: 'yes' },
  };
  assert.equal(isViewOnceEnvelope(nonBoolViewOnce), false);
  assert.equal(unwrapMessageContent(nonBoolViewOnce).isViewOnce, false);

  const validDirectBool = {
    imageMessage: { mimetype: 'image/jpeg', viewOnce: true },
  };
  assert.equal(isViewOnceEnvelope(validDirectBool), true);
  assert.equal(unwrapMessageContent(validDirectBool).isViewOnce, true);
});

test('V07: multi-account isolation & logout clears only logged-out account cache', async () => {
  const env = createTempEnv('v07');
  try {
    env.db.createAccount({ id: 'acc-a', label: 'A' });
    env.db.createAccount({ id: 'acc-b', label: 'B' });
    env.db.updateAccount('acc-a', { config: { autoSaveViewOnce: true } });
    env.db.updateAccount('acc-b', { config: { autoSaveViewOnce: true } });
    const fakeA = makeFakeSocket();
    const fakeB = makeFakeSocket();

    const rtA = new WhatsAppAccountRuntime({
      accountId: 'acc-a',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => Buffer.from('BYTES_A'),
    });
    const rtB = new WhatsAppAccountRuntime({
      accountId: 'acc-b',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => {
        throw new Error('Account B failure must not corrupt Account A');
      },
    });
    rtA.attachSocketForTesting(fakeA.sock, '628111000111:1@s.whatsapp.net');
    rtB.attachSocketForTesting(fakeB.sock, '628222000222:1@s.whatsapp.net');

    await rtA.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg('VO-ISO-1', '1@s.whatsapp.net')] });
    await rtB.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg('VO-ISO-2', '2@s.whatsapp.net')] });

    assert.equal(rtA.voCache.has('VO-ISO-1'), true);
    assert.equal(rtB.voCache.has('VO-ISO-2'), false);
    assert.equal(rtB.getViewOnceStatus('VO-ISO-2')?.status, 'DOWNLOAD_FAILED');

    // Logout Account B — Account A cache must stay intact
    await rtB.logoutAndClearAuth();
    assert.equal(rtB.voCache.size(), 0);
    assert.equal(rtB.msgCache.size(), 0);
    assert.equal(rtB.getViewOnceStatus('VO-ISO-2'), null);
    assert.equal(rtA.voCache.has('VO-ISO-1'), true);
    assert.equal(rtA.getViewOnceStatus('VO-ISO-1')?.status, 'DOWNLOAD_SUCCESS');

    // Logout Account A — clears Account A cleanly
    await rtA.logoutAndClearAuth();
    assert.equal(rtA.voCache.size(), 0);
    assert.equal(rtA.msgCache.size(), 0);
    assert.equal(rtA.getViewOnceStatus('VO-ISO-1'), null);
  } finally {
    env.cleanup();
  }
});

test('V08: socket lifecycle — stale socket late close ignored, stop cancels reconnect timer, permanent logged_out halts retry', async () => {
  const env = createTempEnv('v08');
  try {
    env.db.createAccount({ id: 'acc-lc', label: 'LC' });
    const oldSock = makeFakeSocket();
    const newSock = makeFakeSocket();

    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-lc',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
    });

    rt.attachSocketForTesting(newSock.sock, '628111000111:1@s.whatsapp.net');
    // Calling private handleConnectionUpdate with stale oldSock must NOT touch newSock state
    await (rt as unknown as {
      handleConnectionUpdate: (u: unknown, s: WASocket | null) => Promise<void>;
    }).handleConnectionUpdate(
      { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 }, message: 'Logged out' } } },
      oldSock.sock
    );
    assert.equal(rt.getSnapshot().state, 'CONNECTED', 'Stale old socket close must not mutate active socket state');

    // Transient disconnect moves to RECONNECTING with active nextReconnectAt timer
    await rt.handleConnectionUpdateForTesting({
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: 428 }, message: 'Connection closed' } },
    });
    assert.equal(rt.getSnapshot().state, 'RECONNECTING');
    assert.ok(rt.getSnapshot().nextReconnectAt !== null);

    // Calling stop() during RECONNECTING must cancel timer and stay STOPPED
    await rt.stop();
    assert.equal(rt.getSnapshot().state, 'STOPPED');
    assert.equal(rt.getSnapshot().nextReconnectAt, null);

    // Logged out (401) must stop permanently with no reconnect timer scheduled
    rt.attachSocketForTesting(newSock.sock, '628111000111:1@s.whatsapp.net');
    await rt.handleConnectionUpdateForTesting({
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: 401 }, message: 'Logged out' } },
    });
    assert.equal(rt.getSnapshot().state, 'LOGGED_OUT');
    assert.equal(rt.getSnapshot().nextReconnectAt, null);
  } finally {
    env.cleanup();
  }
});

test('V09: readReceiptPolicy defaults to never and Studio Inbox viewing never sends WhatsApp read receipts', async () => {
  const env = createTempEnv('v09');
  try {
    const acc = env.db.createAccount({ id: 'acc-rr', label: 'RR' });
    assert.equal(acc.config.readReceiptPolicy, 'never');
    const fake = makeFakeSocket();
    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-rr',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');

    const chatId = '628999000999@s.whatsapp.net';
    await rt.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: chatId, id: 'MSG-RR-1', fromMe: false },
          pushName: 'Bob',
          messageTimestamp: Math.floor(Date.now() / 1000),
          message: { conversation: 'Hello without blue ticks' },
        } as unknown as WAMessage,
      ],
    });

    // Opening in Studio Inbox only marks viewedInInboxAt, never receiptSentAt
    env.db.markChatViewedLocally('acc-rr', chatId);
    const msgs = env.db.listMessages('acc-rr', chatId, { limit: 10 }).items;
    assert.equal(msgs.length, 1);
    assert.ok(msgs[0].viewedInInboxAt !== null);
    assert.equal(msgs[0].receiptSentAt, null);
    assert.equal(fake.readCalls.length, 0);
  } finally {
    env.cleanup();
  }
});

test('V10: autoSaveViewOnce=true with expired/failed download calls downloader exactly once (no double pre-download)', async () => {
  const env = createTempEnv('v10');
  try {
    env.db.createAccount({ id: 'acc-once', label: 'ONCE' });
    env.db.updateAccount('acc-once', { config: { autoSaveViewOnce: true } });
    const fake = makeFakeSocket();
    let calls = 0;

    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-once',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => {
        calls += 1;
        throw new Error('HTTP 410 Gone (expired)');
      },
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');

    await rt.handleMessagesUpsert({
      type: 'notify',
      messages: [makeViewOnceImageMsg('VO-FAIL-ONCE', '628999000111@s.whatsapp.net')],
    });
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(calls, 1, 'Failed autoSaveViewOnce must not trigger a second pre-download call');
    assert.equal(rt.getViewOnceStatus('VO-FAIL-ONCE')?.status, 'PAYLOAD_EXPIRED');
    assert.equal(rt.voCache.has('VO-FAIL-ONCE'), false);
  } finally {
    env.cleanup();
  }
});

test('V11: logoutAndClearAuth during in-flight View-Once download blocks late write back to voCache/status', async () => {
  const env = createTempEnv('v11');
  try {
    env.db.createAccount({ id: 'acc-race-logout', label: 'RL' });
    env.db.updateAccount('acc-race-logout', { config: { autoSaveViewOnce: false } });
    const fake = makeFakeSocket();
    let releaseDownload!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseDownload = resolve;
    });

    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-race-logout',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => {
        await gate;
        return Buffer.from('STALE_LOGGED_OUT_BYTES');
      },
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');

    await rt.handleMessagesUpsert({
      type: 'notify',
      messages: [makeViewOnceImageMsg('VO-LATE-LOGOUT', '628999000111@s.whatsapp.net')],
    });
    assert.equal(rt.getViewOnceStatus('VO-LATE-LOGOUT')?.status, 'DOWNLOAD_IN_PROGRESS');

    await rt.logoutAndClearAuth();
    releaseDownload();
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(rt.voCache.size(), 0, 'Late post-logout download must NOT repopulate voCache');
    assert.equal(rt.getViewOnceStatus('VO-LATE-LOGOUT'), null, 'Late post-logout download must NOT repopulate viewOnceStates');
  } finally {
    env.cleanup();
  }
});

test('V12: ViewOnceCache prevents filename collisions (AB:1 vs AB/1) and repairs deleted disk files', async () => {
  const env = createTempEnv('v12');
  try {
    env.db.createAccount({ id: 'acc-col', label: 'COL' });
    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-col',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
    });
    const bytesA = Buffer.from('MEDIA_FOR_COLON_ID');
    const bytesB = Buffer.from('MEDIA_FOR_SLASH_ID');

    await rt.voCache.save({
      id: 'AB:1',
      type: 'image',
      kind: 'IMAGE',
      mediaKeyField: 'imageMessage',
      mimeType: 'image/jpeg',
      buffer: bytesA,
    });
    await rt.voCache.save({
      id: 'AB/1',
      type: 'image',
      kind: 'IMAGE',
      mediaKeyField: 'imageMessage',
      mimeType: 'image/jpeg',
      buffer: bytesB,
    });

    assert.deepEqual(await rt.voCache.read('AB:1'), bytesA);
    assert.deepEqual(await rt.voCache.read('AB/1'), bytesB);

    // Delete underlying file externally and verify save() repairs it
    const entry = rt.voCache.get('AB:1');
    assert.ok(entry);
    fs.rmSync(entry!.file, { force: true });
    assert.equal(rt.voCache.has('AB:1'), false);

    const bytesRepaired = Buffer.from('MEDIA_REPAIRED');
    const saved = await rt.voCache.save({
      id: 'AB:1',
      type: 'image',
      kind: 'IMAGE',
      mediaKeyField: 'imageMessage',
      mimeType: 'image/jpeg',
      buffer: bytesRepaired,
    });
    assert.equal(saved, true);
    assert.deepEqual(await rt.voCache.read('AB:1'), bytesRepaired);
  } finally {
    env.cleanup();
  }
});

test('V13: stop() preserves database messages and auth directory on disk', async () => {
  const env = createTempEnv('v13');
  try {
    env.db.createAccount({ id: 'acc-keep', label: 'KEEP' });
    const fake = makeFakeSocket();
    const authDir = path.join(env.dir, 'accounts', 'acc-keep', 'auth');
    fs.mkdirSync(authDir, { recursive: true });
    const credsPath = path.join(authDir, 'creds.json');
    fs.writeFileSync(credsPath, JSON.stringify({ registered: true }), 'utf8');

    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-keep',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');
    await rt.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '628999000888@s.whatsapp.net', id: 'KEEP-MSG-1', fromMe: false },
          pushName: 'Carol',
          messageTimestamp: Math.floor(Date.now() / 1000),
          message: { conversation: 'Persist across stop' },
        } as unknown as WAMessage,
      ],
    });

    await rt.stop();

    assert.equal(fs.existsSync(credsPath), true, 'stop() must preserve WhatsApp auth session files');
    const msgs = env.db.listMessages('acc-keep', '628999000888@s.whatsapp.net', { limit: 10 }).items;
    assert.equal(msgs.length, 1, 'stop() must preserve stored SQLite messages');
    assert.equal(msgs[0].text, 'Persist across stop');
  } finally {
    env.cleanup();
  }
});

test('V14: .save and .vv me verify confirmed delivery to resolved destination (never false success)', async () => {
  const env = createTempEnv('v14');
  try {
    env.db.createAccount({ id: 'acc-v14', label: 'V14' });
    env.db.updateAccount('acc-v14', {
      config: {
        autoSaveViewOnce: false,
        ownerNumber: '628777888999',
        viewOnceDestinationMode: 'OWNER_DM',
      },
    });
    const fake = makeFakeSocket();
    const expectedBytes = Buffer.from('V14_CONFIRMED_MEDIA');
    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-v14',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => expectedBytes,
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');

    const chatId = '628999111222@s.whatsapp.net';
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg('VO-V14', chatId)] });
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeVvCommandMsg('CMD-SAVE-14', chatId, 'VO-V14', '.save')] });
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeVvCommandMsg('CMD-VVME-14', chatId, 'VO-V14', '.vv me')] });

    const mediaToOwner = fake.sent.filter(
      (s) => s.jid === '628777888999@s.whatsapp.net' && Buffer.isBuffer(s.content.image)
    );
    assert.equal(mediaToOwner.length, 2, '.save and .vv me must deliver to explicit OWNER_DM, never bot SELF_CHAT');
    const replies = fake.sent.filter((s) => s.jid === chatId && typeof s.content.text === 'string').map((s) => String(s.content.text));
    assert.ok(replies.some((t) => t.includes('id:') && t.toLowerCase().includes('saved')));
  } finally {
    env.cleanup();
  }
});

test('V15: unconfirmed sendMessage (no messageId) never replies "Saved"', async () => {
  const env = createTempEnv('v15');
  try {
    env.db.createAccount({ id: 'acc-v15', label: 'V15' });
    env.db.updateAccount('acc-v15', {
      config: {
        autoSaveViewOnce: false,
        viewOnceDestinationMode: 'SELF_CHAT',
      },
    });
    const fake = makeFakeSocket();
    const origSend = fake.sock.sendMessage.bind(fake.sock);
    (fake.sock as unknown as { sendMessage: typeof fake.sock.sendMessage }).sendMessage = async (
      jid: string,
      content: Record<string, unknown>
    ) => {
      if (Buffer.isBuffer(content.image)) {
        // Simulate unconfirmed WhatsApp send (missing key.id)
        fake.sent.push({ jid, content });
        return { key: {} } as never;
      }
      return origSend(jid, content as never);
    };

    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-v15',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => Buffer.from('V15_UNCONFIRMED'),
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');

    const chatId = '628999333444@s.whatsapp.net';
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg('VO-V15', chatId)] });
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeVvCommandMsg('CMD-SAVE-15', chatId, 'VO-V15', '.save')] });

    const textReplies = fake.sent.filter((s) => s.jid === chatId && typeof s.content.text === 'string').map((s) => String(s.content.text));
    assert.ok(!textReplies.some((t) => t.toLowerCase().includes('saved media copy')), 'Must NOT falsely report Saved when messageId is missing');
    assert.ok(textReplies.some((t) => t.toLowerCase().includes('gagal') || t.toLowerCase().includes('fail') || t.toLowerCase().includes('konfirmasi') || t.toLowerCase().includes('not confirmed')));
  } finally {
    env.cleanup();
  }
});

test('V16: reaction trigger forwards genuine View Once ONLY and ignores normal images', async () => {
  const env = createTempEnv('v16');
  try {
    env.db.createAccount({ id: 'acc-v16', label: 'V16' });
    env.db.updateAccount('acc-v16', {
      config: {
        autoSaveViewOnce: false,
        autoForwardEnabled: false,
        viewOnceAutoReaction: true,
        viewOnceReactionAnyEmoji: true,
        viewOnceDestinationMode: 'SELF_CHAT',
      },
    });
    const fake = makeFakeSocket();
    let dlCalls = 0;
    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-v16',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => {
        dlCalls += 1;
        return Buffer.from('V16_REACT_BYTES');
      },
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');

    const chatId = '628999555666@s.whatsapp.net';
    // Normal non-View-Once image
    await rt.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: chatId, id: 'NORM-IMG-1', fromMe: false },
          messageTimestamp: Math.floor(Date.now() / 1000),
          message: { imageMessage: { mimetype: 'image/jpeg', url: 'https://mmg.whatsapp.net/x', directPath: '/x', mediaKey: VALID_KEY_32 } },
        } as unknown as WAMessage,
      ],
    });
    const dlAfterNormalInbox = dlCalls;
    await rt.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: chatId, id: 'REACT-NORM', fromMe: true },
          message: { reactionMessage: { text: '🔥', key: { remoteJid: chatId, id: 'NORM-IMG-1' } } },
        } as unknown as WAMessage,
      ],
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(dlCalls, dlAfterNormalInbox, 'Reaction on normal image must NOT trigger View Once download');
    assert.equal(fake.sent.filter((s) => Buffer.isBuffer(s.content.image)).length, 0, 'Reaction on normal image must NOT forward media');

    // Genuine View Once image
    const dlBeforeVo = dlCalls;
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg('VO-V16', chatId)] });
    await rt.handleMessagesUpsert({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: chatId, id: 'REACT-VO', fromMe: true },
          message: { reactionMessage: { text: '🔥', key: { remoteJid: chatId, id: 'VO-V16' } } },
        } as unknown as WAMessage,
      ],
    });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(dlCalls - dlBeforeVo, 1);
    const forwarded = fake.sent.filter((s) => s.jid === '628111000111@s.whatsapp.net' && Buffer.isBuffer(s.content.image));
    assert.equal(forwarded.length, 1);
  } finally {
    env.cleanup();
  }
});

test('V17: single-character reply trigger fires on genuine View Once only and ignores multi-char replies', async () => {
  const env = createTempEnv('v17');
  try {
    env.db.createAccount({ id: 'acc-v17', label: 'V17' });
    env.db.updateAccount('acc-v17', {
      config: {
        autoSaveViewOnce: false,
        viewOnceAutoReply: true,
        viewOnceDestinationMode: 'CUSTOM_JID',
        viewOnceCustomJid: '628555666777@s.whatsapp.net',
      },
    });
    const fake = makeFakeSocket();
    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-v17',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => Buffer.from('V17_REPLY_BYTES'),
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');

    const chatId = '628999777888@s.whatsapp.net';
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg('VO-V17', chatId)] });

    // Multi-char reply must NOT trigger
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeVvCommandMsg('R-MULTI', chatId, 'VO-V17', 'ok')] });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(fake.sent.filter((s) => s.jid === '628555666777@s.whatsapp.net').length, 0);

    // Single emoji reply MUST trigger and deliver to CUSTOM_JID
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeVvCommandMsg('R-ONE', chatId, 'VO-V17', '👌')] });
    await new Promise((r) => setTimeout(r, 60));
    const delivered = fake.sent.filter((s) => s.jid === '628555666777@s.whatsapp.net' && Buffer.isBuffer(s.content.image));
    assert.equal(delivered.length, 1);
  } finally {
    env.cleanup();
  }
});

test('V18: OWNER_DM mode does NOT fall back to connected bot JID when ownerNumber is missing or placeholder', async () => {
  const env = createTempEnv('v18');
  try {
    env.db.createAccount({ id: 'acc-v18', label: 'V18' });
    env.db.updateAccount('acc-v18', {
      config: {
        autoSaveViewOnce: false,
        ownerNumber: '6281234567890', // placeholder
        viewOnceDestinationMode: 'OWNER_DM',
      },
    });
    const fake = makeFakeSocket();
    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-v18',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => Buffer.from('V18_BYTES'),
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');

    const dest = rt.getViewOnceDestination();
    assert.equal(dest.jid, null);
    assert.ok(dest.error !== null);

    const chatId = '628999000123@s.whatsapp.net';
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg('VO-V18', chatId)] });
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeVvCommandMsg('CMD-SAVE-18', chatId, 'VO-V18', '.save')] });

    // Must not silently send to bot JID or back to sender chat
    assert.equal(fake.sent.filter((s) => Buffer.isBuffer(s.content.image)).length, 0);
  } finally {
    env.cleanup();
  }
});

test('V19: delivery deduplication prevents duplicate forwards across reaction + single-char reply + autosave', async () => {
  const env = createTempEnv('v19');
  try {
    env.db.createAccount({ id: 'acc-v19', label: 'V19' });
    env.db.updateAccount('acc-v19', {
      config: {
        autoSaveViewOnce: true,
        viewOnceAutoReaction: true,
        viewOnceReactionAnyEmoji: true,
        viewOnceAutoReply: true,
        viewOnceDestinationMode: 'SELF_CHAT',
      },
    });
    const fake = makeFakeSocket();
    let dlCalls = 0;
    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-v19',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
      mediaDownloader: async () => {
        dlCalls += 1;
        return Buffer.from('V19_DEDUP_BYTES');
      },
    });
    rt.attachSocketForTesting(fake.sock, '628111000111:1@s.whatsapp.net');

    const chatId = '628999000456@s.whatsapp.net';
    await rt.handleMessagesUpsert({ type: 'notify', messages: [makeViewOnceImageMsg('VO-V19', chatId)] });
    await Promise.all([
      rt.handleMessagesUpsert({
        type: 'notify',
        messages: [
          {
            key: { remoteJid: chatId, id: 'REACT-V19', fromMe: true },
            message: { reactionMessage: { text: '💾', key: { remoteJid: chatId, id: 'VO-V19' } } },
          } as unknown as WAMessage,
        ],
      }),
      rt.handleMessagesUpsert({ type: 'notify', messages: [makeVvCommandMsg('REPLY-V19', chatId, 'VO-V19', 'x')] }),
    ]);
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(dlCalls, 1, 'Expected exactly 1 download');
    const delivered = fake.sent.filter((s) => s.jid === '628111000111@s.whatsapp.net' && Buffer.isBuffer(s.content.image));
    assert.equal(delivered.length, 1, 'Expected exactly 1 forwarded copy despite autosave + reaction + reply');
    assert.equal(fake.readCalls.length, 0, 'Must never call sock.readMessages()');
  } finally {
    env.cleanup();
  }
});
