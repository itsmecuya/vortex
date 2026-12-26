/**
 * Isolated AI-Generated Media Store for WA AGENT.
 *
 * Strictly separated from WhatsApp archived media and SQLite message history:
 *   <dataDir>/ai-media/<safeAccountId>/
 *     ├── metadata.json
 *     └── <safeItemId>.<ext>
 *
 * Security invariants:
 * - Strict accountId and itemId validation + path.resolve containment check.
 * - Safe sanitized filenames (zero path traversal, control chars, or null bytes).
 * - Strict MIME allowlist and bounded max size (20 MB).
 * - Deleting an AI output never deletes WhatsApp archives, chats, or vault items.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type AiMediaKind = 'image' | 'audio' | 'video' | 'document';

export interface AiMediaItemRecord {
  id: string;
  accountId: string;
  kind: AiMediaKind;
  fileName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  source: 'ai_image_gen' | 'ai_image_edit' | 'ai_tts' | 'ai_doc_gen' | 'ai_upload';
  providerId: string | null;
  model: string | null;
  promptSummary: string | null;
  createdAt: number;
  updatedAt: number;
}

export const AI_MEDIA_MAX_BYTES = 20 * 1024 * 1024; // 20 MB

const ALLOWED_AI_MEDIA_MIMES: Record<string, { kind: AiMediaKind; ext: string }> = {
  'image/png': { kind: 'image', ext: 'png' },
  'image/jpeg': { kind: 'image', ext: 'jpg' },
  'image/webp': { kind: 'image', ext: 'webp' },
  'image/gif': { kind: 'image', ext: 'gif' },
  'audio/wav': { kind: 'audio', ext: 'wav' },
  'audio/mpeg': { kind: 'audio', ext: 'mp3' },
  'audio/mp3': { kind: 'audio', ext: 'mp3' },
  'audio/ogg': { kind: 'audio', ext: 'ogg' },
  'audio/webm': { kind: 'audio', ext: 'webm' },
  'video/mp4': { kind: 'video', ext: 'mp4' },
  'video/webm': { kind: 'video', ext: 'webm' },
  'application/pdf': { kind: 'document', ext: 'pdf' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { kind: 'document', ext: 'docx' },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { kind: 'document', ext: 'xlsx' },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': { kind: 'document', ext: 'pptx' },
  'text/csv': { kind: 'document', ext: 'csv' },
  'text/markdown': { kind: 'document', ext: 'md' },
  'text/plain': { kind: 'document', ext: 'txt' },
};

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

function assertSafeId(raw: string, label: string): string {
  const clean = String(raw ?? '').trim();
  if (!SAFE_ID_RE.test(clean)) {
    throw new Error(`Invalid ${label} identifier.`);
  }
  return clean;
}

export function normalizeAiMimeType(raw: string): string {
  return String(raw ?? '').split(';')[0].trim().toLowerCase();
}

export function sanitizeDisplayFileName(raw: string, fallbackExt: string): string {
  const stripped = path.basename(String(raw ?? '').replace(/\\/g, '/'));
  const cleaned = stripped
    .replace(/[\u0000-\u001F\u007F<>:"/\\|?*]+/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120);
  if (!cleaned) return `wa-agent-output.${fallbackExt}`;
  if (!path.extname(cleaned)) return `${cleaned}.${fallbackExt}`;
  return cleaned;
}

function resolveContained(rootDir: string, ...segments: string[]): string {
  const root = path.resolve(rootDir);
  const target = path.resolve(root, ...segments);
  const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
  if (target !== root && !target.startsWith(rootPrefix)) {
    throw new Error('Path traversal blocked.');
  }
  return target;
}

export class AiMediaStore {
  private readonly baseDir: string;

  constructor(dataDir: string) {
    this.baseDir = resolveContained(dataDir, 'ai-media');
  }

  private getAccountDir(accountId: string): string {
    const safeAcc = assertSafeId(accountId, 'accountId');
    return resolveContained(this.baseDir, safeAcc);
  }

  private getMetadataPath(accountId: string): string {
    return resolveContained(this.getAccountDir(accountId), 'metadata.json');
  }

  private ensureDir(accountId: string): string {
    const dir = this.getAccountDir(accountId);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  private readAllMeta(accountId: string): AiMediaItemRecord[] {
    const metaPath = this.getMetadataPath(accountId);
    if (!fs.existsSync(metaPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      return Array.isArray(parsed) ? (parsed as AiMediaItemRecord[]) : [];
    } catch {
      return [];
    }
  }

  private writeAllMeta(accountId: string, items: AiMediaItemRecord[]): void {
    const dir = this.ensureDir(accountId);
    const metaPath = resolveContained(dir, 'metadata.json');
    const tmpPath = resolveContained(dir, `metadata.${process.pid}.${Date.now()}.tmp`);
    fs.writeFileSync(tmpPath, JSON.stringify(items, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, metaPath);
  }

  saveItem(params: {
    accountId: string;
    buffer: Buffer;
    mimeType: string;
    fileName?: string;
    source: AiMediaItemRecord['source'];
    providerId?: string | null;
    model?: string | null;
    promptSummary?: string | null;
  }): AiMediaItemRecord {
    if (!Buffer.isBuffer(params.buffer) || params.buffer.length === 0) {
      throw new Error('Cannot store empty AI media payload.');
    }
    if (params.buffer.length > AI_MEDIA_MAX_BYTES) {
      throw new Error(`AI media exceeds ${Math.round(AI_MEDIA_MAX_BYTES / (1024 * 1024))} MB limit.`);
    }
    const mime = normalizeAiMimeType(params.mimeType);
    const spec = ALLOWED_AI_MEDIA_MIMES[mime];
    if (!spec) {
      throw new Error(`Unsupported AI media MIME type: ${mime}`);
    }

    const dir = this.ensureDir(params.accountId);
    const id = `aim_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
    const storedName = `${id}.${spec.ext}`;
    const targetPath = resolveContained(dir, storedName);
    fs.writeFileSync(targetPath, params.buffer, { mode: 0o600 });

    const now = Date.now();
    const record: AiMediaItemRecord = {
      id,
      accountId: assertSafeId(params.accountId, 'accountId'),
      kind: spec.kind,
      fileName: sanitizeDisplayFileName(params.fileName || storedName, spec.ext),
      storedName,
      mimeType: mime === 'audio/mp3' ? 'audio/mpeg' : mime,
      sizeBytes: params.buffer.length,
      source: params.source,
      providerId: params.providerId ?? null,
      model: params.model ?? null,
      promptSummary: params.promptSummary ? String(params.promptSummary).slice(0, 220) : null,
      createdAt: now,
      updatedAt: now,
    };

    const items = this.readAllMeta(params.accountId);
    items.unshift(record);
    this.writeAllMeta(params.accountId, items);
    return record;
  }

  listItems(
    accountId: string,
    opts?: { kind?: 'all' | AiMediaKind; search?: string; limit?: number; offset?: number }
  ): {
    items: AiMediaItemRecord[];
    total: number;
    counts: Record<'all' | AiMediaKind, number>;
  } {
    const all = this.readAllMeta(accountId).sort((a, b) => b.createdAt - a.createdAt);
    const counts: Record<'all' | AiMediaKind, number> = {
      all: all.length,
      image: 0,
      audio: 0,
      video: 0,
      document: 0,
    };
    for (const item of all) {
      counts[item.kind] += 1;
    }

    const kind = opts?.kind ?? 'all';
    const q = String(opts?.search ?? '').trim().toLowerCase();
    const filtered = all.filter((item) => {
      if (kind !== 'all' && item.kind !== kind) return false;
      if (!q) return true;
      return (
        item.fileName.toLowerCase().includes(q) ||
        (item.promptSummary ?? '').toLowerCase().includes(q) ||
        (item.model ?? '').toLowerCase().includes(q) ||
        item.source.toLowerCase().includes(q)
      );
    });

    const limit = Math.min(100, Math.max(1, opts?.limit ?? 30));
    const offset = Math.max(0, opts?.offset ?? 0);
    return {
      items: filtered.slice(offset, offset + limit),
      total: filtered.length,
      counts,
    };
  }

  getItem(accountId: string, itemId: string): AiMediaItemRecord | null {
    const safeItem = assertSafeId(itemId, 'itemId');
    return this.readAllMeta(accountId).find((item) => item.id === safeItem) ?? null;
  }

  readItemBytes(accountId: string, itemId: string): { item: AiMediaItemRecord; buffer: Buffer } | null {
    const item = this.getItem(accountId, itemId);
    if (!item) return null;
    const dir = this.getAccountDir(accountId);
    const filePath = resolveContained(dir, path.basename(item.storedName));
    if (!fs.existsSync(filePath)) return null;
    return { item, buffer: fs.readFileSync(filePath) };
  }

  renameItem(accountId: string, itemId: string, newName: string): AiMediaItemRecord | null {
    const safeItem = assertSafeId(itemId, 'itemId');
    const items = this.readAllMeta(accountId);
    const idx = items.findIndex((i) => i.id === safeItem);
    if (idx === -1) return null;
    const existing = items[idx];
    const ext = path.extname(existing.storedName).replace(/^\./, '') || 'bin';
    items[idx] = {
      ...existing,
      fileName: sanitizeDisplayFileName(newName, ext),
      updatedAt: Date.now(),
    };
    this.writeAllMeta(accountId, items);
    return items[idx];
  }

  deleteItem(accountId: string, itemId: string): boolean {
    const safeItem = assertSafeId(itemId, 'itemId');
    const items = this.readAllMeta(accountId);
    const idx = items.findIndex((i) => i.id === safeItem);
    if (idx === -1) return false;
    const [removed] = items.splice(idx, 1);
    const dir = this.getAccountDir(accountId);
    const filePath = resolveContained(dir, path.basename(removed.storedName));
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    this.writeAllMeta(accountId, items);
    return true;
  }
}
