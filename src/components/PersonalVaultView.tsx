import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Plus, Search, Trash2, Upload, Vault } from 'lucide-react';
import { vortexApi, type AccountWithRuntimeDto, type VaultItemDto } from '../core/apiClient';
import type { Language } from '../core/designTokens';
import { GlassButton, GlassCard } from './LiquidGlass';
import { GlassDropdown } from './GlassDropdown';
import { ConfirmActionModal } from './ConfirmActionModal';

interface PersonalVaultViewProps {
  language: Language;
  activeAccount: AccountWithRuntimeDto | null;
}

const CATEGORIES: Array<{ value: 'all' | VaultItemDto['category']; labelId: string; labelEn: string }> = [
  { value: 'all', labelId: 'Semua', labelEn: 'All' },
  { value: 'note', labelId: 'Catatan', labelEn: 'Notes' },
  { value: 'message', labelId: 'Pesan', labelEn: 'Messages' },
  { value: 'template', labelId: 'Template', labelEn: 'Templates' },
  { value: 'media_ref', labelId: 'Referensi Media', labelEn: 'Media Refs' },
  { value: 'contact', labelId: 'Kontak', labelEn: 'Contacts' },
];

export const PersonalVaultView: React.FC<PersonalVaultViewProps> = ({ language, activeAccount }) => {
  const isId = language === 'id';
  const accountId = activeAccount?.id ?? null;
  const importRef = useRef<HTMLInputElement>(null);

  const [items, setItems] = useState<VaultItemDto[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<'all' | VaultItemDto['category']>('all');
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VaultItemDto | null>(null);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<VaultItemDto['category']>('note');
  const [content, setContent] = useState('');
  const [tagsInput, setTagsInput] = useState('');

  const loadItems = useCallback(async () => {
    if (!accountId) return;
    try {
      const res = await vortexApi.listVaultItems(accountId, {
        category: categoryFilter,
        search: search.trim() || undefined,
      });
      setItems(res.items);
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal memuat vault.' });
    }
  }, [accountId, categoryFilter, search]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId || !title.trim()) {
      setNotice({ ok: false, msg: isId ? 'Judul item wajib diisi.' : 'Item title is required.' });
      return;
    }
    try {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await vortexApi.saveVaultItem(accountId, {
        category,
        title: title.trim(),
        content: content.trim(),
        tags,
      });
      setTitle('');
      setContent('');
      setTagsInput('');
      setNotice({ ok: true, msg: isId ? 'Item berhasil disimpan ke Personal Vault.' : 'Saved to Personal Vault.' });
      await loadItems();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal menyimpan item.' });
    }
  };

  const handleDelete = async () => {
    if (!accountId || !deleteTarget) return;
    try {
      await vortexApi.deleteVaultItem(accountId, deleteTarget.id);
      setDeleteTarget(null);
      await loadItems();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal menghapus item.' });
    }
  };

  const handleExport = async () => {
    if (!accountId) return;
    try {
      const data = await vortexApi.exportVault(accountId);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wa-agent-vault-${accountId}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice({ ok: true, msg: isId ? 'Vault berhasil diekspor ke JSON.' : 'Vault exported to JSON.' });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal mengekspor vault.' });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !accountId) return;
    try {
      const parsed = JSON.parse(await file.text()) as { items?: VaultItemDto[] };
      if (!Array.isArray(parsed.items)) {
        throw new Error(isId ? 'Format JSON vault tidak valid.' : 'Invalid vault JSON format.');
      }
      const res = await vortexApi.importVault(accountId, parsed.items);
      setNotice({
        ok: true,
        msg: isId ? `${res.imported} item berhasil dipulihkan.` : `${res.imported} item(s) imported.`,
      });
      await loadItems();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal mengimpor JSON.' });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--md-on-surface)]">
            {isId ? 'Personal Vault' : 'Personal Vault'}
          </h2>
          <p className="mt-1 text-sm text-[var(--md-on-surface-variant)]">
            {isId
              ? 'Brankas lokal di SQLite untuk menyimpan catatan, pesan penting, template balasan, dan referensi media.'
              : 'Local SQLite vault for notes, important messages, reply templates, and media references.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input ref={importRef} type="file" accept="application/json" className="hidden" onChange={handleImportFile} />
          <GlassButton
            variant="ghost"
            size="sm"
            icon={<Upload className="h-3.5 w-3.5" />}
            onClick={() => importRef.current?.click()}
            disabled={!accountId}
          >
            {isId ? 'Impor JSON' : 'Import JSON'}
          </GlassButton>
          <GlassButton
            variant="ghost"
            size="sm"
            icon={<Download className="h-3.5 w-3.5" />}
            onClick={() => void handleExport()}
            disabled={!accountId}
          >
            {isId ? 'Ekspor JSON' : 'Export JSON'}
          </GlassButton>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl px-4 py-2.5 text-sm border ${
            notice.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-[var(--lg-success-text)]'
              : 'border-rose-500/30 bg-rose-500/10 text-[var(--lg-error-text)]'
          }`}
        >
          {notice.msg}
        </div>
      )}

      {!accountId ? (
        <GlassCard>
          <p className="text-sm text-[var(--md-on-surface-variant)]">
            {isId ? 'Pilih atau buat akun WhatsApp terlebih dahulu.' : 'Select or create a WhatsApp account first.'}
          </p>
        </GlassCard>
      ) : (
        <>
          <GlassCard>
            <form onSubmit={handleSave} className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                  {isId ? 'Judul Item' : 'Title'}
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={isId ? 'Contoh: Template Salam Pembuka' : 'e.g. Welcome Reply Template'}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                />
              </div>

              <GlassDropdown
                label={isId ? 'Kategori' : 'Category'}
                value={category}
                onChange={setCategory}
                options={CATEGORIES.filter((c) => c.value !== 'all').map((c) => ({
                  value: c.value as VaultItemDto['category'],
                  label: isId ? c.labelId : c.labelEn,
                }))}
              />

              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                  {isId ? 'Isi Catatan / Template' : 'Content'}
                </label>
                <textarea
                  rows={2}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                />
              </div>

              <div className="md:col-span-2">
                <input
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder={isId ? 'Tag dipisah koma (mis. penting, balasan)' : 'Comma-separated tags'}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                />
              </div>
              <div className="flex justify-end">
                <GlassButton type="submit" size="sm" icon={<Plus className="h-3.5 w-3.5" />}>
                  {isId ? 'Simpan ke Vault' : 'Save to Vault'}
                </GlassButton>
              </div>
            </form>
          </GlassCard>

          <GlassCard compact className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="h-4 w-4 text-[var(--md-on-surface-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isId ? 'Cari judul, isi, atau tag…' : 'Search title, content, or tags…'}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] pl-9 pr-3 py-2 text-sm text-[var(--md-on-surface)]"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setCategoryFilter(c.value)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                    categoryFilter === c.value
                      ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                      : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)]'
                  }`}
                >
                  {isId ? c.labelId : c.labelEn}
                </button>
              ))}
            </div>
          </GlassCard>

          {items.length === 0 ? (
            <GlassCard className="text-center py-10">
              <Vault className="h-8 w-8 mx-auto text-[var(--md-on-surface-muted)] mb-2" />
              <p className="text-sm text-[var(--md-on-surface-variant)]">
                {isId ? 'Belum ada item tersimpan di Personal Vault.' : 'No items stored in Personal Vault yet.'}
              </p>
            </GlassCard>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {items.map((item) => (
                <GlassCard key={item.id} compact className="flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-sm font-semibold text-[var(--md-on-surface)] truncate">{item.title}</h4>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(item)}
                        className="p-1 rounded-lg text-[var(--lg-error-text)] hover:bg-rose-500/10 cursor-pointer shrink-0"
                        aria-label={isId ? 'Hapus item' : 'Delete item'}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--md-primary)] mt-0.5">
                      {item.category}
                    </p>
                    <p className="mt-2 text-xs text-[var(--md-on-surface-variant)] whitespace-pre-wrap line-clamp-4">
                      {item.content || '—'}
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--md-outline-variant)] text-[11px] text-[var(--md-on-surface-muted)]">
                    <span className="truncate">{item.tags.join(', ') || (isId ? 'Tanpa tag' : 'No tags')}</span>
                    <span className="tabular-nums shrink-0">
                      {new Date(item.updatedAt).toLocaleDateString('id-ID')}
                    </span>
                  </div>
                </GlassCard>
              ))}
            </div>
          )}
        </>
      )}

      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        title={isId ? 'Hapus item vault?' : 'Delete vault item?'}
        description={deleteTarget ? `"${deleteTarget.title}"` : ''}
        confirmLabel={isId ? 'Hapus' : 'Delete'}
        cancelLabel={isId ? 'Batal' : 'Cancel'}
        destructive
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
