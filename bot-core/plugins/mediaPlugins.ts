import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { VortexPlugin } from '../types.ts';
import type { VortexDatabase } from '../database.ts';
import type { MediaEngine } from '../mediaEngine.ts';
import {
  SongCache,
  downloadDirectLinkAudio,
  fetchLyricsLrclib,
  fetchSongWithFallback,
  fmtTime,
  fmtViews,
  formatNowPlayingCard,
  runYtDlpWithFallback,
  searchYouTubeTracks,
} from '../musicEngine.ts';
import { MAX_SOUND_SECONDS } from '../soundSticker.ts';
import { validateExternalHttpUrl } from '../security.ts';
import { withDecryptedCookiesFile } from './cookiesHelper.ts';
import { classifyYtDlpError } from './ytdlpHelper.ts';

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
  const songCache = new SongCache(path.join(db?.dataDir ?? os.tmpdir(), 'songcache'));
  const maxSongMinutes = Number(process.env.MAX_SONG_MINUTES || 15);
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
        aliases: ['stickersound', 'soundsticker'],
        description: 'Create a native animated WhatsApp sound sticker (protobuf field 134) from a short video.',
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
              `Unsupported media type (${downloaded.kind}). ${ctx.prefix}s+a requires a short video or GIF to create a sound sticker.`
            );
            return;
          }
          const ext = extFromMime(downloaded.mimeType);
          let webp: Buffer;
          try {
            webp = await media.toStickerWebP(downloaded.buffer, {
              inputExt: ext,
              isAnimated: true,
              fps: 15,
              maxDurationSec: MAX_SOUND_SECONDS,
              quality: 60,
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

          let extracted: Awaited<ReturnType<MediaEngine['extractAudioForSoundSticker']>> = null;
          try {
            extracted = await media.extractAudioForSoundSticker(downloaded.buffer, ext, MAX_SOUND_SECONDS);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'unknown FFmpeg error';
            await ctx.sendMedia({ kind: 'sticker', buffer: webp, mimeType: 'image/webp' });
            await ctx.reply(`Stage [audio_opus] failed: ${msg.slice(0, 180)} — sent as a normal sticker.`);
            return;
          }

          if (!extracted) {
            await ctx.sendMedia({ kind: 'sticker', buffer: webp, mimeType: 'image/webp' });
            await ctx.reply('That video has no audio, sending it as a normal sticker.');
            return;
          }

          if (ctx.sendSoundSticker) {
            await ctx.sendSoundSticker({
              sticker: webp,
              audio: extracted.audio,
              seconds: extracted.seconds,
              waveform: extracted.waveform,
            });
            return;
          }

          // Honest non-socket (Preview) behavior: do NOT send two separate messages and claim sound sticker parity.
          await ctx.reply(
            [
              'Sound sticker encoded locally (Preview mode — no live WhatsApp socket).',
              `• Animated WebP: ${webp.length} bytes`,
              `• Embedded Opus (48kHz mono): ${extracted.audio.length} bytes (${extracted.seconds}s)`,
              `• Waveform bars: ${extracted.waveform?.length ?? 0}`,
              'Single-message protobuf field-134 delivery requires a live paired WhatsApp socket.',
            ].join('\n')
          );
        },
      },
      {
        name: 'toimg',
        aliases: ['photo'],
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
        aliases: ['togif', 'mp4'],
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
        aliases: ['steal', 'wm'],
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
        aliases: ['toaudio', 'extract'],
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
        aliases: ['ptt', 'tovoice'],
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
        aliases: ['ytsearch', 'search'],
        description: 'Search YouTube videos (yt-search with yt-dlp flat-playlist fallback, up to 8 results).',
        usage: '.yts <query>',
        category: 'Music',
        permission: 'all',
        handler: async (ctx) => {
          if (!ctx.rawArgs) {
            await ctx.reply(`Usage: ${ctx.prefix}yts <search query>`);
            return;
          }
          const hits = await withDecryptedCookiesFile(db, ctx.accountId, (cookiesPath) =>
            searchYouTubeTracks(ctx.capabilities, cookiesPath, ctx.rawArgs, 8)
          );
          if (hits.length === 0) {
            await ctx.reply(`No YouTube results found for "${ctx.rawArgs}".`);
            return;
          }
          const lines = hits.map(
            (v, i) =>
              `${i + 1}. *${v.title}*\n   ${[v.author, v.seconds ? fmtTime(v.seconds) : '', v.views ? `${fmtViews(v.views)} views` : ''].filter(Boolean).join(' · ')}\n   ${v.url}`
          );
          await ctx.reply(lines.join('\n\n'));
        },
      },
      {
        name: 'lyrics',
        aliases: ['lyric', 'ly'],
        description: 'Fetch lyrics from lrclib.net (freeform song/artist query).',
        usage: '.lyrics <song or artist - title>',
        category: 'Music',
        permission: 'all',
        handler: async (ctx) => {
          const query = ctx.rawArgs.trim() || ctx.quoted?.text?.trim() || '';
          if (!query) {
            await ctx.reply(`Usage: ${ctx.prefix}lyrics <song name or artist - title>`);
            return;
          }
          const hit = await fetchLyricsLrclib(query, ctx.config.botName);
          if (!hit) {
            await ctx.reply(`No lyrics found for "${query}".`);
            return;
          }
          const header = `*${hit.trackName}* — ${hit.artistName}${hit.albumName ? `\n_${hit.albumName}_` : ''}`;
          await ctx.reply(`${header}\n\n${hit.plainLyrics.slice(0, 3500)}`);
        },
      },
      {
        name: 'play',
        aliases: ['playdoc', 'audio', 'song', 'music', 'p', 'songdoc', 'pdoc', 'mp3', 'yta'],
        description: 'Search/download audio via YouTube multi-client fallback, LRU cache, alternate uploads, and SoundCloud fallback.',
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
          const asDoc = ctx.command === 'playdoc' || ctx.command === 'songdoc' || ctx.command === 'pdoc';
          const isDirectUrl = /^https?:\/\//i.test(ctx.rawArgs.trim());
          if (isDirectUrl) {
            const check = validateExternalHttpUrl(ctx.rawArgs.trim());
            if (!check.ok) {
              await ctx.reply(check.error);
              return;
            }
          }

          let songFile: string | null = null;
          let cacheHit = false;
          try {
            const effectiveMaxMb = ctx.config.unlimitedMedia !== false ? 0 : ctx.config.maxMb;
            const effectiveMaxMinutes = ctx.config.unlimitedMedia !== false ? 0 : maxSongMinutes;
            const result = await withDecryptedCookiesFile(db, ctx.accountId, async (cookiesPath) => {
              if (isDirectUrl) {
                return downloadDirectLinkAudio({
                  caps: ctx.capabilities,
                  cookiesPath,
                  cache: songCache,
                  url: ctx.rawArgs.trim(),
                  maxMb: effectiveMaxMb,
                  maxSongMinutes: effectiveMaxMinutes,
                });
              }

              const hits = await searchYouTubeTracks(ctx.capabilities, cookiesPath, ctx.rawArgs, 8);
              const track = hits[0] ?? null;
              if (track) {
                await ctx.reply(formatNowPlayingCard(track, ctx.prefix));
              }
              return fetchSongWithFallback({
                caps: ctx.capabilities,
                cookiesPath,
                cache: songCache,
                query: ctx.rawArgs,
                track,
                alternates: hits.slice(1),
                maxMb: effectiveMaxMb,
                maxSongMinutes: effectiveMaxMinutes,
                prefix: ctx.prefix,
              });
            });

            songFile = result.file;
            cacheHit = result.cacheHit;
            const buffer = fs.readFileSync(result.file);
            if (buffer.length === 0) {
              await ctx.reply('Audio download produced an empty file.');
              return;
            }
            const safeTitle = (result.title || 'audio').replace(/[^\w\- ]+/g, '').trim().slice(0, 80) || 'audio';
            await ctx.sendMedia({
              kind: asDoc ? 'document' : 'audio',
              buffer,
              mimeType: 'audio/mpeg',
              fileName: `${safeTitle}.mp3`,
              caption: result.source === 'SoundCloud' ? `Source: SoundCloud fallback — ${result.title}` : undefined,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (/failed verification|couldn't find that exact track on soundcloud/i.test(msg)) {
              await ctx.reply(msg);
              return;
            }
            const classified = classifyYtDlpError(err, { prefix: ctx.prefix, query: ctx.rawArgs });
            await ctx.reply(`[${classified.category}] ${classified.userMessage}`);
          } finally {
            if (songFile && !cacheHit && !songFile.startsWith(songCache.dir)) {
              fs.promises.unlink(songFile).catch(() => undefined);
            }
          }
        },
      },
    ],
  };

  const download: VortexPlugin = {
    id: 'download',
    name: 'Media Downloader',
    description: 'SSRF-safe video/document downloader with multi-attempt yt-dlp fallback chain.',
    category: 'Download',
    enabledByDefault: true,
    requires: ['yt-dlp'],
    commands: [
      {
        name: 'dl',
        aliases: [
          'download',
          'video',
          'yt',
          'ytv',
          'tiktok',
          'tt',
          'ig',
          'insta',
          'fb',
          'twitter',
          'x',
          'reddit',
          'pin',
          'pinterest',
        ],
        description: 'Download video from a supported HTTP(S) URL via yt-dlp multi-attempt fallback.',
        usage: '.dl <https://...>',
        category: 'Download',
        permission: 'all',
        requires: ['yt-dlp'],
        handler: async (ctx) => {
          if (!ctx.rawArgs) {
            await ctx.reply(`Usage: ${ctx.prefix}${ctx.command} <url>`);
            return;
          }
          const check = validateExternalHttpUrl(ctx.rawArgs);
          if (!check.ok) {
            await ctx.reply(`[RESOLVER] ${check.error}`);
            return;
          }
          if (!ctx.capabilities.ytDlp) {
            await ctx.reply(
              '[RESOLVER] Downloader requires the "yt-dlp" binary, which is not installed in this runtime. No fake download was simulated.'
            );
            return;
          }
          const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-agent-dl-'));
          try {
            const dlArgs = [
              '-f',
              'bv*[ext=mp4]+ba[ext=m4a]/mp4/best',
              '--merge-output-format',
              'mp4',
              '--continue',
              '--part',
              ...(ctx.config.unlimitedMedia !== false ? [] : ['--max-filesize', `${ctx.config.maxMb}M`]),
              '-o',
              path.join(outDir, 'video.%(ext)s'),
              check.url.toString(),
            ];
            try {
              await withDecryptedCookiesFile(db, ctx.accountId, async (cookiesPath) => {
                await runYtDlpWithFallback(
                  ctx.capabilities,
                  dlArgs,
                  cookiesPath,
                  { rungTimeoutMs: 240_000 }
                );
              });
            } catch (err) {
              const classified = classifyYtDlpError(err);
              const stage =
                /unsupported|not a valid|unavailable|private|removed|404/i.test(classified.userMessage)
                  ? 'RESOLVER'
                  : 'DOWNLOAD';
              await ctx.reply(`[${stage}:${classified.category}] ${classified.userMessage}`);
              return;
            }
            const files = fs.readdirSync(outDir).filter((f) => !f.endsWith('.part') && !f.endsWith('.ytdl'));
            const file = files[0];
            if (!file) {
              await ctx.reply('[VALIDATION] yt-dlp completed without producing a finalized media file.');
              return;
            }
            const filePath = path.join(outDir, file);
            const stat = fs.statSync(filePath);
            if (!stat.isFile() || stat.size === 0) {
              await ctx.reply('[VALIDATION] Downloaded video file is empty or invalid (0 bytes).');
              return;
            }
            try {
              const buffer = fs.readFileSync(filePath);
              await ctx.sendMedia({ kind: 'video', buffer, mimeType: 'video/mp4', fileName: file });
            } catch (sendErr) {
              const msg = sendErr instanceof Error ? sendErr.message : String(sendErr);
              await ctx.reply(`[SEND] Media downloaded (${Math.round(stat.size / 1024)} KB) but failed to deliver: ${msg}`);
            }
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
