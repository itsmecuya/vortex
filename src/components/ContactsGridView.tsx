import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Loader2,
  MessageSquare,
  Phone,
  Search,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { ExperienceMode, Language } from '../core/designTokens';
import {
  vortexApi,
  type AccountWithRuntimeDto,
  type ContactListItemDto,
} from '../core/apiClient';
import { GlassCard } from './LiquidGlass';
import { ContactAvatar } from './ContactAvatar';

const PAGE_SIZE = 24;

type ContactFilter = 'all' | 'saved' | 'unsaved' | 'recent';

interface ContactsGridViewProps {
  language: Language;
  experienceMode?: ExperienceMode;
  accounts: AccountWithRuntimeDto[];
  selectedAccountId: string | null;
  onSelectAccount: (accountId: string) => void;
  onOpenChat: (chatId: string) => void;
}

function getContactTitle(c: ContactListItemDto): string {
  if (c.displayLabel && c.displayLabel.trim()) return c.displayLabel;
  if (c.isSaved && c.name) return c.phoneNumber ? `${c.phoneNumber} ${c.name}` : c.name;
  if (c.notify || c.verifiedName) return c.phoneNumber ? `${c.phoneNumber} ${c.notify || c.verifiedName}` : c.notify || c.verifiedName || 'Kontak WhatsApp';
  return c.phoneNumber || 'Kontak WhatsApp';
}

