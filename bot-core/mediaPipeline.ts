/**
 * Shared Media Type Resolver, Signature Validator, WhatsApp MP4 Integrity Checker,
 * and Public Photo/Carousel Resolvers (TikTok Photo Mode & Instagram Photo/Carousel).
 *
 * Strict invariants:
 * - Zero cookies, zero login, zero CAPTCHA/bot-verification bypass, zero proxy evasion.
 * - All executable invocations route strictly through mediaExecEngine.ts (runMediaCommand).
 * - All remote HTTP(S) fetches enforce SSRF validation on every redirect hop.
 * - Never claims success on empty, corrupt, unplayable, or inaccessible media.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BotPlatformCapabilities } from './types.ts';
import { validateExternalHttpUrl } from './security.ts';
import { cleanupPartialArtifacts, ensureWritableTempDir, runMediaCommand, verifyMediaFile } from './mediaExecEngine.ts';
import { sanitizeErrorMessage } from './logger.ts';

export type ResolvedMediaType = 'IMAGE' | 'VIDEO' | 'AUDIO' | 'GIF' | 'CAROUSEL' | 'UNKNOWN';
export type MediaPlatform = 'tiktok' | 'instagram' | 'youtube' | 'other';

export interface MediaSourceClassification {
  platform: MediaPlatform;
  type: ResolvedMediaType;
  imgIndex: number | null;
  invalidImgIndex: boolean;
  isShortTikTok: boolean;
  isTikTokPhoto: boolean;
  isInstagramPost: boolean;
  isInstagramReel: boolean;
  isYouTube: boolean;
}

export interface MediaSignatureResult {
  valid: boolean;
  kind: ResolvedMediaType;
  mimeType: string;
  ext: string;
}

export interface VideoProbeInfo {
  formatName: string;
  durationSec: number;
  sizeBytes: number;
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodec: string | null;
  videoProfile: string | null;
  audioCodec: string | null;
  audioSampleRate: number;
  audioChannels: number;
  pixFmt: string | null;
  width: number;
  height: number;
}

export interface PlayableMp4Result {
  ok: boolean;
  filePath: string;
  mimeType: 'video/mp4';
  sizeBytes: number;
  durationSec: number;
  action: 'original' | 'remux_faststart' | 'transcode_h264_aac';
  probe: VideoProbeInfo | null;
  error?: string;
}

export interface ResolvedCarouselItem {
  index: number; // 1-based
  url: string;
  kind: 'IMAGE' | 'VIDEO';
}

export interface CarouselResolutionResult {
  ok: boolean;
  platform: 'tiktok' | 'instagram';
  type: 'IMAGE' | 'CAROUSEL' | 'VIDEO';
  items: ResolvedCarouselItem[];
  totalAvailable: number;
  requestedIndex: number | null;
  errorCode?: 'LOGIN_REQUIRED' | 'BOT_VERIFICATION' | 'PRIVATE_VIDEO' | 'UNAVAILABLE' | 'UNSUPPORTED_FORMAT' | 'NETWORK_ERROR' | 'INDEX_OUT_OF_RANGE';
  errorMessage?: string;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const DEFAULT_PUBLIC_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/**
 * Classifies a URL into platform + expected media type without blindly assuming every URL is video.
 */
export function resolveMediaSourceType(rawUrl: string): MediaSourceClassification {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      platform: 'other',
      type: 'UNKNOWN',
      imgIndex: null,
      invalidImgIndex: false,
      isShortTikTok: false,
      isTikTokPhoto: false,
      isInstagramPost: false,
      isInstagramReel: false,
      isYouTube: false,
    };
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();
  const rawIdx = parsed.searchParams.get('img_index');
  let imgIndex: number | null = null;
  let invalidImgIndex = false;
  if (rawIdx !== null && rawIdx.trim() !== '') {
    if (/^\d+$/.test(rawIdx.trim()) && Number(rawIdx.trim()) >= 1) {
      imgIndex = Number(rawIdx.trim());
    } else {
      invalidImgIndex = true;
    }
  }

  if (/(^|\.)tiktok\.com$/i.test(host)) {
    const isShortTikTok =
      host === 'vt.tiktok.com' ||
      host === 'vm.tiktok.com' ||
      /^\/t\/[a-z0-9_-]+/i.test(pathname);
    const isTikTokPhoto = /\/photo\/\d+/i.test(pathname);
    return {
      platform: 'tiktok',
      type: isTikTokPhoto ? 'CAROUSEL' : /\/video\/\d+/i.test(pathname) ? 'VIDEO' : 'UNKNOWN',
      imgIndex: null,
      invalidImgIndex: false,
      isShortTikTok,
      isTikTokPhoto,
      isInstagramPost: false,
      isInstagramReel: false,
      isYouTube: false,
    };
  }

  if (/(^|\.)instagram\.com$/i.test(host) || /(^|\.)instagr\.am$/i.test(host)) {
    const isInstagramReel = /\/(reel|reels)\//i.test(pathname);
    const isInstagramPost = /\/p\//i.test(pathname);
    return {
      platform: 'instagram',
      type: isInstagramReel ? 'VIDEO' : isInstagramPost ? (imgIndex ? 'IMAGE' : 'CAROUSEL') : 'UNKNOWN',
      imgIndex,
      invalidImgIndex,
      isShortTikTok: false,
      isTikTokPhoto: false,
      isInstagramPost,
      isInstagramReel,
      isYouTube: false,
    };
  }

  if (/(^|\.)youtube\.com$/i.test(host) || host === 'youtu.be' || host === 'music.youtube.com') {
    return {
      platform: 'youtube',
      type: 'VIDEO',
      imgIndex: null,
      invalidImgIndex: false,
      isShortTikTok: false,
      isTikTokPhoto: false,
      isInstagramPost: false,
      isInstagramReel: false,
      isYouTube: true,
    };
  }

  if (/\.(jpe?g|png|webp|avif)$/i.test(pathname)) {
    return {
      platform: 'other',
      type: 'IMAGE',
      imgIndex: null,
      invalidImgIndex: false,
      isShortTikTok: false,
      isTikTokPhoto: false,
      isInstagramPost: false,
      isInstagramReel: false,
      isYouTube: false,
    };
  }
  if (/\.gif$/i.test(pathname)) {
    return {
      platform: 'other',
      type: 'GIF',
      imgIndex: null,
      invalidImgIndex: false,
      isShortTikTok: false,
      isTikTokPhoto: false,
      isInstagramPost: false,
      isInstagramReel: false,
      isYouTube: false,
    };
  }
  if (/\.(mp3|m4a|ogg|opus|wav|flac)$/i.test(pathname)) {
    return {
      platform: 'other',
      type: 'AUDIO',
      imgIndex: null,
      invalidImgIndex: false,
      isShortTikTok: false,
      isTikTokPhoto: false,
      isInstagramPost: false,
      isInstagramReel: false,
      isYouTube: false,
    };
  }
  if (/\.(mp4|mov|webm|mkv)$/i.test(pathname)) {
    return {
      platform: 'other',
      type: 'VIDEO',
      imgIndex: null,
      invalidImgIndex: false,
      isShortTikTok: false,
      isTikTokPhoto: false,
      isInstagramPost: false,
      isInstagramReel: false,
      isYouTube: false,
    };
  }

  return {
    platform: 'other',
    type: 'UNKNOWN',
    imgIndex,
    invalidImgIndex,
    isShortTikTok: false,
    isTikTokPhoto: false,
    isInstagramPost: false,
    isInstagramReel: false,
    isYouTube: false,
  };
}

