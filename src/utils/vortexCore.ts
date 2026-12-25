import type { PluginCategory, VortexPluginSpec } from '../core/vortexCatalog';
import type {
  BotRuntimeConfig,
  Language,
  MaterialYouSeedId,
  StickerCommandBinding,
  ThemeMode,
} from '../core/designTokens';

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

export interface VortexExportPluginEntry {
  id: string;
  file: string;
  category: PluginCategory;
  enabled: boolean;
  commands: string[];
}

export interface VortexExportConfig {
  botName: string;
  ownerName: string;
  ownerNumber: string;
  prefix: string;
  mode: 'private' | 'public';
  usePairingCode: boolean;
  aiName: string;
  aiGroupMode: 'private' | 'group' | 'off';
  stickerPack: string;
  stickerAuthor: string;
  autoSaveViewOnce: boolean;
  antiDeleteMode: 'off' | 'private' | 'chat';
  antiEditEnabled: boolean;
  autoReadStatus: boolean;
  autoLikeStatus: boolean;
  antiCallEnabled: boolean;
  reactionCommands: boolean;
  startupMessage: boolean;
  updateNotify: boolean;
  maxMb: number;
  maxSongMinutes: number;
  ttsLang: string;
  timezone: string;
  warnLimit: number;
  sudoNumbers: string[];
  saveEmojis: string[];
  stickerBinds: Array<{
    id: string;
    stickerHash: string;
    label: string;
    command: string;
    createdAt: string;
  }>;
  nodeVersion: string;
  baileysVersion: string;
  androidTargetSdk: number;
  abi: string;
  plugins: VortexExportPluginEntry[];
}

export interface BuildVortexExportConfigInput {
  config: Partial<BotRuntimeConfig>;
  enabledPlugins?: Record<string, boolean>;
  stickerBinds?: StickerCommandBinding[];
  plugins: VortexPluginSpec[];
  meta: {
    nodeVersion: string;
    baileysVersion: string;
    targetSdk: number;
    abi: string;
  };
}

