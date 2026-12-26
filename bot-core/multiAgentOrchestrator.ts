/**
 * Multi-Agent Orchestrator for WA AGENT.
 *
 * Built directly on top of the existing AiEcosystemService, TokenOptimizer,
 * and security permission gates — never spawns a second disconnected AI subsystem.
 *
 * Execution modes:
 * - SIMPLE: Single agent handles the task with minimum context.
 * - SMART: Orchestrator scales up only when complexity classifier justifies it.
 * - EXPERT: Multiple specialist agents run in parallel within token budgets.
 * - CONSENSUS: Reviewer compares parallel outputs, surfaces conflicts honestly
 *   (never fabricates consensus), and Final Synthesis summarizes evidence.
 *
 * Hard permission boundaries:
 * No agent can delete DB records, send WhatsApp messages, change sessions,
 * follow/unfollow channels, or silently use paid providers.
 */
import crypto from 'node:crypto';
import type { VortexDatabase } from './database.ts';
import type { AiEcosystemService } from './aiEcosystem.ts';
import {
  estimateTokens,
  TokenOptimizer,
  type ContextMessage,
  type TaskComplexity,
} from './tokenOptimizer.ts';

export type AgentRole =
  | 'orchestrator'
  | 'research'
  | 'analyst'
  | 'strategist'
  | 'specialist'
  | 'reviewer'
  | 'synthesis';

export type ExecutionMode = 'SIMPLE' | 'SMART' | 'EXPERT' | 'CONSENSUS';

export const FORBIDDEN_AGENT_PERMISSIONS = new Set([
  'delete_database',
  'modify_whatsapp_session',
  'send_whatsapp_message',
  'follow_channel',
  'use_paid_provider_silent',
]);

