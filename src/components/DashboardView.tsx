import React, { useState } from 'react';
import {
  Activity,
  ArrowRight,
  Cpu,
  KeyRound,
  LogOut,
  MessageSquare,
  Play,
  QrCode,
  RefreshCw,
  RotateCw,
  ScrollText,
  Settings,
  Square,
  Trash2,
  Wifi,
} from 'lucide-react';
import { APP_IDENTITY, type ExperienceMode, type Language, type NavRoute } from '../core/designTokens';
import type {
  AccountWithRuntimeDto,
  ConnectionTestResultDto,
  DependencyHealthReportDto,
  SystemCapacityDto,
} from '../core/apiClient';
import type { LogEntry } from './LogsView';
import { formatUptime } from '../utils/vortexCore';
import { GlassButton, GlassCard } from './LiquidGlass';

export interface DashboardViewProps {
  language: Language;
  experienceMode?: ExperienceMode;
  accounts: AccountWithRuntimeDto[];
  selectedAccount: AccountWithRuntimeDto | null;
  capacity: SystemCapacityDto | null;
  dependencyReport: DependencyHealthReportDto | null;
  pluginCount: number | null;
  commandCount: number | null;
  activeAutomationsCount?: number;
  logs: LogEntry[];
  onSelectAccount: (accountId: string) => void;
  onStartAccount: (accountId: string, resetCrashLock?: boolean) => Promise<void>;
  onStopAccount: (accountId: string) => Promise<void>;
  onRestartAccount: (accountId: string) => Promise<void>;
  onReconnectAccount: (accountId: string) => Promise<void>;
  onTestConnection: (accountId: string) => Promise<ConnectionTestResultDto | null>;
  onLogoutAccount: (accountId: string) => Promise<void>;
  onRemoveAccount: (accountId: string) => Promise<void>;
  onNavigate: (route: NavRoute) => void;
}

function stateLabel(state: string, isId: boolean): string {
  switch (state) {
    case 'CONNECTED':
      return isId ? 'Terhubung' : 'Connected';
    case 'CONNECTING':
      return isId ? 'Menghubungkan' : 'Connecting';
    case 'INITIALIZING':
      return isId ? 'Inisialisasi' : 'Initializing';
    case 'RECONNECTING':
      return isId ? 'Menyambung ulang' : 'Reconnecting';
    case 'AWAITING_QR':
      return isId ? 'Menunggu QR' : 'Awaiting QR';
    case 'AWAITING_PAIRING_CODE':
      return isId ? 'Menunggu Pairing' : 'Awaiting Pairing';
    case 'LOGGED_OUT':
      return isId ? 'Logout' : 'Logged Out';
    case 'AUTH_INVALID':
      return isId ? 'Auth Tidak Valid' : 'Auth Invalid';
    case 'RECOVERY_REQUIRED':
      return isId ? 'Perlu Pemulihan' : 'Recovery Required';
    case 'CRASH_LOCKED':
      return isId ? 'Cooldown Guard' : 'Crash Guard';
    case 'DISCONNECTED':
      return isId ? 'Terputus' : 'Disconnected';
    default:
      return isId ? 'Berhenti' : 'Stopped';
  }
}

function stateToneClass(state: string): string {
  if (state === 'CONNECTED') return 'text-[var(--lg-success-text)]';
  if (state === 'RECONNECTING' || state === 'CONNECTING' || state === 'AWAITING_QR' || state === 'AWAITING_PAIRING_CODE') {
    return 'text-[var(--lg-warning-text)]';
  }
  if (state === 'AUTH_INVALID' || state === 'RECOVERY_REQUIRED' || state === 'CRASH_LOCKED' || state === 'LOGGED_OUT') {
    return 'text-[var(--lg-error-text)]';
  }
  return 'text-[var(--md-on-surface-muted)]';
}

