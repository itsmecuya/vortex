/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  CalendarClock,
  ClipboardCheck,
  Cpu,
  Film,
  Inbox,
  LayoutDashboard,
  Lock,
  Menu,
  Moon,
  Puzzle,
  QrCode,
  ScrollText,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  Sun,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import {
  DEFAULT_BOT_CONFIG,
  DEFAULT_STICKER_BINDS,
  GENERATED_ASSETS,
  type BotRuntimeConfig,
  type Language,
  type MaterialYouSeedId,
  type NavRoute,
  type StickerCommandBinding,
  type ThemeMode,
} from './core/designTokens';
import {
  setSessionApiToken,
  vortexApi,
  withApiTokenQuery,
  type AccountWithRuntimeDto,
  type DependencyHealthReportDto,
  type SystemCapacityDto,
} from './core/apiClient';
import { VORTEX_PLUGINS } from './core/vortexCatalog';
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
import type { VortexBackupPayload } from './utils/vortexCore';

const STORAGE_KEY = 'vortex_core_prefs_v2';

interface PersistedPrefs {
  language: Language;
  themeMode: ThemeMode;
  seed: MaterialYouSeedId;
  blurScale: number;
  config: BotRuntimeConfig;
  enabledPlugins: Record<string, boolean>;
  stickerBinds: StickerCommandBinding[];
}

function loadInitialPrefs(): PersistedPrefs {
  const defaultPlugins: Record<string, boolean> = {};
  for (const p of VORTEX_PLUGINS) {
    defaultPlugins[p.id] = p.enabledByDefault;
  }

  const fallback: PersistedPrefs = {
    language: 'id',
    themeMode: 'light',
    seed: 'lavender',
    blurScale: 1,
    config: DEFAULT_BOT_CONFIG,
    enabledPlugins: defaultPlugins,
    stickerBinds: DEFAULT_STICKER_BINDS,
  };

  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedPrefs>;
    return {
      ...fallback,
      ...parsed,
      config: { ...DEFAULT_BOT_CONFIG, ...(parsed.config ?? {}) },
      enabledPlugins: { ...defaultPlugins, ...(parsed.enabledPlugins ?? {}) },
      stickerBinds: Array.isArray(parsed.stickerBinds) ? parsed.stickerBinds : DEFAULT_STICKER_BINDS,
    };
  } catch {
    return fallback;
  }
}

function mapServerLevel(lvl: string): LogLevel {
  if (lvl === 'WA' || lvl === 'AI' || lvl === 'WARN' || lvl === 'ERROR') return lvl;
  if (lvl === 'MEDIA') return 'FFMPEG';
  return 'INFO';
}

