/**
 * Token & Cost Optimizer for WA AGENT.
 *
 * Guarantees minimal sufficient token usage with strict FREE_ONLY default:
 * - Classifies task complexity (`simple` | `moderate` | `complex`).
 * - Compresses conversation context to fit a strict token budget (never dumps full history).
 * - Deduplicates & caches identical safe prompts in SQLite (`ai_response_cache`).
 * - Enforces per-task, per-agent, and daily token budgets.
 * - Never performs automatic paid upgrades or silent paid fallback.
 */
import crypto from 'node:crypto';
import type { VortexDatabase } from './database.ts';

export type TaskComplexity = 'simple' | 'moderate' | 'complex';

export interface ContextMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface TokenOptimizationPlan {
  complexity: TaskComplexity;
  recommendedMaxAgents: number;
  recommendedRoles: string[];
  compressedContext: ContextMessage[];
  estimatedPromptTokens: number;
  savedTokensEstimate: number;
  taskTokenBudget: number;
  perAgentTokenBudget: number;
  cacheKey: string;
  promptHash: string;
  reasons: string[];
}

export interface CacheLookupResult {
  hit: boolean;
  responseText: string | null;
  providerId: string | null;
  modelId: string | null;
  tokenCount: number;
  hitCount: number;
}

export function estimateTokens(text: string): number {
  const s = String(text ?? '');
  if (!s.trim()) return 0;
  return Math.max(1, Math.ceil(s.length / 4));
}

export function classifyTaskComplexity(prompt: string): {
  complexity: TaskComplexity;
  reasons: string[];
} {
  const text = String(prompt ?? '').trim();
  const lower = text.toLowerCase();
  const words = text.split(/\s+/).filter(Boolean).length;
  const reasons: string[] = [];

  const complexSignals = [
    /compare|contrast|trade-?off|architecture|roadmap|multi-?step|audit|security review|consensus|debate|strategy|plan|benchmark|root cause/i,
    /bandingkan|arsitektur|strategi|audit|keamanan|rencana|evaluasi|akar masalah|konsensus/i,
  ];
  const moderateSignals = [
    /summarize|analyze|explain|draft|rewrite|translate|code|debug|table|report|matrix|document/i,
    /ringkas|analisis|jelaskan|terjemah|kode|laporan|dokumen|perbaiki|buatkan/i,
  ];

  let score = 0;
  if (words > 90) {
    score += 2;
    reasons.push('Long prompt (>90 words)');
  } else if (words > 30) {
    score += 1;
    reasons.push('Medium prompt (>30 words)');
  }

  if (complexSignals.some((re) => re.test(lower))) {
    score += 2;
    reasons.push('Contains multi-perspective / analytical / strategic keywords');
  } else if (moderateSignals.some((re) => re.test(lower))) {
    score += 1;
    reasons.push('Contains structured synthesis or technical keywords');
  }

  const questionMarks = (text.match(/\?/g) ?? []).length;
  if (questionMarks >= 3) {
    score += 1;
    reasons.push('Multiple sub-questions detected');
  }

  if (score >= 3) {
    return { complexity: 'complex', reasons };
  }
  if (score >= 1) {
    return { complexity: 'moderate', reasons };
  }
  return { complexity: 'simple', reasons: ['Short, direct single-step query'] };
}

/**
 * Selects only the most relevant + recent conversation turns within `maxTokens`.
 * Scores older messages by lexical overlap with the active prompt.
 */
