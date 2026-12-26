import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_ACCOUNT_CONFIG,
  EXPECTED_OFFICIAL_CHANNEL_COUNT,
  VERIFIED_CUYARA_CHANNELS,
  VortexDatabase,
  buildYtDlpAttempts,
  evaluateAccessList,
  evaluateMediaFilter,
  getChannelFollowPolicy,
  normalizeAccessIdentity,
  shouldAutoForwardMessage,
} from '../index.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createTestAccount(db: VortexDatabase, id: string, label: string): void {
  db.createAccount({
    id,
    label,
    config: { ...DEFAULT_ACCOUNT_CONFIG },
    pluginStates: {},
  });
}

test('WA AGENT defaults: autoLikeStatus OFF, autoDownloadStatus ON, autoSyncContacts ON, startupMessage ON, updateNotify ON, developer identity', () => {
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoLikeStatus, false);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoReadStatus, false);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoLikeEmoji, '❤️');
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoDownloadStatus, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.antiDeleteMode, 'private');
  assert.equal(DEFAULT_ACCOUNT_CONFIG.antiEditEnabled, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.antiCallEnabled, false);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoSyncContacts, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.startupMessage, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.updateNotify, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoForwardEnabled, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.unlimitedMedia, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.stickerAuthor, '@ITSME.CUYA - SURYA ALFARIZKY');
});

test('Official Channels policy: locked ON with all 8 active verified CUYARA-Core @newsletter JIDs and removal audit', () => {
  const policy = getChannelFollowPolicy();
  assert.equal(policy.lockedEnabled, true);
  assert.equal(policy.uiToggleAllowed, false);
  assert.equal(policy.expectedChannelCount, EXPECTED_OFFICIAL_CHANNEL_COUNT);
  assert.equal(policy.expectedChannelCount, 8);
  assert.equal(policy.verifiedChannelCount, VERIFIED_CUYARA_CHANNELS.length);
  assert.equal(VERIFIED_CUYARA_CHANNELS.length, 8);
  assert.equal(policy.sourceStatus, 'verified');
  assert.equal(
    VERIFIED_CUYARA_CHANNELS.some((c) => c.jid === '120363413806503179@newsletter'),
    false
  );
  assert.ok(
    policy.manifestChangeAudit.some(
      (entry) =>
        entry.event === 'SERVER_CONFIRMED_NON_EXISTING' &&
        entry.removedChannelJid === '120363413806503179@newsletter' &&
        entry.previousCount === 9 &&
        entry.newCount === 8 &&
        entry.approvedByUser === true &&
        entry.manifestUpdated === true
    )
  );
  for (const ch of VERIFIED_CUYARA_CHANNELS) {
    assert.match(ch.jid, /^\d{8,25}@newsletter$/);
  }
  assert.ok(policy.manualUnfollowCaveat.length > 10);
});

test('normalizeAccessIdentity normalizes phone numbers, JIDs, devices, groups, and lids', () => {
  assert.equal(normalizeAccessIdentity('+62 812-3456-7890'), '6281234567890');
  assert.equal(normalizeAccessIdentity('6281234567890:12@s.whatsapp.net'), '6281234567890');
  assert.equal(normalizeAccessIdentity('120363000111@g.us'), '120363000111@g.us');
  assert.equal(normalizeAccessIdentity('999888777@lid'), '999888777@lid');
  assert.equal(normalizeAccessIdentity('  '), '');
});

