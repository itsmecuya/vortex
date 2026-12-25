/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  CalendarClock,
  ClipboardCheck,
  Cpu,
  Film,
  Home,
  Inbox,
  Info,
  LayoutDashboard,
  Lock,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  QrCode,
  ScrollText,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  Sun,
  Terminal,
  Users,
  Vault,
  Workflow,
  X,
} from 'lucide-react';
import {
  APP_IDENTITY,
  DEFAULT_BOT_CONFIG,
  type BotRuntimeConfig,
  type ExperienceMode,
  type NavRoute,
  type StickerCommandBinding,
} from './core/designTokens';
import {
  WA_AGENT_PREFS_KEY,
  getDefaultPreferences,
  loadWaAgentPreferences,
  saveWaAgentPreferences,
  type WaAgentPreferences,
} from './core/corePreferences';
import {
  ApiAuthError,
  clearSessionApiToken,
  fetchAuthorizedBlob,
  getAuthHeaders,
  getSessionApiToken,
  onApiUnauthorized,
  setSessionApiToken,
  vortexApi,
  type AccountWithRuntimeDto,
  type DependencyHealthReportDto,
  type RealPluginSummaryDto,
  type SystemCapacityDto,
} from './core/apiClient';
import { DashboardView } from './components/DashboardView';
import { AccountsView } from './components/AccountsView';
import { StudioInboxView } from './components/StudioInboxView';
import { PairingSessionView } from './components/PairingSessionView';
import { ConnectionMonitorView } from './components/ConnectionMonitorView';
import { CommandCenterView } from './components/CommandCenterView';
import { GroupManagementView } from './components/GroupManagementView';
import { ModerationSecurityView } from './components/ModerationSecurityView';
import { SchedulerView } from './components/SchedulerView';
import { DependencyHealthView } from './components/DependencyHealthView';
import { AiSandboxView } from './components/AiSandboxView';
import { PluginsView } from './components/PluginsView';
import { MediaPipelineView } from './components/MediaPipelineView';
import { AndroidRuntimeView } from './components/AndroidRuntimeView';
import { LogsView, type LogEntry, type LogLevel } from './components/LogsView';
import { SettingsView } from './components/SettingsView';
import { FeatureParityView } from './components/FeatureParityView';
import { AutomationStudioView } from './components/AutomationStudioView';
import { AutomationCenterView } from './components/AutomationCenterView';
import { PersonalVaultView } from './components/PersonalVaultView';
import { AboutView } from './components/AboutView';
import { WaAgentLogo } from './components/WaAgentLogo';
import { MobileQuickActionsSheet } from './components/MobileQuickActionsSheet';
import type { VortexBackupPayload } from './utils/vortexCore';

function mapServerLevel(lvl: string): LogLevel {
  if (lvl === 'WA' || lvl === 'AI' || lvl === 'WARN' || lvl === 'ERROR') return lvl;
  if (lvl === 'MEDIA') return 'FFMPEG';
  return 'INFO';
}

function shortConnectionLabel(state: string | undefined, isId: boolean): string {
  switch (state) {
    case 'CONNECTED':
      return isId ? 'WA Terhubung' : 'WA Connected';
    case 'CONNECTING':
    case 'INITIALIZING':
      return isId ? 'Menghubungkan…' : 'Connecting…';
    case 'RECONNECTING':
      return isId ? 'Menyambung ulang…' : 'Reconnecting…';
    case 'AWAITING_QR':
      return isId ? 'Menunggu QR' : 'Awaiting QR';
    case 'AWAITING_PAIRING_CODE':
      return isId ? 'Menunggu Pairing' : 'Awaiting Pairing';
    case 'LOGGED_OUT':
      return isId ? 'Logout' : 'Logged Out';
    case 'AUTH_INVALID':
      return isId ? 'Auth Tidak Valid' : 'Auth Invalid';
    case 'STOPPED':
    case 'DISCONNECTED':
      return isId ? 'Terputus' : 'Disconnected';
    default:
      return isId ? 'Belum Ada Akun' : 'No Account';
  }
}