/**
 * Resolves HTTP redirects for short URLs (e.g., vt.tiktok.com/ZStdSuNj3/ -> /photo/...)
 * strictly checking SSRF on every hop and aborting before downloading response bodies.
 * Never sends cookies or bypasses platform protections.
 */
export async function resolveCanonicalRedirectUrl(
  rawUrl: string,
  opts?: { maxHops?: number; timeoutMs?: number; fetchImpl?: FetchLike }
): Promise<string> {
  const maxHops = Math.max(1, Math.min(8, opts?.maxHops ?? 5));
  const timeoutMs = Math.max(1000, Math.min(20_000, opts?.timeoutMs ?? 10_000));
  const fetchFn: FetchLike = opts?.fetchImpl ?? ((u, init) => fetch(u, init));
  let currentUrl = rawUrl.trim();

  for (let hop = 0; hop < maxHops; hop += 1) {
    const check = validateExternalHttpUrl(currentUrl);
    if (!check.ok) {
      throw new Error(`SSRF check blocked redirect URL: ${check.error}`);
    }
    const res = await fetchFn(check.url.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': DEFAULT_PUBLIC_UA,
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
    });
    if (res.body && typeof res.body.cancel === 'function') {
      await res.body.cancel().catch(() => undefined);
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return check.url.toString();
      const nextUrl = new URL(loc, check.url).toString();
      const nextCheck = validateExternalHttpUrl(nextUrl);
      if (!nextCheck.ok) {
        throw new Error(`SSRF check blocked redirect target: ${nextCheck.error}`);
      }
      currentUrl = nextCheck.url.toString();
      // Stop early once we know the canonical path is /photo/ or /video/
      if (/tiktok\.com\/@[^/]+\/(photo|video)\/\d+/i.test(currentUrl)) {
        return currentUrl;
      }
      continue;
    }
    return check.url.toString();
  }
  return currentUrl;
}

/**
 * Detects real media format from file magic bytes (never trusts URL extension or Content-Type alone).
 */
export function detectMediaSignature(buf: Buffer): MediaSignatureResult {
  if (!buf || buf.length < 4) {
    return { valid: false, kind: 'UNKNOWN', mimeType: 'application/octet-stream', ext: 'bin' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { valid: true, kind: 'IMAGE', mimeType: 'image/jpeg', ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { valid: true, kind: 'IMAGE', mimeType: 'image/png', ext: 'png' };
  }
  // GIF: GIF87a / GIF89a
  if (buf.length >= 6 && buf.subarray(0, 4).toString('ascii') === 'GIF8') {
    return { valid: true, kind: 'GIF', mimeType: 'image/gif', ext: 'gif' };
  }
  // WebP: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { valid: true, kind: 'IMAGE', mimeType: 'image/webp', ext: 'webp' };
  }
  // MP4 / MOV / M4A ISO BMFF: ....ftyp
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    if (brand.startsWith('m4a') || brand.startsWith('m4b')) {
      return { valid: true, kind: 'AUDIO', mimeType: 'audio/mp4', ext: 'm4a' };
    }
    return { valid: true, kind: 'VIDEO', mimeType: 'video/mp4', ext: 'mp4' };
  }
  // WebM / Matroska: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { valid: true, kind: 'VIDEO', mimeType: 'video/webm', ext: 'webm' };
  }
  // OGG / Opus: OggS
  if (buf.subarray(0, 4).toString('ascii') === 'OggS') {
    return { valid: true, kind: 'AUDIO', mimeType: 'audio/ogg', ext: 'ogg' };
  }
  // MP3: ID3 or MPEG sync word
  if (
    buf.subarray(0, 3).toString('ascii') === 'ID3' ||
    (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
  ) {
    return { valid: true, kind: 'AUDIO', mimeType: 'audio/mpeg', ext: 'mp3' };
  }
  return { valid: false, kind: 'UNKNOWN', mimeType: 'application/octet-stream', ext: 'bin' };
}

