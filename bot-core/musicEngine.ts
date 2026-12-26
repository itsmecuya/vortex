import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BotPlatformCapabilities } from './types.ts';
import { buildYtDlpBaseArgs } from './plugins/ytdlpHelper.ts';
import {
  MediaExecError,
  resolveYtDlpInvocation,
  runMediaCommand,
} from './mediaExecEngine.ts';

const SEP = '|||';
const MAX_JOBS = 2;
export const WHATSAPP_SAFE_AUDIO_BYTES = 14 * 1024 * 1024;
const DEFAULT_SONG_CACHE_MB = 500;

export interface MusicTrackHit {
  id: string;
  url: string;
  title: string;
  author: string;
  seconds: number;
  views: number;
  ago: string;
  thumb: string;
}

export interface YtDlpAttempt {
  label: string;
  extra: string[];
}

export interface VerifiedSongFile {
  title: string;
  uploader: string;
  file: string;
  source: 'YouTube' | 'SoundCloud' | 'link';
  cacheHit: boolean;
}

export function extractYouTubeVideoId(source: string): string | null {
  const m = String(source || '').match(
    /(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/
  );
  return m ? m[1] : null;
}

export function fmtViews(n: number): string {
  const v = Number(n) || 0;
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(v);
}

export function fmtTime(sec: number): string {
  const s = Math.round(Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${rem}` : `${m}:${rem}`;
}

const FILLER_WORDS = new Set([
  'lyrics', 'lyric', 'official', 'audio', 'video', 'music', 'hd', 'hq', '4k',
  'full', 'song', 'remix', 'cover', 'version', 'slowed', 'reverb', 'sped',
  'remaster', 'remastered', 'explicit', 'live', 'visualizer', 'visualiser',
  'mv', 'ft', 'feat', 'featuring',
]);

export function meaningfulWords(text: string): Set<string> {
  return new Set(
    String(text || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 1 && !FILLER_WORDS.has(w))
  );
}

export function titlesMatch(expected: string, candidate: string): boolean {
  const e = meaningfulWords(expected);
  const c = meaningfulWords(candidate);
  if (!e.size || !c.size) return false;
  let shared = 0;
  for (const w of e) if (c.has(w)) shared++;
  return shared / Math.max(e.size, c.size) >= 0.5;
}

export function formatNowPlayingCard(track: MusicTrackHit, prefix: string): string {
  return [
    `╭──『 🎧 *ɴᴏᴡ ᴘʟᴀʏɪɴɢ* 』`,
    `│ 🎵 *${track.title}*`,
    track.author ? `│ 👤 ${track.author}` : null,
    track.seconds ? `│ ⏱️ ${fmtTime(track.seconds)}` : null,
    track.views ? `│ 👁️ ${fmtViews(track.views)} views${track.ago ? ` · ${track.ago}` : ''}` : null,
    `│ 🔗 ${track.url}`,
    `╰──『 ⬇️ _sending audio..._ 』`,
    ``,
    `_${prefix}lyrics ${track.title.slice(0, 40)} for the words_`,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

function isYouTubeArg(args: string[]): boolean {
  return args.some((a) => /youtube\.com|youtu\.be|ytsearch/i.test(String(a)));
}

function isInstagramArg(args: string[]): boolean {
  return args.some((a) => /instagram\.com/i.test(String(a)));
}

function isTikTokArg(args: string[]): boolean {
  return args.some((a) => /tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com/i.test(String(a)));
}

/**
 * Builds the multi-attempt yt-dlp fallback chain:
 * - YouTube: plain/cookies -> youtube:tv -> youtube:mweb -> (cookies+youtube:tv -> no-cookies)
 * - Drops dead rungs (`android_vr` 403 without PO token, `ios` SABR-only)
 * - Instagram & TikTok: adds mobile Safari user-agent rung
 */
export function buildYtDlpAttempts(args: string[], cookiesPath: string | null): YtDlpAttempt[] {
  const makeClient = (client: string, withCookies = false): YtDlpAttempt => ({
    label: `${withCookies ? 'cookies+' : ''}youtube:${client}`,
    extra: [
      ...(withCookies && cookiesPath ? ['--cookies', cookiesPath] : []),
      '--extractor-args',
      `youtube:player_client=${client}`,
    ],
  });

  const list: YtDlpAttempt[] = [
    {
      label: cookiesPath ? 'cookies' : 'plain',
      extra: cookiesPath ? ['--cookies', cookiesPath] : [],
    },
  ];

  if (isYouTubeArg(args)) {
    list.push(makeClient('tv'), makeClient('mweb'));
    if (cookiesPath) {
      list.push(makeClient('tv', true), { label: 'no-cookies', extra: [] });
    }
  } else if (cookiesPath) {
    list.push({ label: 'no-cookies', extra: [] });
  }

  if (isInstagramArg(args)) {
    list.push({
      label: 'instagram:mobile-ua',
      extra: [
        '--user-agent',
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      ],
    });
  }

  if (isTikTokArg(args)) {
    list.push({
      label: 'tiktok:mobile-ua',
      extra: [
        '--user-agent',
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
        '--referer',
        'https://www.tiktok.com/',
      ],
    });
  }

  return list;
}

export function isRetryableYtDlpError(err: unknown): boolean {
  const e = err as { message?: string; stderr?: string; killed?: boolean; signal?: string } | null;
  const msg = `${e?.message ?? ''}\n${e?.stderr ?? ''}`;
  // Never retry or rotate around authentication, bot verification, private content, rate limits, or invalid formats
  if (
    /sign in to confirm|not a bot|confirm you[’']re not a bot|captcha|login[_ ]required|please log in|members-only|private video|this account is private|age-restricted|copyright|http error 401|http error 429|429|rate.?limit|too many requests|unavailable|removed|no longer available|max-filesize|larger than max|unsupported url|not a valid|no video formats found/i.test(
      msg
    )
  ) {
    return false;
  }
  if (e?.killed || e?.signal) return true;
  return /requested format is not available|timed? ?out|etimedout|econnreset|econnrefused|socket|network|temporary failure/i.test(
    msg
  );
}

let activeYtDlpJobs = 0;
const ytDlpWaitQueue: Array<() => void> = [];

/**
 * Executes yt-dlp across the multi-attempt fallback chain with concurrency cap (2),
 * per-rung timeout, and `--max-downloads` exit-code 101 handling.
 */
export async function runYtDlpWithFallback(
  caps: BotPlatformCapabilities,
  args: string[],
  cookiesPath: string | null,
  opts?: { rungTimeoutMs?: number; signal?: AbortSignal }
): Promise<{ stdout: string; attemptLabel: string }> {
  const resolved = resolveYtDlpInvocation(caps);
  if (!resolved.ok) {
    throw new MediaExecError({
      code: resolved.errorCode ?? 'ENOENT',
      message: resolved.errorMessage ?? 'yt-dlp is not available on this runtime.',
      binary: 'yt-dlp',
    });
  }
  if (activeYtDlpJobs >= MAX_JOBS) {
    await new Promise<void>((resolve) => ytDlpWaitQueue.push(resolve));
  }
  activeYtDlpJobs++;
  try {
    const common = [
      '--no-playlist',
      '--no-warnings',
      '--no-simulate',
      '--restrict-filenames',
      '--no-progress',
      '--socket-timeout',
      '15',
      '--retries',
      '3',
      '--fragment-retries',
      '3',
    ];
    // Base args without cookies (cookies are applied per attempt rung)
    const baseNoCookies = buildYtDlpBaseArgs(caps, null);
    const tries = buildYtDlpAttempts(args, cookiesPath);
    const rungTimeout = opts?.rungTimeoutMs ?? (isYouTubeArg(args) ? 180_000 : 120_000);
    let lastErr: unknown;

    for (let i = 0; i < tries.length; i++) {
      const rung = tries[i];
      try {
        const res = await runMediaCommand(
          resolved.command,
          [...resolved.prefixArgs, ...common, ...baseNoCookies, ...rung.extra, ...args],
          { timeoutMs: rungTimeout, maxBuffer: 20 * 1024 * 1024, signal: opts?.signal }
        );
        return { stdout: res.stdout, attemptLabel: rung.label };
      } catch (err) {
        lastErr = err;
        // Stop immediately on local permission, missing binary/interpreter, arch mismatch, or cancel
        if (
          err instanceof MediaExecError &&
          (err.code === 'EACCES' ||
            err.code === 'ENOENT' ||
            err.code === 'ARCH_MISMATCH' ||
            err.code === 'MISSING_INTERPRETER' ||
            err.code === 'CANCELLED')
        ) {
          throw err;
        }
        if (i === tries.length - 1 || !isRetryableYtDlpError(err)) {
          throw err;
        }
      }
    }
    throw lastErr;
  } finally {
    activeYtDlpJobs--;
    ytDlpWaitQueue.shift()?.();
  }
}

/**
 * Per-video-ID LRU MP3 cache to avoid redundant YouTube hits and speed up replays.
 */
export class SongCache {
  public readonly dir: string;
  private readonly capBytes: number;

  constructor(dir: string, capMb?: number) {
    this.dir = dir;
    const effectiveMb = capMb ?? (Number(process.env.SONG_CACHE_MB) || DEFAULT_SONG_CACHE_MB);
    this.capBytes = Math.max(10, effectiveMb) * 1024 * 1024;
  }

  private paths(id: string): { mp3: string; meta: string } {
    const safe = id.replace(/[^A-Za-z0-9_-]/g, '');
    return {
      mp3: path.join(this.dir, `${safe}.mp3`),
      meta: path.join(this.dir, `${safe}.json`),
    };
  }

  evict(): void {
    let entries: Array<{ p: string; meta: string; size: number; mtime: number }>;
    try {
      entries = fs
        .readdirSync(this.dir)
        .filter((f) => f.endsWith('.mp3'))
        .map((f) => {
          const p = path.join(this.dir, f);
          const st = fs.statSync(p);
          return { p, meta: p.replace(/\.mp3$/, '.json'), size: st.size, mtime: st.mtimeMs };
        });
    } catch {
      return;
    }
    let total = entries.reduce((sum, e) => sum + e.size, 0);
    for (const e of entries.sort((a, b) => a.mtime - b.mtime)) {
      if (total <= this.capBytes) break;
      total -= e.size;
      fs.promises.unlink(e.p).catch(() => undefined);
      fs.promises.unlink(e.meta).catch(() => undefined);
    }
  }

  get(id: string | null): { title: string; uploader: string; file: string } | null {
    if (!id) return null;
    const { mp3, meta } = this.paths(id);
    try {
      if (!fs.existsSync(mp3) || fs.statSync(mp3).size === 0) return null;
      const info = JSON.parse(fs.readFileSync(meta, 'utf8')) as { title?: string; uploader?: string };
      const tmpCopy = path.join(os.tmpdir(), `wa-agent-song-${crypto.randomBytes(6).toString('hex')}.mp3`);
      fs.copyFileSync(mp3, tmpCopy);
      const now = new Date();
      fs.utimesSync(mp3, now, now);
      return { title: info.title ?? '', uploader: info.uploader ?? '', file: tmpCopy };
    } catch {
      return null;
    }
  }

  put(id: string | null, song: { title: string; uploader: string; file: string }): void {
    if (!id || !song.file || !fs.existsSync(song.file)) return;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const { mp3, meta } = this.paths(id);
      fs.copyFileSync(song.file, mp3);
      fs.writeFileSync(meta, JSON.stringify({ title: song.title, uploader: song.uploader }), 'utf8');
      this.evict();
    } catch {
      // Non-fatal cache put failure
    }
  }

  delete(id: string | null): void {
    if (!id) return;
    const { mp3, meta } = this.paths(id);
    fs.promises.unlink(mp3).catch(() => undefined);
    fs.promises.unlink(meta).catch(() => undefined);
  }
}

export async function probeAudioSeconds(ffprobePath: string | null, filePath: string): Promise<number> {
  if (!ffprobePath) return 0;
  try {
    const { stdout } = await runMediaCommand(
      ffprobePath,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', filePath],
      { timeoutMs: 30_000 }
    );
    return Number(stdout.trim()) || 0;
  } catch {
    return 0;
  }
}

/**
 * Verifies a downloaded MP3 via FFprobe duration and compresses anything over WhatsApp's
 * 14 MB safe threshold (96k stereo -> 64k mono). Cleans up rejected files automatically.
 */
export async function verifyAndCompressAudio(
  caps: BotPlatformCapabilities,
  filePath: string,
  expectedSeconds = 0
): Promise<string> {
  let current = filePath;
  const steps: Array<{ bitrate: string | null; mono: boolean }> = [
    { bitrate: null, mono: false },
    { bitrate: '96k', mono: false },
    { bitrate: '64k', mono: true },
  ];

  for (const step of steps) {
    if (step.bitrate) {
      if (fs.statSync(current).size <= WHATSAPP_SAFE_AUDIO_BYTES) break;
      if (!caps.ffmpeg) break;
      const out = path.join(os.tmpdir(), `wa-agent-aud-${crypto.randomBytes(6).toString('hex')}.mp3`);
      await runMediaCommand(
        caps.ffmpeg,
        [
          '-y',
          '-v',
          'error',
          '-i',
          current,
          '-vn',
          '-b:a',
          step.bitrate,
          ...(step.mono ? ['-ac', '1'] : []),
          out,
        ],
        { timeoutMs: 120_000 }
      );
      fs.promises.unlink(current).catch(() => undefined);
      current = out;
    }
  }

  if (caps.ffprobe) {
    const seconds = await probeAudioSeconds(caps.ffprobe, current);
    const tolerance = Math.max(15, expectedSeconds * 0.15);
    if (seconds < 5 || (expectedSeconds > 0 && Math.abs(seconds - expectedSeconds) > tolerance)) {
      fs.promises.unlink(current).catch(() => undefined);
      throw new Error(
        `Downloaded audio failed verification (${Math.round(seconds)}s${
          expectedSeconds ? `, expected ~${Math.round(expectedSeconds)}s` : ''
        }).`
      );
    }
  }
  return current;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timed out')), ms)),
  ]);
}

/**
 * Searches YouTube via `yt-search` (2 attempts) and falls back to `yt-dlp ytsearch --flat-playlist`.
 */
export async function searchYouTubeTracks(
  caps: BotPlatformCapabilities,
  cookiesPath: string | null,
  query: string,
  limit = 8
): Promise<MusicTrackHit[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      type YtSearchResult = {
        videos?: Array<{
          videoId: string;
          url: string;
          title: string;
          author?: { name?: string };
          seconds?: number;
          views?: number;
          ago?: string;
          thumbnail?: string;
          image?: string;
        }>;
      };
      type YtSearchFn = (opts: { query: string; pages: number }) => Promise<YtSearchResult>;
      const ytsMod = (await import('yt-search')) as unknown as { default?: YtSearchFn } | YtSearchFn;
      const searchFn: YtSearchFn | undefined = typeof ytsMod === 'function' ? ytsMod : ytsMod.default;
      if (searchFn) {
        const res = await withTimeout(searchFn({ query, pages: 1 }), 15_000);
        const hits = (res.videos ?? []).slice(0, limit).map((v) => ({
          id: v.videoId,
          url: v.url,
          title: v.title,
          author: v.author?.name ?? '',
          seconds: v.seconds ?? 0,
          views: v.views ?? 0,
          ago: v.ago ?? '',
          thumb: v.thumbnail || v.image || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
        }));
        if (hits.length > 0) return hits;
      }
    } catch {
      // Retry or fall back to yt-dlp
    }
  }

  if (!caps.ytDlp) return [];
  const { stdout } = await runYtDlpWithFallback(
    caps,
    [
      `ytsearch${Math.min(limit, 5)}:${query}`,
      '--flat-playlist',
      '--simulate',
      '--print',
      `%(id)s${SEP}%(title)s${SEP}%(channel,uploader)s${SEP}%(duration)s${SEP}%(view_count)s`,
    ],
    cookiesPath,
    { rungTimeoutMs: 30_000 }
  );
  return stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [id, title, author, seconds, views] = line.split(SEP);
      return {
        id,
        url: `https://www.youtube.com/watch?v=${id}`,
        title,
        author: author === 'NA' ? '' : author,
        seconds: Number(seconds) || 0,
        views: Number(views) || 0,
        ago: '',
        thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      };
    });
}

