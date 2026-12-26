import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bot,
  Cpu,
  Film,
  Inbox,
  KeyRound,
  LogOut,
  MessageSquare,
  Play,
  Puzzle,
  QrCode,
  RefreshCw,
  RotateCw,
  ScrollText,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Users,
  Wifi,
  Workflow,
} from 'lucide-react';
import { APP_IDENTITY, type ExperienceMode, type Language, type NavRoute } from '../core/designTokens';
import {
  vortexApi,
  type AccountWithRuntimeDto,
  type AiOverviewDto,
  type AiPermissionStateDto,
  type ConnectionTestResultDto,
  type DependencyHealthReportDto,
  type SystemCapacityDto,
} from '../core/apiClient';
import type { LogEntry } from './LogsView';
import { formatUptime } from '../utils/vortexCore';
import { GlassButton, GlassCard } from './LiquidGlass';
import { WaAgentLogo } from './WaAgentLogo';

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

function getLocalGreeting(isId: boolean): string {
  const h = new Date().getHours();
  if (h < 11) return isId ? 'Selamat pagi' : 'Good morning';
  if (h < 15) return isId ? 'Selamat siang' : 'Good afternoon';
  if (h < 18) return isId ? 'Selamat sore' : 'Good afternoon';
  return isId ? 'Selamat malam' : 'Good evening';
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

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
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
  const [aiOverview, setAiOverview] = useState<AiOverviewDto | null>(null);
  const [permState, setPermState] = useState<AiPermissionStateDto | null>(null);

  useEffect(() => {
    let active = true;
    if (!selectedAccount) {
      setAiOverview(null);
      setPermState(null);
      return;
    }
    const id = selectedAccount.id;
    void vortexApi
      .getAiOverview(id)
      .then((res) => {
        if (active) setAiOverview(res);
      })
      .catch(() => {
        if (active) setAiOverview(null);
      });
    void vortexApi
      .getAiPermissions(id)
      .then((res) => {
        if (active) setPermState(res);
      })
      .catch(() => {
        if (active) setPermState(null);
      });
    return () => {
      active = false;
    };
  }, [selectedAccount?.id]);

  const greeting = useMemo(() => getLocalGreeting(isId), [isId]);
  const connectedCount = accounts.filter((a) => a.runtime.state === 'CONNECTED').length;
  const offlineCount = accounts.length - connectedCount;
  const totalReceived = accounts.reduce((s, a) => s + a.runtime.messagesReceived, 0);
  const totalSent = accounts.reduce((s, a) => s + a.runtime.messagesSent, 0);
  const totalCommands = accounts.reduce((s, a) => s + a.runtime.commandsExecuted, 0);
  const totalReconnects = accounts.reduce((s, a) => s + a.runtime.totalReconnects, 0);
  const recentActivity = logs.slice(0, 6);
  const recentIssueCount = logs.filter((l) => l.level === 'ERROR' || l.level === 'WARN').length;

  const activeRuntime = selectedAccount?.runtime ?? null;
  const activeConfig = selectedAccount?.config ?? null;
  const isActive = activeRuntime
    ? ['CONNECTED', 'CONNECTING', 'INITIALIZING', 'RECONNECTING', 'AWAITING_QR', 'AWAITING_PAIRING_CODE'].includes(
        activeRuntime.state
      )
    : false;

  const pendingPermissions = permState ? permState.requests.filter((r) => r.status === 'pending').length : 0;
  const aiStatusText = aiOverview?.status ?? 'NOT_CONFIGURED';
  const aiProvidersConfigured = aiOverview?.configuredCount ?? 0;
  const aiProvidersConnected = aiOverview?.connectedCount ?? 0;
  const aiRoutingMode = aiOverview?.settings.routingMode ?? 'FREE_ONLY';
  const aiActiveProvider = useMemo(() => {
    if (!aiOverview) return null;
    const connected = aiOverview.providers.find((p) => p.enabled && p.status === 'CONNECTED');
    if (connected) return connected;
    return aiOverview.providers.find((p) => p.enabled) ?? null;
  }, [aiOverview]);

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

  const quickActions: Array<{
    route: NavRoute;
    title: string;
    desc: string;
    icon: React.ReactNode;
  }> = [
    {
      route: 'accounts',
      title: isId ? 'Multi-Akun' : 'Multi-Account',
      desc: isId ? 'Kelola sesi WhatsApp terisolasi.' : 'Manage isolated WhatsApp sessions.',
      icon: <Users className="h-4 w-4" />,
    },
    {
      route: 'pairing',
      title: isId ? 'Pairing QR & Kode' : 'QR & Pairing Code',
      desc: isId ? 'Tautkan perangkat baru dengan aman.' : 'Link a new WhatsApp device safely.',
      icon: <QrCode className="h-4 w-4" />,
    },
    {
      route: 'inbox',
      title: 'Studio Inbox',
      desc: isId ? 'Baca lokal tanpa kirim read receipt.' : 'Local inbox without read receipts.',
      icon: <Inbox className="h-4 w-4" />,
    },
    {
      route: 'ai',
      title: 'AI Studio',
      desc: isId ? 'Provider, gambar, audio & dokumen AI.' : 'Providers, image, audio & doc studio.',
      icon: <Sparkles className="h-4 w-4" />,
    },
    {
      route: 'automations',
      title: isId ? 'Otomasi Studio' : 'Automation Studio',
      desc: isId ? 'Aturan IF/ELSE, AFK & jam kerja.' : 'IF/ELSE rules, AFK & business hours.',
      icon: <Workflow className="h-4 w-4" />,
    },
    {
      route: 'media_library',
      title: isId ? 'Galeri Media' : 'Media Library',
      desc: isId ? 'Arsip WhatsApp & output AI terpisah.' : 'Separated WA & AI-generated media.',
      icon: <Film className="h-4 w-4" />,
    },
    {
      route: 'moderation',
      title: isId ? 'Keamanan & Privasi' : 'Security & Privacy',
      desc: isId ? 'Anti-delete, anti-edit & kebijakan receipt.' : 'Anti-delete, anti-edit & receipts.',
      icon: <ShieldCheck className="h-4 w-4" />,
    },
    {
      route: 'dependencies',
      title: isId ? 'Kesehatan Sistem' : 'System Health',
      desc: isId ? 'FFmpeg, yt-dlp, runtime & dependensi.' : 'FFmpeg, yt-dlp, runtime & deps.',
      icon: <Cpu className="h-4 w-4" />,
    },
  ];

  const multimodalSummary = [
    { label: 'Vision', cap: 'vision' },
    { label: 'STT', cap: 'audio_transcription' },
    { label: 'TTS', cap: 'tts' },
    { label: 'Docs', cap: 'document' },
    { label: 'Embed', cap: 'embedding' },
    { label: 'Rerank', cap: 'rerank' },
    { label: 'Img Gen', cap: 'image_generation' },
  ].map((item) => {
    const supported = aiOverview?.providers.some((p) => {
      if (!p.enabled || p.status === 'INVALID_KEY') return false;
      const cat = aiOverview.catalog.find((c) => c.id === p.catalogId);
      return Boolean(cat?.models.some((m) => m.capabilities.includes(item.cap)));
    });
    return { ...item, ready: Boolean(supported) };
  });

  const requiredDeps = dependencyReport?.items.filter((i) => i.required) ?? [];
  const coreDepsPreview = (dependencyReport?.items ?? []).slice(0, 6);

  return (
    <div className="space-y-6">
      {/* 1. Hero / Welcome Control Header (Light Porcelain × Iris Glass) */}
      <GlassCard
        elevated
        className="relative overflow-hidden space-y-5 bg-[linear-gradient(135deg,color-mix(in_srgb,var(--lg-glass-bg-elevated)_96%,transparent)_0%,color-mix(in_srgb,var(--md-primary-container)_38%,var(--lg-glass-bg-elevated))_100%)]"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -right-16 h-56 w-56 rounded-full bg-[var(--md-ambient-a)] blur-3xl opacity-60"
        />

        <div className="relative flex flex-col lg:flex-row lg:items-start lg:justify-between gap-5">
          <div className="flex items-start gap-4 min-w-0">
            <WaAgentLogo size={48} className="shrink-0 hidden sm:block mt-0.5" />
            <div className="min-w-0 space-y-1.5">
              <p className="text-xs font-medium text-[var(--md-on-surface-muted)] font-mono tabular-nums">
                {greeting}
                {' · '}
                {APP_IDENTITY.appName} v{APP_IDENTITY.versionName}
                {' · '}
                {capacity ? `Node ${capacity.nodeVersion}` : 'Node.js'}
                {' · '}
                {capacity ? `${capacity.platform}/${capacity.arch}` : 'Host'}
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--md-on-surface)] font-display">
                {isId ? 'Pusat Kendali WA AGENT' : 'WA AGENT Control Center'}
              </h2>
              <p className="text-sm text-[var(--md-on-surface-variant)] max-w-2xl leading-relaxed">
                {accounts.length === 0
                  ? isId
                    ? 'Belum ada akun WhatsApp terdaftar. Tambahkan akun baru atau mulai eksplorasi AI Studio & Command Center.'
                    : 'No WhatsApp accounts configured yet. Add an account or explore AI Studio and Command Center.'
                  : selectedAccount
                    ? isId
                      ? `${selectedAccount.label}: ${stateLabel(selectedAccount.runtime.state, true)} · AI: ${aiStatusText} (${aiRoutingMode}) · Read receipt: ${selectedAccount.config.readReceiptPolicy}`
                      : `${selectedAccount.label}: ${stateLabel(selectedAccount.runtime.state, false)} · AI: ${aiStatusText} (${aiRoutingMode}) · Read receipts: ${selectedAccount.config.readReceiptPolicy}`
                    : ''}
              </p>
            </div>
          </div>

          {accounts.length > 0 && (
            <div className="relative flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
              <label htmlFor="dash-account-select" className="text-xs font-medium text-[var(--md-on-surface-muted)] whitespace-nowrap">
                {isId ? 'Akun:' : 'Account:'}
              </label>
              <select
                id="dash-account-select"
                value={selectedAccount?.id ?? ''}
                onChange={(e) => {
                  setConfirmMode(null);
                  setFeedback(null);
                  onSelectAccount(e.target.value);
                }}
                className="h-9 px-3 rounded-xl bg-[var(--md-surface)] border border-[var(--lg-glass-border-strong)] text-sm text-[var(--md-on-surface)] w-full sm:max-w-[230px]"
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

        {/* Real Runtime Action Controls */}
        <div className="relative flex flex-wrap items-center gap-2 pt-3 border-t border-[var(--md-outline-variant)]">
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
                  {busyAction === 'start' ? (isId ? 'Memulai…' : 'Starting…') : 'Start'}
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
                  {busyAction === 'stop' ? (isId ? 'Menghentikan…' : 'Stopping…') : 'Stop'}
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
                {busyAction === 'test' ? (isId ? 'Menguji…' : 'Testing…') : isId ? 'Uji Koneksi' : 'Test'}
              </GlassButton>

              <GlassButton size="sm" icon={<QrCode className="h-3.5 w-3.5" />} onClick={() => onNavigate('pairing')}>
                {isId ? 'Pair QR' : 'Pair QR'}
              </GlassButton>

              <GlassButton size="sm" icon={<Sparkles className="h-3.5 w-3.5" />} onClick={() => onNavigate('ai')}>
                AI Studio
              </GlassButton>

              <GlassButton size="sm" icon={<ScrollText className="h-3.5 w-3.5" />} onClick={() => onNavigate('logs')}>
                {isId ? 'Log' : 'Logs'}
              </GlassButton>

              <GlassButton size="sm" icon={<Settings className="h-3.5 w-3.5" />} onClick={() => onNavigate('settings')}>
                {isId ? 'Setelan' : 'Settings'}
              </GlassButton>

              <div className="flex items-center gap-1.5 ml-auto">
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
                  {isId ? 'Hapus' : 'Remove'}
                </GlassButton>
              </div>
            </>
          ) : (
            <>
              <GlassButton variant="primary" size="sm" icon={<QrCode className="h-3.5 w-3.5" />} onClick={() => onNavigate('accounts')}>
                {isId ? 'Tambah Akun WhatsApp' : 'Add WhatsApp Account'}
              </GlassButton>
              <GlassButton size="sm" icon={<Sparkles className="h-3.5 w-3.5" />} onClick={() => onNavigate('ai')}>
                {isId ? 'Buka AI Studio' : 'Open AI Studio'}
              </GlassButton>
              <GlassButton size="sm" icon={<MessageSquare className="h-3.5 w-3.5" />} onClick={() => onNavigate('commands')}>
                {isId ? 'Command Center' : 'Command Center'}
              </GlassButton>
            </>
          )}
        </div>

        {/* Inline confirmation (no window.confirm) */}
        {selectedAccount && confirmMode && (
          <div className="relative rounded-2xl border border-[#E11D48]/35 bg-[#E11D48]/8 p-3.5 flex flex-wrap items-center justify-between gap-3">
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
            className={`relative text-xs font-medium rounded-xl px-3.5 py-2.5 border ${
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

      {/* 2. Live Operational Overview (4 real-data columns) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <GlassCard compact>
          <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Akun WhatsApp' : 'WhatsApp Accounts'}
          </p>
          <p className="mt-1.5 text-2xl font-bold text-[var(--md-on-surface)] font-mono tabular-nums">
            {accounts.length}
          </p>
          <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] tabular-nums">
            {connectedCount} {isId ? 'terhubung' : 'connected'} · {offlineCount} {isId ? 'offline' : 'offline'}
          </p>
        </GlassCard>

        <GlassCard compact>
          <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Provider AI' : 'AI Providers'}
          </p>
          <p className="mt-1.5 text-2xl font-bold text-[var(--md-on-surface)] font-mono tabular-nums">
            {aiProvidersConnected}/{aiProvidersConfigured}
          </p>
          <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] tabular-nums">
            {aiRoutingMode} · {pendingPermissions} {isId ? 'izin tertunda' : 'pending'}
          </p>
        </GlassCard>

        <GlassCard compact>
          <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Lalu Lintas Pesan' : 'Message Traffic'}
          </p>
          <p className="mt-1.5 text-2xl font-bold text-[var(--md-on-surface)] font-mono tabular-nums">
            {formatCompactCount(totalReceived + totalSent)}
          </p>
          <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] tabular-nums">
            {totalReceived} {isId ? 'masuk' : 'in'} · {totalSent} {isId ? 'keluar' : 'out'} · {totalCommands} cmd
          </p>
        </GlassCard>

        <GlassCard compact>
          <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
            {experienceMode === 'TECHNICAL'
              ? isId
                ? 'Uptime & Dependensi'
                : 'Uptime & Dependencies'
              : isId
                ? 'Otomasi & Sistem'
                : 'Automation & Health'}
          </p>
          <p className="mt-1.5 text-2xl font-bold text-[var(--md-on-surface)] font-mono tabular-nums">
            {experienceMode === 'TECHNICAL'
              ? formatUptime(activeRuntime?.uptimeSeconds ?? 0)
              : dependencyReport
                ? `${dependencyReport.summary.ok}/${dependencyReport.summary.total}`
                : '—'}
          </p>
          <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] tabular-nums">
            {experienceMode === 'TECHNICAL'
              ? `${totalReconnects} reconnect · ${recentIssueCount} warn/err`
              : `${activeAutomationsCount} ${isId ? 'aturan aktif' : 'active rules'} · ${activeRuntime?.viewOnceCacheCount ?? 0} VO`}
          </p>
        </GlassCard>
      </div>

      {/* 3. Connection Center & 4. AI Intelligence Center */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <GlassCard className="lg:col-span-7 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--md-outline-variant)]">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Connection Center' : 'Connection Center'}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('connections')}
              className="text-xs font-medium text-[var(--md-primary)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isId ? 'Monitor Lengkap' : 'Full Monitor'}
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

        <GlassCard className="lg:col-span-5 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--md-outline-variant)]">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)] flex items-center gap-2">
              <Bot className="h-4 w-4 text-[var(--md-primary)]" />
              {isId ? 'AI Intelligence Center' : 'AI Intelligence Center'}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('ai')}
              className="text-xs font-medium text-[var(--md-primary)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isId ? 'Buka AI Studio' : 'Open AI Studio'}
            </button>
          </div>

          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <dt className="text-[var(--md-on-surface-muted)]">{isId ? 'Provider Aktif' : 'Active Provider'}</dt>
              <dd className="mt-0.5 font-semibold text-[var(--md-on-surface)] truncate">
                {aiActiveProvider ? aiActiveProvider.displayName : isId ? 'Belum terkonfigurasi' : 'Not configured'}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--md-on-surface-muted)]">{isId ? 'Mode Routing' : 'Routing Mode'}</dt>
              <dd className="mt-0.5 font-mono font-semibold text-[var(--md-on-surface)]">{aiRoutingMode}</dd>
            </div>
            <div>
              <dt className="text-[var(--md-on-surface-muted)]">{isId ? 'Katalog Provider' : 'Provider Catalog'}</dt>
              <dd className="mt-0.5 font-mono tabular-nums font-semibold text-[var(--md-on-surface)]">
                {aiOverview?.catalog.length ?? 13} · {aiProvidersConfigured} {isId ? 'disimpan' : 'configured'}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--md-on-surface-muted)]">{isId ? 'Permintaan Hari Ini' : 'Daily / Total Usage'}</dt>
              <dd className="mt-0.5 font-mono tabular-nums font-semibold text-[var(--md-on-surface)]">
                {aiOverview?.usageSummary.dailyRequests ?? 0} / {aiOverview?.usageSummary.totalRequests ?? 0} req · {formatCompactCount((aiOverview?.usageSummary.totalInputTokens ?? 0) + (aiOverview?.usageSummary.totalOutputTokens ?? 0))} tok
              </dd>
            </div>
          </dl>

          <div className="pt-3 border-t border-[var(--md-outline-variant)] space-y-2">
            <p className="text-[11px] font-medium text-[var(--md-on-surface-muted)]">
              {isId ? 'Kesiapan Multimodal (berdasarkan provider aktif)' : 'Multimodal Readiness (configured providers)'}
            </p>
            <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-xs font-mono">
              {multimodalSummary.map((m) => (
                <span
                  key={m.cap}
                  className={m.ready ? 'text-[var(--lg-success-text)] font-semibold' : 'text-[var(--md-on-surface-muted)]'}
                >
                  {m.ready ? '●' : '○'} {m.label}
                </span>
              ))}
            </div>
          </div>

          <div className="mt-auto pt-3 border-t border-[var(--md-outline-variant)] flex items-center justify-between gap-2 text-xs">
            <span className="text-[var(--md-on-surface-muted)] tabular-nums">
              {isId ? `Izin tertunda: ${pendingPermissions}` : `Pending permissions: ${pendingPermissions}`}
            </span>
            <GlassButton size="sm" variant="primary" icon={<Sparkles className="h-3.5 w-3.5" />} onClick={() => onNavigate('ai')}>
              {isId ? 'Kelola AI' : 'Configure AI'}
            </GlassButton>
          </div>
        </GlassCard>
      </div>

      {/* 5. Automation Center & 6. Activity Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <GlassCard className="lg:col-span-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--md-outline-variant)]">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Automation & Protection' : 'Automation & Protection'}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('automations')}
              className="text-xs font-medium text-[var(--md-primary)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isId ? 'Buka Studio' : 'Open Studio'}
            </button>
          </div>

          <dl className="divide-y divide-[var(--md-outline-variant)] text-xs flex-1">
            {[
              {
                label: isId ? 'Aturan IF/ELSE Aktif' : 'Active IF/ELSE Rules',
                value: String(activeAutomationsCount),
                mono: true,
              },
              {
                label: isId ? 'Auto-Save View Once' : 'View Once Auto-Save',
                value: activeConfig?.autoSaveViewOnce ? (isId ? 'Aktif' : 'Enabled') : isId ? 'Nonaktif' : 'Off',
                tone: activeConfig?.autoSaveViewOnce ? 'ok' : undefined,
              },
              {
                label: 'Anti-Delete',
                value: activeConfig?.antiDeleteMode ?? '—',
                mono: true,
              },
              {
                label: 'Anti-Edit',
                value: activeConfig?.antiEditEnabled ? (isId ? 'Aktif' : 'Enabled') : isId ? 'Nonaktif' : 'Off',
              },
              {
                label: 'Auto Download Status',
                value: (activeConfig?.autoDownloadStatus ?? true) ? (isId ? 'Aktif' : 'Enabled') : isId ? 'Nonaktif' : 'Off',
                tone: (activeConfig?.autoDownloadStatus ?? true) ? 'ok' : undefined,
              },
              {
                label: 'Auto Forward',
                value: (activeConfig?.autoForwardEnabled ?? true) ? (isId ? 'Aktif' : 'Enabled') : isId ? 'Nonaktif' : 'Off',
                tone: (activeConfig?.autoForwardEnabled ?? true) ? 'ok' : undefined,
              },
              {
                label: isId ? 'Kebijakan Read Receipt' : 'Read Receipt Policy',
                value: activeConfig?.readReceiptPolicy ?? 'never',
                mono: true,
                tone: (activeConfig?.readReceiptPolicy ?? 'never') === 'never' ? 'ok' : 'warn',
              },
              {
                label: isId ? 'Mode Akses Bot' : 'Bot Access Mode',
                value: activeConfig?.mode ?? 'private',
                mono: true,
              },
            ].map((row) => (
              <div key={row.label} className="py-2.5 flex items-center justify-between gap-2">
                <dt className="text-[var(--md-on-surface-muted)]">{row.label}</dt>
                <dd
                  className={`font-semibold ${row.mono ? 'font-mono tabular-nums' : ''} ${
                    row.tone === 'ok'
                      ? 'text-[var(--lg-success-text)]'
                      : row.tone === 'warn'
                        ? 'text-[var(--lg-warning-text)]'
                        : 'text-[var(--md-on-surface)]'
                  }`}
                >
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>

          <div className="pt-2 flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('protection')}
              className="text-[var(--md-primary)] font-medium hover:underline cursor-pointer"
            >
              {isId ? 'Status & Forwarding' : 'Status & Forwarding'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('vault')}
              className="text-[var(--md-primary)] font-medium hover:underline cursor-pointer"
            >
              {isId ? 'Personal Vault' : 'Personal Vault'}
            </button>
          </div>
        </GlassCard>

        <GlassCard className="lg:col-span-7 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--md-outline-variant)]">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Linimasa Aktivitas (Redacted)' : 'Activity Timeline (Redacted)'}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('logs')}
              className="text-xs font-medium text-[var(--md-primary)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isId ? 'Semua Log' : 'All Logs'}
            </button>
          </div>

          <div className="divide-y divide-[var(--md-outline-variant)] flex-1">
            {recentActivity.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--md-on-surface-muted)]">
                {isId
                  ? 'Belum ada event operasional tercatat pada sesi server ini. Isi pesan pribadi tidak pernah ditampilkan di sini.'
                  : 'No operational events recorded in this session yet. Private message bodies are never displayed here.'}
              </div>
            ) : (
              recentActivity.map((entry) => (
                <div key={entry.id} className="py-2.5 grid grid-cols-[64px_54px_1fr] items-baseline gap-2.5 text-xs">
                  <span className="font-mono tabular-nums text-[var(--md-on-surface-muted)]">{entry.time}</span>
                  <span
                    className={`font-mono font-semibold ${
                      entry.level === 'ERROR'
                        ? 'text-[var(--lg-error-text)]'
                        : entry.level === 'WARN'
                          ? 'text-[var(--lg-warning-text)]'
                          : entry.level === 'AI'
                            ? 'text-[var(--md-primary)]'
                            : 'text-[var(--md-on-surface-variant)]'
                    }`}
                  >
                    {entry.level}
                  </span>
                  <p className="text-[var(--md-on-surface-variant)] break-words leading-relaxed min-w-0">
                    {entry.message}
                  </p>
                </div>
              ))
            )}
          </div>
        </GlassCard>
      </div>

      {/* 7. Quick Action Center (8 real workspace shortcuts) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Quick Action Center' : 'Quick Action Center'}
          </h3>
          <span className="text-xs text-[var(--md-on-surface-muted)] font-mono tabular-nums">
            {quickActions.length} {isId ? 'pintasan' : 'shortcuts'}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {quickActions.map((item) => (
            <button
              key={item.route}
              type="button"
              onClick={() => onNavigate(item.route)}
              className="group text-left rounded-[18px] lg-surface p-4 hover:bg-[var(--lg-glass-bg-elevated)] transition-colors duration-150 cursor-pointer flex flex-col justify-between gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--md-secondary-container)] text-[var(--md-primary)]">
                  {item.icon}
                </span>
                <ArrowRight className="h-4 w-4 text-[var(--md-on-surface-muted)] transition-transform duration-150 group-hover:translate-x-0.5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[var(--md-on-surface)]">{item.title}</p>
                <p className="mt-0.5 text-xs text-[var(--md-on-surface-muted)] leading-relaxed">{item.desc}</p>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* 8. System Health & 9. Plugin Ecosystem Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <GlassCard className="lg:col-span-7 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--md-outline-variant)]">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)] flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[var(--md-primary)]" />
              {isId ? 'System Health' : 'System Health'}
            </h3>
            <span className="text-xs font-mono tabular-nums text-[var(--md-on-surface-muted)]">
              {capacity ? `RAM ${capacity.freeMemoryMb}/${capacity.totalMemoryMb} MB` : 'RAM —'}
            </span>
          </div>

          {coreDepsPreview.length === 0 ? (
            <p className="text-xs text-[var(--md-on-surface-muted)] py-4">
              {isId ? 'Memeriksa biner sistem dan dependensi runtime…' : 'Probing system binaries and runtime dependencies…'}
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 divide-y sm:divide-y-0 divide-[var(--md-outline-variant)] text-xs">
              {coreDepsPreview.map((dep) => (
                <div key={dep.id} className="py-2 flex items-center justify-between gap-2 border-b border-[var(--md-outline-variant)]">
                  <span className="font-medium text-[var(--md-on-surface)] truncate">{dep.name}</span>
                  <span
                    className={`font-mono whitespace-nowrap shrink-0 ${
                      dep.status === 'ok'
                        ? 'text-[var(--lg-success-text)] font-semibold'
                        : dep.required
                          ? 'text-[var(--lg-error-text)] font-semibold'
                          : 'text-[var(--lg-warning-text)]'
                    }`}
                  >
                    {dep.status === 'ok' ? 'OK' : dep.status.toUpperCase()}
                    {dep.version ? ` · ${dep.version.slice(0, 12)}` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="mt-auto pt-2 flex items-center justify-between text-xs text-[var(--md-on-surface-muted)]">
            <span className="tabular-nums">
              {dependencyReport
                ? dependencyReport.summary.overallHealthy
                  ? isId
                    ? `${requiredDeps.length} dependensi wajib siap`
                    : `${requiredDeps.length} required deps ready`
                  : `${dependencyReport.summary.missingRequired} ${isId ? 'wajib kurang' : 'required missing'}`
                : isId
                  ? 'Status belum tersedia'
                  : 'Status pending'}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('dependencies')}
              className="text-[var(--md-primary)] font-medium hover:underline cursor-pointer"
            >
              {isId ? 'Lihat Detail' : 'Inspect All'}
            </button>
          </div>
        </GlassCard>

        <GlassCard className="lg:col-span-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--md-outline-variant)]">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)] flex items-center gap-2">
              <Puzzle className="h-4 w-4 text-[var(--md-primary)]" />
              {isId ? 'Ekosistem Plugin' : 'Plugin Ecosystem'}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('plugins')}
              className="text-xs font-medium text-[var(--md-primary)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isId ? 'Kelola Plugin' : 'Manage'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-4 py-1">
            <div>
              <p className="text-xs text-[var(--md-on-surface-muted)]">{isId ? 'Plugin Terdaftar' : 'Loaded Plugins'}</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[var(--md-on-surface)]">
                {pluginCount ?? '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-[var(--md-on-surface-muted)]">{isId ? 'Perintah Unik' : 'Unique Commands'}</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-[var(--md-on-surface)]">
                {commandCount ?? '—'}
              </p>
            </div>
          </div>

          <p className="text-xs text-[var(--md-on-surface-variant)] leading-relaxed">
            {isId
              ? 'Semua plugin berjalan terisolasi dengan validasi manifest, batas izin ketat, dan digest integritas SHA-256.'
              : 'All plugins run isolated with manifest validation, strict permission boundaries, and SHA-256 integrity digests.'}
          </p>

          <div className="mt-auto pt-3 border-t border-[var(--md-outline-variant)] flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => onNavigate('parity')}
              className="text-[var(--md-primary)] font-medium hover:underline cursor-pointer"
            >
              {isId ? 'Audit Paritas Fitur' : 'Feature Parity Audit'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('commands')}
              className="inline-flex items-center gap-1 text-[var(--md-primary)] font-medium hover:underline cursor-pointer"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {isId ? 'Uji Perintah' : 'Test Commands'}
            </button>
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
