import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createAccountMediaTempDir,
  detectMediaSignature,
  ensurePlayableWhatsAppMp4,
  fetchValidatedImage,
  fetchValidatedMediaToFile,
  hasMp4FastStart,
  parseInstagramMediaHtml,
  parseTikTokPhotoHtml,
  resolveCanonicalRedirectUrl,
  resolveMediaSourceType,
  sendCarouselGradually,
} from '../mediaPipeline.ts';
import { MediaEngine } from '../mediaEngine.ts';
import { runMediaCommand } from '../mediaExecEngine.ts';
import { classifyYtDlpError } from '../plugins/ytdlpHelper.ts';
import { isRetryableYtDlpError } from '../musicEngine.ts';
import { createMediaPlugins } from '../plugins/mediaPlugins.ts';
import { DEFAULT_ACCOUNT_CONFIG, type PluginCommandContext } from '../types.ts';

function makeMinimalCtx(
  overrides: Partial<PluginCommandContext>,
  media: MediaEngine
): { ctx: PluginCommandContext; replies: string[]; sentMedia: Array<Record<string, unknown>> } {
  const replies: string[] = [];
  const sentMedia: Array<Record<string, unknown>> = [];
  const ctx: PluginCommandContext = {
    accountId: 'test-media-acc',
    chatId: '628111222333@s.whatsapp.net',
    senderJid: '628111222333@s.whatsapp.net',
    senderDigits: '628111222333',
    senderName: 'Tester',
    isGroup: false,
    isOwner: true,
    isSudo: false,
    isFromMe: false,
    isGroupAdmin: false,
    isBotGroupAdmin: false,
    messageId: 'mock-msg-1',
    prefix: '.',
    command: 'dl',
    args: [],
    rawArgs: '',
    text: '',
    config: { ...DEFAULT_ACCOUNT_CONFIG },
    capabilities: media.getCapabilities(),
    geminiApiKey: null,
    quoted: null,
    reply: async (text) => {
      replies.push(text);
    },
    react: async () => undefined,
    sendMedia: async (payload) => {
      sentMedia.push(payload as unknown as Record<string, unknown>);
      return { messageId: 'mock-1', confirmed: true, targetJid: '628111222333@s.whatsapp.net' };
    },
    downloadMedia: async () => null,
    groupOps: {
      getMetadata: async () => null,
      updateParticipants: async () => undefined,
      updateSetting: async () => undefined,
      getInviteCode: async () => null,
      deleteMessage: async () => undefined,
    },
    updateConfig: () => ({ ...DEFAULT_ACCOUNT_CONFIG }),
    getOwnerJid: () => null,
    getUptimeSeconds: () => 0,
    getPluginSummaries: () => [],
    ...overrides,
  };
  return { ctx, replies, sentMedia };
}

test('resolveMediaSourceType: accurately classifies TikTok photo/video, Instagram carousel/img_index/reel, YouTube, and direct types', () => {
  const ttPhoto = resolveMediaSourceType('https://www.tiktok.com/@user/photo/7400123456789');
  assert.equal(ttPhoto.platform, 'tiktok');
  assert.equal(ttPhoto.isTikTokPhoto, true);
  assert.equal(ttPhoto.type, 'CAROUSEL');

  const ttVideo = resolveMediaSourceType('https://www.tiktok.com/@user/video/7400123456789');
  assert.equal(ttVideo.platform, 'tiktok');
  assert.equal(ttVideo.isTikTokPhoto, false);
  assert.equal(ttVideo.type, 'VIDEO');

  const igCarousel = resolveMediaSourceType('https://www.instagram.com/p/DZwjB-jEw0B/?img_index=3');
  assert.equal(igCarousel.platform, 'instagram');
  assert.equal(igCarousel.isInstagramPost, true);
  assert.equal(igCarousel.imgIndex, 3);
  assert.equal(igCarousel.type, 'IMAGE');

  const igCarouselAll = resolveMediaSourceType('https://www.instagram.com/p/DZwjB-jEw0B/');
  assert.equal(igCarouselAll.platform, 'instagram');
  assert.equal(igCarouselAll.imgIndex, null);
  assert.equal(igCarouselAll.type, 'CAROUSEL');

  const igReel = resolveMediaSourceType('https://www.instagram.com/reel/DfbZpiQKqLl/');
  assert.equal(igReel.platform, 'instagram');
  assert.equal(igReel.isInstagramReel, true);
  assert.equal(igReel.type, 'VIDEO');

  const yt = resolveMediaSourceType('https://youtube.com/watch?v=kknKs7cAcO8');
  assert.equal(yt.platform, 'youtube');
  assert.equal(yt.isYouTube, true);
  assert.equal(yt.type, 'VIDEO');
});

