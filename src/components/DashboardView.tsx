import React from 'react';
import {
  ArrowRight,
  Bot,
  Download,
  Film,
  Play,
  QrCode,
  RotateCw,
  ShieldCheck,
  Smartphone,
  Square,
} from 'lucide-react';
import {
  GENERATED_ASSETS,
  type BotRuntimeConfig,
  type Language,
  type NavRoute,
} from '../core/designTokens';
import { VORTEX_PLUGINS } from '../core/vortexCatalog';
import { countTotalCommands, formatUptime } from '../utils/vortexCore';
import { GlassButton, GlassCard } from './LiquidGlass';

export interface DashboardViewProps {
  language: Language;
  config: BotRuntimeConfig;
  serviceRunning: boolean;
  uptimeSeconds: number;
  sessionLinked: boolean;
  enabledPlugins: Record<string, boolean>;
  onStartService: () => void;
  onStopService: () => void;
  onRestartService: () => void;
  onNavigate: (route: NavRoute) => void;
  onExportAndroid: () => void;
  exporting: boolean;
}

export function DashboardView({
  language,
  config,
  serviceRunning,
  uptimeSeconds,
  sessionLinked,
  enabledPlugins,
  onStartService,
  onStopService,
  onRestartService,
  onNavigate,
  onExportAndroid,
  exporting,
}: DashboardViewProps) {
  const isId = language === 'id';
  const activePluginCount = VORTEX_PLUGINS.filter((p) => enabledPlugins[p.id] ?? p.enabledByDefault).length;
  const totalCommands = countTotalCommands(VORTEX_PLUGINS);

  const featureMatrix = [
    {
      label: isId ? 'Asisten AI Riri' : 'Riri AI Assistant',
      detail: `${config.aiGroupMode}`,
      active: Boolean(enabledPlugins.ai ?? true),
    },
    {
      label: isId ? 'Simpan View-Once Otomatis' : 'Auto Save View-Once',
      detail: config.autoSaveViewOnce ? (isId ? 'Aktif' : 'On') : (isId ? 'Nonaktif' : 'Off'),
      active: config.autoSaveViewOnce,
    },
    {
      label: isId ? 'Anti-Hapus Pesan' : 'Anti-Delete Message',
      detail: config.antiDeleteMode,
      active: config.antiDeleteMode !== 'off',
    },
    {
      label: isId ? 'Anti-Edit Pesan' : 'Anti-Edit Message',
      detail: config.antiEditEnabled ? (isId ? 'Aktif' : 'On') : (isId ? 'Nonaktif' : 'Off'),
      active: config.antiEditEnabled,
    },
    {
      label: isId ? 'Auto Read Status' : 'Auto Read Status',
      detail: config.autoReadStatus ? (isId ? 'Aktif' : 'On') : (isId ? 'Nonaktif' : 'Off'),
      active: config.autoReadStatus,
    },
    {
      label: isId ? 'Auto Like Status' : 'Auto Like Status',
      detail: config.autoLikeStatus ? (isId ? 'Aktif' : 'On') : (isId ? 'Nonaktif' : 'Off'),
      active: config.autoLikeStatus,
    },
    {
      label: isId ? 'Tolak Panggilan' : 'Anti-Call Guard',
      detail: config.antiCallEnabled ? (isId ? 'Aktif' : 'On') : (isId ? 'Nonaktif' : 'Off'),
      active: config.antiCallEnabled,
    },
    {
      label: isId ? 'Reaksi Perintah' : 'Command Reactions',
      detail: config.reactionCommands ? (isId ? 'Aktif' : 'On') : (isId ? 'Nonaktif' : 'Off'),
      active: config.reactionCommands,
    },
  ];

  const shortcuts: Array<{
    route: NavRoute;
    title: string;
    desc: string;
    icon: React.ReactNode;
  }> = [
    {
      route: 'pairing',
      title: isId ? 'QR & Pairing Code' : 'QR & Pairing Code',
      desc: isId ? 'Tautkan nomor WhatsApp dan ekspor VORTEX:~ session' : 'Link WhatsApp number and export VORTEX:~ session',
      icon: <QrCode className="h-5 w-5" />,
    },
    {
      route: 'ai',
      title: isId ? 'Uji Asisten Riri' : 'Riri AI Sandbox',
      desc: isId ? 'Uji perintah Vortex & percakapan AI secara langsung' : 'Test Vortex commands and live AI replies',
      icon: <Bot className="h-5 w-5" />,
    },
    {
      route: 'media',
      title: isId ? 'Pipeline Media FFmpeg' : 'FFmpeg Media Pipeline',
      desc: isId ? 'Konfigurasi stiker WebP, .s+a, Opus PTT & ImageMagick' : 'Configure WebP stickers, .s+a, Opus PTT & ImageMagick',
      icon: <Film className="h-5 w-5" />,
    },
    {
      route: 'android',
      title: isId ? 'Paket Android 16' : 'Android 16 Bundle',
      desc: isId ? 'Inspeksi kode Kotlin, Foreground Service & unduh ZIP' : 'Inspect Kotlin code, Foreground Service & download ZIP',
      icon: <Smartphone className="h-5 w-5" />,
    },
  ];

  const guidedSteps = [
    {
      done: true,
      title: isId ? 'Skema Vortex & UI Liquid Glass siap' : 'Vortex schema & Liquid Glass UI ready',
      detail: isId ? '20 plugin Vortex terimpor dengan referensi CUYARA-Core' : '20 Vortex plugins imported with CUYARA-Core styling',
      actionLabel: isId ? 'Lihat Plugin' : 'View Plugins',
      target: 'plugins' as NavRoute,
    },
    {
      done: sessionLinked,
      title: isId ? 'Tautkan nomor WhatsApp (Baileys 7.0.2)' : 'Link WhatsApp number (Baileys 7.0.2)',
      detail: sessionLinked
        ? isId
          ? `Tersimpan untuk +${config.ownerNumber}`
          : `Saved for +${config.ownerNumber}`
        : isId
          ? 'Buat kode pairing 8 digit atau pindai QR'
          : 'Generate an 8-digit pairing code or scan QR',
      actionLabel: isId ? 'Buka Pairing' : 'Open Pairing',
      target: 'pairing' as NavRoute,
    },
    {
      done: serviceRunning,
      title: isId ? 'Jalankan Foreground Service lokal' : 'Start local Foreground Service',
      detail: serviceRunning
        ? isId
          ? 'Node.js 22 berjalan di sesi aktif dataSync'
          : 'Node.js 22 running inside dataSync session'
        : isId
          ? 'Aktifkan layanan dari kontrol di atas'
          : 'Start the service using the controls above',
      actionLabel: serviceRunning ? (isId ? 'Buka Log' : 'View Logs') : (isId ? 'Mulai' : 'Start'),
      target: 'logs' as NavRoute,
      triggerStart: !serviceRunning,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Hero Banner Split */}
      <GlassCard elevated noPadding className="relative overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div>
              <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
                Android 16 · API 36 · arm64-v8a · Node.js 22 · Baileys 7.0.2
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[var(--md-on-surface)] leading-tight">
                {isId
                  ? `${config.botName} Core siap berjalan mandiri di Android`
                  : `${config.botName} Core ready to run standalone on Android`}
              </h2>
              <p className="mt-3 text-sm text-[var(--md-on-surface-variant)] max-w-xl leading-relaxed">
                {isId
                  ? 'Menggabungkan logika penuh Vortex-WhatsApp-AI-Bot dengan runtime lokal Node.js 22, socket Baileys 7.0.2, FFmpeg + FFprobe + ImageMagick, serta antarmuka Liquid Glass × Material You yang terinspirasi dari CUYARA-Core.'
                  : 'Combines the full Vortex-WhatsApp-AI-Bot command suite with an embedded Node.js 22 runtime, Baileys 7.0.2 socket, FFmpeg + FFprobe + ImageMagick binaries, and a CUYARA-Core inspired Liquid Glass × Material You interface.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {!serviceRunning ? (
                <GlassButton
                  variant="primary"
                  size="lg"
                  icon={<Play className="h-4 w-4" />}
                  onClick={onStartService}
                >
                  {isId ? 'Mulai Layanan Bot' : 'Start Bot Service'}
                </GlassButton>
              ) : (
                <>
                  <GlassButton
                    variant="danger"
                    size="lg"
                    icon={<Square className="h-4 w-4" />}
                    onClick={onStopService}
                  >
                    {isId ? 'Hentikan' : 'Stop Service'}
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    size="lg"
                    icon={<RotateCw className="h-4 w-4" />}
                    onClick={onRestartService}
                  >
                    {isId ? 'Muat Ulang' : 'Restart'}
                  </GlassButton>
                </>
              )}
              <GlassButton
                variant="secondary"
                size="lg"
                icon={<Download className="h-4 w-4" />}
                onClick={onExportAndroid}
                disabled={exporting}
              >
                {exporting
                  ? isId
                    ? 'Menyiapkan ZIP…'
                    : 'Packaging ZIP…'
                  : isId
                    ? 'Unduh Proyek Android'
                    : 'Download Android ZIP'}
              </GlassButton>
            </div>
          </div>

          <div className="lg:col-span-5 relative min-h-[210px] lg:min-h-full overflow-hidden bg-[var(--md-surface-container)]">
            <img
              src={GENERATED_ASSETS.heroBanner}
              alt={isId ? 'Visual kaca cair Vortex Core' : 'Vortex Core liquid glass prism'}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover lg:absolute lg:inset-0"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/25 to-transparent flex flex-col justify-end p-5 sm:p-6">
              <div className="flex items-center gap-3 text-white">
                <img
                  src={GENERATED_ASSETS.appIcon}
                  alt="Vortex Core app icon"
                  referrerPolicy="no-referrer"
                  className="h-11 w-11 rounded-2xl object-cover shadow-md border border-white/25 shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">
                    {serviceRunning
                      ? isId
                        ? 'Foreground Service Aktif'
                        : 'Foreground Service Active'
                      : isId
                        ? 'Foreground Service Siaga'
                        : 'Foreground Service Standby'}
                  </p>
                  <p className="text-xs text-white/85 font-mono tabular-nums">
                    {serviceRunning
                      ? `Uptime ${formatUptime(uptimeSeconds)}`
                      : `com.vortex.core · ${config.mode}`}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </GlassCard>

      {/* 4-column Metric Row (flat single elevation, unboxed tabular numerals) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <GlassCard compact>
          <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Status Runtime' : 'Runtime State'}
          </p>
          <p className="mt-1.5 text-xl font-bold text-[var(--md-on-surface)] tabular-nums">
            {serviceRunning ? (isId ? 'Aktif' : 'Running') : (isId ? 'Siaga' : 'Idle')}
          </p>
          <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] font-mono tabular-nums">
            {serviceRunning ? formatUptime(uptimeSeconds) : 'Node.js 22.14.0'}
          </p>
        </GlassCard>

        <GlassCard compact>
          <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Plugin Vortex' : 'Vortex Plugins'}
          </p>
          <p className="mt-1.5 text-xl font-bold text-[var(--md-on-surface)] tabular-nums">
            {activePluginCount} / {VORTEX_PLUGINS.length}
          </p>
          <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] tabular-nums">
            {totalCommands} {isId ? 'perintah terdaftar' : 'registered commands'}
          </p>
        </GlassCard>

        <GlassCard compact>
          <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Sesi WhatsApp' : 'WhatsApp Session'}
          </p>
          <p className="mt-1.5 text-xl font-bold text-[var(--md-on-surface)]">
            {sessionLinked ? (isId ? 'Tautan Siap' : 'Linked') : (isId ? 'Belum Taut' : 'Unlinked')}
          </p>
          <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] font-mono truncate">
            Baileys 7.0.2 · {config.prefix}
          </p>
        </GlassCard>

        <GlassCard compact>
          <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Target Android' : 'Android Target'}
          </p>
          <p className="mt-1.5 text-xl font-bold text-[var(--md-on-surface)] tabular-nums">
            API 36
          </p>
          <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] font-mono">
            arm64-v8a · 16 KB
          </p>
        </GlassCard>
      </div>

      {/* Main 2-column Workspace: Guided Steps & Feature Matrix */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <GlassCard className="lg:col-span-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-[var(--md-outline-variant)]">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Langkah Menyiapkan Bot' : 'Setup Checklist'}
            </h3>
            <span className="text-xs font-mono tabular-nums text-[var(--md-on-surface-muted)]">
              {guidedSteps.filter((s) => s.done).length}/{guidedSteps.length}
            </span>
          </div>

          <div className="divide-y divide-[var(--md-outline-variant)] flex-1">
            {guidedSteps.map((step, idx) => (
              <div key={step.title} className="py-4 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--md-on-surface)]">
                    0{idx + 1}. {step.title}
                  </p>
                  <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] leading-relaxed">
                    {step.detail}
                  </p>
                </div>
                <GlassButton
                  size="sm"
                  variant={step.done ? 'ghost' : 'secondary'}
                  onClick={() => (step.triggerStart ? onStartService() : onNavigate(step.target))}
                >
                  {step.actionLabel}
                </GlassButton>
              </div>
            ))}
          </div>
        </GlassCard>

        <GlassCard className="lg:col-span-7 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-[var(--md-outline-variant)]">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Status Modul Inti Vortex' : 'Core Vortex Feature Status'}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('plugins')}
              className="text-xs font-medium text-[var(--md-primary)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isId ? 'Kelola semua' : 'Manage all'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:gap-x-8 flex-1">
            {featureMatrix.map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between gap-3 py-3 border-b border-[var(--md-outline-variant)]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <ShieldCheck
                    className={`h-4 w-4 shrink-0 ${
                      item.active ? 'text-[var(--lg-success)]' : 'text-[var(--md-on-surface-muted)]'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-sm text-[var(--md-on-surface)] truncate">
                    {item.label}
                  </span>
                </div>
                <span
                  className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                    item.active ? 'text-[var(--lg-success-text)]' : 'text-[var(--md-on-surface-muted)]'
                  }`}
                >
                  {item.detail}
                </span>
              </div>
            ))}
          </div>
        </GlassCard>
      </div>

      {/* Quick Shortcut Strip */}
      <div>
        <h3 className="text-sm font-semibold text-[var(--md-on-surface-variant)] mb-3">
          {isId ? 'Akses Cepat' : 'Quick Actions'}
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {shortcuts.map((card) => (
            <button
              key={card.route}
              type="button"
              onClick={() => onNavigate(card.route)}
              className="group text-left rounded-[20px] lg-surface p-4 hover:bg-[var(--lg-glass-bg-elevated)] transition-[background-color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)] flex flex-col justify-between gap-3"
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--md-secondary-container)] text-[var(--md-primary)]">
                  {card.icon}
                </span>
                <ArrowRight className="h-4 w-4 text-[var(--md-on-surface-muted)] transition-transform duration-150 group-hover:translate-x-0.5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[var(--md-on-surface)]">{card.title}</p>
                <p className="mt-1 text-xs text-[var(--md-on-surface-muted)] leading-relaxed">
                  {card.desc}
                </p>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