/**
 * Reads just the first 64 bytes of a file to check its magic signature without loading the whole file in RAM.
 */
export function detectMediaFileSignature(filePath: string): MediaSignatureResult {
  const check = verifyMediaFile(filePath, 12);
  if (!check.ok) {
    return { valid: false, kind: 'UNKNOWN', mimeType: 'application/octet-stream', ext: 'bin' };
  }
  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(64);
    const read = fs.readSync(fd, header, 0, header.length, 0);
    return detectMediaSignature(header.subarray(0, read));
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Creates a private, account-scoped temporary directory inside the shared media temp root.
 */
export function createAccountMediaTempDir(accountId: string, prefix = 'job'): string {
  const safeAccount = (accountId || 'shared').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 20);
  const base = ensureWritableTempDir(path.join('wa-agent-media', safeAccount));
  return fs.mkdtempSync(path.join(base, `${safePrefix}-`));
}

/**
 * Probes video/audio metadata strictly through mediaExecEngine (FFprobe).
 */
export async function probeMediaFile(
  ffprobePath: string,
  filePath: string,
  timeoutMs = 20_000
): Promise<VideoProbeInfo | null> {
  const check = verifyMediaFile(filePath, 1);
  if (!check.ok) return null;
  try {
    const res = await runMediaCommand(
      ffprobePath,
      [
        '-v',
        'error',
        '-show_entries',
        'format=format_name,duration,size:stream=codec_type,codec_name,profile,pix_fmt,width,height,sample_rate,channels',
        '-of',
        'json',
        filePath,
      ],
      { timeoutMs, retries: 0, maxBuffer: 2 * 1024 * 1024 }
    );
    const data = JSON.parse(res.stdout) as {
      format?: { format_name?: string; duration?: string; size?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        profile?: string;
        pix_fmt?: string;
        width?: number;
        height?: number;
        sample_rate?: string;
        channels?: number;
      }>;
    };
    const streams = data.streams ?? [];
    const vStream = streams.find((s) => s.codec_type === 'video') ?? null;
    const aStream = streams.find((s) => s.codec_type === 'audio') ?? null;
    const durationSec = Number(data.format?.duration ?? 0);
    return {
      formatName: String(data.format?.format_name ?? ''),
      durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0,
      sizeBytes: Number(data.format?.size ?? check.sizeBytes) || check.sizeBytes,
      hasVideo: Boolean(vStream),
      hasAudio: Boolean(aStream),
      videoCodec: vStream?.codec_name ? String(vStream.codec_name).toLowerCase() : null,
      videoProfile: vStream?.profile ? String(vStream.profile) : null,
      audioCodec: aStream?.codec_name ? String(aStream.codec_name).toLowerCase() : null,
      audioSampleRate: Number(aStream?.sample_rate ?? 0) || 0,
      audioChannels: Number(aStream?.channels ?? 0) || 0,
      pixFmt: vStream?.pix_fmt ? String(vStream.pix_fmt).toLowerCase() : null,
      width: Number(vStream?.width ?? 0) || 0,
      height: Number(vStream?.height ?? 0) || 0,
    };
  } catch {
    return null;
  }
}

/**
 * Checks whether a downloaded MP4 file has a `moov` atom before `mdat` (faststart),
 * which improves mobile WhatsApp playback reliability.
 */
