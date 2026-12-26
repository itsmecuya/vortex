import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  AVATAR_MAX_BYTES,
  buildAiProviderStatus,
  canonicalizePhoneDigits,
  checkOfficialUpdates,
  detectImageExtension,
  downloadAndCacheAvatar,
  evictAvatarCacheIfNeeded,
  getAvatarDiskUsage,
  isAllowedAvatarCdnUrl,
  isPlaceholderOwnerNumber,
  resolveLocalAvatarFile,
  resolveViewOnceDestination,
  saveAvatarBufferToDisk,
  UnavailableAiProvider,
  VortexDatabase,
} from '../index.ts';

function makeTempDir(prefix = 'wa-agent-excellence-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeJpegBuffer(extraBytes = 32): Buffer {
  const head = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  return Buffer.concat([head, Buffer.alloc(extraBytes, 0x22)]);
}

function makePngBuffer(extraBytes = 32): Buffer {
  const head = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  return Buffer.concat([head, Buffer.alloc(extraBytes, 0x33)]);
}

function makeWebpBuffer(extraBytes = 32): Buffer {
  const head = Buffer.from('RIFF\x24\x00\x00\x00WEBP', 'latin1');
  return Buffer.concat([head, Buffer.alloc(extraBytes, 0x44)]);
}

test('avatarDiskCache: SSRF allowlist accepts only HTTPS WhatsApp/Meta CDN hosts', () => {
  assert.equal(isAllowedAvatarCdnUrl('https://pps.whatsapp.net/v/t61.24694-24/abc.jpg'), true);
  assert.equal(isAllowedAvatarCdnUrl('https://media-cgk1-2.cdn.whatsapp.net/o1/v/pic.jpg'), true);
  assert.equal(isAllowedAvatarCdnUrl('https://scontent.fbcdn.net/v/avatar.webp'), true);
  assert.equal(isAllowedAvatarCdnUrl('https://scontent.cdninstagram.com/v/avatar.png'), true);

  // Blocked
  assert.equal(isAllowedAvatarCdnUrl('http://pps.whatsapp.net/insecure.jpg'), false);
  assert.equal(isAllowedAvatarCdnUrl('https://evilwhatsapp.net/fake.jpg'), false);
  assert.equal(isAllowedAvatarCdnUrl('https://127.0.0.1/internal'), false);
  assert.equal(isAllowedAvatarCdnUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isAllowedAvatarCdnUrl('https://localhost:3000/api/accounts'), false);
  assert.equal(isAllowedAvatarCdnUrl('not-a-url'), false);
});

