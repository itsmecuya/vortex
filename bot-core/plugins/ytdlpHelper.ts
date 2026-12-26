import type { BotPlatformCapabilities } from '../types.ts';
import { sanitizeErrorMessage } from '../logger.ts';
import { MediaExecError } from '../mediaExecEngine.ts';

export type YtDlpFailureCategory =
  | 'EACCES'
  | 'ENOENT'
  | 'ARCH_MISMATCH'
  | 'MISSING_INTERPRETER'
  | 'FFMPEG_MISSING'
  | 'LOGIN_REQUIRED'
  | 'BOT_VERIFICATION'
  | 'PRIVATE_VIDEO'
  | 'UNSUPPORTED_FORMAT'
  | 'NO_AUDIO'
  | 'CORRUPT_MEDIA'
  | 'JS_RUNTIME'
  | 'UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'FILE_TOO_LARGE'
  | 'FFMPEG_ERROR'
  | 'NETWORK_ERROR'
  | 'UNKNOWN';

export interface ClassifiedYtDlpError {
  category: YtDlpFailureCategory;
  userMessage: string;
}

/**
 * Builds shared yt-dlp runtime flags (JS runtime for EJS challenges, FFmpeg path,
 * optional encrypted cookies file path). Never logs cookie paths or tokens.
 */
export function buildYtDlpBaseArgs(
  caps: BotPlatformCapabilities,
  cookiesPath: string | null
): string[] {
  const args: string[] = [];
  if (caps.jsRuntime) {
    args.push('--js-runtimes', `${caps.jsRuntime.runtime}:${caps.jsRuntime.path}`);
  }
  if (caps.ffmpeg) {
    args.push('--ffmpeg-location', caps.ffmpeg);
  }
  if (cookiesPath) {
    args.push('--cookies', cookiesPath);
  }
  return args;
}

/**
 * Classifies yt-dlp errors into honest, actionable categories without bypassing
 * authentication, CAPTCHA, or platform restrictions.
 */
