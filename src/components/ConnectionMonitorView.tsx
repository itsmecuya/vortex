import React, { useState } from 'react';
import { Activity, Play, RefreshCw, RotateCw, ShieldAlert, Square, Wifi } from 'lucide-react';
import type { Language } from '../core/designTokens';
import type { AccountWithRuntimeDto, ConnectionTestResultDto } from '../core/apiClient';
import { formatUptime } from '../utils/vortexCore';
import { GlassButton, GlassCard } from './LiquidGlass';

export interface ConnectionMonitorViewProps {
  language: Language;
  accounts: AccountWithRuntimeDto[];
  selectedAccountId: string | null;
  onSelectAccount: (id: string) => void;
  onStartAccount: (id: string, resetCrashLock?: boolean) => Promise<void>;
  onStopAccount: (id: string) => Promise<void>;
  onRestartAccount: (id: string) => Promise<void>;
  onReconnectAccount: (id: string, force?: boolean) => Promise<void>;
  onTestConnection: (id: string) => Promise<ConnectionTestResultDto | null>;
}

const STATE_PIPELINE = [
  'STOPPED',
  'INITIALIZING',
  'AWAITING_QR',
  'AWAITING_PAIRING_CODE',
  'CONNECTING',
  'CONNECTED',
  'RECONNECTING',
  'WAITING_FOR_NETWORK',
  'RECOVERING',
  'DISCONNECTED',
  'LOGGED_OUT',
  'AUTH_INVALID',
  'RECOVERY_REQUIRED',
  'CRASH_LOCKED',
] as const;