test('avatarDiskCache: magic-byte validation, atomic write, path traversal guard, and isolation', () => {
  const dataDir = makeTempDir();
  try {
    assert.equal(detectImageExtension(makeJpegBuffer()), 'jpg');
    assert.equal(detectImageExtension(makePngBuffer()), 'png');
    assert.equal(detectImageExtension(makeWebpBuffer()), 'webp');
    assert.equal(detectImageExtension(Buffer.from('<svg onload=alert(1)></svg>')), null);
    assert.equal(detectImageExtension(Buffer.from('<html>not an image</html>')), null);

    // Reject spoofed non-image and oversized payloads
    assert.equal(
      saveAvatarBufferToDisk({
        dataDir,
        accountId: 'acc-1',
        jid: '628111111111@s.whatsapp.net',
        buffer: Buffer.from('<script>alert(1)</script>'),
      }),
      null
    );
    assert.equal(
      saveAvatarBufferToDisk({
        dataDir,
        accountId: 'acc-1',
        jid: '628111111111@s.whatsapp.net',
        buffer: makeJpegBuffer(AVATAR_MAX_BYTES + 100),
      }),
      null
    );

    const saved = saveAvatarBufferToDisk({
      dataDir,
      accountId: 'acc-1',
      jid: '628111111111@s.whatsapp.net',
      buffer: makeJpegBuffer(64),
    });
    assert.ok(saved && saved.fileName.endsWith('.jpg'));

    // Replace format for same JID -> removes stale .jpg file cleanly
    const savedPng = saveAvatarBufferToDisk({
      dataDir,
      accountId: 'acc-1',
      jid: '628111111111@s.whatsapp.net',
      buffer: makePngBuffer(64),
    });
    assert.ok(savedPng && savedPng.fileName.endsWith('.png'));
    assert.equal(resolveLocalAvatarFile(dataDir, 'acc-1', saved.fileName), null);
    assert.ok(resolveLocalAvatarFile(dataDir, 'acc-1', savedPng.fileName));

    // Per-account isolation
    assert.equal(resolveLocalAvatarFile(dataDir, 'acc-2', savedPng.fileName), null);

    // Path traversal blocked
    assert.equal(resolveLocalAvatarFile(dataDir, 'acc-1', `../${savedPng.fileName}`), null);
    assert.equal(resolveLocalAvatarFile(dataDir, 'acc-1', `..\\${savedPng.fileName}`), null);
    assert.equal(resolveLocalAvatarFile(dataDir, 'acc-1', 'sub/abc1234567890abcdef.png'), null);
    assert.equal(resolveLocalAvatarFile(dataDir, 'acc-1', '../../.master.key'), null);

    const usage = getAvatarDiskUsage(dataDir, 'acc-1');
    assert.equal(usage.count, 1);
    assert.equal(usage.totalBytes, savedPng.sizeBytes);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('avatarDiskCache: quota eviction deletes oldest file first without touching unrelated files', () => {
  const dataDir = makeTempDir();
  try {
    const a1 = saveAvatarBufferToDisk({
      dataDir,
      accountId: 'acc-evict',
      jid: '628111000001@s.whatsapp.net',
      buffer: makeJpegBuffer(200),
    })!;
    const a2 = saveAvatarBufferToDisk({
      dataDir,
      accountId: 'acc-evict',
      jid: '628111000002@s.whatsapp.net',
      buffer: makeJpegBuffer(200),
    })!;
    const a3 = saveAvatarBufferToDisk({
      dataDir,
      accountId: 'acc-evict',
      jid: '628111000003@s.whatsapp.net',
      buffer: makeJpegBuffer(200),
    })!;

    // Set distinct mtimes so a1 is oldest
    const p1 = resolveLocalAvatarFile(dataDir, 'acc-evict', a1.fileName)!;
    const p2 = resolveLocalAvatarFile(dataDir, 'acc-evict', a2.fileName)!;
    const p3 = resolveLocalAvatarFile(dataDir, 'acc-evict', a3.fileName)!;
    fs.utimesSync(p1, new Date(1_700_000_001_000), new Date(1_700_000_001_000));
    fs.utimesSync(p2, new Date(1_700_000_002_000), new Date(1_700_000_002_000));
    fs.utimesSync(p3, new Date(1_700_000_003_000), new Date(1_700_000_003_000));

    // Drop an unrelated sentinel file in media/ — must never be touched
    const mediaDir = path.join(dataDir, 'accounts', 'acc-evict', 'media');
    fs.mkdirSync(mediaDir, { recursive: true });
    const sentinelPath = path.join(mediaDir, 'keep-me.bin');
    fs.writeFileSync(sentinelPath, Buffer.from('user-media'));

    const res = evictAvatarCacheIfNeeded(dataDir, 'acc-evict', 450);
    assert.equal(res.evictedCount, 1);
    assert.equal(resolveLocalAvatarFile(dataDir, 'acc-evict', a1.fileName), null);
    assert.ok(resolveLocalAvatarFile(dataDir, 'acc-evict', a2.fileName));
    assert.ok(resolveLocalAvatarFile(dataDir, 'acc-evict', a3.fileName));
    assert.equal(fs.existsSync(sentinelPath), true);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('avatarDiskCache: downloadAndCacheAvatar enforces content-type and redirects safely', async () => {
  const dataDir = makeTempDir();
  try {
    const htmlFetch = (async () =>
      new Response('<html>oops</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })) as typeof fetch;
    const htmlRes = await downloadAndCacheAvatar({
      dataDir,
      accountId: 'acc-dl',
      jid: '628111000010@s.whatsapp.net',
      url: 'https://pps.whatsapp.net/v/test.jpg',
      fetchImpl: htmlFetch,
    });
    assert.equal(htmlRes, null);

    let capturedRedirect: RequestRedirect | undefined;
    const okFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedRedirect = init?.redirect;
      return new Response(new Uint8Array(makeJpegBuffer(40)), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    }) as typeof fetch;

    const okFile = await downloadAndCacheAvatar({
      dataDir,
      accountId: 'acc-dl',
      jid: '628111000010@s.whatsapp.net',
      url: 'https://pps.whatsapp.net/v/valid.jpg',
      fetchImpl: okFetch,
    });
    assert.ok(okFile && okFile.endsWith('.jpg'));
    assert.equal(capturedRedirect, 'error');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('database migration v5: avatar_cache.local_file is idempotent and preserved across reopen/upsert', () => {
  const dataDir = makeTempDir();
  let db = new VortexDatabase(dataDir);
  try {
    const acc = db.createAccount({ id: 'test-avatar-acc', label: 'Test Avatar Account' });
    db.upsertAvatarCache(acc.id, '628123450001@s.whatsapp.net', {
      url: 'https://pps.whatsapp.net/v/expired.jpg',
      localFile: '0123456789abcdef0123456789abcdef.jpg',
      status: 'available',
    });

    // Upsert without localFile must preserve existing local_file via COALESCE
    db.upsertAvatarCache(acc.id, '628123450001@s.whatsapp.net', {
      url: 'https://pps.whatsapp.net/v/new-cdn.jpg',
      status: 'available',
    });

    const cached = db.getAvatarCache(acc.id, '628123450001@s.whatsapp.net');
    assert.equal(cached?.localFile, '0123456789abcdef0123456789abcdef.jpg');
    assert.equal(cached?.url, 'https://pps.whatsapp.net/v/new-cdn.jpg');

    db.close();
    // Reopen runs additive migrations again — must be idempotent and keep data
    db = new VortexDatabase(dataDir);
    const reopened = db.getAvatarCache(acc.id, '628123450001@s.whatsapp.net');
    assert.equal(reopened?.localFile, '0123456789abcdef0123456789abcdef.jpg');
    assert.equal(reopened?.status, 'available');
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('aiProvider: UnavailableAiProvider returns honest unavailable responses for all 6 capabilities', async () => {
  const provider = new UnavailableAiProvider();
  assert.equal(provider.id, 'none');
  assert.equal(provider.available, false);

  const results = await Promise.all([
    provider.summarizeConversation(),
    provider.smartSearch(),
    provider.classifyMessage(),
    provider.draftReply(),
    provider.detectSpam(),
    provider.assistWorkflow(),
  ]);

  assert.equal(results.length, 6);
  for (const r of results) {
    assert.equal(r.ok, false);
    assert.equal(r.available, false);
    assert.equal(r.data, null);
    assert.equal(r.provider, 'none');
    assert.ok(r.reason && r.reason.length > 0);
  }

  const offStatus = buildAiProviderStatus(false);
  assert.equal(offStatus.available, false);
  assert.equal(offStatus.provider, 'none');
  assert.equal(offStatus.requiresExplicitSendApproval, true);
  assert.equal(Object.values(offStatus.capabilities).every((v) => v === false), true);

  const onStatus = buildAiProviderStatus(true);
  assert.equal(onStatus.available, true);
  assert.equal(onStatus.provider, 'gemini');
  assert.equal(onStatus.requiresExplicitSendApproval, true);
  assert.equal(Object.values(onStatus.capabilities).every((v) => v === true), true);
});

test('updateService: honest official source checks and strict separation of bundled plugins', async () => {
  const unset = await checkOfficialUpdates({
    currentVersion: '1.0.0',
    currentVersionCode: 1,
    pluginCount: 30,
    commandCount: 164,
    manifestUrl: null,
  });
  assert.equal(unset.app.status, 'unconfigured');
  assert.equal(unset.app.updateAvailable, false);
  assert.equal(unset.plugins.status, 'bundled_local');
  assert.equal(unset.plugins.updateAvailable, false);
  assert.equal(unset.autoDownloadEnabled, false);
  assert.equal(unset.autoInstallEnabled, false);

  const insecure = await checkOfficialUpdates({
    currentVersion: '1.0.0',
    currentVersionCode: 1,
    pluginCount: 30,
    commandCount: 164,
    manifestUrl: 'http://example.com/manifest.json',
  });
  assert.equal(insecure.app.status, 'check_failed');
  assert.equal(insecure.app.updateAvailable, false);

  const newer = await checkOfficialUpdates({
    currentVersion: '1.0.0',
    currentVersionCode: 1,
    pluginCount: 30,
    commandCount: 164,
    manifestUrl: 'https://releases.example.com/wa-agent.json',
    fetchImpl: (async () =>
      new Response(JSON.stringify({ version: '1.1.0', notes: 'Perbaikan stabilitas.' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch,
  });
  assert.equal(newer.app.status, 'update_available');
  assert.equal(newer.app.updateAvailable, true);
  assert.equal(newer.app.latestVersion, '1.1.0');
  assert.equal(newer.autoDownloadEnabled, false);
  assert.equal(newer.autoInstallEnabled, false);

  const same = await checkOfficialUpdates({
    currentVersion: '1.0.0',
    currentVersionCode: 1,
    pluginCount: 30,
    commandCount: 164,
    manifestUrl: 'https://releases.example.com/wa-agent.json',
    fetchImpl: (async () =>
      new Response(JSON.stringify({ version: 'v1.0.0' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch,
  });
  assert.equal(same.app.status, 'up_to_date');
  assert.equal(same.app.updateAvailable, false);
});

test('ownerNumber safety: canonicalization and placeholder blocking for delivery targets', () => {
  assert.equal(canonicalizePhoneDigits('08123456789'), '628123456789');
  assert.equal(canonicalizePhoneDigits('+62 812-3456-789'), '628123456789');
  assert.equal(isPlaceholderOwnerNumber('628000000000'), true);
  assert.equal(isPlaceholderOwnerNumber('08000000000'), false); // 08000000000 != 628000000000 raw until canonicalized
  assert.equal(isPlaceholderOwnerNumber(canonicalizePhoneDigits('08000000000')), true);
  assert.equal(isPlaceholderOwnerNumber('6281234567890'), true);
  assert.equal(isPlaceholderOwnerNumber('628172300004'), false);

  const blocked = resolveViewOnceDestination(
    {
      ownerNumber: '628000000000',
      viewOnceDestinationMode: 'OWNER_DM',
      viewOnceCustomJid: '',
    },
    '6283100006103@s.whatsapp.net'
  );
  assert.equal(blocked.status, 'BLOCKED_CONFIG');
  assert.equal(blocked.jid, null);

  const allowed = resolveViewOnceDestination(
    {
      ownerNumber: '08172300004',
      viewOnceDestinationMode: 'OWNER_DM',
      viewOnceCustomJid: '',
    },
    '6283100006103@s.whatsapp.net'
  );
  assert.equal(allowed.status, 'READY');
  assert.equal(allowed.jid, '628172300004@s.whatsapp.net');
});

test('studio inbox scalability: 420-message thread paginates chronologically without duplicates', () => {
  const dataDir = makeTempDir();
  const db = new VortexDatabase(dataDir);
  try {
    const acc = db.createAccount({ id: 'scale-test-acc', label: 'Scale Test Account' });
    const chatId = '628999888777@s.whatsapp.net';
    const baseTs = 1_750_000_000_000;
    const totalCount = 420;

    for (let i = 0; i < totalCount; i++) {
      db.upsertMessage({
        id: `msg-scale-${i}`,
        accountId: acc.id,
        chatId,
        chatType: 'PRIVATE',
        displayName: 'Tester',
        waMessageId: `SCALE_${i}`,
        senderJid: i % 3 === 0 ? '6283100006103@s.whatsapp.net' : chatId,
        senderName: i % 3 === 0 ? 'Anda' : 'Tester',
        fromMe: i % 3 === 0,
        isGroup: false,
        kind: 'TEXT',
        text: `Pesan ke-${i}`,
        timestampMs: baseTs + i * 1000,
      });
    }

    const start = Date.now();
    const p1 = db.listMessages(acc.id, chatId, { limit: 50, offset: 0 });
    const p2 = db.listMessages(acc.id, chatId, { limit: 50, offset: 50 });
    const elapsedMs = Date.now() - start;

    assert.equal(p1.total, totalCount);
    assert.equal(p1.items.length, 50);
    assert.equal(p2.items.length, 50);
    // p1 holds latest 50 (370..419) in chronological order
    assert.equal(p1.items[0].waMessageId, 'SCALE_370');
    assert.equal(p1.items[49].waMessageId, 'SCALE_419');
    // p2 holds previous 50 (320..369) in chronological order
    assert.equal(p2.items[0].waMessageId, 'SCALE_320');
    assert.equal(p2.items[49].waMessageId, 'SCALE_369');

    const ids = new Set([...p1.items, ...p2.items].map((m) => m.id));
    assert.equal(ids.size, 100);
    assert.ok(elapsedMs < 2000, `Expected fast pagination, took ${elapsedMs}ms`);
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