export async function fetchLyricsLrclib(query: string, botName = 'WA AGENT'): Promise<{
  trackName: string;
  artistName: string;
  albumName?: string;
  plainLyrics: string;
} | null> {
  const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, {
    signal: AbortSignal.timeout(15_000),
    headers: { 'user-agent': `${botName} WhatsApp bot` },
  });
  if (!res.ok) {
    throw new Error(`Lyrics service answered HTTP ${res.status}. Try again later.`);
  }
  const list = (await res.json()) as Array<{
    trackName?: string;
    artistName?: string;
    albumName?: string;
    plainLyrics?: string;
  }>;
  const hit = (Array.isArray(list) ? list : []).find((x) => typeof x.plainLyrics === 'string' && x.plainLyrics.trim());
  if (!hit || !hit.plainLyrics) return null;
  return {
    trackName: hit.trackName || query,
    artistName: hit.artistName || 'Unknown',
    albumName: hit.albumName,
    plainLyrics: hit.plainLyrics.trim(),
  };
}

async function downloadAudioSource(
  caps: BotPlatformCapabilities,
  cookiesPath: string | null,
  cache: SongCache,
  source: string,
  extraArgs: string[],
  maxMb: number,
  maxSongMinutes: number,
  expectedSeconds = 0
): Promise<{ title: string; uploader: string; file: string; cacheHit: boolean }> {
  const id = extractYouTubeVideoId(source);
  const cached = cache.get(id);
  if (cached) {
    try {
      const verified = await verifyAndCompressAudio(caps, cached.file, expectedSeconds);
      return { ...cached, file: verified, cacheHit: true };
    } catch {
      cache.delete(id);
    }
  }

  const outBase = path.join(os.tmpdir(), `wa-agent-dl-${crypto.randomBytes(6).toString('hex')}`);
  const limitArgs: string[] = [];
  if (maxMb > 0) {
    limitArgs.push('--max-filesize', `${maxMb}M`);
  }
  if (maxSongMinutes > 0) {
    limitArgs.push('--match-filter', `duration <= ${maxSongMinutes * 60}`);
  }
  const { stdout } = await runYtDlpWithFallback(
    caps,
    [
      source,
      '-f',
      'bestaudio[abr<=160]/bestaudio/best',
      '-x',
      '--audio-format',
      'mp3',
      '--audio-quality',
      '128K',
      ...limitArgs,
      '--embed-metadata',
      ...extraArgs,
      '--print',
      `after_move:%(title)s${SEP}%(uploader)s${SEP}%(filepath)s`,
      '-o',
      `${outBase}.%(ext)s`,
    ],
    cookiesPath,
    { rungTimeoutMs: 180_000 }
  );

  const lastLine = stdout.trim().split('\n').filter(Boolean).pop() ?? '';
  const [rawTitle = '', rawUploader = '', filePath = ''] = lastLine.split(SEP);
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('[VALIDATION] Download finished without producing an output file.');
  }
  const fileSize = fs.statSync(filePath).size;
  if (fileSize === 0) {
    fs.promises.unlink(filePath).catch(() => undefined);
    throw new Error('[VALIDATION] Downloaded audio file is empty (0 bytes).');
  }

  let verifiedFile: string;
  try {
    verifiedFile = await verifyAndCompressAudio(caps, filePath, expectedSeconds);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(msg.startsWith('[VALIDATION]') ? msg : `[VALIDATION] ${msg}`);
  }
  const song = {
    title: rawTitle,
    uploader: rawUploader === 'NA' ? '' : rawUploader,
    file: verifiedFile,
    cacheHit: false,
  };
  cache.put(id, song);
  return song;
}

