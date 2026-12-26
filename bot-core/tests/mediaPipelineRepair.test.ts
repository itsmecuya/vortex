import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  classifyPublicFetchError,
  createAccountMediaTempDir,
  deliverInstagramCarouselItems,
  deliverLocalPhotoItems,
  detectMediaSignature,
  ensurePlayableWhatsAppMp4,
  fetchValidatedImage,
  fetchValidatedMediaToFile,
  hasMp4FastStart,
  parseDlCommandInput,
  parseInstagramMediaHtml,
  parseTikTokPhotoHtml,
  parseYtDlpInstagramJson,
  pickBestInstagramThumbnailUrl,
  resolveCanonicalRedirectUrl,
  resolveGalleryDlInvocation,
  resolveInstagramMediaItems,
  resolveMediaSourceType,
  resolveTikTokPhotoCarousel,
  resolveTikTokPhotosViaGalleryDl,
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
  // Default /p/ posts stay CAROUSEL even when share URL includes ?img_index=3
  assert.equal(igCarousel.type, 'CAROUSEL');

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

test('.dl validation: invalid explicit slide selector rejected cleanly while URL query ?img_index=0 does not break default carousel', async () => {
  const media = new MediaEngine();
  const plugins = createMediaPlugins(media);
  const dlPlugin = plugins.find((p) => p.id === 'download')!;
  const dlCmd = dlPlugin.commands.find((c) => c.name === 'dl')!;

  const badExplicitFlag = makeMinimalCtx(
    { command: 'dl', rawArgs: 'https://www.instagram.com/p/DZwjB-jEw0B/ --slide=0' },
    media
  );
  await dlCmd.handler(badExplicitFlag.ctx);
  assert.ok(badExplicitFlag.replies.some((r) => /INDEX_OUT_OF_RANGE/i.test(r)));
  assert.equal(badExplicitFlag.sentMedia.length, 0);

  const badExplicitPos = makeMinimalCtx(
    { command: 'dl', rawArgs: 'https://www.instagram.com/p/DZwjB-jEw0B/ --index=abc' },
    media
  );
  await dlCmd.handler(badExplicitPos.ctx);
  assert.ok(badExplicitPos.replies.some((r) => /INDEX_OUT_OF_RANGE/i.test(r)));
  assert.equal(badExplicitPos.sentMedia.length, 0);
});

test('Instagram parser: checkpoint/CAPTCHA challenges classify as BOT_VERIFICATION', () => {
  const checkpointRes = parseInstagramMediaHtml('{"message":"checkpoint_required","status":"fail"}');
  assert.equal(checkpointRes.ok, false);
  assert.equal(checkpointRes.errorCode, 'BOT_VERIFICATION');

  const captchaRes = parseInstagramMediaHtml('<html><body>Please complete the captcha to continue</body></html>');
  assert.equal(captchaRes.ok, false);
  assert.equal(captchaRes.errorCode, 'BOT_VERIFICATION');
});

