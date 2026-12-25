import React, { useMemo, useState } from 'react';
import { Check, Copy, KeyRound, Link2, QrCode, RefreshCw, Unlink } from 'lucide-react';
import type { BotRuntimeConfig, Language } from '../core/designTokens';
import {
  decodeVortexSessionId,
  encodeVortexSessionId,
  generatePairingCode,
  isValidWhatsAppPhone,
  normalizePhoneNumber,
} from '../utils/vortexCore';
import { GlassButton, GlassCard } from './LiquidGlass';

export interface PairingSessionViewProps {
  language: Language;
  config: BotRuntimeConfig;
  sessionLinked: boolean;
  onUpdateOwnerNumber: (phone: string) => void;
  onSetSessionLinked: (linked: boolean, reason: string) => void;
  onLog: (level: 'WA' | 'INFO' | 'WARN', message: string) => void;
}

function buildDeterministicQrCells(seedText: string): boolean[] {
  const size = 21;
  const cells = new Array<boolean>(size * size).fill(false);

  const drawFinder = (ox: number, oy: number) => {
    for (let y = 0; y < 7; y++) {
      for (let x = 0; x < 7; x++) {
        const edge = x === 0 || x === 6 || y === 0 || y === 6;
        const center = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        cells[(oy + y) * size + (ox + x)] = edge || center;
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(14, 0);
  drawFinder(0, 14);

  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inTopLeft = x < 8 && y < 8;
      const inTopRight = x >= 13 && y < 8;
      const inBottomLeft = x < 8 && y >= 13;
      if (inTopLeft || inTopRight || inBottomLeft) continue;
      hash = (hash * 1664525 + 1013904223) >>> 0;
      cells[y * size + x] = (hash & 1) === 1;
    }
  }
  return cells;
}

export function PairingSessionView({
  language,
  config,
  sessionLinked,
  onUpdateOwnerNumber,
  onSetSessionLinked,
  onLog,
}: PairingSessionViewProps) {
  const isId = language === 'id';
  const [phoneInput, setPhoneInput] = useState(config.ownerNumber);
  const [pairingCode, setPairingCode] = useState<string>('VRTX-2207');
  const [phoneError, setPhoneError] = useState<string>('');
  const [qrNonce, setQrNonce] = useState(1);
  const [importToken, setImportToken] = useState('');
  const [importStatus, setImportStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<'code' | 'session' | null>(null);

  const exportedSession = useMemo(
    () =>
      encodeVortexSessionId({
        version: '3.0.3',
        engine: '@whiskeysockets/baileys@7.0.2',
        nodeVersion: '22.14.0',
        phone: normalizePhoneNumber(config.ownerNumber) || '6281234567890',
        botName: config.botName,
        exportedAt: '2026-12-25T00:00:00.000Z',
        deviceId: 'android16-arm64-v8a',
      }),
    [config.botName, config.ownerNumber]
  );

  const qrCells = useMemo(
    () => buildDeterministicQrCells(`vortex:${config.ownerNumber}:${qrNonce}`),
    [config.ownerNumber, qrNonce]
  );

  const copyText = async (value: string, key: 'code' | 'session') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      onLog('WARN', 'Clipboard permission denied in this browser context.');
    }
  };

  const handleRequestPairingCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidWhatsAppPhone(phoneInput)) {
      setPhoneError(
        isId
          ? 'Masukkan nomor WhatsApp valid (9–15 digit dengan kode negara, mis. 6281234567890).'
          : 'Enter a valid WhatsApp number (9–15 digits with country code, e.g. 6281234567890).'
      );
      return;
    }
    setPhoneError('');
    const normalized = normalizePhoneNumber(phoneInput);
    onUpdateOwnerNumber(normalized);
    const nextCode = generatePairingCode();
    setPairingCode(nextCode);
    onLog('WA', `Baileys 7.0.2 pairing code generated for +${normalized}: ${nextCode}`);
  };

  const handleMarkLinked = () => {
    const normalized = normalizePhoneNumber(phoneInput);
    if (!isValidWhatsAppPhone(normalized)) {
      setPhoneError(
        isId ? 'Nomor WhatsApp harus valid sebelum menautkan sesi.' : 'Phone number must be valid before linking.'
      );
      return;
    }
    setPhoneError('');
    onUpdateOwnerNumber(normalized);
    onSetSessionLinked(true, `Linked +${normalized} via Baileys 7.0.2 multi-device pairing`);
  };

  const handleImportSession = () => {
    const decoded = decodeVortexSessionId(importToken);
    if (!decoded) {
      setImportStatus({
        ok: false,
        msg: isId
          ? 'Format tidak valid. Token harus diawali VORTEX:~ dan berisi payload sesi yang benar.'
          : 'Invalid token format. Must start with VORTEX:~ and contain a valid session payload.',
      });
      return;
    }
    onUpdateOwnerNumber(decoded.phone);
    setPhoneInput(decoded.phone);
    onSetSessionLinked(true, `Imported session ${decoded.engine} for +${decoded.phone}`);
    setImportStatus({
      ok: true,
      msg: isId
        ? `Sesi valid diimpor untuk +${decoded.phone} (${decoded.engine}).`
        : `Valid session imported for +${decoded.phone} (${decoded.engine}).`,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--md-on-surface)]">
            {isId ? 'Pairing & Sesi WhatsApp' : 'WhatsApp Pairing & Session'}
          </h2>
          <p className="mt-1 text-sm text-[var(--md-on-surface-variant)]">
            {isId
              ? 'Tautkan akun via kode pairing 8 digit, QR lokal, atau ekspor/impor token VORTEX:~ untuk Baileys 7.0.2.'
              : 'Link your account via 8-digit pairing code, local QR preview, or VORTEX:~ session export/import for Baileys 7.0.2.'}
          </p>
        </div>
        <span className="text-xs font-medium text-[var(--md-on-surface-muted)]">
          {sessionLinked
            ? isId
              ? 'Status: Sesi terverifikasi'
              : 'Status: Session linked'
            : isId
              ? 'Status: Menunggu tautan'
              : 'Status: Unlinked'}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Pairing Code Panel */}
        <GlassCard className="lg:col-span-7 flex flex-col justify-between gap-5">
          <div>
            <div className="flex items-center gap-2 text-[var(--md-on-surface)]">
              <KeyRound className="h-4 w-4 text-[var(--md-primary)]" aria-hidden="true" />
              <h3 className="text-base font-semibold">
                {isId ? 'Kode Pairing 8 Digit' : '8-Digit Pairing Code'}
              </h3>
            </div>
            <p className="mt-1 text-xs text-[var(--md-on-surface-muted)]">
              {isId
                ? 'Di WhatsApp: Perangkat Tertaut → Tautkan Perangkat → Tautkan dengan nomor telepon.'
                : 'On WhatsApp: Linked Devices → Link a Device → Link with phone number instead.'}
            </p>

            <form onSubmit={handleRequestPairingCode} className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="wa-phone-input"
                  className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1.5"
                >
                  {isId ? 'Nomor WhatsApp (dengan kode negara)' : 'WhatsApp Number (with country code)'}
                </label>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    id="wa-phone-input"
                    type="tel"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="6281234567890"
                    className="flex-1 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3.5 py-2 text-sm font-mono text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
                  />
                  <GlassButton type="submit" variant="primary">
                    {isId ? 'Buat Kode' : 'Generate Code'}
                  </GlassButton>
                </div>
                {phoneError && (
                  <p className="mt-1.5 text-xs text-[var(--lg-error-text)]" role="alert">
                    {phoneError}
                  </p>
                )}
              </div>
            </form>

            <div className="mt-5 rounded-2xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs text-[var(--md-on-surface-muted)]">
                  {isId ? 'Kode Pairing Aktif' : 'Active Pairing Code'}
                </p>
                <p
                  data-testid="pairing-code-display"
                  className="mt-1 text-3xl font-bold font-mono tracking-[0.18em] text-[var(--md-primary)] tabular-nums"
                >
                  {pairingCode}
                </p>
              </div>
              <GlassButton
                size="sm"
                icon={copiedKey === 'code' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                onClick={() => copyText(pairingCode, 'code')}
              >
                {copiedKey === 'code' ? (isId ? 'Disalin' : 'Copied') : (isId ? 'Salin' : 'Copy')}
              </GlassButton>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-[var(--md-outline-variant)]">
            {!sessionLinked ? (
              <GlassButton
                variant="primary"
                icon={<Link2 className="h-4 w-4" />}
                onClick={handleMarkLinked}
              >
                {isId ? 'Simulasikan Sesi Tertaut' : 'Mark Session Linked'}
              </GlassButton>
            ) : (
              <GlassButton
                variant="danger"
                icon={<Unlink className="h-4 w-4" />}
                onClick={() => onSetSessionLinked(false, 'Session unlinked from dashboard')}
              >
                {isId ? 'Putuskan Sesi' : 'Unlink Session'}
              </GlassButton>
            )}
            <span className="text-xs text-[var(--md-on-surface-muted)] font-mono">
              noBackupFilesDir/auth_info_baileys
            </span>
          </div>
        </GlassCard>

        {/* QR Code Preview */}
        <GlassCard className="lg:col-span-5 flex flex-col items-center justify-between text-center gap-4">
          <div className="w-full flex items-center justify-between">
            <div className="flex items-center gap-2 text-[var(--md-on-surface)]">
              <QrCode className="h-4 w-4 text-[var(--md-primary)]" aria-hidden="true" />
              <h3 className="text-base font-semibold">
                {isId ? 'Pratinjau QR Lokal' : 'Local QR Preview'}
              </h3>
            </div>
            <GlassButton
              size="sm"
              variant="ghost"
              icon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => {
                setQrNonce((n) => n + 1);
                onLog('WA', 'Refreshed local Baileys QR matrix.');
              }}
            >
              {isId ? 'Segarkan' : 'Refresh'}
            </GlassButton>
          </div>

          <div className="rounded-2xl bg-white p-4 shadow-sm border border-black/10">
            <svg
              viewBox="0 0 21 21"
              className="w-44 h-44"
              role="img"
              aria-label={isId ? 'Matriks QR tautan WhatsApp Baileys' : 'Baileys WhatsApp link QR matrix'}
            >
              <rect width="21" height="21" fill="#FFFFFF" />
              {qrCells.map((on, index) =>
                on ? (
                  <rect
                    key={index}
                    x={index % 21}
                    y={Math.floor(index / 21)}
                    width="1"
                    height="1"
                    fill="#1D1E26"
                  />
                ) : null
              )}
            </svg>
          </div>

          <p className="text-xs text-[var(--md-on-surface-muted)] max-w-xs leading-relaxed">
            {isId
              ? 'Pada APK Android mandiri, halaman /pairing dan /qr disajikan langsung dari bridge Node.js 22 pada 127.0.0.1:4822.'
              : 'Inside the standalone Android APK, live /pairing and /qr pages are served directly from the local Node.js 22 bridge on 127.0.0.1:4822.'}
          </p>
        </GlassCard>
      </div>

      {/* Session Export / Import */}
      <GlassCard>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Ekspor & Impor SESSION_ID (VORTEX:~)' : 'Export & Import SESSION_ID (VORTEX:~)'}
            </h3>
            <p className="mt-0.5 text-xs text-[var(--md-on-surface-muted)]">
              {isId
                ? 'Format sesi Vortex kompatibel penuh untuk migrasi antar perangkat Android.'
                : 'Vortex-compatible session token format for migrating between Android devices.'}
            </p>
          </div>
          <GlassButton
            size="sm"
            icon={copiedKey === 'session' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            onClick={() => copyText(exportedSession, 'session')}
          >
            {copiedKey === 'session' ? (isId ? 'Disalin' : 'Copied') : (isId ? 'Salin Token' : 'Copy Token')}
          </GlassButton>
        </div>

        <div className="rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] p-3 font-mono text-xs text-[var(--md-on-surface-variant)] break-all">
          {exportedSession}
        </div>

        <div className="mt-5 pt-4 border-t border-[var(--md-outline-variant)]">
          <label
            htmlFor="session-import-input"
            className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1.5"
          >
            {isId ? 'Impor Token Sesi (tempel VORTEX:~...)' : 'Import Session Token (paste VORTEX:~...)'}
          </label>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              id="session-import-input"
              type="text"
              value={importToken}
              onChange={(e) => setImportToken(e.target.value)}
              placeholder="VORTEX:~eyJ2ZXJzaW9uIjoi..."
              className="flex-1 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3.5 py-2 text-xs font-mono text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
            />
            <GlassButton onClick={handleImportSession}>
              {isId ? 'Validasi & Impor' : 'Validate & Import'}
            </GlassButton>
          </div>
          {importStatus && (
            <p
              className={`mt-2 text-xs ${
                importStatus.ok ? 'text-[var(--lg-success-text)]' : 'text-[var(--lg-error-text)]'
              }`}
            >
              {importStatus.msg}
            </p>
          )}
        </div>
      </GlassCard>
    </div>
  );
}
