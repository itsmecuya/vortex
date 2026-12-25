import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Film, ImagePlus, Terminal, Trash2 } from 'lucide-react';
import type { BotRuntimeConfig, Language } from '../core/designTokens';
import {
  buildMediaCommand,
  type MediaPresetId,
} from '../utils/vortexCore';
import { GlassButton, GlassCard } from './LiquidGlass';

export interface MediaPipelineViewProps {
  language: Language;
  config: BotRuntimeConfig;
  onUpdateConfig: (patch: Partial<BotRuntimeConfig>) => void;
  onLog: (level: 'FFMPEG' | 'INFO', message: string) => void;
}

const PRESETS: Array<{ id: MediaPresetId; labelId: string; labelEn: string; cmd: string }> = [
  { id: 'sticker-fit', labelId: 'Stiker WebP', labelEn: 'WebP Sticker', cmd: '.s' },
  { id: 'sticker-crop', labelId: 'Stiker Crop', labelEn: 'Crop Sticker', cmd: '.s crop' },
  { id: 'sticker-sound', labelId: 'Stiker + Suara', labelEn: 'Sound Sticker', cmd: '.s+a' },
  { id: 'to-mp3', labelId: 'Ekstrak MP3', labelEn: 'Extract MP3', cmd: '.tomp3' },
  { id: 'voice-ptt', labelId: 'Voice Note PTT', labelEn: 'Voice Note PTT', cmd: '.voice' },
  { id: 'to-video', labelId: 'Stiker → MP4', labelEn: 'Sticker → MP4', cmd: '.tovideo' },
  { id: 'to-img', labelId: 'Stiker → PNG', labelEn: 'Sticker → PNG', cmd: '.toimg' },
  { id: 'probe-info', labelId: 'Inspeksi FFprobe', labelEn: 'FFprobe Inspect', cmd: 'ffprobe' },
];

