/**
 * Shared Media Execution Engine for WA AGENT.
 *
 * Centralizes dynamic executable resolution, format/architecture validation,
 * safe child-process execution (argument arrays only, zero shell interpolation),
 * interpreter-based fallback for Python zipapps (e.g., `bin/yt-dlp` lacking +x
 * or mounted on a `noexec` filesystem), timeout/cancellation, bounded retry,
 * stderr diagnostics, temp-file cleanup, and integrity checks.
 *
 * All media commands (.play, .playdoc, .audio, .dl, .spotify, .sticker, .s+a,
 * .toimg, .tovideo, .tomp3, .voice, .tts) route through this shared layer.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BotPlatformCapabilities } from './types.ts';
import { sanitizeErrorMessage } from './logger.ts';

export type BinaryKind =
  | 'python_zipapp'
  | 'python_script'
  | 'shell_script'
  | 'elf_x86_64'
  | 'elf_arm64'
  | 'elf_other'
  | 'pe_windows'
  | 'unknown';

export type MediaExecErrorCode =
  | 'EACCES'
  | 'ENOENT'
  | 'ARCH_MISMATCH'
  | 'MISSING_INTERPRETER'
  | 'FFMPEG_MISSING'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'INVALID_MEDIA'
  | 'NETWORK_ERROR'
  | 'EXEC_FAILED';

export class MediaExecError extends Error {
  public readonly code: MediaExecErrorCode;
  public readonly binary: string;
  public readonly stderr: string;
  public readonly exitCode: number | null;
  public readonly killed: boolean;
  public readonly causeCode: string | null;

  constructor(params: {
    code: MediaExecErrorCode;
    message: string;
    binary: string;
    stderr?: string;
    exitCode?: number | null;
    killed?: boolean;
    causeCode?: string | null;
  }) {
    super(sanitizeErrorMessage(params.message));
    this.name = 'MediaExecError';
    this.code = params.code;
    this.binary = params.binary;
    this.stderr = sanitizeErrorMessage(params.stderr ?? '').slice(0, 1200);
    this.exitCode = params.exitCode ?? null;
    this.killed = Boolean(params.killed);
    this.causeCode = params.causeCode ?? null;
  }
}

export interface BinaryInspection {
  path: string;
  exists: boolean;
  executable: boolean;
  kind: BinaryKind;
  shebang: string | null;
  archCompatible: boolean;
  note: string | null;
}

export interface ResolvedInvocation {
  ok: boolean;
  command: string;
  prefixArgs: string[];
  resolvedPath: string | null;
  mode: 'direct' | 'python_interpreter' | 'unavailable';
  kind: BinaryKind;
  errorCode?: MediaExecErrorCode;
  errorMessage?: string;
  note?: string;
}

export interface RunMediaCommandOptions {
  timeoutMs?: number;
  maxBuffer?: number;
  signal?: AbortSignal;
  retries?: number;
  retryDelayMs?: number;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  /** Internal injection hook for deterministic unit tests. */
  execImpl?: (
    command: string,
    args: string[],
    options: { timeout: number; maxBuffer: number; windowsHide: boolean; signal?: AbortSignal; env?: NodeJS.ProcessEnv; cwd?: string }
  ) => Promise<{ stdout: string; stderr: string }>;
}

export interface RunMediaCommandResult {
  stdout: string;
  stderr: string;
  command: string;
  attempts: number;
  durationMs: number;
}

function findInPath(names: string[], envOverride?: string): string | null {
  if (envOverride && fs.existsSync(envOverride)) {
    return envOverride;
  }
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const name of names) {
    if (path.isAbsolute(name) && fs.existsSync(name)) return name;
    for (const dir of pathDirs) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
      if (process.platform === 'win32' && fs.existsSync(candidate + '.exe')) {
        return candidate + '.exe';
      }
    }
  }
  return null;
}

