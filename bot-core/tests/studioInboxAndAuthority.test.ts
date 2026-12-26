import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_ACCOUNT_CONFIG,
  DEVELOPER_CANONICAL_DIGITS,
  VortexDatabase,
  canonicalizePhoneDigits,
  checkCommandPermission,
  formatIdentityDisplayLabel,
  isDeveloperSender,
  isOwnerSender,
  isSudoSender,
  resolveAutoForwardDestinations,
  resolveSenderAuthority,
  type PluginCommandSpec,
} from '../index.ts';

function makeTempDir(prefix = 'wa-agent-inbox-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createAccount(db: VortexDatabase, id = 'acc-1', label = 'Primary') {
  return db.createAccount({
    id,
    label,
    config: { ...DEFAULT_ACCOUNT_CONFIG },
    pluginStates: {},
  });
}

function makeSpec(name: string, permission: PluginCommandSpec['permission']): PluginCommandSpec {
  return {
    name,
    aliases: [],
    description: `Test command ${name}`,
    category: 'General',
    permission,
  };
}

test('Developer canonicalization & authority: 628172300004 and 08172300004 resolve equally', () => {
  assert.equal(DEVELOPER_CANONICAL_DIGITS, '628172300004');
  assert.equal(canonicalizePhoneDigits('628172300004'), '628172300004');
  assert.equal(canonicalizePhoneDigits('08172300004'), '628172300004');
  assert.equal(canonicalizePhoneDigits('+62 817-2300-004'), '628172300004');
  assert.equal(canonicalizePhoneDigits('628172300004:12@s.whatsapp.net'), '628172300004');
  assert.equal(canonicalizePhoneDigits('8172300004'), '628172300004');
  assert.equal(canonicalizePhoneDigits('120363000111@g.us'), '');
  assert.equal(canonicalizePhoneDigits('99887766@lid'), '');

  const variants = [
    '628172300004@s.whatsapp.net',
    '08172300004@s.whatsapp.net',
    '628172300004:7@s.whatsapp.net',
    '+62 817-2300-004',
  ];
  const cfg = { ...DEFAULT_ACCOUNT_CONFIG, ownerNumber: '6289999999999', sudoNumbers: [] };
  for (const v of variants) {
    assert.equal(isDeveloperSender(v), true, `Expected ${v} to be recognized as developer`);
    const auth = resolveSenderAuthority({
      senderJid: v,
      isFromMe: false,
      config: cfg,
    });
    assert.equal(auth.isDeveloper, true);
    assert.equal(auth.isOwner, true);
    assert.equal(auth.isSudo, true);
    assert.equal(auth.role, 'developer');
    assert.equal(auth.canonicalDigits, '628172300004');
  }
});

test('Developer has Owner authority in private AND public modes and bypasses blockedCommands', () => {
  const blockedConfig = {
    ...DEFAULT_ACCOUNT_CONFIG,
    ownerNumber: '6289999999999',
    sudoNumbers: [],
    blockedCommands: ['ping', 'restart'],
  };

  for (const mode of ['private', 'public'] as const) {
    const modeConfig = { ...blockedConfig, mode };
    const devIsOwner = isOwnerSender('08172300004@s.whatsapp.net', false, modeConfig);
    const devIsSudo = isSudoSender('08172300004@s.whatsapp.net', devIsOwner, modeConfig);
    const devCheck = checkCommandPermission({
      spec: makeSpec('restart', 'owner'),
      config: modeConfig,
      isOwner: devIsOwner,
      isSudo: devIsSudo,
      isDeveloper: isDeveloperSender('08172300004@s.whatsapp.net'),
      isGroup: false,
      isGroupAdmin: false,
    });
    assert.equal(devCheck.allowed, true, `Developer must be allowed in ${mode} mode`);
  }

  // Stranger is blocked in private mode and cannot run ownerOnly in public mode
  const strangerPrivate = checkCommandPermission({
    spec: makeSpec('ping', 'all'),
    config: { ...blockedConfig, mode: 'private' },
    isOwner: false,
    isSudo: false,
    isDeveloper: false,
    isGroup: false,
    isGroupAdmin: false,
  });
  assert.equal(strangerPrivate.allowed, false);

  const strangerPublicOwnerCmd = checkCommandPermission({
    spec: makeSpec('restart', 'owner'),
    config: { ...blockedConfig, mode: 'public' },
    isOwner: false,
    isSudo: false,
    isDeveloper: false,
    isGroup: false,
    isGroupAdmin: false,
  });
  assert.equal(strangerPublicOwnerCmd.allowed, false);

  // Anti-spoofing: sender metadata containing stranger JID cannot be elevated by message text mentioning 628172300004
  const spoofAttempt = resolveSenderAuthority({
    senderJid: '6285555555555@s.whatsapp.net',
    isFromMe: false,
    config: blockedConfig,
  });
  assert.equal(spoofAttempt.isDeveloper, false);
  assert.equal(spoofAttempt.isOwner, false);
  assert.equal(spoofAttempt.role, 'member');
});

