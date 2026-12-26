import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Lock,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import type { Language } from '../core/designTokens';
import {
  vortexApi,
  type AccountWithRuntimeDto,
  type ContactListItemDto,
  type ForwardingFeatureKey,
  type ForwardingFeatureStatusDto,
  type ForwardingGroupDirectoryItemDto,
  type ForwardingHistoryRecordDto,
  type ForwardingHistoryStatus,
  type ForwardingOverviewDto,
  type ForwardingTargetDto,
  type ForwardingTargetMethod,
  type PhoneVerifyResultDto,
} from '../core/apiClient';
import { GlassButton, GlassCard, StatusPill } from './LiquidGlass';
import { ContactAvatar } from './ContactAvatar';

interface ForwardingCenterViewProps {
  language: Language;
  accounts: AccountWithRuntimeDto[];
  selectedAccountId: string | null;
  onSelectAccount: (id: string) => void;
  onRefreshAccounts: () => Promise<void>;
}

const FEATURE_META: Record<
  ForwardingFeatureKey,
  { emoji: string; titleId: string; titleEn: string; descId: string; descEn: string }
> = {
  anti_delete: {
    emoji: '🗑️',
    titleId: 'Anti Delete',
    titleEn: 'Anti Delete',
    descId: 'Teruskan salinan pesan dan media yang dihapus pengirim.',
    descEn: 'Forward copies of messages and media deleted by senders.',
  },
  anti_edit: {
    emoji: '✏️',
    titleId: 'Anti Edit',
    titleEn: 'Anti Edit',
    descId: 'Teruskan versi sebelum dan sesudah pesan yang diedit.',
    descEn: 'Forward before/after versions of edited messages.',
  },
  status_download: {
    emoji: '📥',
    titleId: 'Auto Download Status',
    titleEn: 'Auto Download Status',
    descId: 'Unduh dan teruskan foto/video status WhatsApp secara otomatis.',
    descEn: 'Automatically download and forward WhatsApp photo/video statuses.',
  },
  auto_forward: {
    emoji: '🔁',
    titleId: 'Auto Forward Private Chat',
    titleEn: 'Auto Forward Private Chat',
    descId: 'Teruskan pesan masuk dari chat pribadi beserta medianya.',
    descEn: 'Forward incoming private chat messages and media.',
  },
  view_once: {
    emoji: '👁️',
    titleId: 'View Once',
    titleEn: 'View Once',
    descId: 'Simpan dan teruskan media sekali lihat dengan tetap menjaga privasi baca.',
    descEn: 'Save and forward view-once media while keeping read receipts disabled.',
  },
};

function formatWibTime(ms: number): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms)) + ' WIB';
  } catch {
    return new Date(ms).toLocaleString();
  }
}

function sourceTypeLabel(src: ForwardingHistoryRecordDto['sourceType'], isId: boolean): string {
  switch (src) {
    case 'group':
      return isId ? 'Grup' : 'Group';
    case 'status':
      return isId ? 'Status WhatsApp' : 'WhatsApp Status';
    case 'private':
    default:
      return isId ? 'Chat pribadi' : 'Private chat';
  }
}

function statusPillTone(
  status: ForwardingHistoryStatus
): 'success' | 'warning' | 'error' | 'info' | 'neutral' {
  switch (status) {
    case 'SUCCESS':
    case 'SENT':
      return 'success';
    case 'PROCESSING':
      return 'info';
    case 'BLOCKED_CONFIG':
      return 'warning';
    case 'FAILED':
      return 'error';
    case 'SKIPPED_DUPLICATE':
    default:
      return 'neutral';
  }
}

interface TargetPickerModalProps {
  open: boolean;
  isId: boolean;
  accountId: string;
  title: string;
  multiSelect: boolean;
  initialTargets: ForwardingTargetDto[];
  selfLabel: string;
  selfConnected: boolean;
  onClose: () => void;
  onSave: (targets: ForwardingTargetDto[]) => Promise<void>;
}