export function DashboardView({
  language,
  experienceMode = 'BEGINNER',
  accounts,
  selectedAccount,
  capacity,
  dependencyReport,
  pluginCount,
  commandCount,
  activeAutomationsCount = 0,
  logs,
  onSelectAccount,
  onStartAccount,
  onStopAccount,
  onRestartAccount,
  onReconnectAccount,
  onTestConnection,
  onLogoutAccount,
  onRemoveAccount,
  onNavigate,
}: DashboardViewProps) {
  const isId = language === 'id';
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [confirmMode, setConfirmMode] = useState<'logout' | 'remove' | null>(null);

  const connectedCount = accounts.filter((a) => a.runtime.state === 'CONNECTED').length;
  const disconnectedCount = accounts.length - connectedCount;
  const totalReceived = accounts.reduce((s, a) => s + a.runtime.messagesReceived, 0);
  const totalSent = accounts.reduce((s, a) => s + a.runtime.messagesSent, 0);
  const totalCommands = accounts.reduce((s, a) => s + a.runtime.commandsExecuted, 0);
  const totalReconnects = accounts.reduce((s, a) => s + a.runtime.totalReconnects, 0);
  const recentErrors = logs.filter((l) => l.level === 'ERROR' || l.level === 'WARN').slice(0, 5);
  const activeRuntime = selectedAccount?.runtime ?? null;
  const isActive = activeRuntime
    ? ['CONNECTED', 'CONNECTING', 'INITIALIZING', 'RECONNECTING', 'AWAITING_QR', 'AWAITING_PAIRING_CODE'].includes(
        activeRuntime.state
      )
    : false;

  const runAction = async (key: string, fn: () => Promise<void>, successText?: string) => {
    setBusyAction(key);
    setFeedback(null);
    try {
      await fn();
      if (successText) setFeedback({ tone: 'ok', text: successText });
    } catch (err) {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : 'Action failed.' });
    } finally {
      setBusyAction(null);
      setConfirmMode(null);
    }
  };

  const handleTest = async () => {
    if (!selectedAccount) return;
    setBusyAction('test');
    setFeedback(null);
    try {
      const res = await onTestConnection(selectedAccount.id);
      if (res) {
        setFeedback({
          tone: res.liveWhatsAppConnected ? 'ok' : 'warn',
          text: `${res.detail} (${res.latencyMs}ms · msgCache ${res.cacheStats.msgCacheCount} · voCache ${res.cacheStats.viewOnceCount})`,
        });
      }
    } catch (err) {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : 'Connection test failed.' });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Status Summary Bar (Single clean Liquid Glass card, real backend facts only) */}
      <GlassCard elevated className="space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-5">
          <div className="min-w-0 space-y-2">
            <p className="text-xs font-medium text-[var(--md-on-surface-muted)] font-mono">
              {capacity ? `Node ${capacity.nodeVersion}` : 'Node.js'}
              {' · '}
              {dependencyReport?.items.find((i) => i.id === 'baileys')?.version ?? 'Baileys'}
              {' · '}
              {capacity ? `${capacity.platform}/${capacity.arch}` : 'Host'}
              {' · '}
              {pluginCount ?? '—'} {isId ? 'plugin' : 'plugins'}
              {' · '}
              {commandCount ?? '—'} {isId ? 'perintah' : 'commands'}
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--md-on-surface)] font-display">
              {isId ? `Ringkasan Operasional ${APP_IDENTITY.appName}` : `${APP_IDENTITY.appName} Operations`}
            </h2>
            <p className="text-sm text-[var(--md-on-surface-variant)] max-w-2xl leading-relaxed">
              {accounts.length === 0
                ? isId
                  ? 'Belum ada akun WhatsApp terdaftar. Tambahkan akun baru atau jalankan perintah lokal di Command Center.'
                  : 'No WhatsApp accounts configured yet. Add an account or run local commands inside Command Center.'
                : selectedAccount
                  ? isId
                    ? `Akun aktif: ${selectedAccount.label} (${stateLabel(selectedAccount.runtime.state, true)}) · Kesehatan sesi: ${selectedAccount.runtime.sessionHealth} · Privasi read receipt: ${selectedAccount.config.readReceiptPolicy}`
                    : `Active account: ${selectedAccount.label} (${stateLabel(selectedAccount.runtime.state, false)}) · Session health: ${selectedAccount.runtime.sessionHealth} · Read receipts: ${selectedAccount.config.readReceiptPolicy}`
                  : ''}
            </p>
          </div>

          {accounts.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
              <label htmlFor="dash-account-select" className="text-xs font-medium text-[var(--md-on-surface-muted)] whitespace-nowrap">
                {isId ? 'Pilih akun:' : 'Account:'}
              </label>
              <select
                id="dash-account-select"
                value={selectedAccount?.id ?? ''}
                onChange={(e) => {
                  setConfirmMode(null);
                  setFeedback(null);
                  onSelectAccount(e.target.value);
                }}
                className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-sm text-[var(--md-on-surface)] w-full sm:max-w-[240px]"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.label} ({acc.runtime.state})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Real Action Controls */}
        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[var(--md-outline-variant)]">
          {selectedAccount ? (
            <>
              {!isActive ? (
                <GlassButton
                  variant="primary"
                  size="sm"
                  icon={<Play className="h-3.5 w-3.5" />}
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runAction(
                      'start',
                      () => onStartAccount(selectedAccount.id, selectedAccount.runtime.crashLoopLocked),
                      isId ? 'Perintah start dikirim ke runtime.' : 'Start command sent to runtime.'
                    )
                  }
                >
                  {busyAction === 'start' ? (isId ? 'Memulai…' : 'Starting…') : isId ? 'Start' : 'Start'}
                </GlassButton>
              ) : (
                <GlassButton
                  variant="danger"
                  size="sm"
                  icon={<Square className="h-3.5 w-3.5" />}
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runAction(
                      'stop',
                      () => onStopAccount(selectedAccount.id),
                      isId ? 'Runtime akun dihentikan.' : 'Account runtime stopped.'
                    )
                  }
                >
                  {busyAction === 'stop' ? (isId ? 'Menghentikan…' : 'Stopping…') : isId ? 'Stop' : 'Stop'}
                </GlassButton>
              )}

              <GlassButton
                size="sm"
                icon={<RotateCw className="h-3.5 w-3.5" />}
                disabled={busyAction !== null}
                onClick={() =>
                  void runAction(
                    'restart',
                    () => onRestartAccount(selectedAccount.id),
                    isId ? 'Runtime akun dimulai ulang.' : 'Account runtime restarted.'
                  )
                }
              >
                {busyAction === 'restart' ? (isId ? 'Restarting…' : 'Restarting…') : 'Restart'}
              </GlassButton>

              <GlassButton
                size="sm"
                icon={<RefreshCw className="h-3.5 w-3.5" />}
                disabled={busyAction !== null}
                onClick={() =>
                  void runAction(
                    'reconnect',
                    () => onReconnectAccount(selectedAccount.id),
                    isId ? 'Reconnect dipicu.' : 'Reconnect triggered.'
                  )
                }
              >
                {busyAction === 'reconnect' ? (isId ? 'Reconnecting…' : 'Reconnecting…') : 'Reconnect'}
              </GlassButton>

              <GlassButton
                size="sm"
                icon={<Wifi className="h-3.5 w-3.5" />}
                disabled={busyAction !== null}
                onClick={() => void handleTest()}
              >
                {busyAction === 'test' ? (isId ? 'Menguji…' : 'Testing…') : isId ? 'Uji Koneksi' : 'Test Connection'}
              </GlassButton>

              <GlassButton size="sm" icon={<QrCode className="h-3.5 w-3.5" />} onClick={() => onNavigate('pairing')}>
                {isId ? 'Pair QR' : 'Pair QR'}
              </GlassButton>

              <GlassButton size="sm" icon={<ScrollText className="h-3.5 w-3.5" />} onClick={() => onNavigate('logs')}>
                {isId ? 'Log' : 'View Logs'}
              </GlassButton>

              <GlassButton size="sm" icon={<Settings className="h-3.5 w-3.5" />} onClick={() => onNavigate('settings')}>
                {isId ? 'Setelan' : 'Settings'}
              </GlassButton>

              <GlassButton
                variant="ghost"
                size="sm"
                icon={<LogOut className="h-3.5 w-3.5" />}
                disabled={busyAction !== null}
                onClick={() => setConfirmMode('logout')}
              >
                Logout
              </GlassButton>

              <GlassButton
                variant="ghost"
                size="sm"
                icon={<Trash2 className="h-3.5 w-3.5" />}
                disabled={busyAction !== null}
                onClick={() => setConfirmMode('remove')}
              >
                {isId ? 'Hapus Akun' : 'Remove'}
              </GlassButton>
            </>
          ) : (
            <>
              <GlassButton variant="primary" size="sm" icon={<QrCode className="h-3.5 w-3.5" />} onClick={() => onNavigate('accounts')}>
                {isId ? 'Tambah Akun WhatsApp' : 'Add WhatsApp Account'}
              </GlassButton>
              <GlassButton size="sm" icon={<MessageSquare className="h-3.5 w-3.5" />} onClick={() => onNavigate('commands')}>
                {isId ? 'Buka Command Center' : 'Open Command Center'}
              </GlassButton>
            </>
          )}
        </div>

        {/* Inline confirmation (no window.confirm) */}
        {selectedAccount && confirmMode && (
          <div className="rounded-2xl border border-[#E11D48]/35 bg-[#E11D48]/8 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[var(--lg-error-text)] font-medium">
              {confirmMode === 'logout'
                ? isId
                  ? `Logout "${selectedAccount.label}" dan hapus kredensial sesi lokal?`
                  : `Logout "${selectedAccount.label}" and clear local session credentials?`
                : isId
                  ? `Hapus permanen akun "${selectedAccount.label}" beserta data lokalnya?`
                  : `Permanently delete account "${selectedAccount.label}" and its local data?`}
            </p>
            <div className="flex items-center gap-2">
              <GlassButton size="sm" variant="ghost" onClick={() => setConfirmMode(null)}>
                {isId ? 'Batal' : 'Cancel'}
              </GlassButton>
              <GlassButton
                size="sm"
                variant="danger"
                disabled={busyAction !== null}
                onClick={() => {
                  if (confirmMode === 'logout') {
                    void runAction(
                      'logout',
                      () => onLogoutAccount(selectedAccount.id),
                      isId ? 'Akun berhasil logout.' : 'Account logged out.'
                    );
                  } else {
                    void runAction(
                      'remove',
                      () => onRemoveAccount(selectedAccount.id),
                      isId ? 'Akun dihapus.' : 'Account removed.'
                    );
                  }
                }}
              >
                {confirmMode === 'logout' ? (isId ? 'Ya, Logout' : 'Confirm Logout') : isId ? 'Ya, Hapus' : 'Confirm Delete'}
              </GlassButton>
            </div>
          </div>
        )}

        {feedback && (
          <p
            className={`text-xs font-medium rounded-xl px-3.5 py-2.5 border ${
              feedback.tone === 'ok'
                ? 'border-[var(--lg-success)]/35 bg-[var(--lg-success)]/10 text-[var(--lg-success-text)]'
                : feedback.tone === 'warn'
                  ? 'border-[var(--lg-warning)]/35 bg-[var(--lg-warning)]/10 text-[var(--lg-warning-text)]'
                  : 'border-[#E11D48]/35 bg-[#E11D48]/10 text-[var(--lg-error-text)]'
            }`}
          >
            {feedback.text}
          </p>
        )}
      </GlassCard>

      {/* 4-column Live Telemetry Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <GlassCard compact>
          <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Akun WhatsApp' : 'WhatsApp Accounts'}
          </p>
          <p className="mt-1.5 text-2xl font-bold text-[var(--md-on-surface)] tabular-nums">
            {accounts.length}
          </p>
          <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] tabular-nums">
            {connectedCount} {isId ? 'terhubung' : 'connected'} · {disconnectedCount} {isId ? 'lainnya' : 'offline'}
          </p>
        </GlassCard>

        <GlassCard compact>
          <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Otomasi & View Once' : 'Automation & View Once'}
          </p>
          <p className="mt-1.5 text-2xl font-bold text-[var(--md-on-surface)] font-mono tabular-nums">
            {experienceMode === 'TECHNICAL'
              ? formatUptime(activeRuntime?.uptimeSeconds ?? 0)
              : activeAutomationsCount}
          </p>
          <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] tabular-nums">
            {experienceMode === 'TECHNICAL'
              ? `${totalReconnects} ${isId ? 'reconnect' : 'reconnects'} · ${activeAutomationsCount} ${isId ? 'aturan' : 'rules'}`
              : `${activeRuntime?.viewOnceCacheCount ?? 0} VO cache · ${pluginCount ?? '—'} plugin`}
          </p>
        </GlassCard>

        <GlassCard compact>
          <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Lalu Lintas Pesan' : 'Message Traffic'}
          </p>
          <p className="mt-1.5 text-2xl font-bold text-[var(--md-on-surface)] tabular-nums">
            {totalReceived + totalSent}
          </p>
          <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] tabular-nums">
            {totalReceived} {isId ? 'masuk' : 'in'} · {totalSent} {isId ? 'keluar' : 'out'} · {totalCommands} cmd
          </p>
        </GlassCard>

        <GlassCard compact>
          <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Kesehatan Dependensi' : 'Dependency Health'}
          </p>
          <p className="mt-1.5 text-2xl font-bold text-[var(--md-on-surface)] tabular-nums">
            {dependencyReport ? `${dependencyReport.summary.ok}/${dependencyReport.summary.total}` : '—'}
          </p>
          <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] tabular-nums">
            {dependencyReport
              ? dependencyReport.summary.overallHealthy
                ? isId
                  ? 'Semua dependensi wajib siap'
                  : 'All required binaries OK'
                : `${dependencyReport.summary.missingRequired} ${isId ? 'wajib kurang' : 'required missing'}`
              : isId
                ? 'Memeriksa sistem…'
                : 'Probing host…'}
          </p>
        </GlassCard>
      </div>

      {/* Main 2-column Workspace: Account Status Table & Recent Diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <GlassCard className="lg:col-span-7 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--md-outline-variant)]">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Status Socket & Sesi per Akun' : 'Per-Account Socket & Session Status'}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('connections')}
              className="text-xs font-medium text-[var(--md-primary)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isId ? 'Monitor Koneksi' : 'Connection Monitor'}
            </button>
          </div>

          {accounts.length === 0 ? (
            <div className="py-10 text-center space-y-3 flex-1 flex flex-col items-center justify-center">
              <Activity className="h-8 w-8 text-[var(--md-on-surface-muted)]" />
              <p className="text-sm text-[var(--md-on-surface-muted)]">
                {isId ? 'Belum ada akun terdaftar di SQLite lokal.' : 'No accounts stored in local SQLite yet.'}
              </p>
              <GlassButton size="sm" onClick={() => onNavigate('accounts')}>
                {isId ? 'Buat Akun Pertama' : 'Create First Account'}
              </GlassButton>
            </div>
          ) : (
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--md-outline-variant)] text-left text-xs text-[var(--md-on-surface-muted)]">
                    <th className="py-2.5 pr-3 font-medium">{isId ? 'Akun' : 'Account'}</th>
                    <th className="py-2.5 pr-3 font-medium">{isId ? 'Status' : 'State'}</th>
                    <th className="py-2.5 pr-3 font-medium">{isId ? 'Sesi' : 'Session'}</th>
                    <th className="py-2.5 pr-3 font-medium">{isId ? 'Cache' : 'Cache'}</th>
                    <th className="py-2.5 text-right font-medium">{isId ? 'Cmd' : 'Cmd'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--md-outline-variant)]">
                  {accounts.map((acc) => {
                    const selected = selectedAccount?.id === acc.id;
                    return (
                      <tr
                        key={acc.id}
                        onClick={() => onSelectAccount(acc.id)}
                        className={`cursor-pointer transition-colors ${
                          selected ? 'bg-[var(--md-secondary-container)]/50' : 'hover:bg-[var(--md-surface-container-low)]'
                        }`}
                      >
                        <td className="py-3 pr-3">
                          <p className="font-medium text-[var(--md-on-surface)] truncate max-w-[180px]">{acc.label}</p>
                          <p className="text-[11px] font-mono text-[var(--md-on-surface-muted)] truncate max-w-[180px]">
                            {acc.phoneNumber ? `+${acc.phoneNumber}` : acc.id}
                          </p>
                        </td>
                        <td className={`py-3 pr-3 text-xs font-semibold whitespace-nowrap ${stateToneClass(acc.runtime.state)}`}>
                          {stateLabel(acc.runtime.state, isId)}
                        </td>
                        <td className="py-3 pr-3 text-xs text-[var(--md-on-surface-variant)] whitespace-nowrap">
                          {acc.runtime.sessionHealth}
                        </td>
                        <td className="py-3 pr-3 text-xs font-mono tabular-nums text-[var(--md-on-surface-muted)] whitespace-nowrap">
                          VO:{acc.runtime.viewOnceCacheCount} · M:{acc.runtime.msgCacheCount}
                        </td>
                        <td className="py-3 text-right text-xs font-mono tabular-nums text-[var(--md-on-surface)]">
                          {acc.runtime.commandsExecuted}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </GlassCard>

        <GlassCard className="lg:col-span-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--md-outline-variant)]">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Error & Peringatan Terbaru' : 'Latest Warnings & Errors'}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('logs')}
              className="text-xs font-medium text-[var(--md-primary)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isId ? 'Semua log' : 'All logs'}
            </button>
          </div>

          <div className="divide-y divide-[var(--md-outline-variant)] flex-1">
            {recentErrors.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--md-on-surface-muted)]">
                {isId ? 'Tidak ada warning atau error terbaru pada sesi server ini.' : 'No warnings or errors recorded in this server session.'}
              </div>
            ) : (
              recentErrors.map((entry) => (
                <div key={entry.id} className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className={entry.level === 'ERROR' ? 'text-[var(--lg-error-text)] font-semibold' : 'text-[var(--lg-warning-text)] font-semibold'}>
                      {entry.level}
                    </span>
                    <span className="text-[var(--md-on-surface-muted)] tabular-nums">{entry.time}</span>
                  </div>
                  <p className="text-xs text-[var(--md-on-surface-variant)] break-words leading-relaxed">{entry.message}</p>
                </div>
              ))
            )}
          </div>

          <div className="pt-3 mt-auto border-t border-[var(--md-outline-variant)] flex items-center justify-between text-xs text-[var(--md-on-surface-muted)]">
            <span className="font-mono tabular-nums">
              {capacity ? `RAM ${capacity.freeMemoryMb}/${capacity.totalMemoryMb} MB` : 'Host RAM —'}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('dependencies')}
              className="inline-flex items-center gap-1 text-[var(--md-primary)] font-medium hover:underline cursor-pointer"
            >
              <Cpu className="h-3.5 w-3.5" />
              {isId ? 'Cek Dependensi' : 'Dependencies'}
            </button>
          </div>
        </GlassCard>
      </div>

      {/* Focused Operational Shortcuts */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            route: 'commands' as NavRoute,
            title: isId ? 'Command Center' : 'Command Center',
            desc: isId ? 'Uji perintah langsung ke plugin engine lokal.' : 'Run real commands against local plugin engine.',
            icon: <MessageSquare className="h-4 w-4" />,
          },
          {
            route: 'connections' as NavRoute,
            title: isId ? 'Connection Monitor' : 'Connection Monitor',
            desc: isId ? 'State machine, backoff + jitter, dan riwayat putus.' : 'State machine, backoff + jitter, and close history.',
            icon: <Activity className="h-4 w-4" />,
          },
          {
            route: 'moderation' as NavRoute,
            title: isId ? 'Moderasi & Keamanan' : 'Moderation & Security',
            desc: isId ? 'Anti-delete, anti-edit, anti-call, dan read receipts.' : 'Anti-delete, anti-edit, anti-call, and read receipts.',
            icon: <KeyRound className="h-4 w-4" />,
          },
          {
            route: 'dependencies' as NavRoute,
            title: isId ? 'Runtime & Dependensi' : 'Runtime & Dependencies',
            desc: isId ? 'Status FFmpeg, FFprobe, yt-dlp, JS runtime & SQLite.' : 'FFmpeg, FFprobe, yt-dlp, JS runtime & SQLite status.',
            icon: <Cpu className="h-4 w-4" />,
          },
        ].map((item) => (
          <button
            key={item.route}
            type="button"
            onClick={() => onNavigate(item.route)}
            className="group text-left rounded-[20px] lg-surface p-4 hover:bg-[var(--lg-glass-bg-elevated)] transition-colors cursor-pointer flex flex-col justify-between gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--md-secondary-container)] text-[var(--md-primary)]">
                {item.icon}
              </span>
              <ArrowRight className="h-4 w-4 text-[var(--md-on-surface-muted)] transition-transform group-hover:translate-x-0.5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-[var(--md-on-surface)]">{item.title}</p>
              <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] leading-relaxed">{item.desc}</p>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
