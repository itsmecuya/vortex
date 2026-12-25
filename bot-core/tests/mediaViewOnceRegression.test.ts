import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import {
  MediaEngine,
  PluginEngine,
  RedactedLogger,
  VortexDatabase,
  buildAllVortexPlugins,
  detectJsRuntime,
} from '../index.ts';
import { buildYtDlpBaseArgs, classifyYtDlpError } from '../plugins/ytdlpHelper.ts';
import {
  MediaPayloadError,
  WhatsAppAccountRuntime,
  classifyMessage,
  extractContextInfo,
  formatMediaDiagnostics,
  inspectMessageMediaDiagnostics,
  unwrapMessageContent,
  validateMediaPayload,
} from '../whatsappRuntime.ts';

function validMediaKey(): Uint8Array {
  return new Uint8Array(crypto.randomBytes(32));
}

interface SentRecord {
  jid: string;
  content: Record<string, unknown>;
}

function createRuntimeHarness(
  tmpDir: string,
  accountId: string,
  mediaDownloader?: (msg: WAMessage) => Promise<Buffer>
) {
  const dbPath = path.join(tmpDir, `${accountId}.sqlite`);
  const db = new VortexDatabase(dbPath);
  const logger = new RedactedLogger();
  const media = new MediaEngine(path.join(tmpDir, `media-${accountId}`));
  const plugins = new PluginEngine(logger);
  for (const p of buildAllVortexPlugins({ db, media })) {
    plugins.register(p);
  }

  db.createAccount({
    id: accountId,
    label: `Regression ${accountId}`,
    config: {
      botName: 'Vortex',
      ownerName: 'Owner',
      ownerNumber: '628000000000',
      mode: 'public',
      prefix: '.',
      reactionCommands: false,
      autoSaveViewOnce: false,
      antiDeleteMode: 'off',
      antiEditEnabled: false,
      autoReadStatus: false,
      antiCallEnabled: false,
      readReceiptPolicy: 'never',
    },
  });

  const sent: SentRecord[] = [];
  const relayed: Array<{ jid: string; message: Record<string, unknown>; opts?: unknown }> = [];
  const fakeSock = {
    user: { id: '628000000000:1@s.whatsapp.net' },
    sendMessage: async (jid: string, content: Record<string, unknown>) => {
      sent.push({ jid, content });
      return { key: { remoteJid: jid, id: `out-${sent.length}` } };
    },
    waUploadToServer: async () => ({
      mediaUrl: 'https://mmg.whatsapp.net/o1/v/t62.15575-24/uploaded-test',
      directPath: '/o1/v/t62.15575-24/uploaded-test',
    }),
    relayMessage: async (jid: string, message: Record<string, unknown>, opts?: unknown) => {
      relayed.push({ jid, message, opts });
      return `relay-${relayed.length}`;
    },
    readMessages: async () => undefined,
    updateMediaMessage: async (m: WAMessage) => m,
    groupMetadata: async () => ({
      subject: 'Test Group',
      participants: [{ id: '628000000000@s.whatsapp.net', admin: 'superadmin' }],
    }),
  } as unknown as WASocket;

  const runtime = new WhatsAppAccountRuntime({
    accountId,
    db,
    logger,
    plugins,
    media,
    mediaDownloader,
  });
  runtime.attachSocketForTesting(fakeSock, '628000000000@s.whatsapp.net');

  return {
    db,
    logger,
    media,
    plugins,
    runtime,
    sent,
    relayed,
    close: () => {
      db.close();
    },
  };
}

function makeReplyMsg(id: string, text: string, quotedMessage: Record<string, unknown>): WAMessage {
  return {
    key: {
      remoteJid: '120363000000@g.us',
      id,
      fromMe: false,
      participant: '628000000000@s.whatsapp.net',
    },
    pushName: 'Owner',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: {
      extendedTextMessage: {
        text,
        contextInfo: {
          stanzaId: `quoted-${id}`,
          participant: '628111111111@s.whatsapp.net',
          quotedMessage,
        },
      },
    },
  } as unknown as WAMessage;
}

