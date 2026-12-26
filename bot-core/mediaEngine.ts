import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BotPlatformCapabilities } from './types.ts';
import { resolveSafeSubpath } from './security.ts';
import { extractSoundStickerAudio, MAX_SOUND_SECONDS, type ExtractedSoundStickerAudio } from './soundSticker.ts';
import { isFileExecutable, resolveYtDlpInvocation, runMediaCommand } from './mediaExecEngine.ts';

async function execFileAsync(
  command: string,
  args: string[],
  opts?: { timeout?: number; maxBuffer?: number }
): Promise<{ stdout: string; stderr: string }> {
  const res = await runMediaCommand(command, args, {
    timeoutMs: opts?.timeout,
    maxBuffer: opts?.maxBuffer,
  });
  return { stdout: res.stdout, stderr: res.stderr };
}

function locateBinary(names: string[], envOverride?: string): string | null {
  if (envOverride && fs.existsSync(envOverride) && isFileExecutable(envOverride)) {
    return envOverride;
  }
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const name of names) {
    if (path.isAbsolute(name) && fs.existsSync(name) && isFileExecutable(name)) return name;
    for (const dir of pathDirs) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate) && isFileExecutable(candidate)) return candidate;
      if (process.platform === 'win32' && fs.existsSync(candidate + '.exe')) {
        return candidate + '.exe';
      }
    }
  }
  return null;
}

export function detectJsRuntime(): { runtime: 'deno' | 'node' | 'bun' | 'quickjs'; path: string } | null {
  const deno = locateBinary(['deno']);
  if (deno) return { runtime: 'deno', path: deno };

  const node = locateBinary(['node']) ?? (fs.existsSync(process.execPath) && /node(\.exe)?$/i.test(process.execPath) ? process.execPath : null);
  if (node) return { runtime: 'node', path: node };

  const bun = locateBinary(['bun']);
  if (bun) return { runtime: 'bun', path: bun };

  const quickjs = locateBinary(['qjs', 'quickjs']);
  if (quickjs) return { runtime: 'quickjs', path: quickjs };

  return null;
}

export function detectPlatformCapabilities(): BotPlatformCapabilities {
  const ffmpeg = locateBinary(['ffmpeg'], process.env.FFMPEG_PATH);
  const ffprobe = locateBinary(['ffprobe'], process.env.FFPROBE_PATH);
  const magick = locateBinary(['magick', 'convert'], process.env.MAGICK_PATH);
  const ytResolved = resolveYtDlpInvocation(null);
  const ytDlp = ytResolved.ok ? (ytResolved.resolvedPath ?? ytResolved.command) : null;
  const jsRuntime = detectJsRuntime();
  return {
    ffmpeg,
    ffprobe,
    magick,
    ytDlp,
    geminiAvailable: Boolean(process.env.GEMINI_API_KEY?.trim()),
    jsRuntime,
  };
}

export class MediaEngine {
  private readonly tmpDir: string;

  constructor(tmpBaseDir?: string) {
    this.tmpDir = tmpBaseDir ?? path.join(os.tmpdir(), 'wa-agent-media');
    fs.mkdirSync(this.tmpDir, { recursive: true, mode: 0o700 });
  }

  getCapabilities(): BotPlatformCapabilities {
    return detectPlatformCapabilities();
  }

  private async withTempFiles<T>(
    extIn: string,
    inputBuffer: Buffer,
    extOut: string,
    fn: (inPath: string, outPath: string) => Promise<T>
  ): Promise<T> {
    const id = crypto.randomBytes(8).toString('hex');
    const inPath = resolveSafeSubpath(this.tmpDir, `${id}-in.${extIn}`);
    const outPath = resolveSafeSubpath(this.tmpDir, `${id}-out.${extOut}`);
    fs.writeFileSync(inPath, inputBuffer);
    try {
      return await fn(inPath, outPath);
    } finally {
      try {
        if (fs.existsSync(inPath)) fs.unlinkSync(inPath);
      } catch {
        // ignore cleanup error
      }
      try {
        if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
      } catch {
        // ignore cleanup error
      }
    }
  }