export function hasMp4FastStart(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    const fd = fs.openSync(filePath, 'r');
    try {
      let offset = 0;
      const buf = Buffer.alloc(16);
      for (let i = 0; i < 12 && offset + 8 <= stat.size; i += 1) {
        const bytesRead = fs.readSync(fd, buf, 0, Math.min(16, stat.size - offset), offset);
        if (bytesRead < 8) return false;
        let boxSize = buf.readUInt32BE(0);
        const boxType = buf.subarray(4, 8).toString('ascii');
        if (boxType === 'moov') return true;
        if (boxType === 'mdat') return false;
        if (boxSize === 1 && bytesRead >= 16) {
          const high = buf.readUInt32BE(8);
          const low = buf.readUInt32BE(12);
          boxSize = high * 0x100000000 + low;
        }
        if (boxSize < 8) return false;
        offset += boxSize;
      }
      return false;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

/**
 * Validates a downloaded video for WhatsApp mobile compatibility and repairs container/codec
 * issues safely into a temp output file. Never deletes/replaces original until the output
 * passes FFprobe verification.
 */
export async function ensurePlayableWhatsAppMp4(
  caps: BotPlatformCapabilities,
  inputPath: string,
  workDir: string,
  opts?: { timeoutMs?: number }
): Promise<PlayableMp4Result> {
  const sig = detectMediaFileSignature(inputPath);
  const check = verifyMediaFile(inputPath, 512);
  if (!check.ok) {
    return {
      ok: false,
      filePath: inputPath,
      mimeType: 'video/mp4',
      sizeBytes: check.sizeBytes,
      durationSec: 0,
      action: 'original',
      probe: null,
      error: check.error ?? 'Video file is empty or truncated.',
    };
  }
  if (!sig.valid || (sig.kind !== 'VIDEO' && sig.kind !== 'GIF')) {
    return {
      ok: false,
      filePath: inputPath,
      mimeType: 'video/mp4',
      sizeBytes: check.sizeBytes,
      durationSec: 0,
      action: 'original',
      probe: null,
      error: `Downloaded file signature is not a valid video (${sig.mimeType}).`,
    };
  }

  if (!caps.ffprobe) {
    return {
      ok: sig.mimeType === 'video/mp4',
      filePath: inputPath,
      mimeType: 'video/mp4',
      sizeBytes: check.sizeBytes,
      durationSec: 0,
      action: 'original',
      probe: null,
      error: sig.mimeType === 'video/mp4' ? undefined : 'FFprobe is unavailable to verify non-MP4 container.',
    };
  }

  const probe = await probeMediaFile(caps.ffprobe, inputPath);
  if (!probe || !probe.hasVideo || probe.durationSec <= 0) {
    return {
      ok: false,
      filePath: inputPath,
      mimeType: 'video/mp4',
      sizeBytes: check.sizeBytes,
      durationSec: probe?.durationSec ?? 0,
      action: 'original',
      probe,
      error: 'Video file is unreadable, corrupted, or has zero duration (FFprobe verification failed).',
    };
  }

  const isMp4Container = /mp4|mov/i.test(probe.formatName);
  const isH264 = probe.videoCodec === 'h264';
  const isEvenDims = probe.width > 0 && probe.height > 0 && probe.width % 2 === 0 && probe.height % 2 === 0;
  const isYuv420p = !probe.pixFmt || probe.pixFmt === 'yuv420p';
  const isAudioOk =
    !probe.hasAudio ||
    (probe.audioCodec === 'aac' && (probe.audioChannels === 0 || probe.audioChannels <= 2));
  const fastStart = isMp4Container && hasMp4FastStart(inputPath);

  if (isMp4Container && isH264 && isEvenDims && isYuv420p && isAudioOk && fastStart) {
    return {
      ok: true,
      filePath: inputPath,
      mimeType: 'video/mp4',
      sizeBytes: check.sizeBytes,
      durationSec: probe.durationSec,
      action: 'original',
      probe,
    };
  }

  if (!caps.ffmpeg) {
    return {
      ok: isMp4Container && isH264 && isAudioOk,
      filePath: inputPath,
      mimeType: 'video/mp4',
      sizeBytes: check.sizeBytes,
      durationSec: probe.durationSec,
      action: 'original',
      probe,
      error:
        isMp4Container && isH264 && isAudioOk
          ? undefined
          : `Video uses incompatible codec/container (${probe.videoCodec ?? 'unknown'}/${probe.audioCodec ?? 'none'}) and FFmpeg is unavailable.`,
    };
  }

  const canRemuxOnly = isH264 && isEvenDims && isYuv420p && isAudioOk;
  const action: PlayableMp4Result['action'] = canRemuxOnly ? 'remux_faststart' : 'transcode_h264_aac';
  const outPath = path.join(workDir, `wa-playable-${crypto.randomBytes(4).toString('hex')}.mp4`);
  const args = canRemuxOnly
    ? ['-y', '-i', inputPath, '-c', 'copy', '-movflags', '+faststart', outPath]
    : [
        '-y',
        '-i',
        inputPath,
        '-vf',
        'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-c:v',
        'libx264',
        '-profile:v',
        'main',
        '-level',
        '4.0',
        '-preset',
        'veryfast',
        '-crf',
        '23',
        '-pix_fmt',
        'yuv420p',
        ...(probe.hasAudio ? ['-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2'] : ['-an']),
        '-movflags',
        '+faststart',
        outPath,
      ];

  try {
    await runMediaCommand(caps.ffmpeg, args, {
      timeoutMs: opts?.timeoutMs ?? 120_000,
      retries: 0,
      maxBuffer: 4 * 1024 * 1024,
    });
    const outProbe = await probeMediaFile(caps.ffprobe, outPath);
    const outCheck = verifyMediaFile(outPath, 512);
    const outValid =
      outCheck.ok &&
      Boolean(outProbe) &&
      Boolean(outProbe?.hasVideo) &&
      (outProbe?.durationSec ?? 0) > 0 &&
      outProbe?.videoCodec === 'h264' &&
      (!outProbe?.pixFmt || outProbe.pixFmt === 'yuv420p') &&
      (!outProbe?.hasAudio || outProbe.audioCodec === 'aac') &&
      hasMp4FastStart(outPath);
    if (!outValid || !outProbe) {
      try {
        fs.unlinkSync(outPath);
      } catch {
        // ignore
      }
      return {
        ok: false,
        filePath: inputPath,
        mimeType: 'video/mp4',
        sizeBytes: check.sizeBytes,
        durationSec: probe.durationSec,
        action,
        probe,
        error: 'FFmpeg produced an invalid, incompatible, or non-faststart MP4 output (original preserved).',
      };
    }
    return {
      ok: true,
      filePath: outPath,
      mimeType: 'video/mp4',
      sizeBytes: outCheck.sizeBytes,
      durationSec: outProbe.durationSec,
      action,
      probe: outProbe,
    };
  } catch (err) {
    try {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    } catch {
      // ignore
    }
    cleanupPartialArtifacts(workDir);
    return {
      ok: false,
      filePath: inputPath,
      mimeType: 'video/mp4',
      sizeBytes: check.sizeBytes,
      durationSec: probe.durationSec,
      action,
      probe,
      error: `Video repair (${action}) failed: ${sanitizeErrorMessage(err)}`,
    };
  }
}

/**
 * Performs an SSRF-checked public HTTP(S) GET with redirect validation (max 3 hops)
 * and a hard response size limit. Never sends cookies or credentials.
 */
async function safePublicFetchBuffer(
  rawUrl: string,
  opts?: { maxBytes?: number; timeoutMs?: number; accept?: string; fetchImpl?: FetchLike; userAgent?: string }
): Promise<{ buffer: Buffer; contentType: string; finalUrl: string; status: number }> {
  const maxBytes = opts?.maxBytes ?? 15 * 1024 * 1024;
  const timeoutMs = opts?.timeoutMs ?? 20_000;
  const fetchFn: FetchLike = opts?.fetchImpl ?? ((u, init) => fetch(u, init));
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= 3; hop += 1) {
    const check = validateExternalHttpUrl(currentUrl);
    if (!check.ok) {
      throw new Error(`SSRF check blocked URL: ${check.error}`);
    }
    const res = await fetchFn(check.url.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': opts?.userAgent ?? DEFAULT_PUBLIC_UA,
        ...(opts?.accept ? { Accept: opts.accept } : {}),
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error(`Redirect (${res.status}) missing Location header.`);
      currentUrl = new URL(loc, check.url).toString();
      continue;
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const cl = Number(res.headers.get('content-length') ?? 0);
    if (cl > maxBytes) {
      throw new Error(`Media exceeds max size limit (${Math.round(cl / 1024 / 1024)} MB).`);
    }
    const chunks: Buffer[] = [];
    let total = 0;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new Error(`Media exceeded max size limit (${Math.round(maxBytes / 1024 / 1024)} MB).`);
          }
          chunks.push(Buffer.from(value));
        }
      }
    } else {
      const ab = await res.arrayBuffer();
      if (ab.byteLength > maxBytes) {
        throw new Error(`Media exceeded max size limit (${Math.round(maxBytes / 1024 / 1024)} MB).`);
      }
      chunks.push(Buffer.from(ab));
    }
    return {
      buffer: Buffer.concat(chunks),
      contentType: (res.headers.get('content-type') ?? '').toLowerCase(),
      finalUrl: check.url.toString(),
      status: res.status,
    };
  }
  throw new Error('Too many redirects while fetching public media.');
}

