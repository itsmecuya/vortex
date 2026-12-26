/**
 * Multi API Key Credential Manager for WA AGENT.
 *
 * Security & policy guarantees:
 * - Unlimited separate credential entries per provider per account (no arbitrary cap).
 * - Secrets encrypted server-side with AES-256-GCM via VortexDatabase vault.
 * - Full secret is NEVER returned after saving — only `keyMasked`.
 * - Backward compatible with legacy single keys stored in `ai_providers`.
 * - NEVER rotates/switches keys to evade billing restrictions, account quotas,
 *   abuse prevention, or provider policy blocks.
 * - NEVER assumes multiple keys merge provider quotas.
 */
import crypto from 'node:crypto';
import type { VortexDatabase } from './database.ts';
import { maskSecretKey } from './aiEcosystem.ts';

export type CredentialHealthStatus =
  | 'UNKNOWN'
  | 'CONNECTED'
  | 'RATE_LIMITED'
  | 'QUOTA_EXHAUSTED'
  | 'INVALID_KEY'
  | 'POLICY_BLOCKED'
  | 'ERROR';

export interface AiCredentialRecord {
  id: string;
  accountId: string;
  providerId: string;
  label: string;
  keyMasked: string;
  enabled: boolean;
  priority: number;
  healthStatus: CredentialHealthStatus;
  lastUsedAt: number | null;
  lastTestedAt: number | null;
  lastError: string | null;
  cooldownUntil: number | null;
  rateLimitRemaining: number | null;
  rateLimitResetAt: number | null;
  requestCount: number;
  errorCount: number;
  totalTokens: number;
  createdAt: number;
  updatedAt: number;
  source: 'multi_vault' | 'legacy_provider';
}

function mapCredRow(row: Record<string, unknown>): AiCredentialRecord {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    providerId: String(row.provider_id),
    label: String(row.label),
    keyMasked: String(row.key_masked),
    enabled: Number(row.enabled) === 1,
    priority: Number(row.priority) || 10,
    healthStatus: String(row.health_status || 'UNKNOWN') as CredentialHealthStatus,
    lastUsedAt: row.last_used_at ? Number(row.last_used_at) : null,
    lastTestedAt: row.last_tested_at ? Number(row.last_tested_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    cooldownUntil: row.cooldown_until ? Number(row.cooldown_until) : null,
    rateLimitRemaining: row.rate_limit_remaining !== null && row.rate_limit_remaining !== undefined ? Number(row.rate_limit_remaining) : null,
    rateLimitResetAt: row.rate_limit_reset_at ? Number(row.rate_limit_reset_at) : null,
    requestCount: Number(row.request_count) || 0,
    errorCount: Number(row.error_count) || 0,
    totalTokens: Number(row.total_tokens) || 0,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    source: 'multi_vault',
  };
}

export class AiCredentialManager {
  private readonly db: VortexDatabase;

  constructor(db: VortexDatabase) {
    this.db = db;
  }

