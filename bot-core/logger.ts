import type { LogEntry, LogLevel } from './types.ts';

const SECRET_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /VORTEX:~[A-Za-z0-9+/=_-]+/g, replacement: 'VORTEX:~[REDACTED_SESSION]' },
  { pattern: /AIza[0-9A-Za-z_-]{20,}/g, replacement: '[REDACTED_GOOGLE_KEY]' },
  { pattern: /sk-or-v1-[A-Za-z0-9_-]{16,}/g, replacement: '[REDACTED_OPENROUTER_KEY]' },
  { pattern: /sk-[A-Za-z0-9_-]{16,}/g, replacement: '[REDACTED_API_KEY]' },
  { pattern: /gsk_[A-Za-z0-9]{16,}/g, replacement: '[REDACTED_GROQ_KEY]' },
  { pattern: /hf_[A-Za-z0-9]{16,}/g, replacement: '[REDACTED_HF_TOKEN]' },
  { pattern: /nvapi-[A-Za-z0-9_-]{16,}/g, replacement: '[REDACTED_NVIDIA_KEY]' },
  { pattern: /csk-[A-Za-z0-9_-]{16,}/g, replacement: '[REDACTED_CEREBRAS_KEY]' },
  { pattern: /ghp_[A-Za-z0-9]{20,}/g, replacement: '[REDACTED_GH_TOKEN]' },
  { pattern: /github_pat_[A-Za-z0-9_]{20,}/g, replacement: '[REDACTED_GH_TOKEN]' },
  { pattern: /Bearer\s+[A-Za-z0-9._-]{16,}/gi, replacement: 'Bearer [REDACTED_TOKEN]' },
  {
    pattern:
      /("(?:noiseKey|signedIdentityKey|signedPreKey|advSecretKey|pairingCode|password|apiKey|geminiApiKey|authToken|accessToken|privateKey|secret|creds|x-api-key|api-key)"\s*:\s*")[^"]+(")/gi,
    replacement: '$1[REDACTED]$2',
  },
  {
    pattern:
      /((?:api[_-]?key|x-api-key|x-goog-api-key|auth[_-]?token|access[_-]?token|pairing[_-]?code|password|secret|private[_-]?key)\s*[=:]\s*)([^\s,;]+)/gi,
    replacement: '$1[REDACTED]',
  },
];

export function redactSecrets(input: string): string {
  if (!input) return input;
  let output = input;
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

export function sanitizeErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return redactSecrets(err.message);
  }
  if (typeof err === 'string') {
    return redactSecrets(err);
  }
  try {
    return redactSecrets(JSON.stringify(err));
  } catch {
    return 'Unknown runtime error';
  }
}

export type LogListener = (entry: LogEntry) => void;

export class RedactedLogger {
  private entries: LogEntry[] = [];
  private listeners = new Set<LogListener>();
  private readonly maxEntries: number;
  private seq = 0;

  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
  }

  subscribe(listener: LogListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  log(level: LogLevel, component: string, message: string, accountId?: string): LogEntry {
    const now = Date.now();
    const safeMsg = redactSecrets(String(message)).slice(0, 2000);
    const entry: LogEntry = {
      id: `log-${now}-${++this.seq}`,
      ts: now,
      time: new Date(now).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      level,
      accountId,
      component,
      message: safeMsg,
    };
    this.entries.unshift(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.length = this.maxEntries;
    }
    for (const listener of this.listeners) {
      try {
        listener(entry);
      } catch {
        // Never let a subscriber crash the logger
      }
    }
    return entry;
  }

  info(component: string, message: string, accountId?: string) {
    return this.log('INFO', component, message, accountId);
  }

  wa(component: string, message: string, accountId?: string) {
    return this.log('WA', component, message, accountId);
  }

  cmd(component: string, message: string, accountId?: string) {
    return this.log('CMD', component, message, accountId);
  }

  plugin(component: string, message: string, accountId?: string) {
    return this.log('PLUGIN', component, message, accountId);
  }

  media(component: string, message: string, accountId?: string) {
    return this.log('MEDIA', component, message, accountId);
  }

  ai(component: string, message: string, accountId?: string) {
    return this.log('AI', component, message, accountId);
  }

  security(component: string, message: string, accountId?: string) {
    return this.log('SECURITY', component, message, accountId);
  }

  warn(component: string, message: string, accountId?: string) {
    return this.log('WARN', component, message, accountId);
  }

  error(component: string, message: string, accountId?: string) {
    return this.log('ERROR', component, message, accountId);
  }

  getEntries(filter?: { accountId?: string; level?: LogLevel; limit?: number; search?: string }): LogEntry[] {
    const q = filter?.search?.trim().toLowerCase() ?? '';
    const limit = Math.max(1, Math.min(500, filter?.limit ?? 200));
    const results: LogEntry[] = [];
    for (const entry of this.entries) {
      if (filter?.accountId && entry.accountId !== filter.accountId) continue;
      if (filter?.level && entry.level !== filter.level) continue;
      if (
        q &&
        !entry.message.toLowerCase().includes(q) &&
        !entry.component.toLowerCase().includes(q) &&
        !entry.level.toLowerCase().includes(q)
      ) {
        continue;
      }
      results.push(entry);
      if (results.length >= limit) break;
    }
    return results;
  }

  clear(accountId?: string): void {
    if (!accountId) {
      this.entries = [];
      return;
    }
    this.entries = this.entries.filter((e) => e.accountId !== accountId);
  }
}
