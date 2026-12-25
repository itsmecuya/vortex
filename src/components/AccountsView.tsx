import React, { useState } from 'react';
import {
  Cpu,
  KeyRound,
  LogOut,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
  Users,
} from 'lucide-react';
import type { Language } from '../core/designTokens';
import {
  vortexApi,
  type AccountWithRuntimeDto,
  type ReadReceiptPolicy,
  type SystemCapacityDto,
} from '../core/apiClient';
import { GlassCard } from './LiquidGlass';

interface AccountsViewProps {
  language: Language;
  accounts: AccountWithRuntimeDto[];
  selectedAccountId: string | null;
  capacity: SystemCapacityDto | null;
  onSelectAccount: (accountId: string) => void;
  onRefresh: () => Promise<void>;
  onNavigateInbox: () => void;
  onNavigatePairing: () => void;
}

const STATE_BADGE: Record<string, string> = {
  CONNECTED: 'bg-[color-mix(in_srgb,var(--lg-success)_14%,transparent)] text-[var(--lg-success-text)]',
  AWAITING_QR: 'bg-[color-mix(in_srgb,var(--lg-warning)_14%,transparent)] text-[var(--lg-warning-text)]',
  AWAITING_PAIRING_CODE: 'bg-[color-mix(in_srgb,var(--lg-warning)_14%,transparent)] text-[var(--lg-warning-text)]',
  INITIALIZING: 'bg-[var(--md-secondary-container)] text-[var(--md-primary)]',
  CONNECTING: 'bg-[var(--md-secondary-container)] text-[var(--md-primary)]',
  RECONNECTING: 'bg-[color-mix(in_srgb,var(--lg-warning)_14%,transparent)] text-[var(--lg-warning-text)]',
  CRASH_LOCKED: 'bg-[color-mix(in_srgb,var(--lg-error)_14%,transparent)] text-[var(--lg-error-text)]',
  LOGGED_OUT: 'bg-[color-mix(in_srgb,var(--lg-error)_14%,transparent)] text-[var(--lg-error-text)]',
  DISCONNECTED: 'bg-[var(--md-surface-container)] text-[var(--md-on-surface-variant)]',
  STOPPED: 'bg-[var(--md-surface-container)] text-[var(--md-on-surface-muted)]',
};

