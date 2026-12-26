import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Download,
  FileAudio,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { Language } from '../core/designTokens';
import {
  fetchApiBlob,
  vortexApi,
  type AiMediaItemDto,
  type AiMediaKindDto,
} from '../core/apiClient';
import { GlassCard } from './LiquidGlass';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AiMediaLibraryPanel({
  language,
  accountId,
}: {
  language: Language;
  accountId: string;
}) {
  const isId = language === 'id';
  const [kind, setKind] = useState<'all' | AiMediaKindDto>('all');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<AiMediaItemDto[]>([]);
  const [counts, setCounts] = useState<Record<'all' | AiMediaKindDto, number>>({
    all: 0,
    image: 0,
    audio: 0,
    video: 0,
    document: 0,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<AiMediaItemDto | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await vortexApi.listAiMedia(accountId, {
        kind,
        search: search.trim() || undefined,
        limit: 48,
      });
      setItems(res.items);
      setCounts(res.counts);
    } catch (err) {
      setError(err instanceof Error ? err.message : isId ? 'Gagal memuat galeri AI.' : 'Failed loading AI library.');
    } finally {
      setLoading(false);
    }
  }, [accountId, kind, search, isId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!previewItem) {
      setPreviewUrl(null);
      return;
    }
    let active = true;
    let url: string | null = null;
    if (previewItem.kind === 'image' || previewItem.kind === 'audio' || previewItem.kind === 'video') {
      fetchApiBlob(`/api/accounts/${encodeURIComponent(accountId)}/ai-media/${encodeURIComponent(previewItem.id)}`)
        .then((blob) => {
          if (!active) return;
          url = URL.createObjectURL(blob);
          setPreviewUrl(url);
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [accountId, previewItem]);

  const handleDownload = async (item: AiMediaItemDto) => {
    try {
      const blob = await fetchApiBlob(
        `/api/accounts/${encodeURIComponent(accountId)}/ai-media/${encodeURIComponent(item.id)}?download=1`
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError(isId ? 'Gagal mengunduh file.' : 'Download failed.');
    }
  };

  const handleRename = async (itemId: string) => {
    if (!editName.trim()) return;
    try {
      await vortexApi.renameAiMedia(accountId, itemId, editName.trim());
      setEditingId(null);
      setEditName('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rename failed.');
    }
  };

  const handleDelete = async (itemId: string) => {
    try {
      await vortexApi.deleteAiMedia(accountId, itemId);
      setConfirmDeleteId(null);
      if (previewItem?.id === itemId) setPreviewItem(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const tabs: Array<{ id: 'all' | AiMediaKindDto; label: string }> = [
    { id: 'all', label: isId ? 'Semua' : 'All' },
    { id: 'image', label: isId ? 'Gambar' : 'Images' },
    { id: 'audio', label: 'Audio' },
    { id: 'video', label: 'Video' },
    { id: 'document', label: isId ? 'Dokumen' : 'Documents' },
  ];

  return (
    <div className="space-y-4">
      <GlassCard compact className="space-y-3">
        <p className="text-xs text-[var(--md-on-surface-muted)]">
          {isId
            ? 'Penyimpanan terisolasi khusus output AI Studio. Menghapus item di sini tidak akan menghapus arsip atau media WhatsApp.'
            : 'Isolated storage strictly for AI Studio outputs. Deleting items here never affects WhatsApp archives or chats.'}
        </p>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="h-4 w-4 text-[var(--md-on-surface-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isId ? 'Cari nama file, prompt, atau model…' : 'Search file name, prompt, or model…'}
              className="w-full h-9 pl-9 pr-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)]"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setKind(t.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  kind === t.id
                    ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                    : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)]'
                }`}
              >
                {t.label}
                <span className="tabular-nums opacity-80">{counts[t.id]}</span>
              </button>
            ))}
          </div>
        </div>
      </GlassCard>

      {error && (
        <p className="text-xs text-[var(--lg-error-text)] rounded-xl bg-[#E11D48]/10 border border-[#E11D48]/30 px-3.5 py-2">
          {error}
        </p>
      )}

      {loading && items.length === 0 ? (
        <GlassCard className="p-10 text-center text-xs text-[var(--md-on-surface-muted)] flex items-center justify-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{isId ? 'Memuat output AI…' : 'Loading AI outputs…'}</span>
        </GlassCard>
      ) : items.length === 0 ? (
        <GlassCard className="p-10 text-center space-y-2">
          <Sparkles className="h-7 w-7 mx-auto text-[var(--md-primary)] opacity-70" />
          <p className="text-sm font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Belum ada output AI tersimpan' : 'No AI-generated outputs yet'}
          </p>
          <p className="text-xs text-[var(--md-on-surface-muted)]">
            {isId
              ? 'Buat dokumen (PDF/DOCX/XLSX/PPTX) atau gambar melalui AI Studio untuk menyimpannya di sini.'
              : 'Generate documents (PDF/DOCX/XLSX/PPTX) or images inside AI Studio to populate this library.'}
          </p>
        </GlassCard>
      ) : (
        <GlassCard compact className="divide-y divide-[var(--md-outline-variant)]">
          {items.map((item) => {
            const isEditing = editingId === item.id;
            const isConfirming = confirmDeleteId === item.id;
            return (
              <div key={item.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span className="h-9 w-9 shrink-0 rounded-xl bg-[var(--md-secondary-container)] text-[var(--md-primary)] flex items-center justify-center">
                    {item.kind === 'image' ? (
                      <ImageIcon className="h-4 w-4" />
                    ) : item.kind === 'audio' ? (
                      <FileAudio className="h-4 w-4" />
                    ) : item.kind === 'video' ? (
                      <Film className="h-4 w-4" />
                    ) : (
                      <FileText className="h-4 w-4" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="h-7 px-2 rounded-lg border border-[var(--md-primary)] bg-[var(--md-surface)] text-xs text-[var(--md-on-surface)] w-full max-w-xs"
                        />
                        <button
                          type="button"
                          onClick={() => void handleRename(item.id)}
                          className="p-1 text-[var(--lg-success-text)] cursor-pointer"
                          aria-label="Save name"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="p-1 text-[var(--md-on-surface-muted)] cursor-pointer"
                          aria-label="Cancel rename"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPreviewItem(item)}
                        className="text-left text-xs font-semibold text-[var(--md-on-surface)] hover:text-[var(--md-primary)] truncate block max-w-full cursor-pointer"
                      >
                        {item.fileName}
                      </button>
                    )}
                    <p className="text-[11px] font-mono tabular-nums text-[var(--md-on-surface-muted)] truncate">
                      {item.kind} · {formatBytes(item.sizeBytes)} · {item.model ?? item.source} ·{' '}
                      {new Date(item.createdAt).toLocaleDateString(isId ? 'id-ID' : 'en-US')}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isConfirming ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1 text-[11px] rounded-lg border border-[var(--md-outline-variant)] cursor-pointer"
                      >
                        {isId ? 'Batal' : 'Cancel'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(item.id)}
                        className="px-2 py-1 text-[11px] font-semibold rounded-lg bg-[#E11D48] text-white cursor-pointer"
                      >
                        {isId ? 'Hapus' : 'Delete'}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(item.id);
                          setEditName(item.fileName);
                        }}
                        aria-label={`Rename ${item.fileName}`}
                        className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:bg-[var(--md-surface-container)] cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownload(item)}
                        aria-label={`Download ${item.fileName}`}
                        className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:bg-[var(--md-surface-container)] cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.id)}
                        aria-label={`Delete ${item.fileName}`}
                        className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:text-[var(--lg-error-text)] hover:bg-[#E11D48]/10 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </GlassCard>
      )}

      {previewItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <GlassCard className="w-full max-w-xl p-5 space-y-3 lg-surface-elevated">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[var(--md-on-surface)] truncate">{previewItem.fileName}</p>
                <p className="text-xs font-mono text-[var(--md-on-surface-muted)]">
                  {previewItem.mimeType} · {formatBytes(previewItem.sizeBytes)}
                </p>
              </div>
              <button type="button" onClick={() => setPreviewItem(null)} className="p-1.5 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            {previewItem.kind === 'image' && previewUrl && (
              <img src={previewUrl} alt={previewItem.fileName} className="max-h-96 mx-auto rounded-xl object-contain" />
            )}
            {previewItem.kind === 'audio' && previewUrl && (
              <audio controls src={previewUrl} className="w-full" />
            )}
            {previewItem.kind === 'video' && previewUrl && (
              <video controls src={previewUrl} className="max-h-80 w-full rounded-xl" />
            )}
            {previewItem.kind === 'document' && (
              <p className="text-xs text-[var(--md-on-surface-variant)] bg-[var(--md-surface-container-low)] rounded-xl p-4">
                {isId
                  ? 'Pratinjau dokumen biner tersedia dengan mengunduh file ke perangkat Anda.'
                  : 'Download this validated document to open and inspect it in your viewer.'}
              </p>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleDownload(previewItem)}
                className="h-9 px-4 rounded-xl bg-[var(--md-primary)] text-[var(--md-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                {isId ? 'Unduh File' : 'Download File'}
              </button>
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  );
}
