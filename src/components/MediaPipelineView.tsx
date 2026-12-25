import React, { useMemo, useState } from 'react';
import { Check, Copy, Film, Terminal } from 'lucide-react';
import type { BotRuntimeConfig, Language } from '../core/designTokens';
import {
  buildMediaCommand,
  type MediaPresetId,
} from '../utils/vortexCore';
import { GlassButton, GlassCard } from './LiquidGlass';

export interface MediaPipelineViewProps {
  language: Language;
  config: BotRuntimeConfig;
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

export function MediaPipelineView({ language, config, onLog }: MediaPipelineViewProps) {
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
    </div>
  );
}
