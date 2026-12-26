import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  AUTO_FOLLOW_CHANNELS,
  DEFAULT_ACCOUNT_CONFIG,
  MediaEngine,
  PluginEngine,
  RedactedLogger,
  VERIFIED_CUYARA_CHANNELS,
  VortexDatabase,
  WhatsAppAccountRuntime,
  normalizePermanentNewsletterJids,
} from '../index.ts';
import type { WAMessage } from '@whiskeysockets/baileys';

const EXPECTED_CUYARA_JIDS = [
  '120363413825701108@newsletter',
  '120363413566683030@newsletter',
  '120363431783625385@newsletter',
  '120363430239458382@newsletter',
  '120363414419114178@newsletter',
  '120363432358726037@newsletter',
  '120363434036429523@newsletter',
  '120363432723285710@newsletter',
];

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function attachMockConnectedSocket(runtime: WhatsAppAccountRuntime, mockSock: Record<string, unknown>): void {
  const rt = runtime as unknown as {
    sock: unknown;
    state: string;
    stopping: boolean;
    connectedJid: string;
  };
  rt.sock = mockSock;
  rt.state = 'CONNECTED';
  rt.stopping = false;
  rt.connectedJid = '6280000000001@s.whatsapp.net';
}

test('Priority 1: AUTO_FOLLOW_CHANNELS matches all 8 active verified CUYARA-Core @newsletter JIDs', () => {
  assert.deepEqual([...AUTO_FOLLOW_CHANNELS], EXPECTED_CUYARA_JIDS);
  assert.equal(VERIFIED_CUYARA_CHANNELS.length, 8);
  const deduped = normalizePermanentNewsletterJids([
    EXPECTED_CUYARA_JIDS[0],
    EXPECTED_CUYARA_JIDS[0],
    'invalid@g.us',
    '  ' + EXPECTED_CUYARA_JIDS[1] + '  ',
  ]);
  assert.deepEqual(deduped, [EXPECTED_CUYARA_JIDS[0], EXPECTED_CUYARA_JIDS[1]]);
});