test('False-positive BOT_VERIFICATION regression: webpack/SDK config strings never mask TikTok or Instagram payloads', () => {
  // 1. TikTok HTML with webpack "captcha-ie" chunk manifest + real slides -> PASS
  const ttWithChunkAndSlides = `
    <html><head><title>TikTok - Make Your Day</title></head><body>
      <script>{"chunks":{"captcha-ie":["static/js/async/captcha-ie.dda808ed.js"],"captcha-in":["static/js/async/captcha-in.js"]}}</script>
      <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
        __DEFAULT_SCOPE__: {
          'webapp.video-detail': {
            itemInfo: {
              itemStruct: {
                imagePost: {
                  images: [
                    { imageURL: { urlList: ['https://p16-sign.tiktokcdn.com/real1.webp'] } },
                    { imageURL: { urlList: ['https://p16-sign.tiktokcdn.com/real2.webp'] } },
                  ],
                },
              },
            },
          },
        },
      })}</script>
    </body></html>`;
  const ttOk = parseTikTokPhotoHtml(ttWithChunkAndSlides);
  assert.equal(ttOk.ok, true);
  assert.equal(ttOk.type, 'CAROUSEL');
  assert.equal(ttOk.items.length, 2);

  // 2. TikTok empty SPA shell with webpack "captcha-ie" & i18n "This account is private" -> UNAVAILABLE (not BOT_VERIFICATION or PRIVATE_VIDEO)
  const ttShell = `
    <html><head><title>TikTok - Make Your Day</title></head><body>
      <script>{"captcha-ie":["static/js/async/captcha-ie.dda808ed.js"],"This account is private":"This account is private"}</script>
      <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
        __DEFAULT_SCOPE__: { 'webapp.app-context': { botType: 'others' } },
      })}</script>
    </body></html>`;
  const ttShellRes = parseTikTokPhotoHtml(ttShell);
  assert.equal(ttShellRes.ok, false);
  assert.equal(ttShellRes.errorCode, 'UNAVAILABLE');

  // 3. Real TikTok CAPTCHA DOM container -> BOT_VERIFICATION
  const ttRealCaptcha = '<html><head><title>Security Check</title></head><body><div id="captcha-verify-image"></div></body></html>';
  assert.equal(parseTikTokPhotoHtml(ttRealCaptcha).errorCode, 'BOT_VERIFICATION');

  // 4. TikTok structured statusCode 10204 -> PRIVATE_VIDEO; 10202 -> UNAVAILABLE
  const ttPriv = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify({
    __DEFAULT_SCOPE__: { 'webapp.video-detail': { statusCode: 10204 } },
  })}</script>`;
  assert.equal(parseTikTokPhotoHtml(ttPriv).errorCode, 'PRIVATE_VIDEO');
  const ttGone = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify({
    __DEFAULT_SCOPE__: { 'webapp.video-detail': { statusCode: 10202 } },
  })}</script>`;
  assert.equal(parseTikTokPhotoHtml(ttGone).errorCode, 'UNAVAILABLE');

  // 5. Instagram SPA shell containing "arkose_captcha" / "google_recaptcha" SDK names -> UNAVAILABLE (not BOT_VERIFICATION)
  const igShell = `
    <html><head><title>Instagram</title></head><body>
      <script>["amazon_media","arkose_captcha","google_recaptcha","whatsapp_arkose_captcha"]</script>
    </body></html>`;
  const igShellRes = parseInstagramMediaHtml(igShell, 3);
  assert.equal(igShellRes.ok, false);
  assert.equal(igShellRes.errorCode, 'UNAVAILABLE');

  // 6. Instagram JSON login_required -> LOGIN_REQUIRED
  assert.equal(parseInstagramMediaHtml('{"message":"login_required","status":"fail"}', 3).errorCode, 'LOGIN_REQUIRED');
});

