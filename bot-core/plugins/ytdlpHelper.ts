import type { BotPlatformCapabilities } from '../types.ts';
import { sanitizeErrorMessage } from '../logger.ts';

export type YtDlpFailureCategory =
  | 'BOT_VERIFICATION'
  | 'JS_RUNTIME'
  | 'UNAVAILABLE'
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
  const e = err as { stderr?: unknown; stdout?: unknown; message?: unknown; killed?: boolean } | null;
  const raw = [e?.stderr, e?.message]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join('\n');
  const safe = sanitizeErrorMessage(raw || err);
  const lower = raw.toLowerCase();
  const safeQuery = opts?.query && !/^https?:\/\//i.test(opts.query.trim()) ? opts.query.trim() : '<song name>';
  const ytsHint = opts?.prefix ? ` Use "${opts.prefix}yts ${safeQuery}" for search links instead.` : '';

  if (
    lower.includes('sign in to confirm') ||
    lower.includes('not a bot') ||
    lower.includes('login_required') ||
    lower.includes('confirm you’re not a bot')
  ) {
    return {
      category: 'BOT_VERIFICATION',
      userMessage: `YouTube blocked anonymous access with bot verification (LOGIN_REQUIRED). WA AGENT does not bypass authentication or CAPTCHA.${ytsHint} You can also try a public direct audio URL that does not require sign-in.`,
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
    lower.includes('private video') ||
    lower.includes('members-only') ||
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
    lower.includes('postprocessing:') ||
    lower.includes('ffprobe and ffmpeg not found') ||
    lower.includes('ffmpeg') ||
    lower.includes('audio conversion failed')
  ) {
    return {
      category: 'FFMPEG_ERROR',
      userMessage: `Audio conversion failed in FFmpeg: ${safe.slice(0, 200)}`,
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