  addCredential(params: {
    accountId: string;
    providerId: string;
    label: string;
    secret: string;
    priority?: number;
    enabled?: boolean;
  }): AiCredentialRecord {
    const cleanSecret = String(params.secret ?? '').trim();
    if (cleanSecret.length < 6) {
      throw new Error('Credential secret is too short.');
    }
    const cleanProvider = String(params.providerId ?? '').trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,48}$/.test(cleanProvider)) {
      throw new Error('Invalid providerId.');
    }
    const label = String(params.label ?? '').trim().slice(0, 80) || `${cleanProvider} Credential`;
    const id = `cred_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const encrypted = this.db.encryptSecretForAccount(cleanSecret);
    const masked = maskSecretKey(cleanSecret) ?? '****';
    const priority = typeof params.priority === 'number' ? Math.max(1, Math.min(999, Math.floor(params.priority))) : 10;
    const enabled = params.enabled === false ? 0 : 1;

    this.db
      .getRawDb()
      .prepare(
        `INSERT INTO ai_credentials (
          id, account_id, provider_id, label, encrypted_secret, key_masked,
          enabled, priority, health_status, request_count, error_count, total_tokens,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'UNKNOWN', 0, 0, 0, ?, ?)`
      )
      .run(id, params.accountId, cleanProvider, label, encrypted, masked, enabled, priority, now, now);

    this.db.appendAiAuditLog(params.accountId, 'credential_added', cleanProvider, `id=${id} label=${label} key=${masked}`);
    return this.getCredential(params.accountId, id)!;
  }

  listCredentials(accountId: string, providerId?: string): AiCredentialRecord[] {
    const raw = this.db.getRawDb();
    const rows = providerId
      ? (raw
          .prepare('SELECT * FROM ai_credentials WHERE account_id = ? AND provider_id = ? ORDER BY priority ASC, created_at ASC')
          .all(accountId, providerId.toLowerCase()) as Array<Record<string, unknown>>)
      : (raw
          .prepare('SELECT * FROM ai_credentials WHERE account_id = ? ORDER BY provider_id ASC, priority ASC, created_at ASC')
          .all(accountId) as Array<Record<string, unknown>>);
    return rows.map(mapCredRow);
  }

  getCredential(accountId: string, credentialId: string): AiCredentialRecord | null {
    const row = this.db
      .getRawDb()
      .prepare('SELECT * FROM ai_credentials WHERE account_id = ? AND id = ?')
      .get(accountId, credentialId) as Record<string, unknown> | undefined;
    return row ? mapCredRow(row) : null;
  }

  updateCredential(
    accountId: string,
    credentialId: string,
    patch: {
      label?: string;
      secret?: string;
      enabled?: boolean;
      priority?: number;
      clearCooldown?: boolean;
    }
  ): AiCredentialRecord | null {
    const existing = this.getCredential(accountId, credentialId);
    if (!existing) return null;

    const sets: string[] = ['updated_at = ?'];
    const args: Array<string | number | null> = [Date.now()];

    if (patch.label !== undefined) {
      sets.push('label = ?');
      args.push(patch.label.trim().slice(0, 80) || existing.label);
    }
    if (patch.secret !== undefined) {
      const clean = patch.secret.trim();
      if (clean.length < 6) throw new Error('Replacement credential secret is too short.');
      sets.push('encrypted_secret = ?', 'key_masked = ?', 'health_status = ?', 'last_error = ?', 'cooldown_until = ?');
      args.push(this.db.encryptSecretForAccount(clean), maskSecretKey(clean) ?? '****', 'UNKNOWN', null, null);
    }
    if (typeof patch.enabled === 'boolean') {
      sets.push('enabled = ?');
      args.push(patch.enabled ? 1 : 0);
    }
    if (typeof patch.priority === 'number') {
      sets.push('priority = ?');
      args.push(Math.max(1, Math.min(999, Math.floor(patch.priority))));
    }
    if (patch.clearCooldown) {
      sets.push('cooldown_until = ?', 'last_error = ?');
      args.push(null, null);
    }

    args.push(accountId, credentialId);
    this.db
      .getRawDb()
      .prepare(`UPDATE ai_credentials SET ${sets.join(', ')} WHERE account_id = ? AND id = ?`)
      .run(...args);

    this.db.appendAiAuditLog(
      accountId,
      patch.secret ? 'credential_rotated' : 'credential_updated',
      existing.providerId,
      `id=${credentialId}`
    );
    return this.getCredential(accountId, credentialId);
  }

  deleteCredential(accountId: string, credentialId: string): boolean {
    const existing = this.getCredential(accountId, credentialId);
    if (!existing) return false;
    const info = this.db
      .getRawDb()
      .prepare('DELETE FROM ai_credentials WHERE account_id = ? AND id = ?')
      .run(accountId, credentialId);
    const ok = Number(info.changes ?? 0) > 0;
    if (ok) {
      this.db.appendAiAuditLog(accountId, 'credential_deleted', existing.providerId, `id=${credentialId}`);
    }
    return ok;
  }

  decryptSecret(accountId: string, credentialId: string): string | null {
    const row = this.db
      .getRawDb()
      .prepare('SELECT encrypted_secret FROM ai_credentials WHERE account_id = ? AND id = ?')
      .get(accountId, credentialId) as { encrypted_secret?: string } | undefined;
    return this.db.decryptSecretForAccount(row?.encrypted_secret);
  }

  /**
   * Selects the best eligible credential for a provider, honoring priority,
   * health, and cooldowns. NEVER selects a disabled, policy-blocked, or
   * invalid credential, and NEVER falls back to bypass billing/policy rules.
   */
  selectCredential(
    accountId: string,
    providerId: string,
    opts?: { preferredCredentialId?: string; now?: number }
  ): {
    credential: AiCredentialRecord | null;
    secret: string | null;
    blockedReason?: 'ALL_DISABLED' | 'IN_COOLDOWN' | 'POLICY_BLOCKED' | 'NONE_CONFIGURED';
  } {
    const now = opts?.now ?? Date.now();
    const list = this.listCredentials(accountId, providerId);

    if (list.length === 0) {
      // Backward-compatible fallback to legacy single key in ai_providers
      const legacy = this.db.getAiProvider(accountId, providerId);
      const legacySecret = this.db.getAiProviderApiKey(accountId, providerId);
      if (legacy && legacySecret && legacy.enabled) {
        return {
          credential: {
            id: `legacy:${legacy.id}`,
            accountId,
            providerId: legacy.id,
            label: `${legacy.displayName} (Legacy Key)`,
            keyMasked: legacy.keyMasked ?? '****',
            enabled: legacy.enabled,
            priority: legacy.priority,
            healthStatus: (legacy.status === 'CONNECTED' ? 'CONNECTED' : 'UNKNOWN') as CredentialHealthStatus,
            lastUsedAt: legacy.lastTestedAt ?? null,
            lastTestedAt: legacy.lastTestedAt ?? null,
            lastError: legacy.lastError ?? null,
            cooldownUntil: legacy.circuitOpenUntil ?? null,
            rateLimitRemaining: null,
            rateLimitResetAt: null,
            requestCount: 0,
            errorCount: 0,
            totalTokens: 0,
            createdAt: legacy.createdAt,
            updatedAt: legacy.updatedAt,
            source: 'legacy_provider',
          },
          secret: legacySecret,
        };
      }
      return { credential: null, secret: null, blockedReason: 'NONE_CONFIGURED' };
    }

    const enabled = list.filter((c) => c.enabled);
    if (enabled.length === 0) {
      return { credential: null, secret: null, blockedReason: 'ALL_DISABLED' };
    }

    // Policy/billing restriction must be respected — never rotate around it automatically
    if (enabled.some((c) => c.healthStatus === 'POLICY_BLOCKED' || c.healthStatus === 'QUOTA_EXHAUSTED')) {
      const nonBlocked = enabled.filter(
        (c) => c.healthStatus !== 'POLICY_BLOCKED' && c.healthStatus !== 'QUOTA_EXHAUSTED' && c.healthStatus !== 'INVALID_KEY'
      );
      if (nonBlocked.length === 0) {
        return { credential: null, secret: null, blockedReason: 'POLICY_BLOCKED' };
      }
    }

    const ordered = opts?.preferredCredentialId
      ? [
          ...enabled.filter((c) => c.id === opts.preferredCredentialId),
          ...enabled.filter((c) => c.id !== opts.preferredCredentialId),
        ]
      : enabled;

    const eligible = ordered.filter((c) => {
      if (c.healthStatus === 'INVALID_KEY' || c.healthStatus === 'POLICY_BLOCKED' || c.healthStatus === 'QUOTA_EXHAUSTED') {
        return false;
      }
      if (c.cooldownUntil && c.cooldownUntil > now) return false;
      return true;
    });

    if (eligible.length === 0) {
      const hasCooldown = enabled.some((c) => c.cooldownUntil && c.cooldownUntil > now);
      return {
        credential: null,
        secret: null,
        blockedReason: hasCooldown ? 'IN_COOLDOWN' : 'POLICY_BLOCKED',
      };
    }

    // Prefer lowest priority number, then CONNECTED health, then oldest lastUsedAt
    eligible.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      const aOk = a.healthStatus === 'CONNECTED' ? 0 : 1;
      const bOk = b.healthStatus === 'CONNECTED' ? 0 : 1;
      if (aOk !== bOk) return aOk - bOk;
      return (a.lastUsedAt ?? 0) - (b.lastUsedAt ?? 0);
    });

    const chosen = eligible[0];
    return {
      credential: chosen,
      secret: this.decryptSecret(accountId, chosen.id),
    };
  }

  recordOutcome(
    accountId: string,
    credentialId: string,
    outcome: {
      ok: boolean;
      healthStatus?: CredentialHealthStatus;
      error?: string | null;
      tokens?: number;
      cooldownMs?: number;
      rateLimitRemaining?: number | null;
      rateLimitResetAt?: number | null;
      tested?: boolean;
    }
  ): void {
    if (credentialId.startsWith('legacy:')) return;
    const now = Date.now();
    const sets: string[] = ['updated_at = ?', 'last_used_at = ?'];
    const args: Array<string | number | null> = [now, now];

    if (outcome.tested) {
      sets.push('last_tested_at = ?');
      args.push(now);
    }

    if (outcome.ok) {
      sets.push(
        'health_status = ?',
        'last_error = NULL',
        'cooldown_until = NULL',
        'request_count = request_count + 1',
        'total_tokens = total_tokens + ?'
      );
      args.push(outcome.healthStatus ?? 'CONNECTED', Math.max(0, Math.floor(outcome.tokens ?? 0)));
    } else {
      sets.push('error_count = error_count + 1', 'health_status = ?', 'last_error = ?');
      args.push(outcome.healthStatus ?? 'ERROR', outcome.error ? outcome.error.slice(0, 260) : 'Request failed');
      if (outcome.cooldownMs && outcome.cooldownMs > 0) {
        sets.push('cooldown_until = ?');
        args.push(now + Math.min(3_600_000, outcome.cooldownMs));
      }
    }

    if (outcome.rateLimitRemaining !== undefined) {
      sets.push('rate_limit_remaining = ?');
      args.push(outcome.rateLimitRemaining);
    }
    if (outcome.rateLimitResetAt !== undefined) {
      sets.push('rate_limit_reset_at = ?');
      args.push(outcome.rateLimitResetAt);
    }

    args.push(accountId, credentialId);
    this.db
      .getRawDb()
      .prepare(`UPDATE ai_credentials SET ${sets.join(', ')} WHERE account_id = ? AND id = ?`)
      .run(...args);
  }
}