export default function App() {
  const [state, setState] = useState<WaAgentPreferences>(loadWaAgentPreferences);
  const [route, setRoute] = useState<NavRoute>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [quickSheetOpen, setQuickSheetOpen] = useState(false);
  const [navSearch, setNavSearch] = useState('');
  const [exporting, setExporting] = useState(false);

  // Real backend state
  const [accounts, setAccounts] = useState<AccountWithRuntimeDto[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [capacity, setCapacity] = useState<SystemCapacityDto | null>(null);
  const [dependencyReport, setDependencyReport] = useState<DependencyHealthReportDto | null>(null);
  const [pluginCount, setPluginCount] = useState<number | null>(null);
  const [commandCount, setCommandCount] = useState<number | null>(null);
  const [realPlugins, setRealPlugins] = useState<RealPluginSummaryDto[]>([]);
  const [activeAutomationsCount, setActiveAutomationsCount] = useState<number>(0);
  const [explorerTab, setExplorerTab] = useState<'plugins' | 'parity'>('plugins');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [liveMessageTick, setLiveMessageTick] = useState(0);
  const [authConfigured, setAuthConfigured] = useState<boolean | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authChecking, setAuthChecking] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [authUnlocked, setAuthUnlocked] = useState(false);

  const isId = state.language === 'id';
  const collapsed = state.sidebarCollapsed;

  const lockConsole = useCallback((message?: string) => {
    clearSessionApiToken();
    setAuthUnlocked(false);
    setTokenInput('');
    setAccounts([]);
    setCapacity(null);
    setRealPlugins([]);
    setLogs([]);
    setSelectedAccountId(null);
    setAuthError(message ?? null);
  }, []);

  useEffect(() => {
    return onApiUnauthorized((code, message) => {
      if (code === 'AUTH_NOT_CONFIGURED') {
        setAuthConfigured(false);
      }
      lockConsole(
        code === 'AUTH_NOT_CONFIGURED'
          ? isId
            ? 'Token akses API belum diatur di environment server.'
            : 'API access token is not configured in server environment secrets.'
          : message || (isId ? 'Sesi akses berakhir atau token tidak valid.' : 'Session expired or token invalid.')
      );
    });
  }, [isId, lockConsole]);

  const appendLocalLog = useCallback((level: LogLevel, message: string) => {
    const time = new Date().toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setLogs((prev) => [
      { id: `l-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, time, level, message },
      ...prev.slice(0, 199),
    ]);
  }, []);

  const refreshBackendState = useCallback(async () => {
    try {
      const [accRes, logRes, statusRes] = await Promise.all([
        vortexApi.listAccounts(),
        vortexApi.listLogs({ limit: 150 }),
        vortexApi.systemStatus(),
      ]);
      setAccounts(accRes.accounts);
      setCapacity(accRes.capacity);
      setPluginCount(statusRes.pluginCount);
      setCommandCount(statusRes.commandCount);
      setSelectedAccountId((prev) =>
        prev && accRes.accounts.some((a) => a.id === prev) ? prev : accRes.accounts[0]?.id ?? null
      );
      setLogs(
        logRes.logs.map((l) => ({
          id: l.id,
          time: l.time,
          level: mapServerLevel(l.level),
          message: `[${l.component}${l.accountId ? `:${l.accountId}` : ''}] ${l.message}`,
        }))
      );
      setAuthError(null);
      setAuthUnlocked(true);
      void vortexApi
        .dependencyHealth(false)
        .then((rep) => setDependencyReport(rep))
        .catch(() => undefined);
    } catch (err) {
      if (err instanceof ApiAuthError || (err instanceof Error && err.message.toLowerCase().includes('unauthorized'))) {
        setAuthUnlocked(false);
      }
    }
  }, []);

  const handleUnlockSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const candidate = tokenInput.trim();
      if (!candidate) {
        setAuthError(isId ? 'Masukkan API Access Token.' : 'Enter your API Access Token.');
        return;
      }
      setAuthChecking(true);
      setAuthError(null);
      setSessionApiToken(candidate);
      try {
        await vortexApi.verifyToken();
        setTokenInput('');
        await refreshBackendState();
      } catch (err) {
        clearSessionApiToken();
        setAuthUnlocked(false);
        setAuthError(
          err instanceof ApiAuthError
            ? isId
              ? 'Token tidak valid atau ditolak server.'
              : 'Invalid token or rejected by server.'
            : isId
              ? 'Gagal menghubungi server autentikasi.'
              : 'Failed to reach authentication server.'
        );
      } finally {
        setAuthChecking(false);
      }
    },
    [isId, refreshBackendState, tokenInput]
  );

  useEffect(() => {
    void (async () => {
      try {
        const health = await vortexApi.health();
        setAuthConfigured(Boolean(health.authConfigured));
        if (!health.authConfigured) {
          clearSessionApiToken();
          setAuthUnlocked(false);
          return;
        }
        if (getSessionApiToken()) {
          try {
            await vortexApi.verifyToken();
            await refreshBackendState();
          } catch {
            clearSessionApiToken();
            setAuthUnlocked(false);
          }
        } else {
          setAuthUnlocked(false);
        }
      } catch {
        // Backend still starting
      }
    })();
  }, [refreshBackendState]);

  const selectedAccount = accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null;

  // Fetch per-account real plugin SHA-256 digests and active automation count
  useEffect(() => {
    if (!authUnlocked || !selectedAccount) {
      setRealPlugins([]);
      setActiveAutomationsCount(0);
      return;
    }
    const id = selectedAccount.id;
    void vortexApi
      .listPlugins(id)
      .then((res) => setRealPlugins(res.plugins))
      .catch(() => undefined);
    void vortexApi
      .listAutomations(id)
      .then((res) => setActiveAutomationsCount(res.rules.filter((r) => r.enabled).length))
      .catch(() => undefined);
  }, [authUnlocked, selectedAccount?.id, route]);

  // Real-time SSE subscription via fetch + Authorization Bearer header (never query param tokens)
  useEffect(() => {
    if (!authUnlocked) return;
    const controller = new AbortController();
    let stopped = false;

    const handleSseEvent = (eventType: string, rawData: string) => {
      if (eventType === 'snapshot' || eventType === 'accounts_changed') {
        void refreshBackendState();
        return;
      }
      if (eventType === 'message') {
        setLiveMessageTick((t) => t + 1);
        return;
      }
      if (eventType === 'log') {
        try {
          const entry = JSON.parse(rawData) as {
            id: string;
            time: string;
            level: string;
            component: string;
            accountId?: string;
            message: string;
          };
          setLogs((prev) => [
            {
              id: entry.id,
              time: entry.time,
              level: mapServerLevel(entry.level),
              message: `[${entry.component}${entry.accountId ? `:${entry.accountId}` : ''}] ${entry.message}`,
            },
            ...prev.slice(0, 199),
          ]);
        } catch {
          // ignore malformed event
        }
      }
    };

    const connectStream = async () => {
      try {
        const response = await fetch('/api/events', {
          headers: getAuthHeaders({ Accept: 'text/event-stream' }),
          signal: controller.signal,
        });
        if (response.status === 401) {
          lockConsole(isId ? 'Sesi berakhir atau token ditolak.' : 'Session expired or token rejected.');
          return;
        }
        if (!response.ok || !response.body) return;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!stopped) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            if (!frame || frame.startsWith(':')) continue;
            let evType = 'message';
            const dataLines: string[] = [];
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) evType = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (dataLines.length > 0) {
              handleSseEvent(evType, dataLines.join('\n'));
            }
          }
        }
      } catch {
        // stream aborted or disconnected
      }
    };

    void connectStream();
    return () => {
      stopped = true;
      controller.abort();
    };
  }, [authUnlocked, isId, lockConsole, refreshBackendState]);

  // Apply Material You seed, Light/Dark class, and blur scale to <html>
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-m3-seed', state.seed);
    root.setAttribute('lang', state.language);
    root.style.setProperty('--lg-blur-scale', String(state.blurScale));
    if (state.themeMode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [state.blurScale, state.language, state.seed, state.themeMode]);

  // Persist UI preferences only (no auth tokens or API keys)
  useEffect(() => {
    saveWaAgentPreferences(state);
  }, [state]);

  const handleStartAccount = async (accountId: string, resetCrashLock = false) => {
    await vortexApi.startAccount(accountId, resetCrashLock);
    await refreshBackendState();
  };

  const handleStopAccount = async (accountId: string) => {
    await vortexApi.stopAccount(accountId);
    await refreshBackendState();
  };

  const handleRestartAccount = async (accountId: string) => {
    await vortexApi.restartAccount(accountId);
    await refreshBackendState();
  };

  const handleReconnectAccount = async (accountId: string, force = false) => {
    await vortexApi.reconnectAccount(accountId, force);
    await refreshBackendState();
  };

  const handleTestConnection = async (accountId: string) => {
    const res = await vortexApi.testConnection(accountId);
    await refreshBackendState();
    return res;
  };

  const handleLogoutAccount = async (accountId: string) => {
    await vortexApi.logoutAccount(accountId);
    await refreshBackendState();
  };

  const handleRemoveAccount = async (accountId: string) => {
    await vortexApi.deleteAccount(accountId);
    await refreshBackendState();
  };

  const handleExportAndroid = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const blob = await fetchAuthorizedBlob('/api/android/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: state.config,
          enabledPlugins: state.enabledPlugins,
        }),
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'wa-agent-android-project.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      appendLocalLog('INFO', `Exported wa-agent-android-project.zip (${Math.round(blob.size / 1024)} KB).`);
    } catch (err) {
      appendLocalLog('ERROR', `Android ZIP export failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setExporting(false);
    }
  };

  const handleExportBackup = () => {
    const payload: VortexBackupPayload = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      language: state.language,
      themeMode: state.themeMode,
      seed: state.seed,
      blurScale: state.blurScale,
      config: state.config,
      enabledPlugins: state.enabledPlugins,
      stickerBinds: state.stickerBinds,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wa-agent-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    appendLocalLog('INFO', 'Exported WA AGENT preferences JSON (no secrets included).');
  };

  const handleImportBackup = (payload: VortexBackupPayload) => {
    setState((prev) => ({
      ...prev,
      language: payload.language ?? prev.language,
      themeMode: payload.themeMode ?? prev.themeMode,
      seed: payload.seed ?? prev.seed,
      blurScale: payload.blurScale ?? prev.blurScale,
      config: { ...DEFAULT_BOT_CONFIG, ...prev.config, ...payload.config },
      enabledPlugins: { ...prev.enabledPlugins, ...payload.enabledPlugins },
      stickerBinds: payload.stickerBinds.length > 0 ? payload.stickerBinds : prev.stickerBinds,
    }));
    appendLocalLog('INFO', `Restored preferences backup (${payload.exportedAt.slice(0, 10)}).`);
  };

  const updateConfig = (patch: Partial<BotRuntimeConfig>) => {
    setState((prev) => ({
      ...prev,
      config: { ...prev.config, ...patch },
    }));
    if (selectedAccount) {
      void vortexApi
        .updateAccount(selectedAccount.id, {
          config: {
            botName: patch.botName,
            ownerName: patch.ownerName,
            ownerNumber: patch.ownerNumber,
            prefix: patch.prefix,
            mode: patch.mode,
            aiName: patch.aiName,
            aiGroupMode: patch.aiGroupMode,
            stickerPack: patch.stickerPack,
            stickerAuthor: patch.stickerAuthor,
            autoSaveViewOnce: patch.autoSaveViewOnce,
            antiDeleteMode: patch.antiDeleteMode,
            antiEditEnabled: patch.antiEditEnabled,
            autoReadStatus: patch.autoReadStatus,
            autoLikeStatus: patch.autoLikeStatus,
            antiCallEnabled: patch.antiCallEnabled,
            reactionCommands: patch.reactionCommands,
            maxMb: patch.maxMb,
            maxSongMinutes: patch.maxSongMinutes,
            ttsLang: patch.ttsLang,
            timezone: patch.timezone,
            warnLimit: patch.warnLimit,
            sudoNumbers: patch.sudoNumbers,
            startupMessage: patch.startupMessage,
            saveEmojis: patch.saveEmojis,
          },
        })
        .catch(() => undefined);
    }
  };

  const navSections: Array<{
    titleId: string;
    titleEn: string;
    items: Array<{ id: NavRoute; labelId: string; labelEn: string; icon: React.ReactNode }>;
  }> = useMemo(
    () => [
      {
        titleId: 'Operasional',
        titleEn: 'Operations',
        items: [
          { id: 'dashboard', labelId: 'Beranda', labelEn: 'Dashboard', icon: <LayoutDashboard className="h-4 w-4" /> },
          { id: 'accounts', labelId: 'Multi-Akun WhatsApp', labelEn: 'Multi-Account', icon: <Users className="h-4 w-4" /> },
          { id: 'pairing', labelId: 'Pairing & Sesi', labelEn: 'Pairing & Session', icon: <QrCode className="h-4 w-4" /> },
          { id: 'connections', labelId: 'Monitor Koneksi', labelEn: 'Connection Monitor', icon: <Activity className="h-4 w-4" /> },
        ],
      },
      {
        titleId: 'Otomasi & Pesan',
        titleEn: 'Automation & Messaging',
        items: [
          { id: 'inbox', labelId: 'Studio Inbox', labelEn: 'Studio Inbox', icon: <Inbox className="h-4 w-4" /> },
          { id: 'automations', labelId: 'Automation Studio', labelEn: 'Automation Studio', icon: <Workflow className="h-4 w-4" /> },
          { id: 'protection', labelId: 'Status, List & Kontak', labelEn: 'Status, Lists & Contacts', icon: <ShieldCheck className="h-4 w-4" /> },
          { id: 'vault', labelId: 'Personal Vault', labelEn: 'Personal Vault', icon: <Vault className="h-4 w-4" /> },
          { id: 'commands', labelId: 'Command Center', labelEn: 'Command Center', icon: <Terminal className="h-4 w-4" /> },
          { id: 'plugins', labelId: 'Plugin & Paritas', labelEn: 'Plugins & Parity', icon: <Puzzle className="h-4 w-4" /> },
          { id: 'groups', labelId: 'Manajemen Grup', labelEn: 'Group Management', icon: <Shield className="h-4 w-4" /> },
          { id: 'moderation', labelId: 'Moderasi & Keamanan', labelEn: 'Moderation & Security', icon: <ShieldCheck className="h-4 w-4" /> },
          { id: 'media', labelId: 'Media & Downloader', labelEn: 'Media & Downloader', icon: <Film className="h-4 w-4" /> },
          { id: 'scheduler', labelId: 'Pengingat', labelEn: 'Reminders', icon: <CalendarClock className="h-4 w-4" /> },
          { id: 'ai', labelId: 'Konfigurasi AI', labelEn: 'AI Config', icon: <Bot className="h-4 w-4" /> },
        ],
      },
      {
        titleId: 'Sistem',
        titleEn: 'System',
        items: [
          { id: 'logs', labelId: 'Log & Diagnostik', labelEn: 'Logs & Diagnostics', icon: <ScrollText className="h-4 w-4" /> },
          { id: 'dependencies', labelId: 'Dependensi & Runtime', labelEn: 'Dependencies', icon: <Cpu className="h-4 w-4" /> },
          { id: 'android', labelId: 'Proyek Android', labelEn: 'Android Project', icon: <Smartphone className="h-4 w-4" /> },
          { id: 'settings', labelId: 'Setelan', labelEn: 'Settings', icon: <Settings className="h-4 w-4" /> },
          { id: 'about', labelId: 'Tentang WA AGENT', labelEn: 'About WA AGENT', icon: <Info className="h-4 w-4" /> },
        ],
      },
    ],
    []
  );

  const filteredNavSections = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    if (!q) return navSections;
    return navSections
      .map((section) => ({
        ...section,
        items: section.items.filter((item) =>
          (isId ? item.labelId : item.labelEn).toLowerCase().includes(q)
        ),
      }))
      .filter((section) => section.items.length > 0);
  }, [isId, navSearch, navSections]);

  const allNavItems = navSections.flatMap((s) => s.items);
  const activeNav = allNavItems.find((n) => n.id === route) ?? {
    id: route,
    labelId: route === 'parity' ? 'Audit Paritas' : 'Beranda',
    labelEn: route === 'parity' ? 'Parity Audit' : 'Dashboard',
    icon: <LayoutDashboard className="h-4 w-4" />,
  };

  const selectRoute = (next: NavRoute) => {
    if (next === 'parity') {
      setExplorerTab('parity');
      setRoute('plugins');
    } else {
      setRoute(next);
    }
    setMobileMenuOpen(false);
  };

  const handleExperienceModeChange = (experienceMode: ExperienceMode) => {
    setState((prev) => ({ ...prev, experienceMode }));
  };

  const connLabel = shortConnectionLabel(selectedAccount?.runtime.state, isId);
  const connColorClass =
    selectedAccount?.runtime.state === 'CONNECTED'
      ? 'text-[var(--lg-success-text)]'
      : selectedAccount?.runtime.state === 'AWAITING_QR' ||
          selectedAccount?.runtime.state === 'AWAITING_PAIRING_CODE' ||
          selectedAccount?.runtime.state === 'RECONNECTING' ||
          selectedAccount?.runtime.state === 'CONNECTING'
        ? 'text-[var(--lg-warning-text)]'
        : 'text-[var(--md-on-surface-muted)]';

  if (!authUnlocked) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="lg-surface-elevated rounded-3xl p-8 max-w-md w-full space-y-4">
          <div className="flex items-center gap-3">
            <Lock className="h-5 w-5 text-[var(--md-primary)]" />
            <h1 className="text-lg font-bold text-[var(--md-on-surface)]">
              {isId ? `Akses API ${APP_IDENTITY.appName} Dilindungi` : `${APP_IDENTITY.appName} API Protected`}
            </h1>
          </div>
          {authConfigured === false ? (
            <div className="space-y-3">
              <p className="text-sm text-[var(--lg-warning-text)] font-medium">
                {isId
                  ? 'API dikunci: VORTEX_API_TOKEN belum dikonfigurasi pada environment server.'
                  : 'API locked: VORTEX_API_TOKEN is not configured in server environment secrets.'}
              </p>
              <p className="text-xs text-[var(--md-on-surface-muted)] leading-relaxed">
                {isId
                  ? 'Tambahkan variabel environment VORTEX_API_TOKEN melalui Settings → Secrets di server, lalu muat ulang halaman ini. WA AGENT tidak pernah membuat token palsu atau membuka API tanpa autentikasi.'
                  : 'Configure the VORTEX_API_TOKEN environment variable in Settings → Secrets on the server, then reload this page. WA AGENT never generates fake tokens or exposes APIs without authentication.'}
              </p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full h-10 rounded-xl bg-[var(--md-secondary-container)] text-[var(--md-primary)] text-sm font-semibold cursor-pointer"
              >
                {isId ? 'Periksa Ulang Status Server' : 'Recheck Server Status'}
              </button>
            </div>
          ) : (
            <>
              <p className="text-sm text-[var(--md-on-surface-muted)]">
                {isId
                  ? 'Masukkan API Access Token yang dikonfigurasi di server. Token hanya disimpan di sessionStorage tab ini dan dikirim melalui header Authorization.'
                  : 'Enter the configured server API Access Token. It is stored only in this tab’s sessionStorage and sent via the Authorization header.'}
              </p>
              {authError && (
                <p role="alert" className="text-xs font-medium text-[var(--lg-error-text)]">
                  {authError}
                </p>
              )}
              <form onSubmit={(e) => void handleUnlockSubmit(e)} className="space-y-3">
                <input
                  type="password"
                  autoComplete="off"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="API Access Token"
                  disabled={authChecking}
                  className="w-full h-11 px-4 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-sm text-[var(--md-on-surface)]"
                />
                <button
                  type="submit"
                  disabled={authChecking}
                  className="w-full h-11 rounded-xl bg-[var(--md-primary)] text-[var(--md-on-primary)] text-sm font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {authChecking
                    ? isId
                      ? 'Memverifikasi…'
                      : 'Verifying…'
                    : isId
                      ? 'Buka Studio'
                      : 'Unlock Studio'}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg-nav-glass border-r transition-all duration-200 ${
          collapsed ? 'lg:w-[72px]' : 'lg:w-64'
        }`}
      >
        <div
          className={`flex items-center border-b border-[var(--md-outline-variant)] h-16 ${
            collapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <WaAgentLogo size={34} className="shrink-0" />
            {!collapsed && (
              <div className="min-w-0">
                <p className="text-sm font-bold text-[var(--md-on-surface)] truncate font-display">
                  {APP_IDENTITY.appName}
                </p>
                <p className="text-[11px] font-mono text-[var(--md-on-surface-muted)] truncate">
                  {APP_IDENTITY.packageId}
                </p>
              </div>
            )}
          </div>
          {!collapsed && (
            <button
              type="button"
              onClick={() => setState((prev) => ({ ...prev, sidebarCollapsed: true }))}
              aria-label={isId ? 'Ciutkan sidebar' : 'Collapse sidebar'}
              className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:bg-[var(--md-surface-container)] hover:text-[var(--md-on-surface)] cursor-pointer"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>

        {collapsed ? (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setState((prev) => ({ ...prev, sidebarCollapsed: false }))}
              aria-label={isId ? 'Perluas sidebar' : 'Expand sidebar'}
              className="p-2 rounded-lg text-[var(--md-on-surface-muted)] hover:bg-[var(--md-surface-container)] hover:text-[var(--md-on-surface)] cursor-pointer"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="px-3 pt-3">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[var(--md-on-surface-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={navSearch}
                onChange={(e) => setNavSearch(e.target.value)}
                placeholder={isId ? 'Cari menu…' : 'Search menu…'}
                aria-label={isId ? 'Cari menu navigasi' : 'Search navigation menu'}
                className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
              />
            </div>
          </div>
        )}

        <nav className="flex-1 p-2.5 space-y-3.5 overflow-y-auto" aria-label="Main navigation">
          {filteredNavSections.map((section) => (
            <div key={section.titleEn} className="space-y-0.5">
              {!collapsed && (
                <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--md-on-surface-muted)]">
                  {isId ? section.titleId : section.titleEn}
                </p>
              )}
              {section.items.map((item) => {
                const active = item.id === route;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={collapsed ? (isId ? item.labelId : item.labelEn) : undefined}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => selectRoute(item.id)}
                    className={`w-full flex items-center rounded-xl text-[13px] font-medium transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)] ${
                      collapsed ? 'justify-center p-2.5' : 'gap-2.5 px-2.5 py-2'
                    } ${
                      active
                        ? 'bg-[var(--md-secondary-container)] text-[var(--md-primary)] font-semibold'
                        : 'text-[var(--md-on-surface-variant)] hover:bg-[var(--md-surface-container-low)] hover:text-[var(--md-on-surface)]'
                    }`}
                  >
                    <span className="shrink-0" aria-hidden="true">
                      {item.icon}
                    </span>
                    {!collapsed && <span className="truncate">{isId ? item.labelId : item.labelEn}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-[var(--md-outline-variant)] space-y-2">
          {!collapsed && (
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)]">
              {(['BEGINNER', 'TECHNICAL'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => handleExperienceModeChange(mode)}
                  className={`py-1 text-[11px] font-medium rounded-md cursor-pointer transition-colors ${
                    state.experienceMode === mode
                      ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                      : 'text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
                  }`}
                >
                  {mode === 'BEGINNER' ? (isId ? 'Pemula' : 'Simple') : isId ? 'Teknis' : 'Tech'}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => lockConsole()}
            title={collapsed ? (isId ? 'Kunci Studio' : 'Lock Studio') : undefined}
            className={`w-full flex items-center rounded-xl text-xs font-medium text-[var(--md-on-surface-variant)] hover:bg-[var(--md-surface-container-low)] hover:text-[var(--lg-error-text)] transition-colors cursor-pointer ${
              collapsed ? 'justify-center p-2' : 'gap-2 px-2.5 py-1.5'
            }`}
          >
            <Lock className="h-3.5 w-3.5 shrink-0" />
            {!collapsed && <span>{isId ? 'Kunci Studio' : 'Lock Studio'}</span>}
          </button>
          <p className={`text-[11px] font-mono tabular-nums text-[var(--md-on-surface-muted)] ${collapsed ? 'text-center' : ''}`}>
            {collapsed
              ? `v${APP_IDENTITY.versionName}`
              : `v${APP_IDENTITY.versionName} · ${accounts.length} ${isId ? 'akun' : 'acc'}`}
          </p>
          {!collapsed && (
            <p className="text-[10px] font-semibold tracking-wide text-[var(--md-on-surface-muted)] truncate">
              {APP_IDENTITY.developer}
            </p>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full lg-surface-elevated border-r flex flex-col">
            <div className="p-4 flex items-center justify-between border-b border-[var(--md-outline-variant)]">
              <div className="flex items-center gap-2.5">
                <WaAgentLogo size={32} />
                <div>
                  <span className="block text-sm font-bold text-[var(--md-on-surface)] font-display">
                    {APP_IDENTITY.appName}
                  </span>
                  <span className="block text-[10px] font-mono text-[var(--md-on-surface-muted)]">
                    {APP_IDENTITY.packageId}
                  </span>
                </div>
              </div>
              <button
                type="button"
                aria-label={isId ? 'Tutup menu' : 'Close menu'}
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-xl text-[var(--md-on-surface-variant)] hover:bg-[var(--md-secondary-container)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-4 overflow-y-auto" aria-label="Mobile navigation">
              {navSections.map((section) => (
                <div key={section.titleEn} className="space-y-0.5">
                  <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--md-on-surface-muted)]">
                    {isId ? section.titleId : section.titleEn}
                  </p>
                  {section.items.map((item) => {
                    const active = item.id === route;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => selectRoute(item.id)}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--md-secondary-container)] text-[var(--md-primary)] font-semibold'
                            : 'text-[var(--md-on-surface-variant)] hover:bg-[var(--md-surface-container-low)]'
                        }`}
                      >
                        {item.icon}
                        <span>{isId ? item.labelId : item.labelEn}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className={`flex-1 flex flex-col min-w-0 transition-all duration-200 ${collapsed ? 'lg:pl-[72px]' : 'lg:pl-64'}`}>
        <header className="sticky top-0 z-20 lg-nav-glass border-b px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label={isId ? 'Buka menu navigasi' : 'Open navigation menu'}
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-xl text-[var(--md-on-surface)] hover:bg-[var(--md-secondary-container)] cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-[var(--md-on-surface)] whitespace-nowrap truncate">
                {isId ? activeNav.labelId : activeNav.labelEn}
              </h1>
              <p className={`text-[11px] font-medium truncate sm:hidden ${connColorClass}`}>{connLabel}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className={`hidden sm:inline-block text-xs font-medium pr-1 ${connColorClass}`}>
              {connLabel}
            </span>

            <button
              type="button"
              onClick={() =>
                setState((prev) => ({
                  ...prev,
                  language: prev.language === 'id' ? 'en' : 'id',
                }))
              }
              className="h-9 px-2.5 rounded-xl text-xs font-semibold text-[var(--md-on-surface-variant)] hover:bg-[var(--md-secondary-container)] hover:text-[var(--md-on-surface)] transition-colors cursor-pointer"
            >
              {state.language.toUpperCase()}
            </button>

            <button
              type="button"
              onClick={() =>
                setState((prev) => ({
                  ...prev,
                  themeMode: prev.themeMode === 'light' ? 'dark' : 'light',
                }))
              }
              aria-label={state.themeMode === 'light' ? 'Dark mode' : 'Light mode'}
              className="h-9 w-9 inline-flex items-center justify-center rounded-xl text-[var(--md-on-surface-variant)] hover:bg-[var(--md-secondary-container)] hover:text-[var(--md-on-surface)] transition-colors cursor-pointer"
            >
              {state.themeMode === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-8">
          {route === 'dashboard' && (
            <DashboardView
              language={state.language}
              experienceMode={state.experienceMode}
              accounts={accounts}
              selectedAccount={selectedAccount}
              capacity={capacity}
              dependencyReport={dependencyReport}
              pluginCount={pluginCount}
              commandCount={commandCount}
              activeAutomationsCount={activeAutomationsCount}
              logs={logs}
              onSelectAccount={setSelectedAccountId}
              onStartAccount={handleStartAccount}
              onStopAccount={handleStopAccount}
              onRestartAccount={handleRestartAccount}
              onReconnectAccount={handleReconnectAccount}
              onTestConnection={handleTestConnection}
              onLogoutAccount={handleLogoutAccount}
              onRemoveAccount={handleRemoveAccount}
              onNavigate={selectRoute}
            />
          )}

          {route === 'accounts' && (
            <AccountsView
              language={state.language}
              accounts={accounts}
              selectedAccountId={selectedAccountId}
              capacity={capacity}
              onSelectAccount={setSelectedAccountId}
              onRefresh={refreshBackendState}
              onNavigateInbox={() => selectRoute('inbox')}
              onNavigatePairing={() => selectRoute('pairing')}
            />
          )}

          {route === 'connections' && (
            <ConnectionMonitorView
              language={state.language}
              accounts={accounts}
              selectedAccountId={selectedAccountId}
              onSelectAccount={setSelectedAccountId}
              onStartAccount={handleStartAccount}
              onStopAccount={handleStopAccount}
              onRestartAccount={handleRestartAccount}
              onReconnectAccount={handleReconnectAccount}
              onTestConnection={handleTestConnection}
            />
          )}

          {route === 'inbox' && (
            <StudioInboxView
              language={state.language}
              accounts={accounts}
              selectedAccountId={selectedAccountId}
              onSelectAccount={setSelectedAccountId}
              liveMessageTick={liveMessageTick}
            />
          )}

          {route === 'automations' && (
            <AutomationStudioView
              language={state.language}
              experienceMode={state.experienceMode}
              activeAccount={selectedAccount}
              onRefreshAccounts={() => void refreshBackendState()}
            />
          )}

          {route === 'protection' && (
            <AutomationCenterView
              language={state.language}
              accounts={accounts}
              selectedAccountId={selectedAccountId}
              onSelectAccount={setSelectedAccountId}
              onRefreshAccounts={refreshBackendState}
            />
          )}

          {route === 'vault' && (
            <PersonalVaultView
              language={state.language}
              activeAccount={selectedAccount}
            />
          )}

          {route === 'commands' && (
            <CommandCenterView
              language={state.language}
              accounts={accounts}
              selectedAccountId={selectedAccountId}
              onSelectAccount={setSelectedAccountId}
            />
          )}

          {route === 'pairing' && (
            <PairingSessionView
              language={state.language}
              accounts={accounts}
              selectedAccountId={selectedAccountId}
              onSelectAccount={setSelectedAccountId}
              onRefresh={refreshBackendState}
              onNavigateAccounts={() => selectRoute('accounts')}
            />
          )}

          {route === 'plugins' && (
            <div className="space-y-5">
              <div className="flex items-center gap-2 border-b border-[var(--md-outline-variant)] pb-3">
                <button
                  type="button"
                  onClick={() => setExplorerTab('plugins')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                    explorerTab === 'plugins'
                      ? 'bg-[var(--md-secondary-container)] text-[var(--md-primary)]'
                      : 'text-[var(--md-on-surface-variant)] hover:bg-[var(--md-surface-container-low)]'
                  }`}
                >
                  <Puzzle className="h-3.5 w-3.5" />
                  {isId ? 'Plugin & Perintah' : 'Plugins & Commands'}
                </button>
                <button
                  type="button"
                  onClick={() => setExplorerTab('parity')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                    explorerTab === 'parity'
                      ? 'bg-[var(--md-secondary-container)] text-[var(--md-primary)]'
                      : 'text-[var(--md-on-surface-variant)] hover:bg-[var(--md-surface-container-low)]'
                  }`}
                >
                  <ClipboardCheck className="h-3.5 w-3.5" />
                  {isId ? 'Audit Paritas 166 Fitur' : '166-Feature Parity Audit'}
                </button>
              </div>

              {explorerTab === 'parity' ? (
                <FeatureParityView
                  language={state.language}
                  onLog={(level, msg) => appendLocalLog(level, msg)}
                />
              ) : (
                <PluginsView
                  language={state.language}
                  config={state.config}
                  enabledPlugins={state.enabledPlugins}
                  stickerBinds={state.stickerBinds}
                  realPlugins={realPlugins}
                  onTogglePlugin={(pluginId) => {
                    setState((prev) => {
                      const nextVal = !(prev.enabledPlugins[pluginId] ?? true);
                      if (selectedAccount) {
                        void vortexApi.setPluginEnabled(selectedAccount.id, pluginId, nextVal).catch(() => undefined);
                      }
                      return {
                        ...prev,
                        enabledPlugins: { ...prev.enabledPlugins, [pluginId]: nextVal },
                      };
                    });
                  }}
                  onUpdateConfig={updateConfig}
                  onAddStickerBind={(label, command) => {
                    const next: StickerCommandBinding = {
                      id: `sb-${Date.now()}`,
                      stickerHash: 'pending-upload',
                      label,
                      command,
                      createdAt: new Date().toISOString().slice(0, 10),
                    };
                    setState((prev) => ({ ...prev, stickerBinds: [next, ...prev.stickerBinds] }));
                  }}
                  onRemoveStickerBind={(id) => {
                    setState((prev) => ({
                      ...prev,
                      stickerBinds: prev.stickerBinds.filter((b) => b.id !== id),
                    }));
                  }}
                />
              )}
            </div>
          )}

          {route === 'groups' && (
            <GroupManagementView
              language={state.language}
              accounts={accounts}
              selectedAccountId={selectedAccountId}
              onSelectAccount={setSelectedAccountId}
            />
          )}

          {route === 'moderation' && (
            <ModerationSecurityView
              language={state.language}
              accounts={accounts}
              selectedAccountId={selectedAccountId}
              onSelectAccount={setSelectedAccountId}
              onRefresh={refreshBackendState}
            />
          )}

          {route === 'scheduler' && (
            <SchedulerView
              language={state.language}
              accounts={accounts}
              selectedAccountId={selectedAccountId}
              onSelectAccount={setSelectedAccountId}
              onRefresh={refreshBackendState}
            />
          )}

          {route === 'dependencies' && (
            <DependencyHealthView
              language={state.language}
              report={dependencyReport}
              onReportChange={setDependencyReport}
            />
          )}

          {route === 'ai' && (
            <AiSandboxView
              language={state.language}
              config={state.config}
              enabledPlugins={state.enabledPlugins}
              stickerBinds={state.stickerBinds}
              onLog={(level, msg) => appendLocalLog(level, msg)}
            />
          )}

          {route === 'media' && (
            <MediaPipelineView
              language={state.language}
              config={state.config}
              onUpdateConfig={updateConfig}
              onLog={(level, msg) => appendLocalLog(level, msg)}
            />
          )}

          {route === 'android' && (
            <AndroidRuntimeView
              language={state.language}
              config={state.config}
              enabledPlugins={state.enabledPlugins}
              stickerBinds={state.stickerBinds}
              onExportAndroid={handleExportAndroid}
              exporting={exporting}
              onLog={(level, msg) => appendLocalLog(level, msg)}
            />
          )}

          {route === 'logs' && (
            <LogsView
              language={state.language}
              logs={logs}
              onClearLogs={() => {
                void vortexApi.clearLogs().catch(() => undefined);
                setLogs([]);
              }}
            />
          )}

          {route === 'settings' && (
            <SettingsView
              language={state.language}
              themeMode={state.themeMode}
              seed={state.seed}
              blurScale={state.blurScale}
              experienceMode={state.experienceMode}
              config={state.config}
              activeAccount={selectedAccount}
              onChangeLanguage={(language) => setState((prev) => ({ ...prev, language }))}
              onChangeThemeMode={(themeMode) => setState((prev) => ({ ...prev, themeMode }))}
              onChangeSeed={(seed) => setState((prev) => ({ ...prev, seed }))}
              onChangeBlurScale={(blurScale) => setState((prev) => ({ ...prev, blurScale }))}
              onChangeExperienceMode={handleExperienceModeChange}
              onUpdateConfig={updateConfig}
              onRefreshAccounts={() => void refreshBackendState()}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
              onResetDefaults={() => {
                window.localStorage.removeItem(WA_AGENT_PREFS_KEY);
                setState(getDefaultPreferences());
              }}
            />
          )}

          {route === 'about' && <AboutView language={state.language} />}
        </main>
      </div>

      {/* Mobile Floating Bottom Navigation */}
      <nav
        aria-label={isId ? 'Navigasi bawah seluler' : 'Mobile bottom navigation'}
        className="fixed bottom-3 left-3 right-3 z-30 lg:hidden lg-surface-elevated rounded-2xl border border-[var(--lg-glass-border-strong)] px-1.5 py-1.5 grid grid-cols-5 gap-1 shadow-lg"
      >
        {[
          { id: 'dashboard' as NavRoute, label: 'Home', icon: <Home className="h-4 w-4" /> },
          { id: 'accounts' as NavRoute, label: 'Bots', icon: <Bot className="h-4 w-4" /> },
          { id: 'pairing' as NavRoute, label: 'Pair', icon: <QrCode className="h-4 w-4" /> },
          { id: 'logs' as NavRoute, label: 'Log', icon: <ScrollText className="h-4 w-4" /> },
        ].map((item) => {
          const active = route === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectRoute(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-medium cursor-pointer transition-colors ${
                active
                  ? 'bg-[var(--md-secondary-container)] text-[var(--md-primary)] font-semibold'
                  : 'text-[var(--md-on-surface-variant)]'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setQuickSheetOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-medium text-[var(--md-on-surface-variant)] hover:bg-[var(--md-surface-container-low)] cursor-pointer"
        >
          <Menu className="h-4 w-4" />
          <span>Menu</span>
        </button>
      </nav>

      <MobileQuickActionsSheet
        open={quickSheetOpen}
        language={state.language}
        themeMode={state.themeMode}
        seed={state.seed}
        experienceMode={state.experienceMode}
        connectionLabel={connLabel}
        onClose={() => setQuickSheetOpen(false)}
        onNavigate={selectRoute}
        onToggleTheme={() =>
          setState((prev) => ({ ...prev, themeMode: prev.themeMode === 'light' ? 'dark' : 'light' }))
        }
        onChangeSeed={(seed) => setState((prev) => ({ ...prev, seed }))}
        onChangeExperienceMode={handleExperienceModeChange}
      />
    </div>
  );
}