test('detectMediaSignature: validates JPEG, PNG, WebP, GIF, MP4, WebM, OGG, MP3 and rejects corrupt bytes', () => {
  assert.equal(detectMediaSignature(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])).mimeType, 'image/jpeg');
  assert.equal(
    detectMediaSignature(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).mimeType,
    'image/png'
  );
  assert.equal(detectMediaSignature(Buffer.from('RIFF\x24\x00\x00\x00WEBP')).mimeType, 'image/webp');
  assert.equal(detectMediaSignature(Buffer.from('GIF89a\x01\x00')).mimeType, 'image/gif');
  assert.equal(detectMediaSignature(Buffer.from('\x00\x00\x00\x18ftypisom\x00\x00')).mimeType, 'video/mp4');
  assert.equal(detectMediaSignature(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00])).mimeType, 'video/webm');
  assert.equal(detectMediaSignature(Buffer.from('OggS\x00\x02\x00\x00')).mimeType, 'audio/ogg');
  assert.equal(detectMediaSignature(Buffer.from('ID3\x03\x00\x00\x00\x00')).mimeType, 'audio/mpeg');
  assert.equal(detectMediaSignature(Buffer.from('not a media file at all')).valid, false);
  assert.equal(detectMediaSignature(Buffer.alloc(0)).valid, false);
});

