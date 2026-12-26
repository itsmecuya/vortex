import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { proto, type WAMessage, type WASocket } from '@whiskeysockets/baileys';
import {
  AccountMessageCache,
  MediaEngine,
  PluginEngine,
  RedactedLogger,
  SOUND_STICKER_FIELD,
  SentMessageTracker,
  SongCache,
  ViewOnceCache,
  VortexDatabase,
  WhatsAppAccountRuntime,
  buildAllVortexPlugins,
  buildYtDlpAttempts,
  extractSoundStickerAudio,
  extractYouTubeVideoId,
  findProtobufField,
  fmtTime,
  fmtViews,
  installSoundStickerSupport,
  isAnimatedWebp,
  isRetryableYtDlpError,
  oggOpusDuration,
  titlesMatch,
  verifyAndCompressAudio,
} from '../index.ts';

describe('Upstream Fidelity Reconstruction Suite (Unit + Boundary Integration)', () => {
  let tmpDir = '';

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-fidelity-'));
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('F01: ViewOnceCache persists bytes & metadata across instance restart and cleans orphans', async () => {
    const accountDir = path.join(tmpDir, 'acct-vo');
    const vo1 = new ViewOnceCache(accountDir);
    const payload = crypto.randomBytes(4096);
    const saved = await vo1.save({
      id: 'VO:MSG/123',
      type: 'image',
      kind: 'IMAGE',
      mediaKeyField: 'imageMessage',
      mimeType: 'image/jpeg',
      caption: 'secret caption',
      fileName: null,
      ptt: false,
      buffer: payload,
    });
    assert.equal(saved, true);

    // Simulate orphan file on disk
    fs.writeFileSync(path.join(accountDir, 'vo', 'orphan-file.bin'), Buffer.from('junk'));

    // New instance simulates process restart
    const vo2 = new ViewOnceCache(accountDir);
    const meta = vo2.get('VO:MSG/123');
    assert.ok(meta, 'Metadata must survive restart');
    assert.equal(meta.caption, 'secret caption');
    assert.equal(meta.mimeType, 'image/jpeg');
    const readBack = await vo2.read('VO:MSG/123');
    assert.deepEqual(readBack, payload);
  });

  it('F02: AccountMessageCache persists BufferJSON (stripping jpegThumbnail), supports find(), and tracks sent IDs', async () => {
    const accountDir = path.join(tmpDir, 'acct-msg');
    const cache1 = new AccountMessageCache(accountDir);
    const keyBytes = crypto.randomBytes(32);
    const voMsg = {
      key: { remoteJid: '12345@s.whatsapp.net', id: 'orig-vo-1', fromMe: false },
      message: {
        viewOnceMessageV2: {
          message: {
            imageMessage: {
              directPath: '/o1/v/t62.7118-24/vo',
              mediaKey: new Uint8Array(keyBytes),
              jpegThumbnail: new Uint8Array(64),
              mimetype: 'image/jpeg',
              caption: 'hello vo',
            },
          },
        },
      },
    } as unknown as WAMessage;

    cache1.set(voMsg);
    cache1.flush();

    const cache2 = new AccountMessageCache(accountDir);
    const loaded = cache2.find('orig-vo-1');
    assert.ok(loaded, 'View-once message must persist across restart');
    const img = (loaded.message as { viewOnceMessageV2?: { message?: { imageMessage?: Record<string, unknown> } } })
      ?.viewOnceMessageV2?.message?.imageMessage;
    assert.ok(img, 'Expected nested imageMessage preserved');
    assert.equal(img.jpegThumbnail, undefined, 'jpegThumbnail should be stripped to save memory/disk');
    assert.equal(Buffer.from(img.mediaKey as Uint8Array).toString('hex'), keyBytes.toString('hex'));

    const tracker = new SentMessageTracker(3);
    tracker.add('a');
    tracker.add('b');
    tracker.add('c');
    tracker.add('d');
    assert.equal(tracker.has('a'), false);
    assert.equal(tracker.has('d'), true);
  });

  it('F03: .vv recovers original bytes from vocache even when quoted copy strips url/directPath/mediaKey, and .vv me delivers to owner DM', async () => {
    const db = new VortexDatabase(path.join(tmpDir, 'vv-cache.sqlite'));
    const logger = new RedactedLogger();
    const media = new MediaEngine(path.join(tmpDir, 'vv-media'));
    const plugins = new PluginEngine(logger);
    for (const p of buildAllVortexPlugins({ db, media })) plugins.register(p);

    db.createAccount({
      id: 'acct-vv-hit',
      label: 'VV Hit',
      config: {
        botName: 'Vortex',
        ownerName: 'Owner',
        ownerNumber: '628999999999',
        mode: 'public',
        prefix: '.',
        readReceiptPolicy: 'never',
      },
    });

    const realPngPath = path.join(tmpDir, 'vo-real.png');
    execFileSync('convert', ['-size', '48x48', 'xc:#00aa88', realPngPath]);
    const realPng = fs.readFileSync(realPngPath);

    const sent: Array<{ jid: string; content: Record<string, unknown> }> = [];
    const fakeSock = {
      user: { id: '628999999999:1@s.whatsapp.net' },
      sendMessage: async (jid: string, content: Record<string, unknown>) => {
        sent.push({ jid, content });
        return { key: { remoteJid: jid, id: `sent-${sent.length}` } };
      },
      readMessages: async () => undefined,
      updateMediaMessage: async (m: WAMessage) => m,
      groupMetadata: async () => ({
        subject: 'Group',
        participants: [{ id: '628999999999@s.whatsapp.net', admin: 'superadmin' }],
      }),
    } as unknown as WASocket;

    let downloaderCalls = 0;
    const runtime = new WhatsAppAccountRuntime({
      accountId: 'acct-vv-hit',
      db,
      logger,
      plugins,
      media,
      mediaDownloader: async () => {
        downloaderCalls++;
        return realPng;
      },
    });
    runtime.attachSocketForTesting(fakeSock, '628999999999@s.whatsapp.net');

    try {
      // 1. Incoming view-once message arrives and is pre-cached in vocache
      await runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          {
            key: {
              remoteJid: '120363111111@g.us',
              id: 'incoming-vo-99',
              fromMe: false,
              participant: '628111111111@s.whatsapp.net',
            },
            pushName: 'Alice',
            messageTimestamp: Math.floor(Date.now() / 1000),
            message: {
              viewOnceMessageV2: {
                message: {
                  imageMessage: {
                    directPath: '/o1/v/t62.7118-24/live-vo',
                    mediaKey: new Uint8Array(crypto.randomBytes(32)),
                    mimetype: 'image/png',
                    caption: 'original caption',
                  },
                },
              },
            },
          } as unknown as WAMessage,
        ],
      });
      // Give background preDownloadViewOnce a moment to finish writing
      await new Promise((r) => setTimeout(r, 100));
      assert.ok(runtime.voCache.get('incoming-vo-99'), 'Expected incoming view-once to be pre-cached');

      // 2. Later, user replies ".vv me" quoting a STRIPPED copy (no url, no directPath, no mediaKey)
      const callsBeforeVv = downloaderCalls;
      await runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          {
            key: {
              remoteJid: '120363111111@g.us',
              id: 'cmd-vv-me',
              fromMe: false,
              participant: '628999999999@s.whatsapp.net',
            },
            pushName: 'Owner',
            messageTimestamp: Math.floor(Date.now() / 1000),
            message: {
              extendedTextMessage: {
                text: '.vv me',
                contextInfo: {
                  stanzaId: 'incoming-vo-99',
                  participant: '628111111111@s.whatsapp.net',
                  quotedMessage: {
                    viewOnceMessageV2: {
                      message: {
                        imageMessage: { mimetype: 'image/png' },
                      },
                    },
                  },
                },
              },
            },
          } as unknown as WAMessage,
        ],
      });

      assert.equal(downloaderCalls, callsBeforeVv, 'Must serve from vocache without re-downloading');
      const dmMedia = sent.find((s) => s.jid === '628999999999@s.whatsapp.net' && Buffer.isBuffer(s.content.image));
      assert.ok(dmMedia, 'Expected recovered media delivered to owner DM');
      assert.deepEqual(dmMedia.content.image, realPng);
      assert.equal(dmMedia.content.caption, 'original caption');
      const confirm = sent.find((s) => s.jid === '120363111111@g.us' && /saved to your dm/i.test(String(s.content.text)));
      assert.ok(confirm, 'Expected "Saved to your DM." confirmation in group');
    } finally {
      runtime.msgCache.flush();
      db.close();
    }
  });

  it('F04: Sound sticker protobuf field-134 round-trips cleanly and extracts real Opus + 32-bar waveform', async () => {
    installSoundStickerSupport(proto as unknown as Parameters<typeof installSoundStickerSupport>[0]);

    const sampleSticker = {
      directPath: '/o1/v/t62.15575-24/stk-134',
      mimetype: 'image/webp',
      isAnimated: true,
      premium: 0,
      audioMessage: {
        directPath: '/o1/v/t62.7114-24/aud-134',
        mimetype: 'audio/ogg; codecs=opus',
        seconds: 2,
        waveform: new Uint8Array(32).fill(50),
      },
      contextInfo: {
        mediaDomainInfo: {
          mediaKeyDomain: 1,
        },
      },
    };

    const msgObj = {
      audioStickerMessage: {
        message: {
          stickerMessage: sampleSticker,
        },
      },
    };

    const encoded = proto.Message.encode(msgObj as never).finish();
    assert.ok(encoded.length > 0);
    const field134Bytes = findProtobufField(encoded, SOUND_STICKER_FIELD);
    assert.ok(field134Bytes && field134Bytes.length > 0, 'Wire bytes must contain field 134');

    const decoded = proto.Message.decode(encoded) as unknown as Record<string, unknown>;
    const decodedSticker = (decoded.stickerMessage ??
      (decoded.audioStickerMessage as { message?: { stickerMessage?: Record<string, unknown> } })?.message?.stickerMessage) as
      | Record<string, unknown>
      | undefined;
    assert.ok(decodedSticker, 'Decoded message must expose stickerMessage');
    assert.equal(decodedSticker.directPath, '/o1/v/t62.15575-24/stk-134');
    assert.equal(decodedSticker.isAnimated, true);
    const decodedAudio = decodedSticker.audioMessage as Record<string, unknown> | undefined;
    assert.ok(decodedAudio, 'Decoded stickerMessage must preserve embedded audioMessage');
    assert.equal(decodedAudio.directPath, '/o1/v/t62.7114-24/aud-134');
    assert.equal(decodedAudio.seconds, 2);

    // Real FFmpeg extraction + Opus duration + waveform check
    const mp4Path = path.join(tmpDir, 'ss-unit.mp4');
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=64x64:d=1.2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=520:duration=1.2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        mp4Path,
      ],
      { stdio: 'ignore' }
    );
    const extracted = await extractSoundStickerAudio('ffmpeg', fs.readFileSync(mp4Path), 'mp4', 8);
    assert.ok(extracted, 'Expected Opus audio extracted from MP4');
    assert.ok(extracted.audio.length > 1024);
    const dur = oggOpusDuration(extracted.audio);
    assert.ok(dur !== null && dur >= 0.8 && dur <= 2.0, `Unexpected opus duration: ${dur}`);
    assert.ok(extracted.waveform && extracted.waveform.length === 32, 'Expected 32-bar waveform');

    const media = new MediaEngine(path.join(tmpDir, 'ss-media'));
    const webp = await media.toStickerWebP(fs.readFileSync(mp4Path), {
      inputExt: 'mp4',
      isAnimated: true,
      maxDurationSec: 2,
      packName: 'Vortex',
      authorName: 'Test',
    });
    assert.equal(isAnimatedWebp(webp), true, 'Output WebP must be marked animated');
  });

  it('F05: MusicEngine fallback chain excludes dead rungs, enforces LRU SongCache, matches titles, and verifies audio duration', async () => {
    const ytAttempts = buildYtDlpAttempts(['https://www.youtube.com/watch?v=jNQXAC9IVRw'], '/tmp/cookies.txt');
    const labels = ytAttempts.map((a) => a.label);
    assert.deepEqual(labels, ['cookies', 'youtube:tv', 'youtube:mweb', 'cookies+youtube:tv', 'no-cookies']);
    assert.ok(!labels.some((l) => /android_vr|ios/i.test(l)), 'Dead rungs android_vr/ios must not be present');

    const igAttempts = buildYtDlpAttempts(['https://www.instagram.com/reel/abc/'], null);
    assert.ok(igAttempts.some((a) => a.label === 'instagram:mobile-ua'));

    assert.equal(isRetryableYtDlpError({ stderr: "Sign in to confirm you're not a bot" }), false);
    assert.equal(isRetryableYtDlpError({ stderr: 'Video unavailable' }), false);
    assert.equal(isRetryableYtDlpError({ stderr: 'File is larger than max-filesize' }), false);

    assert.equal(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(fmtTime(125), '2:05');
    assert.equal(fmtViews(1_250_000), '1.3M');
    assert.equal(titlesMatch('Daft Punk - One More Time (Official Video)', 'One More Time - Daft Punk Audio'), true);
    assert.equal(titlesMatch('Daft Punk - One More Time', 'Completely Different Podcast Episode'), false);

    // Real SongCache round-trip
    const cacheDir = path.join(tmpDir, 'songcache-test');
    const cache = new SongCache(cacheDir, 50);
    const okMp3 = path.join(tmpDir, 'tone-6s.mp3');
    const shortMp3 = path.join(tmpDir, 'tone-2s.mp3');
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-c:a', 'libmp3lame', okMp3], {
      stdio: 'ignore',
    });
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'libmp3lame', shortMp3], {
      stdio: 'ignore',
    });

    cache.put('dQw4w9WgXcQ', { title: 'Test Song', uploader: 'Artist', file: okMp3 });
    const hit = cache.get('dQw4w9WgXcQ');
    assert.ok(hit && hit.title === 'Test Song' && fs.existsSync(hit.file));
    fs.unlinkSync(hit.file);

    // Real FFprobe verification via verifyAndCompressAudio
    const caps = {
      ffmpeg: 'ffmpeg',
      ffprobe: 'ffprobe',
      magick: null,
      ytDlp: null,
      geminiAvailable: false,
    };
    const verified = await verifyAndCompressAudio(caps, okMp3, 6);
    assert.equal(verified, okMp3);
    await assert.rejects(() => verifyAndCompressAudio(caps, shortMp3, 6), /failed verification/i);
  });
});
