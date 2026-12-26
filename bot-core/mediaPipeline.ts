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
import { cleanupPartialArtifacts, ensureWritableTempDir, isFileExecutable, resolveYtDlpInvocation, runMediaCommand, verifyMediaFile } from './mediaExecEngine.ts';
import { classifyYtDlpError } from './plugins/ytdlpHelper.ts';
import { sanitizeErrorMessage } from './logger.ts';

export type ResolvedMediaType = 'IMAGE' | 'VIDEO' | 'AUDIO' | 'GIF' | 'CAROUSEL' | 'UNKNOWN';
export type MediaPlatform = 'tiktok' | 'instagram' | 'youtube' | 'facebook' | 'twitter' | 'other';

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
  errorCode?:
    | 'LOGIN_REQUIRED'
    | 'BOT_VERIFICATION'
    | 'PRIVATE_VIDEO'
    | 'RATE_LIMITED'
    | 'UNAVAILABLE'
    | 'UNSUPPORTED_FORMAT'
    | 'NETWORK_ERROR'
    | 'INDEX_OUT_OF_RANGE';
  errorMessage?: string;
}

export class PublicFetchHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;

  constructor(status: number, message?: string, retryAfterMs?: number) {
    super(message ?? `HTTP ${status}`);
    this.name = 'PublicFetchHttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export function classifyPublicFetchError(err: unknown): {
  errorCode: 'RATE_LIMITED' | 'LOGIN_REQUIRED' | 'UNAVAILABLE' | 'NETWORK_ERROR';
  message: string;
} {
  if (err instanceof PublicFetchHttpError) {
    if (err.status === 429) {
      return {
        errorCode: 'RATE_LIMITED',
        message: 'Upstream platform rate-limited anonymous access (HTTP 429). Please wait before retrying.',
      };
    }
    if (err.status === 401) {
      return {
        errorCode: 'LOGIN_REQUIRED',
        message: 'Upstream platform requires login/authentication (HTTP 401). WA AGENT does not bypass login.',
      };
    }
    if (err.status === 403 || err.status === 404 || err.status === 410) {
      return {
        errorCode: 'UNAVAILABLE',
        message: `Media resource is unavailable or restricted upstream (HTTP ${err.status}).`,
      };
    }
  }
  const msg = sanitizeErrorMessage(err);
  if (/timeout|timed out|abort/i.test(msg)) {
    return { errorCode: 'NETWORK_ERROR', message: `Request timed out: ${msg}` };
  }
  return { errorCode: 'NETWORK_ERROR', message: msg };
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
      // Share URLs from Instagram often include ?img_index=N just to mark the visible slide;
      // default /p/ posts to CAROUSEL so all slides are sent unless the user explicitly selects one.
      type: isInstagramReel ? 'VIDEO' : isInstagramPost ? 'CAROUSEL' : 'UNKNOWN',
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

  if (/(^|\.)(facebook\.com|fb\.watch|fb\.gg|fb\.com)$/i.test(host)) {
    return {
      platform: 'facebook',
      type: /\/(photo|photos)\b/i.test(pathname) ? 'IMAGE' : /\/(watch|reel|reels|videos)\b/i.test(pathname) || host === 'fb.watch' ? 'VIDEO' : 'UNKNOWN',
      imgIndex: null,
      invalidImgIndex: false,
      isShortTikTok: false,
      isTikTokPhoto: false,
      isInstagramPost: false,
      isInstagramReel: false,
      isYouTube: false,
    };
  }

  if (/(^|\.)(twitter\.com|x\.com|fxtwitter\.com|vxtwitter\.com)$/i.test(host)) {
    return {
      platform: 'twitter',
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

export interface ParsedDlCommandInput {
  url: string;
  explicitSlideIndex: number | null;
  invalidSlideIndex: boolean;
}

/**
 * Parses `.dl` command arguments into URL + OPTIONAL explicit single-slide selector.
 * URL query params like Instagram `?img_index=3&avpt=...` are NEVER treated as explicit
 * user selection; users must opt in explicitly via `--slide=3`, `--index=3`, `--slide 3`,
 * `--index 3`, or a trailing positive integer (e.g. `.dl <url> 3`).
 */
export function parseDlCommandInput(rawArgs: string): ParsedDlCommandInput {
  const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return { url: '', explicitSlideIndex: null, invalidSlideIndex: false };
  }
  const url = tokens[0];
  let explicitSlideIndex: number | null = null;
  let invalidSlideIndex = false;

  const parsePositiveInt = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isSafeInteger(n) && n >= 1) return n;
    }
    return null;
  };

  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const kvMatch = tok.match(/^--(?:slide|index)=(.*)$/i);
    if (kvMatch) {
      const parsed = parsePositiveInt(kvMatch[1]);
      if (parsed === null) {
        invalidSlideIndex = true;
        explicitSlideIndex = null;
      } else {
        explicitSlideIndex = parsed;
      }
      continue;
    }
    if (/^--(?:slide|index)$/i.test(tok)) {
      const next = tokens[i + 1];
      if (!next) {
        invalidSlideIndex = true;
        explicitSlideIndex = null;
      } else {
        const parsed = parsePositiveInt(next);
        if (parsed === null) {
          invalidSlideIndex = true;
          explicitSlideIndex = null;
        } else {
          explicitSlideIndex = parsed;
        }
        i += 1;
      }
      continue;
    }
    if (/^-?\d+$/.test(tok)) {
      const parsed = parsePositiveInt(tok);
      if (parsed === null) {
        invalidSlideIndex = true;
        explicitSlideIndex = null;
      } else {
        explicitSlideIndex = parsed;
      }
    }
  }

  return { url, explicitSlideIndex, invalidSlideIndex };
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
  const maxAttempts = 2; // At most 1 retry for transient 5xx / network errors only.

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let currentUrl = rawUrl;
    try {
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
          const retryAfterRaw = res.headers.get('retry-after');
          const retryAfterSec = retryAfterRaw && /^\d+$/.test(retryAfterRaw.trim()) ? Number(retryAfterRaw.trim()) : undefined;
          throw new PublicFetchHttpError(res.status, `HTTP ${res.status}`, retryAfterSec ? retryAfterSec * 1000 : undefined);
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
    } catch (err) {
      const isNonRetryable =
        (err instanceof PublicFetchHttpError && err.status < 500) ||
        /SSRF check blocked|exceeds? max size|Too many redirects|missing Location/i.test(
          err instanceof Error ? err.message : String(err)
        );
      if (attempt >= maxAttempts - 1 || isNonRetryable) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  throw new Error('Failed to fetch public media.');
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
      const retryAfterRaw = res.headers.get('retry-after');
      const retryAfterSec = retryAfterRaw && /^\d+$/.test(retryAfterRaw.trim()) ? Number(retryAfterRaw.trim()) : undefined;
      throw new PublicFetchHttpError(res.status, `HTTP ${res.status}`, retryAfterSec ? retryAfterSec * 1000 : undefined);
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
 * Extracts visible text + <title> from HTML while stripping <script>/<style> blocks
 * so webpack chunk manifests (e.g. "captcha-ie"), SDK allowlists (e.g. "arkose_captcha"),
 * and i18n dictionaries (e.g. "This account is private") never cause false positives.
 */
function extractVisibleText(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function extractHtmlTitle(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m?.[1]?.replace(/\s+/g, ' ').trim().toLowerCase() ?? '';
}

function isTikTokChallengeHtml(html: string, visibleText: string): boolean {
  const title = extractHtmlTitle(html);
  if (/(captcha|verify to continue|security check|access denied)/.test(title)) {
    return true;
  }
  if (
    /id=["'](?:captcha-verify-image|captcha_container|captcha-verify-container|secsdk-captcha)["']/i.test(html) ||
    /class=["'][^"']*(?:captcha-verify|secsdk-captcha|tt-captcha)[^"']*["']/i.test(html) ||
    /["']challenge_type["']\s*:\s*["'][^"']*captcha/i.test(html)
  ) {
    return true;
  }
  return /(tt-captcha|verify to continue|please complete the captcha|drag the slider|slide to verify|confirm you are human)/.test(
    visibleText
  );
}

function isInstagramChallengeHtml(html: string, visibleText: string): boolean {
  const title = extractHtmlTitle(html);
  if (/(captcha|checkpoint|verify your account|security check|confirm you are human)/.test(title)) {
    return true;
  }
  if (
    /"message"\s*:\s*"(?:checkpoint_required|challenge_required|spam)"/i.test(html) ||
    /"checkpoint_url"\s*:\s*"https?:/i.test(html) ||
    /"challenge"\s*:\s*\{\s*"api_path"/i.test(html)
  ) {
    return true;
  }
  return /(checkpoint_required|challenge_required|please complete the captcha|verify your account|confirm you are human|suspicious login)/.test(
    visibleText
  );
}

/**
 * Parses public TikTok Photo Mode HTML (no login, no cookies, no CAPTCHA bypass).
 * Extracts structured public media FIRST so harmless JS bundle strings never trigger
 * false-positive BOT_VERIFICATION or PRIVATE_VIDEO errors.
 */
export function parseTikTokPhotoHtml(html: string): CarouselResolutionResult {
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

  let structuredPrivate = false;
  let structuredUnavailable = false;
  let structuredStatusCode: number | null = null;

  // 1. Try structured JSON from __UNIVERSAL_DATA_FOR_REHYDRATION__
  const rehydrationMatch = html.match(
    /<script[^>]+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/i
  );
  if (rehydrationMatch?.[1]) {
    try {
      const data = JSON.parse(rehydrationMatch[1]) as Record<string, unknown>;
      const scope = data.__DEFAULT_SCOPE__ as Record<string, unknown> | undefined;
      const detail = scope?.['webapp.video-detail'] as Record<string, unknown> | undefined;
      if (typeof detail?.statusCode === 'number') {
        structuredStatusCode = detail.statusCode;
      }
      const itemInfo = detail?.itemInfo as Record<string, unknown> | undefined;
      const itemStruct = itemInfo?.itemStruct as Record<string, unknown> | undefined;
      const imagePost = itemStruct?.imagePost as {
        images?: Array<{ imageURL?: { urlList?: string[] }; displayImage?: { urlList?: string[] } }>;
      } | undefined;
      for (const img of imagePost?.images ?? []) {
        pushUrl(img?.imageURL?.urlList?.[0] ?? img?.displayImage?.urlList?.[0]);
      }
      if (urls.length === 0) {
        if (
          itemStruct?.privateItem === true ||
          detail?.statusCode === 10204 ||
          detail?.statusCode === 10216 ||
          detail?.statusCode === 10221 ||
          detail?.statusCode === 10222
        ) {
          structuredPrivate = true;
        } else if (detail?.statusCode === 10202 || detail?.statusCode === 10215 || detail?.statusCode === 10217) {
          structuredUnavailable = true;
        }
      }
    } catch {
      // fall through to SIGI_STATE / regex fallback below
    }
  }

  // 2. Fallback for SIGI_STATE (ItemModule) public JSON payloads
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

  // 3. Fallback for inline imagePost JSON snippets in public HTML
  if (urls.length === 0) {
    const imgUrlMatches = html.matchAll(/"imageURL"\s*:\s*\{\s*"urlList"\s*:\s*\[\s*"([^"]+)"/gi);
    for (const m of imgUrlMatches) {
      pushUrl(m[1]);
    }
  }

  if (urls.length === 0) {
    if (structuredPrivate) {
      return {
        ok: false,
        platform: 'tiktok',
        type: 'CAROUSEL',
        items: [],
        totalAvailable: 0,
        requestedIndex: null,
        errorCode: 'PRIVATE_VIDEO',
        errorMessage: `TikTok photo post is private or restricted (statusCode=${structuredStatusCode ?? 'private'}).`,
      };
    }
    const visibleText = extractVisibleText(html);
    if (isTikTokChallengeHtml(html, visibleText)) {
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
    if (visibleText.includes('log in to tiktok') || visibleText.includes('please log in')) {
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
    if (visibleText.includes('this account is private') || visibleText.includes('video currently unavailable')) {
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
    const isWafShell = /slardarwaf|tiktok_web_login_static\/slardar/i.test(html);
    return {
      ok: false,
      platform: 'tiktok',
      type: 'CAROUSEL',
      items: [],
      totalAvailable: 0,
      requestedIndex: null,
      errorCode: 'UNAVAILABLE',
      errorMessage: structuredUnavailable
        ? `TikTok reported this photo post as unavailable (statusCode=${structuredStatusCode}).`
        : isWafShell
          ? 'TikTok returned a SlardarWAF client-side shell without public imagePost metadata. WA AGENT does not solve WAF/JS challenges or bypass platform protections.'
          : 'TikTok returned a page shell without public photo metadata (no webapp.video-detail/imagePost exposed anonymously). WA AGENT does not bypass platform protections.',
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
 * Priority:
 *  1) Canonical `/photo/` public HTML metadata (`__UNIVERSAL_DATA_FOR_REHYDRATION__` / `SIGI_STATE`).
 *  2) Equivalent `/video/<id>` URL checked passively ONLY if `/photo/` returns UNAVAILABLE,
 *     and accepted ONLY when real `imagePost` image slides are publicly exposed.
 */
export async function resolveTikTokPhotoCarousel(
  rawUrl: string,
  fetchImpl?: FetchLike
): Promise<CarouselResolutionResult> {
  let primary: CarouselResolutionResult;
  try {
    const res = await safePublicFetchBuffer(rawUrl, {
      maxBytes: 4 * 1024 * 1024,
      timeoutMs: 15_000,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      fetchImpl,
    });
    primary = parseTikTokPhotoHtml(res.buffer.toString('utf8'));
  } catch (err) {
    const classified = classifyPublicFetchError(err);
    return {
      ok: false,
      platform: 'tiktok',
      type: 'CAROUSEL',
      items: [],
      totalAvailable: 0,
      requestedIndex: null,
      errorCode: classified.errorCode,
      errorMessage: `Failed to fetch public TikTok photo page: ${classified.message}`,
    };
  }

  if (primary.ok || primary.errorCode !== 'UNAVAILABLE') {
    return primary;
  }

  // Passive check of equivalent /video/<id> URL ONLY to look for genuine `imagePost` slides.
  // Never converts /photo/ to /video/ and pretends a video/cover/audio is a slideshow.
  if (!/\/photo\/\d+/i.test(rawUrl)) {
    return primary;
  }
  const equivVideoUrl = rawUrl.replace(/\/photo\/(\d+)/i, '/video/$1');
  try {
    const vRes = await safePublicFetchBuffer(equivVideoUrl, {
      maxBytes: 4 * 1024 * 1024,
      timeoutMs: 15_000,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      fetchImpl,
    });
    const parsedVideo = parseTikTokPhotoHtml(vRes.buffer.toString('utf8'));
    if (parsedVideo.ok && parsedVideo.items.length > 0) {
      return parsedVideo;
    }
    if (
      parsedVideo.errorCode === 'BOT_VERIFICATION' ||
      parsedVideo.errorCode === 'LOGIN_REQUIRED' ||
      parsedVideo.errorCode === 'PRIVATE_VIDEO'
    ) {
      return parsedVideo;
    }
    return {
      ...primary,
      errorMessage: `${primary.errorMessage} Equivalent /video/ page also did not expose public imagePost metadata.`,
    };
  } catch (err) {
    const classified = classifyPublicFetchError(err);
    if (classified.errorCode === 'RATE_LIMITED' || classified.errorCode === 'LOGIN_REQUIRED') {
      return {
        ok: false,
        platform: 'tiktok',
        type: 'CAROUSEL',
        items: [],
        totalAvailable: 0,
        requestedIndex: null,
        errorCode: classified.errorCode,
        errorMessage: `Failed checking equivalent TikTok /video/ page: ${classified.message}`,
      };
    }
    return primary;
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
    const visibleText = extractVisibleText(html);
    if (isInstagramChallengeHtml(html, visibleText)) {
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
    if (
      visibleText.includes('this account is private') ||
      visibleText.includes("sorry, this page isn't available") ||
      visibleText.includes('sorry, this page isn’t available') ||
      /"is_private"\s*:\s*true/i.test(html)
    ) {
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
    const isLoginWall =
      /<form[^>]+id=["']loginForm["']/i.test(html) ||
      /"message"\s*:\s*"login_required"/i.test(html) ||
      /"require_login"\s*:\s*true/i.test(html) ||
      visibleText.includes('please log in to view') ||
      visibleText.includes('log in to instagram');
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
      errorMessage: 'Instagram did not expose public direct media URLs in the HTML page (may require fallback extraction, sign-in, or be removed).',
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
    const classified = classifyPublicFetchError(err);
    return {
      ok: false,
      platform: 'instagram',
      type: 'CAROUSEL',
      items: [],
      totalAvailable: 0,
      requestedIndex,
      errorCode: classified.errorCode,
      errorMessage: `Failed to fetch public Instagram post page: ${classified.message}`,
    };
  }
}

interface YtDlpThumbEntry {
  url?: string;
  width?: number;
  height?: number;
}

interface YtDlpFormatEntry {
  url?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  height?: number;
  width?: number;
}

interface YtDlpInstagramEntry {
  _type?: string;
  url?: string;
  ext?: string;
  formats?: YtDlpFormatEntry[];
  thumbnails?: YtDlpThumbEntry[];
  thumbnail?: string;
  entries?: YtDlpInstagramEntry[];
}

/**
 * Selects the best full-resolution uncropped Instagram image URL from yt-dlp thumbnails.
 * Prefers original URLs without Instagram `stp=` resize/crop parameters, then largest area.
 */
export function pickBestInstagramThumbnailUrl(thumbnails: YtDlpThumbEntry[] | undefined, fallback?: string): string | null {
  const candidates = (thumbnails ?? []).filter((t): t is YtDlpThumbEntry & { url: string } =>
    typeof t?.url === 'string' && /^https?:\/\//i.test(t.url)
  );
  if (candidates.length === 0) {
    return typeof fallback === 'string' && /^https?:\/\//i.test(fallback) ? fallback : null;
  }

  const score = (t: YtDlpThumbEntry & { url: string }): number => {
    try {
      const parsed = new URL(t.url);
      const stp = parsed.searchParams.get('stp');
      const area = (Number(t.width) || 0) * (Number(t.height) || 0);
      if (!stp) return 10_000_000 + area;
      if (area > 0) return area;
      const sizeMatch = stp.match(/[ps](\d+)x(\d+)/i);
      const parsedArea = sizeMatch ? Number(sizeMatch[1]) * Number(sizeMatch[2]) : 0;
      const isCropped = /(^|_)c\d+/i.test(stp);
      return isCropped ? parsedArea : parsedArea + 500_000;
    } catch {
      return 0;
    }
  };

  candidates.sort((a, b) => score(b) - score(a));
  return candidates[0].url;
}

function pickBestInstagramVideoUrl(entry: YtDlpInstagramEntry): string | null {
  const fmts = (entry.formats ?? []).filter(
    (f): f is YtDlpFormatEntry & { url: string } =>
      typeof f?.url === 'string' &&
      /^https?:\/\//i.test(f.url) &&
      f.vcodec !== 'none'
  );
  if (fmts.length === 0) {
    return typeof entry.url === 'string' && /\.(mp4|mov|webm)(\?|$)/i.test(entry.url) ? entry.url : null;
  }
  const muxedMp4 = fmts
    .filter((f) => f.ext === 'mp4' && f.acodec && f.acodec !== 'none')
    .sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0));
  if (muxedMp4[0]) return muxedMp4[0].url;
  const anyMp4 = fmts
    .filter((f) => f.ext === 'mp4')
    .sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0));
  if (anyMp4[0]) return anyMp4[0].url;
  return fmts[fmts.length - 1].url;
}

/**
 * Parses anonymous `yt-dlp --ignore-no-formats-error --dump-single-json --no-download`
 * output for Instagram posts/carousels (supports photos, videos, mixed carousels, and img_index).
 */
export function parseYtDlpInstagramJson(
  rawJson: string,
  requestedIndex: number | null = null
): CarouselResolutionResult {
  let parsed: YtDlpInstagramEntry;
  try {
    parsed = JSON.parse(rawJson) as YtDlpInstagramEntry;
  } catch {
    return {
      ok: false,
      platform: 'instagram',
      type: 'CAROUSEL',
      items: [],
      totalAvailable: 0,
      requestedIndex,
      errorCode: 'UNAVAILABLE',
      errorMessage: 'Instagram public metadata response was invalid JSON.',
    };
  }

  const rawEntries =
    parsed._type === 'playlist' && Array.isArray(parsed.entries)
      ? parsed.entries.filter((e): e is YtDlpInstagramEntry => Boolean(e && typeof e === 'object'))
      : [parsed];

  const items: ResolvedCarouselItem[] = [];
  for (const entry of rawEntries) {
    const videoUrl = pickBestInstagramVideoUrl(entry);
    if (videoUrl) {
      items.push({ index: items.length + 1, url: videoUrl, kind: 'VIDEO' });
      continue;
    }
    const imgUrl = pickBestInstagramThumbnailUrl(entry.thumbnails, entry.thumbnail);
    if (imgUrl && !/^https?:\/\/(www\.)?instagram\.com\/(p|reel|reels)\//i.test(imgUrl)) {
      items.push({ index: items.length + 1, url: imgUrl, kind: 'IMAGE' });
    }
  }

  if (items.length === 0) {
    return {
      ok: false,
      platform: 'instagram',
      type: 'CAROUSEL',
      items: [],
      totalAvailable: 0,
      requestedIndex,
      errorCode: 'UNAVAILABLE',
      errorMessage: 'Instagram did not expose any public image or video slides anonymously.',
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
 * Resolves public Instagram posts/carousels (including photo slides where yt-dlp normally
 * errors with "No video formats found") via anonymous `yt-dlp --ignore-no-formats-error --dump-single-json`.
 * Strictly zero cookies, zero login, zero CAPTCHA/rate-limit bypass.
 */
export async function resolveInstagramMediaViaYtDlp(
  caps: BotPlatformCapabilities,
  rawUrl: string,
  requestedIndex: number | null = null,
  opts?: { timeoutMs?: number }
): Promise<CarouselResolutionResult> {
  const resolved = resolveYtDlpInvocation(caps);
  if (!resolved.ok) {
    return {
      ok: false,
      platform: 'instagram',
      type: 'CAROUSEL',
      items: [],
      totalAvailable: 0,
      requestedIndex,
      errorCode: 'UNAVAILABLE',
      errorMessage: resolved.errorMessage ?? 'yt-dlp is not available for Instagram carousel fallback.',
    };
  }
  try {
    const res = await runMediaCommand(
      resolved.command,
      [
        ...resolved.prefixArgs,
        '--no-warnings',
        '--ignore-no-formats-error',
        '--dump-single-json',
        '--no-download',
        '--socket-timeout',
        '15',
        '--retries',
        '1',
        rawUrl,
      ],
      { timeoutMs: opts?.timeoutMs ?? 45_000, retries: 0, maxBuffer: 12 * 1024 * 1024 }
    );
    return parseYtDlpInstagramJson(res.stdout, requestedIndex);
  } catch (err) {
    const classified = classifyYtDlpError(err);
    const mappedCode: CarouselResolutionResult['errorCode'] =
      classified.category === 'BOT_VERIFICATION'
        ? 'BOT_VERIFICATION'
        : classified.category === 'LOGIN_REQUIRED'
          ? 'LOGIN_REQUIRED'
          : classified.category === 'PRIVATE_VIDEO'
            ? 'PRIVATE_VIDEO'
            : classified.category === 'RATE_LIMITED'
              ? 'RATE_LIMITED'
              : classified.category === 'UNSUPPORTED_FORMAT'
                ? 'UNSUPPORTED_FORMAT'
                : classified.category === 'NETWORK_ERROR'
                  ? 'NETWORK_ERROR'
                  : 'UNAVAILABLE';
    return {
      ok: false,
      platform: 'instagram',
      type: 'CAROUSEL',
      items: [],
      totalAvailable: 0,
      requestedIndex,
      errorCode: mappedCode,
      errorMessage: classified.userMessage,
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

export interface CarouselDeliveryItemResult {
  index: number;
  kind: 'IMAGE' | 'VIDEO';
  ok: boolean;
  messageId: string | null;
  error: string | null;
}

export interface CarouselDeliverySummary {
  total: number;
  sent: number;
  acknowledged: number;
  failed: number;
  itemResults: CarouselDeliveryItemResult[];
  errors: string[];
}

/**
 * Sequentially downloads, validates, and delivers ALL resolved Instagram carousel items
 * (images + videos in original order) with strict per-item acknowledgement verification
 * and fault isolation. Never crops images, never converts videos to photos, never drops
 * remaining items when one item fails, and spaces sends politely without parallel bursts.
 */
export async function deliverInstagramCarouselItems(
  items: ResolvedCarouselItem[],
  opts: {
    accountId: string;
    capabilities: BotPlatformCapabilities;
    maxVideoBytes: number;
    sendMedia: (payload: {
      kind: 'image' | 'video';
      buffer: Buffer;
      mimeType: string;
      fileName: string;
    }) => Promise<{ messageId: string | null; confirmed: boolean; error?: string | null }>;
    fetchImpl?: FetchLike;
    delayMs?: number;
    videoTimeoutMs?: number;
  }
): Promise<CarouselDeliverySummary> {
  const delayMs = opts.delayMs ?? 350;
  let sent = 0;
  let acknowledged = 0;
  let failed = 0;
  const itemResults: CarouselDeliveryItemResult[] = [];
  const errors: string[] = [];

  const igTempDir = items.some((i) => i.kind === 'VIDEO')
    ? createAccountMediaTempDir(opts.accountId, 'ig-carousel')
    : null;

  try {
    for (let pos = 0; pos < items.length; pos += 1) {
      const item = items[pos];
      if (pos > 0 && delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      try {
        if (item.kind === 'IMAGE') {
          const img = await fetchValidatedImage(item.url, { fetchImpl: opts.fetchImpl });
          const sendRes = await opts.sendMedia({
            kind: 'image',
            buffer: img.buffer,
            mimeType: img.mimeType,
            fileName: `slide-${item.index}.${img.ext}`,
          });
          if (!sendRes || sendRes.confirmed !== true || !sendRes.messageId) {
            throw new Error(sendRes?.error || 'WhatsApp did not acknowledge image delivery.');
          }
          sent += 1;
          acknowledged += 1;
          itemResults.push({
            index: item.index,
            kind: 'IMAGE',
            ok: true,
            messageId: sendRes.messageId,
            error: null,
          });
        } else {
          if (!igTempDir) {
            throw new Error('Video temporary directory is unavailable.');
          }
          const vid = await fetchValidatedMediaToFile(item.url, igTempDir, {
            expectedKind: 'VIDEO',
            maxBytes: opts.maxVideoBytes,
            fetchImpl: opts.fetchImpl,
          });
          const playable = await ensurePlayableWhatsAppMp4(opts.capabilities, vid.filePath, igTempDir, {
            timeoutMs: opts.videoTimeoutMs ?? 120_000,
          });
          if (!playable.ok) {
            throw new Error(playable.error || 'Video slide failed MP4 integrity verification.');
          }
          const buffer = fs.readFileSync(playable.filePath);
          const sendRes = await opts.sendMedia({
            kind: 'video',
            buffer,
            mimeType: playable.mimeType,
            fileName: `slide-${item.index}.mp4`,
          });
          if (!sendRes || sendRes.confirmed !== true || !sendRes.messageId) {
            throw new Error(sendRes?.error || 'WhatsApp did not acknowledge video delivery.');
          }
          sent += 1;
          acknowledged += 1;
          itemResults.push({
            index: item.index,
            kind: 'VIDEO',
            ok: true,
            messageId: sendRes.messageId,
            error: null,
          });
        }
      } catch (itemErr) {
        const msg = sanitizeErrorMessage(itemErr);
        failed += 1;
        errors.push(`Slide ${item.index}: ${msg}`);
        itemResults.push({
          index: item.index,
          kind: item.kind,
          ok: false,
          messageId: null,
          error: msg,
        });
      }
    }
  } finally {
    if (igTempDir) {
      fs.rmSync(igTempDir, { recursive: true, force: true });
    }
  }

  return {
    total: items.length,
    sent,
    acknowledged,
    failed,
    itemResults,
    errors,
  };
}

export interface GalleryDlInvocationResult {
  ok: boolean;
  command?: string;
  prefixArgs?: string[];
  reason?: string;
}

export interface LocalPhotoFileItem {
  index: number;
  filePath: string;
  mimeType: string;
  ext: string;
  sizeBytes: number;
}

export interface GalleryDlPhotoResolutionResult {
  ok: boolean;
  available: boolean;
  items: LocalPhotoFileItem[];
  rejectedFiles: string[];
  errorCode?: CarouselResolutionResult['errorCode'];
  errorMessage?: string;
}

/**
 * Checks whether an optional external `gallery-dl` binary is installed on the host runtime.
 * Never bundles Python or large binaries into the Android APK and never treats it as mandatory.
 */
export function resolveGalleryDlInvocation(opts?: {
  overridePath?: string | null;
  binDir?: string;
}): GalleryDlInvocationResult {
  const candidates: string[] = [];
  if (opts?.overridePath) {
    candidates.push(opts.overridePath);
  }
  const binDir = opts?.binDir ?? path.join(process.cwd(), 'bin');
  const exeName = process.platform === 'win32' ? 'gallery-dl.exe' : 'gallery-dl';
  candidates.push(path.join(binDir, exeName));

  const pathEnv = process.env.PATH ?? '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (dir.trim()) {
      candidates.push(path.join(dir.trim(), exeName));
    }
  }

  for (const candidate of candidates) {
    if (isFileExecutable(candidate)) {
      return { ok: true, command: candidate, prefixArgs: [] };
    }
  }
  return {
    ok: false,
    reason: 'Optional external downloader "gallery-dl" is not installed on this runtime.',
  };
}

function classifyGalleryDlError(err: unknown): {
  errorCode: CarouselResolutionResult['errorCode'];
  message: string;
} {
  const e = err as { stderr?: unknown; stdout?: unknown; message?: unknown } | null;
  const raw = [e?.stderr, e?.stdout, e?.message]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join('\n');
  const safe = sanitizeErrorMessage(raw || err);
  const low = raw.toLowerCase();

  if (/429|too many requests|rate.?limit/.test(low)) {
    return {
      errorCode: 'RATE_LIMITED',
      message: 'gallery-dl hit upstream rate limit (HTTP 429). Wait before retrying.',
    };
  }
  if (/authorizationerror|login|sign in|cookies? (?:are )?required|http redirect to login|401/.test(low)) {
    return {
      errorCode: 'LOGIN_REQUIRED',
      message: 'TikTok requires login/authentication for this photo post. WA AGENT does not bypass login.',
    };
  }
  if (/captcha|verify to continue|bot check|challenge/.test(low)) {
    return {
      errorCode: 'BOT_VERIFICATION',
      message: 'TikTok requested bot/CAPTCHA verification. WA AGENT does not bypass platform protections.',
    };
  }
  if (/private|statuscode=10204|statuscode=10216|statuscode=10221|statuscode=10222/.test(low)) {
    return {
      errorCode: 'PRIVATE_VIDEO',
      message: 'TikTok photo post is private or restricted.',
    };
  }
  if (/timed? ?out|econnreset|enotfound|network|connection error/.test(low)) {
    return {
      errorCode: 'NETWORK_ERROR',
      message: `gallery-dl network/timeout error: ${safe.slice(0, 180)}`,
    };
  }
  return {
    errorCode: 'UNAVAILABLE',
    message: `gallery-dl could not extract public TikTok photos: ${safe.slice(0, 200)}`,
  };
}

function listFilesSortedRecursive(dir: string, maxDepth = 2, depth = 0): string[] {
  if (depth > maxDepth || !fs.existsSync(dir)) return [];
  const results: string[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesSortedRecursive(full, maxDepth, depth + 1));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

/**
 * Optional external `gallery-dl` fallback adapter for TikTok `/photo/` slideshows.
 * Strictly anonymous (no cookies, no login, no proxy evasion), disables companion audio,
 * sorts files in deterministic slide order, validates magic bytes on every file,
 * and NEVER treats exit code 0 alone as success when 0 valid images were produced.
 */
export async function resolveTikTokPhotosViaGalleryDl(
  rawUrl: string,
  targetDir: string,
  opts?: {
    timeoutMs?: number;
    invocation?: GalleryDlInvocationResult;
    runCommand?: (command: string, args: string[], runOpts: { timeoutMs: number; retries: number; maxBuffer: number }) => Promise<{ stdout: string; stderr: string }>;
  }
): Promise<GalleryDlPhotoResolutionResult> {
  const inv = opts?.invocation ?? resolveGalleryDlInvocation();
  if (!inv.ok || !inv.command) {
    return {
      ok: false,
      available: false,
      items: [],
      rejectedFiles: [],
      errorCode: 'UNAVAILABLE',
      errorMessage: inv.reason ?? 'Optional external downloader "gallery-dl" is not installed on this runtime.',
    };
  }

  const args = [
    ...(inv.prefixArgs ?? []),
    '--no-mtime',
    '--option',
    'extractor.tiktok.audio=false',
    '--option',
    'extractor.tiktok.photos=true',
    '--directory',
    targetDir,
    '--filename',
    '{num:>04}_{id}.{extension}',
    '--retries',
    '1',
    '--http-timeout',
    '15',
    '--',
    rawUrl,
  ];

  const execFn = opts?.runCommand ?? ((cmd, a, o) => runMediaCommand(cmd, a, o));
  try {
    await execFn(inv.command, args, {
      timeoutMs: opts?.timeoutMs ?? 60_000,
      retries: 0,
      maxBuffer: 4 * 1024 * 1024,
    });
  } catch (err) {
    const classified = classifyGalleryDlError(err);
    return {
      ok: false,
      available: true,
      items: [],
      rejectedFiles: [],
      errorCode: classified.errorCode,
      errorMessage: classified.message,
    };
  }

  const allFiles = listFilesSortedRecursive(targetDir);
  const items: LocalPhotoFileItem[] = [];
  const rejectedFiles: string[] = [];

  for (const filePath of allFiles) {
    const base = path.basename(filePath).toLowerCase();
    // Ignore companion audio, metadata, and temp files explicitly
    if (/\.(mp3|m4a|ogg|opus|wav|json|txt|part|tmp|ytdl)$/.test(base)) {
      continue;
    }
    const check = verifyMediaFile(filePath, 12);
    if (!check.ok) {
      rejectedFiles.push(path.basename(filePath));
      continue;
    }
    const sig = detectMediaFileSignature(filePath);
    if (!sig.valid || (sig.kind !== 'IMAGE' && sig.kind !== 'GIF')) {
      rejectedFiles.push(path.basename(filePath));
      continue;
    }
    items.push({
      index: items.length + 1,
      filePath,
      mimeType: sig.mimeType,
      ext: sig.ext,
      sizeBytes: check.sizeBytes,
    });
  }

  if (items.length === 0) {
    return {
      ok: false,
      available: true,
      items: [],
      rejectedFiles,
      errorCode: 'UNAVAILABLE',
      errorMessage:
        rejectedFiles.length > 0
          ? `gallery-dl exited without any valid image files (${rejectedFiles.length} invalid/corrupt file(s) rejected).`
          : 'gallery-dl completed without producing any photo files.',
    };
  }

  return {
    ok: true,
    available: true,
    items,
    rejectedFiles,
  };
}

/**
 * Sequentially validates and delivers local photo files (e.g. from optional gallery-dl fallback)
 * with strict per-item WhatsApp acknowledgement verification and fault isolation.
 */
export async function deliverLocalPhotoItems(
  items: LocalPhotoFileItem[],
  opts: {
    sendMedia: (payload: {
      kind: 'image';
      buffer: Buffer;
      mimeType: string;
      fileName: string;
    }) => Promise<{ messageId: string | null; confirmed: boolean; error?: string | null }>;
    delayMs?: number;
  }
): Promise<CarouselDeliverySummary> {
  const delayMs = opts.delayMs ?? 350;
  let sent = 0;
  let acknowledged = 0;
  let failed = 0;
  const itemResults: CarouselDeliveryItemResult[] = [];
  const errors: string[] = [];

  for (let pos = 0; pos < items.length; pos += 1) {
    const item = items[pos];
    if (pos > 0 && delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    try {
      const check = verifyMediaFile(item.filePath, 12);
      if (!check.ok) {
        throw new Error(check.error ?? 'Photo file is missing or empty.');
      }
      const sig = detectMediaFileSignature(item.filePath);
      if (!sig.valid || (sig.kind !== 'IMAGE' && sig.kind !== 'GIF')) {
        throw new Error(`Invalid photo signature (${sig.mimeType}).`);
      }
      const buffer = fs.readFileSync(item.filePath);
      const sendRes = await opts.sendMedia({
        kind: 'image',
        buffer,
        mimeType: sig.mimeType,
        fileName: `slide-${item.index}.${sig.ext}`,
      });
      if (!sendRes || sendRes.confirmed !== true || !sendRes.messageId) {
        throw new Error(sendRes?.error || 'WhatsApp did not acknowledge image delivery.');
      }
      sent += 1;
      acknowledged += 1;
      itemResults.push({
        index: item.index,
        kind: 'IMAGE',
        ok: true,
        messageId: sendRes.messageId,
        error: null,
      });
    } catch (itemErr) {
      const msg = sanitizeErrorMessage(itemErr);
      failed += 1;
      errors.push(`Slide ${item.index}: ${msg}`);
      itemResults.push({
        index: item.index,
        kind: 'IMAGE',
        ok: false,
        messageId: null,
        error: msg,
      });
    }
  }

  return {
    total: items.length,
    sent,
    acknowledged,
    failed,
    itemResults,
    errors,
  };
}


