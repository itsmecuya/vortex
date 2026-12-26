import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export function resolveSafeSubpath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Path traversal rejected: target escapes allowed base directory.');
  }
  return resolvedTarget;
}

export function sanitizeAccountId(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 48);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Invalid account ID.');
  }
  return cleaned;
}

export function sanitizeFileName(name: string, fallback = 'file.bin'): string {
  const cleaned = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
  return cleaned || fallback;
}

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower === 'metadata.google.internal' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }

  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ipVersion === 6) {
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;
    if (lower.startsWith('64:ff9b:')) return true;
    if (lower.startsWith('::ffff:')) {
      const suffix = lower.slice('::ffff:'.length);
      if (net.isIP(suffix) === 4) {
        return isPrivateOrLoopbackHost(suffix);
      }
      // Node URL.hostname normalizes ::ffff:127.0.0.1 -> [::ffff:7f00:1]
      const hexPair = suffix.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
      if (hexPair) {
        const hi = parseInt(hexPair[1], 16);
        const lo = parseInt(hexPair[2], 16);
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrLoopbackHost(ipv4);
      }
      return true;
    }
    return false;
  }
  return false;
}

export function validateExternalHttpUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs are allowed.' };
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    return { ok: false, error: 'Private, loopback, and link-local addresses are blocked.' };
  }
  return { ok: true, url: parsed };
}

export class SecretVault {
  private readonly key: Buffer;

  constructor(dataDir: string) {
    const envKey = process.env.VORTEX_MASTER_KEY?.trim();
    if (envKey) {
      this.key = crypto.createHash('sha256').update(envKey).digest();
      return;
    }

    fs.mkdirSync(dataDir, { recursive: true });
    const keyPath = resolveSafeSubpath(dataDir, '.master.key');
    if (fs.existsSync(keyPath)) {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[a-f0-9]{64}$/i.test(hex)) {
        this.key = Buffer.from(hex, 'hex');
        return;
      }
    }

    const generated = crypto.randomBytes(32);
    try {
      fs.writeFileSync(keyPath, generated.toString('hex'), { mode: 0o600 });
    } catch {
      // Fallback to in-memory key if filesystem is read-only
    }
    this.key = generated;
  }

  encrypt(plaintext: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  decrypt(payload: string): string | null {
    if (!payload.startsWith('v1:')) return null;
    const parts = payload.split(':');
    if (parts.length !== 4) return null;
    try {
      const iv = Buffer.from(parts[1], 'base64');
      const tag = Buffer.from(parts[2], 'base64');
      const data = Buffer.from(parts[3], 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
}

export function timingSafeTokenEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function safeEvaluateArithmetic(expression: string): { ok: true; value: number } | { ok: false; error: string } {
  const cleaned = expression.replace(/\s+/g, '');
  if (!cleaned || cleaned.length > 80 || !/^[0-9+\-*/().%^]+$/.test(cleaned)) {
    return { ok: false, error: 'Only digits and + - * / % ^ ( ) operators are supported.' };
  }

  let pos = 0;
  const peek = () => cleaned[pos];
  const consume = () => cleaned[pos++];

  const parseExpr = (): number => {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm();
      val = op === '+' ? val + right : val - right;
    }
    return val;
  };

  const parseTerm = (): number => {
    let val = parsePower();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = consume();
      const right = parsePower();
      if ((op === '/' || op === '%') && right === 0) {
        throw new Error('Division by zero');
      }
      val = op === '*' ? val * right : op === '/' ? val / right : val % right;
    }
    return val;
  };

  const parsePower = (): number => {
    let base = parseUnary();
    if (peek() === '^') {
      consume();
      const exp = parsePower();
      if (Math.abs(exp) > 100) throw new Error('Exponent too large');
      base = Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (peek() === '+') {
      consume();
      return parseUnary();
    }
    if (peek() === '-') {
      consume();
      return -parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    if (peek() === '(') {
      consume();
      const val = parseExpr();
      if (consume() !== ')') throw new Error('Unmatched parenthesis');
      return val;
    }
    const start = pos;
    while (peek() && /[0-9.]/.test(peek())) consume();
    const numStr = cleaned.slice(start, pos);
    if (!numStr || numStr === '.') throw new Error('Expected number');
    const num = Number(numStr);
    if (!Number.isFinite(num)) throw new Error('Invalid number');
    return num;
  };

  try {
    const result = parseExpr();
    if (pos !== cleaned.length || !Number.isFinite(result)) {
      return { ok: false, error: 'Malformed arithmetic expression.' };
    }
    return { ok: true, value: result };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Calculation error.' };
  }
}
