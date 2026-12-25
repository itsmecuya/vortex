import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, Layers, Search } from 'lucide-react';
import {
  GENERATED_ASSETS,
  type BotRuntimeConfig,
  type Language,
  type StickerCommandBinding,
} from '../core/designTokens';
import type { AndroidBundleFile } from '../core/androidBundle';
import { VORTEX_PLUGINS } from '../core/vortexCatalog';
import { buildVortexExportConfig, isValidWhatsAppPhone } from '../utils/vortexCore';
import { GlassButton, GlassCard } from './LiquidGlass';

const LIVE_CONFIG_PATH = 'android/app/src/main/assets/bot-runtime/vortex.config.json';

interface ManifestFileMeta {
  path: string;
  language: string;
  category: string;
  summaryId: string;
  summaryEn: string;
  sizeBytes: number;
}

interface ManifestResponse {
  meta: {
    appName: string;
    packageId: string;
    versionName: string;
    compileSdk: number;
    targetSdk: number;
    minSdk: number;
    abi: string;
    nodeVersion: string;
    baileysVersion: string;
    bundledBinaries: string[];
    upstreamBot: string;
    upstreamUiRef: string;
  };
  files: ManifestFileMeta[];
}

export interface AndroidRuntimeViewProps {
  language: Language;
  config: BotRuntimeConfig;
  enabledPlugins: Record<string, boolean>;
  stickerBinds: StickerCommandBinding[];
  onExportAndroid: () => void;
  exporting: boolean;
  onLog: (level: 'INFO' | 'ERROR', message: string) => void;
}

