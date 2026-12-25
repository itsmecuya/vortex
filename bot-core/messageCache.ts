import fs from 'node:fs';
import path from 'node:path';
import { BufferJSON, type WAMessage } from '@whiskeysockets/baileys';
import { resolveSafeSubpath } from './security.ts';

const GENERAL_MAX = 6000;
const GENERAL_TTL_MS = 12 * 60 * 60 * 1000;
const KEEP_MAX = 400;
const KEEP_TTL_MS = 24 * 60 * 60 * 1000;
const DISK_MAX = 1500;
const FLUSH_DEBOUNCE_MS = 20_000;

interface CacheEntry {
  msg: WAMessage;
  ts: number;
}

function cacheKey(chatId: string | null | undefined, id: string): string {
  return `${chatId ?? ''}|${id}`;
}

export function isViewOnceEnvelope(rawMsg: unknown): boolean {
  if (!rawMsg || typeof rawMsg !== 'object') return false;
  const m = rawMsg as Record<string, unknown>;
  if (m.viewOnceMessage || m.viewOnceMessageV2 || m.viewOnceMessageV2Extension) {
    return true;
  }
  const inner = (m.ephemeralMessage as { message?: Record<string, unknown> } | undefined)?.message ?? m;
  if (inner.viewOnceMessage || inner.viewOnceMessageV2 || inner.viewOnceMessageV2Extension) {
    return true;
  }
  for (const field of ['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage']) {
    const node = inner[field] as { viewOnce?: unknown } | undefined;
    if (node?.viewOnce === true) return true;
  }
  return false;
}

export function hasMediaNode(rawMsg: unknown): boolean {
  if (!rawMsg || typeof rawMsg !== 'object') return false;
  let cursor = rawMsg as Record<string, unknown>;
  for (let i = 0; i < 6; i++) {
    let stepped = false;
    for (const w of [
      'ephemeralMessage',
      'viewOnceMessage',
      'viewOnceMessageV2',
      'viewOnceMessageV2Extension',
      'documentWithCaptionMessage',
    ]) {
      const node = cursor[w] as { message?: Record<string, unknown> } | undefined;
      if (node?.message && typeof node.message === 'object') {
        cursor = node.message;
        stepped = true;
        break;
      }
    }
    if (!stepped) break;
  }
  return Boolean(
    cursor.imageMessage ||
      cursor.videoMessage ||
      cursor.audioMessage ||
      cursor.stickerMessage ||
      cursor.documentMessage
  );
}

/**
 * Tracks message IDs sent by the bot so linked-device echo events are ignored.
 */
export class SentMessageTracker {
  private readonly ids = new Set<string>();
  private readonly maxSize: number;

  constructor(maxSize = 1000) {
    this.maxSize = maxSize;
  }

  add(id: string | null | undefined): void {
    if (!id) return;
    this.ids.add(id);
    while (this.ids.size > this.maxSize) {
      const oldest = this.ids.values().next().value;
      if (!oldest) break;
      this.ids.delete(oldest);
    }
  }

  has(id: string | null | undefined): boolean {
    return Boolean(id && this.ids.has(id));
  }

  clear(): void {
    this.ids.clear();
  }
}

/**
 * Per-account message cache for:
 *  - Baileys retry requests (getMessage)
 *  - Original view-once message recovery by stanza ID (beats stripped quotes)
 *  - Status media listing and emoji-save lookups across phone/LID JID variants
 * Media-bearing entries are persisted atomically to accounts/<id>/msgcache.json
 * using Baileys BufferJSON so restarts do not lose recoverable originals.
 */
export class AccountMessageCache {
  private readonly general = new Map<string, CacheEntry>();
  private readonly keep = new Map<string, CacheEntry>();
  private readonly filePath: string;
  private dirty = false;
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(accountDataDir: string) {
    fs.mkdirSync(accountDataDir, { recursive: true });
    this.filePath = resolveSafeSubpath(accountDataDir, 'msgcache.json');
    this.load();
  }

  private trim(map: Map<string, CacheEntry>, max: number, maxAgeMs: number): void {
    if (map.size <= max) return;
    const cutoff = Date.now() - maxAgeMs;
    for (const [k, entry] of map) {
      if (map.size <= Math.floor(max * 0.9) && entry.ts > cutoff) break;
      map.delete(k);
    }
  }

