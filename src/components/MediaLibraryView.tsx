import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileAudio,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import type { Language } from '../core/designTokens';
import {
  fetchApiBlob,
  vortexApi,
  type AccountWithRuntimeDto,
  type MediaLibraryCategoryDto,
  type MediaLibraryCountsDto,
  type MediaLibraryItemDto,
} from '../core/apiClient';
import { GlassCard } from './LiquidGlass';
import { AiMediaLibraryPanel } from './AiMediaLibraryPanel';

const PAGE_SIZE = 24;

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getMediaEndpoint(accountId: string, item: MediaLibraryItemDto): string {
  if (item.source === 'status') {
    return `/api/accounts/${encodeURIComponent(accountId)}/status-media/${encodeURIComponent(item.fileName)}`;
  }
  return `/api/accounts/${encodeURIComponent(accountId)}/media/${encodeURIComponent(item.id)}`;
}

const LazyMediaThumb: React.FC<{
  accountId: string;
  item: MediaLibraryItemDto;
  compact?: boolean;
}> = ({ accountId, item, compact = true }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const isVisual = item.kind === 'IMAGE' || item.kind === 'STICKER' || item.kind === 'VIDEO' || item.kind === 'GIF';

  useEffect(() => {
    if (!item.available || !isVisual) return;
    let active = true;
    let created: string | null = null;
    fetchApiBlob(getMediaEndpoint(accountId, item))
      .then((blob) => {
        if (!active) return;
        created = URL.createObjectURL(blob);
        setUrl(created);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [accountId, item, isVisual]);

  if (!isVisual || !item.available || failed) {
    return (
      <div className={`${compact ? 'aspect-square' : 'h-56'} w-full rounded-xl bg-[var(--md-surface-container)] flex flex-col items-center justify-center gap-1.5 text-[var(--md-on-surface-muted)]`}>
        {item.kind === 'AUDIO' || item.kind === 'VOICE_NOTE' ? (
          <FileAudio className="h-8 w-8" />
        ) : item.kind === 'VIDEO' || item.kind === 'GIF' ? (
          <Film className="h-8 w-8" />
        ) : item.kind === 'IMAGE' || item.kind === 'STICKER' ? (
          <ImageIcon className="h-8 w-8" />
        ) : (
          <FileText className="h-8 w-8" />
        )}
        <span className="text-[10px] font-medium uppercase tracking-wide">{item.kind}</span>
      </div>
    );
  }

  if (!url) {
    return (
      <div className={`${compact ? 'aspect-square' : 'h-56'} w-full rounded-xl bg-[var(--md-surface-container)] flex items-center justify-center`}>
        <Loader2 className="h-4 w-4 animate-spin text-[var(--md-on-surface-muted)]" />
      </div>
    );
  }

  if (item.kind === 'VIDEO' || item.kind === 'GIF') {
    return (
      <video
        src={url}
        muted={!compact}
        controls={!compact}
        preload="metadata"
        className={`${compact ? 'aspect-square object-cover' : 'max-h-[60vh] object-contain mx-auto'} w-full rounded-xl bg-black/10`}
      />
    );
  }

  return (
    <img
      src={url}
      alt={item.fileName}
      loading="lazy"
      decoding="async"
      className={`${compact ? 'aspect-square object-cover' : 'max-h-[60vh] object-contain mx-auto'} w-full rounded-xl bg-black/5`}
    />
  );
};

interface MediaLibraryViewProps {
  language: Language;
  accounts: AccountWithRuntimeDto[];
  selectedAccountId: string | null;
  onSelectAccount: (accountId: string) => void;
}

export function MediaLibraryView({
  language,
  accounts,
  selectedAccountId,
  onSelectAccount,
}: MediaLibraryViewProps) {
  const isId = language === 'id';
  const activeAccount = accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null;

  const [sourceTab, setSourceTab] = useState<'whatsapp' | 'ai'>('whatsapp');
  const [category, setCategory] = useState<MediaLibraryCategoryDto>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(0);

  const [items, setItems] = useState<MediaLibraryItemDto[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<MediaLibraryCountsDto>({
    all: 0,
    image: 0,
    video: 0,
    audio: 0,
    document: 0,
    private: 0,
    group: 0,
    status: 0,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<MediaLibraryItemDto | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(0);
    }, 300);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const loadMedia = useCallback(async () => {
    if (!activeAccount) {
      setItems([]);
      setTotal(0);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await vortexApi.listMediaLibrary(activeAccount.id, {
        category,
        search: debouncedSearch || undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      });
      setItems(res.items);
      setTotal(res.total);
      if (res.counts) setCounts(res.counts);
    } catch (err) {
      setError(err instanceof Error ? err.message : isId ? 'Gagal memuat galeri media.' : 'Failed loading media gallery.');
    } finally {
      setLoading(false);
    }
  }, [activeAccount, category, debouncedSearch, isId, page]);

  useEffect(() => {
    void loadMedia();
  }, [loadMedia]);

  const handleDownload = async (item: MediaLibraryItemDto) => {
    if (!activeAccount || !item.available || downloadingId) return;
    setDownloadingId(item.id);
    try {
      const blob = await fetchApiBlob(getMediaEndpoint(activeAccount.id, item));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.fileName || 'media';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError(isId ? 'File media tidak tersedia di penyimpanan lokal.' : 'Media file is unavailable in local storage.');
    } finally {
      setDownloadingId(null);
    }
  };

  if (!activeAccount) {
    return (
      <GlassCard className="p-10 text-center space-y-2">
        <ImageIcon className="h-8 w-8 mx-auto text-[var(--md-on-surface-muted)]" />
        <p className="text-base font-semibold text-[var(--md-on-surface)]">
          {isId ? 'Galeri Media belum memiliki akun aktif' : 'No active account for Media Gallery'}
        </p>
        <p className="text-sm text-[var(--md-on-surface-muted)] max-w-md mx-auto">
          {isId
            ? 'Hubungkan akun WhatsApp terlebih dahulu agar foto, video, audio, dokumen, dan media status yang tersimpan tampil di sini.'
            : 'Connect a WhatsApp account first to browse archived photos, videos, audio, documents, and status media.'}
        </p>
      </GlassCard>
    );
  }

  const tabs: Array<{ id: MediaLibraryCategoryDto; label: string; count: number }> = [
    { id: 'all', label: isId ? 'Semua' : 'All', count: counts.all },
    { id: 'image', label: isId ? 'Foto' : 'Photos', count: counts.image },
    { id: 'video', label: isId ? 'Video' : 'Videos', count: counts.video },
    { id: 'audio', label: 'Audio', count: counts.audio },
    { id: 'document', label: isId ? 'Dokumen' : 'Documents', count: counts.document },
    { id: 'private', label: isId ? 'Chat Pribadi' : 'Private', count: counts.private },
    { id: 'group', label: isId ? 'Grup' : 'Groups', count: counts.group },
    { id: 'status', label: 'Status', count: counts.status },
  ];
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-4">
      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)]">
        <button
          type="button"
          onClick={() => setSourceTab('whatsapp')}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
            sourceTab === 'whatsapp'
              ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
              : 'text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
          }`}
        >
          {isId ? 'Media WhatsApp' : 'WhatsApp Media'}
        </button>
        <button
          type="button"
          onClick={() => setSourceTab('ai')}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
            sourceTab === 'ai'
              ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
              : 'text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
          }`}
        >
          {isId ? 'Galeri AI Studio' : 'AI Studio Library'}
        </button>
      </div>

      {sourceTab === 'ai' ? (
        <AiMediaLibraryPanel language={language} accountId={activeAccount.id} />
      ) : (
      <>
      <GlassCard className="p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[var(--md-on-surface)]">
              {isId ? 'Galeri Media WhatsApp' : 'WhatsApp Media Gallery'}
            </h2>
            <p className="text-xs text-[var(--md-on-surface-muted)]">
              {isId
                ? 'Menampilkan thumbnail media yang benar-benar tersimpan lokal dengan pemuatan bertahap (lazy loading).'
                : 'Displaying thumbnails for genuinely archived media with lazy loading and pagination.'}
            </p>
          </div>
          <select
            value={activeAccount.id}
            onChange={(e) => {
              onSelectAccount(e.target.value);
              setPage(0);
              setPreviewItem(null);
            }}
            className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs font-medium text-[var(--md-on-surface)]"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} · {a.runtime.state}
              </option>
            ))}
          </select>
        </div>

        <div className="relative max-w-md">
          <Search className="h-4 w-4 text-[var(--md-on-surface-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={isId ? 'Cari nama file, sumber chat, atau caption…' : 'Search file name, source chat, or caption…'}
            className="w-full h-9 pl-9 pr-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {tabs.map((t) => {
            const active = category === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setCategory(t.id);
                  setPage(0);
                }}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                    : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
                }`}
              >
                <span>{t.label}</span>
                <span className={`tabular-nums text-[10px] ${active ? 'opacity-90' : 'text-[var(--md-on-surface-muted)]'}`}>
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>
      </GlassCard>

      {error && (
        <div className="px-4 py-2.5 rounded-xl bg-[color-mix(in_srgb,var(--lg-error)_10%,transparent)] border border-[color-mix(in_srgb,var(--lg-error)_24%,transparent)] text-xs text-[var(--lg-error-text)]">
          {error}
        </div>
      )}

      {loading && items.length === 0 ? (
        <GlassCard className="p-12 text-center text-xs text-[var(--md-on-surface-muted)] flex items-center justify-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{isId ? 'Memuat media…' : 'Loading media…'}</span>
        </GlassCard>
      ) : items.length === 0 ? (
        <GlassCard className="p-10 text-center space-y-1.5">
          <ImageIcon className="h-7 w-7 mx-auto text-[var(--md-on-surface-muted)] opacity-60" />
          <p className="text-sm font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Belum ada media pada kategori ini' : 'No media items in this category'}
          </p>
          <p className="text-xs text-[var(--md-on-surface-muted)]">
            {isId
              ? 'Media yang diterima atau diunduh otomatis (termasuk Status jika aktif) akan muncul di sini.'
              : 'Received or auto-downloaded media (including Status items) will appear here.'}
          </p>
        </GlassCard>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
            {items.map((item) => (
              <button
                key={`${item.source}-${item.id}`}
                type="button"
                onClick={() => setPreviewItem(item)}
                className="text-left rounded-2xl p-2.5 lg-surface border border-[var(--md-outline-variant)] hover:border-[var(--md-primary)] transition-colors space-y-2 cursor-pointer flex flex-col"
              >
                <LazyMediaThumb accountId={activeAccount.id} item={item} compact />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-semibold text-[var(--md-on-surface)] truncate">{item.fileName}</p>
                  <p className="text-[10px] text-[var(--md-on-surface-muted)] truncate">
                    {item.sourceLabel}
                  </p>
                  <p className="text-[10px] font-mono tabular-nums text-[var(--md-on-surface-muted)] truncate">
                    {formatBytes(item.sizeBytes)} · {new Date(item.createdAt).toLocaleDateString(isId ? 'id-ID' : 'en-US')}
                  </p>
                </div>
              </button>
            ))}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2">
              <p className="text-xs text-[var(--md-on-surface-muted)] tabular-nums">
                {isId
                  ? `Halaman ${page + 1} dari ${totalPages} · ${total} media`
                  : `Page ${page + 1} of ${totalPages} · ${total} items`}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page === 0 || loading}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="h-8 px-3 rounded-lg border border-[var(--md-outline-variant)] text-xs font-medium inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>{isId ? 'Sebelumnya' : 'Prev'}</span>
                </button>
                <button
                  type="button"
                  disabled={page + 1 >= totalPages || loading}
                  onClick={() => setPage((p) => p + 1)}
                  className="h-8 px-3 rounded-lg border border-[var(--md-outline-variant)] text-xs font-medium inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                >
                  <span>{isId ? 'Berikutnya' : 'Next'}</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Preview Modal */}
      {previewItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <GlassCard className="w-full max-w-2xl max-h-[90vh] overflow-y-auto p-5 space-y-4 lg-surface-elevated">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[var(--md-on-surface)] truncate">{previewItem.fileName}</p>
                <p className="text-xs text-[var(--md-on-surface-muted)] truncate">
                  {previewItem.sourceLabel} · {previewItem.senderLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                aria-label={isId ? 'Tutup pratinjau' : 'Close preview'}
                className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:bg-[var(--md-surface-container)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <LazyMediaThumb accountId={activeAccount.id} item={previewItem} compact={false} />

            {previewItem.caption && (
              <p className="text-xs text-[var(--md-on-surface)] bg-[var(--md-surface-container-low)] rounded-xl p-3 border border-[var(--md-outline-variant)]">
                {previewItem.caption}
              </p>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs border-t border-[var(--md-outline-variant)] pt-3">
              <div>
                <p className="text-[10px] text-[var(--md-on-surface-muted)]">{isId ? 'Jenis' : 'Type'}</p>
                <p className="font-semibold text-[var(--md-on-surface)]">{previewItem.kind}</p>
              </div>
              <div>
                <p className="text-[10px] text-[var(--md-on-surface-muted)]">{isId ? 'Ukuran' : 'Size'}</p>
                <p className="font-mono tabular-nums font-semibold text-[var(--md-on-surface)]">
                  {formatBytes(previewItem.sizeBytes)}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[var(--md-on-surface-muted)]">{isId ? 'Sumber' : 'Source'}</p>
                <p className="font-semibold text-[var(--md-on-surface)] truncate">{previewItem.chatType}</p>
              </div>
              <div>
                <p className="text-[10px] text-[var(--md-on-surface-muted)]">{isId ? 'Tanggal' : 'Date'}</p>
                <p className="tabular-nums font-semibold text-[var(--md-on-surface)]">
                  {new Date(previewItem.createdAt).toLocaleString(isId ? 'id-ID' : 'en-US')}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={!previewItem.available || downloadingId === previewItem.id}
                onClick={() => void handleDownload(previewItem)}
                className="h-9 px-4 rounded-xl bg-[var(--md-primary)] text-[var(--md-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{isId ? 'Unduh File' : 'Download File'}</span>
              </button>
            </div>
          </GlassCard>
        </div>
      )}
      </>
      )}
    </div>
  );
}