test('parseYtDlpInstagramJson & pickBestInstagramThumbnailUrl: prefers full-res uncropped URL, preserves order, handles mixed media and img_index', () => {
  const best = pickBestInstagramThumbnailUrl([
    { url: 'https://scontent.cdninstagram.com/v/t51/img.webp?stp=dst-webp_s320x320' },
    { url: 'https://scontent.cdninstagram.com/v/t51/img.webp?stp=c0.236.1440.1440a_dst-webp_s1080x1080' },
    { url: 'https://scontent.cdninstagram.com/v/t51/img_orig.webp' },
    { url: 'https://scontent.cdninstagram.com/v/t51/img.webp?stp=dst-webp_p1080x1080' },
  ]);
  assert.equal(best, 'https://scontent.cdninstagram.com/v/t51/img_orig.webp');

  const mixedPayload = JSON.stringify({
    _type: 'playlist',
    id: 'DZwjB-jEw0B',
    entries: [
      {
        id: 's1',
        formats: [],
        thumbnails: [
          { url: 'https://scontent.cdninstagram.com/s1_orig.webp' },
          { url: 'https://scontent.cdninstagram.com/s1_small.webp?stp=dst-webp_s320x320' },
        ],
      },
      {
        id: 's2',
        formats: [
          { ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', height: 1080, url: 'https://scontent.cdninstagram.com/s2.mp4' },
        ],
      },
      {
        id: 's3',
        formats: [],
        thumbnails: [
          { url: 'https://scontent.cdninstagram.com/s3_orig.webp' },
          { url: 'https://scontent.cdninstagram.com/s3_crop.webp?stp=c0.236.1440.1440a_dst-webp_s1080x1080' },
        ],
      },
    ],
  });

  const all = parseYtDlpInstagramJson(mixedPayload, null);
  assert.equal(all.ok, true);
  assert.equal(all.type, 'CAROUSEL');
  assert.deepEqual(
    all.items.map((i) => ({ index: i.index, kind: i.kind, url: i.url })),
    [
      { index: 1, kind: 'IMAGE', url: 'https://scontent.cdninstagram.com/s1_orig.webp' },
      { index: 2, kind: 'VIDEO', url: 'https://scontent.cdninstagram.com/s2.mp4' },
      { index: 3, kind: 'IMAGE', url: 'https://scontent.cdninstagram.com/s3_orig.webp' },
    ]
  );

  const slide3 = parseYtDlpInstagramJson(mixedPayload, 3);
  assert.equal(slide3.ok, true);
  assert.equal(slide3.items.length, 1);
  assert.equal(slide3.items[0].index, 3);
  assert.equal(slide3.items[0].url, 'https://scontent.cdninstagram.com/s3_orig.webp');

  const oor = parseYtDlpInstagramJson(mixedPayload, 9);
  assert.equal(oor.ok, false);
  assert.equal(oor.errorCode, 'INDEX_OUT_OF_RANGE');

  const invalidJson = parseYtDlpInstagramJson('not-json', null);
  assert.equal(invalidJson.ok, false);
  assert.equal(invalidJson.errorCode, 'UNAVAILABLE');
});

test('HTTP status classification, RATE_LIMITED non-retry policy, bounded 5xx retry, and unconfirmed send failure', async () => {
  // 1. RATE_LIMITED (429) -> zero retry
  let calls429 = 0;
  const res429 = await resolveTikTokPhotoCarousel('https://www.tiktok.com/@u/photo/123', async () => {
    calls429 += 1;
    return new Response('Too many requests', { status: 429 });
  });
  assert.equal(res429.ok, false);
  assert.equal(res429.errorCode, 'RATE_LIMITED');
  assert.equal(calls429, 1);

  // 2. LOGIN_REQUIRED (401) -> zero retry
  let calls401 = 0;
  const res401 = await resolveInstagramMediaItems('https://www.instagram.com/p/abc/', null, async () => {
    calls401 += 1;
    return new Response('Unauthorized', { status: 401 });
  });
  assert.equal(res401.ok, false);
  assert.equal(res401.errorCode, 'LOGIN_REQUIRED');
  assert.equal(calls401, 1);

  // 3. UNAVAILABLE (404) -> zero retry
  let calls404 = 0;
  const res404 = await resolveInstagramMediaItems('https://www.instagram.com/p/missing/', null, async () => {
    calls404 += 1;
    return new Response('Not Found', { status: 404 });
  });
  assert.equal(res404.ok, false);
  assert.equal(res404.errorCode, 'UNAVAILABLE');
  assert.equal(calls404, 1);

  // 4. Transient 503 -> bounded single retry succeeds
  let calls503 = 0;
  const resRetry = await resolveTikTokPhotoCarousel('https://www.tiktok.com/@u/photo/456', async () => {
    calls503 += 1;
    if (calls503 === 1) return new Response('Service Unavailable', { status: 503 });
    return new Response(
      `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify({
        __DEFAULT_SCOPE__: {
          'webapp.video-detail': {
            itemInfo: { itemStruct: { imagePost: { images: [{ imageURL: { urlList: ['https://p16.tiktokcdn.com/a.jpg'] } }] } } },
          },
        },
      })}</script>`,
      { status: 200 }
    );
  });
  assert.equal(calls503, 2);
  assert.equal(resRetry.ok, true);
  assert.equal(resRetry.items.length, 1);

  // 5. Timeout classification
  const timeoutCls = classifyPublicFetchError(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
  assert.equal(timeoutCls.errorCode, 'NETWORK_ERROR');

  // 6. yt-dlp RATE_LIMITED classification & never retryable
  const ytRate = classifyYtDlpError({ stderr: 'ERROR: HTTP Error 429: Too Many Requests' });
  assert.equal(ytRate.category, 'RATE_LIMITED');
  assert.equal(isRetryableYtDlpError({ stderr: 'ERROR: HTTP Error 429: Too Many Requests' }), false);

  // 7. sendCarouselGradually never fakes success when WhatsApp send fails / is unconfirmed
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const failSendSummary = await sendCarouselGradually(
    [{ index: 1, url: 'https://example.com/ok.png', kind: 'IMAGE' }],
    async () => {
      throw new Error('WhatsApp did not acknowledge image delivery.');
    },
    { fetchImpl: async () => new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } }) }
  );
  assert.equal(failSendSummary.sent, 0);
  assert.equal(failSendSummary.failed, 1);
});