export function ContactsGridView({
  language,
  experienceMode = 'BEGINNER',
  accounts,
  selectedAccountId,
  onSelectAccount,
  onOpenChat,
}: ContactsGridViewProps) {
  const isId = language === 'id';
  const activeAccount = accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null;
  const isConnected = activeAccount?.runtime.state === 'CONNECTED';

  const [filter, setFilter] = useState<ContactFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(0);

  const [contacts, setContacts] = useState<ContactListItemDto[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({ all: 0, saved: 0, unsaved: 0, recent: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedContact, setSelectedContact] = useState<ContactListItemDto | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(0);
    }, 300);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const loadContacts = useCallback(async () => {
    if (!activeAccount) {
      setContacts([]);
      setTotal(0);
      setCounts({ all: 0, saved: 0, unsaved: 0, recent: 0 });
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await vortexApi.listContacts(activeAccount.id, {
        filter,
        search: debouncedSearch || undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      });
      setContacts(res.items ?? res.contacts ?? []);
      setTotal(res.total ?? res.totalCount ?? 0);
      if (res.counts) setCounts(res.counts);
    } catch (err) {
      setError(err instanceof Error ? err.message : isId ? 'Gagal memuat daftar kontak.' : 'Failed loading contacts.');
    } finally {
      setLoading(false);
    }
  }, [activeAccount, debouncedSearch, filter, isId, page]);

  useEffect(() => {
    void loadContacts();
  }, [loadContacts]);

  const copyPhone = async (phone: string, id: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  if (!activeAccount) {
    return (
      <GlassCard className="p-10 text-center space-y-2">
        <Users className="h-8 w-8 mx-auto text-[var(--md-on-surface-muted)]" />
        <p className="text-base font-semibold text-[var(--md-on-surface)]">
          {isId ? 'Belum ada akun WhatsApp aktif' : 'No active WhatsApp account'}
        </p>
        <p className="text-sm text-[var(--md-on-surface-muted)] max-w-md mx-auto">
          {isId
            ? 'Hubungkan akun WhatsApp terlebih dahulu untuk menyinkronkan dan melihat daftar kontak dalam tampilan grid.'
            : 'Connect a WhatsApp account first to sync and browse contacts in grid view.'}
        </p>
      </GlassCard>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filters: Array<{ id: ContactFilter; label: string; count: number }> = [
    { id: 'all', label: isId ? 'Semua Kontak' : 'All Contacts', count: counts.all },
    { id: 'saved', label: isId ? 'Tersimpan' : 'Saved', count: counts.saved },
    { id: 'unsaved', label: isId ? 'Belum Disimpan' : 'Unsaved', count: counts.unsaved },
    { id: 'recent', label: isId ? 'Kontak Terbaru' : 'Recent', count: counts.recent },
  ];

  return (
    <div className="space-y-4">
      <GlassCard className="p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[var(--md-on-surface)]">
              {isId ? 'Direktori Kontak' : 'Contacts Directory'}
            </h2>
            <p className="text-xs text-[var(--md-on-surface-muted)]">
              {isId
                ? 'Menampilkan kontak nyata hasil sinkronisasi WhatsApp tanpa identifier teknis membingungkan.'
                : 'Showing real synced WhatsApp contacts without confusing internal identifiers.'}
            </p>
          </div>
          <select
            value={activeAccount.id}
            onChange={(e) => {
              onSelectAccount(e.target.value);
              setPage(0);
              setSelectedContact(null);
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

        <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="h-4 w-4 text-[var(--md-on-surface-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={isId ? 'Cari nama kontak, profil WA, atau nomor…' : 'Search contact name, WA profile, or number…'}
              className="w-full h-9 pl-9 pr-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {filters.map((f) => {
              const active = filter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setFilter(f.id);
                    setPage(0);
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                      : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
                  }`}
                >
                  <span>{f.label}</span>
                  <span className={`tabular-nums text-[10px] ${active ? 'opacity-90' : 'text-[var(--md-on-surface-muted)]'}`}>
                    {f.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </GlassCard>

      {error && (
        <div className="px-4 py-2.5 rounded-xl bg-[color-mix(in_srgb,var(--lg-error)_10%,transparent)] border border-[color-mix(in_srgb,var(--lg-error)_24%,transparent)] text-xs text-[var(--lg-error-text)]">
          {error}
        </div>
      )}

      {loading && contacts.length === 0 ? (
        <GlassCard className="p-12 text-center text-xs text-[var(--md-on-surface-muted)] flex items-center justify-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{isId ? 'Memuat kontak…' : 'Loading contacts…'}</span>
        </GlassCard>
      ) : contacts.length === 0 ? (
        <GlassCard className="p-10 text-center space-y-1.5">
          <Users className="h-7 w-7 mx-auto text-[var(--md-on-surface-muted)] opacity-60" />
          <p className="text-sm font-semibold text-[var(--md-on-surface)]">
            {debouncedSearch
              ? isId
                ? 'Tidak ada kontak yang cocok'
                : 'No matching contacts'
              : isId
                ? 'Belum ada kontak tersinkron'
                : 'No synced contacts yet'}
          </p>
          <p className="text-xs text-[var(--md-on-surface-muted)]">
            {isId
              ? 'Saat Auto Sinkron Kontak aktif dan WhatsApp terhubung, kontak akan tersimpan otomatis di sini.'
              : 'When Auto Sync Contacts is enabled and WhatsApp is connected, contacts appear here automatically.'}
          </p>
        </GlassCard>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {contacts.map((c) => {
              const title = getContactTitle(c);
              const subName = c.isSaved ? c.name : c.notify || c.verifiedName || null;
              return (
                <GlassCard
                  key={c.jid}
                  className="p-4 flex flex-col gap-3 hover:border-[var(--md-primary)] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedContact(c)}
                    className="flex items-center gap-3 text-left min-w-0 cursor-pointer"
                  >
                    <ContactAvatar
                      accountId={activeAccount.id}
                      jid={c.jid}
                      label={title}
                      initialUrl={c.avatarUrl ?? null}
                      initialStatus={c.avatarStatus ?? 'unknown'}
                      size="lg"
                      fetchIfConnected={isConnected}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-[var(--md-on-surface)] truncate">
                        {subName || c.phoneNumber || (isId ? 'Kontak WhatsApp' : 'WhatsApp Contact')}
                      </p>
                      {c.phoneNumber && (
                        <p className="text-xs font-mono tabular-nums text-[var(--md-on-surface-muted)] truncate">
                          {c.phoneNumber}
                        </p>
                      )}
                      <p className="text-[11px] mt-0.5 inline-flex items-center gap-1 text-[var(--md-on-surface-variant)]">
                        {c.isSaved ? (
                          <>
                            <UserCheck className="h-3 w-3 text-[var(--lg-success-text)]" />
                            <span>{isId ? 'Tersimpan' : 'Saved'}</span>
                          </>
                        ) : (
                          <>
                            <UserPlus className="h-3 w-3 text-[var(--lg-warning-text)]" />
                            <span>{isId ? 'Belum disimpan' : 'Unsaved'}</span>
                          </>
                        )}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 pt-2 border-t border-[var(--md-outline-variant)] mt-auto">
                    <button
                      type="button"
                      onClick={() => onOpenChat(c.jid)}
                      className="flex-1 h-8 px-2.5 rounded-lg bg-[var(--md-secondary-container)] text-[var(--md-primary)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      <span>{isId ? 'Buka Chat' : 'Open Chat'}</span>
                    </button>
                    {c.phoneNumber && (
                      <button
                        type="button"
                        onClick={() => void copyPhone(c.phoneNumber!, c.jid)}
                        aria-label={isId ? 'Salin nomor telepon' : 'Copy phone number'}
                        className="h-8 w-8 rounded-lg border border-[var(--md-outline-variant)] text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)] inline-flex items-center justify-center cursor-pointer"
                      >
                        {copiedId === c.jid ? <Check className="h-3.5 w-3.5 text-[var(--lg-success-text)]" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    )}
                  </div>
                </GlassCard>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2">
              <p className="text-xs text-[var(--md-on-surface-muted)] tabular-nums">
                {isId
                  ? `Halaman ${page + 1} dari ${totalPages} · ${total} kontak`
                  : `Page ${page + 1} of ${totalPages} · ${total} contacts`}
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

      {/* Contact Detail Modal */}
      {selectedContact && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs">
          <GlassCard className="w-full max-w-md p-6 space-y-5 lg-surface-elevated">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <ContactAvatar
                  accountId={activeAccount.id}
                  jid={selectedContact.jid}
                  label={getContactTitle(selectedContact)}
                  initialUrl={selectedContact.avatarUrl ?? null}
                  initialStatus={selectedContact.avatarStatus ?? 'unknown'}
                  size="xl"
                  fetchIfConnected={isConnected}
                />
                <div className="min-w-0">
                  <p className="text-base font-bold text-[var(--md-on-surface)] truncate">
                    {selectedContact.isSaved
                      ? selectedContact.name
                      : selectedContact.notify || selectedContact.verifiedName || selectedContact.phoneNumber || (isId ? 'Kontak WhatsApp' : 'WhatsApp Contact')}
                  </p>
                  <p className="text-xs text-[var(--md-on-surface-muted)]">
                    {selectedContact.isSaved
                      ? isId
                        ? 'Kontak tersimpan'
                        : 'Saved contact'
                      : isId
                        ? 'Belum disimpan'
                        : 'Unsaved number'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedContact(null)}
                aria-label={isId ? 'Tutup detail kontak' : 'Close contact details'}
                className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:bg-[var(--md-surface-container)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs border-t border-b border-[var(--md-outline-variant)] py-4">
              <div className="flex justify-between gap-3">
                <span className="text-[var(--md-on-surface-muted)]">{isId ? 'Nomor WhatsApp' : 'Phone Number'}</span>
                <span className="font-mono tabular-nums font-semibold text-[var(--md-on-surface)]">
                  {selectedContact.phoneNumber || '—'}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[var(--md-on-surface-muted)]">{isId ? 'Nama Tersimpan' : 'Saved Name'}</span>
                <span className="text-[var(--md-on-surface)] text-right">{selectedContact.name || '—'}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[var(--md-on-surface-muted)]">{isId ? 'Nama Profil WA' : 'WA Profile Name'}</span>
                <span className="text-[var(--md-on-surface)] text-right">
                  {selectedContact.notify || selectedContact.verifiedName || '—'}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[var(--md-on-surface-muted)]">{isId ? 'Terakhir Disinkron' : 'Last Synced'}</span>
                <span className="tabular-nums text-[var(--md-on-surface)]">
                  {new Date(selectedContact.updatedAt).toLocaleString(isId ? 'id-ID' : 'en-US')}
                </span>
              </div>
              {experienceMode === 'TECHNICAL' && (
                <div className="flex justify-between gap-3 pt-1">
                  <span className="text-[var(--md-on-surface-muted)]">Identifier</span>
                  <span className="font-mono text-[11px] text-[var(--md-on-surface-muted)] break-all text-right">
                    {selectedContact.jid}
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const jid = selectedContact.jid;
                  setSelectedContact(null);
                  onOpenChat(jid);
                }}
                className="flex-1 h-9 px-4 rounded-xl bg-[var(--md-primary)] text-[var(--md-on-primary)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>{isId ? 'Buka di Studio Inbox' : 'Open in Studio Inbox'}</span>
              </button>
              {selectedContact.phoneNumber && (
                <button
                  type="button"
                  onClick={() => void copyPhone(selectedContact.phoneNumber!, selectedContact.jid)}
                  className="h-9 px-3 rounded-xl border border-[var(--md-outline-variant)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Phone className="h-3.5 w-3.5" />
                  <span>{copiedId === selectedContact.jid ? (isId ? 'Disalin' : 'Copied') : isId ? 'Salin' : 'Copy'}</span>
                </button>
              )}
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  );
}