  private isKeepWorthy(msg: WAMessage): boolean {
    const content = msg.message;
    if (!content) return false;
    return isViewOnceEnvelope(content) || (msg.key?.remoteJid === 'status@broadcast' && hasMediaNode(content));
  }

  set(msg: WAMessage | null | undefined): void {
    const id = msg?.key?.id;
    if (!id || !msg?.message) return;
    const key = cacheKey(msg.key.remoteJid, id);
    const entry: CacheEntry = { msg, ts: Date.now() };
    this.general.delete(key);
    this.general.set(key, entry);
    this.trim(this.general, GENERAL_MAX, GENERAL_TTL_MS);

    if (hasMediaNode(msg.message)) {
      this.scheduleFlush();
    }

    if (this.isKeepWorthy(msg)) {
      this.keep.delete(key);
      this.keep.set(key, entry);
      this.trim(this.keep, KEEP_MAX, KEEP_TTL_MS);
    }
  }

  get(chatId: string | null | undefined, id: string | null | undefined): WAMessage | null {
    if (!id) return null;
    const key = cacheKey(chatId, id);
    return this.general.get(key)?.msg ?? this.keep.get(key)?.msg ?? null;
  }

  /**
   * Lookup by message ID across all chats (handles phone-number vs LID JID mismatch).
   */
  find(id: string | null | undefined): WAMessage | null {
    if (!id) return null;
    const tail = `|${id}`;
    for (const map of [this.keep, this.general]) {
      for (const [k, entry] of map) {
        if (k.endsWith(tail)) return entry.msg;
      }
    }
    return null;
  }

  listStatuses(): Array<{ msg: WAMessage; ts: number }> {
    const out: Array<{ msg: WAMessage; ts: number }> = [];
    for (const entry of this.keep.values()) {
      if (entry.msg.key?.remoteJid === 'status@broadcast' && hasMediaNode(entry.msg.message)) {
        out.push(entry);
      }
    }
    return out.sort((a, b) => b.ts - a.ts);
  }

  size(): number {
    return this.general.size + this.keep.size;
  }

  private scheduleFlush(): void {
    this.dirty = true;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flush();
    }, FLUSH_DEBOUNCE_MS);
    this.flushTimer.unref?.();
  }

  flush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.dirty) return;
    this.dirty = false;
    try {
      const seen = new Set<string>();
      const rows: Array<[string, number, WAMessage]> = [];
      for (const map of [this.keep, this.general]) {
        for (const [k, entry] of map) {
          if (!seen.has(k) && hasMediaNode(entry.msg.message)) {
            seen.add(k);
            rows.push([k, entry.ts, entry.msg]);
          }
        }
      }
      rows.sort((a, b) => b[1] - a[1]);
      const json = JSON.stringify(rows.slice(0, DISK_MAX), (key, val) =>
        key === 'jpegThumbnail' ? undefined : BufferJSON.replacer(key, val)
      );
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, json, 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Non-fatal persistence error; keep in-memory cache intact
    }
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const rows = JSON.parse(raw, BufferJSON.reviver) as Array<[string, number, WAMessage]>;
      if (!Array.isArray(rows)) return;
      const now = Date.now();
      for (const row of rows.reverse()) {
        if (!Array.isArray(row) || row.length < 3) continue;
        const [k, ts, msg] = row;
        if (!msg?.message || typeof ts !== 'number') continue;
        const keepIt = this.isKeepWorthy(msg);
        if (now - ts > (keepIt ? KEEP_TTL_MS : GENERAL_TTL_MS)) continue;
        const entry: CacheEntry = { msg, ts };
        this.general.set(k, entry);
        if (keepIt) this.keep.set(k, entry);
      }
    } catch {
      // First run or unreadable cache file — start fresh
    }
  }

  clear(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.dirty = false;
    this.general.clear();
    this.keep.clear();
    try {
      fs.rmSync(this.filePath, { force: true });
      fs.rmSync(`${this.filePath}.tmp`, { force: true });
    } catch {
      // Ignore cleanup errors during logout/reset
    }
  }
}
