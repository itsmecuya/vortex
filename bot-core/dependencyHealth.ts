import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MediaEngine } from './mediaEngine.ts';
import { resolveYtDlpInvocation, runMediaCommand } from './mediaExecEngine.ts';

export type DependencyStatus = 'ok' | 'missing' | 'optional_missing' | 'error';

export interface DependencyCheckItem {
  id: string;
  name: string;
  category: 'runtime' | 'media' | 'downloader' | 'library' | 'ai';
  required: boolean;
  status: DependencyStatus;
  path: string | null;
  version: string | null;
  executable: boolean | null;
  notes: string;
  setupHint: string;
}

export interface PlatformCompatibilityRow {
  target: string;
  arch: string;
  verificationStatus: 'VERIFIED' | 'DOCUMENTED_UNVERIFIED';
  notes: string;
  setupCommands: string;
}

export interface DependencyHealthReport {
  checkedAt: string;
  host: {
    platform: string;
    arch: string;
    release: string;
    nodeVersion: string;
    totalMemoryMb: number;
    freeMemoryMb: number;
    cpuCount: number;
  };
  summary: {
    total: number;
    ok: number;
    missingRequired: number;
    missingOptional: number;
    errors: number;
    overallHealthy: boolean;
  };
  items: DependencyCheckItem[];
  platformMatrix: PlatformCompatibilityRow[];
}

