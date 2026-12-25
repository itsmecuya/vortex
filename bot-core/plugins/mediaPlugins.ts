import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { VortexPlugin } from '../types.ts';
import type { VortexDatabase } from '../database.ts';
import type { MediaEngine } from '../mediaEngine.ts';
import { validateExternalHttpUrl } from '../security.ts';
import { withDecryptedCookiesFile } from './cookiesHelper.ts';
import { buildYtDlpBaseArgs, classifyYtDlpError } from './ytdlpHelper.ts';

const execFileAsync = promisify(execFile);

function extFromMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('mp4')) return 'mp4';
  if (lower.includes('ogg') || lower.includes('opus')) return 'ogg';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  if (lower.includes('wav')) return 'wav';
  return 'bin';
}

export function createMediaPlugins(media: MediaEngine, db?: VortexDatabase): VortexPlugin[] {
  const sticker: VortexPlugin = {
    id: 'sticker',
    name: 'Stickers & WebP EXIF',
    description: 'Create static/animated WebP stickers with EXIF metadata, .s+a sound stickers, .toimg, and .tovideo.',
    category: 'Sticker',
    enabledByDefault: true,
    requires: ['ffmpeg'],
    commands: [
      {
        name: 'sticker',
        aliases: ['s', 'stik'],
        description: 'Convert replied/attached image or video into a 512x512 WebP sticker.',
        usage: '.s [crop] [pack|author]',
        category: 'Sticker',
        permission: 'all',
        requires: ['ffmpeg'],
        handler: async (ctx) => {
          let downloaded = null;
          try {
            downloaded = (await ctx.downloadMedia('current')) ?? (await ctx.downloadMedia('quoted'));
          } catch (err) {
            await ctx.reply(`Cannot download media for ${ctx.prefix}s: ${err instanceof Error ? err.message : 'Download failed.'}`);
            return;
          }
          if (!downloaded) {
            await ctx.reply(`Reply to or attach an image, video, or GIF with ${ctx.prefix}s.`);
            return;
          }
          if (!['IMAGE', 'VIDEO', 'GIF', 'STICKER'].includes(downloaded.kind)) {
            await ctx.reply(`Unsupported media type (${downloaded.kind}). Reply to or attach an image, video, or GIF with ${ctx.prefix}s.`);
            return;
          }
          const lowerArgs = ctx.rawArgs.toLowerCase();
          const cropSquare = /\bcrop\b/.test(lowerArgs);
          const customMeta = ctx.rawArgs.replace(/\bcrop\b/gi, '').trim();
          const [customPack, customAuthor] = customMeta.split('|').map((s) => s.trim());
          const isAnimated = downloaded.kind === 'VIDEO' || downloaded.kind === 'GIF';

          const webp = await media.toStickerWebP(downloaded.buffer, {
            inputExt: extFromMime(downloaded.mimeType),
            cropSquare,
            isAnimated,
            fps: 12,
            maxDurationSec: 10,
            quality: 75,
            packName: customPack || ctx.config.stickerPack,
            authorName: customAuthor || ctx.config.stickerAuthor,
          });
          await ctx.sendMedia({
            kind: 'sticker',
            buffer: webp,
            mimeType: 'image/webp',
          });
        },
      },
      {
        name: 's+a',
        aliases: ['stickersound'],
        description: 'Create an animated sticker plus paired Opus voice note from a short video.',
        usage: 'Reply to video with .s+a',
        category: 'Sticker',
        permission: 'all',
        requires: ['ffmpeg'],
        handler: async (ctx) => {
          let downloaded = null;
          try {
            downloaded = (await ctx.downloadMedia('current')) ?? (await ctx.downloadMedia('quoted'));
          } catch (err) {
            await ctx.reply(`Cannot download media for ${ctx.prefix}s+a: ${err instanceof Error ? err.message : 'Download failed.'}`);
            return;
          }
          if (!downloaded) {
            if (ctx.quoted) {
              await ctx.reply(
                `The quoted message (${ctx.quoted.kind}) is not a video or GIF. Reply to a short video or GIF with ${ctx.prefix}s+a.`
              );
              return;
            }
            await ctx.reply(`Reply to a short video or GIF with ${ctx.prefix}s+a (or send one with caption ${ctx.prefix}s+a).`);
            return;
          }
          if (downloaded.kind !== 'VIDEO' && downloaded.kind !== 'GIF') {
            await ctx.reply(
              `Unsupported media type (${downloaded.kind}). ${ctx.prefix}s+a requires a short video or GIF to create both an animated WebP sticker and a paired Opus voice note.`
            );
            return;
          }
          const ext = extFromMime(downloaded.mimeType);
          let webp: Buffer;
          try {
            webp = await media.toStickerWebP(downloaded.buffer, {
              inputExt: ext,
              isAnimated: true,
              fps: 12,
              maxDurationSec: 12,
              quality: 68,
              packName: ctx.config.stickerPack,
              authorName: ctx.config.stickerAuthor,
            });
          } catch (err) {
            await ctx.reply(
              `Stage [sticker_webp] failed: ${err instanceof Error ? err.message : 'FFmpeg WebP encoding error.'}`
            );
            return;
          }
          if (!webp || webp.length === 0) {
            await ctx.reply('Stage [sticker_webp] failed: generated WebP buffer is empty.');
            return;
          }
          await ctx.sendMedia({ kind: 'sticker', buffer: webp, mimeType: 'image/webp' });
          try {
            const ogg = await media.toVoiceNoteOpus(downloaded.buffer, ext);
            if (!ogg || ogg.length === 0) {
              await ctx.reply('Animated sticker sent, but stage [audio_opus] produced an empty buffer.');
              return;
            }
            await ctx.sendMedia({
              kind: 'audio',
              buffer: ogg,
              mimeType: 'audio/ogg; codecs=opus',
              ptt: true,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'unknown FFmpeg error';
            const noAudio = /does not contain any stream|output file #0 does not contain/i.test(msg);
            await ctx.reply(
              noAudio
                ? 'Animated sticker sent (source video has no audio track to extract).'
                : `Animated sticker sent, but stage [audio_opus] failed: ${msg.slice(0, 180)}`
            );
          }
        },
      },
      {
        name: 'toimg',
        description: 'Convert a WebP sticker back to a PNG image.',
        category: 'Sticker',
        permission: 'all',
        requires: ['ffmpeg'],
        handler: async (ctx) => {
          let downloaded = null;
          try {
            downloaded = (await ctx.downloadMedia('quoted')) ?? (await ctx.downloadMedia('current'));
          } catch (err) {
            await ctx.reply(`Cannot download sticker for ${ctx.prefix}toimg: ${err instanceof Error ? err.message : 'Download failed.'}`);
            return;
          }
          if (!downloaded || downloaded.kind !== 'STICKER') {
            await ctx.reply(`Reply to a sticker with ${ctx.prefix}toimg.`);
            return;
          }
          const png = await media.stickerToPng(downloaded.buffer);
          await ctx.sendMedia({ kind: 'image', buffer: png, mimeType: 'image/png' });
        },
      },
      {
        name: 'tovideo',
        description: 'Convert an animated sticker or GIF into MP4 video.',
        category: 'Sticker',
        permission: 'all',
        requires: ['ffmpeg'],
        handler: async (ctx) => {
          let downloaded = null;
          try {
            downloaded = (await ctx.downloadMedia('quoted')) ?? (await ctx.downloadMedia('current'));
          } catch (err) {
            await ctx.reply(`Cannot download media for ${ctx.prefix}tovideo: ${err instanceof Error ? err.message : 'Download failed.'}`);
            return;
          }
          if (!downloaded) {
            await ctx.reply(`Reply to a sticker or GIF with ${ctx.prefix}tovideo.`);
            return;
          }
          if (!['STICKER', 'GIF', 'IMAGE', 'VIDEO'].includes(downloaded.kind)) {
            await ctx.reply(`Unsupported media type (${downloaded.kind}). Reply to a sticker or GIF with ${ctx.prefix}tovideo.`);
            return;
          }
          const mp4 = await media.stickerToMp4(downloaded.buffer);
          await ctx.sendMedia({ kind: 'video', buffer: mp4, mimeType: 'video/mp4' });
        },
      },
      {
        name: 'take',
        description: 'Rewrite sticker pack & author EXIF metadata.',
        usage: '.take Pack Name|Author',
        category: 'Sticker',
        permission: 'all',
        handler: async (ctx) => {
          let downloaded = null;
          try {
            downloaded = await ctx.downloadMedia('quoted');
          } catch (err) {
            await ctx.reply(`Cannot download sticker for ${ctx.prefix}take: ${err instanceof Error ? err.message : 'Download failed.'}`);
            return;
          }
          if (!downloaded || downloaded.kind !== 'STICKER') {
            await ctx.reply(`Reply to a sticker with ${ctx.prefix}take Pack|Author.`);
            return;
          }
          const [pack = ctx.config.stickerPack, author = ctx.config.stickerAuthor] = ctx.rawArgs
            .split('|')
            .map((s) => s.trim());
          const updated = await media.injectStickerExif(downloaded.buffer, pack, author);
          await ctx.sendMedia({ kind: 'sticker', buffer: updated, mimeType: 'image/webp' });
        },
      },
    ],
  };

  const mediaTools: VortexPlugin = {
    id: 'media',
    name: 'FFmpeg Audio & Media Tools',
    description: 'Extract MP3, convert Opus PTT voice notes, apply audio filters, and probe media metadata.',
    category: 'Media',
    enabledByDefault: true,
    requires: ['ffmpeg', 'ffprobe'],
    commands: [
      {
        name: 'tomp3',
        aliases: ['toaudio'],
        description: 'Extract MP3 audio track from video or voice note.',
        category: 'Media',
        permission: 'all',
        requires: ['ffmpeg'],
        handler: async (ctx) => {
          let downloaded = null;
          try {
            downloaded = (await ctx.downloadMedia('quoted')) ?? (await ctx.downloadMedia('current'));
          } catch (err) {
            await ctx.reply(`Cannot download media for ${ctx.prefix}tomp3: ${err instanceof Error ? err.message : 'Download failed.'}`);
            return;
          }
          if (!downloaded) {
            await ctx.reply(`Reply to a video or voice note with ${ctx.prefix}tomp3.`);
            return;
          }
          if (!['VIDEO', 'GIF', 'AUDIO', 'VOICE_NOTE'].includes(downloaded.kind)) {
            await ctx.reply(`Unsupported media type (${downloaded.kind}). Reply to a video, audio, or voice note with ${ctx.prefix}tomp3.`);
            return;
          }
          const mp3 = await media.extractAudioMp3(downloaded.buffer, extFromMime(downloaded.mimeType));
          await ctx.sendMedia({ kind: 'audio', buffer: mp3, mimeType: 'audio/mpeg' });
        },
      },
      {
        name: 'voice',
        aliases: ['ptt'],
        description: 'Convert audio/video into a WhatsApp Opus PTT voice note.',
        category: 'Media',
        permission: 'all',
        requires: ['ffmpeg'],
        handler: async (ctx) => {
          let downloaded = null;
          try {
            downloaded = (await ctx.downloadMedia('quoted')) ?? (await ctx.downloadMedia('current'));
          } catch (err) {
            await ctx.reply(`Cannot download media for ${ctx.prefix}voice: ${err instanceof Error ? err.message : 'Download failed.'}`);
            return;
          }
          if (!downloaded) {
            await ctx.reply(`Reply to audio or video with ${ctx.prefix}voice.`);
            return;
          }
          if (!['VIDEO', 'GIF', 'AUDIO', 'VOICE_NOTE'].includes(downloaded.kind)) {
            await ctx.reply(`Unsupported media type (${downloaded.kind}). Reply to audio or video with ${ctx.prefix}voice.`);
            return;
          }
          const ogg = await media.toVoiceNoteOpus(downloaded.buffer, extFromMime(downloaded.mimeType));
          await ctx.sendMedia({
            kind: 'audio',
            buffer: ogg,
            mimeType: 'audio/ogg; codecs=opus',
            ptt: true,
          });
        },
      },
      {
        name: 'bass',
        description: 'Apply bass boost effect and send as voice note.',
        category: 'Media',
        permission: 'all',
        requires: ['ffmpeg'],
        handler: async (ctx) => {
          let downloaded = null;
          try {
            downloaded = await ctx.downloadMedia('quoted');
          } catch (err) {
            await ctx.reply(`Cannot download audio for ${ctx.prefix}bass: ${err instanceof Error ? err.message : 'Download failed.'}`);
            return;
          }
          if (!downloaded) {
            await ctx.reply(`Reply to audio with ${ctx.prefix}bass.`);
            return;
          }
          if (!['VIDEO', 'GIF', 'AUDIO', 'VOICE_NOTE'].includes(downloaded.kind)) {
            await ctx.reply(`Unsupported media type (${downloaded.kind}). Reply to audio or video with ${ctx.prefix}bass.`);
            return;
          }
          const ogg = await media.toVoiceNoteOpus(
            downloaded.buffer,
            extFromMime(downloaded.mimeType),
            'bass=g=12:f=110:w=0.6'
          );
          await ctx.sendMedia({ kind: 'audio', buffer: ogg, mimeType: 'audio/ogg; codecs=opus', ptt: true });
        },
      },
      {
        name: 'probe',
        description: 'Inspect media codecs, dimensions, bitrate, and duration via FFprobe.',
        category: 'Media',
        permission: 'all',
        requires: ['ffprobe'],
        handler: async (ctx) => {
          let downloaded = null;
          try {
            downloaded = (await ctx.downloadMedia('quoted')) ?? (await ctx.downloadMedia('current'));
          } catch (err) {
            await ctx.reply(`Cannot download media for ${ctx.prefix}probe: ${err instanceof Error ? err.message : 'Download failed.'}`);
            return;
          }
          if (!downloaded) {
            await ctx.reply(`Reply to a media message with ${ctx.prefix}probe.`);
            return;
          }
          const info = await media.probeMedia(downloaded.buffer, extFromMime(downloaded.mimeType));
          const fmt = (info.format ?? {}) as Record<string, unknown>;
          const streams = Array.isArray(info.streams) ? (info.streams as Array<Record<string, unknown>>) : [];
          const summary = streams.slice(0, 3).map((s) => `${s.codec_type}: ${s.codec_name} ${s.width ? `${s.width}x${s.height}` : ''}`);
          await ctx.reply(
            [
              `*FFprobe Report*`,
              `Format: ${fmt.format_name ?? 'unknown'}`,
              `Duration: ${fmt.duration ?? '?'}s | Size: ${fmt.size ?? '?'} bytes`,
              ...summary,
            ].join('\n')
          );
        },
      },
    ],
  };

  const music: VortexPlugin = {
    id: 'music',
    name: 'YouTube Search & Music',
    description: 'Real YouTube search via yt-search, lyrics lookup, and honest yt-dlp-backed play/playdoc commands.',
    category: 'Music',
    enabledByDefault: true,
    commands: [
      {
        name: 'yts',
        aliases: ['ytsearch'],
        description: 'Search YouTube videos and return top 5 real results.',
        usage: '.yts <query>',
        category: 'Music',
        permission: 'all',
        handler: async (ctx) => {
          if (!ctx.rawArgs) {
            await ctx.reply(`Usage: ${ctx.prefix}yts <search query>`);
            return;
          }
          const ytsMod = (await import('yt-search')) as unknown as {
            default?: (q: string) => Promise<{ videos: Array<{ title: string; timestamp: string; url: string; author: { name: string } }> }>;
          };
          const searchFn = typeof ytsMod === 'function' ? ytsMod : ytsMod.default;
          if (!searchFn) {
            throw new Error('yt-search loader unavailable.');
          }
          const res = await searchFn(ctx.rawArgs);
          const top = (res.videos ?? []).slice(0, 5);
          if (top.length === 0) {
            await ctx.reply(`No YouTube results found for "${ctx.rawArgs}".`);
            return;
          }
          await ctx.reply(
            top
              .map((v, i) => `${i + 1}. *${v.title}*\n   ${v.author?.name ?? 'Channel'} · ${v.timestamp}\n   ${v.url}`)
              .join('\n\n')
          );
        },
      },
      {
        name: 'lyrics',
        description: 'Fetch lyrics from public lyrics.ovh API.',
        usage: '.lyrics Artist - Song',
        category: 'Music',
        permission: 'all',
        handler: async (ctx) => {
          const [artistRaw, titleRaw] = ctx.rawArgs.split('-').map((s) => s.trim());
          if (!artistRaw || !titleRaw) {
            await ctx.reply(`Usage: ${ctx.prefix}lyrics Artist - Song Title`);
            return;
          }
          const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artistRaw)}/${encodeURIComponent(titleRaw)}`;
          const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
          if (!res.ok) {
            await ctx.reply(`Lyrics not found for "${artistRaw} - ${titleRaw}" (HTTP ${res.status}).`);
            return;
          }
          const data = (await res.json()) as { lyrics?: string };
          if (!data.lyrics?.trim()) {
            await ctx.reply('No lyrics returned by upstream service.');
            return;
          }
          await ctx.reply(`*${artistRaw} — ${titleRaw}*\n\n${data.lyrics.trim().slice(0, 3500)}`);
        },
      },
      {
        name: 'play',
        aliases: ['playdoc', 'audio'],
        description: 'Download YouTube audio via yt-dlp when available (honest fallback error otherwise).',
        usage: '.play <song or link>',
        category: 'Music',
        permission: 'all',
        requires: ['yt-dlp', 'ffmpeg'],
        handler: async (ctx) => {
          if (!ctx.rawArgs) {
            await ctx.reply(`Usage: ${ctx.prefix}${ctx.command} <song name or URL>`);
            return;
          }
          if (!ctx.capabilities.ytDlp) {
            await ctx.reply(
              `Cannot download audio: "yt-dlp" binary is not installed in this runtime. Use ${ctx.prefix}yts ${ctx.rawArgs} to search YouTube links instead.`
            );
            return;
          }
          const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-yt-'));
          const outTpl = path.join(outDir, 'track.%(ext)s');
          try {
            const target = ctx.rawArgs.startsWith('http') ? ctx.rawArgs : `ytsearch1:${ctx.rawArgs}`;
            if (target.startsWith('http')) {
              const check = validateExternalHttpUrl(target);
              if (!check.ok) {
                await ctx.reply(check.error);
                return;
              }
            }
            try {
              await withDecryptedCookiesFile(db, ctx.accountId, async (cookiesPath) => {
                const ytdlpArgs = [
                  ...buildYtDlpBaseArgs(ctx.capabilities, cookiesPath),
                  '-x',
                  '--audio-format',
                  'mp3',
                  '--max-filesize',
                  `${ctx.config.maxMb}M`,
                  '-o',
                  outTpl,
                  target,
                ];
                await execFileAsync(ctx.capabilities.ytDlp!, ytdlpArgs, { timeout: 90_000 });
              });
            } catch (err) {
              const classified = classifyYtDlpError(err, { prefix: ctx.prefix, query: ctx.rawArgs });
              await ctx.reply(`[${classified.category}] ${classified.userMessage}`);
              return;
            }
            const file = fs.readdirSync(outDir)[0];
            if (!file) {
              await ctx.reply('yt-dlp completed without producing an output audio file.');
              return;
            }
            const buffer = fs.readFileSync(path.join(outDir, file));
            if (buffer.length === 0) {
              await ctx.reply('yt-dlp produced an empty audio file.');
              return;
            }
            await ctx.sendMedia({
              kind: ctx.command === 'playdoc' ? 'document' : 'audio',
              buffer,
              mimeType: 'audio/mpeg',
              fileName: file,
            });
          } finally {
            fs.rmSync(outDir, { recursive: true, force: true });
          }
        },
      },
    ],
  };

  const download: VortexPlugin = {
    id: 'download',
    name: 'Media Downloader',
    description: 'SSRF-safe video/document downloader backed by yt-dlp when installed.',
    category: 'Download',
    enabledByDefault: true,
    requires: ['yt-dlp'],
    commands: [
      {
        name: 'dl',
        aliases: ['download', 'video'],
        description: 'Download video from a supported HTTP(S) URL via yt-dlp.',
        usage: '.dl <https://...>',
        category: 'Download',
        permission: 'all',
        requires: ['yt-dlp'],
        handler: async (ctx) => {
          if (!ctx.rawArgs) {
            await ctx.reply(`Usage: ${ctx.prefix}dl <url>`);
            return;
          }
          const check = validateExternalHttpUrl(ctx.rawArgs);
          if (!check.ok) {
            await ctx.reply(check.error);
            return;
          }
          if (!ctx.capabilities.ytDlp) {
            await ctx.reply(
              'Downloader requires the "yt-dlp" binary, which is not installed in this runtime. No fake download was simulated.'
            );
            return;
          }
          const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-dl-'));
          try {
            try {
              await withDecryptedCookiesFile(db, ctx.accountId, async (cookiesPath) => {
                await execFileAsync(
                  ctx.capabilities.ytDlp!,
                  [
                    ...buildYtDlpBaseArgs(ctx.capabilities, cookiesPath),
                    '-f',
                    'mp4/best',
                    '--max-filesize',
                    `${ctx.config.maxMb}M`,
                    '-o',
                    path.join(outDir, 'video.%(ext)s'),
                    check.url.toString(),
                  ],
                  { timeout: 120_000 }
                );
              });
            } catch (err) {
              const classified = classifyYtDlpError(err);
              await ctx.reply(`[${classified.category}] ${classified.userMessage}`);
              return;
            }
            const file = fs.readdirSync(outDir)[0];
            if (!file) {
              await ctx.reply('yt-dlp completed without producing a downloaded file.');
              return;
            }
            const buffer = fs.readFileSync(path.join(outDir, file));
            if (buffer.length === 0) {
              await ctx.reply('Downloaded video file is empty.');
              return;
            }
            await ctx.sendMedia({ kind: 'video', buffer, mimeType: 'video/mp4', fileName: file });
          } finally {
            fs.rmSync(outDir, { recursive: true, force: true });
          }
        },
      },
    ],
  };

  const tts: VortexPlugin = {
    id: 'tts',
    name: 'Text-to-Speech',
    description: 'Synthesize voice notes when FFmpeg & network access are available.',
    category: 'Media',
    enabledByDefault: true,
    commands: [
      {
        name: 'tts',
        aliases: ['say', 'speak'],
        description: 'Convert text into a WhatsApp voice note.',
        usage: '.tts [lang:] <text>',
        category: 'Media',
        permission: 'all',
        handler: async (ctx) => {
          const raw = ctx.rawArgs || ctx.quoted?.text || '';
          if (!raw) {
            await ctx.reply(`Usage: ${ctx.prefix}tts <text>`);
            return;
          }
          let lang = ctx.config.ttsLang || 'id';
          let text = raw;
          const colonMatch = raw.match(/^([a-z]{2}):\s*(.+)$/i);
          if (colonMatch) {
            lang = colonMatch[1].toLowerCase();
            text = colonMatch[2];
          }
          const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(text.slice(0, 200))}`;
          const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
          if (!res.ok) {
            await ctx.reply(`TTS upstream returned HTTP ${res.status}.`);
            return;
          }
          const mp3 = Buffer.from(await res.arrayBuffer());
          if (ctx.capabilities.ffmpeg) {
            const ogg = await media.toVoiceNoteOpus(mp3, 'mp3');
            await ctx.sendMedia({ kind: 'audio', buffer: ogg, mimeType: 'audio/ogg; codecs=opus', ptt: true });
          } else {
            await ctx.sendMedia({ kind: 'audio', buffer: mp3, mimeType: 'audio/mpeg' });
          }
        },
      },
    ],
  };

  return [sticker, mediaTools, music, download, tts];
}