/**
 * Downloads and validates a single public image (content-type + magic bytes).
 * Never runs FFmpeg audio/video conversion on photos.
 */
export async function fetchValidatedImage(
  rawUrl: string,
  opts?: { maxBytes?: number; timeoutMs?: number; fetchImpl?: FetchLike }
): Promise<{ buffer: Buffer; mimeType: string; ext: string }> {
  const res = await safePublicFetchBuffer(rawUrl, {
    maxBytes: opts?.maxBytes ?? 15 * 1024 * 1024,
    timeoutMs: opts?.timeoutMs ?? 20_000,
    accept: 'image/webp,image/jpeg,image/png,image/*;q=0.8',
    fetchImpl: opts?.fetchImpl,
  });
  const sig = detectMediaSignature(res.buffer);
  if (!sig.valid || (sig.kind !== 'IMAGE' && sig.kind !== 'GIF')) {
    throw new Error(`Fetched resource is not a valid image (content-type=${res.contentType || 'unknown'}).`);
  }
  return { buffer: res.buffer, mimeType: sig.mimeType, ext: sig.ext };
}

/**
 * Streams a public media URL directly to disk inside an isolated temp directory
 * (no unlimited RAM buffering) and validates file signature before returning.
 */
export async function fetchValidatedMediaToFile(
  rawUrl: string,
  targetDir: string,
  opts?: { maxBytes?: number; timeoutMs?: number; fetchImpl?: FetchLike; expectedKind?: 'VIDEO' | 'IMAGE' }
): Promise<{ filePath: string; sizeBytes: number; signature: MediaSignatureResult; contentType: string }> {
  const maxBytes = opts?.maxBytes ?? 60 * 1024 * 1024;
  const timeoutMs = opts?.timeoutMs ?? 30_000;
  const fetchFn: FetchLike = opts?.fetchImpl ?? ((u, init) => fetch(u, init));
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= 3; hop += 1) {
    const check = validateExternalHttpUrl(currentUrl);
    if (!check.ok) {
      throw new Error(`SSRF check blocked URL: ${check.error}`);
    }
    const res = await fetchFn(check.url.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': DEFAULT_PUBLIC_UA },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error(`Redirect (${res.status}) missing Location header.`);
      currentUrl = new URL(loc, check.url).toString();
      continue;
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const cl = Number(res.headers.get('content-length') ?? 0);
    if (cl > maxBytes) {
      throw new Error(`Media exceeds max size limit (${Math.round(cl / 1024 / 1024)} MB).`);
    }

    const tmpPath = path.join(targetDir, `dl-${crypto.randomBytes(6).toString('hex')}.bin`);
    const fd = fs.openSync(tmpPath, 'w', 0o600);
    let total = 0;
    try {
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > maxBytes) {
              await reader.cancel().catch(() => undefined);
              throw new Error(`Media exceeded max size limit (${Math.round(maxBytes / 1024 / 1024)} MB).`);
            }
            fs.writeSync(fd, value);
          }
        }
      } else {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength > maxBytes) {
          throw new Error(`Media exceeded max size limit (${Math.round(maxBytes / 1024 / 1024)} MB).`);
        }
        total = buf.byteLength;
        fs.writeSync(fd, buf);
      }
    } catch (err) {
      fs.closeSync(fd);
      fs.promises.unlink(tmpPath).catch(() => undefined);
      throw err;
    }
    fs.closeSync(fd);

    const sig = detectMediaFileSignature(tmpPath);
    if (!sig.valid || (opts?.expectedKind === 'VIDEO' && sig.kind !== 'VIDEO' && sig.kind !== 'GIF') || (opts?.expectedKind === 'IMAGE' && sig.kind !== 'IMAGE' && sig.kind !== 'GIF')) {
      fs.promises.unlink(tmpPath).catch(() => undefined);
      throw new Error(`Fetched resource failed signature validation (${sig.mimeType}).`);
    }
    const finalPath = path.join(targetDir, `media-${crypto.randomBytes(6).toString('hex')}.${sig.ext}`);
    fs.renameSync(tmpPath, finalPath);
    return {
      filePath: finalPath,
      sizeBytes: total,
      signature: sig,
      contentType: (res.headers.get('content-type') ?? '').toLowerCase(),
    };
  }
  throw new Error('Too many redirects while fetching public media.');
}