export function isFileExecutable(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function inspectBinary(filePath: string, hostArch: string = process.arch): BinaryInspection {
  if (!filePath || !fs.existsSync(filePath)) {
    return {
      path: filePath,
      exists: false,
      executable: false,
      kind: 'unknown',
      shebang: null,
      archCompatible: false,
      note: 'File does not exist.',
    };
  }

  const executable = isFileExecutable(filePath);
  let kind: BinaryKind = 'unknown';
  let shebang: string | null = null;
  let archCompatible = true;
  let note: string | null = null;

  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(128);
    const bytesRead = fs.readSync(fd, buf, 0, 128, 0);
    fs.closeSync(fd);

    if (bytesRead >= 2 && buf[0] === 0x23 && buf[1] === 0x21) {
      const nl = buf.indexOf(0x0a);
      shebang = buf.subarray(0, nl > 0 ? nl : bytesRead).toString('utf8').trim();
      const hasZipAfter =
        nl >= 0 &&
        bytesRead > nl + 4 &&
        buf[nl + 1] === 0x50 &&
        buf[nl + 2] === 0x4b;
      if (/python/i.test(shebang)) {
        kind = hasZipAfter ? 'python_zipapp' : 'python_script';
      } else {
        kind = 'shell_script';
      }
    } else if (bytesRead >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
      const eMachine = bytesRead >= 20 ? buf.readUInt16LE(18) : 0;
      if (eMachine === 62) {
        kind = 'elf_x86_64';
        if (hostArch !== 'x64') {
          archCompatible = false;
          note = `ELF x86_64 binary cannot execute on host architecture "${hostArch}".`;
        }
      } else if (eMachine === 183) {
        kind = 'elf_arm64';
        if (hostArch !== 'arm64') {
          archCompatible = false;
          note = `ELF ARM64 binary cannot execute on host architecture "${hostArch}".`;
        }
      } else {
        kind = 'elf_other';
      }
    } else if (bytesRead >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) {
      kind = 'pe_windows';
      if (process.platform !== 'win32') {
        archCompatible = false;
        note = `Windows PE executable cannot run on platform "${process.platform}".`;
      }
    }
  } catch (err) {
    note = err instanceof Error ? err.message : String(err);
  }

  return {
    path: filePath,
    exists: true,
    executable,
    kind,
    shebang,
    archCompatible,
    note,
  };
}

export function locatePythonInterpreter(customPath?: string | null): string | null {
  if (customPath && fs.existsSync(customPath) && isFileExecutable(customPath)) {
    return customPath;
  }
  const candidate = findInPath(
    process.platform === 'win32' ? ['python3.exe', 'python.exe', 'py.exe'] : ['python3', 'python'],
    process.env.PYTHON_PATH
  );
  if (candidate && isFileExecutable(candidate)) return candidate;
  return null;
}

/**
 * Checks whether a directory mount includes `noexec` (best-effort on Linux).
 */
export function isPathOnNoExecMount(targetPath: string): boolean {
  if (process.platform !== 'linux') return false;
  try {
    const abs = path.resolve(targetPath);
    const mounts = fs.readFileSync('/proc/mounts', 'utf8').split('\n');
    let bestMount = '';
    let bestOpts = '';
    for (const line of mounts) {
      const parts = line.split(/\s+/);
      if (parts.length < 4) continue;
      const mountPoint = parts[1];
      const opts = parts[3];
      if ((abs === mountPoint || abs.startsWith(mountPoint === '/' ? '/' : `${mountPoint}/`)) && mountPoint.length > bestMount.length) {
        bestMount = mountPoint;
        bestOpts = opts;
      }
    }
    return bestOpts.split(',').includes('noexec');
  } catch {
    return false;
  }
}

/**
 * Resolves yt-dlp cleanly across YTDLP_PATH, PATH, and `<cwd>/bin/yt-dlp(.exe)`.
 * For Python zipapps/scripts (the official cross-platform yt-dlp release), it
 * automatically falls back to `python3 <path>` when execute permission (+x) is
 * stripped or the filesystem is mounted `noexec` — preventing `EACCES`.
 */