test('Instagram carousel .dl regression: ?img_index=3&avpt=... sends ALL 7 slides sequentially with ack verification', async () => {
  const media = new MediaEngine();
  const caps = media.getCapabilities();
  assert.ok(caps.ffmpeg && caps.ffprobe, 'FFmpeg/FFprobe required for mixed video slide verification');
  const plugins = createMediaPlugins(media);
  const dlPlugin = plugins.find((p) => p.id === 'download')!;
  const dlCmd = dlPlugin.commands.find((c) => c.name === 'dl')!;

  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const sevenUrls = Array.from({ length: 7 }, (_, i) => `https://scontent.cdninstagram.com/v/t51/dzwj-slide-${i + 1}.png`);
  const sevenHtml = `<script>${JSON.stringify({
    edge_sidecar_to_children: {
      edges: sevenUrls.map((url) => ({ node: { is_video: false, display_url: url } })),
    },
  })}</script>`;

  // 1. parseDlCommandInput ignores URL query ?img_index=3 and only activates explicit selectors
  const defaultInput = parseDlCommandInput(
    'https://www.instagram.com/p/DZwjB-jEw0B/?img_index=3&avpt=MWptZnoweTltNnhscw=='
  );
  assert.equal(defaultInput.explicitSlideIndex, null);
  assert.equal(defaultInput.invalidSlideIndex, false);
  assert.equal(parseDlCommandInput('https://www.instagram.com/p/DZwjB-jEw0B/ --slide=3').explicitSlideIndex, 3);
  assert.equal(parseDlCommandInput('https://www.instagram.com/p/DZwjB-jEw0B/ --index 5').explicitSlideIndex, 5);
  assert.equal(parseDlCommandInput('https://www.instagram.com/p/DZwjB-jEw0B/ 2').explicitSlideIndex, 2);
  assert.equal(parseDlCommandInput('https://www.instagram.com/p/DZwjB-jEw0B/ 0').invalidSlideIndex, true);

  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (u.includes('instagram.com/p/DZwjB-jEw0B')) {
        return new Response(sevenHtml, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      if (u.includes('scontent.cdninstagram.com/v/t51/dzwj-slide-')) {
        return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      throw new Error(`Unexpected fetch URL in unit test: ${u}`);
    }) as typeof fetch;

    // 2. End-to-end .dl with ?img_index=3&avpt=... -> ALL 7 slides sent & acknowledged in order
    const callOrder: string[] = [];
    const ackIds: string[] = [];
    const withImgIdx = makeMinimalCtx(
      {
        command: 'dl',
        rawArgs: 'https://www.instagram.com/p/DZwjB-jEw0B/?img_index=3&avpt=MWptZnoweTltNnhscw==',
        sendMedia: async (payload) => {
          const name = payload.fileName ?? '';
          callOrder.push(name);
          const id = `ack-${callOrder.length}`;
          ackIds.push(id);
          return { messageId: id, confirmed: true, targetJid: '628111222333@s.whatsapp.net' };
        },
      },
      media
    );
    await dlCmd.handler(withImgIdx.ctx);
    assert.equal(callOrder.length, 7, 'All 7 carousel slides must invoke sendMedia even with ?img_index=3 in URL');
    assert.equal(ackIds.length, 7, 'All 7 carousel deliveries must be acknowledged');
    assert.deepEqual(
      callOrder,
      ['slide-1.png', 'slide-2.png', 'slide-3.png', 'slide-4.png', 'slide-5.png', 'slide-6.png', 'slide-7.png']
    );
    assert.ok(withImgIdx.replies.some((r) => /Sent 7\/7 Instagram item\(s\) \(7 acknowledged, 0 failed\)/i.test(r)));

    // 3. End-to-end .dl WITHOUT img_index -> ALSO sends all 7 slides
    const noIdxOrder: string[] = [];
    const withoutImgIdx = makeMinimalCtx(
      {
        command: 'dl',
        rawArgs: 'https://www.instagram.com/p/DZwjB-jEw0B/',
        sendMedia: async (payload) => {
          noIdxOrder.push(payload.fileName ?? '');
          return { messageId: `ack-n-${noIdxOrder.length}`, confirmed: true, targetJid: '628111222333@s.whatsapp.net' };
        },
      },
      media
    );
    await dlCmd.handler(withoutImgIdx.ctx);
    assert.equal(noIdxOrder.length, 7);
    assert.deepEqual(
      noIdxOrder,
      ['slide-1.png', 'slide-2.png', 'slide-3.png', 'slide-4.png', 'slide-5.png', 'slide-6.png', 'slide-7.png']
    );

    // 4. Explicit single-slide selection (--slide=3) -> ONLY slide 3 sent (1/1)
    const explicitOrder: string[] = [];
    const explicitSlide3 = makeMinimalCtx(
      {
        command: 'dl',
        rawArgs: 'https://www.instagram.com/p/DZwjB-jEw0B/ --slide=3',
        sendMedia: async (payload) => {
          explicitOrder.push(payload.fileName ?? '');
          return { messageId: 'ack-single-3', confirmed: true, targetJid: '628111222333@s.whatsapp.net' };
        },
      },
      media
    );
    await dlCmd.handler(explicitSlide3.ctx);
    assert.deepEqual(explicitOrder, ['slide-3.png']);
  } finally {
    globalThis.fetch = origFetch;
  }

  // 5. Partial failure isolation (slide 2 fails fetch, slide 5 unconfirmed ack) -> remaining 5 STILL sent
  const partialSendNames: string[] = [];
  const partialSummary = await deliverInstagramCarouselItems(
    sevenUrls.map((url, idx) => ({ index: idx + 1, url, kind: 'IMAGE' as const })),
    {
      accountId: 'test-ig-partial',
      capabilities: caps,
      maxVideoBytes: 20 * 1024 * 1024,
      delayMs: 0,
      fetchImpl: async (url) => {
        if (url.includes('dzwj-slide-2')) return new Response('Not Found', { status: 404 });
        return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
      },
      sendMedia: async (payload) => {
        partialSendNames.push(payload.fileName);
        if (payload.fileName === 'slide-5.png') {
          return { messageId: null, confirmed: false, error: 'Missing WhatsApp ack' };
        }
        return { messageId: `ok-${payload.fileName}`, confirmed: true };
      },
    }
  );
  assert.equal(partialSummary.total, 7);
  assert.equal(partialSendNames.length, 6, 'Slide 2 failed download; remaining 6 must still attempt send');
  assert.equal(partialSummary.sent, 5);
  assert.equal(partialSummary.acknowledged, 5);
  assert.equal(partialSummary.failed, 2);
  assert.deepEqual(
    partialSummary.itemResults.filter((r) => r.ok).map((r) => r.index),
    [1, 3, 4, 6, 7]
  );

  // 6. All deliveries fail / unconfirmed -> reported as failed, zero fake success
  const allFailSummary = await deliverInstagramCarouselItems(
    sevenUrls.map((url, idx) => ({ index: idx + 1, url, kind: 'IMAGE' as const })),
    {
      accountId: 'test-ig-allfail',
      capabilities: caps,
      maxVideoBytes: 20 * 1024 * 1024,
      delayMs: 0,
      fetchImpl: async () => new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } }),
      sendMedia: async () => ({ messageId: null, confirmed: false, error: 'Socket rejected send' }),
    }
  );
  assert.equal(allFailSummary.total, 7);
  assert.equal(allFailSummary.sent, 0);
  assert.equal(allFailSummary.acknowledged, 0);
  assert.equal(allFailSummary.failed, 7);

  // 7. Mixed carousel (IMAGE + VIDEO + IMAGE) preserves exact count, order, and media kinds
  const tmpDir = createAccountMediaTempDir('test-ig-mixed-fixture', 'unit');
  try {
    const mp4Path = path.join(tmpDir, 'clip.mp4');
    await runMediaCommand(
      caps.ffmpeg!,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=purple:s=160x160:d=1',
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
        '-movflags',
        '+faststart',
        mp4Path,
      ],
      { timeoutMs: 20_000 }
    );
    const mp4Bytes = fs.readFileSync(mp4Path);
    const mixedSent: Array<{ fileName: string; kind: string; mimeType: string }> = [];
    const mixedSummary = await deliverInstagramCarouselItems(
      [
        { index: 1, url: 'https://scontent.cdninstagram.com/mix-1.png', kind: 'IMAGE' },
        { index: 2, url: 'https://scontent.cdninstagram.com/mix-2.mp4', kind: 'VIDEO' },
        { index: 3, url: 'https://scontent.cdninstagram.com/mix-3.png', kind: 'IMAGE' },
      ],
      {
        accountId: 'test-ig-mixed',
        capabilities: caps,
        maxVideoBytes: 20 * 1024 * 1024,
        delayMs: 0,
        fetchImpl: async (url) =>
          url.endsWith('.mp4')
            ? new Response(mp4Bytes, { status: 200, headers: { 'content-type': 'video/mp4' } })
            : new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } }),
        sendMedia: async (payload) => {
          mixedSent.push({ fileName: payload.fileName, kind: payload.kind, mimeType: payload.mimeType });
          return { messageId: `mix-${mixedSent.length}`, confirmed: true };
        },
      }
    );
    assert.equal(mixedSummary.total, 3);
    assert.equal(mixedSummary.sent, 3);
    assert.equal(mixedSummary.acknowledged, 3);
    assert.equal(mixedSummary.failed, 0);
    assert.deepEqual(mixedSent, [
      { fileName: 'slide-1.png', kind: 'image', mimeType: 'image/png' },
      { fileName: 'slide-2.mp4', kind: 'video', mimeType: 'video/mp4' },
      { fileName: 'slide-3.png', kind: 'image', mimeType: 'image/png' },
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TikTok photo/slideshow repair: passive /video/ imagePost fallback, SlardarWAF shell, optional gallery-dl adapter, corrupt file rejection, and ack-verified delivery', async () => {
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
  const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01]);

  // 1. SlardarWAF shell on TikTok is UNAVAILABLE (not false BOT_VERIFICATION)
  const wafRes = parseTikTokPhotoHtml('<html><script>{"slardarClient":"SlardarWAF"}</script></html>');
  assert.equal(wafRes.ok, false);
  assert.equal(wafRes.errorCode, 'UNAVAILABLE');
  assert.match(wafRes.errorMessage ?? '', /SlardarWAF/i);

  // 2. Passive /video/<id> fallback succeeds ONLY when equivalent /video/ exposes genuine imagePost
  const fetchedUrls: string[] = [];
  const equivOk = await resolveTikTokPhotoCarousel(
    'https://www.tiktok.com/@giiftcs/photo/7686384270721502484',
    async (url) => {
      fetchedUrls.push(url);
      if (url.includes('/photo/')) {
        return new Response('<html><title>TikTok - Make Your Day</title></html>', { status: 200 });
      }
      return new Response(
        `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify({
          __DEFAULT_SCOPE__: {
            'webapp.video-detail': {
              itemInfo: {
                itemStruct: {
                  imagePost: {
                    images: [
                      { imageURL: { urlList: ['https://p16-sign.tiktokcdn.com/s1.jpg'] } },
                      { imageURL: { urlList: ['https://p16-sign.tiktokcdn.com/s2.jpg'] } },
                      { imageURL: { urlList: ['https://p16-sign.tiktokcdn.com/s3.jpg'] } },
                    ],
                  },
                },
              },
            },
          },
        })}</script>`,
        { status: 200 }
      );
    }
  );
  assert.equal(fetchedUrls.length, 2);
  assert.ok(fetchedUrls[1].includes('/video/7686384270721502484'));
  assert.equal(equivOk.ok, true);
  assert.equal(equivOk.type, 'CAROUSEL');
  assert.equal(equivOk.items.length, 3);

  // 3. Equivalent /video/ without imagePost (SlardarWAF) stays UNAVAILABLE honestly
  const equivFail = await resolveTikTokPhotoCarousel(
    'https://www.tiktok.com/@giiftcs/photo/7686384270721502484',
    async (url) =>
      new Response(
        url.includes('/photo/')
          ? '<html><title>TikTok - Make Your Day</title></html>'
          : '<html><script>{"slardarClient":"SlardarWAF"}</script></html>',
        { status: 200 }
      )
  );
  assert.equal(equivFail.ok, false);
  assert.equal(equivFail.errorCode, 'UNAVAILABLE');
  assert.match(equivFail.errorMessage ?? '', /\/video\//i);

  // 4. gallery-dl unavailable -> honest UNAVAILABLE, available=false (no crash, no hard dependency)
  const missingGdl = resolveGalleryDlInvocation({ overridePath: '/nonexistent/path/gallery-dl', binDir: '/nonexistent/bin' });
  const unavailRes = await resolveTikTokPhotosViaGalleryDl(
    'https://www.tiktok.com/@giiftcs/photo/7686384270721502484',
    '/tmp/never-used',
    { invocation: missingGdl }
  );
  assert.equal(unavailRes.ok, false);
  assert.equal(unavailRes.available, false);
  assert.equal(unavailRes.errorCode, 'UNAVAILABLE');

  // 5. gallery-dl available & succeeds: verifies audio=false, slide ordering, skips .mp3/.json, rejects corrupt HTML-as-.jpg
  const tmpDir = createAccountMediaTempDir('test-tt-gdl', 'unit');
  try {
    let capturedArgs: string[] = [];
    const okRes = await resolveTikTokPhotosViaGalleryDl(
      'https://www.tiktok.com/@giiftcs/photo/7686384270721502484',
      tmpDir,
      {
        invocation: { ok: true, command: '/mock/gallery-dl', prefixArgs: [] },
        runCommand: async (_cmd, args) => {
          capturedArgs = args;
          fs.writeFileSync(path.join(tmpDir, '0003_7686384270721502484.png'), pngBytes);
          fs.writeFileSync(path.join(tmpDir, '0001_7686384270721502484.jpg'), jpgBytes);
          fs.writeFileSync(path.join(tmpDir, '0002_7686384270721502484.jpg'), Buffer.from('<html>corrupt</html>'));
          fs.writeFileSync(path.join(tmpDir, '0004_7686384270721502484.mp3'), Buffer.from('ID3fakeaudio'));
          fs.writeFileSync(path.join(tmpDir, '0005_meta.json'), Buffer.from('{}'));
          return { stdout: '', stderr: '' };
        },
      }
    );
    assert.ok(capturedArgs.includes('extractor.tiktok.audio=false'), 'Companion audio must be disabled for photo mode');
    assert.ok(!capturedArgs.some((a) => /cookie|proxy/i.test(a)), 'Must never pass cookie or proxy flags');
    assert.equal(okRes.ok, true);
    assert.equal(okRes.items.length, 2, 'Only the 2 valid image files should pass magic-byte validation');
    assert.deepEqual(okRes.rejectedFiles, ['0002_7686384270721502484.jpg']);
    assert.deepEqual(
      okRes.items.map((i) => ({ index: i.index, ext: i.ext, mimeType: i.mimeType })),
      [
        { index: 1, ext: 'jpg', mimeType: 'image/jpeg' },
        { index: 2, ext: 'png', mimeType: 'image/png' },
      ]
    );

    // 6. Local photo delivery: partial failure (slide 1 unconfirmed ack) still delivers slide 2
    const partial = await deliverLocalPhotoItems(okRes.items, {
      delayMs: 0,
      sendMedia: async (payload) =>
        payload.fileName === 'slide-1.jpg'
          ? { messageId: null, confirmed: false, error: 'Missing ack' }
          : { messageId: 'ack-tt-2', confirmed: true },
    });
    assert.equal(partial.total, 2);
    assert.equal(partial.sent, 1);
    assert.equal(partial.acknowledged, 1);
    assert.equal(partial.failed, 1);

    // 7. All failed -> zero fake success
    const allFail = await deliverLocalPhotoItems(okRes.items, {
      delayMs: 0,
      sendMedia: async () => ({ messageId: null, confirmed: false, error: 'Socket closed' }),
    });
    assert.equal(allFail.sent, 0);
    assert.equal(allFail.acknowledged, 0);
    assert.equal(allFail.failed, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    assert.equal(fs.existsSync(tmpDir), false);
  }

  // 8. gallery-dl exit 0 with ZERO valid files -> UNAVAILABLE (never fake success!)
  const emptyDir = createAccountMediaTempDir('test-tt-gdl-empty', 'unit');
  try {
    const emptyRes = await resolveTikTokPhotosViaGalleryDl(
      'https://www.tiktok.com/@giiftcs/photo/7686384270721502484',
      emptyDir,
      {
        invocation: { ok: true, command: '/mock/gallery-dl', prefixArgs: [] },
        runCommand: async () => ({ stdout: '', stderr: '' }),
      }
    );
    assert.equal(emptyRes.ok, false);
    assert.equal(emptyRes.available, true);
    assert.equal(emptyRes.errorCode, 'UNAVAILABLE');
  } finally {
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }

  // 9. gallery-dl error classification (login / 429 / CAPTCHA / private / timeout)
  const cases: Array<[string, string]> = [
    ['AuthorizationError: HTTP redirect to login page', 'LOGIN_REQUIRED'],
    ['HTTP Error 429: Too Many Requests', 'RATE_LIMITED'],
    ['TikTok captcha challenge detected', 'BOT_VERIFICATION'],
    ['Post is private (statusCode=10204)', 'PRIVATE_VIDEO'],
    ['Read timed out after 15s', 'NETWORK_ERROR'],
  ];
  for (const [stderr, expected] of cases) {
    const r = await resolveTikTokPhotosViaGalleryDl(
      'https://www.tiktok.com/@giiftcs/photo/7686384270721502484',
      '/tmp/unused',
      {
        invocation: { ok: true, command: '/mock/gallery-dl', prefixArgs: [] },
        runCommand: async () => {
          throw Object.assign(new Error(stderr), { stderr });
        },
      }
    );
    assert.equal(r.ok, false);
    assert.equal(r.errorCode, expected, `Expected ${expected} for "${stderr}", got ${r.errorCode}`);
  }
});