export function MediaPipelineView({
  language,
  config,
  onUpdateConfig,
  onLog,
}: MediaPipelineViewProps) {
  const isId = language === 'id';
  const [preset, setPreset] = useState<MediaPresetId>('sticker-fit');
  const [inputFile, setInputFile] = useState('clip_whatsapp.mp4');
  const [fps, setFps] = useState(15);
  const [maxDurationSec, setMaxDurationSec] = useState(10);
  const [quality, setQuality] = useState(80);
  const [audioBitrateKbps, setAudioBitrateKbps] = useState(128);
  const [packName, setPackName] = useState(config.stickerPack);
  const [authorName, setAuthorName] = useState(config.stickerAuthor);
  const [copied, setCopied] = useState(false);
  const [exifSaved, setExifSaved] = useState(false);

  // In-browser 512x512 WebP Sticker Studio state
  const stickerInputRef = useRef<HTMLInputElement>(null);
  const [sourceImgUrl, setSourceImgUrl] = useState<string | null>(null);
  const [sourceName, setSourceName] = useState<string>('');
  const [sourceDims, setSourceDims] = useState<{ w: number; h: number } | null>(null);
  const [fitMode, setFitMode] = useState<'contain' | 'cover'>('contain');
  const [cornerRadius, setCornerRadius] = useState<number>(32);
  const [webpUrl, setWebpUrl] = useState<string | null>(null);
  const [webpSizeBytes, setWebpSizeBytes] = useState<number>(0);
  const [webpError, setWebpError] = useState<string>('');
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    setPackName(config.stickerPack);
    setAuthorName(config.stickerAuthor);
  }, [config.stickerAuthor, config.stickerPack]);

  useEffect(() => {
    return () => {
      if (sourceImgUrl) URL.revokeObjectURL(sourceImgUrl);
    };
  }, [sourceImgUrl]);

  useEffect(() => {
    return () => {
      if (webpUrl) URL.revokeObjectURL(webpUrl);
    };
  }, [webpUrl]);

  useEffect(() => {
    if (!sourceImgUrl) {
      setWebpUrl(null);
      setWebpSizeBytes(0);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      setSourceDims({ w: img.naturalWidth, h: img.naturalHeight });
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setWebpError(isId ? 'Canvas tidak tersedia di browser ini.' : 'Canvas is unavailable in this browser.');
        return;
      }

      ctx.clearRect(0, 0, 512, 512);
      if (cornerRadius > 0) {
        ctx.beginPath();
        const r = Math.min(256, cornerRadius);
        ctx.roundRect(0, 0, 512, 512, r);
        ctx.clip();
      }

      const scale =
        fitMode === 'cover'
          ? Math.max(512 / img.naturalWidth, 512 / img.naturalHeight)
          : Math.min(512 / img.naturalWidth, 512 / img.naturalHeight);
      const drawW = img.naturalWidth * scale;
      const drawH = img.naturalHeight * scale;
      const dx = (512 - drawW) / 2;
      const dy = (512 - drawH) / 2;
      ctx.drawImage(img, dx, dy, drawW, drawH);

      canvas.toBlob(
        (blob) => {
          if (cancelled) return;
          if (!blob) {
            setWebpError(
              isId ? 'Gagal mengonversi gambar ke WebP.' : 'Failed to encode image as WebP.'
            );
            return;
          }
          setWebpError('');
          setWebpSizeBytes(blob.size);
          setWebpUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return URL.createObjectURL(blob);
          });
        },
        'image/webp',
        Math.max(0.25, Math.min(1, quality / 100))
      );
    };
    img.onerror = () => {
      if (!cancelled) {
        setWebpError(isId ? 'File gambar tidak dapat dibaca.' : 'Could not decode selected image.');
      }
    };
    img.src = sourceImgUrl;

    return () => {
      cancelled = true;
    };
  }, [cornerRadius, fitMode, isId, quality, sourceImgUrl]);

  const handleLoadStickerFile = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setWebpError(
        isId ? 'Pilih file gambar (PNG, JPG, WebP, atau GIF).' : 'Please select an image file (PNG, JPG, WebP, or GIF).'
      );
      return;
    }
    setWebpError('');
    setSourceName(file.name);
    setSourceImgUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setInputFile(file.name);
    onLog('FFMPEG', `Loaded image "${file.name}" into in-browser 512×512 WebP Studio.`);
  };

  const handleDownloadSticker = () => {
    if (!webpUrl) return;
    const baseName = sourceName.replace(/\.[^.]+$/, '') || 'vortex_sticker';
    const a = document.createElement('a');
    a.href = webpUrl;
    a.download = `${baseName}-512.webp`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onLog('INFO', `Downloaded ${baseName}-512.webp (${(webpSizeBytes / 1024).toFixed(1)} KB).`);
  };

  const handleSyncExif = () => {
    onUpdateConfig({
      stickerPack: packName.trim() || 'Vortex Core',
      stickerAuthor: authorName.trim() || 'Vortex Android',
    });
    setExifSaved(true);
    onLog('INFO', `Saved sticker EXIF metadata to bot config: "${packName}" / "${authorName}".`);
    window.setTimeout(() => setExifSaved(false), 1800);
  };

  const result = useMemo(
    () =>
      buildMediaCommand({
        preset,
        inputFile,
        fps,
        maxDurationSec,
        quality,
        audioBitrateKbps,
        packName,
        authorName,
        cropSquare: preset === 'sticker-crop',
      }),
    [audioBitrateKbps, authorName, fps, inputFile, maxDurationSec, packName, preset, quality]
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(result.command);
      setCopied(true);
      onLog('FFMPEG', `Copied ${result.tool} command for preset "${preset}".`);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      onLog('INFO', 'Clipboard unavailable in this browser.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-bold text-[var(--md-on-surface)]">
          {isId ? 'Pipeline Media FFmpeg, FFprobe & ImageMagick' : 'FFmpeg, FFprobe & ImageMagick Pipeline'}
        </h2>
        <p className="mt-1 text-sm text-[var(--md-on-surface-variant)]">
          {isId
            ? 'Susun dan uji perintah native arm64-v8a yang dijalankan langsung oleh backend lokal Node.js 22 di Android 16.'
            : 'Compose and inspect native arm64-v8a commands invoked directly by the embedded Node.js 22 backend on Android 16.'}
        </p>
      </div>

      {/* Bundled Binaries Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[
          {
            name: 'FFmpeg 7.1+ (arm64-v8a)',
            roleId: 'Stiker WebP animasi, H.264 MP4, MP3 & Opus PTT',
            roleEn: 'Animated WebP stickers, H.264 MP4, MP3 & Opus PTT',
            path: 'runtime/bin/ffmpeg',
          },
          {
            name: 'FFprobe 7.1+ (arm64-v8a)',
            roleId: 'Validasi codec, FPS, durasi & stream audio sebelum konversi',
            roleEn: 'Pre-flight codec, FPS, duration & audio stream inspection',
            path: 'runtime/bin/ffprobe',
          },
          {
            name: 'ImageMagick 7.1+ (arm64-v8a)',
            roleId: 'Pemotongan 1:1 tajam, orientasi EXIF & konversi PNG',
            roleEn: 'Sharp 1:1 center crop, EXIF auto-orient & PNG decode',
            path: 'runtime/bin/magick',
          },
        ].map((bin) => (
          <GlassCard key={bin.name} compact>
            <p className="text-sm font-semibold text-[var(--md-on-surface)]">{bin.name}</p>
            <p className="mt-1 text-xs text-[var(--md-on-surface-variant)] leading-relaxed">
              {isId ? bin.roleId : bin.roleEn}
            </p>
            <p className="mt-2 text-[11px] font-mono text-[var(--md-on-surface-muted)]">{bin.path}</p>
          </GlassCard>
        ))}
      </div>

      {/* Preset Selector */}
      <GlassCard className="space-y-5">
        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setPreset(item.id);
                onLog('FFMPEG', `Selected media preset: ${item.cmd}`);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                preset === item.id
                  ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                  : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)] hover:bg-[var(--md-secondary-container)] hover:text-[var(--md-on-surface)]'
              }`}
            >
              {isId ? item.labelId : item.labelEn} · {item.cmd}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Parameters */}
          <div className="lg:col-span-5 space-y-4">
            <div>
              <label
                htmlFor="media-input-file"
                className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1"
              >
                {isId ? 'Nama File Masukan' : 'Input Filename'}
              </label>
              <input
                id="media-input-file"
                type="text"
                value={inputFile}
                onChange={(e) => setInputFile(e.target.value)}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="media-pack"
                  className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1"
                >
                  Pack EXIF
                </label>
                <input
                  id="media-pack"
                  type="text"
                  value={packName}
                  onChange={(e) => setPackName(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
                />
              </div>
              <div>
                <label
                  htmlFor="media-author"
                  className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1"
                >
                  Author EXIF
                </label>
                <input
                  id="media-author"
                  type="text"
                  value={authorName}
                  onChange={(e) => setAuthorName(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
                />
              </div>
            </div>

            <GlassButton size="sm" variant="secondary" onClick={handleSyncExif}>
              {exifSaved
                ? isId
                  ? 'EXIF Tersimpan'
                  : 'EXIF Saved'
                : isId
                  ? 'Simpan Pack/Author ke Config'
                  : 'Sync Pack/Author to Config'}
            </GlassButton>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <label htmlFor="media-fps" className="text-[var(--md-on-surface-variant)]">
                  FPS
                </label>
                <span className="font-mono tabular-nums text-[var(--md-on-surface)]">{fps} fps</span>
              </div>
              <input
                id="media-fps"
                type="range"
                min={8}
                max={24}
                value={fps}
                onChange={(e) => setFps(Number(e.target.value))}
                className="w-full accent-[var(--md-primary)]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <label htmlFor="media-duration" className="text-[var(--md-on-surface-variant)]">
                  {isId ? 'Durasi Maks. Stiker (.s+a)' : 'Max Sticker Duration (.s+a)'}
                </label>
                <span className="font-mono tabular-nums text-[var(--md-on-surface)]">{maxDurationSec}s</span>
              </div>
              <input
                id="media-duration"
                type="range"
                min={2}
                max={12}
                value={maxDurationSec}
                onChange={(e) => setMaxDurationSec(Number(e.target.value))}
                className="w-full accent-[var(--md-primary)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <label htmlFor="media-quality" className="text-[var(--md-on-surface-variant)]">
                    {isId ? 'Kualitas' : 'Quality'}
                  </label>
                  <span className="font-mono tabular-nums text-[var(--md-on-surface)]">{quality}</span>
                </div>
                <input
                  id="media-quality"
                  type="range"
                  min={25}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full accent-[var(--md-primary)]"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <label htmlFor="media-bitrate" className="text-[var(--md-on-surface-variant)]">
                    Bitrate
                  </label>
                  <span className="font-mono tabular-nums text-[var(--md-on-surface)]">{audioBitrateKbps}k</span>
                </div>
                <input
                  id="media-bitrate"
                  type="range"
                  min={32}
                  max={256}
                  step={16}
                  value={audioBitrateKbps}
                  onChange={(e) => setAudioBitrateKbps(Number(e.target.value))}
                  className="w-full accent-[var(--md-primary)]"
                />
              </div>
            </div>
          </div>

          {/* Generated Command Preview */}
          <div className="lg:col-span-7 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-[var(--md-primary)]" aria-hidden="true" />
                <span className="text-sm font-semibold text-[var(--md-on-surface)]">
                  {result.tool} · {result.outputFile}
                </span>
              </div>
              <GlassButton
                size="sm"
                icon={copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                onClick={handleCopy}
              >
                {copied ? (isId ? 'Disalin' : 'Copied') : (isId ? 'Salin Perintah' : 'Copy Command')}
              </GlassButton>
            </div>

            <p className="text-xs text-[var(--md-on-surface-muted)]">
              {isId ? result.summaryId : result.summaryEn}
            </p>

            <pre
              data-testid="media-command-preview"
              className="rounded-2xl bg-[#11121A] text-[#E6E9F4] p-4 sm:p-5 text-xs font-mono leading-relaxed overflow-x-auto border border-white/10"
            >
              <code>{result.command}</code>
            </pre>

            <div className="flex items-center gap-2 text-xs text-[var(--md-on-surface-muted)] pt-1">
              <Film className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="font-mono truncate">{result.binaryPath}</span>
            </div>
          </div>
        </div>
      </GlassCard>

      {/* In-Browser 512x512 WebP Sticker Studio */}
      <GlassCard className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Studio Stiker WebP 512×512 (Browser)' : 'In-Browser 512×512 WebP Sticker Studio'}
            </h3>
            <p className="mt-0.5 text-xs text-[var(--md-on-surface-muted)]">
              {isId
                ? 'Ubah gambar langsung menjadi stiker WhatsApp 512×512 WebP di browser tanpa mengunggah ke server.'
                : 'Convert any image directly into a 512×512 WhatsApp WebP sticker locally in your browser.'}
            </p>
          </div>
          {sourceImgUrl && (
            <div className="flex items-center gap-2">
              <GlassButton
                size="sm"
                variant="primary"
                icon={<Download className="h-3.5 w-3.5" />}
                onClick={handleDownloadSticker}
                disabled={!webpUrl}
              >
                {isId ? 'Unduh .webp' : 'Download .webp'}
              </GlassButton>
              <GlassButton
                size="sm"
                variant="ghost"
                icon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => {
                  setSourceImgUrl(null);
                  setSourceName('');
                  setSourceDims(null);
                  setWebpUrl(null);
                  setWebpSizeBytes(0);
                  setWebpError('');
                }}
              >
                {isId ? 'Hapus' : 'Clear'}
              </GlassButton>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                handleLoadStickerFile(e.dataTransfer.files?.[0]);
              }}
              onClick={() => stickerInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  stickerInputRef.current?.click();
                }
              }}
              className={`rounded-2xl border border-dashed p-6 text-center transition-colors cursor-pointer ${
                dragging
                  ? 'border-[var(--md-primary)] bg-[var(--md-secondary-container)]'
                  : 'border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] hover:bg-[var(--md-surface-container)]'
              }`}
            >
              <input
                ref={stickerInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  handleLoadStickerFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
                className="hidden"
                aria-label={isId ? 'Pilih gambar untuk stiker WebP' : 'Choose image for WebP sticker'}
              />
              <ImagePlus className="h-7 w-7 mx-auto text-[var(--md-primary)]" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-[var(--md-on-surface)]">
                {sourceName || (isId ? 'Tarik gambar atau klik untuk memilih' : 'Drop an image or click to browse')}
              </p>
              <p className="mt-1 text-xs text-[var(--md-on-surface-muted)]">
                {sourceDims
                  ? `${sourceDims.w}×${sourceDims.h} → 512×512 WebP`
                  : 'PNG · JPG · WebP · GIF'}
              </p>
            </div>

            {webpError && (
              <p className="text-xs text-[var(--lg-error-text)]" role="alert">
                {webpError}
              </p>
            )}

            <div className="space-y-3">
              <div>
                <p className="text-xs font-medium text-[var(--md-on-surface-variant)] mb-1.5">
                  {isId ? 'Mode Skala' : 'Scale Mode'}
                </p>
                <div className="inline-flex w-full p-1 rounded-xl bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)]">
                  <button
                    type="button"
                    onClick={() => setFitMode('contain')}
                    className={`flex-1 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                      fitMode === 'contain'
                        ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                        : 'text-[var(--md-on-surface-variant)]'
                    }`}
                  >
                    {isId ? 'Fit (Transparan)' : 'Fit (Transparent)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFitMode('cover')}
                    className={`flex-1 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                      fitMode === 'cover'
                        ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                        : 'text-[var(--md-on-surface-variant)]'
                    }`}
                  >
                    {isId ? 'Crop 1:1' : 'Center Crop 1:1'}
                  </button>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <label htmlFor="sticker-radius" className="text-[var(--md-on-surface-variant)]">
                    {isId ? 'Lengkungan Sudut' : 'Corner Radius'}
                  </label>
                  <span className="font-mono tabular-nums text-[var(--md-on-surface)]">{cornerRadius}px</span>
                </div>
                <input
                  id="sticker-radius"
                  type="range"
                  min={0}
                  max={256}
                  step={8}
                  value={cornerRadius}
                  onChange={(e) => setCornerRadius(Number(e.target.value))}
                  className="w-full accent-[var(--md-primary)]"
                />
              </div>

              <div className="text-xs text-[var(--md-on-surface-muted)] flex items-center justify-between pt-1">
                <span>
                  EXIF: <strong className="text-[var(--md-on-surface)]">{packName}</strong> / {authorName}
                </span>
                <span className="font-mono tabular-nums">Q{quality}</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 flex flex-col items-center justify-center rounded-2xl border border-[var(--md-outline-variant)] p-5 bg-[var(--md-surface-container-low)]">
            <div
              className="w-64 h-64 sm:w-72 sm:h-72 rounded-2xl overflow-hidden border border-[var(--lg-glass-border-strong)] flex items-center justify-center"
              style={{
                backgroundImage:
                  'linear-gradient(45deg, rgba(128,128,128,0.14) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.14) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.14) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.14) 75%)',
                backgroundSize: '20px 20px',
                backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
              }}
            >
              {webpUrl ? (
                <img
                  src={webpUrl}
                  alt={isId ? 'Pratinjau stiker WebP 512×512' : '512×512 WebP sticker preview'}
                  className="w-full h-full object-contain"
                />
              ) : (
                <p className="text-xs text-[var(--md-on-surface-muted)] px-4 text-center">
                  {isId
                    ? 'Unggah gambar untuk melihat pratinjau stiker transparan 512×512.'
                    : 'Upload an image to preview your transparent 512×512 sticker.'}
                </p>
              )}
            </div>

            {webpUrl && (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-4 text-xs font-mono tabular-nums">
                <span className="text-[var(--md-on-surface)]">512×512 px</span>
                <span
                  className={
                    webpSizeBytes <= 100 * 1024
                      ? 'text-[var(--lg-success-text)] font-semibold'
                      : 'text-[var(--lg-warning-text)] font-semibold'
                  }
                >
                  {(webpSizeBytes / 1024).toFixed(1)} KB
                </span>
                <span className="text-[var(--md-on-surface-muted)]">
                  {webpSizeBytes <= 100 * 1024
                    ? isId
                      ? 'Siap WhatsApp (≤100 KB)'
                      : 'WhatsApp Ready (≤100 KB)'
                    : isId
                      ? 'Turunkan kualitas agar ≤100 KB'
                      : 'Lower quality to fit ≤100 KB'}
                </span>
              </div>
            )}
          </div>
        </div>
      </GlassCard>
    </div>
  );
}