function clampString(value: unknown, fallback: string, maxLen: number): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function buildVortexExportConfig(input: BuildVortexExportConfigInput): VortexExportConfig {
  const cfg = input.config ?? {};
  const enabledMap = input.enabledPlugins ?? {};

  const safeAntiDelete: 'off' | 'private' | 'chat' =
    cfg.antiDeleteMode === 'off' || cfg.antiDeleteMode === 'chat' ? cfg.antiDeleteMode : 'private';
  const safeAiGroup: 'private' | 'group' | 'off' =
    cfg.aiGroupMode === 'group' || cfg.aiGroupMode === 'off' ? cfg.aiGroupMode : 'private';

  const safeSudo = Array.isArray(cfg.sudoNumbers)
    ? Array.from(
        new Set(
          cfg.sudoNumbers
            .map((s) => (typeof s === 'string' ? normalizePhoneNumber(s).slice(0, 15) : ''))
            .filter((s) => s.length >= 9)
        )
      ).slice(0, 50)
    : [];

  const safeEmojis = Array.isArray(cfg.saveEmojis)
    ? cfg.saveEmojis
        .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
        .map((e) => e.trim().slice(0, 8))
        .slice(0, 12)
    : ['💾', '🔥', '😍'];

  const safeBinds = Array.isArray(input.stickerBinds)
    ? input.stickerBinds
        .filter(
          (b) =>
            b &&
            typeof b.label === 'string' &&
            typeof b.command === 'string' &&
            b.label.trim().length > 0 &&
            b.command.trim().length > 0
        )
        .slice(0, 100)
        .map((b) => ({
          id: clampString(b.id, `sb-${Date.now()}`, 40),
          stickerHash: clampString(b.stickerHash, 'sha256:custom', 64),
          label: clampString(b.label, 'Custom Sticker', 60),
          command: clampString(b.command, 'menu', 60),
          createdAt: clampString(b.createdAt, new Date().toISOString().slice(0, 10), 20),
        }))
    : [];

  const ownerDigits =
    typeof cfg.ownerNumber === 'string' ? normalizePhoneNumber(cfg.ownerNumber).slice(0, 15) : '';

  return {
    botName: clampString(cfg.botName, 'Vortex', 40),
    ownerName: clampString(cfg.ownerName, 'Owner', 40),
    ownerNumber: ownerDigits,
    prefix: clampString(cfg.prefix, '.', 3),
    mode: cfg.mode === 'public' ? 'public' : 'private',
    usePairingCode: typeof cfg.usePairingCode === 'boolean' ? cfg.usePairingCode : true,
    aiName: clampString(cfg.aiName, 'Riri', 30),
    aiGroupMode: safeAiGroup,
    stickerPack: clampString(cfg.stickerPack, 'Vortex Core', 40),
    stickerAuthor: clampString(cfg.stickerAuthor, 'Vortex Android', 40),
    autoSaveViewOnce: typeof cfg.autoSaveViewOnce === 'boolean' ? cfg.autoSaveViewOnce : true,
    antiDeleteMode: safeAntiDelete,
    antiEditEnabled: typeof cfg.antiEditEnabled === 'boolean' ? cfg.antiEditEnabled : true,
    autoReadStatus: typeof cfg.autoReadStatus === 'boolean' ? cfg.autoReadStatus : true,
    autoLikeStatus: typeof cfg.autoLikeStatus === 'boolean' ? cfg.autoLikeStatus : false,
    antiCallEnabled: typeof cfg.antiCallEnabled === 'boolean' ? cfg.antiCallEnabled : true,
    reactionCommands: typeof cfg.reactionCommands === 'boolean' ? cfg.reactionCommands : true,
    startupMessage: typeof cfg.startupMessage === 'boolean' ? cfg.startupMessage : true,
    updateNotify: typeof cfg.updateNotify === 'boolean' ? cfg.updateNotify : true,
    maxMb: clampInt(cfg.maxMb, 60, 5, 250),
    maxSongMinutes: clampInt(cfg.maxSongMinutes, 20, 1, 120),
    ttsLang: clampString(cfg.ttsLang, 'id', 10),
    timezone: clampString(cfg.timezone, 'Asia/Jakarta', 40),
    warnLimit: clampInt(cfg.warnLimit, 3, 1, 20),
    sudoNumbers: safeSudo,
    saveEmojis: safeEmojis,
    stickerBinds: safeBinds,
    nodeVersion: input.meta.nodeVersion,
    baileysVersion: input.meta.baileysVersion,
    androidTargetSdk: input.meta.targetSdk,
    abi: input.meta.abi,
    plugins: input.plugins.map((p) => ({
      id: p.id,
      file: p.file,
      category: p.category,
      enabled: typeof enabledMap[p.id] === 'boolean' ? enabledMap[p.id] : p.enabledByDefault,
      commands: p.commands.map((c) => c.name),
    })),
  };
}

export interface VortexBackupPayload {
  schemaVersion: 1;
  exportedAt: string;
  language?: Language;
  themeMode?: ThemeMode;
  seed?: MaterialYouSeedId;
  blurScale?: number;
  config: Partial<BotRuntimeConfig>;
  enabledPlugins: Record<string, boolean>;
  stickerBinds: StickerCommandBinding[];
}

