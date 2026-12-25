import React, { useEffect, useState } from 'react';
import {
  Check,
  Loader2,
  MessageSquare,
  Phone,
  Plus,
  Search,
  User,
  Users,
  X,
} from 'lucide-react';
import type { Language } from '../core/designTokens';
import {
  vortexApi,
  type ContactListItemDto,
  type GroupListItemDto,
} from '../core/apiClient';
import { GlassCard } from './LiquidGlass';
import { ContactAvatar } from './ContactAvatar';

export interface ForwardTargetEntry {
  type: 'current_chat' | 'contact' | 'phone' | 'group';
  value: string;
  label: string;
  phone?: string;
}

function normalizeIdPhone(raw: string): string | null {
  let digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 14) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8') && digits.length >= 9 && digits.length <= 13) {
    digits = `62${digits}`;
  }
  if (digits.length < 9 || digits.length > 16) return null;
  return digits;
}

interface ForwardDestinationDialogProps {
  open: boolean;
  language: Language;
  accountId: string;
  isConnected: boolean;
  selectedTargets: ForwardTargetEntry[];
  onClose: () => void;
  onSave: (targets: ForwardTargetEntry[]) => void;
}

type PickerTab = 'current' | 'contacts' | 'phone' | 'groups';

export function ForwardDestinationDialog({
  open,
  language,
  accountId,
  isConnected,
  selectedTargets,
  onClose,
  onSave,
}: ForwardDestinationDialogProps) {
  const isId = language === 'id';
  const [tab, setTab] = useState<PickerTab>('contacts');
  const [draft, setDraft] = useState<ForwardTargetEntry[]>(selectedTargets);
  const [query, setQuery] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneLabel, setPhoneLabel] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);

  const [contacts, setContacts] = useState<ContactListItemDto[]>([]);
  const [groups, setGroups] = useState<GroupListItemDto[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(selectedTargets);
    setPhoneError(null);
  }, [open, selectedTargets]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const t = window.setTimeout(() => {
      if (tab === 'contacts') {
        setLoading(true);
        void vortexApi
          .listContacts(accountId, { search: query.trim() || undefined, limit: 40, offset: 0 })
          .then((res) => {
            if (active) setContacts(res.items ?? res.contacts ?? []);
          })
          .catch(() => {
            if (active) setContacts([]);
          })
          .finally(() => {
            if (active) setLoading(false);
          });
      } else if (tab === 'groups') {
        setLoading(true);
        void vortexApi
          .listGroups(accountId, { search: query.trim() || undefined, limit: 40, offset: 0 })
          .then((res) => {
            if (active) setGroups(res.items);
          })
          .catch(() => {
            if (active) setGroups([]);
          })
          .finally(() => {
            if (active) setLoading(false);
          });
      }
    }, 220);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [accountId, open, query, tab]);

  if (!open) return null;

  const isSelected = (value: string) => draft.some((d) => d.value === value);

  const toggleTarget = (entry: ForwardTargetEntry) => {
    setDraft((prev) => {
      if (prev.some((p) => p.value === entry.value)) {
        return prev.filter((p) => p.value !== entry.value);
      }
      return [...prev, entry];
    });
  };

  const handleAddPhone = () => {
    const normalized = normalizeIdPhone(phoneInput);
    if (!normalized) {
      setPhoneError(
        isId
          ? 'Nomor tidak valid. Gunakan format seperti 081234567890 atau 6281234567890.'
          : 'Invalid phone number. Use a format like 081234567890 or 6281234567890.'
      );
      return;
    }
    const jid = `${normalized}@s.whatsapp.net`;
    if (draft.some((d) => d.value === jid)) {
      setPhoneError(isId ? 'Nomor tersebut sudah ada di daftar tujuan.' : 'Number already in destinations.');
      return;
    }
    setDraft((prev) => [
      ...prev,
      {
        type: 'phone',
        value: jid,
        label: phoneLabel.trim() ? `${normalized} ${phoneLabel.trim()}` : normalized,
        phone: normalized,
      },
    ]);
    setPhoneInput('');
    setPhoneLabel('');
    setPhoneError(null);
  };

  const tabs: Array<{ id: PickerTab; label: string; icon: React.ReactNode }> = [
    { id: 'contacts', label: isId ? 'Kontak Pribadi' : 'Contacts', icon: <User className="h-3.5 w-3.5" /> },
    { id: 'groups', label: isId ? 'Grup' : 'Groups', icon: <Users className="h-3.5 w-3.5" /> },
    { id: 'phone', label: isId ? 'Nomor Telepon' : 'Phone', icon: <Phone className="h-3.5 w-3.5" /> },
    { id: 'current', label: isId ? 'Chat Saat Ini' : 'Current Chat', icon: <MessageSquare className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
      <GlassCard className="w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden lg-surface-elevated">
        <div className="px-5 py-4 border-b border-[var(--md-outline-variant)] flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[var(--md-on-surface)]">
              {isId ? 'Pilih Tujuan Penerusan Pesan' : 'Select Forwarding Destinations'}
            </h3>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">
              {isId
                ? 'Pilih satu atau beberapa tujuan tanpa perlu mengetik identifier teknis.'
                : 'Choose one or more destinations without typing technical JIDs.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isId ? 'Tutup dialog' : 'Close dialog'}
            className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:bg-[var(--md-surface-container)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-5 pt-3 flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setQuery('');
              }}
              className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                tab === t.id
                  ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                  : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)]'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-5 flex-1 overflow-y-auto space-y-3 min-h-[240px]">
          {(tab === 'contacts' || tab === 'groups') && (
            <div className="relative">
              <Search className="h-4 w-4 text-[var(--md-on-surface-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  tab === 'contacts'
                    ? isId
                      ? 'Cari nama atau nomor kontak…'
                      : 'Search contact name or number…'
                    : isId
                      ? 'Cari nama grup…'
                      : 'Search group name…'
                }
                className="w-full h-9 pl-9 pr-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)]"
              />
            </div>
          )}

          {tab === 'current' && (
            <div className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-4 space-y-3">
              <p className="text-xs text-[var(--md-on-surface)] leading-relaxed">
                {isId
                  ? 'Mode "Chat tempat perintah" digunakan untuk mengirim hasil perintah langsung ke ruang obrolan asal. Untuk penerusan otomatis pesan masuk, sistem tetap menerapkan perlindungan anti-loop sehingga pesan tidak dipantulkan kembali ke pengirimnya.'
                  : 'Current chat mode targets the originating chat for command outputs. Passive auto-forwarding always applies anti-loop protection so incoming messages are never echoed back to the sender.'}
              </p>
              <button
                type="button"
                onClick={() =>
                  toggleTarget({
                    type: 'current_chat',
                    value: 'current_chat',
                    label: isId ? 'Chat tempat perintah' : 'Current command chat',
                  })
                }
                className={`h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                  isSelected('current_chat')
                    ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                    : 'bg-[var(--md-secondary-container)] text-[var(--md-primary)]'
                }`}
              >
                {isSelected('current_chat') ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                <span>
                  {isSelected('current_chat')
                    ? isId
                      ? 'Dipilih: Chat tempat perintah'
                      : 'Selected: Current chat'
                    : isId
                      ? 'Tambahkan chat tempat perintah'
                      : 'Add current chat'}
                </span>
              </button>
            </div>
          )}

          {tab === 'phone' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="tel"
                  value={phoneInput}
                  onChange={(e) => {
                    setPhoneInput(e.target.value);
                    setPhoneError(null);
                  }}
                  placeholder={isId ? 'Contoh: 081234567890' : 'Example: 6281234567890'}
                  className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)]"
                />
                <input
                  type="text"
                  value={phoneLabel}
                  onChange={(e) => setPhoneLabel(e.target.value)}
                  placeholder={isId ? 'Label opsional (mis: Admin Toko)' : 'Optional label'}
                  className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)]"
                />
              </div>
              {phoneError && <p className="text-xs text-[var(--lg-error-text)]">{phoneError}</p>}
              <button
                type="button"
                onClick={handleAddPhone}
                className="h-9 px-4 rounded-xl bg-[var(--md-secondary-container)] text-[var(--md-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{isId ? 'Validasi & Tambahkan Nomor' : 'Validate & Add Number'}</span>
              </button>
            </div>
          )}

          {tab === 'contacts' && (
            loading ? (
              <div className="py-10 text-center text-xs text-[var(--md-on-surface-muted)] flex items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{isId ? 'Memuat kontak…' : 'Loading contacts…'}</span>
              </div>
            ) : contacts.length === 0 ? (
              <p className="py-10 text-center text-xs text-[var(--md-on-surface-muted)]">
                {isId ? 'Belum ada kontak yang tersedia. Gunakan tab "Nomor Telepon" untuk memasukkan tujuan secara manual.' : 'No synced contacts available yet. Use the Phone tab to add a number.'}
              </p>
            ) : (
              <div className="space-y-1.5">
                {contacts.map((c) => {
                  const title = c.displayLabel || c.name || c.notify || c.phoneNumber || 'Kontak WhatsApp';
                  const selected = isSelected(c.jid);
                  return (
                    <button
                      key={c.jid}
                      type="button"
                      onClick={() =>
                        toggleTarget({
                          type: 'contact',
                          value: c.jid,
                          label: title,
                          phone: c.phoneNumber ?? undefined,
                        })
                      }
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        selected
                          ? 'border-[var(--md-primary)] bg-[var(--md-secondary-container)]'
                          : 'border-[var(--md-outline-variant)] hover:bg-[var(--md-surface-container-low)]'
                      }`}
                    >
                      <ContactAvatar
                        accountId={accountId}
                        jid={c.jid}
                        label={title}
                        initialUrl={c.avatarUrl ?? null}
                        initialStatus={c.avatarStatus ?? 'unknown'}
                        size="sm"
                        fetchIfConnected={isConnected}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-[var(--md-on-surface)] truncate">{title}</p>
                        <p className="text-[10px] text-[var(--md-on-surface-muted)]">
                          {c.isSaved ? (isId ? 'Tersimpan' : 'Saved') : isId ? 'Belum disimpan' : 'Unsaved'}
                        </p>
                      </div>
                      {selected && <Check className="h-4 w-4 text-[var(--md-primary)] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )
          )}

          {tab === 'groups' && (
            loading ? (
              <div className="py-10 text-center text-xs text-[var(--md-on-surface-muted)] flex items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{isId ? 'Memuat grup…' : 'Loading groups…'}</span>
              </div>
            ) : groups.length === 0 ? (
              <p className="py-10 text-center text-xs text-[var(--md-on-surface-muted)]">
                {isId ? 'Belum ada grup WhatsApp yang tersinkron untuk akun ini.' : 'No synced WhatsApp groups for this account yet.'}
              </p>
            ) : (
              <div className="space-y-1.5">
                {groups.map((g) => {
                  const selected = isSelected(g.groupJid);
                  return (
                    <button
                      key={g.groupJid}
                      type="button"
                      onClick={() =>
                        toggleTarget({
                          type: 'group',
                          value: g.groupJid,
                          label: g.displayName,
                        })
                      }
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        selected
                          ? 'border-[var(--md-primary)] bg-[var(--md-secondary-container)]'
                          : 'border-[var(--md-outline-variant)] hover:bg-[var(--md-surface-container-low)]'
                      }`}
                    >
                      <ContactAvatar
                        accountId={accountId}
                        jid={g.groupJid}
                        label={g.displayName}
                        isGroup
                        initialUrl={g.avatarUrl}
                        initialStatus={g.avatarStatus}
                        size="sm"
                        fetchIfConnected={isConnected}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-[var(--md-on-surface)] truncate">{g.displayName}</p>
                        <p className="text-[10px] text-[var(--md-on-surface-muted)] tabular-nums">
                          {isId ? `Grup · ${g.messageCount} pesan` : `Group · ${g.messageCount} messages`}
                        </p>
                      </div>
                      {selected && <Check className="h-4 w-4 text-[var(--md-primary)] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )
          )}
        </div>

        {/* Summary & Save Footer */}
        <div className="px-5 py-3.5 border-t border-[var(--md-outline-variant)] space-y-2.5 bg-[var(--md-surface-container-low)]">
          <div className="flex flex-wrap items-center gap-1.5 max-h-20 overflow-y-auto">
            {draft.length === 0 ? (
              <span className="text-[11px] text-[var(--md-on-surface-muted)]">
                {isId ? 'Belum ada tujuan dipilih.' : 'No destinations selected yet.'}
              </span>
            ) : (
              draft.map((t) => (
                <span
                  key={t.value}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[var(--md-secondary-container)] text-[var(--md-primary)] text-[11px] font-medium"
                >
                  <span className="truncate max-w-[160px]">{t.label}</span>
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => prev.filter((x) => x.value !== t.value))}
                    aria-label={isId ? `Hapus ${t.label}` : `Remove ${t.label}`}
                    className="cursor-pointer opacity-75 hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-xl border border-[var(--md-outline-variant)] text-xs font-medium cursor-pointer"
            >
              {isId ? 'Batal' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={() => {
                onSave(draft);
                onClose();
              }}
              className="h-9 px-4 rounded-xl bg-[var(--md-primary)] text-[var(--md-on-primary)] text-xs font-semibold cursor-pointer"
            >
              {isId ? `Simpan Tujuan (${draft.length})` : `Save Destinations (${draft.length})`}
            </button>
          </div>
        </div>
      </GlassCard>
    </div>
  );
}