/**
 * Extracts a balanced JSON array/object starting at `startIndex` while safely respecting
 * quoted string literals and backslash escapes (avoids nested-bracket regex truncation).
 */
function extractBalancedJsonValue(source: string, startIndex: number): string | null {
  const open = source[startIndex];
  const close = open === '[' ? ']' : open === '{' ? '}' : null;
  if (!close) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return source.slice(startIndex, i + 1);
    }
  }
  return null;
}

function findJsonArrayAfterKey(source: string, keyRegex: RegExp): string | null {
  const match = keyRegex.exec(source);
  if (!match) return null;
  const start = source.indexOf('[', match.index + match[0].length - 1);
  if (start < 0) return null;
  return extractBalancedJsonValue(source, start);
}

function unescapeJsonUrl(raw: string): string {
  return raw
    .replace(/\\u002F/gi, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');
}

/**
 * Parses public TikTok Photo Mode HTML (no login, no cookies, no CAPTCHA bypass).
 */
export function parseTikTokPhotoHtml(html: string): CarouselResolutionResult {
  const low = html.toLowerCase();
  if (low.includes('captcha') || low.includes('verify to continue') || low.includes('tt-captcha')) {
    return {
      ok: false,
      platform: 'tiktok',
      type: 'CAROUSEL',
      items: [],
      totalAvailable: 0,
      requestedIndex: null,
      errorCode: 'BOT_VERIFICATION',
      errorMessage: 'TikTok requested bot/CAPTCHA verification. WA AGENT does not bypass platform protections.',
    };
  }

  const urls: string[] = [];
  const seen = new Set<string>();
  const pushUrl = (u: string | undefined) => {
    if (!u) return;
    const clean = unescapeJsonUrl(u.trim());
    if (!/^https?:\/\//i.test(clean)) return;
    if (seen.has(clean)) return;
    seen.add(clean);
    urls.push(clean);
  };

  // Try structured JSON from __UNIVERSAL_DATA_FOR_REHYDRATION__
  const rehydrationMatch = html.match(
    /<script[^>]+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/i
  );
  if (rehydrationMatch?.[1]) {
    try {
      const data = JSON.parse(rehydrationMatch[1]) as Record<string, unknown>;
      const scope = data.__DEFAULT_SCOPE__ as Record<string, unknown> | undefined;
      const detail = scope?.['webapp.video-detail'] as Record<string, unknown> | undefined;
      const itemInfo = detail?.itemInfo as Record<string, unknown> | undefined;
      const itemStruct = itemInfo?.itemStruct as Record<string, unknown> | undefined;
      const imagePost = itemStruct?.imagePost as {
        images?: Array<{ imageURL?: { urlList?: string[] }; displayImage?: { urlList?: string[] } }>;
      } | undefined;
      for (const img of imagePost?.images ?? []) {
        pushUrl(img?.imageURL?.urlList?.[0] ?? img?.displayImage?.urlList?.[0]);
      }
      if (urls.length === 0 && (itemStruct?.privateItem === true || detail?.statusCode === 10204)) {
        return {
          ok: false,
          platform: 'tiktok',
          type: 'CAROUSEL',
          items: [],
          totalAvailable: 0,
          requestedIndex: null,
          errorCode: 'PRIVATE_VIDEO',
          errorMessage: 'TikTok photo post is private or unavailable publicly.',
        };
      }
    } catch {
      // fall through to SIGI_STATE / regex fallback below
    }
  }

  // Fallback for SIGI_STATE (ItemModule) public JSON payloads
  if (urls.length === 0) {
    const sigiMatch = html.match(/<script[^>]+id="SIGI_STATE"[^>]*>([\s\S]*?)<\/script>/i);
    if (sigiMatch?.[1]) {
      try {
        const sigi = JSON.parse(sigiMatch[1]) as {
          ItemModule?: Record<string, {
            imagePost?: { images?: Array<{ imageURL?: { urlList?: string[] }; displayImage?: { urlList?: string[] } }> };
          }>;
        };
        for (const item of Object.values(sigi.ItemModule ?? {})) {
          for (const img of item?.imagePost?.images ?? []) {
            pushUrl(img?.imageURL?.urlList?.[0] ?? img?.displayImage?.urlList?.[0]);
          }
          if (urls.length > 0) break;
        }
      } catch {
        // fall through to regex fallback
      }
    }
  }

  // Fallback for inline imagePost JSON snippets in public HTML
  if (urls.length === 0) {
    const imgUrlMatches = html.matchAll(/"imageURL"\s*:\s*\{\s*"urlList"\s*:\s*\[\s*"([^"]+)"/gi);
    for (const m of imgUrlMatches) {
      pushUrl(m[1]);
    }
  }

  if (urls.length === 0) {
    if (low.includes('log in to tiktok') || low.includes('please log in')) {
      return {
        ok: false,
        platform: 'tiktok',
        type: 'CAROUSEL',
        items: [],
        totalAvailable: 0,
        requestedIndex: null,
        errorCode: 'LOGIN_REQUIRED',
        errorMessage: 'TikTok requires login to access this photo post. WA AGENT does not bypass login.',
      };
    }
    return {
      ok: false,
      platform: 'tiktok',
      type: 'CAROUSEL',
      items: [],
      totalAvailable: 0,
      requestedIndex: null,
      errorCode: 'UNAVAILABLE',
      errorMessage: 'No public photo items were exposed by TikTok for this URL (may be deleted, private, or region-restricted).',
    };
  }

  const items: ResolvedCarouselItem[] = urls.map((url, idx) => ({
    index: idx + 1,
    url,
    kind: 'IMAGE',
  }));
  return {
    ok: true,
    platform: 'tiktok',
    type: items.length > 1 ? 'CAROUSEL' : 'IMAGE',
    items,
    totalAvailable: items.length,
    requestedIndex: null,
  };
}

/**
 * Fetches and resolves public TikTok Photo Mode slides without cookies or bypasses.
 */
export async function resolveTikTokPhotoCarousel(
  rawUrl: string,
  fetchImpl?: FetchLike
): Promise<CarouselResolutionResult> {
  try {
    const res = await safePublicFetchBuffer(rawUrl, {
      maxBytes: 4 * 1024 * 1024,
      timeoutMs: 15_000,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      fetchImpl,
    });
    return parseTikTokPhotoHtml(res.buffer.toString('utf8'));
  } catch (err) {
    return {
      ok: false,
      platform: 'tiktok',
      type: 'CAROUSEL',
      items: [],
      totalAvailable: 0,
      requestedIndex: null,
      errorCode: 'NETWORK_ERROR',
      errorMessage: `Failed to fetch public TikTok photo page: ${sanitizeErrorMessage(err)}`,
    };
  }
}

/**
 * Parses public Instagram post/carousel HTML (no login, no cookies, no bypass).
 * Supports exact 1-based `img_index` selection.
 */
export function parseInstagramMediaHtml(
  html: string,
  requestedIndex: number | null = null
): CarouselResolutionResult {
  const low = html.toLowerCase();
  if (
    low.includes('checkpoint_required') ||
    low.includes('captcha') ||
    low.includes('verify your account') ||
    low.includes('confirm you are human')
  ) {
    return {
      ok: false,
      platform: 'instagram',
      type: 'CAROUSEL',
      items: [],
      totalAvailable: 0,
      requestedIndex,
      errorCode: 'BOT_VERIFICATION',
      errorMessage: 'Instagram requested bot/CAPTCHA verification. WA AGENT does not bypass platform protections.',
    };
  }
  const isLoginWall =
    low.includes('loginform') ||
    low.includes('please log in to view') ||
    (low.includes('accounts/login') && !low.includes('display_url') && !low.includes('edge_sidecar_to_children'));

  const items: ResolvedCarouselItem[] = [];
  const seen = new Set<string>();
  const pushItem = (rawUrl: string | undefined, kind: 'IMAGE' | 'VIDEO') => {
    if (!rawUrl) return;
    const clean = unescapeJsonUrl(rawUrl.trim());
    if (!/^https?:\/\//i.test(clean)) return;
    // Never accept the page URL itself as a direct media URL
    if (/^https?:\/\/(www\.)?instagram\.com\/(p|reel|reels)\//i.test(clean)) return;
    if (seen.has(clean)) return;
    seen.add(clean);
    items.push({ index: items.length + 1, url: clean, kind });
  };

  // 1. Carousel nodes (`edge_sidecar_to_children`) using balanced bracket parsing
  const sidecarJson = findJsonArrayAfterKey(html, /"edge_sidecar_to_children"\s*:\s*\{\s*"edges"\s*:\s*\[/);
  if (sidecarJson) {
    try {
      const edges = JSON.parse(sidecarJson) as Array<{
        node?: { is_video?: boolean; video_url?: string; display_url?: string };
      }>;
      for (const edge of edges) {
        const node = edge?.node;
        if (node?.is_video && node.video_url) {
          pushItem(node.video_url, 'VIDEO');
        } else if (node?.display_url) {
          pushItem(node.display_url, 'IMAGE');
        }
      }
    } catch {
      // fall through to carousel_media / direct key scan
    }
  }

  // 1b. Newer Instagram `carousel_media` structure (preserves exact order & mixed video/image slides)
  if (items.length === 0) {
    const carouselJson = findJsonArrayAfterKey(html, /"carousel_media"\s*:\s*\[/);
    if (carouselJson) {
      try {
        const mediaList = JSON.parse(carouselJson) as Array<{
          media_type?: number;
          video_versions?: Array<{ url?: string }>;
          image_versions2?: { candidates?: Array<{ url?: string }> };
        }>;
        for (const entry of mediaList) {
          const videoUrl = entry?.video_versions?.[0]?.url;
          const imageUrl = entry?.image_versions2?.candidates?.[0]?.url;
          if ((entry?.media_type === 2 || videoUrl) && videoUrl) {
            pushItem(videoUrl, 'VIDEO');
          } else if (imageUrl) {
            pushItem(imageUrl, 'IMAGE');
          }
        }
      } catch {
        // fall through to direct key scan
      }
    }
  }

  // 2. Single item JSON fields (`video_url` / `display_url`)
  if (items.length === 0) {
    const vidMatch = html.match(/"video_url"\s*:\s*"([^"]+)"/);
    if (vidMatch?.[1]) {
      pushItem(vidMatch[1], 'VIDEO');
    } else {
      const imgMatches = html.matchAll(/"display_url"\s*:\s*"([^"]+)"/g);
      for (const m of imgMatches) {
        pushItem(m[1], 'IMAGE');
      }
    }
  }

  // 3. Public OpenGraph fallback (only direct CDN media URLs, never page URLs)
  if (items.length === 0) {
    const ogVideo = html.match(/<meta[^>]+property="og:video(?::secure_url)?"[^>]+content="([^"]+)"/i);
    if (ogVideo?.[1]) {
      pushItem(ogVideo[1], 'VIDEO');
    } else {
      const ogImg = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i);
      if (ogImg?.[1]) {
        pushItem(ogImg[1], 'IMAGE');
      }
    }
  }

  if (items.length === 0) {
    if (low.includes('this account is private') || low.includes('sorry, this page isn')) {
      return {
        ok: false,
        platform: 'instagram',
        type: 'CAROUSEL',
        items: [],
        totalAvailable: 0,
        requestedIndex,
        errorCode: 'PRIVATE_VIDEO',
        errorMessage: 'Instagram post is private or unavailable publicly.',
      };
    }
    if (isLoginWall) {
      return {
        ok: false,
        platform: 'instagram',
        type: 'CAROUSEL',
        items: [],
        totalAvailable: 0,
        requestedIndex,
        errorCode: 'LOGIN_REQUIRED',
        errorMessage: 'Instagram requires login to access this photo/carousel. WA AGENT does not bypass login or privacy controls.',
      };
    }
    return {
      ok: false,
      platform: 'instagram',
      type: 'CAROUSEL',
      items: [],
      totalAvailable: 0,
      requestedIndex,
      errorCode: 'UNAVAILABLE',
      errorMessage: 'Instagram did not expose public direct media URLs for this post (may require sign-in or be removed).',
    };
  }

  if (requestedIndex !== null) {
    if (requestedIndex < 1 || requestedIndex > items.length) {
      return {
        ok: false,
        platform: 'instagram',
        type: items.length > 1 ? 'CAROUSEL' : items[0].kind,
        items: [],
        totalAvailable: items.length,
        requestedIndex,
        errorCode: 'INDEX_OUT_OF_RANGE',
        errorMessage: `Requested img_index=${requestedIndex} is out of range (post has ${items.length} publicly available item(s)).`,
      };
    }
    const picked = items[requestedIndex - 1];
    return {
      ok: true,
      platform: 'instagram',
      type: picked.kind,
      items: [picked],
      totalAvailable: items.length,
      requestedIndex,
    };
  }

  return {
    ok: true,
    platform: 'instagram',
    type: items.length > 1 ? 'CAROUSEL' : items[0].kind,
    items,
    totalAvailable: items.length,
    requestedIndex: null,
  };
}

/**
 * Fetches and resolves public Instagram photo/carousel items (no login/cookies/bypass).
 */
export async function resolveInstagramMediaItems(
  rawUrl: string,
  requestedIndex: number | null,
  fetchImpl?: FetchLike
): Promise<CarouselResolutionResult> {
  try {
    const res = await safePublicFetchBuffer(rawUrl, {
      maxBytes: 4 * 1024 * 1024,
      timeoutMs: 15_000,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      fetchImpl,
    });
    return parseInstagramMediaHtml(res.buffer.toString('utf8'), requestedIndex);
  } catch (err) {
    return {
      ok: false,
      platform: 'instagram',
      type: 'CAROUSEL',
      items: [],
      totalAvailable: 0,
      requestedIndex,
      errorCode: 'NETWORK_ERROR',
      errorMessage: `Failed to fetch public Instagram post page: ${sanitizeErrorMessage(err)}`,
    };
  }
}

/**
 * Downloads and sends carousel images ONE AT A TIME to keep RAM usage strictly bounded.
 */
export async function sendCarouselGradually(
  items: ResolvedCarouselItem[],
  sendImage: (payload: { buffer: Buffer; mimeType: string; fileName: string; index: number; total: number }) => Promise<void>,
  opts?: { fetchImpl?: FetchLike; maxItems?: number }
): Promise<{ sent: number; failed: number; errors: string[] }> {
  const maxItems = opts?.maxItems ?? 20;
  const slice = items.slice(0, maxItems);
  let sent = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const item of slice) {
    try {
      const img = await fetchValidatedImage(item.url, { fetchImpl: opts?.fetchImpl });
      await sendImage({
        buffer: img.buffer,
        mimeType: img.mimeType,
        fileName: `slide-${item.index}.${img.ext}`,
        index: item.index,
        total: slice.length,
      });
      sent += 1;
    } catch (err) {
      failed += 1;
      errors.push(`Slide ${item.index}: ${sanitizeErrorMessage(err)}`);
    }
  }
  return { sent, failed, errors };
}