describe('View Once (.vv) & Sticker+Audio (.s+a) Regression Suite', () => {
  let tmpDir = '';
  let samplePng: Buffer;
  let sampleMp4: Buffer;
  let sampleWav: Buffer;
  let sampleWebp: Buffer;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-reg-'));
    const pngPath = path.join(tmpDir, 'sample.png');
    const mp4Path = path.join(tmpDir, 'sample.mp4');
    const wavPath = path.join(tmpDir, 'sample.wav');
    const webpPath = path.join(tmpDir, 'sample.webp');

    execFileSync('convert', ['-size', '64x64', 'xc:#6750A4', pngPath]);
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=purple:s=64x64:d=0.6',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=0.6',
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
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5', wavPath], {
      stdio: 'ignore',
    });
    execFileSync('convert', [pngPath, '-resize', '512x512', webpPath]);

    samplePng = fs.readFileSync(pngPath);
    sampleMp4 = fs.readFileSync(mp4Path);
    sampleWav = fs.readFileSync(wavPath);
    sampleWebp = fs.readFileSync(webpPath);
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('R01: unwraps viewOnceMessage, viewOnceMessageV2, viewOnceMessageV2Extension, and ephemeral wrappers', () => {
    const innerImg = {
      imageMessage: {
        url: 'https://mmg.whatsapp.net/o1/v/t62.7118-24/sample',
        directPath: '/o1/v/t62.7118-24/sample',
        mediaKey: validMediaKey(),
        mimetype: 'image/png',
        caption: 'secret',
      },
    };

    for (const wrapped of [
      { viewOnceMessage: { message: innerImg } },
      { viewOnceMessageV2: { message: innerImg } },
      { viewOnceMessageV2Extension: { message: innerImg } },
      { ephemeralMessage: { message: { viewOnceMessageV2: { message: innerImg } } } },
    ]) {
      const unwrapped = unwrapMessageContent(wrapped);
      assert.equal(unwrapped.isViewOnce, true);
      const cls = classifyMessage(unwrapped.content);
      assert.equal(cls.kind, 'IMAGE');
      assert.equal(cls.mimeType, 'image/png');
      const validated = validateMediaPayload(unwrapped.content);
      assert.equal(validated.kind, 'IMAGE');
    }

    // extractContextInfo works on media captions as well as extendedTextMessage
    const imageReplyCtx = extractContextInfo({
      imageMessage: {
        caption: '.s',
        contextInfo: { stanzaId: 'abc', quotedMessage: { conversation: 'hi' } },
      },
    });
    assert.equal(imageReplyCtx?.stanzaId, 'abc');
  });

  it('R02: .vv recovers valid View Once IMAGE (ephemeral + viewOnceMessageV2)', async () => {
    const seenMsgs: WAMessage[] = [];
    const h = createRuntimeHarness(tmpDir, 'reg-vv-img', async (m) => {
      seenMsgs.push(m);
      return samplePng;
    });
    try {
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          makeReplyMsg('vv-img-1', '.vv', {
            ephemeralMessage: {
              message: {
                viewOnceMessageV2: {
                  message: {
                    imageMessage: {
                      url: 'https://mmg.whatsapp.net/o1/v/t62.7118-24/valid-img',
                      directPath: '/o1/v/t62.7118-24/valid-img',
                      mediaKey: validMediaKey(),
                      mimetype: 'image/png',
                    },
                  },
                },
              },
            },
          }),
        ],
      });

      assert.equal(seenMsgs.length, 1);
      // Unwrapped message passed to downloader must expose imageMessage directly
      assert.ok((seenMsgs[0].message as Record<string, unknown>)?.imageMessage);
      const out = h.sent.find((s) => Buffer.isBuffer(s.content.image));
      assert.ok(out, 'Expected recovered image buffer to be sent');
      assert.equal((out.content.image as Buffer).length, samplePng.length);
      assert.equal(out.content.mimetype, 'image/png');
    } finally {
      h.close();
    }
  });

  it('R03: .vv recovers valid View Once VIDEO (viewOnceMessage)', async () => {
    const h = createRuntimeHarness(tmpDir, 'reg-vv-vid', async () => sampleMp4);
    try {
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          makeReplyMsg('vv-vid-1', '.vv', {
            viewOnceMessage: {
              message: {
                videoMessage: {
                  directPath: '/o1/v/t62.7161-24/valid-vid',
                  mediaKey: validMediaKey(),
                  mimetype: 'video/mp4',
                },
              },
            },
          }),
        ],
      });

      const out = h.sent.find((s) => Buffer.isBuffer(s.content.video));
      assert.ok(out, 'Expected recovered video buffer to be sent');
      assert.equal((out.content.video as Buffer).length, sampleMp4.length);
      assert.equal(out.content.mimetype, 'video/mp4');
    } finally {
      h.close();
    }
  });

  it('R04: .vv rejects metadata missing url/directPath without crashing or claiming saved', async () => {
    let downloaderCalled = false;
    const h = createRuntimeHarness(tmpDir, 'reg-vv-nourl', async () => {
      downloaderCalled = true;
      return samplePng;
    });
    try {
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          makeReplyMsg('vv-nourl-1', '.vv', {
            viewOnceMessageV2: {
              message: {
                imageMessage: {
                  mimetype: 'image/jpeg',
                  mediaKey: validMediaKey(),
                },
              },
            },
          }),
        ],
      });

      assert.equal(downloaderCalled, false, 'Downloader must not be called when URL/directPath are missing');
      assert.equal(h.sent.some((s) => s.content.image || s.content.video), false, 'Must not send fake media');
      const replyText = String(h.sent[0]?.content.text ?? '');
      assert.match(replyText, /no valid media url or directpath/i);
      assert.match(replyText, /no media was saved/i);
    } finally {
      h.close();
    }
  });

  it('R05: .vv rejects invalid mediaKey length and non-media quoted structure cleanly', async () => {
    assert.throws(
      () =>
        validateMediaPayload({
          imageMessage: {
            directPath: '/o1/v/t62.7118-24/x',
            mediaKey: new Uint8Array([1, 2, 3, 4, 5]),
            mimetype: 'image/jpeg',
          },
        }),
      (err: unknown) => err instanceof MediaPayloadError && err.code === 'INVALID_MEDIA_KEY'
    );

    const h = createRuntimeHarness(tmpDir, 'reg-vv-badkey', async () => samplePng);
    try {
      // Invalid media key
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          makeReplyMsg('vv-badkey-1', '.vv', {
            viewOnceMessageV2: {
              message: {
                imageMessage: {
                  directPath: '/o1/v/t62.7118-24/badkey',
                  mediaKey: new Uint8Array([1, 2, 3]),
                  mimetype: 'image/jpeg',
                },
              },
            },
          }),
        ],
      });
      const r1 = String(h.sent[0]?.content.text ?? '');
      assert.match(r1, /invalid mediakey/i);
      assert.match(r1, /no media was saved/i);

      // Quoted plain text message
      h.sent.length = 0;
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [makeReplyMsg('vv-text-1', '.vv', { conversation: 'plain text' })],
      });
      const r2 = String(h.sent[0]?.content.text ?? '');
      assert.match(r2, /TEXT/);
      assert.doesNotMatch(r2, /is not a media message/i);
      assert.equal(h.sent.some((s) => s.content.image || s.content.video), false);
    } finally {
      h.close();
    }
  });

  it('R06: .s+a with quoted valid video relays ONE native field-134 audioStickerMessage (not two separate messages)', async () => {
    const h = createRuntimeHarness(tmpDir, 'reg-sa-vid', async () => sampleMp4);
    try {
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          makeReplyMsg('sa-vid-1', '.s+a', {
            videoMessage: {
              directPath: '/o1/v/t62.7161-24/sample-sa',
              mediaKey: validMediaKey(),
              mimetype: 'video/mp4',
            },
          }),
        ],
      });

      assert.equal(h.relayed.length, 1, 'Expected exactly ONE relayed field-134 sound sticker message');
      assert.equal(
        h.sent.some((s) => Buffer.isBuffer(s.content.audio)),
        false,
        'Must NOT send a separate voice note message'
      );
      const relayedMsg = h.relayed[0].message as {
        audioStickerMessage?: { message?: { stickerMessage?: Record<string, unknown> } };
      };
      const sm = relayedMsg.audioStickerMessage?.message?.stickerMessage;
      assert.ok(sm, 'Expected audioStickerMessage.message.stickerMessage');
      assert.equal(sm.isAnimated, true);
      assert.equal(sm.premium, 0);
      const am = sm.audioMessage as Record<string, unknown> | undefined;
      assert.ok(am, 'Expected embedded audioMessage inside stickerMessage');
      assert.ok(Number(am.seconds) >= 1, 'Expected audio duration metadata');
      assert.ok(Buffer.isBuffer(am.waveform) && (am.waveform as Buffer).length === 32, 'Expected 32-bar waveform');
    } finally {
      h.close();
    }
  });

  it('R07: .s+a rejects quoted IMAGE and AUDIO honestly (unsupported for sticker+audio spec)', async () => {
    let returnBuf = samplePng;
    const h = createRuntimeHarness(tmpDir, 'reg-sa-wrongkind', async () => returnBuf);
    try {
      // Quoted IMAGE
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          makeReplyMsg('sa-img-1', '.s+a', {
            imageMessage: {
              directPath: '/o1/v/t62.7118-24/img',
              mediaKey: validMediaKey(),
              mimetype: 'image/png',
            },
          }),
        ],
      });
      const rImg = String(h.sent[0]?.content.text ?? '');
      assert.match(rImg, /unsupported media type \(IMAGE\)/i);
      assert.equal(h.sent.some((s) => s.content.sticker || s.content.audio), false);

      // Quoted AUDIO
      h.sent.length = 0;
      returnBuf = sampleWav;
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          makeReplyMsg('sa-aud-1', '.s+a', {
            audioMessage: {
              directPath: '/o1/v/t62.7114-24/aud',
              mediaKey: validMediaKey(),
              mimetype: 'audio/wav',
            },
          }),
        ],
      });
      const rAud = String(h.sent[0]?.content.text ?? '');
      assert.match(rAud, /unsupported media type \(AUDIO\)/i);
      assert.equal(h.sent.some((s) => s.content.sticker || s.content.audio), false);
    } finally {
      h.close();
    }
  });

  it('R08: .s+a without quoted media and with plain text quote returns clear instructions (no conversation crash)', async () => {
    const h = createRuntimeHarness(tmpDir, 'reg-sa-text', async () => {
      throw new Error('Downloader must not be called for plain text messages');
    });
    try {
      // Plain conversation message ".s+a" (no quote)
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          {
            key: {
              remoteJid: '120363000000@g.us',
              id: 'sa-bare-1',
              fromMe: false,
              participant: '628000000000@s.whatsapp.net',
            },
            pushName: 'Owner',
            messageTimestamp: Math.floor(Date.now() / 1000),
            message: { conversation: '.s+a' },
          } as unknown as WAMessage,
        ],
      });
      const rBare = String(h.sent[0]?.content.text ?? '');
      assert.match(rBare, /reply to a short video or gif/i);
      assert.doesNotMatch(rBare, /conversation.*not a media message/i);

      // Replying to a plain text message
      h.sent.length = 0;
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [makeReplyMsg('sa-qtext-1', '.s+a', { conversation: 'halo ini teks biasa' })],
      });
      const rQText = String(h.sent[0]?.content.text ?? '');
      assert.match(rQText, /not a video or gif/i);
      assert.doesNotMatch(rQText, /conversation.*not a media message/i);
    } finally {
      h.close();
    }
  });

  it('R09: other quoted media commands handle plain text & missing URL gracefully without crashing', async () => {
    let returnBuf = sampleWebp;
    const h = createRuntimeHarness(tmpDir, 'reg-other-media', async () => returnBuf);
    try {
      for (const [cmd, idx] of [
        ['.s', 1],
        ['.toimg', 2],
        ['.tovideo', 3],
        ['.take Pack|Auth', 4],
        ['.tomp3', 5],
        ['.voice', 6],
        ['.bass', 7],
        ['.probe', 8],
        ['.setcmd .ping', 9],
      ] as const) {
        h.sent.length = 0;
        await h.runtime.handleMessagesUpsert({
          type: 'notify',
          messages: [makeReplyMsg(`other-text-${idx}`, cmd, { conversation: 'not media' })],
        });
        const reply = String(h.sent[0]?.content.text ?? '');
        assert.ok(reply.length > 0, `Expected guidance reply for ${cmd}`);
        assert.doesNotMatch(reply, /command error/i, `${cmd} must not crash on plain text quote`);
        assert.doesNotMatch(reply, /not a media message/i);
      }

      // .sticker on quoted image missing url/directPath gives clean error, not crash
      h.sent.length = 0;
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          makeReplyMsg('stk-nourl', '.s', {
            imageMessage: { mimetype: 'image/png', mediaKey: validMediaKey() },
          }),
        ],
      });
      assert.match(String(h.sent[0]?.content.text ?? ''), /no valid media url or directpath/i);

      // Verify .toimg still works with valid WebP sticker payload
      h.sent.length = 0;
      returnBuf = sampleWebp;
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          makeReplyMsg('toimg-ok', '.toimg', {
            stickerMessage: {
              directPath: '/o1/v/t62.15575-24/stk',
              mediaKey: validMediaKey(),
              mimetype: 'image/webp',
            },
          }),
        ],
      });
      assert.ok(h.sent.find((s) => Buffer.isBuffer(s.content.image)), '.toimg must produce PNG for valid sticker');
    } finally {
      h.close();
    }
  });

  it('R10: failures in .vv and .s+a stay isolated and do not affect subsequent .ping or .s commands', async () => {
    const h = createRuntimeHarness(tmpDir, 'reg-isolation', async () => samplePng);
    try {
      // Trigger failing .vv (missing url/directPath)
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          makeReplyMsg('iso-vv', '.vv', {
            viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/png', mediaKey: validMediaKey() } } },
          }),
        ],
      });
      assert.match(String(h.sent[0]?.content.text ?? ''), /no media was saved/i);

      // Trigger failing .s+a (bare text)
      h.sent.length = 0;
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          {
            key: {
              remoteJid: '120363000000@g.us',
              id: 'iso-sa',
              fromMe: false,
              participant: '628000000000@s.whatsapp.net',
            },
            pushName: 'Owner',
            messageTimestamp: Math.floor(Date.now() / 1000),
            message: { conversation: '.s+a' },
          } as unknown as WAMessage,
        ],
      });
      assert.match(String(h.sent[0]?.content.text ?? ''), /reply to a short video or gif/i);

      // Subsequent .ping works normally
      h.sent.length = 0;
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          {
            key: {
              remoteJid: '120363000000@g.us',
              id: 'iso-ping',
              fromMe: false,
              participant: '628000000000@s.whatsapp.net',
            },
            pushName: 'Owner',
            messageTimestamp: Math.floor(Date.now() / 1000),
            message: { conversation: '.ping' },
          } as unknown as WAMessage,
        ],
      });
      assert.match(String(h.sent[0]?.content.text ?? ''), /pong/i);

      // Subsequent .s with valid image payload still produces WebP sticker
      h.sent.length = 0;
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          makeReplyMsg('iso-s', '.s', {
            imageMessage: {
              directPath: '/o1/v/t62.7118-24/ok',
              mediaKey: validMediaKey(),
              mimetype: 'image/png',
            },
          }),
        ],
      });
      const stk = h.sent.find((s) => Buffer.isBuffer(s.content.sticker));
      assert.ok(stk, 'Expected .s to succeed after prior .vv and .s+a failures');
      assert.equal((stk.content.sticker as Buffer).subarray(8, 12).toString('ascii'), 'WEBP');
    } finally {
      h.close();
    }
  });

  it('R11: safe media diagnostics expose wrappers/flags/stage without leaking URL, directPath, or mediaKey', () => {
    const secretUrl = 'https://mmg.whatsapp.net/o1/v/t62.7118-24/SUPER_SECRET_URL_TOKEN';
    const secretPath = '/o1/v/t62.7118-24/SUPER_SECRET_PATH_TOKEN';
    const secretKey = new Uint8Array(crypto.randomBytes(32));
    const secretKeyB64 = Buffer.from(secretKey).toString('base64');

    const diag = inspectMessageMediaDiagnostics(
      {
        ephemeralMessage: {
          message: {
            viewOnceMessageV2: {
              message: {
                imageMessage: {
                  url: secretUrl,
                  directPath: secretPath,
                  mediaKey: secretKey,
                  mimetype: 'image/jpeg',
                },
              },
            },
          },
        },
      },
      'quoted'
    );

    assert.deepEqual(diag.wrappers, ['ephemeralMessage', 'viewOnceMessageV2']);
    assert.equal(diag.isViewOnce, true);
    assert.equal(diag.innerType, 'imageMessage');
    assert.equal(diag.hasUrl, true);
    assert.equal(diag.hasDirectPath, true);
    assert.equal(diag.mediaKeyStatus, 'valid_32b');

    const formatted = formatMediaDiagnostics(diag, 'baileys_download');
    assert.match(formatted, /wrappers=ephemeralMessage>viewOnceMessageV2/);
    assert.match(formatted, /stage=baileys_download/);
    assert.ok(!formatted.includes(secretUrl), 'Diagnostic log must NEVER leak media URL');
    assert.ok(!formatted.includes(secretPath), 'Diagnostic log must NEVER leak directPath');
    assert.ok(!formatted.includes(secretKeyB64), 'Diagnostic log must NEVER leak mediaKey');
  });

  it('R12: detects JS runtime for yt-dlp --js-runtimes and classifies yt-dlp errors honestly', () => {
    const jsRt = detectJsRuntime();
    assert.ok(jsRt, 'Expected a real JS runtime (node/deno/bun) in this environment');
    const args = buildYtDlpBaseArgs(
      { ffmpeg: '/usr/bin/ffmpeg', ffprobe: null, magick: null, ytDlp: '/app/bin/yt-dlp', geminiAvailable: false, jsRuntime: jsRt },
      null
    );
    assert.equal(args[0], '--js-runtimes');
    assert.equal(args[1], `${jsRt.runtime}:${jsRt.path}`);
    assert.equal(args[2], '--ffmpeg-location');
    assert.equal(args[3], '/usr/bin/ffmpeg');

    assert.equal(
      classifyYtDlpError({ stderr: "ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you're not a bot." }).category,
      'BOT_VERIFICATION'
    );
    assert.equal(
      classifyYtDlpError({ stderr: 'WARNING: No supported JavaScript runtime could be found.' }).category,
      'JS_RUNTIME'
    );
    assert.equal(
      classifyYtDlpError({ stderr: 'ERROR: Video unavailable' }).category,
      'UNAVAILABLE'
    );
    assert.equal(
      classifyYtDlpError({ stderr: 'File is larger than max-filesize (62914560 bytes).' }).category,
      'FILE_TOO_LARGE'
    );
    assert.equal(
      classifyYtDlpError({ stderr: 'ERROR: Postprocessing: ffprobe and ffmpeg not found' }).category,
      'FFMPEG_ERROR'
    );
    assert.equal(
      classifyYtDlpError({ stderr: 'urlopen error timed out' }).category,
      'NETWORK_ERROR'
    );
  });

  it('R13: .s+a handles silent video (no audio track) by sending a normal sticker with notice', async () => {
    const silentMp4Path = path.join(tmpDir, 'silent.mp4');
    execFileSync(
      'ffmpeg',
      ['-y', '-f', 'lavfi', '-i', 'color=c=green:s=64x64:d=0.6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', silentMp4Path],
      { stdio: 'ignore' }
    );
    const silentMp4 = fs.readFileSync(silentMp4Path);

    const h = createRuntimeHarness(tmpDir, 'reg-sa-silent', async () => silentMp4);
    try {
      await h.runtime.handleMessagesUpsert({
        type: 'notify',
        messages: [
          makeReplyMsg('sa-silent-1', '.s+a', {
            videoMessage: {
              directPath: '/o1/v/t62.7161-24/silent',
              mediaKey: validMediaKey(),
              mimetype: 'video/mp4',
            },
          }),
        ],
      });
      assert.equal(h.relayed.length, 0, 'Silent video must NOT relay field-134 sound sticker');
      assert.ok(h.sent.find((s) => Buffer.isBuffer(s.content.sticker)), 'Animated WebP sticker must still be sent');
      assert.equal(h.sent.some((s) => Buffer.isBuffer(s.content.audio)), false, 'No fake audio should be sent');
      const note = h.sent.find((s) => typeof s.content.text === 'string')?.content.text as string;
      assert.match(note, /no audio/i);
      assert.match(note, /normal sticker/i);
    } finally {
      h.close();
    }
  });
});