  async injectStickerExif(webpBuffer: Buffer, packName: string, authorName: string): Promise<Buffer> {
    try {
      const webpmuxMod = (await import('node-webpmux')) as {
        default?: { Image: new () => { load: (b: Buffer) => Promise<void>; exif: Buffer; save: (p: null) => Promise<Buffer> } };
        Image?: new () => { load: (b: Buffer) => Promise<void>; exif: Buffer; save: (p: null) => Promise<Buffer> };
      };
      const ImageCtor = webpmuxMod.Image ?? webpmuxMod.default?.Image;
      if (!ImageCtor) return webpBuffer;

      const img = new ImageCtor();
      await img.load(webpBuffer);
      const json = JSON.stringify({
        'sticker-pack-id': `wa.agent.cuya.${crypto.randomBytes(4).toString('hex')}`,
        'sticker-pack-name': packName.slice(0, 64),
        'sticker-pack-publisher': authorName.slice(0, 64),
        emojis: ['✨'],
      });
      const exifAttr = Buffer.from([
        0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
      ]);
      const jsonBuf = Buffer.from(json, 'utf8');
      const exif = Buffer.concat([exifAttr, jsonBuf]);
      exif.writeUIntLE(jsonBuf.length, 14, 4);
      img.exif = exif;
      return await img.save(null);
    } catch {
      return webpBuffer;
    }
  }

  async toStickerWebP(
    input: Buffer,
    opts: {
      inputExt: string;
      cropSquare?: boolean;
      fps?: number;
      maxDurationSec?: number;
      quality?: number;
      packName: string;
      authorName: string;
      isAnimated?: boolean;
    }
  ): Promise<Buffer> {
    const caps = this.getCapabilities();
    if (!caps.ffmpeg) {
      throw new Error('FFmpeg binary not found on this runtime.');
    }

    const quality = Math.max(25, Math.min(100, opts.quality ?? 75));
    const fps = Math.max(8, Math.min(24, opts.fps ?? 15));
    const maxDur = Math.max(1, Math.min(12, opts.maxDurationSec ?? 10));

    const filter = opts.cropSquare
      ? `scale=512:512:force_original_aspect_ratio=increase,crop=512:512${opts.isAnimated ? `,fps=${fps}` : ''}`
      : `scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:-1:-1:color=0x00000000${opts.isAnimated ? `,fps=${fps}` : ''}`;

    if (opts.isAnimated) {
      // Step down fps/quality/duration so WhatsApp accepts the animated WebP (<= ~950 KB).
      const MAX_ANIMATED_BYTES = 950 * 1024;
      const tries = [
        { fps: Math.min(15, fps), q: Math.min(60, quality), t: Math.min(8, maxDur) },
        { fps: 12, q: 40, t: 7 },
        { fps: 10, q: 25, t: 6 },
      ];
      let rawWebp: Buffer = Buffer.alloc(0);
      for (const step of tries) {
        const stepFilter = opts.cropSquare
          ? `fps=${step.fps},crop=min(iw\\,ih):min(iw\\,ih),scale=512:512`
          : `fps=${step.fps},scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000`;
        rawWebp = await this.withTempFiles(opts.inputExt, input, 'webp', async (inPath, outPath) => {
          const args = [
            '-y',
            '-t',
            String(step.t),
            '-i',
            inPath,
            '-an',
            '-vf',
            stepFilter,
            '-loop',
            '0',
            '-lossless',
            '0',
            '-vcodec',
            'libwebp',
            '-q:v',
            String(step.q),
            '-compression_level',
            '6',
            outPath,
          ];
          await execFileAsync(caps.ffmpeg!, args, { timeout: 120_000, maxBuffer: 10 * 1024 * 1024 });
          return fs.readFileSync(outPath);
        });
        if (rawWebp.length <= MAX_ANIMATED_BYTES) break;
      }
      return this.injectStickerExif(rawWebp, opts.packName, opts.authorName);
    }

    const rawWebp = await this.withTempFiles(opts.inputExt, input, 'webp', async (inPath, outPath) => {
      const args = [
        '-y',
        '-i',
        inPath,
        '-vf',
        filter,
        '-frames:v',
        '1',
        '-lossless',
        '0',
        '-vcodec',
        'libwebp',
        '-q:v',
        String(quality),
        outPath,
      ];
      await execFileAsync(caps.ffmpeg!, args, { timeout: 45_000, maxBuffer: 10 * 1024 * 1024 });
      return fs.readFileSync(outPath);
    });

    return this.injectStickerExif(rawWebp, opts.packName, opts.authorName);
  }

  async extractAudioForSoundSticker(
    input: Buffer,
    inputExt: string,
    maxSeconds = MAX_SOUND_SECONDS,
    accountId?: string
  ): Promise<ExtractedSoundStickerAudio | null> {
    const caps = this.getCapabilities();
    if (!caps.ffmpeg) throw new Error('FFmpeg binary not found on this runtime.');
    return extractSoundStickerAudio(caps.ffmpeg, input, inputExt, maxSeconds, accountId);
  }