export interface AgentDefinition {
  id: string;
  accountId: string;
  name: string;
  role: AgentRole;
  description: string;
  providerId: string | null;
  modelId: string | null;
  capabilities: string[];
  permissions: string[];
  contextBudget: number;
  tokenBudget: number;
  timeoutMs: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AgentExecutionTrace {
  agentId: string;
  agentName: string;
  role: AgentRole;
  providerId: string | null;
  modelId: string | null;
  ok: boolean;
  output: string;
  estimatedTokens: number;
  latencyMs: number;
  error?: string;
}

export interface OrchestrationConflict {
  topic: string;
  agents: string[];
  summary: string;
}

export interface OrchestrationRunResult {
  id: string;
  mode: ExecutionMode;
  complexity: TaskComplexity;
  cacheHit: boolean;
  finalResponse: string;
  agentsInvoked: AgentExecutionTrace[];
  conflicts: OrchestrationConflict[];
  totalTokensEst: number;
  savedTokensEst: number;
  estimatedCostUsd: number;
  latencyMs: number;
  status: 'ok' | 'partial' | 'blocked' | 'error';
  error?: string;
  draftOnly: true;
  requiresExplicitSendApproval: true;
}

export const DEFAULT_AGENT_TEMPLATES: Array<
  Omit<AgentDefinition, 'id' | 'accountId' | 'createdAt' | 'updatedAt'>
> = [
  {
    name: 'Orchestrator Agent',
    role: 'orchestrator',
    description: 'Classifies task complexity, enforces budgets, and dispatches minimum sufficient agents.',
    providerId: null,
    modelId: null,
    capabilities: ['chat', 'structured_output'],
    permissions: ['read_only_research'],
    contextBudget: 1200,
    tokenBudget: 400,
    timeoutMs: 25_000,
    enabled: true,
  },
  {
    name: 'Research Agent',
    role: 'research',
    description: 'Gathers structured facts, assumptions, and missing information transparently.',
    providerId: null,
    modelId: null,
    capabilities: ['chat', 'summarize'],
    permissions: ['read_only_research', 'document_analysis'],
    contextBudget: 1400,
    tokenBudget: 600,
    timeoutMs: 30_000,
    enabled: true,
  },
  {
    name: 'Analyst Agent',
    role: 'analyst',
    description: 'Breaks down trade-offs, risks, edge cases, and quantitative signals.',
    providerId: null,
    modelId: null,
    capabilities: ['chat', 'coding'],
    permissions: ['read_only_research', 'database_read'],
    contextBudget: 1400,
    tokenBudget: 650,
    timeoutMs: 30_000,
    enabled: true,
  },
  {
    name: 'Strategist Agent',
    role: 'strategist',
    description: 'Proposes prioritized, practical execution plans and fallback options.',
    providerId: null,
    modelId: null,
    capabilities: ['chat', 'structured_output'],
    permissions: ['read_only_research'],
    contextBudget: 1200,
    tokenBudget: 600,
    timeoutMs: 30_000,
    enabled: true,
  },
  {
    name: 'Specialist Agent',
    role: 'specialist',
    description: 'Primary direct responder for concise, high-accuracy technical or general queries.',
    providerId: null,
    modelId: null,
    capabilities: ['chat', 'coding', 'translation'],
    permissions: ['read_only_research', 'document_analysis', 'media_processing'],
    contextBudget: 1500,
    tokenBudget: 800,
    timeoutMs: 30_000,
    enabled: true,
  },
  {
    name: 'Reviewer Agent',
    role: 'reviewer',
    description: 'Compares parallel agent answers, flags contradictions, and checks safety invariants.',
    providerId: null,
    modelId: null,
    capabilities: ['chat', 'summarize'],
    permissions: ['read_only_research'],
    contextBudget: 1800,
    tokenBudget: 500,
    timeoutMs: 30_000,
    enabled: true,
  },
  {
    name: 'Final Synthesis Agent',
    role: 'synthesis',
    description: 'Combines verified agent outputs into one concise, honest draft response.',
    providerId: null,
    modelId: null,
    capabilities: ['chat', 'summarize'],
    permissions: ['read_only_research'],
    contextBudget: 2000,
    tokenBudget: 700,
    timeoutMs: 30_000,
    enabled: true,
  },
];

function validateAgentPermissions(permissions: string[]): void {
  for (const p of permissions) {
    if (FORBIDDEN_AGENT_PERMISSIONS.has(p)) {
      throw new Error(`Agent permission "${p}" is forbidden by WA AGENT security policy.`);
    }
  }
}

function mapAgentRow(row: Record<string, unknown>): AgentDefinition {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    name: String(row.name),
    role: String(row.role) as AgentRole,
    description: String(row.description ?? ''),
    providerId: row.provider_id ? String(row.provider_id) : null,
    modelId: row.model_id ? String(row.model_id) : null,
    capabilities: JSON.parse(String(row.capabilities_json || '[]')) as string[],
    permissions: JSON.parse(String(row.permissions_json || '[]')) as string[],
    contextBudget: Number(row.context_budget) || 1200,
    tokenBudget: Number(row.token_budget) || 600,
    timeoutMs: Number(row.timeout_ms) || 30_000,
    enabled: Number(row.enabled) === 1,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

/**
 * Lightweight deterministic disagreement detector between parallel agent drafts.
 * Never fabricates consensus — surfaces conflicting recommendations transparently.
 */
export function detectConflicts(traces: AgentExecutionTrace[]): OrchestrationConflict[] {
  const okTraces = traces.filter((t) => t.ok && t.output.trim());
  if (okTraces.length < 2) return [];

  const polarity = okTraces.map((t) => {
    const low = t.output.toLowerCase();
    const cleanedForPos = low
      .replace(
        /\b(do not|don't|should not|shouldn't|not|avoid|never)\s+(recommend|proceed|approve|enable|safe|supported)\b/g,
        ' '
      )
      .replace(
        /\b(recommend|should)\s+(?:\w+\s+){0,2}(avoid|reject|block|not|never|unsafe|unsupported)\b/g,
        ' '
      );
    const positive = /\b(recommend|should|yes|approve|safe|proceed|enable|supported|disarankan|ya|aman)\b/.test(cleanedForPos);
    const negative = /\b(avoid|should not|shouldn't|do not|don't|no\b|reject|unsafe|not safe|block|unsupported|jangan|tidak disarankan|hindari|berbahaya)\b/.test(low);
    return {
      agent: t.agentName,
      lean: positive && !negative ? 'pro' : negative && !positive ? 'con' : 'mixed',
    };
  });

  const pros = polarity.filter((p) => p.lean === 'pro').map((p) => p.agent);
  const cons = polarity.filter((p) => p.lean === 'con').map((p) => p.agent);

  if (pros.length > 0 && cons.length > 0) {
    return [
      {
        topic: 'Recommendation divergence',
        agents: [...pros, ...cons],
        summary: `Divergent stance detected: ${pros.join(', ')} lean affirmative while ${cons.join(', ')} raise cautions/objections. Review evidence before deciding.`,
      },
    ];
  }
  return [];
}

function roleSystemPrompt(role: AgentRole, tokenBudget: number): string {
  const capNote = `Keep response concise (under ~${Math.max(80, tokenBudget)} tokens). State uncertainty honestly.`;
  switch (role) {
    case 'orchestrator':
      return `You are WA AGENT's Orchestrator. Briefly frame the goal, constraints, and key checks. ${capNote}`;
    case 'research':
      return `You are WA AGENT's Research Agent. List verified facts, assumptions, and unknowns. ${capNote}`;
    case 'analyst':
      return `You are WA AGENT's Analyst Agent. Evaluate risks, edge cases, and trade-offs. ${capNote}`;
    case 'strategist':
      return `You are WA AGENT's Strategist Agent. Suggest practical, prioritized next steps. ${capNote}`;
    case 'reviewer':
      return `You are WA AGENT's Reviewer Agent. Compare outputs, identify disagreements or unsupported claims, and verify safety. ${capNote}`;
    case 'synthesis':
      return `You are WA AGENT's Final Synthesis Agent. Produce one clear draft answer incorporating conflicts honestly. ${capNote}`;
    default:
      return `You are WA AGENT's Specialist Assistant. Give a direct, accurate answer. ${capNote}`;
  }
}

export class MultiAgentOrchestrator {
  private readonly db: VortexDatabase;
  private readonly ai: AiEcosystemService;
  public readonly optimizer: TokenOptimizer;

  constructor(db: VortexDatabase, ai: AiEcosystemService, optimizer?: TokenOptimizer) {
    this.db = db;
    this.ai = ai;
    this.optimizer = optimizer ?? new TokenOptimizer(db);
  }

  ensureDefaultAgents(accountId: string): AgentDefinition[] {
    const existing = this.listAgents(accountId);
    if (existing.length > 0) return existing;

    const raw = this.db.getRawDb();
    const stmt = raw.prepare(
      `INSERT INTO ai_agents (
        id, account_id, name, role, description, provider_id, model_id,
        capabilities_json, permissions_json, context_budget, token_budget,
        timeout_ms, enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const now = Date.now();
    for (const tpl of DEFAULT_AGENT_TEMPLATES) {
      const id = `agt_${tpl.role}_${crypto.randomBytes(3).toString('hex')}`;
      stmt.run(
        id,
        accountId,
        tpl.name,
        tpl.role,
        tpl.description,
        tpl.providerId,
        tpl.modelId,
        JSON.stringify(tpl.capabilities),
        JSON.stringify(tpl.permissions),
        tpl.contextBudget,
        tpl.tokenBudget,
        tpl.timeoutMs,
        tpl.enabled ? 1 : 0,
        now,
        now
      );
    }
    return this.listAgents(accountId);
  }

  listAgents(accountId: string): AgentDefinition[] {
    const rows = this.db
      .getRawDb()
      .prepare('SELECT * FROM ai_agents WHERE account_id = ? ORDER BY role ASC, name ASC')
      .all(accountId) as Array<Record<string, unknown>>;
    return rows.map(mapAgentRow);
  }

  saveAgent(
    accountId: string,
    input: {
      id?: string;
      name: string;
      role: AgentRole;
      description?: string;
      providerId?: string | null;
      modelId?: string | null;
      capabilities?: string[];
      permissions?: string[];
      contextBudget?: number;
      tokenBudget?: number;
      timeoutMs?: number;
      enabled?: boolean;
    }
  ): AgentDefinition {
    const permissions = input.permissions ?? ['read_only_research'];
    validateAgentPermissions(permissions);

    const now = Date.now();
    const id = input.id?.trim() || `agt_${input.role}_${crypto.randomBytes(4).toString('hex')}`;
    const raw = this.db.getRawDb();
    raw
      .prepare(
        `INSERT INTO ai_agents (
          id, account_id, name, role, description, provider_id, model_id,
          capabilities_json, permissions_json, context_budget, token_budget,
          timeout_ms, enabled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          role = excluded.role,
          description = excluded.description,
          provider_id = excluded.provider_id,
          model_id = excluded.model_id,
          capabilities_json = excluded.capabilities_json,
          permissions_json = excluded.permissions_json,
          context_budget = excluded.context_budget,
          token_budget = excluded.token_budget,
          timeout_ms = excluded.timeout_ms,
          enabled = excluded.enabled,
          updated_at = excluded.updated_at`
      )
      .run(
        id,
        accountId,
        input.name.trim().slice(0, 80),
        input.role,
        (input.description ?? '').trim().slice(0, 260),
        input.providerId ?? null,
        input.modelId ?? null,
        JSON.stringify(input.capabilities ?? ['chat']),
        JSON.stringify(permissions),
        Math.max(200, Math.min(8000, Math.floor(input.contextBudget ?? 1200))),
        Math.max(100, Math.min(4000, Math.floor(input.tokenBudget ?? 600))),
        Math.max(2000, Math.min(60_000, Math.floor(input.timeoutMs ?? 30_000))),
        input.enabled === false ? 0 : 1,
        now,
        now
      );

    const row = raw
      .prepare('SELECT * FROM ai_agents WHERE account_id = ? AND id = ?')
      .get(accountId, id) as Record<string, unknown>;
    return mapAgentRow(row);
  }

  deleteAgent(accountId: string, agentId: string): boolean {
    const info = this.db
      .getRawDb()
      .prepare('DELETE FROM ai_agents WHERE account_id = ? AND id = ?')
      .run(accountId, agentId);
    return Number(info.changes ?? 0) > 0;
  }

  listRuns(accountId: string, limit = 25): Array<Record<string, unknown>> {
    const rows = this.db
      .getRawDb()
      .prepare('SELECT * FROM ai_orchestration_runs WHERE account_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(accountId, Math.max(1, Math.min(100, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      mode: String(r.mode),
      taskClass: String(r.task_class),
      promptSummary: String(r.prompt_summary),
      agentsInvoked: JSON.parse(String(r.agents_invoked_json || '[]')),
      conflicts: JSON.parse(String(r.conflicts_json || '[]')),
      totalTokensEst: Number(r.total_tokens_est) || 0,
      estimatedCostUsd: Number(r.estimated_cost_usd) || 0,
      latencyMs: Number(r.latency_ms) || 0,
      cacheHit: Number(r.cache_hit) === 1,
      status: String(r.status),
      errorMessage: r.error_message ? String(r.error_message) : null,
      createdAt: Number(r.created_at),
    }));
  }

  private recordRun(accountId: string, prompt: string, res: OrchestrationRunResult): void {
    this.db
      .getRawDb()
      .prepare(
        `INSERT INTO ai_orchestration_runs (
          id, account_id, mode, task_class, prompt_summary, agents_invoked_json,
          conflicts_json, total_tokens_est, estimated_cost_usd, latency_ms,
          cache_hit, status, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        res.id,
        accountId,
        res.mode,
        res.complexity,
        prompt.trim().slice(0, 180),
        JSON.stringify(res.agentsInvoked),
        JSON.stringify(res.conflicts),
        res.totalTokensEst,
        res.estimatedCostUsd,
        res.latencyMs,
        res.cacheHit ? 1 : 0,
        res.status,
        res.error ?? null,
        Date.now()
      );
  }

  private async runSingleAgent(params: {
    accountId: string;
    agent: AgentDefinition;
    prompt: string;
    contextSnippet: string;
    consentGranted: boolean;
    tokenBudget: number;
    signal?: AbortSignal;
  }): Promise<AgentExecutionTrace> {
    const started = Date.now();
    if (params.signal?.aborted) {
      return {
        agentId: params.agent.id,
        agentName: params.agent.name,
        role: params.agent.role,
        providerId: params.agent.providerId,
        modelId: params.agent.modelId,
        ok: false,
        output: '',
        estimatedTokens: 0,
        latencyMs: 0,
        error: 'Cancelled before execution.',
      };
    }

    const composedPrompt = [
      `[ROLE]: ${roleSystemPrompt(params.agent.role, params.tokenBudget)}`,
      params.contextSnippet ? `[CONTEXT]:\n${params.contextSnippet}` : '',
      `[TASK]:\n${params.prompt}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const execPromise = this.ai.generate({
        accountId: params.accountId,
        feature: 'general_chat',
        prompt: composedPrompt,
        providerId: params.agent.providerId ?? undefined,
        modelId: params.agent.modelId ?? undefined,
        consentGranted: params.consentGranted,
        maxOutputTokens: Math.min(params.agent.tokenBudget, params.tokenBudget),
      });

      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Agent "${params.agent.name}" timed out after ${params.agent.timeoutMs}ms.`)), params.agent.timeoutMs)
      );

      const res = await Promise.race([execPromise, timeoutPromise]);
      const output = res.ok ? (res.text ?? '') : '';
      return {
        agentId: params.agent.id,
        agentName: params.agent.name,
        role: params.agent.role,
        providerId: res.providerId,
        modelId: res.model,
        ok: res.ok,
        output,
        estimatedTokens:
          (res.inputTokens ?? estimateTokens(composedPrompt)) +
          (res.outputTokens ?? estimateTokens(output)),
        latencyMs: Date.now() - started,
        error: res.ok ? undefined : res.error ?? 'Provider error',
      };
    } catch (err) {
      return {
        agentId: params.agent.id,
        agentName: params.agent.name,
        role: params.agent.role,
        providerId: params.agent.providerId,
        modelId: params.agent.modelId,
        ok: false,
        output: '',
        estimatedTokens: 0,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async execute(params: {
    accountId: string;
    prompt: string;
    mode?: ExecutionMode;
    history?: ContextMessage[];
    consentGranted?: boolean;
    useCache?: boolean;
    maxTaskTokens?: number;
    signal?: AbortSignal;
  }): Promise<OrchestrationRunResult> {
    const started = Date.now();
    const runId = `run_${crypto.randomBytes(6).toString('hex')}`;
    const mode: ExecutionMode = params.mode ?? 'SIMPLE';
    const prompt = String(params.prompt ?? '').trim();

    if (!prompt) {
      return {
        id: runId,
        mode,
        complexity: 'simple',
        cacheHit: false,
        finalResponse: '',
        agentsInvoked: [],
        conflicts: [],
        totalTokensEst: 0,
        savedTokensEst: 0,
        estimatedCostUsd: 0,
        latencyMs: 0,
        status: 'error',
        error: 'Prompt is required.',
        draftOnly: true,
        requiresExplicitSendApproval: true,
      };
    }

    const plan = this.optimizer.plan({
      accountId: params.accountId,
      prompt,
      history: params.history,
      mode,
      maxTaskTokens: params.maxTaskTokens,
    });

    // Deduplication / cache check (skips redundant identical requests)
    if (params.useCache !== false) {
      const cached = this.optimizer.lookupCache(params.accountId, plan.cacheKey);
      if (cached.hit && cached.responseText) {
        const result: OrchestrationRunResult = {
          id: runId,
          mode,
          complexity: plan.complexity,
          cacheHit: true,
          finalResponse: cached.responseText,
          agentsInvoked: [],
          conflicts: [],
          totalTokensEst: 0,
          savedTokensEst: cached.tokenCount + plan.savedTokensEstimate,
          estimatedCostUsd: 0,
          latencyMs: Date.now() - started,
          status: 'ok',
          draftOnly: true,
          requiresExplicitSendApproval: true,
        };
        this.recordRun(params.accountId, prompt, result);
        return result;
      }
    }

    const agents = this.ensureDefaultAgents(params.accountId).filter((a) => a.enabled);
    const byRole = (role: AgentRole) =>
      agents.find((a) => a.role === role) ?? agents[0];

    const contextSnippet = plan.compressedContext
      .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
      .join('\n');

    const consentGranted = Boolean(params.consentGranted);
    const workerRoles = plan.recommendedRoles.filter((r) => r !== 'reviewer' && r !== 'synthesis') as AgentRole[];
    const needsReviewer = plan.recommendedRoles.includes('reviewer');
    const needsSynthesis = plan.recommendedRoles.includes('synthesis');

    const workerAgents = Array.from(
      new Map(workerRoles.map((r) => [byRole(r).id, byRole(r)])).values()
    ).slice(0, plan.recommendedMaxAgents);

    // Parallel worker execution bounded by token budget & timeouts
    const workerTraces = await Promise.all(
      workerAgents.map((agent) =>
        this.runSingleAgent({
          accountId: params.accountId,
          agent,
          prompt,
          contextSnippet,
          consentGranted,
          tokenBudget: plan.perAgentTokenBudget,
          signal: params.signal,
        })
      )
    );

    const allTraces: AgentExecutionTrace[] = [...workerTraces];
    const okWorkers = workerTraces.filter((t) => t.ok && t.output.trim());
    let conflicts: OrchestrationConflict[] = detectConflicts(workerTraces);

    let finalResponse = '';
    if (okWorkers.length === 0) {
      const firstErr = workerTraces[0]?.error ?? 'No enabled AI provider responded.';
      const result: OrchestrationRunResult = {
        id: runId,
        mode,
        complexity: plan.complexity,
        cacheHit: false,
        finalResponse: '',
        agentsInvoked: allTraces,
        conflicts,
        totalTokensEst: allTraces.reduce((s, t) => s + t.estimatedTokens, 0),
        savedTokensEst: plan.savedTokensEstimate,
        estimatedCostUsd: 0,
        latencyMs: Date.now() - started,
        status: 'error',
        error: firstErr,
        draftOnly: true,
        requiresExplicitSendApproval: true,
      };
      this.recordRun(params.accountId, prompt, result);
      return result;
    }

    if (okWorkers.length === 1 && !needsReviewer && !needsSynthesis) {
      finalResponse = okWorkers[0].output;
    } else {
      const draftBundle = okWorkers
        .map((t) => `--- ${t.agentName} (${t.role}) ---\n${t.output}`)
        .join('\n\n');

      if (needsReviewer) {
        const reviewer = byRole('reviewer');
        const revTrace = await this.runSingleAgent({
          accountId: params.accountId,
          agent: reviewer,
          prompt: `Review these agent drafts for the task "${prompt}". Identify conflicts, unsupported claims, and give a concise verdict.\n\n${draftBundle}`,
          contextSnippet: '',
          consentGranted,
          tokenBudget: Math.min(plan.perAgentTokenBudget, 500),
          signal: params.signal,
        });
        allTraces.push(revTrace);
        if (revTrace.ok && /conflict|disagree|contradict|diverg|konflik|bertentangan/i.test(revTrace.output) && conflicts.length === 0) {
          conflicts = [
            {
              topic: 'Reviewer-flagged conflict',
              agents: okWorkers.map((w) => w.agentName),
              summary: revTrace.output.slice(0, 260),
            },
          ];
        }
      }

      if (needsSynthesis) {
        const synth = byRole('synthesis');
        const conflictNote =
          conflicts.length > 0
            ? `\n\n[DETECTED CONFLICTS — DO NOT HIDE]:\n${conflicts.map((c) => `- ${c.summary}`).join('\n')}`
            : '';
        const synthTrace = await this.runSingleAgent({
          accountId: params.accountId,
          agent: synth,
          prompt: `Synthesize one final draft answer for "${prompt}" using the evidence below.${conflictNote}\n\n${draftBundle}`,
          contextSnippet: '',
          consentGranted,
          tokenBudget: Math.min(plan.perAgentTokenBudget + 200, 800),
          signal: params.signal,
        });
        allTraces.push(synthTrace);
        finalResponse = synthTrace.ok && synthTrace.output.trim() ? synthTrace.output : draftBundle;
      } else {
        finalResponse = okWorkers[okWorkers.length - 1].output;
      }
    }

    const totalTokensEst = allTraces.reduce((s, t) => s + t.estimatedTokens, 0);
    if (params.useCache !== false && finalResponse.trim()) {
      this.optimizer.storeCache({
        accountId: params.accountId,
        cacheKey: plan.cacheKey,
        promptHash: plan.promptHash,
        responseText: finalResponse,
        providerId: okWorkers[0]?.providerId ?? null,
        modelId: okWorkers[0]?.modelId ?? null,
        tokenCount: totalTokensEst,
      });
    }

    const result: OrchestrationRunResult = {
      id: runId,
      mode,
      complexity: plan.complexity,
      cacheHit: false,
      finalResponse,
      agentsInvoked: allTraces,
      conflicts,
      totalTokensEst,
      savedTokensEst: plan.savedTokensEstimate,
      estimatedCostUsd: 0,
      latencyMs: Date.now() - started,
      status: allTraces.every((t) => t.ok) ? 'ok' : 'partial',
      draftOnly: true,
      requiresExplicitSendApproval: true,
    };
    this.recordRun(params.accountId, prompt, result);
    return result;
  }
}