export function resolveYtDlpInvocation(
  caps?: Pick<BotPlatformCapabilities, 'ytDlp'> | null,
  opts?: {
    overridePath?: string | null;
    pythonPath?: string | null;
    hostArch?: string;
    simulateNoExec?: boolean;
    strictOverride?: boolean;
  }
): ResolvedInvocation {
  const candidates: string[] = [];
  if (opts?.overridePath) candidates.push(opts.overridePath);
  if (!opts?.strictOverride) {
    if (process.env.YTDLP_PATH) candidates.push(process.env.YTDLP_PATH);
    if (caps?.ytDlp) candidates.push(caps.ytDlp);
    const pathHit = findInPath(process.platform === 'win32' ? ['yt-dlp.exe', 'yt-dlp'] : ['yt-dlp']);
    if (pathHit) candidates.push(pathHit);
    const localBin = path.resolve(process.cwd(), 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
    candidates.push(localBin);
  }

  const uniqueCandidates = Array.from(new Set(candidates.filter(Boolean)));
  let firstProblem: ResolvedInvocation | null = null;

  for (const candidate of uniqueCandidates) {
    if (!fs.existsSync(candidate)) continue;
    const info = inspectBinary(candidate, opts?.hostArch);
    if (!info.archCompatible) {
      firstProblem ??= {
        ok: false,
        command: candidate,
        prefixArgs: [],
        resolvedPath: candidate,
        mode: 'unavailable',
        kind: info.kind,
        errorCode: 'ARCH_MISMATCH',
        errorMessage: info.note ?? `Architecture mismatch for "${candidate}".`,
      };
      continue;
    }

    const noExec = Boolean(opts?.simulateNoExec) || isPathOnNoExecMount(candidate);
    const isPython = info.kind === 'python_zipapp' || info.kind === 'python_script';

    // Direct execution works when executable bit is set and mount is not noexec
    if (info.executable && !noExec) {
      // Even with +x, Python scripts still need python3 present to satisfy shebang
      if (isPython) {
        const py = locatePythonInterpreter(opts?.pythonPath);
        if (!py) {
          firstProblem ??= {
            ok: false,
            command: candidate,
            prefixArgs: [],
            resolvedPath: candidate,
            mode: 'unavailable',
            kind: info.kind,
            errorCode: 'MISSING_INTERPRETER',
            errorMessage: `yt-dlp (${info.kind}) requires Python 3, which was not found on PATH.`,
          };
          continue;
        }
      }
      return {
        ok: true,
        command: candidate,
        prefixArgs: [],
        resolvedPath: candidate,
        mode: 'direct',
        kind: info.kind,
      };
    }

    // Fallback: execute Python zipapp/script through python3 interpreter (avoids EACCES / noexec!)
    if (isPython) {
      const py = locatePythonInterpreter(opts?.pythonPath);
      if (py) {
        return {
          ok: true,
          command: py,
          prefixArgs: [candidate],
          resolvedPath: candidate,
          mode: 'python_interpreter',
          kind: info.kind,
          note: noExec
            ? `Running yt-dlp via ${path.basename(py)} because filesystem mount is noexec.`
            : `Running yt-dlp via ${path.basename(py)} because file lacks executable permission (+x).`,
        };
      }
      firstProblem ??= {
        ok: false,
        command: candidate,
        prefixArgs: [],
        resolvedPath: candidate,
        mode: 'unavailable',
        kind: info.kind,
        errorCode: 'MISSING_INTERPRETER',
        errorMessage: `yt-dlp (${candidate}) is a Python script without +x and python3 is missing on this runtime.`,
      };
      continue;
    }

    // Non-Python native binary without +x or on noexec mount
    firstProblem ??= {
      ok: false,
      command: candidate,
      prefixArgs: [],
      resolvedPath: candidate,
      mode: 'unavailable',
      kind: info.kind,
      errorCode: 'EACCES',
      errorMessage: noExec
        ? `yt-dlp (${candidate}) is on a noexec filesystem and is not a Python script.`
        : `yt-dlp (${candidate}) lacks executable permission (+x). Run chmod +x or install yt-dlp via Python/package manager.`,
    };
  }

  return (
    firstProblem ?? {
      ok: false,
      command: 'yt-dlp',
      prefixArgs: [],
      resolvedPath: null,
      mode: 'unavailable',
      kind: 'unknown',
      errorCode: 'ENOENT',
      errorMessage: 'yt-dlp was not found in YTDLP_PATH, PATH, or bin/yt-dlp.',
    }
  );
}

/**
 * Classifies child-process execution errors into exact, actionable categories.
 */
export function classifyExecError(err: unknown, binaryName: string): MediaExecError {
  if (err instanceof MediaExecError) return err;
  const e = err as {
    code?: string | number;
    message?: string;
    stderr?: string;
    killed?: boolean;
    signal?: string;
    name?: string;
  } | null;

  const stderr = typeof e?.stderr === 'string' ? e.stderr : '';
  const msg = typeof e?.message === 'string' ? e.message : String(err);
  const lower = `${msg}\n${stderr}`.toLowerCase();
  const rawCode = e?.code !== undefined ? String(e.code) : null;

  if (e?.name === 'AbortError' || rawCode === 'ABORT_ERR') {
    return new MediaExecError({
      code: 'CANCELLED',
      message: `${binaryName} execution was cancelled.`,
      binary: binaryName,
      stderr,
      causeCode: rawCode,
    });
  }

  if (e?.killed || rawCode === 'ETIMEDOUT' || lower.includes('timed out')) {
    return new MediaExecError({
      code: 'TIMEOUT',
      message: `${binaryName} timed out before finishing.`,
      binary: binaryName,
      stderr,
      killed: true,
      causeCode: rawCode,
    });
  }

  if (rawCode === 'EACCES' || lower.includes('eacces') || lower.includes('permission denied')) {
    return new MediaExecError({
      code: 'EACCES',
      message: `Permission denied (EACCES) while executing ${binaryName}. Check executable bit (+x), filesystem noexec mount, or run via python3 for Python zipapps.`,
      binary: binaryName,
      stderr,
      causeCode: rawCode,
    });
  }

  if (rawCode === 'ENOEXEC' || rawCode === 'EFTYPE' || lower.includes('exec format error')) {
    return new MediaExecError({
      code: 'ARCH_MISMATCH',
      message: `Executable format/architecture mismatch while running ${binaryName} on ${process.platform}/${process.arch}.`,
      binary: binaryName,
      stderr,
      causeCode: rawCode,
    });
  }

  if (rawCode === 'ENOENT' || lower.includes('enoent')) {
    if (/python3?|env:\s*['"]?python/i.test(lower)) {
      return new MediaExecError({
        code: 'MISSING_INTERPRETER',
        message: `Missing Python 3 interpreter required by ${binaryName}.`,
        binary: binaryName,
        stderr,
        causeCode: rawCode,
      });
    }
    if (/ffmpeg|ffprobe/i.test(binaryName)) {
      return new MediaExecError({
        code: 'FFMPEG_MISSING',
        message: `${binaryName} binary not found on this runtime.`,
        binary: binaryName,
        stderr,
        causeCode: rawCode,
      });
    }
    return new MediaExecError({
      code: 'ENOENT',
      message: `Executable "${binaryName}" was not found on this runtime.`,
      binary: binaryName,
      stderr,
      causeCode: rawCode,
    });
  }

  return new MediaExecError({
    code: 'EXEC_FAILED',
    message: msg || `${binaryName} exited with an error.`,
    binary: binaryName,
    stderr,
    exitCode: typeof e?.code === 'number' ? e.code : null,
    killed: Boolean(e?.killed),
    causeCode: rawCode,
  });
}

function defaultExec(
  command: string,
  args: string[],
  options: { timeout: number; maxBuffer: number; windowsHide: boolean; signal?: AbortSignal; env?: NodeJS.ProcessEnv; cwd?: string }
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (err, stdout, stderr) => {
      if (err) {
        const enriched = err as Error & { stdout?: string; stderr?: string };
        enriched.stdout = String(stdout ?? '');
        enriched.stderr = String(stderr ?? '');
        reject(enriched);
        return;
      }
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

/**
 * Safely runs an external media tool with argument arrays (never via shell),
 * timeout, cancellation, bounded retry, and structured error classification.
 */
export async function runMediaCommand(
  command: string,
  args: string[],
  opts?: RunMediaCommandOptions
): Promise<RunMediaCommandResult> {
  const execFn = opts?.execImpl ?? defaultExec;
  const timeout = Math.max(1000, Math.min(300_000, opts?.timeoutMs ?? 60_000));
  const maxBuffer = opts?.maxBuffer ?? 20 * 1024 * 1024;
  const maxRetries = Math.max(0, Math.min(3, opts?.retries ?? 0));
  const retryDelayMs = Math.max(50, Math.min(5000, opts?.retryDelayMs ?? 300));
  const started = Date.now();
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    if (opts?.signal?.aborted) {
      throw new MediaExecError({
        code: 'CANCELLED',
        message: `${path.basename(command)} execution cancelled before start.`,
        binary: path.basename(command),
      });
    }
    try {
      const res = await execFn(command, args, {
        timeout,
        maxBuffer,
        windowsHide: true,
        signal: opts?.signal,
        env: opts?.env,
        cwd: opts?.cwd,
      });
      return {
        stdout: res.stdout,
        stderr: res.stderr,
        command,
        attempts: attempt,
        durationMs: Date.now() - started,
      };
    } catch (err) {
      // Pass through yt-dlp exit code 101 cleanly inside callers that inspect cause
      const e = err as { code?: number; stdout?: string };
      if (e?.code === 101 && e.stdout) {
        return {
          stdout: String(e.stdout),
          stderr: '',
          command,
          attempts: attempt,
          durationMs: Date.now() - started,
        };
      }
      lastError = err;
      const classified = classifyExecError(err, path.basename(command));
      const nonRetryable =
        classified.code === 'EACCES' ||
        classified.code === 'ENOENT' ||
        classified.code === 'ARCH_MISMATCH' ||
        classified.code === 'MISSING_INTERPRETER' ||
        classified.code === 'CANCELLED';
      if (nonRetryable || attempt > maxRetries) {
        throw classified;
      }
      await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
    }
  }
  throw classifyExecError(lastError, path.basename(command));
}

/**
 * Verifies a downloaded/converted media file exists, is non-empty, and removes
 * partial `.part`/`.ytdl`/`.tmp` artifacts from a directory.
 */
export function cleanupPartialArtifacts(dirPath: string): number {
  let removed = 0;
  if (!fs.existsSync(dirPath)) return 0;
  try {
    for (const entry of fs.readdirSync(dirPath)) {
      if (entry.endsWith('.part') || entry.endsWith('.ytdl') || entry.endsWith('.tmp')) {
        try {
          fs.unlinkSync(path.join(dirPath, entry));
          removed += 1;
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
  return removed;
}

export function verifyMediaFile(filePath: string, minBytes = 1): { ok: boolean; sizeBytes: number; error?: string } {
  try {
    if (!fs.existsSync(filePath)) {
      return { ok: false, sizeBytes: 0, error: 'Media file does not exist.' };
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      return { ok: false, sizeBytes: 0, error: 'Media path is not a regular file.' };
    }
    if (stat.size < minBytes) {
      return { ok: false, sizeBytes: stat.size, error: `Media file is empty or truncated (${stat.size} bytes).` };
    }
    return { ok: true, sizeBytes: stat.size };
  } catch (err) {
    return { ok: false, sizeBytes: 0, error: sanitizeErrorMessage(err) };
  }
}

export function ensureWritableTempDir(subName = 'wa-agent-media'): string {
  const dir = path.join(os.tmpdir(), subName);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.accessSync(dir, fs.constants.W_OK | fs.constants.R_OK);
  return dir;
}