export function AccountsView({
  language,
  accounts,
  selectedAccountId,
  capacity,
  onSelectAccount,
  onRefresh,
  onNavigateInbox,
  onNavigatePairing,
}: AccountsViewProps) {
  const isId = language === 'id';
  const [newLabel, setNewLabel] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [geminiDrafts, setGeminiDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const runAction = async (id: string, fn: () => Promise<void>, successMsg?: string) => {
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      await fn();
      await onRefresh();
      if (successMsg) setNotice(successMsg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    await runAction(
      'create',
      async () => {
        const created = await vortexApi.createAccount(newLabel.trim());
        setNewLabel('');
        onSelectAccount(created.account.id);
      },
      isId ? 'Akun terisolasi baru dibuat (policy read receipt: never).' : 'New isolated account created (read receipt policy: never).'
    );
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <GlassCard className="p-5 flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-[var(--md-secondary-container)] text-[var(--md-primary)]">
            <Users className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs text-[var(--md-on-surface-muted)]">
              {isId ? 'Akun Terdaftar' : 'Accounts Registered'}
            </p>
            <p className="text-2xl font-bold text-[var(--md-on-surface)] font-display">
              {accounts.length}
            </p>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">
              {capacity ? `${capacity.activeAccounts} ${isId ? 'aktif' : 'active'}` : '—'}
            </p>
          </div>
        </GlassCard>

        <GlassCard className="p-5 flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-[var(--md-secondary-container)] text-[var(--md-primary)]">
            <Cpu className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs text-[var(--md-on-surface-muted)]">
              {isId ? 'Estimasi Kapasitas Host' : 'Dynamic Host Capacity'}
            </p>
            <p className="text-2xl font-bold text-[var(--md-on-surface)] font-display">
              ~{capacity?.estimatedMaxAccounts ?? 1}
            </p>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">
              {capacity
                ? `${capacity.totalMemoryMb} MB RAM · ${capacity.cpuCount} CPU`
                : isId
                  ? 'Membaca hardware…'
                  : 'Inspecting host…'}
            </p>
          </div>
        </GlassCard>

        <GlassCard className="p-5 flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-[color-mix(in_srgb,var(--lg-success)_14%,transparent)] text-[var(--lg-success-text)]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs text-[var(--md-on-surface-muted)]">
              {isId ? 'Isolasi Multi-Akun' : 'Multi-Account Isolation'}
            </p>
            <p className="text-sm font-semibold text-[var(--md-on-surface)] mt-0.5">
              {isId ? 'Auth, Media & Policy Terpisah' : 'Isolated Auth, Media & Policy'}
            </p>
            <p className="text-[11px] text-[var(--md-on-surface-muted)] mt-0.5">
              {isId ? 'Default read receipt: never' : 'Default read receipt: never'}
            </p>
          </div>
        </GlassCard>
      </div>

      <GlassCard className="p-5">
        <form onSubmit={handleCreate} className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
          <input
            type="text"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder={isId ? 'Nama akun baru (misal: Personal, Store, Support)' : 'New account label (e.g., Personal, Store, Support)'}
            className="flex-1 h-11 px-4 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-sm text-[var(--md-on-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--md-primary)]"
          />
          <button
            type="submit"
            disabled={busyId === 'create' || !newLabel.trim()}
            className="h-11 px-5 rounded-xl bg-[var(--md-primary)] text-[var(--md-on-primary)] text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>{isId ? 'Tambah Akun' : 'Add Account'}</span>
          </button>
        </form>

        {error && (
          <p className="mt-3 text-xs text-[var(--lg-error-text)]">{error}</p>
        )}
        {notice && (
          <p className="mt-3 text-xs text-[var(--lg-success-text)]">{notice}</p>
        )}
      </GlassCard>

      {accounts.length === 0 ? (
        <GlassCard className="p-10 text-center space-y-2">
          <p className="text-base font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Belum ada akun WhatsApp terdaftar' : 'No WhatsApp accounts configured yet'}
          </p>
          <p className="text-sm text-[var(--md-on-surface-muted)] max-w-md mx-auto">
            {isId
              ? 'Buat akun pertama di atas untuk menyiapkan folder autentikasi terisolasi, penyimpanan SQLite, dan kontrol read receipt per akun.'
              : 'Create your first account above to provision isolated authentication storage, SQLite history, and per-account read receipt controls.'}
          </p>
        </GlassCard>
      ) : (
        <div className="space-y-4">
          {accounts.map((acc) => {
            const isSelected = acc.id === selectedAccountId;
            const rt = acc.runtime;
            const isBusy = busyId === acc.id;
            const badgeClass = STATE_BADGE[rt.state] ?? STATE_BADGE.STOPPED;

            return (
              <GlassCard
                key={acc.id}
                className={`p-5 transition-all ${
                  isSelected ? 'ring-2 ring-[var(--md-primary)]' : ''
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => onSelectAccount(acc.id)}
                        className="text-base font-bold text-[var(--md-on-surface)] hover:text-[var(--md-primary)] cursor-pointer"
                      >
                        {acc.label}
                      </button>
                      <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${badgeClass}`}>
                        {rt.state}
                      </span>
                      {isSelected && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--md-secondary-container)] text-[var(--md-primary)]">
                          {isId ? 'Dipilih' : 'Selected'}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-mono text-[var(--md-on-surface-muted)]">
                      id: {acc.id} · {acc.phoneNumber ? `+${acc.phoneNumber}` : isId ? 'Belum tertaut' : 'Unpaired'} ·{' '}
                      {acc.mediaUsage.count} media ({Math.round(acc.mediaUsage.totalBytes / 1024)} KB)
                    </p>
                    {rt.lastError && (
                      <p className="text-xs text-[var(--lg-error-text)]">{rt.lastError}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {rt.state === 'STOPPED' || rt.state === 'DISCONNECTED' || rt.state === 'LOGGED_OUT' || rt.state === 'CRASH_LOCKED' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          runAction(acc.id, () =>
                            vortexApi.startAccount(acc.id, rt.crashLoopLocked).then(() => undefined)
                          )
                        }
                        className="h-9 px-3.5 rounded-xl bg-[color-mix(in_srgb,var(--lg-success)_14%,transparent)] text-[var(--lg-success-text)] border border-[color-mix(in_srgb,var(--lg-success)_32%,transparent)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>{isId ? 'Mulai' : 'Start'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          runAction(acc.id, () => vortexApi.stopAccount(acc.id).then(() => undefined))
                        }
                        className="h-9 px-3.5 rounded-xl bg-[color-mix(in_srgb,var(--lg-warning)_14%,transparent)] text-[var(--lg-warning-text)] border border-[color-mix(in_srgb,var(--lg-warning)_32%,transparent)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <Square className="h-3.5 w-3.5" />
                        <span>{isId ? 'Hentikan' : 'Stop'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        runAction(acc.id, () => vortexApi.restartAccount(acc.id).then(() => undefined))
                      }
                      className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs font-medium text-[var(--md-on-surface)] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>{isId ? 'Restart' : 'Restart'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onSelectAccount(acc.id);
                        onNavigatePairing();
                      }}
                      className="h-9 px-3 rounded-xl bg-[var(--md-secondary-container)] text-[var(--md-primary)] text-xs font-semibold cursor-pointer"
                    >
                      {isId ? 'Pairing / QR' : 'Pair / QR'}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onSelectAccount(acc.id);
                        onNavigateInbox();
                      }}
                      className="h-9 px-3 rounded-xl bg-[var(--md-secondary-container)] text-[var(--md-primary)] text-xs font-semibold cursor-pointer"
                    >
                      {isId ? 'Buka Inbox' : 'Open Inbox'}
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        runAction(
                          acc.id,
                          () => vortexApi.logoutAccount(acc.id).then(() => undefined),
                          isId ? 'Sesi WhatsApp di-logout.' : 'WhatsApp session logged out.'
                        )
                      }
                      title={isId ? 'Logout & hapus kredensial lokal' : 'Logout & clear local auth'}
                      className="h-9 px-3 rounded-xl border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface-variant)] hover:text-[var(--lg-error-text)] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                    </button>

                    {confirmDeleteId === acc.id ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          runAction(acc.id, async () => {
                            await vortexApi.deleteAccount(acc.id);
                            setConfirmDeleteId(null);
                          })
                        }
                        className="h-9 px-3 rounded-xl bg-[var(--lg-error)] text-white text-xs font-semibold cursor-pointer"
                      >
                        {isId ? 'Konfirmasi Hapus' : 'Confirm Delete'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(acc.id)}
                        title={isId ? 'Hapus akun & data lokal' : 'Delete account & local data'}
                        className="h-9 px-3 rounded-xl border border-[var(--md-outline-variant)] text-xs text-[var(--lg-error-text)] inline-flex items-center cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Per-account Read Receipt Governance & Optional Gemini Key */}
                <div className="mt-4 pt-4 border-t border-[var(--md-outline-variant)] grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-[var(--md-on-surface-variant)] block">
                      {isId ? 'Kebijakan Read Receipt (Default: never)' : 'Read Receipt Policy (Default: never)'}
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <select
                        value={acc.config.readReceiptPolicy}
                        onChange={(e) => {
                          const policy = e.target.value as ReadReceiptPolicy;
                          void runAction(
                            acc.id,
                            () => vortexApi.setReadReceiptPolicy(acc.id, policy).then(() => undefined),
                            isId ? `Kebijakan diperbarui ke "${policy}".` : `Policy updated to "${policy}".`
                          );
                        }}
                        className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)]"
                      >
                        <option value="never">never ({isId ? 'tidak pernah kirim' : 'strictly off'})</option>
                        <option value="manual">manual ({isId ? 'hanya klik manual' : 'manual button only'})</option>
                        <option value="auto_commands">auto_commands ({isId ? 'khusus command bot' : 'bot commands only'})</option>
                        <option value="auto_all">auto_all ({isId ? 'semua pesan masuk' : 'all incoming messages'})</option>
                      </select>

                      <select
                        value={acc.config.readReceiptsPrivacySync}
                        onChange={(e) => {
                          const privacySync = e.target.value as 'default' | 'all' | 'none';
                          void runAction(acc.id, () =>
                            vortexApi.setReadReceiptPolicy(acc.id, acc.config.readReceiptPolicy, privacySync).then(() => undefined)
                          );
                        }}
                        className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)]"
                      >
                        <option value="default">{isId ? 'Privasi WA: bawaan' : 'WA privacy: default'}</option>
                        <option value="none">{isId ? 'Privasi WA: sembunyikan' : 'WA privacy: none'}</option>
                        <option value="all">{isId ? 'Privasi WA: tampilkan' : 'WA privacy: all'}</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-[var(--md-on-surface-variant)] flex items-center gap-1.5">
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>
                        {isId ? 'Gemini API Key Opsional (Terenkripsi)' : 'Optional Gemini API Key (Encrypted)'}
                      </span>
                      {acc.hasCustomGeminiKey && (
                        <span className="text-[var(--lg-success-text)]">· {isId ? 'Tersimpan' : 'Stored'}</span>
                      )}
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={geminiDrafts[acc.id] ?? ''}
                        onChange={(e) =>
                          setGeminiDrafts((prev) => ({ ...prev, [acc.id]: e.target.value }))
                        }
                        placeholder={isId ? 'Kosongkan jika tanpa AI' : 'Optional — core works without AI'}
                        className="flex-1 h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)]"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          runAction(
                            acc.id,
                            async () => {
                              await vortexApi.setAccountGeminiKey(acc.id, geminiDrafts[acc.id] ?? null);
                              setGeminiDrafts((prev) => ({ ...prev, [acc.id]: '' }));
                            },
                            isId ? 'Gemini API key disimpan terenkripsi.' : 'Encrypted Gemini API key updated.'
                          )
                        }
                        className="h-9 px-3 rounded-xl bg-[var(--md-secondary-container)] text-[var(--md-primary)] text-xs font-semibold cursor-pointer"
                      >
                        {isId ? 'Simpan' : 'Save'}
                      </button>
                    </div>
                  </div>
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}
    </div>
  );
}