  async extractAudioMp3(input: Buffer, inputExt: string, bitrateKbps = 128): Promise<Buffer> {
    const caps = this.getCapabilities();
    if (!caps.ffmpeg) throw new Error('FFmpeg binary not found on this runtime.');
    const br = Math.max(64, Math.min(256, bitrateKbps));
    return this.withTempFiles(inputExt, input, 'mp3', async (inPath, outPath) => {
      await execFileAsync(
        caps.ffmpeg!,
        ['-y', '-i', inPath, '-vn', '-c:a', 'libmp3lame', '-b:a', `${br}k`, '-ar', '44100', '-ac', '2', outPath],
        { timeout: 60_000 }
      );
      return fs.readFileSync(outPath);
    });
  }

  async toVoiceNoteOpus(input: Buffer, inputExt: string, audioFilter?: string): Promise<Buffer> {
    const caps = this.getCapabilities();
    if (!caps.ffmpeg) throw new Error('FFmpeg binary not found on this runtime.');
    return this.withTempFiles(inputExt, input, 'ogg', async (inPath, outPath) => {
      const args = ['-y', '-i', inPath, '-vn'];
      if (audioFilter) {
        args.push('-af', audioFilter);
      }
      args.push('-c:a', 'libopus', '-b:a', '64k', '-vbr', 'on', '-ac', '1', '-ar', '48000', '-application', 'voip', outPath);
      await execFileAsync(caps.ffmpeg!, args, { timeout: 60_000 });
      return fs.readFileSync(outPath);
    });
  }

  async stickerToPng(input: Buffer): Promise<Buffer> {
    const caps = this.getCapabilities();
    if (caps.magick) {
      return this.withTempFiles('webp', input, 'png', async (inPath, outPath) => {
        await execFileAsync(caps.magick!, [`${inPath}[0]`, outPath], { timeout: 30_000 });
        return fs.readFileSync(outPath);
      });
    }
    if (caps.ffmpeg) {
      return this.withTempFiles('webp', input, 'png', async (inPath, outPath) => {
        await execFileAsync(caps.ffmpeg!, ['-y', '-i', inPath, '-frames:v', '1', outPath], { timeout: 30_000 });
        return fs.readFileSync(outPath);
      });
    }
    throw new Error('Neither ImageMagick nor FFmpeg is available to decode WebP stickers.');
  }

  async stickerToMp4(input: Buffer, fps = 12): Promise<Buffer> {
    const caps = this.getCapabilities();
    if (!caps.ffmpeg) throw new Error('FFmpeg binary not found on this runtime.');

    // FFmpeg 4.x cannot decode animated WebP (ANIM/ANMF chunks).
    // When ImageMagick is available, coalesce frames to PNGs first, then encode MP4.
    if (caps.magick) {
      const workDir = fs.mkdtempSync(path.join(this.tmpDir, 'stk2mp4-'));
      try {
        const inPath = path.join(workDir, 'input.webp');
        const outPath = path.join(workDir, 'output.mp4');
        const framePattern = path.join(workDir, 'frame_%04d.png');
        fs.writeFileSync(inPath, input);
        await execFileAsync(caps.magick, [inPath, '-coalesce', framePattern], { timeout: 30_000 });
        const frames = fs.readdirSync(workDir).filter((f) => f.startsWith('frame_') && f.endsWith('.png'));
        if (frames.length > 0) {
          const safeFps = Math.max(6, Math.min(30, fps));
          await execFileAsync(
            caps.ffmpeg,
            [
              '-y',
              '-framerate',
              String(safeFps),
              '-i',
              framePattern,
              '-movflags',
              'faststart',
              '-pix_fmt',
              'yuv420p',
              '-vf',
              'scale=trunc(iw/2)*2:trunc(ih/2)*2',
              '-c:v',
              'libx264',
              '-crf',
              '24',
              outPath,
            ],
            { timeout: 60_000 }
          );
          return fs.readFileSync(outPath);
        }
      } catch {
        // Fall through to direct FFmpeg attempt for static WebP/GIF
      } finally {
        fs.rmSync(workDir, { recursive: true, force: true });
      }
    }

    return this.withTempFiles('webp', input, 'mp4', async (inPath, outPath) => {
      await execFileAsync(
        caps.ffmpeg!,
        ['-y', '-i', inPath, '-movflags', 'faststart', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-crf', '24', outPath],
        { timeout: 60_000 }
      );
      return fs.readFileSync(outPath);
    });
  }

  async probeMedia(input: Buffer, inputExt: string): Promise<Record<string, unknown>> {
    const caps = this.getCapabilities();
    if (!caps.ffprobe) throw new Error('FFprobe binary not found on this runtime.');
    return this.withTempFiles(inputExt, input, 'json', async (inPath) => {
      const { stdout } = await execFileAsync(
        caps.ffprobe!,
        ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', inPath],
        { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 }
      );
      return JSON.parse(stdout) as Record<string, unknown>;
    });
  }
}