test('Priority 1: reconcileOfficialChannelFollows checks metadata, skips subscribed, detects unfollow, catches GraphQL errors, handles 404 & disconnect', async () => {
  const dir = makeTempDir('wa-agent-ch-');
  const db = new VortexDatabase(path.join(dir, 'vortex.sqlite'));
  try {
    db.createAccount({ id: 'ch_acc', label: 'Channel Test', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    const logger = new RedactedLogger();
    const plugins = new PluginEngine(logger);
    const media = new MediaEngine();
    const runtime = new WhatsAppAccountRuntime({
      accountId: 'ch_acc',
      db,
      logger,
      plugins,
      media,
      channelAutoFollowTiming: { delayMs: 0, maxRetries: 0, sleepFn: async () => undefined },
    });

    // Pre-mark channel #3 as followed locally to simulate a later manual unfollow on WhatsApp
    db.upsertChannelFollowState({
      accountId: 'ch_acc',
      channelJid: EXPECTED_CUYARA_JIDS[2],
      channelName: 'Old Name',
      status: 'followed',
      attempts: 1,
      lastAttemptAt: Date.now() - 60_000,
      lastError: null,
    });

    const followCalls: string[] = [];
    const mockSock = {
      newsletterMetadata: async (_type: 'jid' | 'invite', jid: string) => {
        if (jid === EXPECTED_CUYARA_JIDS[0]) {
          return { thread_metadata: { name: { text: 'CUYARA Main' } }, viewer_metadata: { role: 'SUBSCRIBER' } };
        }
        if (jid === EXPECTED_CUYARA_JIDS[1]) {
          return { thread_metadata: { name: { text: 'CUYARA News' } }, viewer_metadata: { role: 'GUEST' } };
        }
        if (jid === EXPECTED_CUYARA_JIDS[2]) {
          // User manually unfollowed!
          return { thread_metadata: { name: { text: 'CUYARA Updates' } }, viewer_metadata: { role: 'GUEST' } };
        }
        if (jid === EXPECTED_CUYARA_JIDS[3]) {
          throw new Error('404 item-not-found');
        }
        if (jid === EXPECTED_CUYARA_JIDS[4]) {
          return { thread_metadata: { name: { text: 'CUYARA Err' } }, viewer_metadata: { role: 'GUEST' } };
        }
        return { thread_metadata: { name: { text: `Chan ${jid.slice(-14, -11)}` } }, viewer_metadata: { role: 'GUEST' } };
      },
      newsletterFollow: async (jid: string) => {
        followCalls.push(jid);
        if (jid === EXPECTED_CUYARA_JIDS[4]) {
          // GraphQL error returned inside object instead of throwing
          return { errors: [{ message: 'Rate limited', extensions: { error_code: 429 } }] };
        }
        return { ok: true };
      },
    };

    attachMockConnectedSocket(runtime, mockSock);
    // Explicit false guard MUST perform zero newsletterFollow calls
    await runtime.reconcileOfficialChannelFollows({ explicitUserConfirmation: false, delayMs: 0 });
    assert.equal(followCalls.length, 0);

    // Read-only metadata inspection MUST perform zero newsletterFollow calls
    const inspected = await runtime.inspectOfficialChannelsMetadata();
    assert.equal(inspected.length, 8);
    assert.equal(followCalls.length, 0);

    // Automatic reconciliation follows eligible channels safely (without re-following SUBSCRIBER or UNKNOWN)
    await runtime.reconcileOfficialChannelFollows({ trigger: 'reconnect', delayMs: 0, maxRetries: 0 });

    const states = new Map(db.listChannelFollowStates('ch_acc').map((s) => [s.channelJid, s]));
    assert.equal(states.size, 8);
    // #0 already SUBSCRIBER -> not re-followed
    assert.equal(followCalls.includes(EXPECTED_CUYARA_JIDS[0]), false);
    assert.equal(states.get(EXPECTED_CUYARA_JIDS[0])?.status, 'followed');
    assert.equal(states.get(EXPECTED_CUYARA_JIDS[0])?.channelName, 'CUYARA Main');
    // #1 GUEST -> followed
    assert.equal(followCalls.includes(EXPECTED_CUYARA_JIDS[1]), true);
    assert.equal(states.get(EXPECTED_CUYARA_JIDS[1])?.status, 'followed');
    // #2 previously followed locally, now GUEST -> re-followed on reconnect
    assert.equal(followCalls.includes(EXPECTED_CUYARA_JIDS[2]), true);
    assert.equal(states.get(EXPECTED_CUYARA_JIDS[2])?.status, 'followed');
    assert.equal(states.get(EXPECTED_CUYARA_JIDS[2])?.channelName, 'CUYARA Updates');
    // #3 404 -> failed without calling follow
    assert.equal(followCalls.includes(EXPECTED_CUYARA_JIDS[3]), false);
    assert.equal(states.get(EXPECTED_CUYARA_JIDS[3])?.status, 'failed');
    // #4 GraphQL error object -> failed
    assert.equal(followCalls.includes(EXPECTED_CUYARA_JIDS[4]), true);
    assert.equal(states.get(EXPECTED_CUYARA_JIDS[4])?.status, 'failed');
    assert.match(states.get(EXPECTED_CUYARA_JIDS[4])?.lastError || '', /Rate limited/);

    // Mid-loop disconnect aborts safely without throwing
    const partialCalls: string[] = [];
    let disconnectMetaCalls = 0;
    const disconnectSock = {
      newsletterMetadata: async (_t: string, _jid: string) => {
        disconnectMetaCalls += 1;
        if (disconnectMetaCalls === 2) {
          (runtime as unknown as { state: string }).state = 'DISCONNECTED';
        }
        return { viewer_metadata: { role: 'GUEST' } };
      },
      newsletterFollow: async (jid: string) => {
        partialCalls.push(jid);
        return { ok: true };
      },
    };
    attachMockConnectedSocket(runtime, disconnectSock);
    await runtime.reconcileOfficialChannelFollows({ trigger: 'reconnect', delayMs: 0, maxRetries: 0 });
    assert.ok(partialCalls.length <= 2, `Expected abort on disconnect, got ${partialCalls.length} calls`);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Priority 2: messaging-history.set persists chats/contacts/messages in order, dedups replay, keeps media count honest, and fixes UNREAD pagination', async () => {
  const dir = makeTempDir('wa-agent-hist-');
  const db = new VortexDatabase(path.join(dir, 'vortex.sqlite'));
  try {
    db.createAccount({ id: 'hist_acc', label: 'History Test', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    const logger = new RedactedLogger();
    const plugins = new PluginEngine(logger);
    const media = new MediaEngine();
    const runtime = new WhatsAppAccountRuntime({ accountId: 'hist_acc', db, logger, plugins, media });

    const baseSec = Math.floor(Date.now() / 1000) - 3600;
    const payload = {
      contacts: [
        { id: '628111222333@s.whatsapp.net', name: 'Rina Wijaya', notify: 'Rina' },
      ],
      chats: [
        { id: '120363999888@g.us', name: 'Tim Proyek WA AGENT', conversationTimestamp: baseSec + 10 },
        { id: '628555666777@s.whatsapp.net', name: 'Arsip Kosong', conversationTimestamp: baseSec - 500 },
      ],
      // Intentionally out-of-order messages + one historical image without binary
      messages: [
        {
          key: { remoteJid: '120363999888@g.us', id: 'H_NEW', fromMe: false, participant: '628111222333@s.whatsapp.net' },
          messageTimestamp: baseSec + 120,
          message: { conversation: 'Pesan terbaru' },
        },
        {
          key: { remoteJid: '120363999888@g.us', id: 'H_OLD', fromMe: false, participant: '628111222333@s.whatsapp.net' },
          messageTimestamp: baseSec + 10,
          message: { conversation: 'Pesan pertama' },
        },
        {
          key: { remoteJid: '628111222333@s.whatsapp.net', id: 'H_IMG', fromMe: false },
          messageTimestamp: baseSec + 60,
          message: { imageMessage: { caption: 'Foto lama tanpa binary' } },
        },
      ] as WAMessage[],
      isLatest: false,
    };

    await runtime.handleMessagingHistorySet(payload);
    let sync = db.getSyncStatus('hist_acc');
    assert.equal(sync.state, 'partial');
    assert.equal(sync.oldMessagesRecovered, 3);
    assert.equal(sync.totalContacts, 1);
    assert.equal(sync.totalMedia, 0, 'Must not count un-downloaded historical image metadata as cached media');

    // Replay identical batch with isLatest: true -> dedup prevents double counting
    await runtime.handleMessagingHistorySet({ ...payload, isLatest: true });
    sync = db.getSyncStatus('hist_acc');
    assert.equal(sync.state, 'complete');
    assert.equal(sync.oldMessagesRecovered, 3);

    // Check conversation names & ordering
    const convs = db.listConversations('hist_acc', { limit: 10 });
    assert.equal(convs.total, 3);
    const groupConv = convs.items.find((c) => c.chatId === '120363999888@g.us');
    assert.equal(groupConv?.displayName, 'Tim Proyek WA AGENT');
    assert.equal(groupConv?.lastMessageText, 'Pesan terbaru');
    const rinaConv = convs.items.find((c) => c.chatId === '628111222333@s.whatsapp.net');
    assert.equal(rinaConv?.displayName, 'Rina Wijaya');
    assert.ok(convs.items.some((c) => c.chatId === '628555666777@s.whatsapp.net' && c.displayName === 'Arsip Kosong'));

    // Pagination + UNREAD filter total must match filtered rows (2 unread, NOT 3 total!)
    const unread = db.listConversations('hist_acc', { filter: 'UNREAD', limit: 1, offset: 0 });
    assert.equal(unread.total, 2);
    assert.equal(unread.items.length, 1);

    const msgs = db.listMessages('hist_acc', '120363999888@g.us', { limit: 10 });
    assert.equal(msgs.items.length, 2);
    assert.equal(msgs.items[0].text, 'Pesan pertama');
    assert.equal(msgs.items[1].text, 'Pesan terbaru');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Priority 4: Multi-account simultaneous runtimes stay isolated when one disconnects', async () => {
  const dir = makeTempDir('wa-agent-multi-');
  const db = new VortexDatabase(path.join(dir, 'vortex.sqlite'));
  try {
    db.createAccount({ id: 'acc_1', label: 'Account 1', config: { ...DEFAULT_ACCOUNT_CONFIG, autoLikeEmoji: '🔥' } });
    db.createAccount({ id: 'acc_2', label: 'Account 2', config: { ...DEFAULT_ACCOUNT_CONFIG, autoLikeEmoji: '❤️' } });
    db.createAccount({ id: 'acc_3', label: 'Account 3', config: { ...DEFAULT_ACCOUNT_CONFIG, autoLikeEmoji: '👍' } });

    const logger = new RedactedLogger();
    const plugins = new PluginEngine(logger);
    const media = new MediaEngine();

    const rt1 = new WhatsAppAccountRuntime({ accountId: 'acc_1', db, logger, plugins, media });
    const rt2 = new WhatsAppAccountRuntime({ accountId: 'acc_2', db, logger, plugins, media });
    const rt3 = new WhatsAppAccountRuntime({ accountId: 'acc_3', db, logger, plugins, media });

    attachMockConnectedSocket(rt1, { end: () => undefined, ev: { removeAllListeners: () => undefined } });
    attachMockConnectedSocket(rt2, { end: () => undefined, ev: { removeAllListeners: () => undefined } });
    attachMockConnectedSocket(rt3, { end: () => undefined, ev: { removeAllListeners: () => undefined } });

    // Seed isolated data per account
    await rt1.handleMessagingHistorySet({
      contacts: [{ id: '628111111111@s.whatsapp.net', name: 'Kontak Satu' }],
      messages: [
        {
          key: { remoteJid: '628111111111@s.whatsapp.net', id: 'M1', fromMe: false },
          messageTimestamp: 1700000001,
          message: { conversation: 'Private to Acc 1' },
        },
      ] as WAMessage[],
      isLatest: true,
    });
    await rt2.handleMessagingHistorySet({
      contacts: [{ id: '628222222222@s.whatsapp.net', name: 'Kontak Dua' }],
      messages: [
        {
          key: { remoteJid: '628222222222@s.whatsapp.net', id: 'M2', fromMe: false },
          messageTimestamp: 1700000002,
          message: { conversation: 'Private to Acc 2' },
        },
      ] as WAMessage[],
      isLatest: true,
    });
    db.addAccessRule({
      id: 'r_acc1',
      accountId: 'acc_1',
      feature: 'auto_like',
      listType: 'blacklist',
      target: '628999',
      label: 'Blocked on 1 only',
    });

    // Disconnect/stop account 1
    await rt1.stop();
    assert.equal(rt1.getSnapshot().state, 'STOPPED');

    // Accounts 2 and 3 remain CONNECTED and completely unaffected
    assert.equal(rt2.getSnapshot().state, 'CONNECTED');
    assert.equal(rt3.getSnapshot().state, 'CONNECTED');

    // Config & DB isolation intact
    assert.equal(db.getAccount('acc_1')?.config.autoLikeEmoji, '🔥');
    assert.equal(db.getAccount('acc_2')?.config.autoLikeEmoji, '❤️');
    assert.equal(db.getAccount('acc_3')?.config.autoLikeEmoji, '👍');
    assert.equal(db.listContacts('acc_1').length, 1);
    assert.equal(db.listContacts('acc_2').length, 1);
    assert.equal(db.listContacts('acc_3').length, 0);
    assert.equal(db.listConversations('acc_1').items[0]?.lastMessageText, 'Private to Acc 1');
    assert.equal(db.listConversations('acc_2').items[0]?.lastMessageText, 'Private to Acc 2');
    assert.equal(db.getEffectiveAccessLists('acc_1', 'auto_like').blacklist.length, 1);
    assert.equal(db.getEffectiveAccessLists('acc_2', 'auto_like').blacklist.length, 0);
    assert.equal(db.getEffectiveAccessLists('acc_3', 'auto_like').blacklist.length, 0);

    await rt2.stop();
    await rt3.stop();
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
