/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Film,
  LayoutDashboard,
  Menu,
  Moon,
  Puzzle,
  QrCode,
  ScrollText,
  Settings,
  Smartphone,
  Sun,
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
import { VORTEX_PLUGINS } from './core/vortexCatalog';
import { DashboardView } from './components/DashboardView';
import { PairingSessionView } from './components/PairingSessionView';
import { AiSandboxView } from './components/AiSandboxView';
import { PluginsView } from './components/PluginsView';
import { MediaPipelineView } from './components/MediaPipelineView';
import { AndroidRuntimeView } from './components/AndroidRuntimeView';
import { LogsView, type LogEntry, type LogLevel } from './components/LogsView';
import { SettingsView } from './components/SettingsView';
import type { VortexBackupPayload } from './utils/vortexCore';

const STORAGE_KEY = 'vortex_core_state_v1';

interface PersistedState {
  language: Language;
  themeMode: ThemeMode;
  seed: MaterialYouSeedId;
  blurScale: number;
  config: BotRuntimeConfig;
  sessionLinked: boolean;
  enabledPlugins: Record<string, boolean>;
  stickerBinds: StickerCommandBinding[];
}

function loadInitialState(): PersistedState {
  const defaultPlugins: Record<string, boolean> = {};
  for (const p of VORTEX_PLUGINS) {
    defaultPlugins[p.id] = p.enabledByDefault;
  }

  const fallback: PersistedState = {
    language: 'id',
    themeMode: 'light',
    seed: 'lavender',
    blurScale: 1,
    config: DEFAULT_BOT_CONFIG,
    sessionLinked: false,
    enabledPlugins: defaultPlugins,
    stickerBinds: DEFAULT_STICKER_BINDS,
  };

  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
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

function createInitialLogs(): LogEntry[] {
  const now = new Date().toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return [
    {
      id: 'l-1',
      time: now,
      level: 'INFO',
      message: 'Loaded Vortex-WhatsApp-AI-Bot schema (20 plugins, Node.js 22 target).',
    },
    {
      id: 'l-2',
      time: now,
      level: 'WA',
      message: 'Baileys 7.0.2 socket adapter initialized for Android 16 (API 36 / arm64-v8a).',
    },
    {
      id: 'l-3',
      time: now,
      level: 'FFMPEG',
      message: 'Media pipeline configured: ffmpeg, ffprobe, and magick (ImageMagick).',
    },
  ];
}

export default function App() {
  const [state, setState] = useState<PersistedState>(loadInitialState);
  const [route, setRoute] = useState<NavRoute>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [serviceRunning, setServiceRunning] = useState(false);
  const [uptimeSeconds, setUptimeSeconds] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>(createInitialLogs);

  const isId = state.language === 'id';

  const appendLog = useCallback((level: LogLevel, message: string) => {
    const time = new Date().toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setLogs((prev) => [
      { id: `l-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, time, level, message },
      ...prev.slice(0, 149),
    ]);
  }, []);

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

  // Persist preferences & bot config to localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota errors
    }
  }, [state]);

  // Live uptime counter while Foreground Service simulation is running
  useEffect(() => {
    if (!serviceRunning) return;
    const timer = window.setInterval(() => {
      setUptimeSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [serviceRunning]);

  const handleStartService = () => {
    setServiceRunning(true);
    appendLog('INFO', 'BotForegroundService (dataSync) started · Node.js 22.14.0 active on 127.0.0.1:4822');
  };

  const handleStopService = () => {
    setServiceRunning(false);
    setUptimeSeconds(0);
    appendLog('WARN', 'BotForegroundService stopped and WakeLock released.');
  };

  const handleRestartService = () => {
    setUptimeSeconds(0);
    setServiceRunning(true);
    appendLog('INFO', 'BotForegroundService restarted · Baileys 7.0.2 socket reloaded.');
  };

  const handleExportAndroid = async () => {
    if (exporting) return;
    setExporting(true);
    appendLog('INFO', 'Packaging Android 16 (API 36) arm64-v8a archive with full live config…');
    try {
      const response = await fetch('/api/android/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: state.config,
          enabledPlugins: state.enabledPlugins,
          stickerBinds: state.stickerBinds,
        }),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'vortex-core-android16-arm64.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      const enabledCount = VORTEX_PLUGINS.filter(
        (p) => state.enabledPlugins[p.id] ?? p.enabledByDefault
      ).length;
      appendLog(
        'INFO',
        `Exported vortex-core-android16-arm64.zip (${Math.round(blob.size / 1024)} KB · ${enabledCount}/${VORTEX_PLUGINS.length} plugins · ${state.config.sudoNumbers.length} sudo).`
      );
    } catch (err) {
      appendLog('ERROR', `Android ZIP export failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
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
    appendLog('INFO', 'Exported full Vortex Core configuration backup JSON.');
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
    appendLog('INFO', `Restored Vortex Core backup (${payload.exportedAt.slice(0, 10)}).`);
  };

  const updateConfig = (patch: Partial<BotRuntimeConfig>) => {
    setState((prev) => ({
      ...prev,
      config: { ...prev.config, ...patch },
    }));
  };

  const navItems: Array<{ id: NavRoute; labelId: string; labelEn: string; icon: React.ReactNode }> = [
    { id: 'dashboard', labelId: 'Beranda', labelEn: 'Dashboard', icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: 'pairing', labelId: 'Pairing & Sesi', labelEn: 'Pairing & Session', icon: <QrCode className="h-4 w-4" /> },
    { id: 'ai', labelId: 'Asisten Riri', labelEn: 'Riri AI', icon: <Bot className="h-4 w-4" /> },
    { id: 'plugins', labelId: 'Fitur & Perintah', labelEn: 'Plugins', icon: <Puzzle className="h-4 w-4" /> },
    { id: 'media', labelId: 'Media FFmpeg', labelEn: 'Media Pipeline', icon: <Film className="h-4 w-4" /> },
    { id: 'android', labelId: 'Runtime Android', labelEn: 'Android Bundle', icon: <Smartphone className="h-4 w-4" /> },
    { id: 'logs', labelId: 'Log Konsol', labelEn: 'Logs', icon: <ScrollText className="h-4 w-4" /> },
    { id: 'settings', labelId: 'Setelan', labelEn: 'Settings', icon: <Settings className="h-4 w-4" /> },
  ];

  const activeNav = navItems.find((n) => n.id === route) ?? navItems[0];

  const selectRoute = (next: NavRoute) => {
    setRoute(next);
    setMobileMenuOpen(false);
  };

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
              API 36 · arm64-v8a
            </p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Main navigation">
          {navItems.map((item) => {
            const active = item.id === route;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectRoute(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)] ${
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
        </nav>

        <div className="p-4 border-t border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface-muted)] space-y-1">
          <p className="font-medium text-[var(--md-on-surface-variant)]">
            Node.js 22 · Baileys 7.0.2
          </p>
          <p className="text-[11px]">
            Ref: Vortex & CUYARA-Core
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
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Mobile navigation">
              {navItems.map((item) => {
                const active = item.id === route;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectRoute(item.id)}
                    className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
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
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Clean Single-Row Top Header */}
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
              aria-label={isId ? 'Ganti bahasa ke English' : 'Switch language to Indonesian'}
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
              aria-label={
                state.themeMode === 'light'
                  ? isId
                    ? 'Aktifkan mode gelap'
                    : 'Enable dark mode'
                  : isId
                    ? 'Aktifkan mode terang'
                    : 'Enable light mode'
              }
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
              config={state.config}
              serviceRunning={serviceRunning}
              uptimeSeconds={uptimeSeconds}
              sessionLinked={state.sessionLinked}
              enabledPlugins={state.enabledPlugins}
              onStartService={handleStartService}
              onStopService={handleStopService}
              onRestartService={handleRestartService}
              onNavigate={selectRoute}
              onExportAndroid={handleExportAndroid}
              exporting={exporting}
            />
          )}

          {route === 'pairing' && (
            <PairingSessionView
              language={state.language}
              config={state.config}
              sessionLinked={state.sessionLinked}
              onUpdateOwnerNumber={(phone) => updateConfig({ ownerNumber: phone })}
              onSetSessionLinked={(linked, reason) => {
                setState((prev) => ({ ...prev, sessionLinked: linked }));
                appendLog('WA', reason);
              }}
              onLog={(level, msg) => appendLog(level, msg)}
            />
          )}

          {route === 'ai' && (
            <AiSandboxView
              language={state.language}
              config={state.config}
              enabledPlugins={state.enabledPlugins}
              stickerBinds={state.stickerBinds}
              onLog={(level, msg) => appendLog(level, msg)}
            />
          )}

          {route === 'plugins' && (
            <PluginsView
              language={state.language}
              config={state.config}
              enabledPlugins={state.enabledPlugins}
              stickerBinds={state.stickerBinds}
              onTogglePlugin={(pluginId) => {
                setState((prev) => {
                  const nextVal = !(prev.enabledPlugins[pluginId] ?? true);
                  appendLog('INFO', `Plugin "${pluginId}" ${nextVal ? 'enabled' : 'disabled'}.`);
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
                  stickerHash: `sha256:${Math.random().toString(16).slice(2, 8)}...${Math.random().toString(16).slice(2, 6)}`,
                  label,
                  command,
                  createdAt: new Date().toISOString().slice(0, 10),
                };
                setState((prev) => ({ ...prev, stickerBinds: [next, ...prev.stickerBinds] }));
                appendLog('INFO', `Bound sticker "${label}" -> ${state.config.prefix}${command}`);
              }}
              onRemoveStickerBind={(id) => {
                setState((prev) => ({
                  ...prev,
                  stickerBinds: prev.stickerBinds.filter((b) => b.id !== id),
                }));
              }}
            />
          )}

          {route === 'media' && (
            <MediaPipelineView
              language={state.language}
              config={state.config}
              onUpdateConfig={updateConfig}
              onLog={(level, msg) => appendLog(level, msg)}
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
              onLog={(level, msg) => appendLog(level, msg)}
            />
          )}

          {route === 'logs' && (
            <LogsView
              language={state.language}
              logs={logs}
              onClearLogs={() => setLogs([])}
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
                setState(loadInitialState());
                appendLog('WARN', 'Configuration reset to default Vortex Core values.');
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
