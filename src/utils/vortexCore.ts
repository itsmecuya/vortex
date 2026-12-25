import type { PluginCategory, VortexPluginSpec } from '../core/vortexCatalog';

export function normalizePhoneNumber(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function isValidWhatsAppPhone(raw: string): boolean {
  const digits = normalizePhoneNumber(raw);
  return digits.length >= 9 && digits.length <= 15;
}

export function generatePairingCode(seed?: number): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let state = seed !== undefined ? Math.abs(Math.floor(seed)) || 1337 : Math.floor(Math.random() * 0xffffffff);
  const nextChar = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return alphabet[state % alphabet.length];
  };
  let left = '';
  let right = '';
  for (let i = 0; i < 4; i++) {
    left += nextChar();
    right += nextChar();
  }
  return `${left}-${right}`;
}

export interface SessionExportPayload {
  version: string;
  engine: string;
  nodeVersion: string;
  phone: string;
  botName: string;
  exportedAt: string;
  deviceId: string;
}

function toBase64Utf8(input: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(input, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function fromBase64Utf8(input: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(input, 'base64').toString('utf8');
  }
  const binary = atob(input);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeVortexSessionId(payload: SessionExportPayload): string {
  const json = JSON.stringify(payload);
  return `VORTEX:~${toBase64Utf8(json)}`;
}

export function decodeVortexSessionId(token: string): SessionExportPayload | null {
  const trimmed = token.trim();
  if (!trimmed.startsWith('VORTEX:~')) {
    return null;
  }
  const rawB64 = trimmed.slice('VORTEX:~'.length);
  if (!rawB64) {
    return null;
  }
  try {
    const parsed = JSON.parse(fromBase64Utf8(rawB64)) as Partial<SessionExportPayload>;
    if (
      typeof parsed.phone !== 'string' ||
      typeof parsed.engine !== 'string' ||
      typeof parsed.version !== 'string' ||
      typeof parsed.botName !== 'string'
    ) {
      return null;
    }
    return {
      version: parsed.version,
      engine: parsed.engine,
      nodeVersion: typeof parsed.nodeVersion === 'string' ? parsed.nodeVersion : '22.x',
      phone: normalizePhoneNumber(parsed.phone),
      botName: parsed.botName,
      exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
      deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : 'arm64-android',
    };
  } catch {
    return null;
  }
}

export type MediaPresetId =
  | 'sticker-fit'
  | 'sticker-crop'
  | 'sticker-sound'
  | 'to-mp3'
  | 'voice-ptt'
  | 'to-video'
  | 'to-img'
  | 'probe-info';

export interface MediaCommandOptions {
  preset: MediaPresetId;
  inputFile: string;
  fps: number;
  maxDurationSec: number;
  quality: number;
  audioBitrateKbps: number;
  packName: string;
  authorName: string;
  cropSquare: boolean;
}

export interface MediaCommandResult {
  tool: 'ffmpeg' | 'ffprobe' | 'imagemagick';
  summaryId: string;
  summaryEn: string;
  command: string;
  outputFile: string;
  binaryPath: string;
}

function sanitizeFilename(name: string, fallback: string): string {
  const cleaned = name.trim().replace(/[^a-zA-Z0-9._-]/g, '_');
  return cleaned || fallback;
}

function escapeShellArg(value: string): string {
  return `"${value.replace(/["\\$`]/g, '')}"`;
}