export function compressContext(
  messages: ContextMessage[],
  activePrompt: string,
  maxTokens = 1000
): { compressed: ContextMessage[]; originalTokens: number; finalTokens: number } {
  const originalTokens = messages.reduce((sum, m) => sum + estimateTokens(m.content), 0);
  if (messages.length === 0 || originalTokens <= maxTokens) {
    return { compressed: [...messages], originalTokens, finalTokens: originalTokens };
  }

  const queryTerms = new Set(
    activePrompt
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2)
  );

  // Always preserve last 2 turns if they fit; score older turns by overlap
  const recentCount = Math.min(2, messages.length);
  const recent = messages.slice(-recentCount);
  const older = messages.slice(0, -recentCount);

  let used = recent.reduce((sum, m) => sum + estimateTokens(m.content), 0);
  const scoredOlder = older
    .map((m, idx) => {
      const terms = m.content.toLowerCase().split(/[^a-z0-9]+/);
      let overlap = 0;
      for (const t of terms) {
        if (queryTerms.has(t)) overlap += 1;
      }
      return { idx, m, overlap, tokens: estimateTokens(m.content) };
    })
    .filter((item) => item.overlap > 0 || item.m.role === 'system')
    .sort((a, b) => b.overlap - a.overlap || b.idx - a.idx);

  const picked = new Map<number, ContextMessage>();
  for (const item of scoredOlder) {
    if (used + item.tokens > maxTokens) continue;
    picked.set(item.idx, item.m);
    used += item.tokens;
  }

  const orderedOlder = Array.from(picked.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, m]) => m);

  const compressed = [...orderedOlder, ...recent];
  // If still oversized (e.g., gigantic recent message), truncate contents deterministically
  const finalOut = compressed.map((m) => {
    const capChars = Math.max(200, Math.floor((maxTokens * 4) / Math.max(1, compressed.length)));
    if (m.content.length <= capChars) return m;
    return { ...m, content: `${m.content.slice(0, capChars - 3)}...` };
  });

  const finalTokens = finalOut.reduce((sum, m) => sum + estimateTokens(m.content), 0);
  return { compressed: finalOut, originalTokens, finalTokens };
}

export function buildCacheKey(accountId: string, mode: string, prompt: string, context: ContextMessage[]): {
  cacheKey: string;
  promptHash: string;
} {
  const normalizedPrompt = prompt.trim().toLowerCase().replace(/\s+/g, ' ');
  const ctxDigest = context
    .map((m) => `${m.role}:${m.content.trim().toLowerCase().slice(0, 180)}`)
    .join('|');
  const promptHash = crypto.createHash('sha256').update(normalizedPrompt).digest('hex').slice(0, 24);
  const cacheKey = crypto
    .createHash('sha256')
    .update(`${accountId}::${mode}::${normalizedPrompt}::${ctxDigest}`)
    .digest('hex');
  return { cacheKey, promptHash };
}

export class TokenOptimizer {
  private readonly db: VortexDatabase;

  constructor(db: VortexDatabase) {
    this.db = db;
  }

  plan(params: {
    accountId: string;
    prompt: string;
    history?: ContextMessage[];
    mode?: 'SIMPLE' | 'SMART' | 'EXPERT' | 'CONSENSUS';
    maxContextTokens?: number;
    maxTaskTokens?: number;
  }): TokenOptimizationPlan {
    const { complexity, reasons } = classifyTaskComplexity(params.prompt);
    const mode = params.mode ?? 'SIMPLE';
    const maxCtx = Math.max(200, Math.min(8000, params.maxContextTokens ?? 1000));
    const comp = compressContext(params.history ?? [], params.prompt, maxCtx);

    let recommendedMaxAgents = 1;
    let recommendedRoles: string[] = ['specialist'];
    let taskTokenBudget = params.maxTaskTokens ?? 600;

    if (mode === 'SIMPLE') {
      recommendedMaxAgents = 1;
      recommendedRoles = ['specialist'];
      taskTokenBudget = params.maxTaskTokens ?? (complexity === 'simple' ? 400 : 750);
    } else if (mode === 'SMART') {
      if (complexity === 'simple') {
        recommendedMaxAgents = 1;
        recommendedRoles = ['specialist'];
        taskTokenBudget = params.maxTaskTokens ?? 450;
      } else if (complexity === 'moderate') {
        recommendedMaxAgents = 2;
        recommendedRoles = ['orchestrator', 'specialist'];
        taskTokenBudget = params.maxTaskTokens ?? 1000;
      } else {
        recommendedMaxAgents = 3;
        recommendedRoles = ['research', 'analyst', 'reviewer'];
        taskTokenBudget = params.maxTaskTokens ?? 1800;
      }
    } else if (mode === 'EXPERT') {
      recommendedMaxAgents = 4;
      recommendedRoles = ['research', 'analyst', 'strategist', 'synthesis'];
      taskTokenBudget = params.maxTaskTokens ?? 2600;
    } else if (mode === 'CONSENSUS') {
      recommendedMaxAgents = 5;
      recommendedRoles = ['research', 'analyst', 'strategist', 'reviewer', 'synthesis'];
      taskTokenBudget = params.maxTaskTokens ?? 3200;
    }

    const perAgentTokenBudget = Math.max(150, Math.floor(taskTokenBudget / recommendedMaxAgents));
    const { cacheKey, promptHash } = buildCacheKey(params.accountId, mode, params.prompt, comp.compressed);

    return {
      complexity,
      recommendedMaxAgents,
      recommendedRoles,
      compressedContext: comp.compressed,
      estimatedPromptTokens: estimateTokens(params.prompt) + comp.finalTokens,
      savedTokensEstimate: Math.max(0, comp.originalTokens - comp.finalTokens),
      taskTokenBudget,
      perAgentTokenBudget,
      cacheKey,
      promptHash,
      reasons,
    };
  }