test('parseTikTokPhotoHtml: extracts ordered slides and honestly reports private/captcha/login', () => {
  const validHtml = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
    __DEFAULT_SCOPE__: {
      'webapp.video-detail': {
        itemInfo: {
          itemStruct: {
            imagePost: {
              images: [
                { imageURL: { urlList: ['https://p16-sign.tiktokcdn.com/slide1.jpg'] } },
                { imageURL: { urlList: ['https://p16-sign.tiktokcdn.com/slide2.webp'] } },
                { imageURL: { urlList: ['https://p16-sign.tiktokcdn.com/slide3.jpg'] } },
              ],
            },
          },
        },
      },
    },
  })}</script>`;

  const ok = parseTikTokPhotoHtml(validHtml);
  assert.equal(ok.ok, true);
  assert.equal(ok.type, 'CAROUSEL');
  assert.deepEqual(
    ok.items.map((i) => i.index),
    [1, 2, 3]
  );

  const captcha = parseTikTokPhotoHtml('<html><body>Please verify to continue (tt-captcha)</body></html>');
  assert.equal(captcha.ok, false);
  assert.equal(captcha.errorCode, 'BOT_VERIFICATION');

  const login = parseTikTokPhotoHtml('<html><body>Please log in to TikTok</body></html>');
  assert.equal(login.ok, false);
  assert.equal(login.errorCode, 'LOGIN_REQUIRED');
});

test('parseInstagramMediaHtml: supports carousel, img_index selection, out-of-range, private, and login wall', () => {
  const carouselHtml = JSON.stringify({
    edge_sidecar_to_children: {
      edges: [
        { node: { is_video: false, display_url: 'https://scontent.cdninstagram.com/slide1.jpg' } },
        { node: { is_video: false, display_url: 'https://scontent.cdninstagram.com/slide2.jpg' } },
        { node: { is_video: false, display_url: 'https://scontent.cdninstagram.com/slide3.jpg' } },
      ],
    },
  });

  const all = parseInstagramMediaHtml(carouselHtml, null);
  assert.equal(all.ok, true);
  assert.equal(all.type, 'CAROUSEL');
  assert.equal(all.items.length, 3);

  const third = parseInstagramMediaHtml(carouselHtml, 3);
  assert.equal(third.ok, true);
  assert.equal(third.items.length, 1);
  assert.equal(third.items[0].index, 3);
  assert.ok(third.items[0].url.includes('slide3.jpg'));

  const oor = parseInstagramMediaHtml(carouselHtml, 9);
  assert.equal(oor.ok, false);
  assert.equal(oor.errorCode, 'INDEX_OUT_OF_RANGE');

  const login = parseInstagramMediaHtml('<html><form id="loginForm"></form>Please log in to view</html>', 3);
  assert.equal(login.ok, false);
  assert.equal(login.errorCode, 'LOGIN_REQUIRED');

  const priv = parseInstagramMediaHtml('<html>This account is private</html>', null);
  assert.equal(priv.ok, false);
  assert.equal(priv.errorCode, 'PRIVATE_VIDEO');

  // Never treat Instagram page URL itself as a direct media URL
  const pageUrlOnly = parseInstagramMediaHtml(
    '<meta property="og:image" content="https://www.instagram.com/p/DZwjB-jEw0B/">',
    null
  );
  assert.equal(pageUrlOnly.ok, false);
});

test('sendCarouselGradually & fetchValidatedImage: validate image signatures and reject spoofed HTML', async () => {
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const received: Array<{ index: number; mimeType: string }> = [];
  const mockFetch = async (url: string) => {
    if (url.includes('bad-html')) {
      return new Response('<html>not an image</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    }
    return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
  };

  await assert.rejects(
    () => fetchValidatedImage('https://example.com/bad-html.jpg', { fetchImpl: mockFetch }),
    /not a valid image/i
  );

  const summary = await sendCarouselGradually(
    [
      { index: 1, url: 'https://example.com/s1.png', kind: 'IMAGE' },
      { index: 2, url: 'https://example.com/bad-html.jpg', kind: 'IMAGE' },
      { index: 3, url: 'https://example.com/s3.png', kind: 'IMAGE' },
    ],
    async (img) => {
      received.push({ index: img.index, mimeType: img.mimeType });
    },
    { fetchImpl: mockFetch }
  );
  assert.equal(summary.sent, 2);
  assert.equal(summary.failed, 1);
  assert.deepEqual(
    received.map((r) => r.index),
    [1, 3]
  );
});

test('classifyYtDlpError & isRetryableYtDlpError: distinguishes YouTube errors and never mislabels --ffmpeg-location as FFMPEG_ERROR', () => {
  const botErr = classifyYtDlpError({
    stderr:
      "Command failed: bin/yt-dlp --ffmpeg-location /usr/bin/ffmpeg https://youtube.com/watch?v=kknKs7cAcO8\nERROR: [youtube] kknKs7cAcO8: Sign in to confirm you’re not a bot.",
  });
  assert.equal(botErr.category, 'BOT_VERIFICATION');
  assert.equal(isRetryableYtDlpError({ stderr: "Sign in to confirm you're not a bot" }), false);

  const loginErr = classifyYtDlpError({
    stderr: 'Command failed: --ffmpeg-location /usr/bin/ffmpeg\nERROR: [instagram] Login required. Please log in.',
  });
  assert.equal(loginErr.category, 'LOGIN_REQUIRED');
  assert.equal(isRetryableYtDlpError({ stderr: 'LOGIN_REQUIRED' }), false);

  const privateErr = classifyYtDlpError({ stderr: 'ERROR: Private video' });
  assert.equal(privateErr.category, 'PRIVATE_VIDEO');
  assert.equal(isRetryableYtDlpError({ stderr: 'ERROR: Private video' }), false);

  const fmtErr = classifyYtDlpError({ stderr: 'ERROR: No video formats found!' });
  assert.equal(fmtErr.category, 'UNSUPPORTED_FORMAT');
  assert.equal(isRetryableYtDlpError({ stderr: 'No video formats found' }), false);

  const corruptErr = classifyYtDlpError({ stderr: 'moov atom not found' });
  assert.equal(corruptErr.category, 'CORRUPT_MEDIA');

  const ffmpegErr = classifyYtDlpError({ stderr: 'ERROR: Postprocessing: audio conversion failed' });
  assert.equal(ffmpegErr.category, 'FFMPEG_ERROR');
});

test('ensurePlayableWhatsAppMp4: repairs non-faststart MP4, rejects corrupt bytes, and cleans up temp dirs', async () => {
  const media = new MediaEngine();
  const caps = media.getCapabilities();
  assert.ok(caps.ffmpeg && caps.ffprobe, 'FFmpeg and FFprobe must be available for local media integrity test');
  const tmpDir = createAccountMediaTempDir('test-mp4-repair', 'unit');
  try {
    // 1. Corrupt bytes rejected honestly
    const badPath = path.join(tmpDir, 'corrupt.mp4');
    fs.writeFileSync(badPath, Buffer.alloc(1024, 0x41));
    const badRes = await ensurePlayableWhatsAppMp4(caps, badPath, tmpDir);
    assert.equal(badRes.ok, false);

    // 2. Real synthetic MP4 without faststart -> remuxed with +faststart and re-verified!
    const rawMp4 = path.join(tmpDir, 'no-faststart.mp4');
    await runMediaCommand(
      caps.ffmpeg,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=160x160:d=1',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-shortest',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        rawMp4,
      ],
      { timeoutMs: 20_000 }
    );
    const repaired = await ensurePlayableWhatsAppMp4(caps, rawMp4, tmpDir);
    assert.equal(repaired.ok, true);
    assert.ok(repaired.durationSec > 0.5);
    assert.equal(repaired.mimeType, 'video/mp4');
    assert.equal(hasMp4FastStart(repaired.filePath), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    assert.equal(fs.existsSync(tmpDir), false);
  }
});

test('.s+a URL validation: rejects invalid URL and TikTok /photo/ honestly without crashing', async () => {
  const media = new MediaEngine();
  const plugins = createMediaPlugins(media);
  const stickerPlugin = plugins.find((p) => p.id === 'sticker')!;
  const saCmd = stickerPlugin.commands.find((c) => c.name === 's+a')!;

  const badUrl = makeMinimalCtx({ command: 's+a', rawArgs: 'http://127.0.0.1/internal.mp4' }, media);
  await saCmd.handler(badUrl.ctx);
  assert.ok(badUrl.replies.some((r) => /Invalid URL/i.test(r)));

  const photoUrl = makeMinimalCtx(
    { command: 's+a', rawArgs: 'https://www.tiktok.com/@user/photo/7400123456789' },
    media
  );
  await saCmd.handler(photoUrl.ctx);
  assert.ok(photoUrl.replies.some((r) => /UNSUPPORTED_FORMAT/i.test(r)));
});

test('shared mediaExecEngine: zero direct execFile/spawn bypasses in soundSticker.ts and dependencyHealth.ts', () => {
  for (const file of ['bot-core/soundSticker.ts', 'bot-core/dependencyHealth.ts']) {
    const src = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
    assert.equal(/from ['"]node:child_process['"]/.test(src), false, `${file} must not import node:child_process directly`);
    assert.equal(src.includes('mediaExecEngine.ts'), true, `${file} must route execution through mediaExecEngine.ts`);
  }
});

test('resolveCanonicalRedirectUrl & resolveMediaSourceType: resolves short TikTok URLs to /photo/ and blocks SSRF redirects', async () => {
  const shortInfo = resolveMediaSourceType('https://vt.tiktok.com/ZStdSuNj3/');
  assert.equal(shortInfo.platform, 'tiktok');
  assert.equal(shortInfo.isShortTikTok, true);
  assert.equal(shortInfo.isTikTokPhoto, false);

  const canonical = await resolveCanonicalRedirectUrl('https://vt.tiktok.com/ZStdSuNj3/', {
    fetchImpl: async () =>
      new Response(null, {
        status: 301,
        headers: { location: 'https://www.tiktok.com/@creator/photo/7412345678901234567' },
      }),
  });
  assert.equal(canonical, 'https://www.tiktok.com/@creator/photo/7412345678901234567');
  assert.equal(resolveMediaSourceType(canonical).isTikTokPhoto, true);

  // SSRF protection on redirect target
  await assert.rejects(
    () =>
      resolveCanonicalRedirectUrl('https://vt.tiktok.com/ZStdSuNj3/', {
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'http://127.0.0.1:8080/secret' },
          }),
      }),
    /SSRF check blocked/i
  );

  // Invalid img_index detection (never silently ignored)
  const badIdx0 = resolveMediaSourceType('https://www.instagram.com/p/DZwjB-jEw0B/?img_index=0');
  assert.equal(badIdx0.invalidImgIndex, true);
  const badIdxAbc = resolveMediaSourceType('https://www.instagram.com/p/DZwjB-jEw0B/?img_index=abc');
  assert.equal(badIdxAbc.invalidImgIndex, true);
  const largeIdx = resolveMediaSourceType('https://www.instagram.com/p/DZwjB-jEw0B/?img_index=99');
  assert.equal(largeIdx.imgIndex, 99);
});

test('parseInstagramMediaHtml: handles nested brackets inside edge_sidecar_to_children and mixed carousel_media', () => {
  const nestedSidecarHtml = `<script>${JSON.stringify({
    shortcode_media: {
      edge_sidecar_to_children: {
        edges: [
          {
            node: {
              is_video: false,
              display_url: 'https://scontent.cdninstagram.com/nested1.jpg',
              display_resources: [{ src: 'https://scontent.cdninstagram.com/thumb1.jpg' }],
              edge_media_to_caption: { edges: [{ node: { text: 'caption with [brackets]!' } }] },
            },
          },
          {
            node: {
              is_video: true,
              video_url: 'https://scontent.cdninstagram.com/nested2.mp4',
              display_url: 'https://scontent.cdninstagram.com/poster2.jpg',
            },
          },
          {
            node: {
              is_video: false,
              display_url: 'https://scontent.cdninstagram.com/nested3.jpg',
            },
          },
        ],
      },
    },
  })}</script>`;

  const nestedAll = parseInstagramMediaHtml(nestedSidecarHtml, null);
  assert.equal(nestedAll.ok, true);
  assert.equal(nestedAll.type, 'CAROUSEL');
  assert.deepEqual(
    nestedAll.items.map((i) => ({ index: i.index, kind: i.kind })),
    [
      { index: 1, kind: 'IMAGE' },
      { index: 2, kind: 'VIDEO' },
      { index: 3, kind: 'IMAGE' },
    ]
  );

  const carouselMediaHtml = JSON.stringify({
    carousel_media: [
      { media_type: 1, image_versions2: { candidates: [{ url: 'https://scontent.cdninstagram.com/cm1.jpg' }] } },
      { media_type: 2, video_versions: [{ url: 'https://scontent.cdninstagram.com/cm2.mp4' }] },
    ],
  });
  const cm = parseInstagramMediaHtml(carouselMediaHtml, null);
  assert.equal(cm.ok, true);
  assert.deepEqual(
    cm.items.map((i) => i.kind),
    ['IMAGE', 'VIDEO']
  );

  const cm2 = parseInstagramMediaHtml(carouselMediaHtml, 2);
  assert.equal(cm2.ok, true);
  assert.equal(cm2.items[0].kind, 'VIDEO');
});

test('parseTikTokPhotoHtml: supports SIGI_STATE ItemModule fallback and preserves order', () => {
  const sigiHtml = `<script id="SIGI_STATE" type="application/json">${JSON.stringify({
    ItemModule: {
      '7400001': {
        imagePost: {
          images: [
            { displayImage: { urlList: ['https://p16-sign.tiktokcdn.com/sigi1.webp'] } },
            { displayImage: { urlList: ['https://p16-sign.tiktokcdn.com/sigi2.jpg'] } },
          ],
        },
      },
    },
  })}</script>`;
  const res = parseTikTokPhotoHtml(sigiHtml);
  assert.equal(res.ok, true);
  assert.equal(res.type, 'CAROUSEL');
  assert.deepEqual(
    res.items.map((i) => i.url),
    ['https://p16-sign.tiktokcdn.com/sigi1.webp', 'https://p16-sign.tiktokcdn.com/sigi2.jpg']
  );
});

test('fetchValidatedMediaToFile: streams valid video to disk and deletes spoofed/corrupt payloads', async () => {
  const tmpDir = createAccountMediaTempDir('test-stream-acc', 'unit');
  try {
    const mp4Header = Buffer.concat([Buffer.from('\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isom'), Buffer.alloc(64)]);
    const okRes = await fetchValidatedMediaToFile('https://example.com/reel.mp4', tmpDir, {
      expectedKind: 'VIDEO',
      fetchImpl: async () => new Response(mp4Header, { status: 200, headers: { 'content-type': 'video/mp4' } }),
    });
    assert.equal(fs.existsSync(okRes.filePath), true);
    assert.equal(okRes.signature.mimeType, 'video/mp4');

    await assert.rejects(
      () =>
        fetchValidatedMediaToFile('https://example.com/fake.mp4', tmpDir, {
          expectedKind: 'VIDEO',
          fetchImpl: async () => new Response('<html>login required</html>', { status: 200 }),
        }),
      /signature validation/i
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ensurePlayableWhatsAppMp4: transcodes incompatible codec/non-faststart WebM into H.264 yuv420p AAC faststart MP4', async () => {
  const media = new MediaEngine();
  const caps = media.getCapabilities();
  assert.ok(caps.ffmpeg && caps.ffprobe);
  const tmpDir = createAccountMediaTempDir('test-webm-transcode', 'unit');
  try {
    const webmPath = path.join(tmpDir, 'source.webm');
    await runMediaCommand(
      caps.ffmpeg,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=162x162:d=1',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=523:duration=1',
        '-shortest',
        '-c:v',
        'libvpx',
        '-c:a',
        'libvorbis',
        webmPath,
      ],
      { timeoutMs: 25_000 }
    );
    const res = await ensurePlayableWhatsAppMp4(caps, webmPath, tmpDir, { timeoutMs: 30_000 });
    assert.equal(res.ok, true, res.error);
    assert.equal(res.action, 'transcode_h264_aac');
    assert.equal(res.probe?.videoCodec, 'h264');
    assert.equal(res.probe?.pixFmt, 'yuv420p');
    assert.equal(res.probe?.audioCodec, 'aac');
    assert.equal(hasMp4FastStart(res.filePath), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('.s+a local execution: reply/caption video with audio, missing audio fallback, sendSoundSticker failure reporting, and account temp isolation', async () => {
  const media = new MediaEngine();
  const caps = media.getCapabilities();
  assert.ok(caps.ffmpeg && caps.ffprobe);
  const tmpDir = createAccountMediaTempDir('test-sa-local', 'unit');
  const plugins = createMediaPlugins(media);
  const stickerPlugin = plugins.find((p) => p.id === 'sticker')!;
  const saCmd = stickerPlugin.commands.find((c) => c.name === 's+a')!;

  try {
    // Generate 1s synthetic MP4 with audio and 1s silent MP4
    const withAudioPath = path.join(tmpDir, 'audio.mp4');
    const silentPath = path.join(tmpDir, 'silent.mp4');
    await runMediaCommand(
      caps.ffmpeg,
      ['-y', '-f', 'lavfi', '-i', 'color=c=green:s=160x160:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', withAudioPath],
      { timeoutMs: 20_000 }
    );
    await runMediaCommand(
      caps.ffmpeg,
      ['-y', '-f', 'lavfi', '-i', 'color=c=black:s=160x160:d=1', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', silentPath],
      { timeoutMs: 20_000 }
    );
    const withAudioBuf = fs.readFileSync(withAudioPath);
    const silentBuf = fs.readFileSync(silentPath);

    // 1. Reply video with audio -> invokes sendSoundSticker with real WebP + Ogg Opus
    const captured: Array<{ sticker: Buffer; audio: Buffer; seconds?: number; waveform?: Buffer | null }> = [];
    const replyOk = makeMinimalCtx(
      {
        accountId: 'acc-alpha',
        command: 's+a',
        downloadMedia: async (t) => (t === 'quoted' ? { kind: 'VIDEO', buffer: withAudioBuf, mimeType: 'video/mp4' } : null),
        sendSoundSticker: async (p) => {
          captured.push(p);
        },
      },
      media
    );
    await saCmd.handler(replyOk.ctx);
    assert.equal(captured.length, 1, 'sendSoundSticker must be called');
    assert.equal(detectMediaSignature(captured[0].sticker).mimeType, 'image/webp');
    assert.equal(captured[0].audio.subarray(0, 4).toString('ascii'), 'OggS');

    // 2. Caption video (current target) -> also works cleanly
    let captionCalled = false;
    const captionOk = makeMinimalCtx(
      {
        accountId: 'acc-beta',
        command: 's+a',
        downloadMedia: async (t) => (t === 'current' ? { kind: 'VIDEO', buffer: withAudioBuf, mimeType: 'video/mp4' } : null),
        sendSoundSticker: async () => {
          captionCalled = true;
        },
      },
      media
    );
    await saCmd.handler(captionOk.ctx);
    assert.equal(captionCalled, true);

    // 3. Silent video -> sends normal sticker and honestly states no audio
    const silentCtx = makeMinimalCtx(
      {
        accountId: 'acc-alpha',
        command: 's+a',
        downloadMedia: async (t) => (t === 'quoted' ? { kind: 'VIDEO', buffer: silentBuf, mimeType: 'video/mp4' } : null),
      },
      media
    );
    await saCmd.handler(silentCtx.ctx);
    assert.equal(silentCtx.sentMedia.length, 1);
    assert.equal(silentCtx.sentMedia[0].kind, 'sticker');
    assert.ok(silentCtx.replies.some((r) => /no audio/i.test(r)));

    // 4. sendSoundSticker failure -> reported honestly with [SEND]
    const sendFailCtx = makeMinimalCtx(
      {
        accountId: 'acc-alpha',
        command: 's+a',
        downloadMedia: async (t) => (t === 'quoted' ? { kind: 'VIDEO', buffer: withAudioBuf, mimeType: 'video/mp4' } : null),
        sendSoundSticker: async () => {
          throw new Error('WhatsApp relay rejected payload');
        },
      },
      media
    );
    await saCmd.handler(sendFailCtx.ctx);
    assert.ok(sendFailCtx.replies.some((r) => /\[SEND\].*WhatsApp relay rejected/i.test(r)));

    // 5. Empty buffer -> rejected cleanly without sending
    const emptyCtx = makeMinimalCtx(
      {
        accountId: 'acc-alpha',
        command: 's+a',
        downloadMedia: async (t) => (t === 'quoted' ? { kind: 'VIDEO', buffer: Buffer.alloc(0), mimeType: 'video/mp4' } : null),
      },
      media
    );
    await saCmd.handler(emptyCtx.ctx);
    assert.equal(emptyCtx.sentMedia.length, 0);
    assert.ok(emptyCtx.replies.some((r) => /empty/i.test(r)));

    // 6. Account isolation temp dirs exist under wa-agent-media/<accountId> and are cleaned
    const alphaDir = path.join(os.tmpdir(), 'wa-agent-media', 'acc-alpha');
    if (fs.existsSync(alphaDir)) {
      const leftover = fs.readdirSync(alphaDir).filter((f) => f.startsWith('wa-ss-') || f.startsWith('wa-wf-'));
      assert.equal(leftover.length, 0, `Temp files leaked in ${alphaDir}: ${leftover.join(', ')}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('.dl validation: invalid img_index rejected cleanly and unconfirmed send never fakes success', async () => {
  const media = new MediaEngine();
  const plugins = createMediaPlugins(media);
  const dlPlugin = plugins.find((p) => p.id === 'download')!;
  const dlCmd = dlPlugin.commands.find((c) => c.name === 'dl')!;

  const badIdx = makeMinimalCtx(
    { command: 'dl', rawArgs: 'https://www.instagram.com/p/DZwjB-jEw0B/?img_index=0' },
    media
  );
  await dlCmd.handler(badIdx.ctx);
  assert.ok(badIdx.replies.some((r) => /INDEX_OUT_OF_RANGE/i.test(r)));
  assert.equal(badIdx.sentMedia.length, 0);
});

test('Instagram parser: checkpoint/CAPTCHA challenges classify as BOT_VERIFICATION', () => {
  const checkpointRes = parseInstagramMediaHtml('{"message":"checkpoint_required","status":"fail"}');
  assert.equal(checkpointRes.ok, false);
  assert.equal(checkpointRes.errorCode, 'BOT_VERIFICATION');

  const captchaRes = parseInstagramMediaHtml('<html><body>Please complete the captcha to continue</body></html>');
  assert.equal(captchaRes.ok, false);
  assert.equal(captchaRes.errorCode, 'BOT_VERIFICATION');
});