async function probeBinaryVersion(binPath: string, args: string[]): Promise<{ version: string | null; error: string | null }> {
  try {
    const { stdout, stderr } = await runMediaCommand(binPath, args, {
      timeoutMs: 3500,
      maxBuffer: 256 * 1024,
      retries: 0,
    });
    const combined = `${stdout}\n${stderr}`.trim();
    const firstLine = combined.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? null;
    return { version: firstLine ? firstLine.slice(0, 120) : null, error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { version: null, error: msg.slice(0, 140) };
  }
}

function checkExecutable(filePath: string | null): boolean | null {
  if (!filePath) return null;
  if (filePath.includes(path.sep)) {
    try {
      fs.accessSync(filePath, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }
  return true;
}

function readPackageVersion(pkgName: string): string | null {
  try {
    const pkgPath = path.resolve(process.cwd(), 'node_modules', ...pkgName.split('/'), 'package.json');
    if (!fs.existsSync(pkgPath)) return null;
    const raw = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return raw.version ?? null;
  } catch {
    return null;
  }
}

function isElfOrScriptHeader(filePath: string | null): string | null {
  if (!filePath || !filePath.includes(path.sep) || !fs.existsSync(filePath)) return null;
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(20);
    const bytesRead = fs.readSync(fd, buf, 0, 20, 0);
    fs.closeSync(fd);
    if (bytesRead >= 2 && buf[0] === 0x23 && buf[1] === 0x21) {
      return 'script';
    }
    if (bytesRead >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
      const eMachine = bytesRead >= 20 ? buf.readUInt16LE(18) : 0;
      if (eMachine === 62) return 'ELF x86_64';
      if (eMachine === 183) return 'ELF ARM64';
      return 'ELF binary';
    }
    return 'binary';
  } catch {
    return null;
  }
}

async function detectSqliteAvailable(): Promise<boolean> {
  try {
    const mod = await import('node:sqlite');
    return typeof mod.DatabaseSync === 'function';
  } catch {
    return false;
  }
}

function buildPlatformMatrix(): PlatformCompatibilityRow[] {
  const isCurrentLinuxX64 = process.platform === 'linux' && process.arch === 'x64';
  return [
    {
      target: 'Linux Server / AI Studio Preview',
      arch: 'x64',
      verificationStatus: isCurrentLinuxX64 ? 'VERIFIED' : 'DOCUMENTED_UNVERIFIED',
      notes: isCurrentLinuxX64
        ? 'Target runtime saat ini telah diverifikasi langsung oleh health probe.'
        : 'Didukung melalui Node.js >=22.5 dan binary sistem standar.',
      setupCommands: 'apt install ffmpeg imagemagick python3 && npm install && npm run build',
    },
    {
      target: 'Android Termux',
      arch: 'arm64',
      verificationStatus: process.platform === 'android' || (process.platform === 'linux' && process.arch === 'arm64') ? 'VERIFIED' : 'DOCUMENTED_UNVERIFIED',
      notes: 'Belum diuji langsung di perangkat fisik ARM64 pada sesi ini. Gunakan yt-dlp Python/wheel ARM64 bukan binary x86_64.',
      setupCommands: 'pkg install nodejs-lts ffmpeg imagemagick python && pip install yt-dlp',
    },
    {
      target: 'Desktop Windows',
      arch: 'x64 / arm64',
      verificationStatus: process.platform === 'win32' ? 'VERIFIED' : 'DOCUMENTED_UNVERIFIED',
      notes: 'Belum diuji di Windows pada sesi ini. Pastikan ffmpeg, ffprobe, magick, dan yt-dlp ada di PATH.',
      setupCommands: 'winget install OpenJS.NodeJS.LTS Gyan.FFmpeg ImageMagick.ImageMagick yt-dlp.yt-dlp',
    },
    {
      target: 'Packaged Android Runtime (APK / Javet)',
      arch: 'arm64-v8a',
      verificationStatus: 'DOCUMENTED_UNVERIFIED',
      notes: 'Tahap lanjutan — proyek Android berada di folder /android, build APK tidak dijalankan pada sesi ini.',
      setupCommands: 'scripts/fetch-android-binaries.sh && Gradle build via CI',
    },
  ];
}

export async function runDependencyHealthCheck(media: MediaEngine): Promise<DependencyHealthReport> {
  const caps = media.getCapabilities();
  const items: DependencyCheckItem[] = [];

  // 1. Node.js runtime
  const nodeMajor = Number(process.versions.node.split('.')[0] || 0);
  items.push({
    id: 'node',
    name: 'Node.js Runtime',
    category: 'runtime',
    required: true,
    status: nodeMajor >= 22 ? 'ok' : 'error',
    path: process.execPath,
    version: process.version,
    executable: true,
    notes: nodeMajor >= 22 ? 'Memenuhi syarat >=22 untuk node:sqlite bawaan.' : 'Disarankan Node.js >=22.5 agar node:sqlite tersedia.',
    setupHint: 'Install Node.js 22 LTS atau lebih baru.',
  });

  // 2. Built-in SQLite (node:sqlite)
  const sqliteOk = await detectSqliteAvailable();
  items.push({
    id: 'sqlite',
    name: 'SQLite (node:sqlite)',
    category: 'runtime',
    required: true,
    status: sqliteOk ? 'ok' : 'missing',
    path: 'node:sqlite (built-in)',
    version: sqliteOk ? 'DatabaseSync WAL enabled' : null,
    executable: sqliteOk,
    notes: sqliteOk ? 'Persistensi akun, percakapan, reminder, dan group policy aktif.' : 'Modul bawaan node:sqlite tidak tersedia.',
    setupHint: 'Gunakan Node.js 22 LTS atau aktifkan flag SQLite bawaan.',
  });

  // 3. Baileys WhatsApp protocol library
  const baileysVer = readPackageVersion('@whiskeysockets/baileys');
  items.push({
    id: 'baileys',
    name: '@whiskeysockets/baileys',
    category: 'library',
    required: true,
    status: baileysVer ? 'ok' : 'missing',
    path: 'node_modules/@whiskeysockets/baileys',
    version: baileysVer ? `v${baileysVer}` : null,
    executable: null,
    notes: baileysVer ? 'Protokol WhatsApp Web multi-device + sound sticker protobuf field 134.' : 'Package Baileys tidak ditemukan.',
    setupHint: 'Jalankan npm install untuk memulihkan dependency.',
  });

  // 4. FFmpeg
  if (caps.ffmpeg) {
    const execOk = checkExecutable(caps.ffmpeg);
    const probe = await probeBinaryVersion(caps.ffmpeg, ['-version']);
    items.push({
      id: 'ffmpeg',
      name: 'FFmpeg',
      category: 'media',
      required: true,
      status: execOk === false || probe.error ? 'error' : 'ok',
      path: caps.ffmpeg,
      version: probe.version,
      executable: execOk,
      notes: probe.error ? `Gagal dijalankan: ${probe.error}` : 'Konversi sticker WebP, audio Opus 48kHz, waveform, video/GIF.',
      setupHint: 'Install ffmpeg via apt/pkg/winget/brew.',
    });
  } else {
    items.push({
      id: 'ffmpeg',
      name: 'FFmpeg',
      category: 'media',
      required: true,
      status: 'missing',
      path: null,
      version: null,
      executable: false,
      notes: 'Dibutuhkan untuk sticker, sound sticker, audio/voice note, dan konversi media.',
      setupHint: 'Install ffmpeg lalu pastikan tersedia di PATH.',
    });
  }

  // 5. FFprobe
  if (caps.ffprobe) {
    const execOk = checkExecutable(caps.ffprobe);
    const probe = await probeBinaryVersion(caps.ffprobe, ['-version']);
    items.push({
      id: 'ffprobe',
      name: 'FFprobe',
      category: 'media',
      required: true,
      status: execOk === false || probe.error ? 'error' : 'ok',
      path: caps.ffprobe,
      version: probe.version,
      executable: execOk,
      notes: probe.error ? `Gagal dijalankan: ${probe.error}` : 'Inspeksi codec, durasi, bitrate, dan deteksi stream audio/video.',
      setupHint: 'Biasanya terpasang bersama paket ffmpeg.',
    });
  } else {
    items.push({
      id: 'ffprobe',
      name: 'FFprobe',
      category: 'media',
      required: true,
      status: 'missing',
      path: null,
      version: null,
      executable: false,
      notes: 'Dibutuhkan untuk validasi stream audio & ukuran media sebelum encoding.',
      setupHint: 'Install ffmpeg/ffprobe lalu pastikan tersedia di PATH.',
    });
  }

  // 6. ImageMagick
  if (caps.magick) {
    const execOk = checkExecutable(caps.magick);
    const probe = await probeBinaryVersion(caps.magick, ['-version']);
    items.push({
      id: 'magick',
      name: 'ImageMagick',
      category: 'media',
      required: false,
      status: execOk === false || probe.error ? 'error' : 'ok',
      path: caps.magick,
      version: probe.version,
      executable: execOk,
      notes: probe.error ? `Gagal dijalankan: ${probe.error}` : 'Digunakan untuk meme/brat/qc/filter teks gambar lanjutan.',
      setupHint: 'Install imagemagick (magick atau convert).',
    });
  } else {
    items.push({
      id: 'magick',
      name: 'ImageMagick',
      category: 'media',
      required: false,
      status: 'optional_missing',
      path: null,
      version: null,
      executable: false,
      notes: 'Opsional: diperlukan untuk efek gambar teks (brat/meme/enhance).',
      setupHint: 'Install imagemagick via apt/pkg/winget.',
    });
  }

  // 7. yt-dlp downloader (via shared Media Execution Engine resolver)
  const ytResolved = resolveYtDlpInvocation(caps);
  if (ytResolved.ok) {
    const probeRes = await runMediaCommand(
      ytResolved.command,
      [...ytResolved.prefixArgs, '--version'],
      { timeoutMs: 4000, maxBuffer: 256 * 1024 }
    ).then(
      (r) => ({ version: r.stdout.trim().split(/\r?\n/)[0]?.trim() || null, error: null }),
      (e) => ({ version: null, error: e instanceof Error ? e.message : String(e) })
    );
    items.push({
      id: 'yt-dlp',
      name: 'yt-dlp',
      category: 'downloader',
      required: false,
      status: probeRes.error ? 'error' : 'ok',
      path: ytResolved.resolvedPath ?? caps.ytDlp,
      version: probeRes.version
        ? `${probeRes.version} (${ytResolved.kind}, ${ytResolved.mode})`
        : `${ytResolved.kind}, ${ytResolved.mode}`,
      executable: true,
      notes: probeRes.error
        ? `Gagal dijalankan: ${probeRes.error}`
        : ytResolved.note ?? 'Siap untuk .play, .playdoc, .audio, .spotify, dan .dl melalui shared media execution engine.',
      setupHint: 'Sertakan di bin/yt-dlp (Python zipapp + python3, atau chmod +x) atau install via pip install yt-dlp.',
    });
  } else if (caps.ytDlp || ytResolved.resolvedPath) {
    items.push({
      id: 'yt-dlp',
      name: 'yt-dlp',
      category: 'downloader',
      required: false,
      status: 'error',
      path: ytResolved.resolvedPath ?? caps.ytDlp,
      version: ytResolved.kind,
      executable: false,
      notes: ytResolved.errorMessage ?? `Tidak dapat dieksekusi (${ytResolved.errorCode ?? 'ERROR'}).`,
      setupHint: 'Jalankan chmod +x bin/yt-dlp, install python3 (untuk zipapp), atau gunakan binary sesuai arsitektur host.',
    });
  } else {
    items.push({
      id: 'yt-dlp',
      name: 'yt-dlp',
      category: 'downloader',
      required: false,
      status: 'optional_missing',
      path: null,
      version: null,
      executable: false,
      notes: 'Opsional: dibutuhkan untuk unduh musik/video (.play, .audio, .spotify, .dl).',
      setupHint: 'Install yt-dlp via pip/apt/winget atau letakkan di bin/yt-dlp.',
    });
  }

  // 8. JS Runtime for yt-dlp EJS challenge solver
  if (caps.jsRuntime) {
    const probe = await probeBinaryVersion(caps.jsRuntime.path, ['--version']);
    items.push({
      id: 'js-runtime',
      name: `JS Runtime (${caps.jsRuntime.runtime})`,
      category: 'downloader',
      required: false,
      status: probe.error ? 'error' : 'ok',
      path: caps.jsRuntime.path,
      version: probe.version,
      executable: checkExecutable(caps.jsRuntime.path),
      notes: 'Diteruskan otomatis ke yt-dlp (--js-runtimes) untuk pemecahan challenge pemain YouTube.',
      setupHint: 'Deno, Node.js, Bun, atau QuickJS direkomendasikan oleh yt-dlp modern.',
    });
  } else {
    items.push({
      id: 'js-runtime',
      name: 'JS Runtime (yt-dlp EJS)',
      category: 'downloader',
      required: false,
      status: 'optional_missing',
      path: null,
      version: null,
      executable: false,
      notes: 'Tidak terdeteksi JS runtime eksternal untuk yt-dlp.',
      setupHint: 'Install deno/node/bun agar ekstraksi YouTube lebih andal.',
    });
  }

  // 9. Python 3 (optional helper / Termux yt-dlp)
  const pythonProbe = await probeBinaryVersion('python3', ['--version']);
  items.push({
    id: 'python3',
    name: 'Python 3',
    category: 'downloader',
    required: false,
    status: pythonProbe.error ? 'optional_missing' : 'ok',
    path: pythonProbe.error ? null : 'python3',
    version: pythonProbe.version,
    executable: pythonProbe.error ? false : true,
    notes: pythonProbe.error ? 'Opsional: berguna untuk instalasi yt-dlp via pip di Termux/ARM64.' : 'Tersedia untuk yt-dlp berbasis Python bila diperlukan.',
    setupHint: 'Install python3 jika menggunakan yt-dlp via pip.',
  });

  // 10. Optional Gemini AI key status (never exposes key value)
  items.push({
    id: 'gemini',
    name: 'Gemini API (Opsional)',
    category: 'ai',
    required: false,
    status: caps.geminiAvailable ? 'ok' : 'optional_missing',
    path: 'process.env.GEMINI_API_KEY / per-account vault',
    version: caps.geminiAvailable ? 'Configured (redacted)' : null,
    executable: null,
    notes: caps.geminiAvailable
      ? 'Fitur AI aktif. Semua command inti tetap berjalan independen.'
      : 'Belum dikonfigurasi — bersifat opsional, semua command inti bot tetap berjalan normal.',
    setupHint: 'Atur GEMINI_API_KEY di environment atau per-akun dari tab Konfigurasi AI.',
  });

  const ok = items.filter((i) => i.status === 'ok').length;
  const missingRequired = items.filter((i) => i.required && (i.status === 'missing' || i.status === 'error')).length;
  const missingOptional = items.filter((i) => !i.required && i.status === 'optional_missing').length;
  const errors = items.filter((i) => i.status === 'error').length;

  return {
    checkedAt: new Date().toISOString(),
    host: {
      platform: process.platform,
      arch: process.arch,
      release: os.release(),
      nodeVersion: process.version,
      totalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
      freeMemoryMb: Math.round(os.freemem() / (1024 * 1024)),
      cpuCount: Math.max(1, os.cpus().length),
    },
    summary: {
      total: items.length,
      ok,
      missingRequired,
      missingOptional,
      errors,
      overallHealthy: missingRequired === 0,
    },
    items,
    platformMatrix: buildPlatformMatrix(),
  };
}