const TargetPickerModal: React.FC<TargetPickerModalProps> = ({
  open,
  isId,
  accountId,
  title,
  multiSelect,
  initialTargets,
  selfLabel,
  selfConnected,
  onClose,
  onSave,
}) => {
  const [tab, setTab] = useState<ForwardingTargetMethod>('self');
  const [selected, setSelected] = useState<ForwardingTargetDto[]>([]);
  const [contacts, setContacts] = useState<ContactListItemDto[]>([]);
  const [contactsSearch, setContactsSearch] = useState('');
  const [contactsLoading, setContactsLoading] = useState(false);

  const [groups, setGroups] = useState<ForwardingGroupDirectoryItemDto[]>([]);
  const [groupsSearch, setGroupsSearch] = useState('');
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [groupsSource, setGroupsSource] = useState<'live' | 'cache'>('cache');
  const [groupsConnected, setGroupsConnected] = useState(false);
  const [groupsError, setGroupsError] = useState<string | null>(null);

  const [phoneInput, setPhoneInput] = useState('');
  const [phoneVerify, setPhoneVerify] = useState<PhoneVerifyResultDto | null>(null);
  const [phoneChecking, setPhoneChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelected(initialTargets);
    setError(null);
    setPhoneVerify(null);
    setPhoneInput('');
  }, [open, initialTargets]);

  const loadContacts = useCallback(
    async (q = '') => {
      setContactsLoading(true);
      try {
        const res = await vortexApi.listContacts(accountId, { search: q || undefined, limit: 150 });
        setContacts(res.contacts);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed loading contacts');
      } finally {
        setContactsLoading(false);
      }
    },
    [accountId]
  );

  const loadGroups = useCallback(
    async (q = '', refresh = false) => {
      setGroupsLoading(true);
      try {
        const res = await vortexApi.listForwardingGroups(accountId, {
          search: q || undefined,
          refresh,
        });
        setGroups(res.groups);
        setGroupsSource(res.source);
        setGroupsConnected(res.connected);
        setGroupsError(res.error);
      } catch (err) {
        setGroupsError(err instanceof Error ? err.message : 'Failed loading groups');
      } finally {
        setGroupsLoading(false);
      }
    },
    [accountId]
  );

  useEffect(() => {
    if (!open) return;
    if (tab === 'contact') void loadContacts(contactsSearch);
    if (tab === 'group') void loadGroups(groupsSearch, false);
  }, [open, tab, contactsSearch, groupsSearch, loadContacts, loadGroups]);

  if (!open) return null;

  const isPicked = (type: ForwardingTargetMethod, value: string) =>
    selected.some((t) => t.type === type && t.value === value);

  const toggleTarget = (target: ForwardingTargetDto) => {
    setError(null);
    if (!multiSelect) {
      setSelected([target]);
      return;
    }
    setSelected((prev) =>
      prev.some((t) => t.type === target.type && t.value === target.value)
        ? prev.filter((t) => !(t.type === target.type && t.value === target.value))
        : [...prev, target]
    );
  };

  const handleVerifyPhone = async () => {
    if (!phoneInput.trim()) return;
    setPhoneChecking(true);
    setError(null);
    try {
      const res = await vortexApi.verifyForwardingPhone(accountId, phoneInput.trim());
      setPhoneVerify(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed verifying phone');
    } finally {
      setPhoneChecking(false);
    }
  };

  const handleAddVerifiedPhone = () => {
    if (!phoneVerify?.valid || !phoneVerify.normalizedPhone || !phoneVerify.jid) return;
    const target: ForwardingTargetDto = {
      type: 'phone',
      value: phoneVerify.jid,
      label: phoneVerify.displayName
        ? `${phoneVerify.displayName} · ${phoneVerify.normalizedPhone}`
        : phoneVerify.normalizedPhone,
      phone: phoneVerify.normalizedPhone,
      verified: phoneVerify.existsOnWhatsApp === true,
    };
    toggleTarget(target);
    setPhoneInput('');
    setPhoneVerify(null);
  };

  const handleConfirm = async () => {
    if (selected.length === 0) {
      setError(isId ? 'Pilih minimal satu tujuan.' : 'Select at least one destination.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(selected);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed saving destinations');
    } finally {
      setSaving(false);
    }
  };

  const tabs: Array<{ id: ForwardingTargetMethod; label: string; icon: React.ReactNode }> = [
    { id: 'self', label: isId ? 'Chat Sendiri' : 'Self Chat', icon: <Smartphone className="h-3.5 w-3.5" /> },
    { id: 'contact', label: isId ? 'Kontak' : 'Contact', icon: <User className="h-3.5 w-3.5" /> },
    { id: 'phone', label: isId ? 'Nomor WA' : 'WA Number', icon: <Phone className="h-3.5 w-3.5" /> },
    { id: 'group', label: isId ? 'Grup WA' : 'WA Group', icon: <Users className="h-3.5 w-3.5" /> },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-[24px] lg-surface-elevated border border-[var(--lg-glass-border-strong)] p-5 max-h-[88vh] flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">{title}</h3>
            <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
              {multiSelect
                ? isId
                  ? 'Pilih satu atau beberapa tujuan langsung dari antarmuka tanpa mengetik JID.'
                  : 'Select one or more destinations directly without typing JIDs.'
                : isId
                  ? 'Pilih satu tujuan utama untuk akun WhatsApp aktif ini.'
                  : 'Choose a single primary destination for this active WhatsApp account.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-[var(--md-surface-container)] text-[var(--md-on-surface-variant)] cursor-pointer"
            aria-label={isId ? 'Tutup' : 'Close'}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                tab === t.id
                  ? 'bg-[var(--md-secondary-container)] text-[var(--md-primary)] border-[var(--md-outline)]'
                  : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)] border-transparent hover:bg-[var(--md-surface-container)]'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-3">
          {tab === 'self' && (
            <button
              type="button"
              onClick={() =>
                toggleTarget({
                  type: 'self',
                  value: 'SELF_CHAT',
                  label: selfLabel,
                  verified: selfConnected,
                })
              }
              className={`w-full text-left rounded-2xl border p-4 transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                isPicked('self', 'SELF_CHAT')
                  ? 'border-[var(--md-primary)] bg-[var(--md-secondary-container)]/50'
                  : 'border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] hover:bg-[var(--md-surface-container)]'
              }`}
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--md-on-surface)]">
                  {isId ? 'Chat Pribadi Sendiri (Default)' : 'Self Chat (Default)'}
                </p>
                <p className="text-xs text-[var(--md-on-surface-muted)] mt-1 break-words">{selfLabel}</p>
                {!selfConnected && (
                  <p className="text-[11px] text-[var(--lg-warning-text)] mt-1">
                    {isId
                      ? 'Akun belum terhubung — identitas nomor akan terisi otomatis saat paired & online.'
                      : 'Account disconnected — identity resolves automatically once paired & online.'}
                  </p>
                )}
              </div>
              <span
                className={`h-6 w-6 rounded-full flex items-center justify-center shrink-0 border ${
                  isPicked('self', 'SELF_CHAT')
                    ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)] border-transparent'
                    : 'border-[var(--md-outline)]'
                }`}
              >
                {isPicked('self', 'SELF_CHAT') && <Check className="h-3.5 w-3.5" />}
              </span>
            </button>
          )}

          {tab === 'contact' && (
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--md-on-surface-muted)]" />
                <input
                  type="text"
                  value={contactsSearch}
                  onChange={(e) => setContactsSearch(e.target.value)}
                  placeholder={isId ? 'Cari nama atau nomor kontak…' : 'Search contact name or number…'}
                  className="w-full pl-9 pr-3 py-2 rounded-xl text-sm bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-[var(--md-on-surface)]"
                />
              </div>
              {contactsLoading ? (
                <p className="text-xs text-[var(--md-on-surface-muted)] py-4 text-center">
                  {isId ? 'Memuat kontak…' : 'Loading contacts…'}
                </p>
              ) : contacts.length === 0 ? (
                <p className="text-xs text-[var(--md-on-surface-muted)] py-4 text-center">
                  {isId
                    ? 'Belum ada kontak tersimpan untuk akun ini. Hubungkan & sinkronkan kontak terlebih dahulu.'
                    : 'No contacts synced for this account yet. Pair and sync contacts first.'}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {contacts.map((c) => {
                    const display = c.name || c.notify || c.verifiedName || c.phoneNumber || c.jid.split('@')[0];
                    const phone = c.phoneNumber || c.jid.split('@')[0];
                    const val = c.jid;
                    const active = isPicked('contact', val);
                    return (
                      <button
                        key={c.jid}
                        type="button"
                        onClick={() =>
                          toggleTarget({
                            type: 'contact',
                            value: val,
                            label: display !== phone ? `${display} · ${phone}` : phone,
                            phone,
                          })
                        }
                        className={`w-full flex items-center gap-3 p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--md-primary)] bg-[var(--md-secondary-container)]/45'
                            : 'border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] hover:bg-[var(--md-surface-container)]'
                        }`}
                      >
                        <ContactAvatar
                          accountId={accountId}
                          jid={c.jid}
                          label={display}
                          initialUrl={c.avatarUrl ?? null}
                          initialStatus={c.avatarStatus ?? 'unknown'}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-[var(--md-on-surface)] truncate">{display}</p>
                          <p className="text-xs text-[var(--md-on-surface-muted)] truncate">{phone}</p>
                        </div>
                        <span
                          className={`h-5 w-5 rounded-full flex items-center justify-center shrink-0 border ${
                            active
                              ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)] border-transparent'
                              : 'border-[var(--md-outline)]'
                          }`}
                        >
                          {active && <Check className="h-3 w-3" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'phone' && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="tel"
                  value={phoneInput}
                  onChange={(e) => {
                    setPhoneInput(e.target.value);
                    setPhoneVerify(null);
                  }}
                  placeholder={isId ? 'Contoh: +6281234567890' : 'Example: +6281234567890'}
                  className="flex-1 px-3 py-2 rounded-xl text-sm bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-[var(--md-on-surface)]"
                />
                <GlassButton
                  size="sm"
                  variant="secondary"
                  icon={<Search className="h-3.5 w-3.5" />}
                  onClick={handleVerifyPhone}
                  disabled={phoneChecking || !phoneInput.trim()}
                >
                  {phoneChecking
                    ? isId
                      ? 'Memeriksa…'
                      : 'Checking…'
                    : isId
                      ? 'Validasi & Cek'
                      : 'Validate & Check'}
                </GlassButton>
              </div>
              <p className="text-[11px] text-[var(--md-on-surface-muted)]">
                {isId
                  ? 'Pemeriksaan bersifat read-only. Aplikasi tidak pernah mengirim pesan uji otomatis.'
                  : 'Verification is read-only. No automatic test message is ever sent.'}
              </p>

              {phoneVerify && (
                <div
                  className={`rounded-2xl border p-3.5 space-y-2 ${
                    phoneVerify.valid
                      ? 'border-[color-mix(in_srgb,var(--lg-success)_35%,transparent)] bg-[color-mix(in_srgb,var(--lg-success)_8%,transparent)]'
                      : 'border-[color-mix(in_srgb,var(--lg-error)_35%,transparent)] bg-[color-mix(in_srgb,var(--lg-error)_8%,transparent)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[var(--md-on-surface)]">
                        {phoneVerify.valid
                          ? isId
                            ? 'Format nomor valid'
                            : 'Valid number format'
                          : isId
                            ? 'Nomor tidak dapat digunakan'
                            : 'Number cannot be used'}
                      </p>
                      {phoneVerify.normalizedPhone && (
                        <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
                          {phoneVerify.displayName
                            ? `${phoneVerify.displayName} · ${phoneVerify.normalizedPhone}`
                            : phoneVerify.normalizedPhone}
                        </p>
                      )}
                      {phoneVerify.existsOnWhatsApp === true && (
                        <p className="text-[11px] text-[var(--lg-success-text)] mt-0.5">
                          {isId ? 'Terdaftar di WhatsApp (cek langsung read-only).' : 'Registered on WhatsApp (live read-only check).'}
                        </p>
                      )}
                      {phoneVerify.error && (
                        <p className="text-[11px] text-[var(--lg-error-text)] mt-0.5">{phoneVerify.error}</p>
                      )}
                    </div>
                    {phoneVerify.valid && (
                      <GlassButton size="sm" variant="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={handleAddVerifiedPhone}>
                        {isId ? 'Pilih' : 'Select'}
                      </GlassButton>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'group' && (
            <div className="space-y-2.5">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--md-on-surface-muted)]" />
                  <input
                    type="text"
                    value={groupsSearch}
                    onChange={(e) => setGroupsSearch(e.target.value)}
                    placeholder={isId ? 'Cari nama grup WhatsApp…' : 'Search WhatsApp group name…'}
                    className="w-full pl-9 pr-3 py-2 rounded-xl text-sm bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-[var(--md-on-surface)]"
                  />
                </div>
                <GlassButton
                  size="sm"
                  variant="secondary"
                  icon={<RefreshCw className={`h-3.5 w-3.5 ${groupsLoading ? 'animate-spin' : ''}`} />}
                  onClick={() => void loadGroups(groupsSearch, true)}
                  disabled={groupsLoading}
                >
                  {isId ? 'Muat Ulang' : 'Reload'}
                </GlassButton>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <StatusPill tone={groupsSource === 'live' ? 'success' : groupsConnected ? 'info' : 'warning'}>
                  {groupsSource === 'live'
                    ? isId
                      ? 'Daftar grup langsung'
                      : 'Live group list'
                    : isId
                      ? 'Cache tersimpan'
                      : 'Cached list'}
                </StatusPill>
                {groupsError && (
                  <span className="text-[var(--md-on-surface-muted)]">{groupsError}</span>
                )}
              </div>

              {groupsLoading ? (
                <p className="text-xs text-[var(--md-on-surface-muted)] py-4 text-center">
                  {isId ? 'Mengambil daftar grup dari akun aktif…' : 'Fetching groups from active account…'}
                </p>
              ) : groups.length === 0 ? (
                <p className="text-xs text-[var(--md-on-surface-muted)] py-4 text-center">
                  {isId
                    ? 'Tidak ada grup ditemukan. Pastikan akun WhatsApp terhubung lalu tekan Muat Ulang.'
                    : 'No groups found. Make sure WhatsApp is connected and click Reload.'}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {groups.map((g) => {
                    const active = isPicked('group', g.groupJid);
                    const name = g.displayName || (isId ? 'Grup WhatsApp' : 'WhatsApp Group');
                    return (
                      <button
                        key={g.groupJid}
                        type="button"
                        onClick={() =>
                          toggleTarget({
                            type: 'group',
                            value: g.groupJid,
                            label: name,
                            participantCount: g.participantCount ?? null,
                          })
                        }
                        className={`w-full flex items-center gap-3 p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--md-primary)] bg-[var(--md-secondary-container)]/45'
                            : 'border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] hover:bg-[var(--md-surface-container)]'
                        }`}
                      >
                        <ContactAvatar
                          accountId={accountId}
                          jid={g.groupJid}
                          label={name}
                          isGroup
                          initialUrl={g.avatarUrl ?? null}
                          initialStatus={g.avatarStatus ?? 'unknown'}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-[var(--md-on-surface)] truncate">{name}</p>
                          <p className="text-xs text-[var(--md-on-surface-muted)]">
                            {typeof g.participantCount === 'number'
                              ? isId
                                ? `${g.participantCount} anggota`
                                : `${g.participantCount} members`
                              : isId
                                ? 'Jumlah anggota belum tersedia'
                                : 'Member count unavailable'}
                          </p>
                        </div>
                        <span
                          className={`h-5 w-5 rounded-full flex items-center justify-center shrink-0 border ${
                            active
                              ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)] border-transparent'
                              : 'border-[var(--md-outline)]'
                          }`}
                        >
                          {active && <Check className="h-3 w-3" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {selected.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[var(--md-outline-variant)]">
            {selected.map((t) => (
              <span
                key={`${t.type}:${t.value}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs bg-[var(--md-secondary-container)] text-[var(--md-on-surface)]"
              >
                <span className="truncate max-w-[200px]">{t.label}</span>
                <button
                  type="button"
                  onClick={() =>
                    setSelected((prev) => prev.filter((x) => !(x.type === t.type && x.value === t.value)))
                  }
                  className="text-[var(--md-on-surface-muted)] hover:text-[var(--lg-error-text)] cursor-pointer"
                  aria-label="Remove"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {error && (
          <p className="text-xs text-[var(--lg-error-text)] bg-[color-mix(in_srgb,var(--lg-error)_10%,transparent)] px-3 py-2 rounded-xl">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2">
          <GlassButton size="sm" variant="ghost" onClick={onClose}>
            {isId ? 'Batal' : 'Cancel'}
          </GlassButton>
          <GlassButton size="sm" variant="primary" onClick={handleConfirm} disabled={saving}>
            {saving ? (isId ? 'Menyimpan…' : 'Saving…') : isId ? 'Simpan Tujuan' : 'Save Destinations'}
          </GlassButton>
        </div>
      </div>
    </div>
  );
};

export const ForwardingCenterView: React.FC<ForwardingCenterViewProps> = ({
  language,
  accounts,
  selectedAccountId,
  onSelectAccount,
  onRefreshAccounts,
}) => {
  const isId = language === 'id';
  const activeAccountId = selectedAccountId ?? accounts[0]?.id ?? null;

  const [overview, setOverview] = useState<ForwardingOverviewDto | null>(null);
  const [history, setHistory] = useState<ForwardingHistoryRecordDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [savingPrimary, setSavingPrimary] = useState(false);
  const [savingFeature, setSavingFeature] = useState<ForwardingFeatureKey | null>(null);
  const [toast, setToast] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const [featureFilter, setFeatureFilter] = useState<ForwardingFeatureKey | ''>('');
  const [statusFilter, setStatusFilter] = useState<ForwardingHistoryStatus | ''>('');

  const [primaryPickerOpen, setPrimaryPickerOpen] = useState(false);
  const [featurePickerKey, setFeaturePickerKey] = useState<ForwardingFeatureKey | null>(null);

  const [primaryPhoneInput, setPrimaryPhoneInput] = useState('');
  const [primaryPhoneVerify, setPrimaryPhoneVerify] = useState<PhoneVerifyResultDto | null>(null);
  const [checkingPrimaryPhone, setCheckingPrimaryPhone] = useState(false);

  const showToast = useCallback((tone: 'success' | 'error', text: string) => {
    setToast({ tone, text });
    window.setTimeout(() => setToast((prev) => (prev?.text === text ? null : prev)), 4000);
  }, []);

  const loadOverview = useCallback(async () => {
    if (!activeAccountId) {
      setOverview(null);
      return;
    }
    setLoading(true);
    try {
      const data = await vortexApi.getForwardingOverview(activeAccountId);
      setOverview(data);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed loading forwarding overview');
    } finally {
      setLoading(false);
    }
  }, [activeAccountId, showToast]);

  const loadHistory = useCallback(async () => {
    if (!activeAccountId) {
      setHistory([]);
      return;
    }
    setHistoryLoading(true);
    try {
      const res = await vortexApi.listForwardingHistory(activeAccountId, {
        feature: featureFilter,
        status: statusFilter,
        limit: 120,
      });
      setHistory(res.logs);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed loading history');
    } finally {
      setHistoryLoading(false);
    }
  }, [activeAccountId, featureFilter, statusFilter, showToast]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const selfDisplayLabel = useMemo(() => {
    if (!overview) return isId ? 'Chat Pribadi Sendiri' : 'Self Chat';
    if (overview.self.phone) {
      return overview.self.name
        ? `${overview.self.phone} · ${overview.self.name}`
        : overview.self.phone;
    }
    return isId
      ? 'Otomatis mengikuti akun WhatsApp yang sedang dipairing'
      : 'Automatically follows the currently paired WhatsApp account';
  }, [overview, isId]);

  const handleSetPrimaryTarget = async (targets: ForwardingTargetDto[]) => {
    if (!activeAccountId || targets.length === 0) return;
    const target = targets[0];
    setSavingPrimary(true);
    try {
      const updated = await vortexApi.saveForwardingPrimary(activeAccountId, {
        method: target.type,
        value: target.value,
        label: target.label,
        phone: target.phone,
      });
      setOverview(updated);
      await onRefreshAccounts();
      showToast(
        'success',
        isId ? 'Tujuan utama penerusan berhasil diperbarui.' : 'Primary forwarding destination updated.'
      );
    } finally {
      setSavingPrimary(false);
    }
  };

  const handleQuickSelfPrimary = async () => {
    if (!activeAccountId) return;
    setSavingPrimary(true);
    try {
      const updated = await vortexApi.saveForwardingPrimary(activeAccountId, { method: 'self' });
      setOverview(updated);
      await onRefreshAccounts();
      showToast(
        'success',
        isId ? 'Tujuan utama diatur ke Chat Pribadi Sendiri.' : 'Primary destination set to Self Chat.'
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed updating destination');
    } finally {
      setSavingPrimary(false);
    }
  };

  const handleVerifyPrimaryPhone = async () => {
    if (!activeAccountId || !primaryPhoneInput.trim()) return;
    setCheckingPrimaryPhone(true);
    try {
      const res = await vortexApi.verifyForwardingPhone(activeAccountId, primaryPhoneInput.trim());
      setPrimaryPhoneVerify(res);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed verifying phone');
    } finally {
      setCheckingPrimaryPhone(false);
    }
  };

  const handleSavePrimaryPhone = async () => {
    if (!primaryPhoneVerify?.valid || !primaryPhoneVerify.normalizedPhone) return;
    await handleSetPrimaryTarget([
      {
        type: 'phone',
        value: primaryPhoneVerify.jid ?? primaryPhoneVerify.normalizedPhone,
        label: primaryPhoneVerify.displayName
          ? `${primaryPhoneVerify.displayName} · ${primaryPhoneVerify.normalizedPhone}`
          : primaryPhoneVerify.normalizedPhone,
        phone: primaryPhoneVerify.normalizedPhone,
      },
    ]);
    setPrimaryPhoneInput('');
    setPrimaryPhoneVerify(null);
  };

  const handleSaveFeature = async (
    feature: ForwardingFeatureKey,
    patch: { enabled: boolean; mode: 'primary' | 'custom'; targets: ForwardingTargetDto[] }
  ) => {
    if (!activeAccountId) return;
    setSavingFeature(feature);
    try {
      const updated = await vortexApi.saveForwardingFeatureRule(activeAccountId, feature, patch);
      setOverview(updated);
      await onRefreshAccounts();
      showToast(
        'success',
        isId
          ? `Pengaturan ${FEATURE_META[feature].titleId} disimpan.`
          : `${FEATURE_META[feature].titleEn} settings saved.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed saving feature routing');
      throw err;
    } finally {
      setSavingFeature(null);
    }
  };

  const activeFeaturePickerObj: ForwardingFeatureStatusDto | null = useMemo(() => {
    if (!featurePickerKey || !overview) return null;
    return overview.features.find((f) => f.feature === featurePickerKey) ?? null;
  }, [featurePickerKey, overview]);

  if (!activeAccountId) {
    return (
      <GlassCard>
        <div className="text-center py-10 space-y-2">
          <Send className="h-8 w-8 mx-auto text-[var(--md-primary)]" />
          <p className="text-sm font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Belum ada akun WhatsApp' : 'No WhatsApp account yet'}
          </p>
          <p className="text-xs text-[var(--md-on-surface-muted)]">
            {isId
              ? 'Tambahkan dan pairing akun WhatsApp terlebih dahulu untuk mengatur Pusat Penerusan.'
              : 'Add and pair a WhatsApp account first to configure the Forwarding Center.'}
          </p>
        </div>
      </GlassCard>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Account Isolation Selector */}
      <GlassCard elevated compact>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-[var(--md-on-surface)]">
                {isId ? '📤 Pusat Penerusan' : '📤 Forwarding Center'}
              </h2>
              <StatusPill tone={overview?.connected ? 'success' : 'warning'}>
                {overview?.connected
                  ? isId
                    ? 'Akun Terhubung'
                    : 'Account Connected'
                  : isId
                    ? 'Akun Offline'
                    : 'Account Offline'}
              </StatusPill>
              <StatusPill tone="info">
                <Lock className="h-3 w-3" />
                <span>{isId ? 'Read Receipt: Never' : 'Read Receipt: Never'}</span>
              </StatusPill>
            </div>
            <p className="text-xs text-[var(--md-on-surface-muted)] max-w-2xl">
              {isId
                ? 'Kelola satu tujuan utama atau tujuan khusus per fitur untuk akun ini saja. Membuka halaman ini tidak pernah menandai pesan sebagai dibaca.'
                : 'Manage one primary destination or per-feature targets strictly isolated to this account. Opening this page never marks messages as read.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {accounts.length > 0 && (
              <select
                value={activeAccountId}
                onChange={(e) => onSelectAccount(e.target.value)}
                className="px-3 py-2 rounded-xl text-xs font-medium bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-[var(--md-on-surface)]"
                aria-label={isId ? 'Pilih Akun WhatsApp' : 'Select WhatsApp Account'}
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.label} {acc.phoneNumber ? `· ${acc.phoneNumber}` : ''} ({acc.runtime?.state ?? 'STOPPED'})
                  </option>
                ))}
              </select>
            )}
            <GlassButton
              size="sm"
              variant="secondary"
              icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
              onClick={() => {
                void loadOverview();
                void loadHistory();
              }}
            >
              {isId ? 'Muat Ulang' : 'Refresh'}
            </GlassButton>
          </div>
        </div>
      </GlassCard>

      {toast && (
        <div
          className={`rounded-2xl border px-4 py-2.5 text-xs font-medium flex items-center gap-2 ${
            toast.tone === 'success'
              ? 'border-[color-mix(in_srgb,var(--lg-success)_35%,transparent)] bg-[color-mix(in_srgb,var(--lg-success)_10%,transparent)] text-[var(--lg-success-text)]'
              : 'border-[color-mix(in_srgb,var(--lg-error)_35%,transparent)] bg-[color-mix(in_srgb,var(--lg-error)_10%,transparent)] text-[var(--lg-error-text)]'
          }`}
        >
          {toast.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Section 1: Tujuan Utama Penerusan */}
      <GlassCard>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-[var(--md-outline-variant)]">
          <div>
            <h3 className="text-sm font-semibold text-[var(--md-on-surface)]">
              {isId ? '1. Tujuan Utama Penerusan' : '1. Primary Forwarding Destination'}
            </h3>
            <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
              {isId
                ? 'Digunakan oleh semua fitur yang disetel ke mode "Gunakan Tujuan Utama".'
                : 'Used by every feature set to "Use Primary Destination".'}
            </p>
          </div>
          {overview && (
            <StatusPill tone={overview.primary.status === 'READY' ? 'success' : 'warning'}>
              {overview.primary.status === 'READY'
                ? isId
                  ? 'Siap Mengirim'
                  : 'Ready'
                : 'BLOCKED_CONFIG'}
            </StatusPill>
          )}
        </div>

        <div className="mt-4 rounded-2xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--md-on-surface-muted)]">
              {isId ? 'Tujuan Aktif Saat Ini' : 'Current Active Target'}
            </p>
            <p className="text-sm font-semibold text-[var(--md-on-surface)] mt-0.5 break-words">
              {overview?.primary.label ?? '—'}
            </p>
            {overview?.primary.error && (
              <p className="text-xs text-[var(--lg-warning-text)] mt-1">{overview.primary.error}</p>
            )}
          </div>
          <GlassButton
            size="sm"
            variant="primary"
            icon={<Send className="h-3.5 w-3.5" />}
            onClick={() => setPrimaryPickerOpen(true)}
            disabled={savingPrimary}
          >
            {isId ? 'Ubah Tujuan Utama' : 'Change Primary'}
          </GlassButton>
        </div>

        {/* 4 Quick Method Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mt-4">
          <button
            type="button"
            onClick={handleQuickSelfPrimary}
            disabled={savingPrimary}
            className={`text-left rounded-2xl border p-3.5 transition-colors cursor-pointer ${
              overview?.primary.method === 'self'
                ? 'border-[var(--md-primary)] bg-[var(--md-secondary-container)]/45'
                : 'border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] hover:bg-[var(--md-surface-container)]'
            }`}
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--md-on-surface)]">
              <Smartphone className="h-4 w-4 text-[var(--md-primary)]" />
              <span>{isId ? 'Chat Pribadi Sendiri' : 'Self Chat'}</span>
            </div>
            <p className="text-[11px] text-[var(--md-on-surface-muted)] mt-1.5 break-words">{selfDisplayLabel}</p>
          </button>

          <button
            type="button"
            onClick={() => setPrimaryPickerOpen(true)}
            className={`text-left rounded-2xl border p-3.5 transition-colors cursor-pointer ${
              overview?.primary.method === 'contact'
                ? 'border-[var(--md-primary)] bg-[var(--md-secondary-container)]/45'
                : 'border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] hover:bg-[var(--md-surface-container)]'
            }`}
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--md-on-surface)]">
              <User className="h-4 w-4 text-[var(--md-primary)]" />
              <span>{isId ? 'Pilih Kontak' : 'Select Contact'}</span>
            </div>
            <p className="text-[11px] text-[var(--md-on-surface-muted)] mt-1.5">
              {isId
                ? 'Cari dari daftar kontak WhatsApp aktif tanpa mengetik JID.'
                : 'Search active WhatsApp contacts without typing JIDs.'}
            </p>
          </button>

          <div
            className={`rounded-2xl border p-3.5 ${
              overview?.primary.method === 'phone'
                ? 'border-[var(--md-primary)] bg-[var(--md-secondary-container)]/35'
                : 'border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)]'
            }`}
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--md-on-surface)]">
              <Phone className="h-4 w-4 text-[var(--md-primary)]" />
              <span>{isId ? 'Nomor WhatsApp Lain' : 'Other WA Number'}</span>
            </div>
            <div className="flex gap-1.5 mt-2">
              <input
                type="tel"
                value={primaryPhoneInput}
                onChange={(e) => {
                  setPrimaryPhoneInput(e.target.value);
                  setPrimaryPhoneVerify(null);
                }}
                placeholder="+62812…"
                className="min-w-0 flex-1 px-2.5 py-1.5 rounded-lg text-xs bg-[var(--md-surface)] border border-[var(--md-outline-variant)] text-[var(--md-on-surface)]"
              />
              <GlassButton
                size="sm"
                variant="secondary"
                onClick={handleVerifyPrimaryPhone}
                disabled={checkingPrimaryPhone || !primaryPhoneInput.trim()}
              >
                {checkingPrimaryPhone ? '…' : isId ? 'Cek' : 'Check'}
              </GlassButton>
            </div>
            {primaryPhoneVerify && (
              <div className="mt-2 space-y-1">
                <p
                  className={`text-[11px] ${
                    primaryPhoneVerify.valid ? 'text-[var(--lg-success-text)]' : 'text-[var(--lg-error-text)]'
                  }`}
                >
                  {primaryPhoneVerify.valid
                    ? primaryPhoneVerify.displayName
                      ? `${primaryPhoneVerify.displayName} (${primaryPhoneVerify.normalizedPhone})`
                      : primaryPhoneVerify.normalizedPhone
                    : primaryPhoneVerify.error}
                </p>
                {primaryPhoneVerify.valid && (
                  <GlassButton size="sm" variant="primary" onClick={handleSavePrimaryPhone} disabled={savingPrimary}>
                    {isId ? 'Gunakan Nomor Ini' : 'Use This Number'}
                  </GlassButton>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setPrimaryPickerOpen(true)}
            className={`text-left rounded-2xl border p-3.5 transition-colors cursor-pointer ${
              overview?.primary.method === 'group'
                ? 'border-[var(--md-primary)] bg-[var(--md-secondary-container)]/45'
                : 'border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] hover:bg-[var(--md-surface-container)]'
            }`}
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--md-on-surface)]">
              <Users className="h-4 w-4 text-[var(--md-primary)]" />
              <span>{isId ? 'Pilih Grup WhatsApp' : 'Select WA Group'}</span>
            </div>
            <p className="text-[11px] text-[var(--md-on-surface-muted)] mt-1.5">
              {isId
                ? 'Ambil daftar grup langsung dari akun aktif & pilih melalui antarmuka.'
                : 'Load live groups from the active account & pick via UI.'}
            </p>
          </button>
        </div>
      </GlassCard>

      {/* Section 2: Pengaturan Tujuan per Fitur */}
      <GlassCard>
        <div className="pb-4 border-b border-[var(--md-outline-variant)]">
          <h3 className="text-sm font-semibold text-[var(--md-on-surface)]">
            {isId ? '2. Pengaturan Tujuan per Fitur' : '2. Per-Feature Routing'}
          </h3>
          <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
            {isId
              ? 'Semua fitur baru aktif default dengan Chat Pribadi Sendiri. Setiap fitur dapat diarahkan ke satu atau beberapa tujuan khusus.'
              : 'All features default ON to Self Chat for new accounts. Each feature can be routed to one or more custom destinations.'}
          </p>
        </div>

        <div className="divide-y divide-[var(--md-outline-variant)]">
          {(overview?.features ?? []).map((item) => {
            const meta = FEATURE_META[item.feature];
            const isSaving = savingFeature === item.feature;
            return (
              <div key={item.feature} className="py-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[var(--md-on-surface)]">
                        {meta.emoji} {isId ? meta.titleId : meta.titleEn}
                      </span>
                      <StatusPill
                        tone={
                          item.status === 'READY'
                            ? 'success'
                            : item.status === 'DISABLED'
                              ? 'neutral'
                              : 'warning'
                        }
                      >
                        {item.status === 'READY'
                          ? isId
                            ? 'SIAP'
                            : 'READY'
                          : item.status === 'DISABLED'
                            ? isId
                              ? 'NONAKTIF'
                              : 'OFF'
                            : isId
                              ? 'BELUM KONFIGURASI'
                              : 'BLOCKED_CONFIG'}
                      </StatusPill>
                    </div>
                    <p className="text-xs text-[var(--md-on-surface-muted)]">
                      {isId ? meta.descId : meta.descEn}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={item.enabled}
                    disabled={isSaving}
                    onClick={() =>
                      void handleSaveFeature(item.feature, {
                        enabled: !item.enabled,
                        mode: item.mode,
                        targets: item.targets,
                      })
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                      item.enabled
                        ? 'bg-[var(--md-primary)] border-transparent'
                        : 'bg-[var(--md-surface-container-high)] border-[var(--lg-glass-border-strong)]'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                        item.enabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="inline-flex rounded-xl p-0.5 bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)] self-start">
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() =>
                        void handleSaveFeature(item.feature, {
                          enabled: item.enabled,
                          mode: 'primary',
                          targets: [],
                        })
                      }
                      className={`px-3 py-1.5 rounded-[10px] text-xs font-medium cursor-pointer transition-colors ${
                        item.mode === 'primary'
                          ? 'bg-[var(--md-surface)] text-[var(--md-primary)] shadow-xs'
                          : 'text-[var(--md-on-surface-muted)]'
                      }`}
                    >
                      {isId ? 'Tujuan Utama' : 'Primary'}
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => setFeaturePickerKey(item.feature)}
                      className={`px-3 py-1.5 rounded-[10px] text-xs font-medium cursor-pointer transition-colors ${
                        item.mode === 'custom'
                          ? 'bg-[var(--md-surface)] text-[var(--md-primary)] shadow-xs'
                          : 'text-[var(--md-on-surface-muted)]'
                      }`}
                    >
                      {isId ? 'Tujuan Khusus' : 'Custom'}
                    </button>
                  </div>

                  {item.mode === 'primary' ? (
                    <span className="text-xs text-[var(--md-on-surface-muted)] truncate">
                      → {overview?.primary.label ?? '—'}
                    </span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.targets.map((t) => (
                        <span
                          key={`${item.feature}:${t.type}:${t.value}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] bg-[var(--md-secondary-container)] text-[var(--md-on-surface)]"
                        >
                          <span className="truncate max-w-[180px]">{t.label}</span>
                          {item.targets.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleSaveFeature(item.feature, {
                                  enabled: item.enabled,
                                  mode: 'custom',
                                  targets: item.targets.filter(
                                    (x) => !(x.type === t.type && x.value === t.value)
                                  ),
                                })
                              }
                              className="text-[var(--md-on-surface-muted)] hover:text-[var(--lg-error-text)] cursor-pointer"
                              aria-label="Remove target"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </span>
                      ))}
                      <GlassButton
                        size="sm"
                        variant="secondary"
                        icon={<Plus className="h-3.5 w-3.5" />}
                        onClick={() => setFeaturePickerKey(item.feature)}
                      >
                        {isId ? 'Atur Tujuan' : 'Edit Targets'}
                      </GlassButton>
                    </div>
                  )}
                </div>

                {item.status === 'BLOCKED_CONFIG' && item.blockedReason && (
                  <p className="text-[11px] text-[var(--lg-warning-text)]">{item.blockedReason}</p>
                )}
              </div>
            );
          })}
        </div>
      </GlassCard>

      {/* Section 3: Riwayat Penerusan */}
      <GlassCard>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-4 border-b border-[var(--md-outline-variant)]">
          <div>
            <h3 className="text-sm font-semibold text-[var(--md-on-surface)]">
              {isId ? '3. Riwayat Penerusan' : '3. Forwarding History'}
            </h3>
            <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
              {isId
                ? 'Status SUCCESS hanya dicatat jika WhatsApp mengonfirmasi ID pesan.'
                : 'SUCCESS is only recorded once WhatsApp confirms a message ID.'}
            </p>
          </div>
          {overview && (
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusPill tone="neutral">Total: {overview.summary.total}</StatusPill>
              <StatusPill tone="success">SUCCESS: {overview.summary.success}</StatusPill>
              <StatusPill tone="info">PROCESSING: {overview.summary.processing}</StatusPill>
              <StatusPill tone="error">FAILED: {overview.summary.failed}</StatusPill>
              <StatusPill tone="warning">BLOCKED: {overview.summary.blockedConfig}</StatusPill>
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2 my-4">
          <select
            value={featureFilter}
            onChange={(e) => setFeatureFilter(e.target.value as ForwardingFeatureKey | '')}
            className="px-3 py-2 rounded-xl text-xs bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-[var(--md-on-surface)]"
            aria-label={isId ? 'Filter Fitur' : 'Filter Feature'}
          >
            <option value="">{isId ? 'Semua Fitur' : 'All Features'}</option>
            {(Object.keys(FEATURE_META) as ForwardingFeatureKey[]).map((key) => (
              <option key={key} value={key}>
                {FEATURE_META[key].emoji} {isId ? FEATURE_META[key].titleId : FEATURE_META[key].titleEn}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ForwardingHistoryStatus | '')}
            className="px-3 py-2 rounded-xl text-xs bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-[var(--md-on-surface)]"
            aria-label={isId ? 'Filter Status' : 'Filter Status'}
          >
            <option value="">{isId ? 'Semua Status' : 'All Statuses'}</option>
            <option value="SUCCESS">SUCCESS</option>
            <option value="PROCESSING">PROCESSING</option>
            <option value="FAILED">FAILED</option>
            <option value="BLOCKED_CONFIG">BLOCKED_CONFIG</option>
            <option value="SKIPPED_DUPLICATE">SKIPPED_DUPLICATE</option>
            <option value="SENT">SENT (legacy)</option>
          </select>

          <GlassButton
            size="sm"
            variant="secondary"
            icon={<RefreshCw className={`h-3.5 w-3.5 ${historyLoading ? 'animate-spin' : ''}`} />}
            onClick={() => void loadHistory()}
          >
            {isId ? 'Segarkan' : 'Reload'}
          </GlassButton>
        </div>

        {historyLoading ? (
          <p className="text-xs text-[var(--md-on-surface-muted)] py-6 text-center">
            {isId ? 'Memuat riwayat penerusan…' : 'Loading forwarding history…'}
          </p>
        ) : history.length === 0 ? (
          <div className="py-8 text-center space-y-1">
            <Clock className="h-6 w-6 mx-auto text-[var(--md-on-surface-muted)]" />
            <p className="text-xs text-[var(--md-on-surface-muted)]">
              {isId
                ? 'Belum ada riwayat penerusan yang sesuai filter.'
                : 'No forwarding history matches the selected filter.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {history.map((row) => {
              const feat = row.feature ? FEATURE_META[row.feature] : null;
              return (
                <div
                  key={row.id}
                  className="rounded-2xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-3.5 flex flex-col gap-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="text-xs font-semibold text-[var(--md-on-surface)]">
                        {feat
                          ? `${feat.emoji} ${isId ? feat.titleId : feat.titleEn}`
                          : isId
                            ? 'Penerusan'
                            : 'Forwarding'}
                      </span>
                      <StatusPill tone="neutral">{sourceTypeLabel(row.sourceType, isId)}</StatusPill>
                      <StatusPill tone="neutral">{row.kind}</StatusPill>
                    </div>
                    <StatusPill tone={statusPillTone(row.status)}>{row.status}</StatusPill>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-[var(--md-on-surface-muted)]">
                    <p className="truncate">
                      <span className="font-medium text-[var(--md-on-surface)]">
                        {isId ? 'Tujuan:' : 'Destination:'}
                      </span>{' '}
                      {row.destinationLabel || row.destinationJid}
                    </p>
                    <p className="sm:text-right">{formatWibTime(row.createdAt)}</p>
                  </div>

                  {row.error && (
                    <p className="text-[11px] text-[var(--lg-error-text)] break-words">{row.error}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>

      {/* Primary Destination Modal */}
      <TargetPickerModal
        open={primaryPickerOpen}
        isId={isId}
        accountId={activeAccountId}
        title={isId ? 'Pilih Tujuan Utama Penerusan' : 'Select Primary Forwarding Destination'}
        multiSelect={false}
        initialTargets={
          overview
            ? [
                {
                  type: overview.primary.method,
                  value: overview.primary.method === 'self' ? 'SELF_CHAT' : overview.primary.value,
                  label: overview.primary.label,
                  phone: overview.primary.normalizedPhone ?? undefined,
                },
              ]
            : []
        }
        selfLabel={selfDisplayLabel}
        selfConnected={Boolean(overview?.connected)}
        onClose={() => setPrimaryPickerOpen(false)}
        onSave={handleSetPrimaryTarget}
      />

      {/* Per-Feature Custom Destination Modal */}
      <TargetPickerModal
        open={Boolean(activeFeaturePickerObj)}
        isId={isId}
        accountId={activeAccountId}
        title={
          activeFeaturePickerObj
            ? isId
              ? `Tujuan Khusus — ${FEATURE_META[activeFeaturePickerObj.feature].titleId}`
              : `Custom Destinations — ${FEATURE_META[activeFeaturePickerObj.feature].titleEn}`
            : ''
        }
        multiSelect
        initialTargets={activeFeaturePickerObj?.targets ?? []}
        selfLabel={selfDisplayLabel}
        selfConnected={Boolean(overview?.connected)}
        onClose={() => setFeaturePickerKey(null)}
        onSave={async (targets) => {
          if (!activeFeaturePickerObj) return;
          await handleSaveFeature(activeFeaturePickerObj.feature, {
            enabled: activeFeaturePickerObj.enabled,
            mode: 'custom',
            targets,
          });
        }}
      />
    </div>
  );
};