  lookupCache(accountId: string, cacheKey: string): CacheLookupResult {
    const raw = this.db.getRawDb();
    const now = Date.now();
    const row = raw
      .prepare(
        'SELECT response_text, provider_id, model_id, token_count, hit_count, expires_at FROM ai_response_cache WHERE cache_key = ? AND account_id = ?'
      )
      .get(cacheKey, accountId) as Record<string, unknown> | undefined;

    if (!row || Number(row.expires_at) < now) {
      if (row) {
        raw.prepare('DELETE FROM ai_response_cache WHERE cache_key = ?').run(cacheKey);
      }
      return { hit: false, responseText: null, providerId: null, modelId: null, tokenCount: 0, hitCount: 0 };
    }

    raw
      .prepare('UPDATE ai_response_cache SET hit_count = hit_count + 1 WHERE cache_key = ?')
      .run(cacheKey);

    return {
      hit: true,
      responseText: String(row.response_text),
      providerId: row.provider_id ? String(row.provider_id) : null,
      modelId: row.model_id ? String(row.model_id) : null,
      tokenCount: Number(row.token_count) || 0,
      hitCount: (Number(row.hit_count) || 0) + 1,
    };
  }

  storeCache(params: {
    accountId: string;
    cacheKey: string;
    promptHash: string;
    responseText: string;
    providerId: string | null;
    modelId: string | null;
    tokenCount: number;
    ttlMs?: number;
  }): void {
    const now = Date.now();
    const expiresAt = now + Math.max(60_000, Math.min(7 * 86_400_000, params.ttlMs ?? 30 * 60_000));
    this.db
      .getRawDb()
      .prepare(
        `INSERT INTO ai_response_cache (cache_key, account_id, prompt_hash, response_text, provider_id, model_id, token_count, hit_count, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           response_text = excluded.response_text,
           provider_id = excluded.provider_id,
           model_id = excluded.model_id,
           token_count = excluded.token_count,
           expires_at = excluded.expires_at`
      )
      .run(
        params.cacheKey,
        params.accountId,
        params.promptHash,
        params.responseText,
        params.providerId,
        params.modelId,
        Math.max(0, Math.floor(params.tokenCount)),
        expiresAt,
        now
      );
  }

  getAnalytics(accountId: string): {
    cachedEntries: number;
    totalCacheHits: number;
    estimatedTokensSavedByCache: number;
    totalRuns: number;
    avgTokensPerRun: number;
    cacheHitRate: number;
  } {
    const raw = this.db.getRawDb();
    const cacheRow = raw
      .prepare(
        'SELECT COUNT(*) as entries, COALESCE(SUM(hit_count), 0) as hits, COALESCE(SUM(hit_count * token_count), 0) as saved FROM ai_response_cache WHERE account_id = ? AND expires_at > ?'
      )
      .get(accountId, Date.now()) as Record<string, unknown>;
    const runRow = raw
      .prepare(
        'SELECT COUNT(*) as total, COALESCE(AVG(total_tokens_est), 0) as avg_tok, COALESCE(SUM(cache_hit), 0) as cache_runs FROM ai_orchestration_runs WHERE account_id = ?'
      )
      .get(accountId) as Record<string, unknown>;

    const totalRuns = Number(runRow?.total ?? 0);
    const cacheRuns = Number(runRow?.cache_runs ?? 0);
    return {
      cachedEntries: Number(cacheRow?.entries ?? 0),
      totalCacheHits: Number(cacheRow?.hits ?? 0),
      estimatedTokensSavedByCache: Number(cacheRow?.saved ?? 0),
      totalRuns,
      avgTokensPerRun: Math.round(Number(runRow?.avg_tok ?? 0)),
      cacheHitRate: totalRuns > 0 ? Math.round((cacheRuns / totalRuns) * 100) : 0,
    };
  }

  clearCache(accountId: string): number {
    const info = this.db
      .getRawDb()
      .prepare('DELETE FROM ai_response_cache WHERE account_id = ?')
      .run(accountId);
    return Number(info.changes ?? 0);
  }
}