/**
 * Resolves a song by trying:
 *  1. Primary YouTube track (with LRU cache & multi-client fallback)
 *  2. Up to 2 matching alternate YouTube uploads (`titlesMatch`)
 *  3. SoundCloud (`scsearch5:`) verified with `titlesMatch`
 */
export async function fetchSongWithFallback(opts: {
  caps: BotPlatformCapabilities;
  cookiesPath: string | null;
  cache: SongCache;
  query: string;
  track: MusicTrackHit | null;
  alternates: MusicTrackHit[];
  maxMb: number;
  maxSongMinutes: number;
  prefix: string;
}): Promise<VerifiedSongFile> {
  const { caps, cookiesPath, cache, query, track, alternates, maxMb, maxSongMinutes, prefix } = opts;
  const targetTitle = track?.title || query;
  const candidates = [
    track,
    ...alternates.filter((a) => a.url && a.id !== track?.id && titlesMatch(targetTitle, a.title)).slice(0, 2),
  ].filter((t): t is MusicTrackHit => Boolean(t?.url));

  const errors: unknown[] = [];
  for (const candidate of candidates) {
    try {
      const song = await downloadAudioSource(
        caps,
        cookiesPath,
        cache,
        candidate.url,
        [],
        maxMb,
        maxSongMinutes,
        candidate.seconds || 0
      );
      return { ...song, source: 'YouTube' };
    } catch (err) {
      errors.push(err);
    }
  }

  let sc: { title: string; uploader: string; file: string; cacheHit: boolean };
  try {
    sc = await downloadAudioSource(
      caps,
      cookiesPath,
      cache,
      `scsearch5:${targetTitle}`,
      ['-f', 'bestaudio[format_id!*=preview]', '-i', '--max-downloads', '1'],
      maxMb,
      maxSongMinutes,
      0
    );
  } catch (err) {
    errors.push(err);
    throw errors[0] ?? err;
  }

  if (!titlesMatch(targetTitle, sc.title)) {
    fs.promises.unlink(sc.file).catch(() => undefined);
    throw new Error(
      `Couldn't find that exact track on SoundCloud either — try ${prefix}yts and ${prefix}play with the exact link.`
    );
  }
  return { ...sc, source: 'SoundCloud' };
}

export async function downloadDirectLinkAudio(opts: {
  caps: BotPlatformCapabilities;
  cookiesPath: string | null;
  cache: SongCache;
  url: string;
  maxMb: number;
  maxSongMinutes: number;
}): Promise<VerifiedSongFile> {
  const song = await downloadAudioSource(
    opts.caps,
    opts.cookiesPath,
    opts.cache,
    opts.url,
    [],
    opts.maxMb,
    opts.maxSongMinutes,
    0
  );
  return { ...song, source: 'link' };
}
