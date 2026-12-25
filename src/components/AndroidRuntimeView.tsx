import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode2, Layers } from 'lucide-react';
import {
  GENERATED_ASSETS,
  type Language,
} from '../core/designTokens';
import type { AndroidBundleFile } from '../core/androidBundle';
import { GlassButton, GlassCard } from './LiquidGlass';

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
  onExportAndroid: () => void;
  exporting: boolean;
  onLog: (level: 'INFO' | 'ERROR', message: string) => void;
}

export function AndroidRuntimeView({
  language,
  onExportAndroid,
  exporting,
  onLog,
}: AndroidRuntimeViewProps) {
  const isId = language === 'id';
  const [manifest, setManifest] = useState<ManifestResponse | null>(null);
  const [selectedPath, setSelectedPath] = useState<string>('android/app/build.gradle.kts');
  const [activeFile, setActiveFile] = useState<AndroidBundleFile | null>(null);
  const [loadingManifest, setLoadingManifest] = useState(true);
  const [loadingFile, setLoadingFile] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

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
  }, [onLog, selectedPath]);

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

      {/* File Explorer + Code Inspector */}
      <GlassCard noPadding className="overflow-hidden">
        {error ? (
          <div className="p-6 text-sm text-[var(--lg-error-text)]">{error}</div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
            <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-[var(--md-outline-variant)] p-3 max-h-[520px] overflow-y-auto">
              <p className="px-2 pb-2 text-xs font-semibold text-[var(--md-on-surface-muted)]">
                {isId ? 'Berkas Proyek' : 'Project Files'} ({manifest?.files.length ?? 0})
              </p>
              {loadingManifest ? (
                <div className="px-2 py-4 text-xs text-[var(--md-on-surface-muted)]">
                  {isId ? 'Memuat daftar berkas…' : 'Loading file tree…'}
                </div>
              ) : (
                <div className="space-y-1">
                  {manifest?.files.map((file) => {
                    const active = file.path === selectedPath;
                    const shortName = file.path.split('/').pop() || file.path;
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