export function validateBackupPayload(rawJson: string): {
  ok: true;
  data: VortexBackupPayload;
} | {
  ok: false;
  error: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON file.' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Backup root must be a JSON object.' };
  }
  const obj = parsed as Record<string, unknown>;
  const rawConfig = obj.config;
  if (!rawConfig || typeof rawConfig !== 'object') {
    return { ok: false, error: 'Missing "config" object in backup JSON.' };
  }

  const rawEnabled =
    obj.enabledPlugins && typeof obj.enabledPlugins === 'object'
      ? (obj.enabledPlugins as Record<string, unknown>)
      : {};
  const enabledPlugins: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(rawEnabled)) {
    if (typeof v === 'boolean') enabledPlugins[k] = v;
  }

  const rawBinds = Array.isArray(obj.stickerBinds) ? obj.stickerBinds : [];
  const stickerBinds: StickerCommandBinding[] = rawBinds
    .filter(
      (b): b is Record<string, unknown> =>
        Boolean(b) &&
        typeof b === 'object' &&
        typeof (b as Record<string, unknown>).label === 'string' &&
        typeof (b as Record<string, unknown>).command === 'string'
    )
    .map((b, idx) => ({
      id: typeof b.id === 'string' ? b.id : `sb-imp-${idx}`,
      stickerHash: typeof b.stickerHash === 'string' ? b.stickerHash : 'sha256:imported',
      label: String(b.label).slice(0, 60),
      command: String(b.command).slice(0, 60),
      createdAt:
        typeof b.createdAt === 'string' ? b.createdAt.slice(0, 20) : new Date().toISOString().slice(0, 10),
    }));

  const validSeeds: MaterialYouSeedId[] = ['lavender', 'ocean', 'sage', 'peach', 'monochrome'];
  const seed = validSeeds.includes(obj.seed as MaterialYouSeedId)
    ? (obj.seed as MaterialYouSeedId)
    : undefined;
  const language = obj.language === 'en' || obj.language === 'id' ? obj.language : undefined;
  const themeMode = obj.themeMode === 'dark' || obj.themeMode === 'light' ? obj.themeMode : undefined;
  const blurScale =
    typeof obj.blurScale === 'number' && Number.isFinite(obj.blurScale)
      ? Math.max(0.5, Math.min(1.4, obj.blurScale))
      : undefined;

  return {
    ok: true,
    data: {
      schemaVersion: 1,
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
      language,
      themeMode,
      seed,
      blurScale,
      config: rawConfig as Partial<BotRuntimeConfig>,
      enabledPlugins,
      stickerBinds,
    },
  };
}

export interface SimulatorContext {
  config: BotRuntimeConfig;
  enabledPlugins: Record<string, boolean>;
  stickerBinds: StickerCommandBinding[];
  plugins: VortexPluginSpec[];
  language: Language;
}