export function classifyYtDlpError(
  err: unknown,
  opts?: { prefix?: string; query?: string }
): ClassifiedYtDlpError {
  if (err instanceof MediaExecError) {
    if (err.code === 'EACCES') {
      return { category: 'EACCES', userMessage: err.message };
    }
    if (err.code === 'ENOENT') {
      return { category: 'ENOENT', userMessage: err.message };
    }
    if (err.code === 'ARCH_MISMATCH') {
      return { category: 'ARCH_MISMATCH', userMessage: err.message };
    }
    if (err.code === 'MISSING_INTERPRETER') {
      return { category: 'MISSING_INTERPRETER', userMessage: err.message };
    }
    if (err.code === 'FFMPEG_MISSING') {
      return { category: 'FFMPEG_MISSING', userMessage: err.message };
    }
    if (err.code === 'INVALID_MEDIA') {
      return { category: 'CORRUPT_MEDIA', userMessage: err.message };
    }
    if (err.code === 'TIMEOUT') {
      return { category: 'NETWORK_ERROR', userMessage: err.message };
    }
  }

  const e = err as { stderr?: unknown; stdout?: unknown; message?: unknown; killed?: boolean; code?: unknown } | null;
  const raw = [e?.stderr, e?.message]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join('\n');
  const safe = sanitizeErrorMessage(raw || err);
  // Strip echoed CLI flags (e.g. `--ffmpeg-location /usr/bin/ffmpeg`) so they never trigger false FFMPEG_ERROR
  const sanitizedForMatch = raw.replace(/--ffmpeg-location\s+\S+/gi, '').replace(/\/usr\/bin\/ffmpeg\b/gi, '');
  const lower = sanitizedForMatch.toLowerCase();
  const safeQuery = opts?.query && !/^https?:\/\//i.test(opts.query.trim()) ? opts.query.trim() : '<song name>';
  const ytsHint = opts?.prefix ? ` Use "${opts.prefix}yts ${safeQuery}" for search links instead.` : '';

  if (String(e?.code ?? '') === 'EACCES' || lower.includes('eacces') || lower.includes('permission denied')) {
    return {
      category: 'EACCES',
      userMessage: 'Permission denied (EACCES) running yt-dlp. Ensure executable permission (+x) or Python 3 interpreter is available.',
    };
  }
  if (String(e?.code ?? '') === 'ENOEXEC' || String(e?.code ?? '') === 'EFTYPE' || lower.includes('exec format error')) {
    return {
      category: 'ARCH_MISMATCH',
      userMessage: `yt-dlp binary architecture does not match ${process.platform}/${process.arch}.`,
    };
  }
  if (String(e?.code ?? '') === 'ENOENT' && /python/i.test(lower)) {
    return {
      category: 'MISSING_INTERPRETER',
      userMessage: 'Missing Python 3 interpreter required to execute yt-dlp.',
    };
  }
  if (String(e?.code ?? '') === 'ENOENT' && lower.includes('yt-dlp')) {
    return {
      category: 'ENOENT',
      userMessage: 'yt-dlp binary was not found on PATH or bin/yt-dlp.',
    };
  }

  // Bot verification / CAPTCHA checks MUST precede generic login or FFmpeg checks
  if (
    lower.includes('sign in to confirm') ||
    lower.includes('not a bot') ||
    lower.includes('confirm you’re not a bot') ||
    lower.includes("confirm you're not a bot") ||
    lower.includes('bot check') ||
    lower.includes('captcha')
  ) {
    return {
      category: 'BOT_VERIFICATION',
      userMessage: `Platform blocked anonymous access with bot verification (LOGIN_REQUIRED). WA AGENT does not bypass authentication, CAPTCHA, or platform protections.${ytsHint}`,
    };
  }

  if (
    lower.includes('login_required') ||
    lower.includes('login required') ||
    lower.includes('please log in') ||
    lower.includes('please sign in') ||
    lower.includes('empty media response') ||
    lower.includes('requires authentication') ||
    lower.includes('sign in to view') ||
    lower.includes('http error 401') ||
    lower.includes('cookies are needed') ||
    lower.includes('use --cookies')
  ) {
    return {
      category: 'LOGIN_REQUIRED',
      userMessage: `This media requires login/authentication on the source platform. WA AGENT does not bypass login or access private content.${ytsHint}`,
    };
  }

  if (
    lower.includes('private video') ||
    lower.includes('this account is private') ||
    lower.includes('members-only') ||
    lower.includes('join this channel')
  ) {
    return {
      category: 'PRIVATE_VIDEO',
      userMessage: 'This media is private or members-only and cannot be accessed publicly.',
    };
  }

  if (
    lower.includes('http error 429') ||
    lower.includes('too many requests') ||
    lower.includes('rate limit') ||
    lower.includes('rate-limit')
  ) {
    return {
      category: 'RATE_LIMITED',
      userMessage: 'Platform rate-limited anonymous requests (HTTP 429 / RATE_LIMITED). Wait before trying again; WA AGENT does not bypass rate limits.',
    };
  }

  if (
    lower.includes('no video formats found') ||
    lower.includes('requested format is not available') ||
    lower.includes('unsupported url') ||
    lower.includes('no audio streams') ||
    lower.includes('does not contain any stream')
  ) {
    return {
      category: 'UNSUPPORTED_FORMAT',
      userMessage: `Source does not provide a supported downloadable format: ${safe.slice(0, 180)}`,
    };
  }

  if (
    lower.includes('no supported javascript runtime') ||
    lower.includes('js challenge') ||
    lower.includes('yt-dlp-ejs') ||
    lower.includes('signature solving failed')
  ) {
    return {
      category: 'JS_RUNTIME',
      userMessage: `yt-dlp failed solving a JavaScript challenge (${safe.slice(0, 180)}). Ensure a supported JS runtime (deno/node/bun) and yt-dlp-ejs are available.`,
    };
  }

  if (lower.includes('larger than max-filesize') || lower.includes('max-filesize')) {
    return {
      category: 'FILE_TOO_LARGE',
      userMessage: 'Media exceeds the configured maxMb size limit.',
    };
  }

  if (
    lower.includes('video unavailable') ||
    lower.includes('this video is unavailable') ||
    lower.includes('no longer available') ||
    lower.includes('removed by the uploader') ||
    lower.includes('age-restricted') ||
    lower.includes('not available in your country') ||
    lower.includes('copyright') ||
    lower.includes('http error 403') ||
    lower.includes('http error 404') ||
    lower.includes('http error 410')
  ) {
    return {
      category: 'UNAVAILABLE',
      userMessage: `Media is unavailable or restricted upstream: ${safe.slice(0, 200)}`,
    };
  }

  if (
    lower.includes('moov atom not found') ||
    lower.includes('invalid data found when processing input')
  ) {
    return {
      category: 'CORRUPT_MEDIA',
      userMessage: `Downloaded media appears corrupted or truncated: ${safe.slice(0, 180)}`,
    };
  }

  if (
    lower.includes('postprocessing:') ||
    lower.includes('ffprobe and ffmpeg not found') ||
    lower.includes('audio conversion failed') ||
    lower.includes('ffmpeg exited') ||
    lower.includes('error opening output')
  ) {
    return {
      category: 'FFMPEG_ERROR',
      userMessage: `Audio/video conversion failed in FFmpeg: ${safe.slice(0, 200)}`,
    };
  }

  if (
    e?.killed ||
    lower.includes('timed out') ||
    lower.includes('name or service not known') ||
    lower.includes('temporary failure in name resolution') ||
    lower.includes('connection reset') ||
    lower.includes('urlopen error') ||
    lower.includes('network is unreachable')
  ) {
    return {
      category: 'NETWORK_ERROR',
      userMessage: `Network error or timeout while fetching media: ${safe.slice(0, 200)}`,
    };
  }

  return {
    category: 'UNKNOWN',
    userMessage: `yt-dlp failed: ${safe.slice(0, 220)}`,
  };
}
