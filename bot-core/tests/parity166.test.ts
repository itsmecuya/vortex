import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  buildAllVortexPlugins,
  buildParityInventory,
  DEFAULT_ACCOUNT_CONFIG,
  MediaEngine,
  parseCommandText,
  PluginEngine,
  RedactedLogger,
  VortexDatabase,
  type AccountConfig,
  type MessageKind,
  type PluginCommandContext,
} from '../index.ts';

const execFileAsync = promisify(execFile);

interface DispatchCapture {
  handled: boolean;
  pluginId?: string;
  error?: string;
  replies: string[];
  reactions: string[];
  media: Array<{ kind: string; mimeType: string; buffer: Buffer; ptt?: boolean; fileName?: string }>;
  config: AccountConfig;
}

function createHarness(tmpDir: string) {
  const db = new VortexDatabase(tmpDir);
  const logger = new RedactedLogger(200);
  const media = new MediaEngine(tmpDir);
  const plugins = new PluginEngine(logger);
  plugins.registerAll(buildAllVortexPlugins({ db, media }));

  const account = db.createAccount({
    id: 'test-parity',
    label: 'Parity Test Account',
    config: {
      ...DEFAULT_ACCOUNT_CONFIG,
      botName: 'Vortex',
      ownerName: 'Tester',
      ownerNumber: '628000000000',
      mode: 'public',
      reactionCommands: false,
      antiCallEnabled: false,
      readReceiptPolicy: 'never',
    },
  });

  async function runCmd(
    commandText: string,
    opts?: {
      isGroup?: boolean;
      isOwner?: boolean;
      isSudo?: boolean;
      isGroupAdmin?: boolean;
      chatId?: string;
      senderDigits?: string;
      geminiApiKey?: string | null;
      mediaPayload?: { buffer: Buffer; mimeType: string; kind: MessageKind };
      quotedText?: string;
    }
  ): Promise<DispatchCapture> {
    const fresh = db.getAccount(account.id)!;
    const parsed = parseCommandText(commandText, fresh.config.prefix);
    assert.ok(parsed, `Expected valid command prefix in "${commandText}"`);

    const replies: string[] = [];
    const reactions: string[] = [];
    const mediaOut: DispatchCapture['media'] = [];
    let currentConfig: AccountConfig = { ...fresh.config };

    const isOwner = opts?.isOwner ?? true;
    const isSudo = opts?.isSudo ?? isOwner;
    const senderDigits = opts?.senderDigits ?? (isOwner ? '628000000000' : '628111111111');
    const chatId = opts?.chatId ?? (opts?.isGroup === false ? `${senderDigits}@s.whatsapp.net` : 'parity-group@g.us');

    const ctx: PluginCommandContext = {
      accountId: account.id,
      config: currentConfig,
      command: parsed.command,
      prefix: parsed.prefix,
      args: parsed.args,
      rawArgs: parsed.rawArgs,
      text: commandText,
      chatId,
      senderJid: `${senderDigits}@s.whatsapp.net`,
      senderDigits,
      senderName: 'Parity Tester',
      isGroup: opts?.isGroup ?? true,
      isOwner,
      isSudo,
      isFromMe: isOwner,
      isGroupAdmin: opts?.isGroupAdmin ?? true,
      isBotGroupAdmin: true,
      messageId: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      quoted:
        opts?.mediaPayload || opts?.quotedText
          ? {
              waMessageId: 'quoted-1',
              senderJid: `${senderDigits}@s.whatsapp.net`,
              text: opts?.quotedText ?? '',
              kind: opts?.mediaPayload?.kind ?? 'TEXT',
            }
          : null,
      capabilities: {
        ...media.getCapabilities(),
        geminiAvailable: Boolean(opts?.geminiApiKey),
      },
      geminiApiKey: opts?.geminiApiKey ?? null,
      reply: async (text) => {
        replies.push(text);
      },
      sendMedia: async (payload) => {
        mediaOut.push({
          kind: payload.kind,
          mimeType: payload.mimeType,
          buffer: payload.buffer,
          ptt: payload.ptt,
          fileName: payload.fileName,
        });
      },
      react: async (emoji) => {
        reactions.push(emoji);
      },
      downloadMedia: async () => opts?.mediaPayload ?? null,
      groupOps: {
        getMetadata: async () => ({
          subject: 'Parity Group',
          participants: [
            { id: `${senderDigits}@s.whatsapp.net`, admin: 'superadmin' },
            { id: '628222222222@s.whatsapp.net', admin: null },
          ],
        }),
        updateParticipants: async () => {
          throw new Error('Live WhatsApp socket required');
        },
        updateSetting: async () => {
          throw new Error('Live WhatsApp socket required');
        },
        getInviteCode: async () => {
          throw new Error('Live WhatsApp socket required');
        },
        deleteMessage: async () => {
          throw new Error('Live WhatsApp socket required');
        },
      },
      updateConfig: (patch) => {
        const updated = db.updateAccount(account.id, { config: patch })!;
        currentConfig = { ...updated.config };
        ctx.config = currentConfig;
        return currentConfig;
      },
      getOwnerJid: () => '628000000000@s.whatsapp.net',
      getUptimeSeconds: () => 42,
      getPluginSummaries: () =>
        plugins.getPlugins().map((p) => ({
          id: p.id,
          name: p.name,
          enabled: plugins.isPluginEnabled(p.id, fresh.pluginStates),
          commands: p.commands.map((c) => c.name),
        })),
    };

    const res = await plugins.dispatch(parsed.command, ctx, fresh.pluginStates);
    return {
      handled: res.handled,
      pluginId: res.pluginId,
      error: res.error,
      replies,
      reactions,
      media: mediaOut,
      config: currentConfig,
    };
  }

  return { db, logger, media, plugins, account, runCmd };
}