export function AndroidRuntimeView({
  language,
  config,
  enabledPlugins,
  stickerBinds,
  onExportAndroid,
  exporting,
  onLog,
}: AndroidRuntimeViewProps) {
  const isId = language === 'id';
  const [manifest, setManifest] = useState<ManifestResponse | null>(null);
  const [selectedPath, setSelectedPath] = useState<string>(LIVE_CONFIG_PATH);
  const [fileQuery, setFileQuery] = useState('');
  const [activeFile, setActiveFile] = useState<AndroidBundleFile | null>(null);
  const [loadingManifest, setLoadingManifest] = useState(true);
  const [loadingFile, setLoadingFile] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const liveConfigJson = useMemo(() => {
    const built = buildVortexExportConfig({
      config,
      enabledPlugins,
      stickerBinds,
      plugins: VORTEX_PLUGINS,
      meta: {
        nodeVersion: manifest?.meta.nodeVersion ?? '22.14.0',
        baileysVersion: manifest?.meta.baileysVersion ?? '7.0.2',
        targetSdk: manifest?.meta.targetSdk ?? 36,
        abi: manifest?.meta.abi ?? 'arm64-v8a',
      },
    });
    return JSON.stringify(built, null, 2);
  }, [config, enabledPlugins, manifest, stickerBinds]);

  const liveConfigFile: AndroidBundleFile = useMemo(
    () => ({
      path: LIVE_CONFIG_PATH,
      language: 'json',
      category: 'nodejs',
      summaryId: 'Konfigurasi langsung yang otomatis dimasukkan ke dalam arsip ZIP Android saat diekspor.',
      summaryEn: 'Live configuration baked straight into the exported Android ZIP archive.',
      content: liveConfigJson,
    }),
    [liveConfigJson]
  );

  const allFiles: ManifestFileMeta[] = useMemo(() => {
    const liveMeta: ManifestFileMeta = {
      path: LIVE_CONFIG_PATH,
      language: 'json',
      category: 'nodejs',
      summaryId: liveConfigFile.summaryId,
      summaryEn: liveConfigFile.summaryEn,
      sizeBytes: new Blob([liveConfigJson]).size,
    };
    const q = fileQuery.trim().toLowerCase();
    const combined = [liveMeta, ...(manifest?.files ?? [])];
    if (!q) return combined;
    return combined.filter(
      (f) => f.path.toLowerCase().includes(q) || f.category.toLowerCase().includes(q)
    );
  }, [fileQuery, liveConfigFile.summaryEn, liveConfigFile.summaryId, liveConfigJson, manifest]);

  const enabledPluginCount = useMemo(
    () => VORTEX_PLUGINS.filter((p) => enabledPlugins[p.id] ?? p.enabledByDefault).length,
    [enabledPlugins]
  );
  const ownerValid = isValidWhatsAppPhone(config.ownerNumber);

  useEffect(() => {
    let active = true;
    setLoadingManifest(true);
    fetch('/api/android/manifest')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<ManifestResponse>;
      })
      .then((data) => {
        if (!active) return;
        setManifest(data);
        setError('');
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed loading manifest');
      })
      .finally(() => {
        if (active) setLoadingManifest(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedPath) return;
    if (selectedPath === LIVE_CONFIG_PATH) {
      setActiveFile(liveConfigFile);
      setLoadingFile(false);
      return;
    }
    let active = true;
    setLoadingFile(true);
    fetch(`/api/android/file?path=${encodeURIComponent(selectedPath)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<AndroidBundleFile>;
      })
      .then((data) => {
        if (!active) return;
        setActiveFile(data);
      })
      .catch((err) => {
        if (!active) return;
        onLog('ERROR', `Could not read ${selectedPath}: ${err.message}`);
      })
      .finally(() => {
        if (active) setLoadingFile(false);
      });
    return () => {
      active = false;
    };
  }, [liveConfigFile, onLog, selectedPath]);

  const handleCopyFile = async () => {
    if (!activeFile) return;
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopied(true);
      onLog('INFO', `Copied ${activeFile.path} to clipboard.`);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      onLog('ERROR', 'Clipboard access denied.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--md-on-surface)]">
            {isId ? 'Paket & Runtime Android 16 (arm64-v8a)' : 'Android 16 Bundle & Runtime (arm64-v8a)'}
          </h2>
          <p className="mt-1 text-sm text-[var(--md-on-surface-variant)] max-w-2xl">
            {isId
              ? 'Struktur proyek Gradle Kotlin DSL lengkap, Foreground Service dataSync, peluncur Node.js 22, socket Baileys 7.0.2, dan binary media native.'
              : 'Complete Gradle Kotlin DSL project structure, dataSync Foreground Service, Node.js 22 launcher, Baileys 7.0.2 socket, and native media binaries.'}
          </p>
        </div>

        <GlassButton
          variant="primary"
          size="lg"
          icon={<Download className="h-4 w-4" />}
          onClick={onExportAndroid}
          disabled={exporting}
          className="self-start sm:self-auto"
        >
          {exporting
            ? isId
              ? 'Mengemas ZIP…'
              : 'Packaging ZIP…'
            : isId
              ? 'Unduh ZIP Proyek Android'
              : 'Download Android Project ZIP'}
        </GlassButton>
      </div>

      {/* Architecture Visual Card */}
      <GlassCard noPadding className="overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-5 relative min-h-[200px] bg-[var(--md-surface-container)]">
            <img
              src={GENERATED_ASSETS.runtimeDiagram}
              alt={isId ? 'Diagram tumpukan arsitektur Android 16' : 'Android 16 layered runtime diagram'}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover lg:absolute lg:inset-0"
            />
          </div>
          <div className="lg:col-span-7 p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-[var(--md-primary)]" aria-hidden="true" />
              <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
                {isId ? 'Spesifikasi Bundel Mandiri' : 'Standalone Bundle Specification'}
              </h3>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4 text-xs">
              <div>
                <p className="text-[var(--md-on-surface-muted)]">Package ID</p>
                <p className="mt-0.5 font-mono font-semibold text-[var(--md-on-surface)]">
                  {manifest?.meta.packageId ?? 'com.vortex.core'}
                </p>
              </div>
              <div>
                <p className="text-[var(--md-on-surface-muted)]">compileSdk / targetSdk</p>
                <p className="mt-0.5 font-mono font-semibold text-[var(--md-on-surface)] tabular-nums">
                  API {manifest?.meta.targetSdk ?? 36} (Android 16)
                </p>
              </div>
              <div>
                <p className="text-[var(--md-on-surface-muted)]">minSdk / ABI</p>
                <p className="mt-0.5 font-mono font-semibold text-[var(--md-on-surface)]">
                  API {manifest?.meta.minSdk ?? 26} · {manifest?.meta.abi ?? 'arm64-v8a'}
                </p>
              </div>
              <div>
                <p className="text-[var(--md-on-surface-muted)]">Node.js Runtime</p>
                <p className="mt-0.5 font-mono font-semibold text-[var(--md-on-surface)]">
                  v{manifest?.meta.nodeVersion ?? '22.14.0'}
                </p>
              </div>
              <div>
                <p className="text-[var(--md-on-surface-muted)]">WhatsApp Socket</p>
                <p className="mt-0.5 font-mono font-semibold text-[var(--md-on-surface)]">
                  Baileys {manifest?.meta.baileysVersion ?? '7.0.2'}
                </p>
              </div>
              <div>
                <p className="text-[var(--md-on-surface-muted)]">JNI Packaging</p>
                <p className="mt-0.5 font-mono font-semibold text-[var(--md-on-surface)]">
                  16 KB aligned
                </p>
              </div>
            </div>

            <p className="text-xs text-[var(--md-on-surface-muted)] leading-relaxed pt-2 border-t border-[var(--md-outline-variant)]">
              {isId
                ? 'Bundel ZIP menyertakan workflow GitHub Actions (.github/workflows/build-apk.yml), Kotlin ForegroundService (dataSync), RuntimeAssetExtractor, AndroidNativeMediaBridge, dan konfigurasi Vortex terbaru Anda. File biner statis arm64-v8a (libnode.so, ffmpeg, ffprobe, magick) ditempatkan sesuai panduan bin/README.md sebelum build APK.'
                : 'The exported ZIP includes a GitHub Actions APK workflow, Kotlin dataSync ForegroundService, RuntimeAssetExtractor, AndroidNativeMediaBridge, and your active Vortex config. Static arm64-v8a binaries (libnode.so, ffmpeg, ffprobe, magick) are dropped in per bin/README.md before assembling the APK.'}
            </p>
          </div>
        </div>
      </GlassCard>

      {/* Export Readiness Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <GlassCard compact>
          <p className="text-[11px] font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Nomor Pemilik' : 'Owner Number'}
          </p>
          <p
            className={`mt-1 text-sm font-mono font-semibold truncate ${
              ownerValid ? 'text-[var(--lg-success-text)]' : 'text-[var(--lg-warning-text)]'
            }`}
          >
            {ownerValid ? `+${config.ownerNumber}` : isId ? 'Belum valid' : 'Needs phone'}
          </p>
        </GlassCard>
        <GlassCard compact>
          <p className="text-[11px] font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Plugin Aktif' : 'Active Plugins'}
          </p>
          <p className="mt-1 text-sm font-mono font-semibold text-[var(--md-on-surface)] tabular-nums">
            {enabledPluginCount} / {VORTEX_PLUGINS.length}
          </p>
        </GlassCard>
        <GlassCard compact>
          <p className="text-[11px] font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Sudo & Ikatan Stiker' : 'Sudo & Sticker Binds'}
          </p>
          <p className="mt-1 text-sm font-mono font-semibold text-[var(--md-on-surface)] tabular-nums">
            {config.sudoNumbers.length} sudo · {stickerBinds.length} binds
          </p>
        </GlassCard>
        <GlassCard compact>
          <p className="text-[11px] font-medium text-[var(--md-on-surface-muted)]">
            {isId ? 'Anti-Delete / AI Grup' : 'Anti-Delete / AI Group'}
          </p>
          <p className="mt-1 text-sm font-mono font-semibold text-[var(--md-on-surface)]">
            {config.antiDeleteMode} · {config.aiGroupMode}
          </p>
        </GlassCard>
      </div>

      {/* File Explorer + Code Inspector */}
      <GlassCard noPadding className="overflow-hidden">
        {error ? (
          <div className="p-6 text-sm text-[var(--lg-error-text)]">{error}</div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
            <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-[var(--md-outline-variant)] p-3 max-h-[540px] overflow-y-auto space-y-2">
              <div className="flex items-center justify-between px-1">
                <p className="text-xs font-semibold text-[var(--md-on-surface-muted)]">
                  {isId ? 'Berkas Proyek' : 'Project Files'} ({allFiles.length})
                </p>
                <button
                  type="button"
                  onClick={() => setSelectedPath(LIVE_CONFIG_PATH)}
                  className="text-[11px] font-medium text-[var(--md-primary)] hover:underline cursor-pointer"
                >
                  {isId ? 'Config Live' : 'Live Config'}
                </button>
              </div>
              <div className="relative px-1">
                <Search
                  className="h-3.5 w-3.5 text-[var(--md-on-surface-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={fileQuery}
                  onChange={(e) => setFileQuery(e.target.value)}
                  placeholder={isId ? 'Cari berkas…' : 'Filter files…'}
                  aria-label={isId ? 'Cari berkas proyek Android' : 'Filter Android project files'}
                  className="w-full rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] pl-8 pr-3 py-1.5 text-xs text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
                />
              </div>
              {loadingManifest ? (
                <div className="px-2 py-4 text-xs text-[var(--md-on-surface-muted)]">
                  {isId ? 'Memuat daftar berkas…' : 'Loading file tree…'}
                </div>
              ) : (
                <div className="space-y-1">
                  {allFiles.map((file) => {
                    const active = file.path === selectedPath;
                    const shortName = file.path.split('/').pop() || file.path;
                    const isLive = file.path === LIVE_CONFIG_PATH;
                    return (
                      <button
                        key={file.path}
                        type="button"
                        onClick={() => setSelectedPath(file.path)}
                        className={`w-full text-left rounded-xl px-3 py-2 transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--md-secondary-container)] text-[var(--md-primary)]'
                            : 'hover:bg-[var(--md-surface-container-low)] text-[var(--md-on-surface)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-mono font-medium truncate">
                            {shortName}
                            {isLive ? ' (live)' : ''}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-[var(--md-on-surface-muted)] shrink-0">
                            {(file.sizeBytes / 1024).toFixed(1)} KB
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-[var(--md-on-surface-muted)] truncate">
                          {file.path}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="lg:col-span-8 flex flex-col min-w-0">
              <div className="px-4 py-3 border-b border-[var(--md-outline-variant)] flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <FileCode2 className="h-4 w-4 text-[var(--md-primary)] shrink-0" aria-hidden="true" />
                    <span className="text-xs font-mono font-semibold text-[var(--md-on-surface)] truncate">
                      {selectedPath}
                    </span>
                  </div>
                  {activeFile && (
                    <p className="mt-0.5 text-xs text-[var(--md-on-surface-muted)]">
                      {isId ? activeFile.summaryId : activeFile.summaryEn}
                    </p>
                  )}
                </div>
                <GlassButton
                  size="sm"
                  icon={copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  onClick={handleCopyFile}
                  disabled={!activeFile}
                >
                  {copied ? (isId ? 'Disalin' : 'Copied') : (isId ? 'Salin' : 'Copy')}
                </GlassButton>
              </div>

              <div className="flex-1 bg-[#11121A] text-[#E6E9F4] overflow-auto max-h-[455px]">
                {loadingFile ? (
                  <p className="p-5 text-xs font-mono text-white/60">
                    {isId ? 'Memuat sumber…' : 'Loading source…'}
                  </p>
                ) : (
                  <pre className="p-4 sm:p-5 text-xs font-mono leading-relaxed">
                    <code>{activeFile?.content ?? ''}</code>
                  </pre>
                )}
              </div>
            </div>
          </div>
        )}
      </GlassCard>
    </div>
  );
}