test('evaluateAccessList enforces all 4 whitelist/blacklist precedence modes', () => {
  // 1. Both OFF -> allowed
  assert.deepEqual(
    evaluateAccessList({
      target: '6281111111111@s.whatsapp.net',
      whitelist: ['6282222222222'],
      blacklist: ['6281111111111'],
      whitelistEnabled: false,
      blacklistEnabled: false,
    }),
    { allowed: true, reason: 'lists_disabled' }
  );

  // 2. Whitelist ON, Blacklist OFF -> only matched allowed
  assert.equal(
    evaluateAccessList({
      target: '+62 822-2222-2222',
      whitelist: ['6282222222222@s.whatsapp.net'],
      blacklist: [],
      whitelistEnabled: true,
      blacklistEnabled: false,
    }).allowed,
    true
  );
  assert.equal(
    evaluateAccessList({
      target: '6283333333333@s.whatsapp.net',
      whitelist: ['6282222222222@s.whatsapp.net'],
      blacklist: [],
      whitelistEnabled: true,
      blacklistEnabled: false,
    }).reason,
    'whitelist_miss'
  );

  // 3. Whitelist OFF, Blacklist ON -> allowed unless matched
  assert.equal(
    evaluateAccessList({
      target: '6281111111111:4@s.whatsapp.net',
      whitelist: [],
      blacklist: ['+6281111111111'],
      whitelistEnabled: false,
      blacklistEnabled: true,
    }).reason,
    'blacklist_match'
  );
  assert.equal(
    evaluateAccessList({
      target: '6284444444444@s.whatsapp.net',
      whitelist: [],
      blacklist: ['6281111111111'],
      whitelistEnabled: false,
      blacklistEnabled: true,
    }).allowed,
    true
  );

  // 4. Both ON -> whitelist defines scope, blacklist excludes from scope
  assert.equal(
    evaluateAccessList({
      target: '6281111111111@s.whatsapp.net',
      whitelist: ['6281111111111', '6282222222222'],
      blacklist: ['6281111111111'],
      whitelistEnabled: true,
      blacklistEnabled: true,
    }).reason,
    'whitelist_and_blacklist_excluded'
  );
  assert.equal(
    evaluateAccessList({
      target: '6282222222222@s.whatsapp.net',
      whitelist: ['6281111111111', '6282222222222'],
      blacklist: ['6281111111111'],
      whitelistEnabled: true,
      blacklistEnabled: true,
    }).allowed,
    true
  );
  assert.equal(
    evaluateAccessList({
      target: '6289999999999@s.whatsapp.net',
      whitelist: ['6281111111111'],
      blacklist: [],
      whitelistEnabled: true,
      blacklistEnabled: true,
    }).reason,
    'whitelist_miss'
  );
});

test('evaluateMediaFilter checks kind, mime, extension, size, and duration', () => {
  const allowVideo = evaluateMediaFilter(
    {
      action: 'allow',
      mediaKinds: ['VIDEO'],
      mimePrefixes: ['video/'],
      extensions: ['mp4'],
      maxSizeBytes: 50 * 1024 * 1024,
      maxDurationSec: 120,
    },
    {
      kind: 'VIDEO',
      mimeType: 'video/mp4',
      fileName: 'clip.MP4',
      sizeBytes: 10 * 1024 * 1024,
      durationSec: 45,
    }
  );
  assert.deepEqual(allowVideo, { matched: true, allowed: true });

  const blockLargeDoc = evaluateMediaFilter(
    { action: 'block', mediaKinds: ['DOCUMENT'], minSizeBytes: 1024 },
    { kind: 'DOCUMENT', mimeType: 'application/pdf', fileName: 'report.pdf', sizeBytes: 4096 }
  );
  assert.deepEqual(blockLargeDoc, { matched: true, allowed: false });

  const nonMatchingBlock = evaluateMediaFilter(
    { action: 'block', mediaKinds: ['AUDIO'] },
    { kind: 'IMAGE', mimeType: 'image/jpeg', fileName: 'photo.jpg', sizeBytes: 500 }
  );
  assert.deepEqual(nonMatchingBlock, { matched: false, allowed: true });
});

test('shouldAutoForwardMessage enforces opt-in, anti-loop, private-only, lists, and filters', () => {
  const base = {
    enabled: true,
    fromMe: false,
    isGroup: false,
    destinationJid: '6289999999999@s.whatsapp.net',
    chatId: '6281111111111@s.whatsapp.net',
    senderJid: '6281111111111@s.whatsapp.net',
    kind: 'IMAGE',
    text: 'Invoice #1024 attached',
    mediaFilter: [] as string[],
    textFilter: '',
    whitelist: [] as string[],
    blacklist: [] as string[],
    whitelistEnabled: false,
    blacklistEnabled: false,
  };

  assert.equal(shouldAutoForwardMessage({ ...base, enabled: false }).reason, 'disabled');
  assert.equal(shouldAutoForwardMessage({ ...base, fromMe: true }).reason, 'from_me');
  assert.equal(shouldAutoForwardMessage({ ...base, isGroup: true }).reason, 'group_ignored');
  assert.equal(
    shouldAutoForwardMessage({ ...base, destinationJid: '6281111111111@s.whatsapp.net' }).reason,
    'self_loop_prevented'
  );
  assert.equal(
    shouldAutoForwardMessage({ ...base, blacklistEnabled: true, blacklist: ['6281111111111'] }).reason,
    'blacklist_match'
  );
  assert.equal(
    shouldAutoForwardMessage({ ...base, mediaFilter: ['VIDEO'] }).reason,
    'media_kind_filtered'
  );
  assert.equal(
    shouldAutoForwardMessage({ ...base, textFilter: 'urgent' }).reason,
    'text_filter_miss'
  );

  const ok = shouldAutoForwardMessage({
    ...base,
    mediaFilter: ['IMAGE'],
    textFilter: 'invoice',
    whitelistEnabled: true,
    whitelist: ['+62 811-1111-1111'],
  });
  assert.deepEqual(ok, {
    forward: true,
    reason: 'matched',
    destinationJid: '6289999999999@s.whatsapp.net',
  });
});

