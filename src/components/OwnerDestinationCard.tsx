import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { GlassButton, GlassCard } from './LiquidGlass';
import { GlassDropdown } from './GlassDropdown';
import {
  vortexApi,
  type ContactListItemDto,
  type OwnerDestinationStatusDto,
} from '../core/apiClient';

interface OwnerDestinationCardProps {
  accountId: string | null;
  language: 'id' | 'en';
  onSaved?: () => void;
}

type DestMode = 'OWNER_DM' | 'SELF_CHAT' | 'CUSTOM_JID';

function statusTone(status: string): string {
  if (status === 'READY') {
    return 'bg-[color-mix(in_srgb,var(--lg-success)_14%,transparent)] text-[var(--lg-success-text)] border-[color-mix(in_srgb,var(--lg-success)_32%,transparent)]';
  }
  if (status === 'DISABLED') {
    return 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-muted)] border-[var(--md-outline-variant)]';
  }
  return 'bg-[color-mix(in_srgb,var(--lg-warning)_14%,transparent)] text-[var(--lg-warning-text)] border-[color-mix(in_srgb,var(--lg-warning)_32%,transparent)]';
}

export const OwnerDestinationCard: React.FC<OwnerDestinationCardProps> = ({
  accountId,
  language,
  onSaved,
}) => {
  const isId = language === 'id';
  const [data, setData] = useState<OwnerDestinationStatusDto | null>(null);
  const [mode, setMode] = useState<DestMode>('OWNER_DM');
  const [ownerNumber, setOwnerNumber] = useState('');
  const [customJid, setCustomJid] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [contacts, setContacts] = useState<ContactListItemDto[]>([]);
  const [contactSearch, setContactSearch] = useState('');

  const refresh = useCallback(async () => {
    if (!accountId) {
      setData(null);
      return;
    }
    setLoading(true);
    try {
      const res = await vortexApi.getOwnerDestination(accountId);
      setData(res);
      setMode(res.config.ownerDestinationMode ?? 'OWNER_DM');
      setOwnerNumber(res.config.ownerNumber ?? '');
      setCustomJid(res.config.ownerCustomJid ?? '');
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal memuat status Owner Destination.' });
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!pickerOpen || !accountId) return;
    let cancelled = false;
    vortexApi
      .listContacts(accountId, { search: contactSearch.trim() || undefined, limit: 30 })
      .then((res) => {
        if (!cancelled) setContacts(res.contacts ?? []);
      })
      .catch(() => {
        if (!cancelled) setContacts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [pickerOpen, accountId, contactSearch]);

  const handleValidate = async () => {
    if (!accountId) return;
    setNotice(null);
    setLoading(true);
    try {
      const res = await vortexApi.validateOwnerDestination(accountId, { mode, ownerNumber, customJid });
      setData((prev) => (prev ? { ...prev, readiness: res.readiness } : prev));
      setNotice({
        ok: res.resolution.status === 'READY',
        msg:
          res.resolution.status === 'READY'
            ? isId
              ? `Valid (dry-run): ${res.resolution.jid}`
              : `Valid (dry-run): ${res.resolution.jid}`
            : res.resolution.error || 'BLOCKED_CONFIG',
      });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Validasi gagal.' });
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!accountId) return;
    setNotice(null);
    setSaving(true);
    try {
      const res = await vortexApi.saveOwnerDestination(accountId, {
        mode,
        ownerNumber,
        customJid,
        syncViewOnce: true,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              config: {
                ownerNumber: res.account.config.ownerNumber,
                ownerDestinationMode: res.account.config.ownerDestinationMode ?? mode,
                ownerCustomJid: res.account.config.ownerCustomJid ?? customJid,
                viewOnceDestinationMode: res.account.config.viewOnceDestinationMode,
                viewOnceCustomJid: res.account.config.viewOnceCustomJid,
              },
              readiness: res.readiness,
            }
          : prev
      );
      setOwnerNumber(res.account.config.ownerNumber ?? '');
      setNotice({
        ok: res.resolution.status === 'READY',
        msg:
          res.resolution.status === 'READY'
            ? isId
              ? `Tersimpan & READY: ${res.resolution.jid} (Anti-Delete, Anti-Edit, Startup, & View Once tersinkron).`
              : `Saved & READY: ${res.resolution.jid} (synced across Anti-Delete, Anti-Edit, Startup, & View Once).`
            : res.resolution.error || (isId ? 'Tersimpan dengan status BLOCKED_CONFIG.' : 'Saved with BLOCKED_CONFIG.'),
      });
      onSaved?.();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi.' });
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    if (!accountId) return;
    setNotice(null);
    setSaving(true);
    try {
      const res = await vortexApi.clearOwnerDestination(accountId);
      setMode('OWNER_DM');
      setOwnerNumber('');
      setCustomJid('');
      setConfirmSendOpen(false);
      setData((prev) =>
        prev
          ? {
              ...prev,
              config: {
                ownerNumber: '',
                ownerDestinationMode: 'OWNER_DM',
                ownerCustomJid: '',
                viewOnceDestinationMode: 'OWNER_DM',
                viewOnceCustomJid: '',
              },
              readiness: res.readiness,
            }
          : prev
      );
      setNotice({
        ok: true,
        msg: isId
          ? 'Konfigurasi tujuan Owner dihapus. Status kembali ke BLOCKED_CONFIG (aman, tanpa placeholder).'
          : 'Owner destination cleared. Status is now BLOCKED_CONFIG (safe, no placeholder).',
      });
      onSaved?.();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal menghapus konfigurasi.' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestDryRun = async () => {
    if (!accountId) return;
    setNotice(null);
    setTesting(true);
    try {
      const res = await vortexApi.testOwnerDestination(accountId, false);
      if (res.destination.status !== 'READY') {
        setNotice({ ok: false, msg: res.error || res.destination.error || 'BLOCKED_CONFIG' });
        setConfirmSendOpen(false);
      } else if (!res.connected) {
        setNotice({
          ok: true,
          msg: isId
            ? `Tujuan valid (${res.destination.jid}), tetapi akun WhatsApp belum terhubung sehingga pesan test tidak dikirim.`
            : `Destination valid (${res.destination.jid}), but WhatsApp is disconnected so no test message was sent.`,
        });
        setConfirmSendOpen(false);
      } else {
        setConfirmSendOpen(true);
      }
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal memeriksa tujuan.' });
    } finally {
      setTesting(false);
    }
  };

  const handleConfirmRealSend = async () => {
    if (!accountId) return;
    setNotice(null);
    setTesting(true);
    try {
      const res = await vortexApi.testOwnerDestination(accountId, true);
      setConfirmSendOpen(false);
      setNotice({
        ok: res.sent && res.ackConfirmed,
        msg:
          res.sent && res.ackConfirmed
            ? isId
              ? `Pesan test terkirim & terkonfirmasi (ID: ${res.waMessageId}).`
              : `Test message sent & acknowledged (ID: ${res.waMessageId}).`
            : res.error || (isId ? 'Pengiriman test tidak terkonfirmasi.' : 'Test delivery was not acknowledged.'),
      });
    } catch (err) {
      setConfirmSendOpen(false);
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Pengiriman test gagal.' });
    } finally {
      setTesting(false);
    }
  };

  const readiness = data?.readiness;

  return (
    <GlassCard className="p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="h-5 w-5 text-[var(--md-primary)] shrink-0 mt-0.5" />
          <div>
            <h3 className="text-base font-bold text-[var(--md-on-surface)]">
              {isId ? 'Owner Destination Resolver (Notifikasi Privat)' : 'Owner Destination Resolver (Private Notifications)'}
            </h3>
            <p className="text-xs text-[var(--md-on-surface-muted)]">
              {isId
                ? 'Satu sumber tujuan resmi untuk Anti-Delete (private), Anti-Edit, Startup Notification, dan View Once. Tanpa placeholder dan tanpa fallback diam-diam.'
                : 'Single shared destination source for Anti-Delete (private), Anti-Edit, Startup Notification, and View Once. No placeholders or silent fallbacks.'}
            </p>
          </div>
        </div>
        {accountId && (
          <GlassButton
            size="sm"
            variant="ghost"
            icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
            onClick={() => void refresh()}
            disabled={loading}
          >
            {isId ? 'Muat Ulang' : 'Refresh'}
          </GlassButton>
        )}
      </div>

      {!accountId ? (
        <p className="text-sm text-[var(--md-on-surface-muted)]">
          {isId
            ? 'Pilih akun WhatsApp untuk mengatur tujuan notifikasi Owner.'
            : 'Select a WhatsApp account to configure Owner notification routing.'}
        </p>
      ) : (
        <div className="space-y-4 pt-2 border-t border-[var(--md-outline-variant)]">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-3">
              <GlassDropdown
                label={isId ? 'Mode Tujuan Owner' : 'Owner Destination Mode'}
                value={mode}
                onChange={(v) => {
                  setMode(v as DestMode);
                  setConfirmSendOpen(false);
                }}
                options={[
                  { value: 'OWNER_DM', label: 'OWNER_DM — Nomor Owner Eksplisit' },
                  { value: 'SELF_CHAT', label: 'SELF_CHAT — JID Akun Aktif Sendiri' },
                  { value: 'CUSTOM_JID', label: 'CUSTOM_JID — Nomor / Grup JID Kustom' },
                ]}
              />

              {mode === 'OWNER_DM' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="owner-dest-number" className="text-xs text-[var(--md-on-surface-variant)]">
                      {isId ? 'Nomor WhatsApp Owner' : 'Owner WhatsApp Number'}
                    </label>
                    <button
                      type="button"
                      onClick={() => setPickerOpen((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--md-primary)] hover:underline cursor-pointer"
                    >
                      <Users className="h-3 w-3" />
                      <span>{isId ? 'Pilih Kontak' : 'Pick Contact'}</span>
                    </button>
                  </div>
                  <input
                    id="owner-dest-number"
                    type="tel"
                    value={ownerNumber}
                    onChange={(e) => {
                      setOwnerNumber(e.target.value);
                      setConfirmSendOpen(false);
                    }}
                    placeholder="08xxxxxxxxxx / 628xxxxxxxxxx"
                    className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
                  />
                  {pickerOpen && (
                    <div className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-2.5 space-y-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="search"
                          value={contactSearch}
                          onChange={(e) => setContactSearch(e.target.value)}
                          placeholder={isId ? 'Cari kontak…' : 'Search contacts…'}
                          className="flex-1 h-8 px-2.5 rounded-lg border border-[var(--md-outline-variant)] bg-[var(--md-surface)] text-xs text-[var(--md-on-surface)]"
                        />
                        <button
                          type="button"
                          onClick={() => setPickerOpen(false)}
                          className="p-1 text-[var(--md-on-surface-muted)] hover:text-[var(--md-on-surface)] cursor-pointer"
                          aria-label={isId ? 'Tutup' : 'Close'}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="max-h-36 overflow-y-auto divide-y divide-[var(--md-outline-variant)]">
                        {contacts.length === 0 ? (
                          <p className="py-2 text-[11px] text-[var(--md-on-surface-muted)]">
                            {isId ? 'Tidak ada kontak cocok.' : 'No matching contacts.'}
                          </p>
                        ) : (
                          contacts.map((c) => (
                            <button
                              key={c.jid}
                              type="button"
                              onClick={() => {
                                if (c.phoneNumber) {
                                  setOwnerNumber(c.phoneNumber);
                                  setPickerOpen(false);
                                }
                              }}
                              className="w-full py-1.5 px-1.5 text-left hover:bg-[var(--md-surface-container)] rounded-lg cursor-pointer"
                            >
                              <p className="text-xs font-medium text-[var(--md-on-surface)] truncate">
                                {c.displayLabel || c.name || c.phoneNumber}
                              </p>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {mode === 'SELF_CHAT' && (
                <div className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-3 text-xs space-y-1">
                  <p className="font-semibold text-[var(--md-on-surface)]">
                    {isId ? 'JID Sesi Aktif:' : 'Active Session JID:'}{' '}
                    <span className="font-mono text-[var(--md-primary)]">
                      {data?.connectedJid ?? (isId ? 'Belum terhubung' : 'Not connected')}
                    </span>
                  </p>
                  <p className="text-[var(--md-on-surface-muted)]">
                    {isId
                      ? 'SELF_CHAT hanya berstatus READY apabila sesi WhatsApp aktif berhasil mengidentifikasi JID akun sendiri.'
                      : 'SELF_CHAT is only READY when an active WhatsApp session identifies its own JID.'}
                  </p>
                </div>
              )}

              {mode === 'CUSTOM_JID' && (
                <div className="space-y-1.5">
                  <label htmlFor="owner-dest-custom-jid" className="block text-xs text-[var(--md-on-surface-variant)]">
                    {isId ? 'JID Kustom (@s.whatsapp.net / @g.us)' : 'Custom JID (@s.whatsapp.net / @g.us)'}
                  </label>
                  <input
                    id="owner-dest-custom-jid"
                    type="text"
                    value={customJid}
                    onChange={(e) => {
                      setCustomJid(e.target.value);
                      setConfirmSendOpen(false);
                    }}
                    placeholder="628xxxxxxxxxx@s.whatsapp.net"
                    className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <GlassButton
                  size="sm"
                  icon={<Save className="h-3.5 w-3.5" />}
                  onClick={() => void handleSave()}
                  disabled={saving}
                >
                  {isId ? 'Simpan' : 'Save'}
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="ghost"
                  icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                  onClick={() => void handleValidate()}
                  disabled={loading}
                >
                  {isId ? 'Validasi' : 'Validate'}
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="ghost"
                  icon={<Send className="h-3.5 w-3.5" />}
                  onClick={() => void handleTestDryRun()}
                  disabled={testing}
                >
                  {isId ? 'Test Tujuan' : 'Test Destination'}
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="danger"
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() => void handleClear()}
                  disabled={saving}
                >
                  {isId ? 'Hapus Konfigurasi' : 'Clear Config'}
                </GlassButton>
              </div>
            </div>

            {readiness && (
              <div className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-3.5 text-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--md-outline-variant)]">
                  <span className="font-semibold text-[var(--md-on-surface)]">
                    {isId ? 'Koneksi Akun:' : 'Account Connection:'}{' '}
                    <span className="font-mono text-[var(--md-on-surface-variant)]">
                      {data?.connected && data.connectedJid
                        ? data.connectedJid
                        : isId
                          ? 'Belum terhubung'
                          : 'Disconnected'}
                    </span>
                  </span>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 text-[10px] font-semibold font-mono border rounded-md ${statusTone(
                      data?.connected ? 'READY' : 'BLOCKED_CONFIG'
                    )}`}
                  >
                    {data?.connected ? 'CONNECTED' : 'DISCONNECTED'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--md-on-surface)]">
                    {isId ? 'Status Tujuan Aktif:' : 'Active Resolution:'}{' '}
                    <span className="font-mono text-[var(--md-primary)]">
                      {readiness.ownerDestination.jid ?? (isId ? 'Belum siap' : 'Unresolved')}
                    </span>
                  </span>
                  <span className={`inline-flex items-center px-2 py-0.5 text-[10px] font-semibold font-mono border rounded-md ${statusTone(readiness.ownerDestination.status)}`}>
                    {readiness.ownerDestination.status}
                  </span>
                </div>

                {readiness.ownerDestination.error && (
                  <p className="flex items-start gap-1.5 text-[var(--lg-warning-text)]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>{readiness.ownerDestination.error}</span>
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-[var(--md-outline-variant)]">
                  {[
                    { label: 'Anti-Delete', st: readiness.antiDelete.status },
                    { label: 'Anti-Edit', st: readiness.antiEdit.status },
                    { label: 'Startup Notify', st: readiness.startupNotification.status },
                    { label: 'View Once', st: readiness.viewOnce.status },
                  ].map((item) => (
                    <div key={item.label} className="flex items-center justify-between gap-2">
                      <span className="text-[var(--md-on-surface-variant)]">{item.label}</span>
                      <span className={`px-1.5 py-0.5 text-[10px] font-semibold font-mono border rounded ${statusTone(item.st)}`}>
                        {item.st}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-[var(--md-outline-variant)]">
                  {(['OWNER_DM', 'SELF_CHAT', 'CUSTOM_JID'] as const).map((m) => (
                    <div key={m} className="text-center">
                      <p className="text-[10px] font-mono text-[var(--md-on-surface-muted)]">{m}</p>
                      <p className={`text-[10px] font-semibold font-mono ${readiness.modes[m].status === 'READY' ? 'text-[var(--lg-success-text)]' : 'text-[var(--lg-warning-text)]'}`}>
                        {readiness.modes[m].status}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {confirmSendOpen && readiness?.ownerDestination.jid && (
            <div className="rounded-xl border border-[color-mix(in_srgb,var(--lg-warning)_40%,transparent)] bg-[color-mix(in_srgb,var(--lg-warning)_10%,transparent)] p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <p className="text-[var(--md-on-surface)]">
                {isId
                  ? `Konfirmasi pengiriman 1 pesan WhatsApp nyata ke ${readiness.ownerDestination.jid}?`
                  : `Confirm sending 1 real WhatsApp test message to ${readiness.ownerDestination.jid}?`}
              </p>
              <div className="flex items-center gap-2">
                <GlassButton size="sm" variant="ghost" onClick={() => setConfirmSendOpen(false)}>
                  {isId ? 'Batal' : 'Cancel'}
                </GlassButton>
                <GlassButton
                  size="sm"
                  icon={<Send className="h-3.5 w-3.5" />}
                  onClick={() => void handleConfirmRealSend()}
                  disabled={testing}
                >
                  {isId ? 'Kirim Sekarang' : 'Send Now'}
                </GlassButton>
              </div>
            </div>
          )}

          {notice && (
            <p
              role={notice.ok ? 'status' : 'alert'}
              className={`text-xs font-medium ${notice.ok ? 'text-[var(--lg-success-text)]' : 'text-[var(--lg-error-text)]'}`}
            >
              {notice.msg}
            </p>
          )}
        </div>
      )}
    </GlassCard>
  );
};