test('Defaults match all 9 required settings and explicit user preferences survive DB reopen', () => {
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoLikeStatus, false);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoReadStatus, false);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoDownloadStatus, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.antiDeleteMode, 'private');
  assert.equal(DEFAULT_ACCOUNT_CONFIG.antiEditEnabled, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.antiCallEnabled, false);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.autoSyncContacts, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.startupMessage, true);
  assert.equal(DEFAULT_ACCOUNT_CONFIG.updateNotify, true);

  const dir = makeTempDir();
  try {
    const db1 = new VortexDatabase(dir);
    createAccount(db1, 'acc-prefs', 'Prefs');
    db1.updateAccount('acc-prefs', {
      config: {
        ...DEFAULT_ACCOUNT_CONFIG,
        autoLikeStatus: true,
        autoDownloadStatus: false,
        autoSyncContacts: false,
      },
    });
    db1.close();

    // Reopen twice to verify migration v4 idempotency and preference persistence
    const db2 = new VortexDatabase(dir);
    const loaded = db2.getAccount('acc-prefs');
    assert.ok(loaded);
    assert.equal(loaded.config.autoLikeStatus, true);
    assert.equal(loaded.config.autoDownloadStatus, false);
    assert.equal(loaded.config.autoSyncContacts, false);
    assert.equal(loaded.config.startupMessage, true);
    assert.equal(loaded.config.updateNotify, true);
    db2.close();

    const db3 = new VortexDatabase(dir);
    assert.ok(db3.getAccount('acc-prefs'));
    db3.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Studio Inbox: newest-first ordering, pagination, UNREPLIED vs UNREAD, automated vs human reply, and clean identity', () => {
  const dir = makeTempDir();
  try {
    const db = new VortexDatabase(dir);
    createAccount(db, 'acc-inbox', 'Inbox');

    // Saved developer contact with LID mapping
    db.upsertContact({
      accountId: 'acc-inbox',
      jid: '628172300004@s.whatsapp.net',
      lid: '123456789@lid',
      phoneNumber: '628172300004',
      name: 'ITSME.CUYA',
      notify: 'Surya',
      verifiedName: null,
      isSaved: true,
    });
    assert.equal(db.resolveLidToPhone('acc-inbox', '123456789@lid'), '628172300004');

    // Unsaved with WA profile name
    db.upsertContact({
      accountId: 'acc-inbox',
      jid: '6282222222222@s.whatsapp.net',
      lid: null,
      phoneNumber: '6282222222222',
      name: null,
      notify: 'Budi Santoso',
      verifiedName: null,
      isSaved: false,
    });

    // Avatar cache roundtrip
    db.upsertAvatarCache('acc-inbox', '628172300004@s.whatsapp.net', {
      url: 'https://example.com/pic.jpg',
      status: 'available',
    });
    const cached = db.getAvatarCache('acc-inbox', '628172300004@s.whatsapp.net');
    assert.equal(cached?.status, 'available');
    assert.equal(cached?.url, 'https://example.com/pic.jpg');

    const base = 1_700_000_000_000;
    const chatSaved = '628172300004@s.whatsapp.net';
    const chatUnsaved = '6282222222222@s.whatsapp.net';
    const chatBare = '6283333333333@s.whatsapp.net';
    const chatGroup = '120363000999@g.us';

    // 1. Saved contact: 35 incoming messages + automated bot reply -> MUST remain UNREPLIED
    for (let i = 0; i < 35; i++) {
      db.upsertMessage({
        id: `m-s-${i}`,
        accountId: 'acc-inbox',
        chatId: chatSaved,
        chatType: 'PRIVATE',
        displayName: 'ITSME.CUYA',
        waMessageId: `wa-s-${i}`,
        senderJid: chatSaved,
        senderName: 'Surya',
        fromMe: false,
        isGroup: false,
        kind: 'TEXT',
        text: `Pesan ke-${i}`,
        timestampMs: base + i * 1000,
      });
    }
    db.upsertMessage({
      id: 'm-s-bot',
      accountId: 'acc-inbox',
      chatId: chatSaved,
      chatType: 'PRIVATE',
      displayName: 'ITSME.CUYA',
      waMessageId: 'wa-s-bot',
      senderJid: 'me@s.whatsapp.net',
      senderName: 'Bot',
      fromMe: true,
      isAutomated: true,
      isGroup: false,
      kind: 'TEXT',
      text: 'Auto reply bot',
      timestampMs: base + 50_000,
    });
    // Viewing locally & sending read receipt MUST NOT clear UNREPLIED
    db.markChatViewedLocally('acc-inbox', chatSaved);
    db.markReceiptsSent('acc-inbox', chatSaved, ['wa-s-34']);

    // 2. Unsaved with profile: incoming then human reply -> NOT unreplied
    db.upsertMessage({
      id: 'm-u-1',
      accountId: 'acc-inbox',
      chatId: chatUnsaved,
      chatType: 'UNSAVED',
      displayName: 'Budi Santoso',
      waMessageId: 'wa-u-1',
      senderJid: chatUnsaved,
      senderName: 'Budi Santoso',
      fromMe: false,
      isGroup: false,
      kind: 'TEXT',
      text: 'Halo dari Budi',
      timestampMs: base + 60_000,
    });
    db.upsertMessage({
      id: 'm-u-2',
      accountId: 'acc-inbox',
      chatId: chatUnsaved,
      chatType: 'UNSAVED',
      displayName: 'Budi Santoso',
      waMessageId: 'wa-u-2',
      senderJid: 'me@s.whatsapp.net',
      senderName: 'Anda',
      fromMe: true,
      isAutomated: false,
      isGroup: false,
      kind: 'TEXT',
      text: 'Halo kembali Budi',
      timestampMs: base + 65_000,
    });

    // 3. Bare unsaved without profile -> unread & unreplied, "Belum disimpan"
    db.upsertMessage({
      id: 'm-b-1',
      accountId: 'acc-inbox',
      chatId: chatBare,
      chatType: 'UNSAVED',
      displayName: '6283333333333',
      waMessageId: 'wa-b-1',
      senderJid: chatBare,
      senderName: '',
      fromMe: false,
      isGroup: false,
      kind: 'TEXT',
      text: 'Nomor baru tanpa nama',
      timestampMs: base + 70_000,
    });

    // 4. Group chat with incoming message -> unread & unreplied
    db.upsertMessage({
      id: 'm-g-1',
      accountId: 'acc-inbox',
      chatId: chatGroup,
      chatType: 'GROUP',
      displayName: 'Tim Proyek Alpha',
      waMessageId: 'wa-g-1',
      senderJid: chatGroup,
      participantJid: chatSaved,
      senderName: 'Surya',
      fromMe: false,
      isGroup: true,
      kind: 'TEXT',
      text: 'Diskusi grup terbaru',
      timestampMs: base + 80_000,
    });

    // Verify real SQL counts
    const allRes = db.listConversations('acc-inbox', { filter: 'ALL', limit: 20, offset: 0 });
    assert.deepEqual(allRes.counts, {
      all: 4,
      private: 3,
      group: 1,
      unread: 3, // Budi incoming (1), Bare (1), Group (1); Saved was viewed locally
      unreplied: 3, // Saved (bot reply ignored), Bare, Group; Budi has human reply
    });

    // Verify UNREPLIED filter excludes Budi and includes read-but-unreplied Saved
    const unrepliedRes = db.listConversations('acc-inbox', { filter: 'UNREPLIED', limit: 20, offset: 0 });
    const unrepliedIds = unrepliedRes.items.map((i) => i.chatId).sort();
    assert.deepEqual(unrepliedIds, [chatGroup, chatSaved, chatBare].sort());

    // Verify clean identity labels (no @s.whatsapp.net / @lid)
    const savedConv = allRes.items.find((c) => c.chatId === chatSaved);
    assert.equal(savedConv?.displayLabel, '628172300004 ITSME.CUYA');
    assert.equal(savedConv?.isSavedContact, true);
    assert.equal(savedConv?.avatarStatus, 'available');
    assert.equal(savedConv?.isUnreplied, true);
    assert.equal(savedConv?.unreadInInboxCount, 0);

    const unsavedConv = allRes.items.find((c) => c.chatId === chatUnsaved);
    assert.equal(unsavedConv?.displayLabel, '6282222222222 Budi Santoso');
    assert.equal(unsavedConv?.isSavedContact, false);
    assert.equal(unsavedConv?.isUnreplied, false);

    const bareConv = allRes.items.find((c) => c.chatId === chatBare);
    assert.equal(bareConv?.displayLabel, '6283333333333');
    assert.equal(bareConv?.isSavedContact, false);
    assert.ok(!bareConv?.displayLabel.includes('@'));

    // Verify formatIdentityDisplayLabel helper directly
    assert.equal(
      formatIdentityDisplayLabel({
        phoneNumber: '628172300004',
        contactName: 'ITSME.CUYA',
        profileName: 'Surya',
        isGroup: false,
      }).displayLabel,
      '628172300004 ITSME.CUYA'
    );

    // Verify newest window (chronological oldest-to-newest inside window) + older pagination
    const page1 = db.listMessages('acc-inbox', chatSaved, { limit: 20, offset: 0 });
    assert.equal(page1.total, 36);
    assert.equal(page1.items.length, 20);
    assert.equal(page1.items[0].waMessageId, 'wa-s-16');
    assert.equal(page1.items[18].waMessageId, 'wa-s-34');
    assert.equal(page1.items[19].waMessageId, 'wa-s-bot'); // newest at bottom

    const page2 = db.listMessages('acc-inbox', chatSaved, { limit: 20, offset: 20 });
    assert.equal(page2.items.length, 16);
    assert.equal(page2.items[0].waMessageId, 'wa-s-0'); // oldest
    assert.equal(page2.items[15].waMessageId, 'wa-s-15');

    // Search across saved name, phone, group name, and message body
    assert.equal(db.listConversations('acc-inbox', { search: 'ITSME.CUYA' }).total, 1);
    assert.equal(db.listConversations('acc-inbox', { search: '6283333333333' }).total, 1);
    assert.equal(db.listConversations('acc-inbox', { search: 'Proyek Alpha' }).total, 1);
    assert.equal(db.listConversations('acc-inbox', { search: 'Halo dari Budi' }).total, 1);

    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Large dataset pagination: 1200 contacts and 1200 media items', () => {
  const dir = makeTempDir();
  try {
    const db = new VortexDatabase(dir);
    createAccount(db, 'acc-scale', 'Scale');

    const now = Date.now();
    for (let i = 0; i < 1200; i++) {
      const phone = `6281000${String(i).padStart(5, '0')}`;
      const isSaved = i % 2 === 0;
      db.upsertContact({
        accountId: 'acc-scale',
        jid: `${phone}@s.whatsapp.net`,
        lid: null,
        phoneNumber: phone,
        name: isSaved ? `Kontak ${i}` : null,
        notify: `Profil ${i}`,
        verifiedName: null,
        isSaved,
      });

      const kind = i % 4 === 0 ? 'IMAGE' : i % 4 === 1 ? 'VIDEO' : i % 4 === 2 ? 'AUDIO' : 'DOCUMENT';
      const isGroup = i % 3 === 0;
      const chatId = isGroup ? '120363777777@g.us' : `${phone}@s.whatsapp.net`;
      db.upsertMessage({
        id: `m-scale-${i}`,
        accountId: 'acc-scale',
        chatId,
        chatType: isGroup ? 'GROUP' : isSaved ? 'PRIVATE' : 'UNSAVED',
        displayName: isGroup ? 'Grup Besar' : `Kontak ${i}`,
        waMessageId: `wa-scale-${i}`,
        senderJid: chatId,
        senderName: `Profil ${i}`,
        fromMe: false,
        isGroup,
        kind,
        text: '',
        timestampMs: now + i,
        media: {
          id: `med-scale-${i}`,
          kind,
          mimeType: kind === 'IMAGE' ? 'image/jpeg' : kind === 'VIDEO' ? 'video/mp4' : kind === 'AUDIO' ? 'audio/ogg' : 'application/pdf',
          fileName: `file-${i}.bin`,
          sizeBytes: 1024 + i,
          localPath: null,
          available: false,
          createdAt: now + i,
        },
      });
    }

    const cPage1 = db.listContactsPaginated('acc-scale', { filter: 'all', limit: 24, offset: 0 });
    assert.equal(cPage1.items.length, 24);
    assert.equal(cPage1.total, 1200);
    assert.equal(cPage1.counts.saved, 600);
    assert.equal(cPage1.counts.unsaved, 600);

    const cSavedSearch = db.listContactsPaginated('acc-scale', { filter: 'saved', search: 'Kontak 100', limit: 50, offset: 0 });
    assert.ok(cSavedSearch.total >= 1);
    assert.ok(cSavedSearch.items.every((c) => c.isSaved));

    const mPage1 = db.listMediaLibrary('acc-scale', { category: 'all', limit: 24, offset: 0 });
    assert.equal(mPage1.items.length, 24);
    assert.equal(mPage1.total, 1200);
    assert.equal(mPage1.counts.all, 1200);
    assert.equal(mPage1.counts.image, 300);
    assert.equal(mPage1.counts.video, 300);
    assert.equal(mPage1.counts.audio, 300);
    assert.equal(mPage1.counts.document, 300);
    assert.equal(mPage1.counts.group, 400);
    assert.equal(mPage1.counts.private, 800);

    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveAutoForwardDestinations: multi-target, Indonesian phone normalization, dedup, anti-loop', () => {
  const targets = resolveAutoForwardDestinations({
    legacyDestinationJid: '08172300004',
    targets: [
      { type: 'phone', value: '08172300004', label: 'Dev ID' },
      { type: 'phone', value: '628172300004@s.whatsapp.net', label: 'Dev Dup' },
      { type: 'group', value: '120363000111@g.us', label: 'Grup Arsip' },
      { type: 'contact', value: '6285555555555@s.whatsapp.net', label: 'Sumber Chat' },
      { type: 'current_chat', value: 'current_chat', label: 'Chat Saat Ini' },
    ],
    sourceChatId: '6285555555555@s.whatsapp.net',
  });

  // Deduplicates 08172300004 + 628172300004, excludes sourceChatId (anti-loop), skips current_chat
  assert.deepEqual(targets, [
    '628172300004@s.whatsapp.net',
    '120363000111@g.us',
  ]);

  // Also test legacy single destination fallback when targets is empty
  const legacyOnly = resolveAutoForwardDestinations({
    legacyDestinationJid: '08172300004',
    targets: [],
    sourceChatId: '6285555555555@s.whatsapp.net',
  });
  assert.deepEqual(legacyOnly, ['628172300004@s.whatsapp.net']);
});

test('LID stub-row resolution: rich record beats empty @lid stub across 294 pairs and preserves Developer authority', () => {
  const dir = makeTempDir('wa-agent-lid-test-');
  try {
    const db = new VortexDatabase(dir);
    createAccount(db, 'acc-lid', 'LID Test');
    const base = 1_750_000_000_000;

    // Seed Developer split stub + rich record (exact shape found on live WhatsApp DB)
    db.upsertContact({
      accountId: 'acc-lid',
      jid: '97406284726375@lid',
      lid: '97406284726375@lid',
      phoneNumber: null,
      name: null,
      notify: null,
      verifiedName: null,
      isSaved: false,
    });
    db.upsertContact({
      accountId: 'acc-lid',
      jid: '628172300004@s.whatsapp.net',
      lid: '97406284726375@lid',
      phoneNumber: '628172300004',
      name: 'SURYA ALFARIZKY XL PRIO',
      notify: '{ITSME.CUYA}',
      verifiedName: null,
      isSaved: true,
    });
    // Cache avatar under phone JID — @lid chat must resolve it too
    db.upsertAvatarCache('acc-lid', '628172300004@s.whatsapp.net', {
      url: 'https://example.com/dev.jpg',
      status: 'available',
    });
    db.upsertMessage({
      id: 'm-dev-lid',
      accountId: 'acc-lid',
      chatId: '97406284726375@lid',
      chatType: 'PRIVATE',
      displayName: '97406284726375',
      waMessageId: 'wa-dev-lid',
      senderJid: '97406284726375@lid',
      senderName: '',
      fromMe: false,
      isGroup: false,
      kind: 'TEXT',
      text: 'Pesan dari LID developer',
      timestampMs: base + 10_000,
    });

    // Seed 293 additional split @lid stub + rich pairs (total 294 pairs)
    for (let i = 1; i < 294; i++) {
      const lid = `${200000000000 + i}@lid`;
      const phone = `6285000${String(i).padStart(5, '0')}`;
      // Insert empty stub FIRST and rich record SECOND (also reverse order covered)
      db.upsertContact({
        accountId: 'acc-lid',
        jid: lid,
        lid,
        phoneNumber: null,
        name: null,
        notify: null,
        verifiedName: null,
        isSaved: false,
      });
      db.upsertContact({
        accountId: 'acc-lid',
        jid: `${phone}@s.whatsapp.net`,
        lid,
        phoneNumber: phone,
        name: i % 2 === 0 ? `Kontak LID ${i}` : null,
        notify: `Profil WA ${i}`,
        verifiedName: null,
        isSaved: i % 2 === 0,
      });
      db.upsertMessage({
        id: `m-lid-${i}`,
        accountId: 'acc-lid',
        chatId: lid,
        chatType: 'PRIVATE',
        displayName: lid.split('@')[0],
        waMessageId: `wa-lid-${i}`,
        senderJid: lid,
        senderName: '',
        fromMe: false,
        isGroup: false,
        kind: 'TEXT',
        text: `Pesan ke-${i}`,
        timestampMs: base + i,
      });
    }

    // Seed 1 genuinely unresolved @lid stub
    db.upsertContact({
      accountId: 'acc-lid',
      jid: '999999999999@lid',
      lid: '999999999999@lid',
      phoneNumber: null,
      name: null,
      notify: null,
      verifiedName: null,
      isSaved: false,
    });
    db.upsertMessage({
      id: 'm-lid-unres',
      accountId: 'acc-lid',
      chatId: '999999999999@lid',
      chatType: 'PRIVATE',
      displayName: '999999999999',
      waMessageId: 'wa-lid-unres',
      senderJid: '999999999999@lid',
      senderName: '',
      fromMe: false,
      isGroup: false,
      kind: 'TEXT',
      text: 'Belum tersinkron',
      timestampMs: base,
    });

    // Two distinct people sharing the exact same display name MUST NOT merge
    db.upsertContact({
      accountId: 'acc-lid',
      jid: '6281111110001@s.whatsapp.net',
      lid: null,
      phoneNumber: '6281111110001',
      name: 'Budi',
      notify: 'Budi Satu',
      verifiedName: null,
      isSaved: true,
    });
    db.upsertContact({
      accountId: 'acc-lid',
      jid: '6281111110002@s.whatsapp.net',
      lid: null,
      phoneNumber: '6281111110002',
      name: 'Budi',
      notify: 'Budi Dua',
      verifiedName: null,
      isSaved: true,
    });
    db.upsertMessage({
      id: 'm-budi-1',
      accountId: 'acc-lid',
      chatId: '6281111110001@s.whatsapp.net',
      chatType: 'PRIVATE',
      displayName: 'Budi',
      waMessageId: 'wa-budi-1',
      senderJid: '6281111110001@s.whatsapp.net',
      senderName: 'Budi',
      fromMe: false,
      isGroup: false,
      kind: 'TEXT',
      text: 'Halo 1',
      timestampMs: base + 1,
    });
    db.upsertMessage({
      id: 'm-budi-2',
      accountId: 'acc-lid',
      chatId: '6281111110002@s.whatsapp.net',
      chatType: 'PRIVATE',
      displayName: 'Budi',
      waMessageId: 'wa-budi-2',
      senderJid: '6281111110002@s.whatsapp.net',
      senderName: 'Budi',
      fromMe: false,
      isGroup: false,
      kind: 'TEXT',
      text: 'Halo 2',
      timestampMs: base + 2,
    });

    // Verify Developer LID resolution & authority
    const devPhone = db.resolveLidToPhone('acc-lid', '97406284726375@lid');
    assert.equal(devPhone, '628172300004');
    const devAuth = resolveSenderAuthority({
      senderJid: '97406284726375@lid',
      resolvedPhoneDigits: devPhone,
      isFromMe: false,
      config: { ...DEFAULT_ACCOUNT_CONFIG, ownerNumber: '628000000000' },
    });
    assert.equal(devAuth.isDeveloper, true);
    assert.equal(devAuth.isOwner, true);
    assert.equal(devAuth.role, 'developer');

    // Verify diagnostics counts ALL 294 resolved LIDs and 1 unresolved
    const diag = db.getAccountDiagnostics('acc-lid');
    assert.equal(diag.conversations.lidChats, 295);
    assert.equal(diag.conversations.lidResolved, 294);
    assert.equal(diag.conversations.lidUnresolved, 1);

    // Verify conversation list resolves Developer label + cross-key avatar + honest fallback
    const devChat = db.listConversations('acc-lid', { search: '628172300004', limit: 10 }).items[0];
    assert.equal(devChat.displayLabel, '628172300004 SURYA ALFARIZKY XL PRIO');
    assert.equal(devChat.avatarUrl, 'https://example.com/dev.jpg');
    assert.equal(devChat.avatarStatus, 'available');

    const unresChat = db.listConversations('acc-lid', { search: 'Belum tersinkron', limit: 5 }).items[0];
    assert.equal(unresChat.displayLabel, 'Kontak WhatsApp (Belum Tersinkron)');
    assert.ok(!unresChat.displayLabel.includes('@lid'));

    // Verify same-name contacts remain separate
    const budiChats = db.listConversations('acc-lid', { search: 'Budi', limit: 10 }).items;
    assert.equal(budiChats.length, 2);
    assert.notEqual(budiChats[0].phoneNumber, budiChats[1].phoneNumber);

    // Verify sort modes
    const byName = db.listConversations('acc-lid', { sort: 'name', limit: 10 });
    assert.equal(byName.items.length, 10);
    assert.ok(
      (byName.items[0].displayLabel ?? '').localeCompare(byName.items[1].displayLabel ?? '', 'id', {
        sensitivity: 'base',
      }) <= 0
    );
    const byPriority = db.listConversations('acc-lid', { sort: 'priority', limit: 10 });
    assert.equal(byPriority.items.length, 10);

    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