export function simulateVortexCommand(rawInput: string, ctx: SimulatorContext): string {
  const { config, enabledPlugins, stickerBinds, plugins, language } = ctx;
  const isId = language === 'id';
  const prefix = config.prefix || '.';
  const text = rawInput.trim();
  const activePlugins = plugins.filter((p) => enabledPlugins[p.id] ?? p.enabledByDefault);

  if (!text) {
    return isId ? `Ketik perintah seperti ${prefix}menu.` : `Type a command like ${prefix}menu.`;
  }

  const normalized = text.toLowerCase();
  const hasPrefix = text.startsWith(prefix);
  const body = hasPrefix ? text.slice(prefix.length).trim() : text;
  const [rawCmd = '', ...rest] = body.split(/\s+/);
  const cmd = rawCmd.toLowerCase();
  const arg = rest.join(' ').trim();

  if (cmd === 'menu' || cmd === 'help' || normalized.includes('daftar perintah')) {
    const lines = activePlugins.slice(0, 12).map((p) => {
      const sample = p.commands.slice(0, 3).map((c) => `${prefix}${c.name}`).join(', ');
      return `• ${isId ? p.titleId : p.titleEn}: ${sample}`;
    });
    const extra = activePlugins.length > 12 ? `\n… +${activePlugins.length - 12} ${isId ? 'plugin aktif lainnya' : 'more active plugins'}` : '';
    return [
      `╭─── *${config.botName.toUpperCase()} CORE* ───`,
      `│ Mode: ${config.mode} · Prefix: "${prefix}"`,
      `│ Active: ${activePlugins.length}/${plugins.length} plugins`,
      `│ Sudo: ${config.sudoNumbers.length} · Binds: ${stickerBinds.length}`,
      `╰────────────────────`,
      ...lines,
      extra,
      '',
      isId
        ? `Ketik ${prefix}alive, ${prefix}s+a, ${prefix}vv me, atau ${prefix}antidelete untuk simulasi detail.`
        : `Try ${prefix}alive, ${prefix}s+a, ${prefix}vv me, or ${prefix}antidelete for details.`,
    ]
      .filter((line) => line !== undefined)
      .join('\n');
  }

  if (cmd === 'alive' || cmd === 'ping' || cmd === 'status') {
    return [
      `⚡ *${config.botName} Core — Simulator*`,
      `Runtime: Node.js 22.14.0 · arm64-v8a (Android 16 API 36)`,
      `Socket: @whiskeysockets/baileys 7.0.2`,
      `Mode: ${config.mode} | Anti-Delete: ${config.antiDeleteMode} | AI Group: ${config.aiGroupMode}`,
      `View-Once: ${config.autoSaveViewOnce ? 'ON' : 'OFF'} | Anti-Edit: ${config.antiEditEnabled ? 'ON' : 'OFF'} | Anti-Call: ${config.antiCallEnabled ? 'ON' : 'OFF'}`,
      `Sticker EXIF: ${config.stickerPack} — ${config.stickerAuthor}`,
    ].join('\n');
  }

  if (cmd === 's' || cmd === 'sticker') {
    const modeLabel = arg === 'crop' ? 'ImageMagick 1:1 crop' : 'FFmpeg 512×512 fit + pad';
    return isId
      ? `[Simulasi Stiker] ${prefix}s${arg ? ` ${arg}` : ''}\nPipeline: ${modeLabel}\nEXIF Pack: "${config.stickerPack}" · Author: "${config.stickerAuthor}"\nCatatan: Coba tab Media FFmpeg untuk membuat & mengunduh stiker WebP 512×512 langsung di browser.`
      : `[Sticker Sim] ${prefix}s${arg ? ` ${arg}` : ''}\nPipeline: ${modeLabel}\nEXIF Pack: "${config.stickerPack}" · Author: "${config.stickerAuthor}"\nTip: Use the Media Pipeline tab to build & download a real 512×512 WebP sticker in the browser.`;
  }

  if (cmd === 's+a' || cmd === 'sa') {
    return isId
      ? `[Simulasi Stiker + Audio] ${prefix}s+a\n1. FFmpeg memotong video jadi WebP animasi 512×512 (loop 0)\n2. FFmpeg mengekstrak audio Opus 48 kHz terpisah\n3. EXIF disisipkan: "${config.stickerPack}" / "${config.stickerAuthor}"`
      : `[Sound Sticker Sim] ${prefix}s+a\n1. FFmpeg renders 512×512 animated WebP (loop 0)\n2. FFmpeg extracts paired 48 kHz Opus audio clip\n3. EXIF injected: "${config.stickerPack}" / "${config.stickerAuthor}"`;
  }

  if (cmd === 'vv' || cmd === 'viewonce') {
    const target = arg === 'me' ? `+${config.ownerNumber || 'owner'} (Owner DM)` : 'current chat';
    return isId
      ? `[Simulasi View-Once] ${prefix}vv${arg ? ` ${arg}` : ''}\nAuto-Save View-Once saat ini: ${config.autoSaveViewOnce ? 'AKTIF' : 'NONAKTIF'}\nMedia sekali lihat akan didekripsi lokal via Baileys 7.0.2 dan dikirim ke ${target}.`
      : `[View-Once Sim] ${prefix}vv${arg ? ` ${arg}` : ''}\nAuto-Save View-Once is currently: ${config.autoSaveViewOnce ? 'ON' : 'OFF'}\nMedia is decrypted locally via Baileys 7.0.2 and forwarded to ${target}.`;
  }

  if (cmd === 'antidelete') {
    const next = arg === 'off' || arg === 'chat' || arg === 'private' ? arg : config.antiDeleteMode;
    return isId
      ? `[Simulasi Anti-Delete]\nMode aktif di konfigurasi: ${config.antiDeleteMode}\nTarget simulasi: ${next} (pesan terhapus disimpan di cache lokal lalu diteruskan sesuai mode).`
      : `[Anti-Delete Sim]\nCurrent configured mode: ${config.antiDeleteMode}\nSimulated mode: ${next} (deleted messages are recovered from local cache and forwarded per mode).`;
  }

  if (cmd === 'mode') {
    return isId
      ? `Mode bot saat ini: *${config.mode}*.\nPemilik: +${config.ownerNumber || '-'} · Daftar Sudo: ${config.sudoNumbers.length} nomor.`
      : `Current bot mode: *${config.mode}*.\nOwner: +${config.ownerNumber || '-'} · Sudo list: ${config.sudoNumbers.length} number(s).`;
  }

  if (cmd === 'setcmd') {
    if (stickerBinds.length === 0) {
      return isId ? 'Belum ada ikatan stiker (.setcmd).' : 'No sticker bindings configured (.setcmd).';
    }
    const list = stickerBinds.map((b) => `• ${b.label} → ${prefix}${b.command}`).join('\n');
    return `${isId ? 'Ikatan Stiker Aktif' : 'Active Sticker Bindings'}:\n${list}`;
  }

  if (cmd === 'sudo' || cmd === 'addsudo' || cmd === 'listsudo') {
    const list = config.sudoNumbers.map((n) => `• +${n}`).join('\n') || '-';
    return `${isId ? 'Daftar Sudo Aktif' : 'Active Sudo Numbers'}:\n${list}`;
  }

  if (cmd === 'play' || cmd === 'dl' || cmd === 'ytmp3' || cmd === 'tomp3' || cmd === 'voice') {
    return isId
      ? `[Simulasi Media] ${prefix}${cmd}${arg ? ` ${arg}` : ''}\nBatas ukuran: ${config.maxMb} MB · Maks durasi lagu: ${config.maxSongMinutes} menit.\nPada APK Android, proses dilakukan oleh Node.js 22 + FFmpeg lokal (arm64-v8a).`
      : `[Media Sim] ${prefix}${cmd}${arg ? ` ${arg}` : ''}\nSize cap: ${config.maxMb} MB · Max song length: ${config.maxSongMinutes} min.\nInside the Android APK, this executes locally via Node.js 22 + FFmpeg (arm64-v8a).`;
  }

  // Match against any imported plugin command or alias
  for (const plugin of plugins) {
    const matchedCmd = plugin.commands.find(
      (c) =>
        c.name.toLowerCase() === cmd ||
        c.aliases.some((alias) => alias.toLowerCase() === cmd)
    );
    if (matchedCmd) {
      const enabled = enabledPlugins[plugin.id] ?? plugin.enabledByDefault;
      return isId
        ? `[${isId ? plugin.titleId : plugin.titleEn}] ${prefix}${matchedCmd.name}\nStatus plugin: ${enabled ? 'AKTIF' : 'NONAKTIF'}\nFungsi: ${matchedCmd.descId}\nFile: ${plugin.file} · Izin: ${plugin.permission}`
        : `[${plugin.titleEn}] ${prefix}${matchedCmd.name}\nPlugin state: ${enabled ? 'ENABLED' : 'DISABLED'}\nAction: ${matchedCmd.descEn}\nFile: ${plugin.file} · Permission: ${plugin.permission}`;
    }
  }

  // Natural language mention of runtime stack
  if (normalized.includes('node') || normalized.includes('baileys') || normalized.includes('android')) {
    return isId
      ? `Arsitektur Vortex Core Android 16 (API 36 / arm64-v8a):\n1. BotForegroundService (dataSync) menjaga proses tetap hidup.\n2. RuntimeAssetExtractor mengekstrak Node.js 22, FFmpeg, FFprobe & ImageMagick.\n3. Socket @whiskeysockets/baileys 7.0.2 memuat vortex.config.json (${activePlugins.length} plugin aktif).`
      : `Vortex Core Android 16 (API 36 / arm64-v8a) architecture:\n1. BotForegroundService (dataSync) keeps the runtime alive.\n2. RuntimeAssetExtractor unpacks Node.js 22, FFmpeg, FFprobe & ImageMagick.\n3. @whiskeysockets/baileys 7.0.2 loads vortex.config.json (${activePlugins.length} enabled plugins).`;
  }

  return isId
    ? `[Simulator Lokal] Perintah "${text}" tidak ditemukan di katalog perintah saat ini.\nKetik ${prefix}menu untuk melihat ${activePlugins.length} plugin aktif, atau konfigurasi GEMINI_API_KEY di server untuk percakapan AI bebas dengan ${config.aiName}.`
    : `[Local Simulator] Command "${text}" wasn't matched in the command catalog.\nType ${prefix}menu to inspect ${activePlugins.length} enabled plugins, or set GEMINI_API_KEY on the server for live AI chat with ${config.aiName}.`;
}