export function ConnectionMonitorView({
  language,
  accounts,
  selectedAccountId,
  onSelectAccount,
  onStartAccount,
  onStopAccount,
  onRestartAccount,
  onReconnectAccount,
  onTestConnection,
}: ConnectionMonitorViewProps) {
  const isId = language === 'id';
  const account = accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null;
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const run = async (key: string, fn: () => Promise<void>, okMsg?: string) => {
    setBusy(key);
    setMessage(null);
    try {
      await fn();
      if (okMsg) setMessage({ tone: 'ok', text: okMsg });
    } catch (err) {
      setMessage({ tone: 'err', text: err instanceof Error ? err.message : 'Action failed.' });
    } finally {
      setBusy(null);
    }
  };

  if (!account) {
    return (
      <GlassCard className="py-12 text-center space-y-2">
        <Activity className="h-8 w-8 mx-auto text-[var(--md-on-surface-muted)]" />
        <p className="text-sm font-medium text-[var(--md-on-surface)]">
          {isId ? 'Belum ada akun untuk dimonitor.' : 'No accounts available to monitor.'}
        </p>
        <p className="text-xs text-[var(--md-on-surface-muted)]">
          {isId ? 'Tambahkan akun WhatsApp terlebih dahulu melalui menu Multi-Akun.' : 'Create a WhatsApp account in the Accounts view first.'}
        </p>
      </GlassCard>
    );
  }

  const rt = account.runtime;

  return (
    <div className="space-y-6">
      <GlassCard elevated className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[var(--md-on-surface)]">
              {isId ? 'Pusat Kesehatan Runtime & Auto-Recovery' : 'Runtime Health & Auto-Recovery Center'}
            </h2>
            <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
              {isId
                ? 'Status RUNNING disimpan persisten sehingga koneksi pulih otomatis saat server/perangkat restart atau jaringan kembali. STOP menonaktifkan pemulihan otomatis.'
                : 'RUNNING desiredState persists across server/device restarts and network recovery. Explicit STOP disables auto-recovery.'}
            </p>
          </div>
          <select
            value={account.id}
            onChange={(e) => {
              setMessage(null);
              onSelectAccount(e.target.value);
            }}
            className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-sm text-[var(--md-on-surface)]"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} ({a.runtime.state})
              </option>
            ))}
          </select>
        </div>

        {/* State machine map */}
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[var(--md-outline-variant)]">
          {STATE_PIPELINE.map((st) => {
            const active = rt.state === st;
            return (
              <span
                key={st}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border ${
                  active
                    ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)] border-transparent font-semibold'
                    : 'border-[var(--md-outline-variant)] text-[var(--md-on-surface-muted)]'
                }`}
              >
                {st}
              </span>
            );
          })}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-2">
          <div>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">{isId ? 'Target Persisten (Desired)' : 'Desired State'}</p>
            <p className={`text-sm font-mono font-semibold mt-0.5 ${rt.desiredState === 'RUNNING' ? 'text-[var(--lg-success-text)]' : 'text-[var(--md-on-surface-muted)]'}`}>
              {rt.desiredState}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">{isId ? 'Status Aktual' : 'Actual State'}</p>
            <p className="text-sm font-mono font-semibold text-[var(--md-on-surface)] mt-0.5">{rt.state}</p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">{isId ? 'Jaringan' : 'Network'}</p>
            <p className={`text-sm font-mono font-semibold mt-0.5 ${rt.networkState === 'offline' ? 'text-[var(--lg-warning-text)]' : 'text-[var(--md-on-surface)]'}`}>
              {rt.networkState}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">{isId ? 'Layanan Host' : 'Host Service'}</p>
            <p className="text-sm font-mono text-[var(--md-on-surface)] mt-0.5">
              {rt.serviceState === 'running'
                ? (isId ? 'Android Service' : 'Android Service')
                : rt.serviceState === 'stopped'
                  ? (isId ? 'Berhenti' : 'Stopped')
                  : (isId ? 'Server / Preview' : 'Server / Preview')}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">{isId ? 'Kesehatan Sesi' : 'Session Health'}</p>
            <p className="text-sm font-semibold text-[var(--md-on-surface)] mt-0.5">{rt.sessionHealth}</p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">{isId ? 'Uptime' : 'Uptime'}</p>
            <p className="text-sm font-mono tabular-nums text-[var(--md-on-surface)] mt-0.5">{formatUptime(rt.uptimeSeconds)}</p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">{isId ? 'Percobaan / Total' : 'Attempts / Total'}</p>
            <p className="text-sm font-mono tabular-nums text-[var(--md-on-surface)] mt-0.5">
              {rt.reconnectAttempts} / {rt.totalReconnects}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">{isId ? 'Koneksi Terakhir' : 'Last Connected'}</p>
            <p className="text-sm font-mono tabular-nums text-[var(--md-on-surface)] mt-0.5">
              {rt.lastConnectedAt ? new Date(rt.lastConnectedAt).toLocaleTimeString() : '—'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[var(--md-outline-variant)]">
          <GlassButton
            size="sm"
            variant="primary"
            icon={<Play className="h-3.5 w-3.5" />}
            disabled={busy !== null}
            onClick={() => void run('start', () => onStartAccount(account.id, rt.crashLoopLocked), 'Start triggered.')}
          >
            Start / Reset Guard
          </GlassButton>
          <GlassButton
            size="sm"
            icon={<RefreshCw className="h-3.5 w-3.5" />}
            disabled={busy !== null}
            onClick={() =>
              void run('reconnect', () => onReconnectAccount(account.id, false), isId ? 'Reconnect dipicu.' : 'Reconnect triggered.')
            }
          >
            Reconnect
          </GlassButton>
          <GlassButton
            size="sm"
            icon={<RotateCw className="h-3.5 w-3.5" />}
            disabled={busy !== null}
            onClick={() => void run('restart', () => onRestartAccount(account.id), isId ? 'Restart selesai.' : 'Restart complete.')}
          >
            Restart
          </GlassButton>
          <GlassButton
            size="sm"
            variant="danger"
            icon={<Square className="h-3.5 w-3.5" />}
            disabled={busy !== null}
            onClick={() =>
              void run(
                'stop',
                () => onStopAccount(account.id),
                isId
                  ? 'Runtime dihentikan & pemulihan otomatis dinonaktifkan (desiredState=STOPPED).'
                  : 'Runtime stopped & auto-recovery disabled (desiredState=STOPPED).'
              )
            }
          >
            Stop
          </GlassButton>
          <GlassButton
            size="sm"
            icon={<Wifi className="h-3.5 w-3.5" />}
            disabled={busy !== null}
            onClick={() => {
              void (async () => {
                setBusy('test');
                try {
                  const res = await onTestConnection(account.id);
                  if (res) {
                    setMessage({
                      tone: res.liveWhatsAppConnected ? 'ok' : 'warn',
                      text: `${res.detail} (${res.latencyMs}ms)`,
                    });
                  }
                } catch (err) {
                  setMessage({ tone: 'err', text: err instanceof Error ? err.message : 'Test failed.' });
                } finally {
                  setBusy(null);
                }
              })();
            }}
          >
            {isId ? 'Uji Koneksi' : 'Test Connection'}
          </GlassButton>
        </div>

        {message && (
          <p
            className={`text-xs font-medium rounded-xl px-3.5 py-2.5 border ${
              message.tone === 'ok'
                ? 'border-[var(--lg-success)]/35 bg-[var(--lg-success)]/10 text-[var(--lg-success-text)]'
                : message.tone === 'warn'
                  ? 'border-[var(--lg-warning)]/35 bg-[var(--lg-warning)]/10 text-[var(--lg-warning-text)]'
                  : 'border-[#E11D48]/35 bg-[#E11D48]/10 text-[var(--lg-error-text)]'
            }`}
          >
            {message.text}
          </p>
        )}
      </GlassCard>

      {/* Diagnostics Detail */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--md-on-surface)] flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-[var(--md-primary)]" />
            {isId ? 'Klasifikasi Disconnect Terakhir' : 'Latest Disconnect Diagnostics'}
          </h3>
          <dl className="divide-y divide-[var(--md-outline-variant)] text-xs">
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[var(--md-on-surface-muted)]">{isId ? 'Kode Status' : 'Status Code'}</dt>
              <dd className="font-mono text-[var(--md-on-surface)]">{rt.lastDisconnectCode ?? '—'}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[var(--md-on-surface-muted)]">{isId ? 'Kategori' : 'Category'}</dt>
              <dd className="font-mono text-[var(--md-on-surface)]">{rt.lastDisconnectCategory ?? '—'}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[var(--md-on-surface-muted)]">{isId ? 'Alasan' : 'Reason'}</dt>
              <dd className="text-right text-[var(--md-on-surface-variant)] max-w-[260px] break-words">
                {rt.lastDisconnectReason ?? rt.lastError ?? '—'}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[var(--md-on-surface-muted)]">{isId ? 'Jadwal Reconnect Berikutnya' : 'Next Scheduled Retry'}</dt>
              <dd className="font-mono tabular-nums text-[var(--md-on-surface)]">
                {rt.nextReconnectAt ? new Date(rt.nextReconnectAt).toLocaleTimeString() : '—'}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[var(--md-on-surface-muted)]">{isId ? 'Cache Pesan / View-Once' : 'Message / View-Once Cache'}</dt>
              <dd className="font-mono tabular-nums text-[var(--md-on-surface)]">
                {rt.msgCacheCount} / {rt.viewOnceCacheCount}
              </dd>
            </div>
          </dl>
        </GlassCard>

        <GlassCard className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Riwayat Event Reconnect (20 terakhir)' : 'Reconnect Event History (Last 20)'}
          </h3>
          {rt.reconnectHistory.length === 0 ? (
            <p className="text-xs text-[var(--md-on-surface-muted)] py-6 text-center">
              {isId ? 'Belum ada kejadian disconnect / reconnect tercatat.' : 'No disconnect or reconnect events recorded yet.'}
            </p>
          ) : (
            <div className="overflow-x-auto max-h-[280px]">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[var(--md-outline-variant)] text-left text-[var(--md-on-surface-muted)]">
                    <th className="py-2 pr-2 font-medium">{isId ? 'Waktu' : 'Time'}</th>
                    <th className="py-2 pr-2 font-medium">{isId ? 'Kategori' : 'Category'}</th>
                    <th className="py-2 pr-2 font-medium">{isId ? 'Aksi' : 'Action'}</th>
                    <th className="py-2 text-right font-medium">Delay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--md-outline-variant)] font-mono">
                  {rt.reconnectHistory.map((ev, idx) => (
                    <tr key={`${ev.at}-${idx}`}>
                      <td className="py-2 pr-2 tabular-nums text-[var(--md-on-surface-muted)] whitespace-nowrap">
                        {new Date(ev.at).toLocaleTimeString()}
                      </td>
                      <td className="py-2 pr-2 text-[var(--md-on-surface)] whitespace-nowrap">
                        {ev.category}{ev.code ? ` (${ev.code})` : ''}
                      </td>
                      <td className="py-2 pr-2 text-[var(--md-on-surface-variant)] whitespace-nowrap">{ev.action}</td>
                      <td className="py-2 text-right tabular-nums text-[var(--md-on-surface-muted)] whitespace-nowrap">
                        {ev.delayMs ? `${Math.round(ev.delayMs / 1000)}s` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </GlassCard>
      </div>
    </div>
  );
}
