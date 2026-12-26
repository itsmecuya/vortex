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
import {
  classifyPublicFetchError,
  createAccountMediaTempDir,
  deliverInstagramCarouselItems,
  deliverLocalPhotoItems,
  detectMediaFileSignature,
  detectMediaSignature,
  ensurePlayableWhatsAppMp4,
  fetchValidatedImage,
  parseDlCommandInput,
  resolveCanonicalRedirectUrl,
  resolveGalleryDlInvocation,
  resolveInstagramMediaItems,
  resolveInstagramMediaViaYtDlp,
  resolveMediaSourceType,
  resolveTikTokPhotoCarousel,
  resolveTikTokPhotosViaGalleryDl,
  sendCarouselGradually,
} from '../mediaPipeline.ts';
import { cleanupPartialArtifacts } from '../mediaExecEngine.ts';
import { sanitizeErrorMessage } from '../logger.ts';

function extFromMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('avif')) return 'avif';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('quicktime') || lower.includes('mov')) return 'mov';
  if (lower.includes('matroska') || lower.includes('mkv')) return 'mkv';
  if (lower.includes('audio/mp4') || lower.includes('m4a')) return 'm4a';
  if (lower.includes('mp4')) return 'mp4';
  if (lower.includes('ogg') || lower.includes('opus')) return 'ogg';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  if (lower.includes('flac')) return 'flac';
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
        description: 'Create a native animated WhatsApp sound sticker (protobuf field 134) from a short video or URL.',
        usage: 'Reply to video with .s+a or send .s+a <url>',
        category: 'Sticker',
        permission: 'all',
        requires: ['ffmpeg'],
        handler: async (ctx) => {
          let downloaded = null;
          let urlTempDir: string | null = null;
          try {
            downloaded = (await ctx.downloadMedia('current')) ?? (await ctx.downloadMedia('quoted'));
          } catch (err) {
            await ctx.reply(`Cannot download media for ${ctx.prefix}s+a: ${err instanceof Error ? err.message : 'Download failed.'}`);
            return;
          }

          if (!downloaded && ctx.rawArgs && ctx.rawArgs.trim()) {
            const candidateRaw = ctx.rawArgs.trim().split(/\s+/)[0];
            const urlCheck = validateExternalHttpUrl(candidateRaw);
            if (!urlCheck.ok) {
              await ctx.reply(`[RESOLVER] Invalid URL for ${ctx.prefix}s+a: ${urlCheck.error}`);
              return;
            }
            let targetUrl = urlCheck.url.toString();
            let sourceInfo = resolveMediaSourceType(targetUrl);
            if (sourceInfo.isShortTikTok) {
              try {
                targetUrl = await resolveCanonicalRedirectUrl(targetUrl);
                sourceInfo = resolveMediaSourceType(targetUrl);
              } catch (redirectErr) {
                await ctx.reply(`[RESOLVER:NETWORK_ERROR] Failed to resolve short TikTok URL: ${sanitizeErrorMessage(redirectErr)}`);
                return;
              }
            }
            if (sourceInfo.isTikTokPhoto || sourceInfo.type === 'IMAGE' || sourceInfo.type === 'CAROUSEL') {
              await ctx.reply(
                `[RESOLVER:UNSUPPORTED_FORMAT] ${ctx.prefix}s+a requires a video or GIF with audio, not a photo/carousel post. Use ${ctx.prefix}dl for images.`
              );
              return;
            }
            if (!ctx.capabilities.ytDlp) {
              await ctx.reply(
                `[RESOLVER:ENOENT] URL mode for ${ctx.prefix}s+a requires yt-dlp, which is not available on this runtime.`
              );
              return;
            }
            urlTempDir = createAccountMediaTempDir(ctx.accountId, 'sa');
            try {
              const dlArgs = [
                '-f',
                'bv*[vcodec^=avc1][ext=mp4]+ba[ext=m4a]/bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/best',
                '--merge-output-format',
                'mp4',
                '--no-playlist',
                '--max-filesize',
                `${Math.min(ctx.config.maxMb || 60, 60)}M`,
                '-o',
                path.join(urlTempDir, 'sa-input.%(ext)s'),
                targetUrl,
              ];
              try {
                await runYtDlpWithFallback(ctx.capabilities, dlArgs, null, { rungTimeoutMs: 120_000 });
              } catch (dlErr) {
                const classified = classifyYtDlpError(dlErr, { prefix: ctx.prefix });
                const stage = /BOT_VERIFICATION|LOGIN_REQUIRED|PRIVATE_VIDEO|UNAVAILABLE|UNSUPPORTED_FORMAT/.test(classified.category)
                  ? 'RESOLVER'
                  : 'DOWNLOAD';
                await ctx.reply(`[${stage}:${classified.category}] ${classified.userMessage}`);
                return;
              }
              cleanupPartialArtifacts(urlTempDir);
              const files = fs.readdirSync(urlTempDir).filter((f) => !f.endsWith('.part') && !f.endsWith('.ytdl') && !f.endsWith('.tmp'));
              const rawFile = files[0];
              if (!rawFile) {
                await ctx.reply('[VALIDATION:CORRUPT_MEDIA] yt-dlp finished without producing a media file.');
                return;
              }
              const rawPath = path.join(urlTempDir, rawFile);
              const verified = await ensurePlayableWhatsAppMp4(ctx.capabilities, rawPath, urlTempDir, { timeoutMs: 90_000 });
              if (!verified.ok) {
                await ctx.reply(`[VALIDATION:CORRUPT_MEDIA] ${verified.error ?? 'Downloaded video is corrupted or unreadable.'}`);
                return;
              }
              if (verified.probe && !verified.probe.hasAudio) {
                await ctx.reply('[VALIDATION:NO_AUDIO] Source video has no audio track — sound sticker requires audio.');
                return;
              }
              const buffer = fs.readFileSync(verified.filePath);
              downloaded = { kind: 'VIDEO' as const, buffer, mimeType: verified.mimeType };
            } finally {
              if (urlTempDir) {
                fs.rmSync(urlTempDir, { recursive: true, force: true });
                urlTempDir = null;
              }
            }
          }

          if (!downloaded) {
            if (urlTempDir) {
              fs.rmSync(urlTempDir, { recursive: true, force: true });
            }
            if (ctx.quoted) {
              await ctx.reply(
                `The quoted message (${ctx.quoted.kind}) is not a video or GIF. Reply to a short video or GIF with ${ctx.prefix}s+a (or pass a video URL).`
              );
              return;
            }
            await ctx.reply(`Reply to a short video or GIF with ${ctx.prefix}s+a (or send one with caption ${ctx.prefix}s+a, or pass ${ctx.prefix}s+a <video URL>).`);
            return;
          }
          try {
          if (downloaded.kind !== 'VIDEO' && downloaded.kind !== 'GIF') {
            await ctx.reply(
              `Unsupported media type (${downloaded.kind}). ${ctx.prefix}s+a requires a short video or GIF to create a sound sticker.`
            );
            return;
          }
          if (!downloaded.buffer || downloaded.buffer.length === 0) {
            await ctx.reply('[VALIDATION:CORRUPT_MEDIA] Source video/GIF buffer is empty.');
            return;
          }
          const detectedSig = detectMediaSignature(downloaded.buffer);
          const ext = detectedSig.valid ? detectedSig.ext : extFromMime(downloaded.mimeType);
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
          const webpSig = detectMediaSignature(webp);
          if (!webp || webp.length === 0 || !webpSig.valid || webpSig.mimeType !== 'image/webp') {
            await ctx.reply('Stage [sticker_webp] failed: generated WebP output is empty or invalid.');
            return;
          }

          let extracted: Awaited<ReturnType<MediaEngine['extractAudioForSoundSticker']>> = null;
          try {
            extracted = await media.extractAudioForSoundSticker(
              downloaded.buffer,
              ext,
              MAX_SOUND_SECONDS,
              ctx.accountId
            );
          } catch (err) {
            const msg = sanitizeErrorMessage(err);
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
            try {
              await ctx.sendSoundSticker({
                sticker: webp,
                audio: extracted.audio,
                seconds: extracted.seconds,
                waveform: extracted.waveform,
              });
            } catch (sendErr) {
              await ctx.reply(`[SEND] Sound sticker failed to deliver: ${sanitizeErrorMessage(sendErr)}`);
            }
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
          } finally {
            if (urlTempDir) {
              fs.rmSync(urlTempDir, { recursive: true, force: true });
            }
          }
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
        description: 'Download video or carousel media from a supported HTTP(S) URL.',
        usage: '.dl <https://...> [--slide=N]',
        category: 'Download',
        permission: 'all',
        requires: ['yt-dlp'],
        handler: async (ctx) => {
          if (!ctx.rawArgs) {
            await ctx.reply(`Usage: ${ctx.prefix}${ctx.command} <url> [--slide=N]`);
            return;
          }
          const dlInput = parseDlCommandInput(ctx.rawArgs);
          const check = validateExternalHttpUrl(dlInput.url);
          if (!check.ok) {
            await ctx.reply(`[RESOLVER] ${check.error}`);
            return;
          }
          let urlStr = check.url.toString();
          let sourceInfo = resolveMediaSourceType(urlStr);

          // 0. Resolve short TikTok URLs (vt.tiktok.com / vm.tiktok.com / /t/...) BEFORE routing
          //    so /photo/ slides never hit yt-dlp with "Unsupported URL".
          if (sourceInfo.isShortTikTok) {
            try {
              urlStr = await resolveCanonicalRedirectUrl(urlStr);
              sourceInfo = resolveMediaSourceType(urlStr);
            } catch (redirectErr) {
              await ctx.reply(
                `[RESOLVER:NETWORK_ERROR] Failed to resolve short TikTok URL: ${sanitizeErrorMessage(redirectErr)}`
              );
              return;
            }
          }

          // 1. TikTok Photo Mode (/photo/) — resolve public slides, optional gallery-dl fallback, never force FFmpeg video/audio
          if (sourceInfo.isTikTokPhoto) {
            const resolved = await resolveTikTokPhotoCarousel(urlStr);
            if (resolved.ok) {
              const total = resolved.items.length;
              let acknowledged = 0;
              const summary = await sendCarouselGradually(resolved.items, async (img) => {
                const sendRes = await ctx.sendMedia({
                  kind: 'image',
                  buffer: img.buffer,
                  mimeType: img.mimeType,
                  fileName: img.fileName,
                });
                if (!sendRes || sendRes.confirmed !== true || !sendRes.messageId) {
                  throw new Error(sendRes?.error || 'WhatsApp did not acknowledge image delivery.');
                }
                acknowledged += 1;
              });
              if (summary.sent === 0) {
                await ctx.reply(
                  `[DOWNLOAD:UNAVAILABLE] Failed to deliver TikTok photo slides (0/${total} sent, ${summary.failed} failed): ${summary.errors[0] ?? 'no valid image bytes'}`
                );
              } else if (summary.failed > 0) {
                await ctx.reply(
                  `Sent ${summary.sent}/${total} TikTok photo(s) (${acknowledged} acknowledged). ${summary.failed} failed: ${summary.errors.slice(0, 3).join('; ')}`
                );
              } else if (total > 1) {
                await ctx.reply(
                  `Sent ${summary.sent}/${total} TikTok photo(s) (${acknowledged} acknowledged, 0 failed).`
                );
              }
              return;
            }

            // Priority 3: Optional external gallery-dl fallback ONLY when UNAVAILABLE and installed on host
            if (resolved.errorCode === 'UNAVAILABLE') {
              const gdlInv = resolveGalleryDlInvocation();
              if (gdlInv.ok) {
                const ttTempDir = createAccountMediaTempDir(ctx.accountId, 'tt-photo');
                try {
                  const gdlRes = await resolveTikTokPhotosViaGalleryDl(urlStr, ttTempDir, { invocation: gdlInv });
                  if (gdlRes.ok) {
                    const delivery = await deliverLocalPhotoItems(gdlRes.items, {
                      sendMedia: (payload) => ctx.sendMedia(payload),
                    });
                    const rejectedNote =
                      gdlRes.rejectedFiles.length > 0 ? ` (${gdlRes.rejectedFiles.length} invalid file(s) skipped)` : '';
                    if (delivery.sent === 0) {
                      await ctx.reply(
                        `[DOWNLOAD:UNAVAILABLE] Failed to deliver TikTok photo slides (0/${delivery.total} sent, ${delivery.failed} failed): ${delivery.errors[0] ?? 'no valid image bytes'}`
                      );
                    } else if (delivery.failed > 0) {
                      await ctx.reply(
                        `Sent ${delivery.sent}/${delivery.total} TikTok photo(s) (${delivery.acknowledged} acknowledged). ${delivery.failed} failed${rejectedNote}: ${delivery.errors.slice(0, 3).join('; ')}`
                      );
                    } else {
                      await ctx.reply(
                        `Sent ${delivery.sent}/${delivery.total} TikTok photo(s) (${delivery.acknowledged} acknowledged, 0 failed)${rejectedNote}.`
                      );
                    }
                    return;
                  }
                  await ctx.reply(
                    `[RESOLVER:${gdlRes.errorCode ?? 'UNAVAILABLE'}] ${gdlRes.errorMessage ?? 'TikTok photo post is not publicly accessible.'}`
                  );
                  return;
                } finally {
                  fs.rmSync(ttTempDir, { recursive: true, force: true });
                }
              }
              await ctx.reply(
                `[RESOLVER:UNAVAILABLE] ${resolved.errorMessage ?? 'TikTok photo post is not publicly accessible.'} Optional fallback "gallery-dl" is not installed on this runtime.`
              );
              return;
            }

            await ctx.reply(
              `[RESOLVER:${resolved.errorCode ?? 'UNAVAILABLE'}] ${resolved.errorMessage ?? 'TikTok photo post is not publicly accessible.'}`
            );
            return;
          }

          // 2. Instagram Photo / Carousel (/p/...) — sends ALL slides by default (never filtered by URL ?img_index=).
          //    Single-slide selection only activates when explicitly passed (e.g. `--slide=3`, `--index=3`, or trailing `3`).
          if (sourceInfo.isInstagramPost) {
            if (dlInput.invalidSlideIndex) {
              await ctx.reply('[RESOLVER:INDEX_OUT_OF_RANGE] Invalid slide selection; use a positive integer (e.g., --slide=3).');
              return;
            }
            const explicitIndex = dlInput.explicitSlideIndex;
            let igResolved = await resolveInstagramMediaItems(urlStr, explicitIndex);
            // Instagram's public HTML SPA shell often omits carousel JSON; fall back to anonymous
            // yt-dlp metadata extraction (no cookies, no login/CAPTCHA bypass) before giving up.
            if (!igResolved.ok && igResolved.errorCode === 'UNAVAILABLE' && ctx.capabilities.ytDlp) {
              igResolved = await resolveInstagramMediaViaYtDlp(ctx.capabilities, urlStr, explicitIndex);
            }
            if (igResolved.ok) {
              const delivery = await deliverInstagramCarouselItems(igResolved.items, {
                accountId: ctx.accountId,
                capabilities: ctx.capabilities,
                maxVideoBytes: ctx.config.unlimitedMedia !== false ? 100 * 1024 * 1024 : ctx.config.maxMb * 1024 * 1024,
                sendMedia: (payload) => ctx.sendMedia(payload),
              });
              if (delivery.sent === 0) {
                await ctx.reply(
                  `[DOWNLOAD:UNAVAILABLE] Failed to deliver Instagram media (0/${delivery.total} sent, ${delivery.failed} failed): ${delivery.errors[0] ?? 'no valid media bytes'}`
                );
              } else if (delivery.failed > 0) {
                await ctx.reply(
                  `Sent ${delivery.sent}/${delivery.total} Instagram item(s) (${delivery.acknowledged} acknowledged). ${delivery.failed} failed: ${delivery.errors.slice(0, 3).join('; ')}`
                );
              } else if (delivery.total > 1) {
                await ctx.reply(
                  `Sent ${delivery.sent}/${delivery.total} Instagram item(s) (${delivery.acknowledged} acknowledged, 0 failed).`
                );
              }
              return;
            }
            if (
              igResolved.errorCode === 'INDEX_OUT_OF_RANGE' ||
              igResolved.errorCode === 'BOT_VERIFICATION' ||
              igResolved.errorCode === 'PRIVATE_VIDEO' ||
              igResolved.errorCode === 'LOGIN_REQUIRED' ||
              igResolved.errorCode === 'RATE_LIMITED' ||
              !ctx.capabilities.ytDlp
            ) {
              await ctx.reply(`[RESOLVER:${igResolved.errorCode ?? 'UNAVAILABLE'}] ${igResolved.errorMessage ?? 'Instagram post is unavailable anonymously.'}`);
              return;
            }
            // Otherwise fall through to yt-dlp for public video posts
          }

          // 3. Direct public image/GIF URLs — validate magic bytes and send directly (never FFmpeg video)
          if (sourceInfo.platform === 'other' && (sourceInfo.type === 'IMAGE' || sourceInfo.type === 'GIF')) {
            try {
              const img = await fetchValidatedImage(urlStr, {
                maxBytes: ctx.config.unlimitedMedia !== false ? 25 * 1024 * 1024 : Math.min(ctx.config.maxMb, 25) * 1024 * 1024,
              });
              const sendRes = await ctx.sendMedia({
                kind: 'image',
                buffer: img.buffer,
                mimeType: img.mimeType,
                fileName: `media.${img.ext}`,
              });
              if (sendRes && sendRes.confirmed === false) {
                await ctx.reply(
                  `[SEND] Image downloaded but WhatsApp did not confirm delivery: ${sendRes.error ?? 'missing acknowledgement ID.'}`
                );
              }
            } catch (imgErr) {
              const classified = classifyPublicFetchError(imgErr);
              const isCorrupt = /not a valid image/i.test(classified.message);
              const code = isCorrupt ? 'CORRUPT_MEDIA' : classified.errorCode;
              const stage = isCorrupt ? 'VALIDATION' : code === 'NETWORK_ERROR' ? 'DOWNLOAD' : 'RESOLVER';
              await ctx.reply(`[${stage}:${code}] ${classified.message}`);
            }
            return;
          }

          if (!ctx.capabilities.ytDlp) {
            await ctx.reply(
              '[RESOLVER] Downloader requires the "yt-dlp" binary, which is not installed in this runtime. No fake download was simulated.'
            );
            return;
          }
          const outDir = createAccountMediaTempDir(ctx.accountId, 'dl');
          try {
            const dlArgs = [
              '-f',
              'bv*[vcodec^=avc1][ext=mp4]+ba[ext=m4a]/bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/best',
              '--merge-output-format',
              'mp4',
              '--continue',
              '--part',
              ...(ctx.config.unlimitedMedia !== false ? [] : ['--max-filesize', `${ctx.config.maxMb}M`]),
              '-o',
              path.join(outDir, 'video.%(ext)s'),
              urlStr,
            ];
            try {
              await withDecryptedCookiesFile(db, ctx.accountId, async (cookiesPath) => {
                // Never pass cookies on YouTube bot-check/login walls when user wants anonymous safety;
                // existing behavior preserved for non-photo video downloads.
                await runYtDlpWithFallback(
                  ctx.capabilities,
                  dlArgs,
                  sourceInfo.isYouTube ? null : cookiesPath,
                  { rungTimeoutMs: 240_000 }
                );
              });
            } catch (err) {
              const classified = classifyYtDlpError(err, { prefix: ctx.prefix });
              const stage =
                /BOT_VERIFICATION|LOGIN_REQUIRED|PRIVATE_VIDEO|RATE_LIMITED|UNSUPPORTED_FORMAT|UNAVAILABLE/.test(classified.category)
                  ? 'RESOLVER'
                  : classified.category === 'FFMPEG_ERROR'
                    ? 'CONVERSION'
                    : 'DOWNLOAD';
              await ctx.reply(`[${stage}:${classified.category}] ${classified.userMessage}`);
              return;
            }
            cleanupPartialArtifacts(outDir);
            const files = fs.readdirSync(outDir).filter((f) => !f.endsWith('.part') && !f.endsWith('.ytdl') && !f.endsWith('.tmp'));
            const file = files[0];
            if (!file) {
              await ctx.reply('[VALIDATION:CORRUPT_MEDIA] yt-dlp completed without producing a finalized media file.');
              return;
            }
            const filePath = path.join(outDir, file);
            const sig = detectMediaFileSignature(filePath);
            if (sig.valid && sig.kind === 'IMAGE') {
              const buffer = fs.readFileSync(filePath);
              const sendRes = await ctx.sendMedia({ kind: 'image', buffer, mimeType: sig.mimeType, fileName: file });
              if (sendRes && sendRes.confirmed === false) {
                await ctx.reply(`[SEND] Image downloaded but WhatsApp did not confirm delivery: ${sendRes.error ?? 'missing acknowledgement ID.'}`);
              }
              return;
            }

            // Validate container, codecs, faststart moov atom & repair if needed before WhatsApp send
            const playable = await ensurePlayableWhatsAppMp4(ctx.capabilities, filePath, outDir, { timeoutMs: 120_000 });
            if (!playable.ok) {
              await ctx.reply(
                `[VALIDATION:CORRUPT_MEDIA] ${playable.error ?? 'Downloaded video failed integrity verification and was not sent.'}`
              );
              return;
            }
            try {
              const buffer = fs.readFileSync(playable.filePath);
              const sendRes = await ctx.sendMedia({
                kind: 'video',
                buffer,
                mimeType: playable.mimeType,
                fileName: path.basename(playable.filePath),
              });
              if (sendRes && sendRes.confirmed === false) {
                await ctx.reply(
                  `[SEND] Media downloaded (${Math.round(playable.sizeBytes / 1024)} KB) but WhatsApp did not confirm delivery: ${sendRes.error ?? 'missing acknowledgement ID.'}`
                );
              }
            } catch (sendErr) {
              const msg = sendErr instanceof Error ? sendErr.message : String(sendErr);
              await ctx.reply(`[SEND] Media downloaded (${Math.round(playable.sizeBytes / 1024)} KB) but failed to deliver: ${msg}`);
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
