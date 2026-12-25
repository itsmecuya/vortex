import React, { useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  LogOut,
  Play,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Square,
} from 'lucide-react';
import type { Language } from '../core/designTokens';
import { vortexApi, type AccountWithRuntimeDto } from '../core/apiClient';
import { GlassButton, GlassCard } from './LiquidGlass';

export interface PairingSessionViewProps {
  language: Language;
  accounts: AccountWithRuntimeDto[];
  selectedAccountId: string | null;
  onSelectAccount: (accountId: string) => void;
  onRefresh: () => Promise<void>;
  onNavigateAccounts: () => void;
}

export function PairingSessionView({
  language,
  accounts,
  selectedAccountId,
  onSelectAccount,
  onRefresh,
  onNavigateAccounts,
}: PairingSessionViewProps) {
  const isId = language === 'id';
  const account = accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null;

  const [phoneInput, setPhoneInput] = useState(account?.phoneNumber ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  if (!account) {
    return (
      <GlassCard className="p-10 text-center space-y-3">
        <QrCode className="h-8 w-8 mx-auto text-[var(--md-on-surface-muted)]" />
        <p className="text-base font-semibold text-[var(--md-on-surface)]">
          {isId ? 'Buat akun terlebih dahulu untuk pairing' : 'Create an account before pairing'}
        </p>
        <p className="text-sm text-[var(--md-on-surface-muted)] max-w-md mx-auto">
          {isId
            ? 'Setiap akun memiliki folder auth Baileys terisolasi sendiri. Tambahkan akun di menu Akun lalu kembali ke sini untuk memindai QR asli atau meminta pairing code.'
            : 'Each account has its own isolated Baileys auth directory. Add an account first, then return here to scan a real QR code or request a pairing code.'}
        </p>
        <div className="pt-2">
          <GlassButton variant="primary" onClick={onNavigateAccounts}>
            {isId ? 'Buka Manajemen Akun' : 'Open Account Manager'}
          </GlassButton>
        </div>
      </GlassCard>
    );
  }

  const rt = account.runtime;

  const runAction = async (fn: () => Promise<void>, okMsg?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      await onRefresh();
      if (okMsg) setNotice(okMsg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pairing action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestPairingCode = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(
      async () => {
        await vortexApi.requestPairingCode(account.id, phoneInput);
      },
      isId
        ? 'Kode pairing diminta dari server WhatsApp melalui Baileys.'
        : 'Pairing code requested from WhatsApp via Baileys.'
    );
  };

  const handleCopyCode = async () => {
    if (!rt.pairingCode) return;
    try {
      await navigator.clipboard.writeText(rt.pairingCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1600);
    } catch {
      setError(isId ? 'Izin clipboard ditolak browser.' : 'Clipboard permission denied.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--md-on-surface)]">
            {isId ? 'Pairing & Sesi Baileys Asli' : 'Real Baileys Pairing & Session'}
          </h2>
          <p className="mt-1 text-sm text-[var(--md-on-surface-variant)]">
            {isId
              ? 'QR dan kode pairing berasal langsung dari socket @whiskeysockets/baileys di runtime lokal.'
              : 'QR codes and pairing codes come directly from the live @whiskeysockets/baileys socket.'}
          </p>
        </div>

        <select
          value={account.id}
          onChange={(e) => onSelectAccount(e.target.value)}
          className="h-10 px-3.5 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-sm text-[var(--md-on-surface)]"
        >
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label} ({a.runtime.state})
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-xl bg-[color-mix(in_srgb,var(--lg-error)_10%,transparent)] border border-[color-mix(in_srgb,var(--lg-error)_24%,transparent)] text-xs text-[var(--lg-error-text)] flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="px-4 py-3 rounded-xl bg-[color-mix(in_srgb,var(--lg-success)_10%,transparent)] border border-[color-mix(in_srgb,var(--lg-success)_24%,transparent)] text-xs text-[var(--lg-success-text)]">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Controls & Pairing Code */}
        <GlassCard className="lg:col-span-7 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs text-[var(--md-on-surface-muted)]">
                  {isId ? 'Status Koneksi Saat Ini' : 'Current Socket State'}
                </p>
                <p className="text-lg font-bold font-mono text-[var(--md-on-surface)]">{rt.state}</p>
                {rt.connectedJid && (
                  <p className="text-xs font-mono text-[var(--lg-success-text)]">
                    {rt.connectedJid}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {rt.state === 'STOPPED' || rt.state === 'DISCONNECTED' || rt.state === 'LOGGED_OUT' || rt.state === 'CRASH_LOCKED' ? (
                  <GlassButton
                    variant="primary"
                    size="sm"
                    disabled={busy}
                    icon={<Play className="h-3.5 w-3.5" />}
                    onClick={() =>
                      void runAction(() =>
                        vortexApi.startAccount(account.id, rt.crashLoopLocked).then(() => undefined)
                      )
                    }
                  >
                    {isId ? 'Mulai Socket' : 'Start Socket'}
                  </GlassButton>
                ) : (
                  <GlassButton
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    icon={<Square className="h-3.5 w-3.5" />}
                    onClick={() =>
                      void runAction(() => vortexApi.stopAccount(account.id).then(() => undefined))
                    }
                  >
                    {isId ? 'Hentikan' : 'Stop'}
                  </GlassButton>
                )}

                <GlassButton
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={() =>
                    void runAction(() => vortexApi.restartAccount(account.id).then(() => undefined))
                  }
                >
                  {isId ? 'Restart' : 'Restart'}
                </GlassButton>

                <GlassButton
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  icon={<LogOut className="h-3.5 w-3.5" />}
                  onClick={() =>
                    void runAction(
                      () => vortexApi.logoutAccount(account.id).then(() => undefined),
                      isId ? 'Sesi di-logout & auth lokal dihapus.' : 'Logged out and local auth cleared.'
                    )
                  }
                >
                  {isId ? 'Logout' : 'Logout'}
                </GlassButton>
              </div>
            </div>

            {rt.lastError && (
              <p className="text-xs text-[var(--lg-error-text)]">{rt.lastError}</p>
            )}

            <form onSubmit={handleRequestPairingCode} className="pt-4 border-t border-[var(--md-outline-variant)] space-y-3">
              <div className="flex items-center gap-2 text-[var(--md-on-surface)]">
                <KeyRound className="h-4 w-4 text-[var(--md-primary)]" />
                <h3 className="text-sm font-semibold">
                  {isId ? 'Minta Kode Pairing 8 Digit (Baileys)' : 'Request 8-Digit Pairing Code (Baileys)'}
                </h3>
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="tel"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder="6281234567890"
                  className="flex-1 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3.5 py-2 text-sm font-mono text-[var(--md-on-surface)]"
                />
                <GlassButton type="submit" variant="primary" disabled={busy || !phoneInput.trim()}>
                  {isId ? 'Minta Kode' : 'Request Code'}
                </GlassButton>
              </div>
            </form>

            <div className="rounded-2xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] p-5 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs text-[var(--md-on-surface-muted)]">
                  {isId ? 'Kode Pairing Aktif' : 'Active Pairing Code'}
                </p>
                <p className="mt-1 text-2xl sm:text-3xl font-bold font-mono tracking-[0.16em] text-[var(--md-primary)]">
                  {rt.pairingCode ?? '---- ----'}
                </p>
              </div>
              <GlassButton
                size="sm"
                disabled={!rt.pairingCode}
                icon={copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                onClick={() => void handleCopyCode()}
              >
                {copiedCode ? (isId ? 'Disalin' : 'Copied') : isId ? 'Salin' : 'Copy'}
              </GlassButton>
            </div>
          </div>

          <p className="text-[11px] font-mono text-[var(--md-on-surface-muted)]">
            auth dir: data/accounts/{account.id}/auth (isolated · excluded from logs & backups)
          </p>
        </GlassCard>

        {/* Live QR Panel */}
        <GlassCard className="lg:col-span-5 flex flex-col items-center justify-center text-center gap-4 min-h-[340px]">
          <div className="flex items-center gap-2 text-[var(--md-on-surface)]">
            <QrCode className="h-4 w-4 text-[var(--md-primary)]" />
            <h3 className="text-base font-semibold">
              {isId ? 'QR Code WhatsApp Web' : 'WhatsApp Web QR Code'}
            </h3>
          </div>

          {rt.qrDataUrl ? (
            <div className="rounded-2xl bg-white p-3 shadow-sm border border-black/10">
              <img
                src={rt.qrDataUrl}
                alt={isId ? 'QR code WhatsApp live dari Baileys' : 'Live WhatsApp QR code from Baileys'}
                className="w-56 h-56"
              />
            </div>
          ) : (
            <div className="w-56 h-56 rounded-2xl border border-dashed border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] flex flex-col items-center justify-center p-5 text-xs text-[var(--md-on-surface-muted)] gap-2">
              <QrCode className="h-8 w-8 opacity-40" />
              <span>
                {rt.state === 'CONNECTED'
                  ? isId
                    ? 'Akun sudah terhubung ke WhatsApp.'
                    : 'Account is already connected to WhatsApp.'
                  : isId
                    ? 'Tekan "Mulai Socket" untuk menerima QR code asli dari WhatsApp Web.'
                    : 'Click "Start Socket" to receive a real QR code from WhatsApp Web.'}
              </span>
            </div>
          )}

          <p className="text-xs text-[var(--md-on-surface-muted)] max-w-xs leading-relaxed">
            {isId
              ? 'Tidak ada QR simulasi. Di WhatsApp ponsel: Perangkat Tertaut → Tautkan Perangkat.'
              : 'No simulated QR codes. On your phone: WhatsApp → Linked Devices → Link a Device.'}
          </p>
        </GlassCard>
      </div>
    </div>
  );
}
