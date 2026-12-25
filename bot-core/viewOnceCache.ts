import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MessageKind } from './types.ts';
import { resolveSafeSubpath } from './security.ts';

const MAX_ENTRIES = 40;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_BYTES = 30 * 1024 * 1024;

export interface ViewOnceCacheEntry {
  id: string;
  file: string;
  type: 'image' | 'video' | 'audio' | 'document';
  kind: MessageKind;
  mediaKeyField: 'imageMessage' | 'videoMessage' | 'audioMessage' | 'documentMessage';
  mimeType: string;
  caption?: string | null;
  fileName?: string | null;
  ptt?: boolean;
  ts: number;
  sizeBytes: number;
}

type PersistedEntry = Omit<ViewOnceCacheEntry, 'file'> & { fileNameOnDisk: string };

/**
 * Per-account persistent view-once media vault.
 * Pre-downloads incoming view-once media to accounts/<id>/vo/ the moment it arrives
 * so `.vv`, `.save`, and emoji-save reactions can recover it even after WhatsApp
 * deletes the CDN copy or a quoted copy strips mediaKey/directPath.
 */
export class ViewOnceCache {
  private readonly dir: string;
  private readonly indexPath: string;
  private readonly entries = new Map<string, ViewOnceCacheEntry>();

  constructor(accountDataDir: string) {
    this.dir = resolveSafeSubpath(accountDataDir, 'vo');
    fs.mkdirSync(this.dir, { recursive: true });
    this.indexPath = resolveSafeSubpath(this.dir, 'index.json');
    this.load();
  }

  private persist(): void {
    try {
      const payload: Array<[string, PersistedEntry]> = [];
      for (const [id, entry] of this.entries) {
        const { file, ...rest } = entry;
        payload.push([id, { ...rest, fileNameOnDisk: path.basename(file) }]);
      }
      const tmp = `${this.indexPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmp, this.indexPath);
    } catch {
      // Non-fatal index write failure
    }
  }

  private load(): void {
    try {
      if (fs.existsSync(this.indexPath)) {
        const rows = JSON.parse(fs.readFileSync(this.indexPath, 'utf8')) as Array<[string, PersistedEntry]>;
        const now = Date.now();
        for (const [id, persisted] of rows) {
          if (!id || !persisted?.fileNameOnDisk) continue;
          const file = resolveSafeSubpath(this.dir, path.basename(persisted.fileNameOnDisk));
          if (now - persisted.ts < MAX_AGE_MS && fs.existsSync(file)) {
            const { fileNameOnDisk: _drop, ...rest } = persisted;
            this.entries.set(id, { ...rest, file });
          }
        }
      }
    } catch {
      // Fresh vault
    }

    // Remove orphan binary files not tracked in index
    try {
      const tracked = new Set(Array.from(this.entries.values()).map((e) => path.basename(e.file)));
      for (const f of fs.readdirSync(this.dir)) {
        if (f === 'index.json' || f === 'index.json.tmp') continue;
        if (!tracked.has(f)) {
          fs.rmSync(resolveSafeSubpath(this.dir, f), { force: true });
        }
      }
    } catch {
      // Ignore cleanup issues
    }
  }

  private drop(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    fs.promises.unlink(entry.file).catch(() => undefined);
  }

  private trim(): void {
    const cutoff = Date.now() - MAX_AGE_MS;
    for (const [id, entry] of this.entries) {
      if (entry.ts < cutoff) this.drop(id);
    }
    while (this.entries.size > MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (!oldest) break;
      this.drop(oldest);
    }
    this.persist();
  }

  async save(meta: {
    id: string;
    type: 'image' | 'video' | 'audio' | 'document';
    kind: MessageKind;
    mediaKeyField: 'imageMessage' | 'videoMessage' | 'audioMessage' | 'documentMessage';
    mimeType: string;
    caption?: string | null;
    fileName?: string | null;
    ptt?: boolean;
    buffer: Buffer;
  }): Promise<boolean> {
    if (!meta.id || !meta.buffer || meta.buffer.length === 0 || meta.buffer.length > MAX_BYTES) {
      return false;
    }
    if (this.has(meta.id)) return false;

    const hash = crypto.createHash('sha256').update(meta.id).digest('hex').slice(0, 8);
    const safeFile = `${meta.id.replace(/[^\w-]/g, '_')}_${hash}.bin`;
    const filePath = resolveSafeSubpath(this.dir, safeFile);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.promises.writeFile(tmpPath, meta.buffer);
    await fs.promises.rename(tmpPath, filePath);

    this.entries.set(meta.id, {
      id: meta.id,
      file: filePath,
      type: meta.type,
      kind: meta.kind,
      mediaKeyField: meta.mediaKeyField,
      mimeType: meta.mimeType,
      caption: meta.caption ?? null,
      fileName: meta.fileName ?? null,
      ptt: Boolean(meta.ptt),
      ts: Date.now(),
      sizeBytes: meta.buffer.length,
    });
    this.trim();
    return true;
  }

  get(id: string | null | undefined): ViewOnceCacheEntry | null {
    if (!id) return null;
    const entry = this.entries.get(id);
    if (!entry) return null;
    if (Date.now() - entry.ts >= MAX_AGE_MS || !fs.existsSync(entry.file)) {
      this.drop(id);
      this.persist();
      return null;
    }
    return { ...entry };
  }

  async read(id: string | null | undefined): Promise<Buffer | null> {
    const entry = this.get(id);
    if (!entry) return null;
    try {
      return await fs.promises.readFile(entry.file);
    } catch {
      return null;
    }
  }

  has(id: string | null | undefined): boolean {
    return Boolean(this.get(id));
  }

  size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
    try {
      for (const f of fs.readdirSync(this.dir)) {
        fs.rmSync(resolveSafeSubpath(this.dir, f), { force: true });
      }
    } catch {
      // Ignore cleanup errors during logout/reset
    }
  }
}