describe('Vortex 166-Feature Parity Suite', () => {
  let tmpDir: string;
  let harness: ReturnType<typeof createHarness>;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-parity-'));
    harness = createHarness(tmpDir);
  });

  after(() => {
    harness.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('registers exactly 166 parity items (153 upstream commands + 13 passive/runtime) with zero blocked', () => {
    const caps = harness.media.getCapabilities();
    const inv = buildParityInventory(harness.plugins, caps);
    assert.equal(inv.total, 166);
    assert.equal(inv.summary.blocked, 0);

    const commandItems = inv.items.filter((i) => i.name.startsWith('.'));
    const passiveItems = inv.items.filter((i) => !i.name.startsWith('.'));
    assert.equal(commandItems.length, 153);
    assert.equal(passiveItems.length, 13);

    for (const item of commandItems) {
      assert.equal(
        harness.plugins.hasCommand(item.name.slice(1)),
        true,
        `Missing command handler for ${item.name}`
      );
    }
  });

  it('detects required runtime media binaries (ffmpeg, ffprobe, ImageMagick/convert, yt-dlp)', () => {
    const caps = harness.media.getCapabilities();
    assert.ok(caps.ffmpeg, 'ffmpeg must be detected');
    assert.ok(caps.ffprobe, 'ffprobe must be detected');
    assert.ok(caps.magick, 'ImageMagick convert/magick must be detected');
    assert.ok(caps.ytDlp, 'yt-dlp binary must be detected (system or ./bin/yt-dlp)');
  });

  it('executes General & Admin commands end-to-end with SQLite persistence', async () => {
    const ping = await harness.runCmd('.ping');
    assert.equal(ping.handled, true);
    assert.match(ping.replies.join('\n'), /ms|pong|latency/i);

    const menu = await harness.runCmd('.menu');
    assert.equal(menu.handled, true);
    assert.match(menu.replies[0], /Vortex/i);

    const alive = await harness.runCmd('.alive');
    assert.equal(alive.handled, true);
    assert.match(alive.replies[0], /FFmpeg: ready/i);

    const runtime = await harness.runCmd('.runtime');
    assert.match(runtime.replies[0], /00:00:42/);

    const addSudo = await harness.runCmd('.addsudo 628999888777');
    assert.match(addSudo.replies[0], /Added \+628999888777/i);
    assert.ok(addSudo.config.sudoNumbers.includes('628999888777'));

    const sudoList = await harness.runCmd('.sudolist');
    assert.match(sudoList.replies[0], /628999888777/);

    const delSudo = await harness.runCmd('.delsudo 628999888777');
    assert.match(delSudo.replies[0], /Removed \+628999888777/i);

    const mode = await harness.runCmd('.mode private');
    assert.equal(mode.config.mode, 'private');
    await harness.runCmd('.mode public');

    const block = await harness.runCmd('.blockcmd on dice');
    assert.ok(block.config.blockedCommands.includes('dice'));
    await harness.runCmd('.blockcmd off dice');

    const exp = await harness.runCmd('.exportsession');
    assert.equal(exp.handled, true);
    assert.match(exp.replies[0], /security|redacted|refus|credentials|session/i);

    const reacts = await harness.runCmd('.reactions off');
    assert.equal(reacts.config.reactionCommands, false);

    const setMenu = await harness.runCmd('.setmenu compact');
    assert.equal(setMenu.handled, true);
    assert.ok(setMenu.replies.length > 0);
  });

  it('enforces Privacy & AI optional-key honesty guards', async () => {
    const receipts = await harness.runCmd('.receipts');
    assert.match(receipts.replies[0], /never/i);

    const anticall = await harness.runCmd('.anticall on');
    assert.equal(anticall.config.antiCallEnabled, true);
    await harness.runCmd('.anticall off');

    const aiNoKey = await harness.runCmd('.ai hello', { geminiApiKey: null });
    assert.equal(aiNoKey.handled, true);
    assert.match(aiNoKey.replies[0], /optional|disabled|no gemini api key/i);

    const askNoKey = await harness.runCmd('.ask hello', { geminiApiKey: null });
    assert.equal(askNoKey.handled, true);
    assert.match(askNoKey.replies[0], /optional|disabled|no gemini api key/i);

    const aiPerms = await harness.runCmd('.aiperms');
    assert.equal(aiPerms.handled, true);
    assert.ok(aiPerms.replies.length > 0);

    await harness.runCmd('.allow 628333444555');
    await harness.runCmd('.deny 628333444555');
    await harness.runCmd('.revoke 628333444555');
    await harness.runCmd('.setreact 👍');
  });

  it('runs deterministic Tools commands and blocks injection / SSRF vectors', async () => {
    const calc = await harness.runCmd('.calc (12+8)*3');
    assert.match(calc.replies[0], /60/);

    const calcBad = await harness.runCmd('.calc process.exit(1)');
    assert.doesNotMatch(calcBad.replies[0], /undefined|NaN/);

    const qr = await harness.runCmd('.qr https://github.com/itsmecuya/vortex');
    assert.equal(qr.media.length, 1);
    assert.equal(qr.media[0].mimeType, 'image/png');
    assert.ok(qr.media[0].buffer.length > 500);

    const enc = await harness.runCmd('.base64 enc vortex');
    assert.equal(enc.replies[0].trim(), Buffer.from('vortex').toString('base64'));
    const dec = await harness.runCmd(`.base64 dec ${enc.replies[0].trim()}`);
    assert.equal(dec.replies[0].trim(), 'vortex');

    const hash = await harness.runCmd('.hash vortex');
    assert.match(hash.replies[0], /[0-9a-f]{64}/);

    const time = await harness.runCmd('.time');
    assert.ok(time.replies[0].length > 8);

    const jid = await harness.runCmd('.jid');
    assert.match(jid.replies[0], /parity-group@g\.us/);

    const dice = await harness.runCmd('.dice 20');
    assert.match(dice.replies[0], /\d+/);

    const flip = await harness.runCmd('.flip');
    assert.match(flip.replies[0], /heads|tails/i);

    const pick = await harness.runCmd('.pick alpha, beta, gamma');
    assert.match(pick.replies[0], /alpha|beta|gamma/i);

    const pw = await harness.runCmd('.password 16');
    assert.ok(pw.replies[0].length >= 16);

    const fancy = await harness.runCmd('.fancy bold Vortex');
    assert.ok(fancy.replies[0].length > 0);

    const shortSsrf = await harness.runCmd('.short http://127.0.0.1:3000/secret');
    assert.match(shortSsrf.replies.join(' '), /blocked|private|loopback|local|invalid|not allowed/i);

    const ssSsrf = await harness.runCmd('.ss http://169.254.169.254/latest/meta-data');
    assert.match(ssSsrf.replies.join(' '), /blocked|private|loopback|local|invalid|not allowed/i);

    const dlSsrf = await harness.runCmd('.dl http://127.0.0.1/test.mp4');
    assert.match(dlSsrf.replies.join(' '), /blocked|private|loopback|local|invalid|not allowed/i);
  });

  it('persists Group moderation rules, warnings, antiword, filters, and passive hooks', async () => {
    const al = await harness.runCmd('.antilink on');
    assert.match(al.replies[0], /antilink|on|enabled/i);

    await harness.runCmd('.antispam on');
    await harness.runCmd('.antitoxic on');
    await harness.runCmd('.antifake on 1,44');
    await harness.runCmd('.pdm on');

    await harness.runCmd('.warn 628222222222 spam');
    const warnsAlias = await harness.runCmd('.warnings 628222222222');
    assert.match(warnsAlias.replies[0], /1/);
    await harness.runCmd('.resetwarn 628222222222');

    await harness.runCmd('.antiword add badword');
    await harness.runCmd('.filter hello | world reply');
    const listFilters = await harness.runCmd('.filters');
    assert.match(listFilters.replies[0], /hello/i);

    const hookReplies: string[] = [];
    let deleted = false;
    const stoppedByWord = await harness.plugins.runMessageHooks(
      {
        accountId: harness.account.id,
        config: harness.db.getAccount(harness.account.id)!.config,
        chatId: 'parity-group@g.us',
        senderJid: '628222222222@s.whatsapp.net',
        senderDigits: '628222222222',
        senderName: 'Member',
        isGroup: true,
        isOwner: false,
        isSudo: false,
        isFromMe: false,
        messageId: 'm-antiword',
        text: 'this contains badword',
        kind: 'TEXT',
        reply: async (t) => {
          hookReplies.push(t);
        },
        deleteMessage: async () => {
          deleted = true;
        },
      },
      harness.db.getAccount(harness.account.id)!.pluginStates
    );
    assert.equal(stoppedByWord, true);
    assert.equal(deleted, true);

    await harness.runCmd('.stop hello');

    // Safety guard on kickall without CONFIRM
    const kickAll = await harness.runCmd('.kickall');
    assert.equal(kickAll.handled, true);
    assert.match(kickAll.replies.join(' '), /confirm/i);

    // Group ops that require live socket fail honestly rather than faking success
    const liveLink = await harness.runCmd('.link');
    assert.equal(liveLink.handled, true);
    assert.ok(liveLink.error || /required|unavailable|failed/i.test(liveLink.replies.join(' ')));
  });

  it('runs Games, Economy, and Fun state transitions cleanly', async () => {
    const games = await harness.runCmd('.games');
    assert.match(games.replies[0], /wordle|hangman|wcg/i);

    const wcg = await harness.runCmd('.wcg start');
    assert.equal(wcg.handled, true);
    await harness.runCmd('.join');
    await harness.runCmd('.leave');
    await harness.runCmd('.endgame');

    const wordle = await harness.runCmd('.wordle');
    assert.equal(wordle.handled, true);
    await harness.runCmd('.endgame');

    const hangman = await harness.runCmd('.hangman');
    assert.equal(hangman.handled, true);
    await harness.runCmd('.endgame');

    await harness.runCmd('.daily');
    await harness.runCmd('.work');
    const bal = await harness.runCmd('.bal');
    assert.match(bal.replies[0], /\d+/);

    await harness.runCmd('.dep 10');
    await harness.runCmd('.with 5');
    await harness.runCmd('.slots 10');
    await harness.runCmd('.coinflip heads 10');
    const shop = await harness.runCmd('.shop');
    assert.ok(shop.replies[0].length > 0);
    await harness.runCmd('.inv');
    await harness.runCmd('.rich');
    await harness.runCmd('.lb');

    for (const cmd of [
      '.8ball will this pass',
      '.compliment dev',
      '.roast dev',
      '.pickupline dev',
      '.ship alice bob',
      '.rate vortex',
      '.truthordare truth',
      '.wyr',
      '.advice',
      '.dadjoke',
      '.rps rock',
      '.genusername',
    ]) {
      const res = await harness.runCmd(cmd);
      assert.equal(res.handled, true, `Failed handling ${cmd}`);
      assert.ok(res.replies.length > 0, `Expected reply from ${cmd}`);
    }
  });

  it('runs REAL FFmpeg/FFprobe/ImageMagick sticker, toimg, probe, tomp3, and voice note pipeline', async () => {
    const caps = harness.media.getCapabilities();
    const imgPath = path.join(tmpDir, 'synthetic.png');
    const wavPath = path.join(tmpDir, 'synthetic.wav');
    await execFileAsync(caps.ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'color=c=#5B3FD9:s=256x256:d=1', '-frames:v', '1', imgPath]);
    await execFileAsync(caps.ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', wavPath]);

    const pngBuf = fs.readFileSync(imgPath);
    const wavBuf = fs.readFileSync(wavPath);

    // .s -> real 512x512 WebP sticker with EXIF
    const stickerRes = await harness.runCmd('.s TestPack|TestAuthor', {
      mediaPayload: { buffer: pngBuf, mimeType: 'image/png', kind: 'IMAGE' },
    });
    assert.equal(stickerRes.media.length, 1);
    assert.equal(stickerRes.media[0].mimeType, 'image/webp');
    assert.equal(stickerRes.media[0].buffer.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(stickerRes.media[0].buffer.subarray(8, 12).toString('ascii'), 'WEBP');

    // .toimg -> WebP back to PNG via ImageMagick convert / FFmpeg
    const toImgRes = await harness.runCmd('.toimg', {
      mediaPayload: { buffer: stickerRes.media[0].buffer, mimeType: 'image/webp', kind: 'STICKER' },
    });
    assert.equal(toImgRes.media.length, 1);
    assert.equal(toImgRes.media[0].mimeType, 'image/png');
    assert.equal(toImgRes.media[0].buffer[0], 0x89); // PNG magic

    // .probe -> real FFprobe output
    const probeRes = await harness.runCmd('.probe', {
      mediaPayload: { buffer: stickerRes.media[0].buffer, mimeType: 'image/webp', kind: 'STICKER' },
    });
    assert.match(probeRes.replies[0], /512x512/);

    // .tomp3 -> real MP3 extraction
    const mp3Res = await harness.runCmd('.tomp3', {
      mediaPayload: { buffer: wavBuf, mimeType: 'audio/wav', kind: 'AUDIO' },
    });
    assert.equal(mp3Res.media.length, 1);
    assert.equal(mp3Res.media[0].mimeType, 'audio/mpeg');
    assert.ok(mp3Res.media[0].buffer.length > 1000);

    // .voice -> real Opus PTT note
    const voiceRes = await harness.runCmd('.voice', {
      mediaPayload: { buffer: wavBuf, mimeType: 'audio/wav', kind: 'AUDIO' },
    });
    assert.equal(voiceRes.media.length, 1);
    assert.equal(voiceRes.media[0].ptt, true);
    assert.equal(voiceRes.media[0].buffer.subarray(0, 4).toString('ascii'), 'OggS');

    // Missing-media error paths return helpful messages (never crash or fake output)
    const missingSticker = await harness.runCmd('.s');
    assert.equal(missingSticker.media.length, 0);
    assert.match(missingSticker.replies[0], /reply|attach/i);

    const missingAnim = await harness.runCmd('.s+a');
    assert.equal(missingAnim.media.length, 0);
    assert.match(missingAnim.replies[0], /video/i);
  });
});
