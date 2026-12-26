import crypto from 'node:crypto';
import fs from 'node:fs';
import { resolveSafeSubpath } from './security.ts';

export const AVATAR_MAX_BYTES = 512 * 1024; // 512 KB per avatar thumbnail
export const AVATAR_ACCOUNT_QUOTA_BYTES = 25 * 1024 * 1024; // 25 MB max per account
const AVATAR_FETCH_TIMEOUT_MS = 8_000;

const ALLOWED_HOST_SUFFIXES = ['.whatsapp.net', '.fbcdn.net', '.cdninstagram.com'];

export function isAllowedAvatarCdnUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_HOST_SUFFIXES.some((s) => host.endsWith(s));
  } catch {
    return false;
  }
}

export function detectImageExtension(buf: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  // WEBP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export function buildAvatarCacheFileKey(jid: string): string {
  const norm = jid.trim().toLowerCase();
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 32);
}

export function getAccountAvatarDir(dataDir: string, accountId: string): string {
  const dir = resolveSafeSubpath(dataDir, 'accounts', accountId, 'avatars');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function evictAvatarCacheIfNeeded(
  dataDir: string,
  accountId: string,
  quotaBytes = AVATAR_ACCOUNT_QUOTA_BYTES
): { evictedCount: number; totalBytes: number } {
  const dir = getAccountAvatarDir(dataDir, accountId);
  const entries = fs
    .readdirSync(dir)
    .filter((f) => /^[a-f0-9]{16,64}\.(jpg|png|webp)$/.test(f))
    .map((name) => {
      const full = resolveSafeSubpath(dir, name);
      const st = fs.statSync(full);
      return { name, full, size: st.size, mtimeMs: st.mtimeMs };
    })
    .sort((a, b) => a.mtimeMs - b.mtimeMs); // oldest first

  let totalBytes = entries.reduce((sum, e) => sum + e.size, 0);
  let evictedCount = 0;

  while (totalBytes > quotaBytes && entries.length > 0) {
    const victim = entries.shift()!;
    try {
      fs.unlinkSync(victim.full);
      totalBytes -= victim.size;
      evictedCount += 1;
    } catch {
      break;
    }
  }
  return { evictedCount, totalBytes };
}

export function saveAvatarBufferToDisk(params: {
  dataDir: string;
  accountId: string;
  jid: string;
  buffer: Buffer;
  quotaBytes?: number;
}): { fileName: string; sizeBytes: number } | null {
  if (!params.buffer || params.buffer.length === 0 || params.buffer.length > AVATAR_MAX_BYTES) {
    return null;
  }
  const ext = detectImageExtension(params.buffer);
  if (!ext) return null;

  const dir = getAccountAvatarDir(params.dataDir, params.accountId);
  const key = buildAvatarCacheFileKey(params.jid);
  const fileName = `${key}.${ext}`;
  const target = resolveSafeSubpath(dir, fileName);
  const tmp = resolveSafeSubpath(dir, `.tmp-${key}-${process.pid}.bin`);

  fs.writeFileSync(tmp, params.buffer);
  fs.renameSync(tmp, target);

  // Remove stale extensions for the same key only inside the isolated avatars dir
  for (const otherExt of ['jpg', 'png', 'webp']) {
    if (otherExt === ext) continue;
    const oldPath = resolveSafeSubpath(dir, `${key}.${otherExt}`);
    if (fs.existsSync(oldPath)) {
      try {
        fs.unlinkSync(oldPath);
      } catch {
        // non-fatal cleanup
      }
    }
  }

  evictAvatarCacheIfNeeded(params.dataDir, params.accountId, params.quotaBytes ?? AVATAR_ACCOUNT_QUOTA_BYTES);
  return { fileName, sizeBytes: params.buffer.length };
}

export function resolveLocalAvatarFile(
  dataDir: string,
  accountId: string,
  fileName: string | null | undefined
): string | null {
  if (!fileName) return null;
  if (fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) return null;
  if (!/^[a-f0-9]{16,64}\.(jpg|png|webp)$/.test(fileName)) return null;
  const base = fileName;
  try {
    const dir = resolveSafeSubpath(dataDir, 'accounts', accountId, 'avatars');
    const full = resolveSafeSubpath(dir, base);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      return full;
    }
  } catch {
    return null;
  }
  return null;
}

export async function downloadAndCacheAvatar(params: {
  dataDir: string;
  accountId: string;
  jid: string;
  url: string;
  fetchImpl?: typeof fetch;
}): Promise<string | null> {
  if (!isAllowedAvatarCdnUrl(params.url)) return null;
  const fetchFn = params.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AVATAR_FETCH_TIMEOUT_MS);
  try {
    const res = await fetchFn(params.url, { signal: controller.signal, redirect: 'error' });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct && !ct.startsWith('image/')) return null;
    const arr = await res.arrayBuffer();
    if (arr.byteLength === 0 || arr.byteLength > AVATAR_MAX_BYTES) return null;
    const saved = saveAvatarBufferToDisk({
      dataDir: params.dataDir,
      accountId: params.accountId,
      jid: params.jid,
      buffer: Buffer.from(arr),
    });
    return saved?.fileName ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function getAvatarDiskUsage(dataDir: string, accountId: string): { count: number; totalBytes: number } {
  try {
    const dir = resolveSafeSubpath(dataDir, 'accounts', accountId, 'avatars');
    if (!fs.existsSync(dir)) return { count: 0, totalBytes: 0 };
    const files = fs.readdirSync(dir).filter((f) => /^[a-f0-9]{16,64}\.(jpg|png|webp)$/.test(f));
    let totalBytes = 0;
    for (const f of files) {
      totalBytes += fs.statSync(resolveSafeSubpath(dir, f)).size;
    }
    return { count: files.length, totalBytes };
  } catch {
    return { count: 0, totalBytes: 0 };
  }
}