export function buildMediaCommand(opts: MediaCommandOptions): MediaCommandResult {
  const input = sanitizeFilename(opts.inputFile, 'input.mp4');
  const fps = Math.max(8, Math.min(24, Math.round(opts.fps)));
  const duration = Math.max(1, Math.min(12, Math.round(opts.maxDurationSec)));
  const quality = Math.max(25, Math.min(100, Math.round(opts.quality)));
  const bitrate = Math.max(32, Math.min(320, Math.round(opts.audioBitrateKbps)));
  const pack = escapeShellArg(opts.packName.trim() || 'Vortex Core');
  const author = escapeShellArg(opts.authorName.trim() || 'Vortex Android');

  switch (opts.preset) {
    case 'sticker-fit':
      return {
        tool: 'ffmpeg',
        binaryPath: '$APP_FILES/runtime/bin/ffmpeg',
        outputFile: 'sticker_out.webp',
        summaryId: 'Stiker WebP 512×512 proporsional (padding transparan)',
        summaryEn: 'Proportional 512×512 WebP sticker with transparent padding',
        command: `ffmpeg -y -i ${input} -vf "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:-1:-1:color=0x00000000,fps=${fps}" -loop 0 -preset default -an -vsync 0 -q:v ${quality} sticker_out.webp && node lib/exif.js sticker_out.webp ${pack} ${author}`,
      };
    case 'sticker-crop':
      return {
        tool: 'imagemagick',
        binaryPath: '$APP_FILES/runtime/bin/magick',
        outputFile: 'sticker_crop.webp',
        summaryId: 'Stiker persegi 1:1 penuh via ImageMagick arm64-v8a',
        summaryEn: 'Full 1:1 square-cropped sticker via arm64-v8a ImageMagick',
        command: `magick ${input} -auto-orient -resize "512x512^" -gravity center -extent 512x512 -quality ${quality} -define webp:method=6 sticker_crop.webp && node lib/exif.js sticker_crop.webp ${pack} ${author}`,
      };
    case 'sticker-sound':
      return {
        tool: 'ffmpeg',
        binaryPath: '$APP_FILES/runtime/bin/ffmpeg',
        outputFile: 'sticker_sound.webp',
        summaryId: `Stiker animasi (.s+a) hingga ${duration}d + trek audio Opus terpisah`,
        summaryEn: `Animated sticker (.s+a) up to ${duration}s + paired Opus audio track`,
        command: `ffmpeg -y -t ${duration} -i ${input} -vf "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:-1:-1:color=0x00000000,fps=${fps}" -loop 0 -q:v ${quality} -an sticker_sound.webp && ffmpeg -y -t ${duration} -i ${input} -vn -c:a libopus -b:a ${bitrate}k -ar 48000 sticker_sound.ogg`,
      };
    case 'to-mp3':
      return {
        tool: 'ffmpeg',
        binaryPath: '$APP_FILES/runtime/bin/ffmpeg',
        outputFile: 'extracted_audio.mp3',
        summaryId: `Ekstrak trek audio MP3 ${bitrate} kbps (.tomp3)`,
        summaryEn: `Extract ${bitrate} kbps MP3 audio track (.tomp3)`,
        command: `ffmpeg -y -i ${input} -vn -c:a libmp3lame -b:a ${bitrate}k -ar 44100 -ac 2 extracted_audio.mp3`,
      };
    case 'voice-ptt':
      return {
        tool: 'ffmpeg',
        binaryPath: '$APP_FILES/runtime/bin/ffmpeg',
        outputFile: 'voice_note.ogg',
        summaryId: 'Enkode Voice Note WhatsApp PTT (Opus mono 48 kHz)',
        summaryEn: 'Encode WhatsApp PTT voice note (Opus mono 48 kHz)',
        command: `ffmpeg -y -i ${input} -vn -c:a libopus -b:a ${Math.min(bitrate, 96)}k -vbr on -ac 1 -ar 48000 -application voip voice_note.ogg`,
      };
    case 'to-video':
      return {
        tool: 'ffmpeg',
        binaryPath: '$APP_FILES/runtime/bin/ffmpeg',
        outputFile: 'sticker_video.mp4',
        summaryId: 'Konversi stiker animasi/GIF menjadi MP4 H.264 kompatibel WhatsApp',
        summaryEn: 'Convert animated sticker or GIF into WhatsApp-compatible H.264 MP4',
        command: `ffmpeg -y -i ${input} -movflags faststart -pix_fmt yuv420p -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" -c:v libx264 -crf 24 sticker_video.mp4`,
      };
    case 'to-img':
      return {
        tool: 'imagemagick',
        binaryPath: '$APP_FILES/runtime/bin/magick',
        outputFile: 'sticker_frame.png',
        summaryId: 'Ekstrak frame stiker WebP menjadi gambar PNG jernih',
        summaryEn: 'Decode WebP sticker frame into a crisp PNG image',
        command: `magick "${input}[0]" -strip -background none -flatten sticker_frame.png`,
      };
    case 'probe-info':
      return {
        tool: 'ffprobe',
        binaryPath: '$APP_FILES/runtime/bin/ffprobe',
        outputFile: 'media_probe.json',
        summaryId: 'Inspeksi codec, resolusi, FPS, dan durasi media sebelum pemrosesan',
        summaryEn: 'Inspect codec, resolution, FPS, and duration prior to processing',
        command: `ffprobe -v quiet -print_format json -show_format -show_streams ${input} > media_probe.json`,
      };
  }
}

export function filterVortexPlugins(
  plugins: VortexPluginSpec[],
  category: 'All' | PluginCategory,
  query: string
): VortexPluginSpec[] {
  const q = query.trim().toLowerCase();
  return plugins.filter((plugin) => {
    if (category !== 'All' && plugin.category !== category) {
      return false;
    }
    if (!q) {
      return true;
    }
    const inPlugin =
      plugin.id.toLowerCase().includes(q) ||
      plugin.titleId.toLowerCase().includes(q) ||
      plugin.titleEn.toLowerCase().includes(q) ||
      plugin.summaryId.toLowerCase().includes(q) ||
      plugin.summaryEn.toLowerCase().includes(q);
    if (inPlugin) {
      return true;
    }
    return plugin.commands.some(
      (cmd) =>
        cmd.name.toLowerCase().includes(q) ||
        cmd.aliases.some((alias) => alias.toLowerCase().includes(q)) ||
        cmd.descId.toLowerCase().includes(q) ||
        cmd.descEn.toLowerCase().includes(q)
    );
  });
}

export function formatUptime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export function countTotalCommands(plugins: VortexPluginSpec[]): number {
  return plugins.reduce((sum, p) => sum + p.commands.length, 0);
}