export default function App() {
  const [state, setState] = useState<PersistedPrefs>(loadInitialPrefs);
  const [route, setRoute] = useState<NavRoute>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Real backend state
  const [accounts, setAccounts] = useState<AccountWithRuntimeDto[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [capacity, setCapacity] = useState<SystemCapacityDto | null>(null);
  const [dependencyReport, setDependencyReport] = useState<DependencyHealthReportDto | null>(null);
  const [pluginCount, setPluginCount] = useState<number | null>(null);
  const [commandCount, setCommandCount] = useState<number | null>(null);
  const [explorerTab, setExplorerTab] = useState<'plugins' | 'parity'>('plugins');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [liveMessageTick, setLiveMessageTick] = useState(0);
  const [authRequired, setAuthRequired] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [authUnlocked, setAuthUnlocked] = useState(true);

  const isId = state.language === 'id';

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
      setAuthUnlocked(true);
      void vortexApi
        .dependencyHealth(false)
        .then((rep) => setDependencyReport(rep))
        .catch(() => undefined);
    } catch (err) {
      if (err instanceof Error && err.message.toLowerCase().includes('unauthorized')) {
        setAuthRequired(true);
        setAuthUnlocked(false);
      }
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const health = await vortexApi.health();
        setAuthRequired(health.authRequired);
        if (!health.authRequired) {
          await refreshBackendState();
        } else {
          setAuthUnlocked(false);
        }
      } catch {
        // Backend still starting
      }
    })();
  }, [refreshBackendState]);

  // Real-time SSE subscription for account snapshots, incoming messages, and redacted logs
  useEffect(() => {
    if (!authUnlocked) return;
    const source = new EventSource(withApiTokenQuery('/api/events'));

    source.addEventListener('snapshot', () => {
      void refreshBackendState();
    });
    source.addEventListener('accounts_changed', () => {
      void refreshBackendState();
    });
    source.addEventListener('message', () => {
      setLiveMessageTick((t) => t + 1);
    });
    source.addEventListener('log', (ev) => {
      try {
        const entry = JSON.parse((ev as MessageEvent<string>).data) as {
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
    });

    return () => {
      source.close();
    };
  }, [authUnlocked, refreshBackendState]);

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
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota errors
    }
  }, [state]);

  const selectedAccount = accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null;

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
      const response = await fetch(withApiTokenQuery('/api/android/export'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: state.config,
          enabledPlugins: state.enabledPlugins,
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'vortex-android-project.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      appendLocalLog('INFO', `Exported vortex-android-project.zip (${Math.round(blob.size / 1024)} KB).`);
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
    a.download = `vortex-core-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    appendLocalLog('INFO', 'Exported Vortex Core preferences JSON (no secrets included).');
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
  }> = [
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
      titleId: 'Pesan & Fitur',
      titleEn: 'Messaging & Features',
      items: [
        { id: 'inbox', labelId: 'Studio Inbox', labelEn: 'Studio Inbox', icon: <Inbox className="h-4 w-4" /> },
        { id: 'commands', labelId: 'Command Center', labelEn: 'Command Center', icon: <Terminal className="h-4 w-4" /> },
        { id: 'plugins', labelId: 'Plugin & Paritas', labelEn: 'Plugins & Parity', icon: <Puzzle className="h-4 w-4" /> },
        { id: 'groups', labelId: 'Manajemen Grup', labelEn: 'Group Management', icon: <Shield className="h-4 w-4" /> },
        { id: 'moderation', labelId: 'Moderasi & Keamanan', labelEn: 'Moderation & Security', icon: <ShieldCheck className="h-4 w-4" /> },
        { id: 'media', labelId: 'Media & Downloader', labelEn: 'Media & Downloader', icon: <Film className="h-4 w-4" /> },
        { id: 'scheduler', labelId: 'Jadwal & Otomasi', labelEn: 'Scheduler', icon: <CalendarClock className="h-4 w-4" /> },
        { id: 'ai', labelId: 'Konfigurasi AI', labelEn: 'AI Config', icon: <Bot className="h-4 w-4" /> },
      ],
    },
    {
      titleId: 'Sistem',
      titleEn: 'System',
      items: [
        { id: 'logs', labelId: 'Log & Diagnostik', labelEn: 'Logs & Diagnostics', icon: <ScrollText className="h-4 w-4" /> },
        { id: 'dependencies', labelId: 'Dependensi & Runtime', labelEn: 'Dependencies', icon: <Cpu className="h-4 w-4" /> },
        { id: 'settings', labelId: 'Setelan', labelEn: 'Settings', icon: <Settings className="h-4 w-4" /> },
      ],
    },
  ];

  const allNavItems = navSections.flatMap((s) => s.items);
  const extraRouteTitle: Partial<Record<NavRoute, { id: string; en: string }>> = {
    parity: { id: 'Paritas 166 Fitur', en: 'Parity (166)' },
    android: { id: 'Proyek Android', en: 'Android Project' },
  };
  const activeNav = allNavItems.find((n) => n.id === route) ?? {
    id: route,
    labelId: extraRouteTitle[route]?.id ?? 'Beranda',
    labelEn: extraRouteTitle[route]?.en ?? 'Dashboard',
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

  if (authRequired && !authUnlocked) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="lg-surface-elevated rounded-3xl p-8 max-w-md w-full space-y-4">
          <div className="flex items-center gap-3">
            <Lock className="h-5 w-5 text-[var(--md-primary)]" />
            <h1 className="text-lg font-bold text-[var(--md-on-surface)]">
              {isId ? 'Akses API Vortex Dilindungi' : 'Vortex API Protected'}
            </h1>
          </div>
          <p className="text-sm text-[var(--md-on-surface-muted)]">
            {isId
              ? 'Server ini mengaktifkan VORTEX_API_TOKEN. Masukkan token sesi (hanya disimpan di memori).'
              : 'This server requires VORTEX_API_TOKEN. Enter your token (held in memory only).'}
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSessionApiToken(tokenInput);
              void refreshBackendState();
            }}
            className="space-y-3"
          >
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="VORTEX_API_TOKEN"
              className="w-full h-11 px-4 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-sm text-[var(--md-on-surface)]"
            />
            <button
              type="submit"
              className="w-full h-11 rounded-xl bg-[var(--md-primary)] text-[var(--md-on-primary)] text-sm font-semibold cursor-pointer"
            >
              {isId ? 'Buka Studio' : 'Unlock Studio'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg-nav-glass border-r">
        <div className="p-5 flex items-center gap-3 border-b border-[var(--md-outline-variant)]">
          <img
            src={GENERATED_ASSETS.appIcon}
            alt="Vortex Core"
            referrerPolicy="no-referrer"
            className="h-9 w-9 rounded-xl object-cover shadow-sm shrink-0"
          />
          <div className="min-w-0">
            <p className="text-sm font-bold text-[var(--md-on-surface)] truncate font-display">
              Vortex Core
            </p>
            <p className="text-[11px] font-mono text-[var(--md-on-surface-muted)] truncate">
              {capacity ? `${capacity.platform}/${capacity.arch}` : 'Runtime Studio'}
            </p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-4 overflow-y-auto" aria-label="Main navigation">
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
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)] ${
                      active
                        ? 'bg-[var(--md-secondary-container)] text-[var(--md-primary)] font-semibold'
                        : 'text-[var(--md-on-surface-variant)] hover:bg-[var(--md-surface-container-low)] hover:text-[var(--md-on-surface)]'
                    }`}
                  >
                    <span className="shrink-0" aria-hidden="true">{item.icon}</span>
                    <span className="truncate">{isId ? item.labelId : item.labelEn}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface-muted)] space-y-1.5">
          <button
            type="button"
            onClick={() => selectRoute('android')}
            className="w-full flex items-center gap-2 text-left text-[11px] font-medium text-[var(--md-on-surface-variant)] hover:text-[var(--md-primary)] cursor-pointer"
          >
            <Smartphone className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{isId ? 'Inspektor Proyek Android' : 'Android Project Inspector'}</span>
          </button>
          <p className="text-[11px] font-mono tabular-nums">
            {capacity ? `Node ${capacity.nodeVersion}` : 'Node.js'} · {accounts.length} {isId ? 'akun' : 'acc'}
          </p>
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
                <img
                  src={GENERATED_ASSETS.appIcon}
                  alt="Vortex Core"
                  referrerPolicy="no-referrer"
                  className="h-8 w-8 rounded-xl object-cover"
                />
                <span className="text-sm font-bold text-[var(--md-on-surface)] font-display">
                  Vortex Core
                </span>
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
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 lg-nav-glass border-b px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label={isId ? 'Buka menu navigasi' : 'Open navigation menu'}
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-xl text-[var(--md-on-surface)] hover:bg-[var(--md-secondary-container)] cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="text-base sm:text-lg font-bold text-[var(--md-on-surface)] whitespace-nowrap truncate">
              {isId ? activeNav.labelId : activeNav.labelEn}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                setState((prev) => ({
                  ...prev,
                  language: prev.language === 'id' ? 'en' : 'id',
                }))
              }
              className="h-9 px-3 rounded-xl text-xs font-semibold text-[var(--md-on-surface-variant)] hover:bg-[var(--md-secondary-container)] hover:text-[var(--md-on-surface)] transition-colors cursor-pointer"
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

        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {route === 'dashboard' && (
            <DashboardView
              language={state.language}
              accounts={accounts}
              selectedAccount={selectedAccount}
              capacity={capacity}
              dependencyReport={dependencyReport}
              pluginCount={pluginCount}
              commandCount={commandCount}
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
              config={state.config}
              onChangeLanguage={(language) => setState((prev) => ({ ...prev, language }))}
              onChangeThemeMode={(themeMode) => setState((prev) => ({ ...prev, themeMode }))}
              onChangeSeed={(seed) => setState((prev) => ({ ...prev, seed }))}
              onChangeBlurScale={(blurScale) => setState((prev) => ({ ...prev, blurScale }))}
              onUpdateConfig={updateConfig}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
              onResetDefaults={() => {
                window.localStorage.removeItem(STORAGE_KEY);
                setState(loadInitialPrefs());
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