test('buildYtDlpAttempts includes tiktok:mobile-ua with Referer for TikTok URLs', () => {
  const attempts = buildYtDlpAttempts(['https://vt.tiktok.com/ZS123456/'], null);
  const tiktokRung = attempts.find((a) => a.label === 'tiktok:mobile-ua');
  assert.ok(tiktokRung, 'Expected tiktok:mobile-ua fallback rung');
  assert.ok(tiktokRung.extra.includes('--user-agent'));
  assert.ok(tiktokRung.extra.includes('https://www.tiktok.com/'));
});

test('Migration v3 is idempotent and isolates contacts, rules, statuses, forwards, filters, stories, and recovered messages per account', () => {
  const dir = makeTempDir('wa-agent-v3-');
  const dbPath = path.join(dir, 'vortex.sqlite');

  try {
    let db = new VortexDatabase(dbPath);
    createTestAccount(db, 'acc_alpha', 'Alpha');
    createTestAccount(db, 'acc_beta', 'Beta');

    // Contacts & Sync Status
    db.upsertContact({
      accountId: 'acc_alpha',
      jid: '62812340001@s.whatsapp.net',
      lid: null,
      phoneNumber: '62812340001',
      name: 'Budi',
      notify: 'Budi W',
      verifiedName: null,
      isSaved: true,
    });
    db.updateSyncStatus('acc_alpha', {
      state: 'complete',
      totalChats: 12,
      oldMessagesRecovered: 40,
      newMessages: 5,
      lastSyncAt: Date.now(),
    });
    assert.equal(db.listContacts('acc_alpha').length, 1);
    assert.equal(db.listContacts('acc_alpha', { search: 'budi' }).length, 1);
    assert.equal(db.listContacts('acc_beta').length, 0);
    assert.equal(db.getSyncStatus('acc_alpha').oldMessagesRecovered, 40);
    assert.equal(db.getSyncStatus('acc_beta').oldMessagesRecovered, 0);

    // Access list rules (global + feature scope)
    const rGlobal = db.addAccessRule({
      id: 'rule_1',
      accountId: 'acc_alpha',
      feature: 'global',
      listType: 'blacklist',
      target: '6289990001',
      label: 'Spammer',
    });
    db.addAccessRule({
      id: 'rule_2',
      accountId: 'acc_alpha',
      feature: 'auto_like',
      listType: 'whitelist',
      target: '62812340001',
      label: 'Friend',
    });
    assert.deepEqual(db.getEffectiveAccessLists('acc_alpha', 'auto_like'), {
      whitelist: ['62812340001'],
      blacklist: ['6289990001'],
    });
    assert.deepEqual(db.getEffectiveAccessLists('acc_beta', 'auto_like'), {
      whitelist: [],
      blacklist: [],
    });
    assert.equal(db.deleteAccessRule('acc_beta', rGlobal.id), false);
    assert.equal(db.deleteAccessRule('acc_alpha', rGlobal.id), true);

    // Status item upsert + dedup merge
    db.upsertStatusItem({
      id: 'st_1',
      accountId: 'acc_alpha',
      statusId: 'WA_STATUS_ABC',
      posterJid: '62812340001@s.whatsapp.net',
      posterName: 'Budi',
      kind: 'IMAGE',
      mimeType: 'image/jpeg',
      fileName: null,
      localPath: null,
      sizeBytes: 0,
      caption: 'Morning',
      liked: true,
      likedEmoji: '❤️',
      downloaded: false,
    });
    const merged = db.upsertStatusItem({
      id: 'st_1_dup',
      accountId: 'acc_alpha',
      statusId: 'WA_STATUS_ABC',
      posterJid: '62812340001@s.whatsapp.net',
      posterName: 'Budi',
      kind: 'IMAGE',
      mimeType: 'image/jpeg',
      fileName: 'status.jpg',
      localPath: '/tmp/status.jpg',
      sizeBytes: 12345,
      caption: null,
      liked: false,
      likedEmoji: null,
      downloaded: true,
    });
    assert.equal(merged.liked, true);
    assert.equal(merged.likedEmoji, '❤️');
    assert.equal(merged.downloaded, true);
    assert.equal(merged.caption, 'Morning');
    assert.equal(db.listStatusItems('acc_alpha').length, 1);
    assert.equal(db.listStatusItems('acc_beta').length, 0);

    // Auto Forward dedup
    db.addAutoForwardLog({
      id: 'af_1',
      accountId: 'acc_alpha',
      sourceChatId: '62812340001@s.whatsapp.net',
      sourceMessageId: 'MSG_FWD_1',
      senderJid: '62812340001@s.whatsapp.net',
      destinationJid: '6289999999999@s.whatsapp.net',
      kind: 'TEXT',
      status: 'SENT',
      error: null,
    });
    assert.equal(db.hasAutoForwardSent('acc_alpha', 'MSG_FWD_1', '6289999999999@s.whatsapp.net'), true);
    assert.equal(db.hasAutoForwardSent('acc_beta', 'MSG_FWD_1', '6289999999999@s.whatsapp.net'), false);
    assert.equal(db.listAutoForwardLogs('acc_alpha').length, 1);

    // Media Filter CRUD
    db.upsertMediaFilterRule({
      id: 'mf_1',
      accountId: 'acc_alpha',
      scope: 'account',
      targetJid: '',
      action: 'block',
      mediaKinds: ['STICKER'],
      mimePrefixes: ['image/webp'],
      extensions: ['webp'],
      minSizeBytes: null,
      maxSizeBytes: null,
      minDurationSec: null,
      maxDurationSec: null,
      enabled: true,
    });
    assert.equal(db.listMediaFilterRules('acc_alpha').length, 1);
    assert.equal(db.listMediaFilterRules('acc_beta').length, 0);
    assert.equal(db.deleteMediaFilterRule('acc_alpha', 'mf_1'), true);

    // Story Publish History
    db.addStoryPublishRecord({
      id: 'story_1',
      accountId: 'acc_alpha',
      kind: 'text',
      caption: 'Hello WA AGENT',
      mimeType: null,
      fileName: null,
      sizeBytes: 0,
      waMessageId: 'WA_ST_1',
      status: 'PUBLISHED',
      error: null,
    });
    assert.equal(db.listStoryPublishHistory('acc_alpha').length, 1);
    assert.equal(db.listStoryPublishHistory('acc_beta').length, 0);

    // Recovered messages (Anti-Delete & Anti-Edit)
    const now = Date.now();
    db.upsertMessage({
      id: 'm_del',
      accountId: 'acc_alpha',
      chatId: '62812340001@s.whatsapp.net',
      chatType: 'PRIVATE',
      displayName: 'Budi',
      waMessageId: 'WA_DEL_1',
      fromMe: false,
      isGroup: false,
      senderJid: '62812340001@s.whatsapp.net',
      senderName: 'Budi',
      kind: 'TEXT',
      text: 'Original secret text',
      caption: null,
      isViewOnce: false,
      timestampMs: now,
      receivedAt: now,
    });
    db.markMessageDeleted('acc_alpha', '62812340001@s.whatsapp.net', 'WA_DEL_1');

    db.upsertMessage({
      id: 'm_edit',
      accountId: 'acc_alpha',
      chatId: '62812340001@s.whatsapp.net',
      chatType: 'PRIVATE',
      displayName: 'Budi',
      waMessageId: 'WA_EDIT_1',
      fromMe: false,
      isGroup: false,
      senderJid: '62812340001@s.whatsapp.net',
      senderName: 'Budi',
      kind: 'TEXT',
      text: 'Before edit text',
      caption: null,
      isViewOnce: false,
      timestampMs: now + 1,
      receivedAt: now + 1,
    });
    db.recordMessageEdit('acc_alpha', '62812340001@s.whatsapp.net', 'WA_EDIT_1', 'Updated text');

    const recovered = db.listRecoveredMessages('acc_alpha');
    assert.equal(recovered.length, 2);
    assert.ok(recovered.some((m) => m.recoveryType === 'deleted_copy' && m.text === 'Original secret text'));
    assert.ok(recovered.some((m) => m.recoveryType === 'edited_diff' && m.editedFromText === 'Before edit text'));
    assert.equal(db.listRecoveredMessages('acc_beta').length, 0);

    // Reopen DB to verify Migration v3 idempotency & persistence
    db.close();
    db = new VortexDatabase(dbPath);
    assert.equal(db.listContacts('acc_alpha').length, 1);
    assert.equal(db.listStatusItems('acc_alpha').length, 1);
    assert.equal(db.listRecoveredMessages('acc_alpha').length, 2);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
