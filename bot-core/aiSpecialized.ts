/**
 * Six Specialized AI Capability Adapters for WA AGENT:
 *   1. media_understanding (vision)
 *   2. audio_transcription (STT)
 *   3. audio_generation    (TTS)
 *   4. document_analysis   (document)
 *   5. semantic_search     (embedding)
 *   6. reranking           (rerank)
 *
 * Security & truthfulness guarantees:
 * - Strictly reuses AiEcosystemService settings, AES-256-GCM vault keys, FREE_ONLY default,
 *   allowPaidProvider guard, privacy redaction, consent check, SSRF guard, and redirect blocking.
 * - Strict MIME allowlists and bounded payload byte sizes (never unbounded in-memory buffers).
 * - Fails closed with honest CAPABILITY_MISMATCH / PROVIDER_UNSUPPORTED errors when no
 *   compatible configured provider exists.
 * - Never auto-sends WhatsApp messages (`draftOnly: true`, `requiresExplicitSendApproval: true`).
 * - Live external calls are NOT verified until user supplies real API keys.
 */
import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import {
  getCatalogProvider,
  type AiFeatureKey,
  type AiModelCapability,
  type AiTier,
} from './aiCatalog.ts';
import {
  buildAuthHeaders,
  classifyHttpFailure,
  estimateTokenCount,
  joinUrlPath,
  readRateLimitHeaders,
  redactPiiForAi,
  validateAiBaseUrl,
  type AiEcosystemService,
  type AiProviderRecord,
  type FetchOverride,
} from './aiEcosystem.ts';
import { redactSecrets, sanitizeErrorMessage } from './logger.ts';

export type SpecializedCapabilityKey =
  | 'vision'
  | 'audio_transcription'
  | 'tts'
  | 'document'
  | 'embedding'
  | 'rerank';

export const CAPABILITY_TO_FEATURE: Record<SpecializedCapabilityKey, AiFeatureKey> = {
  vision: 'media_understanding',
  audio_transcription: 'audio_transcription',
  tts: 'audio_generation',
  document: 'document_analysis',
  embedding: 'semantic_search',
  rerank: 'reranking',
};

export const SPECIALIZED_LIMITS = {
  MAX_IMAGE_BYTES: 6 * 1024 * 1024, // 6 MB decoded
  MAX_DOCUMENT_BYTES: 6 * 1024 * 1024, // 6 MB decoded
  MAX_AUDIO_BYTES: 10 * 1024 * 1024, // 10 MB decoded
  MAX_TTS_CHARS: 4000,
  MAX_EMBED_TEXTS: 32,
  MAX_EMBED_TEXT_CHARS: 2000,
  MAX_RERANK_DOCS: 50,
  MAX_RERANK_DOC_CHARS: 2000,
  DEFAULT_TIMEOUT_MS: 25_000,
} as const;

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/ogg',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/wav',
  'audio/webm',
  'audio/flac',
]);
const ALLOWED_DOC_MIMES = new Set(['application/pdf', 'text/plain', 'text/markdown', 'text/csv']);

export interface SpecializedBaseRequest {
  accountId: string;
  providerId?: string;
  modelId?: string;
  isPrivateChat?: boolean;
  consentGranted?: boolean;
  allowPaidOverride?: boolean;
  timeoutMs?: number;
}

export interface VisionRequest extends SpecializedBaseRequest {
  imageBase64: string;
  mimeType: string;
  prompt: string;
}

export interface AudioTranscriptionRequest extends SpecializedBaseRequest {
  audioBase64: string;
  mimeType: string;
  prompt?: string;
  language?: string;
}

export interface TtsRequest extends SpecializedBaseRequest {
  text: string;
  voice?: string;
}

export interface DocumentAnalysisRequest extends SpecializedBaseRequest {
  documentBase64?: string;
  mimeType: string;
  textContent?: string;
  prompt: string;
}

export interface EmbeddingRequest extends SpecializedBaseRequest {
  texts: string[];
}

export interface RerankRequest extends SpecializedBaseRequest {
  query: string;
  documents: string[];
  topN?: number;
}

export type SpecializedErrorCode =
  | 'INVALID_INPUT'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MIME'
  | 'AI_DISABLED'
  | 'FEATURE_DISABLED'
  | 'PRIVATE_CHAT_EXCLUDED'
  | 'CONSENT_REQUIRED'
  | 'LIMIT_EXCEEDED'
  | 'SPEND_LIMIT_EXCEEDED'
  | 'NO_PROVIDER'
  | 'PAID_BLOCKED'
  | 'PROVIDER_UNSUPPORTED'
  | 'CAPABILITY_MISMATCH'
  | 'RATE_LIMITED'
  | 'QUOTA_EXHAUSTED'
  | 'UPSTREAM_ERROR';

export interface SpecializedResultBase {
  ok: boolean;
  capability: SpecializedCapabilityKey;
  providerId: string | null;
  model: string | null;
  tier: AiTier;
  latencyMs: number;
  error?: string;
  code?: SpecializedErrorCode;
  verificationStatus: 'adapter_ready_not_live_tested';
  draftOnly: true;
  requiresExplicitSendApproval: true;
}

export interface TextSpecializedResult extends SpecializedResultBase {
  text: string | null;
}

export interface TtsSpecializedResult extends SpecializedResultBase {
  audioBase64: string | null;
  mimeType: string | null;
}

export interface EmbeddingSpecializedResult extends SpecializedResultBase {
  embeddings: number[][] | null;
  dimensions: number | null;
}

export interface RerankItem {
  index: number;
  relevanceScore: number;
  document?: string;
}

export interface RerankSpecializedResult extends SpecializedResultBase {
  results: RerankItem[] | null;
}

export interface GeminiClientLike {
  interactions: {
    create(params: Record<string, unknown>): Promise<{
      output_text?: string;
      output_audio?: { data?: string; mime_type?: string };
      usage?: { total_input_tokens?: number; total_output_tokens?: number };
    }>;
  };
  models: {
    embedContent(params: Record<string, unknown>): Promise<{
      embeddings?: Array<{ values?: number[] }>;
    }>;
  };
}

export interface SpecializedAdaptersDeps {
  fetchImpl?: FetchOverride;
  geminiClientFactory?: (opts: { apiKey: string; apiVersion?: string; timeoutMs: number }) => GeminiClientLike;
}

function estimateBase64Bytes(b64: string): number {
  const cleaned = b64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (!cleaned) return 0;
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

function stripDataUrlPrefix(b64: string): string {
  return b64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
}

function isValidBase64(cleaned: string): boolean {
  return cleaned.length > 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(cleaned);
}

function defaultGeminiFactory(opts: {
  apiKey: string;
  apiVersion?: string;
  timeoutMs: number;
}): GeminiClientLike {
  const client = new GoogleGenAI({
    apiKey: opts.apiKey,
    ...(opts.apiVersion ? { apiVersion: opts.apiVersion } : {}),
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: opts.timeoutMs,
    },
  });
  return client as unknown as GeminiClientLike;
}

function mimeToExtension(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case 'audio/mpeg':
    case 'audio/mp3':
      return 'mp3';
    case 'audio/mp4':
    case 'audio/m4a':
      return 'm4a';
    case 'audio/wav':
      return 'wav';
    case 'audio/webm':
      return 'webm';
    case 'audio/flac':
      return 'flac';
    case 'audio/ogg':
    default:
      return 'ogg';
  }
}

export class AiSpecializedService {
  private readonly ai: AiEcosystemService;
  private readonly fetchImpl: FetchOverride;
  private readonly geminiFactory: (opts: {
    apiKey: string;
    apiVersion?: string;
    timeoutMs: number;
  }) => GeminiClientLike;

  constructor(ai: AiEcosystemService, deps: SpecializedAdaptersDeps = {}) {
    this.ai = ai;
    this.fetchImpl = deps.fetchImpl ?? ai.getFetchImpl();
    this.geminiFactory = deps.geminiClientFactory ?? defaultGeminiFactory;
  }

  private baseFail<T extends SpecializedResultBase>(
    capability: SpecializedCapabilityKey,
    code: SpecializedErrorCode,
    error: string,
    extra: Omit<T, keyof SpecializedResultBase> & Partial<SpecializedResultBase>
  ): T {
    return {
      ok: false,
      capability,
      providerId: null,
      model: null,
      tier: 'unknown',
      latencyMs: 0,
      error,
      code,
      verificationStatus: 'adapter_ready_not_live_tested',
      draftOnly: true,
      requiresExplicitSendApproval: true,
      ...extra,
    } as T;
  }

  private resolveCandidate(
    capability: SpecializedCapabilityKey,
    req: SpecializedBaseRequest,
    supportedAdapters: Set<AiProviderRecord['adapter']>
  ):
    | { ok: true; provider: AiProviderRecord; model: string; tier: AiTier; apiKey: string | null }
    | { ok: false; code: SpecializedErrorCode; error: string } {
    const settings = this.ai.getSettings(req.accountId);
    const featureKey = CAPABILITY_TO_FEATURE[capability];
    const featureRoute = settings.featureRoutes[featureKey];

    if (settings.emergencyDisableAi) {
      return { ok: false, code: 'AI_DISABLED', error: 'AI is disabled by Emergency Disable toggle.' };
    }
    if (featureRoute && featureRoute.enabled === false) {
      return {
        ok: false,
        code: 'FEATURE_DISABLED',
        error: `AI feature "${featureKey}" is disabled in settings. Enable it in AI Provider Center.`,
      };
    }
    if (req.isPrivateChat && settings.privacyExcludePrivateChats) {
      return {
        ok: false,
        code: 'PRIVATE_CHAT_EXCLUDED',
        error: 'Private chat content is excluded from external AI processing by your privacy settings.',
      };
    }
    if (settings.privacyRequireConsent && req.consentGranted === false) {
      return {
        ok: false,
        code: 'CONSENT_REQUIRED',
        error: 'Explicit consent is required before sending content to an AI provider.',
      };
    }

    const db = this.ai.getDb();
    const usageSummary = db.getAiUsageSummary(req.accountId);
    if (usageSummary.dailyRequests >= settings.dailyRequestLimit) {
      return {
        ok: false,
        code: 'LIMIT_EXCEEDED',
        error: `Daily AI request limit (${settings.dailyRequestLimit}) reached.`,
      };
    }
    if (featureRoute?.dailyLimit) {
      const featUsage = db.getAiFeatureUsage(req.accountId, featureKey);
      if (featUsage.dailyRequests >= featureRoute.dailyLimit) {
        return {
          ok: false,
          code: 'LIMIT_EXCEEDED',
          error: `Daily AI request limit (${featureRoute.dailyLimit}) reached for "${featureKey}".`,
        };
      }
    }
    if (
      settings.allowPaidProvider &&
      settings.monthlySpendingLimitUsd > 0 &&
      usageSummary.monthlyEstimatedCostUsd >= settings.monthlySpendingLimitUsd
    ) {
      return {
        ok: false,
        code: 'SPEND_LIMIT_EXCEEDED',
        error: `Monthly estimated AI spend limit ($${settings.monthlySpendingLimitUsd}) reached.`,
      };
    }

    const now = Date.now();
    const compatibleOptions = this.ai
      .getCompatibleModelsForCapability(req.accountId, capability as AiModelCapability)
      .filter((opt) => opt.enabled && opt.configured);

    if (compatibleOptions.length === 0) {
      return {
        ok: false,
        code: 'PROVIDER_UNSUPPORTED',
        error: `No configured provider supports "${capability}". Configure a compatible provider in AI Provider Center.`,
      };
    }

    const providers = this.ai.listProviders(req.accountId);
    const requestedProviderId = req.providerId || featureRoute?.providerId;
    const requestedModelId = req.modelId || featureRoute?.modelId;
    const allowPaid = Boolean(
      (settings.allowPaidProvider && settings.routingMode !== 'FREE_ONLY') ||
        (req.allowPaidOverride && settings.allowPaidProvider)
    );

    let sawPaidBlocked = false;
    let sawUnsupportedAdapter = false;
    const eligible: Array<{
      provider: AiProviderRecord;
      model: string;
      tier: AiTier;
      apiKey: string | null;
      score: number;
    }> = [];

    for (const opt of compatibleOptions) {
      const prov = providers.find((p) => p.id === opt.providerId);
      if (!prov || !prov.enabled) continue;
      if (prov.circuitOpenUntil && prov.circuitOpenUntil > now) continue;
      if (requestedProviderId && prov.id !== requestedProviderId) continue;
      if (requestedModelId && opt.modelId !== requestedModelId && prov.id === requestedProviderId) continue;

      if (!supportedAdapters.has(prov.adapter)) {
        sawUnsupportedAdapter = true;
        continue;
      }

      const apiKey = this.ai.resolveDecryptedKeyPublic(req.accountId, prov.id);
      const cat = getCatalogProvider(prov.catalogId);
      if (cat?.requiresApiKey !== false && !prov.allowLocal && !apiKey) continue;

      const isFreeLike = opt.tier === 'free' || opt.tier === 'local' || opt.tier === 'trial';
      if (!isFreeLike && (!allowPaid || settings.routingMode === 'FREE_ONLY')) {
        sawPaidBlocked = true;
        continue;
      }
      if (!isFreeLike && settings.requireUserApprovalForPaid && !settings.autoPaidFallback && !req.allowPaidOverride) {
        sawPaidBlocked = true;
        continue;
      }

      let score = 0;
      if (requestedProviderId && prov.id === requestedProviderId) score += 1000;
      if (opt.tier === 'local') score += 120;
      else if (opt.tier === 'free') score += 100;
      else if (opt.tier === 'trial') score += 60;
      if (prov.status === 'CONNECTED') score += 15;
      score += Math.max(0, 30 - prov.priority);
      eligible.push({ provider: prov, model: opt.modelId, tier: opt.tier, apiKey, score });
    }

    if (eligible.length === 0) {
      if (sawPaidBlocked) {
        return {
          ok: false,
          code: 'PAID_BLOCKED',
          error: `Free-Only protection blocked paid model usage for "${capability}".`,
        };
      }
      if (sawUnsupportedAdapter) {
        return {
          ok: false,
          code: 'PROVIDER_UNSUPPORTED',
          error: `Selected provider adapter does not implement "${capability}".`,
        };
      }
      return {
        ok: false,
        code: 'CAPABILITY_MISMATCH',
        error: `No eligible provider/model matches "${capability}" under current routing and privacy settings.`,
      };
    }

    eligible.sort((a, b) => b.score - a.score);
    return { ok: true, ...eligible[0] };
  }

  private recordUsage(
    accountId: string,
    providerId: string,
    model: string,
    capability: SpecializedCapabilityKey,
    status: 'ok' | 'rate_limited' | 'quota_exhausted' | 'error',
    latencyMs: number,
    inputTokens: number | null,
    outputTokens: number | null,
    errorCode: string | null,
    errorMessage: string | null
  ): void {
    this.ai.getDb().appendAiUsageLog({
      id: `aiu-${crypto.randomUUID().slice(0, 12)}`,
      accountId,
      providerId,
      model,
      feature: CAPABILITY_TO_FEATURE[capability],
      status,
      inputTokens,
      outputTokens,
      tokensEstimated: true,
      estimatedCostUsd: null,
      latencyMs,
      errorCode,
      errorMessage: errorMessage ? redactSecrets(errorMessage).slice(0, 300) : null,
      createdAt: Date.now(),
    });
  }

  private mapErrorToResult<T extends SpecializedResultBase>(
    capability: SpecializedCapabilityKey,
    provider: AiProviderRecord,
    model: string,
    tier: AiTier,
    latencyMs: number,
    err: unknown,
    accountId: string
  ): T {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const msg = isAbort ? 'Request timed out.' : redactSecrets(sanitizeErrorMessage(err)).slice(0, 260);
    const statusMatch = msg.match(/\b(400|401|402|403|404|429|5\d{2})\b/);
    const httpStatus = statusMatch ? Number(statusMatch[1]) : undefined;
    const cls = classifyHttpFailure(httpStatus ?? 500, msg);
    const usageStatus =
      cls.status === 'RATE_LIMITED'
        ? 'rate_limited'
        : cls.status === 'QUOTA_EXHAUSTED'
          ? 'quota_exhausted'
          : 'error';
    this.recordUsage(accountId, provider.id, model, capability, usageStatus, latencyMs, null, null, cls.status, msg);
    return {
      ok: false,
      capability,
      providerId: provider.id,
      model,
      tier,
      latencyMs,
      error: msg,
      code:
        cls.code === 'RATE_LIMITED'
          ? 'RATE_LIMITED'
          : cls.code === 'QUOTA_EXHAUSTED'
            ? 'QUOTA_EXHAUSTED'
            : 'UPSTREAM_ERROR',
      verificationStatus: 'adapter_ready_not_live_tested',
      draftOnly: true,
      requiresExplicitSendApproval: true,
    } as T;
  }

  // 1. Vision (media_understanding)
  async analyzeMedia(req: VisionRequest): Promise<TextSpecializedResult> {
    const mime = (req.mimeType || '').trim().toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.has(mime)) {
      return this.baseFail('vision', 'UNSUPPORTED_MIME', `Unsupported image MIME type "${mime}".`, { text: null });
    }
    const cleanB64 = stripDataUrlPrefix(req.imageBase64 || '');
    if (!isValidBase64(cleanB64)) {
      return this.baseFail('vision', 'INVALID_INPUT', 'Invalid base64 image payload.', { text: null });
    }
    const bytes = estimateBase64Bytes(cleanB64);
    if (bytes > SPECIALIZED_LIMITS.MAX_IMAGE_BYTES) {
      return this.baseFail('vision', 'PAYLOAD_TOO_LARGE', `Image exceeds ${SPECIALIZED_LIMITS.MAX_IMAGE_BYTES} byte limit.`, { text: null });
    }
    const settings = this.ai.getSettings(req.accountId);
    const safePrompt = (settings.privacyRedactPii ? redactPiiForAi(req.prompt) : req.prompt).trim().slice(0, 2000);
    if (!safePrompt) {
      return this.baseFail('vision', 'INVALID_INPUT', 'Prompt is required for image analysis.', { text: null });
    }

    const picked = this.resolveCandidate('vision', req, new Set(['gemini', 'openai_compat']));
    if (!picked.ok) {
      return this.baseFail('vision', picked.code, picked.error, { text: null });
    }

    const timeoutMs = Math.max(1000, Math.min(60_000, req.timeoutMs ?? SPECIALIZED_LIMITS.DEFAULT_TIMEOUT_MS));
    const started = Date.now();
    try {
      if (picked.provider.adapter === 'gemini') {
        const client = this.geminiFactory({ apiKey: picked.apiKey!, timeoutMs });
        const interaction = await client.interactions.create({
          model: picked.model,
          input: [
            { type: 'image', mime_type: mime, data: cleanB64 },
            { type: 'text', text: safePrompt },
          ],
          store: false,
        });
        const text = interaction.output_text?.trim() ?? '';
        const latencyMs = Date.now() - started;
        if (!text) {
          this.recordUsage(req.accountId, picked.provider.id, picked.model, 'vision', 'error', latencyMs, null, 0, 'EMPTY', 'Empty vision response');
          return this.baseFail('vision', 'UPSTREAM_ERROR', 'Provider returned an empty vision response.', { text: null, providerId: picked.provider.id, model: picked.model, tier: picked.tier, latencyMs });
        }
        this.recordUsage(req.accountId, picked.provider.id, picked.model, 'vision', 'ok', latencyMs, estimateTokenCount(safePrompt), estimateTokenCount(text), null, null);
        return {
          ok: true,
          capability: 'vision',
          text,
          providerId: picked.provider.id,
          model: picked.model,
          tier: picked.tier,
          latencyMs,
          verificationStatus: 'adapter_ready_not_live_tested',
          draftOnly: true,
          requiresExplicitSendApproval: true,
        };
      }

      // OpenAI-compatible vision chat completions (e.g. OpenRouter Qwen VL :free)
      const validated = validateAiBaseUrl(picked.provider.baseUrl, { allowLocal: picked.provider.allowLocal, requireHttpsRemote: true });
      if (!validated.ok || !validated.url) {
        return this.baseFail('vision', 'UPSTREAM_ERROR', validated.error ?? 'Invalid Base URL.', { text: null });
      }
      const endpoint = new URL(joinUrlPath(picked.provider.baseUrl, '/chat/completions'));
      const res = await this.fetchImpl(
        endpoint,
        {
          method: 'POST',
          headers: buildAuthHeaders(picked.provider.authHeader, picked.apiKey),
          body: JSON.stringify({
            model: picked.model,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: safePrompt },
                  { type: 'image_url', image_url: { url: `data:${mime};base64,${cleanB64}` } },
                ],
              },
            ],
            max_tokens: 512,
          }),
        },
        timeoutMs
      );
      const raw = await res.text();
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        const cls = classifyHttpFailure(res.status, raw);
        this.recordUsage(req.accountId, picked.provider.id, picked.model, 'vision', cls.status === 'RATE_LIMITED' ? 'rate_limited' : cls.status === 'QUOTA_EXHAUSTED' ? 'quota_exhausted' : 'error', latencyMs, null, 0, cls.status, cls.message);
        return this.baseFail('vision', cls.code === 'RATE_LIMITED' ? 'RATE_LIMITED' : cls.code === 'QUOTA_EXHAUSTED' ? 'QUOTA_EXHAUSTED' : 'UPSTREAM_ERROR', cls.message, { text: null, providerId: picked.provider.id, model: picked.model, tier: picked.tier, latencyMs });
      }
      const parsed = JSON.parse(raw) as { choices?: Array<{ message?: { content?: string } }> };
      const text = parsed.choices?.[0]?.message?.content?.trim() ?? '';
      if (!text) {
        this.recordUsage(req.accountId, picked.provider.id, picked.model, 'vision', 'error', latencyMs, estimateTokenCount(safePrompt), 0, 'EMPTY', 'Empty vision response');
        return this.baseFail('vision', 'UPSTREAM_ERROR', 'Vision provider returned empty text.', { text: null, providerId: picked.provider.id, model: picked.model, tier: picked.tier, latencyMs });
      }
      this.recordUsage(req.accountId, picked.provider.id, picked.model, 'vision', 'ok', latencyMs, estimateTokenCount(safePrompt), estimateTokenCount(text), null, null);
      return {
        ok: true,
        capability: 'vision',
        text,
        providerId: picked.provider.id,
        model: picked.model,
        tier: picked.tier,
        latencyMs,
        verificationStatus: 'adapter_ready_not_live_tested',
        draftOnly: true,
        requiresExplicitSendApproval: true,
      };
    } catch (err) {
      return this.mapErrorToResult<TextSpecializedResult>('vision', picked.provider, picked.model, picked.tier, Date.now() - started, err, req.accountId);
    }
  }

  // 2. Audio Transcription (STT)
  async transcribeAudio(req: AudioTranscriptionRequest): Promise<TextSpecializedResult> {
    const mime = (req.mimeType || '').trim().toLowerCase();
    if (!ALLOWED_AUDIO_MIMES.has(mime)) {
      return this.baseFail('audio_transcription', 'UNSUPPORTED_MIME', `Unsupported audio MIME type "${mime}".`, { text: null });
    }
    const cleanB64 = stripDataUrlPrefix(req.audioBase64 || '');
    if (!isValidBase64(cleanB64)) {
      return this.baseFail('audio_transcription', 'INVALID_INPUT', 'Invalid base64 audio payload.', { text: null });
    }
    const bytes = estimateBase64Bytes(cleanB64);
    if (bytes > SPECIALIZED_LIMITS.MAX_AUDIO_BYTES) {
      return this.baseFail('audio_transcription', 'PAYLOAD_TOO_LARGE', `Audio exceeds ${SPECIALIZED_LIMITS.MAX_AUDIO_BYTES} byte limit.`, { text: null });
    }

    const picked = this.resolveCandidate('audio_transcription', req, new Set(['gemini', 'openai_compat']));
    if (!picked.ok) {
      return this.baseFail('audio_transcription', picked.code, picked.error, { text: null });
    }

    const timeoutMs = Math.max(1000, Math.min(60_000, req.timeoutMs ?? SPECIALIZED_LIMITS.DEFAULT_TIMEOUT_MS));
    const started = Date.now();
    try {
      if (picked.provider.adapter === 'gemini') {
        const client = this.geminiFactory({ apiKey: picked.apiKey!, apiVersion: 'v1beta', timeoutMs });
        const promptText = req.prompt?.trim() || 'Transcribe this audio accurately. Return plain text only.';
        const interaction = await client.interactions.create({
          model: picked.model,
          input: [
            { type: 'audio', mime_type: mime, data: cleanB64 },
            { type: 'text', text: promptText },
          ],
          store: false,
        });
        const text = interaction.output_text?.trim() ?? '';
        const latencyMs = Date.now() - started;
        if (!text) {
          this.recordUsage(req.accountId, picked.provider.id, picked.model, 'audio_transcription', 'error', latencyMs, null, 0, 'EMPTY', 'Empty STT output');
          return this.baseFail('audio_transcription', 'UPSTREAM_ERROR', 'Transcription returned empty text.', { text: null, providerId: picked.provider.id, model: picked.model, tier: picked.tier, latencyMs });
        }
        this.recordUsage(req.accountId, picked.provider.id, picked.model, 'audio_transcription', 'ok', latencyMs, null, estimateTokenCount(text), null, null);
        return {
          ok: true,
          capability: 'audio_transcription',
          text,
          providerId: picked.provider.id,
          model: picked.model,
          tier: picked.tier,
          latencyMs,
          verificationStatus: 'adapter_ready_not_live_tested',
          draftOnly: true,
          requiresExplicitSendApproval: true,
        };
      }

      // OpenAI-compatible Whisper multipart endpoint (e.g. Groq whisper-large-v3-turbo)
      const validated = validateAiBaseUrl(picked.provider.baseUrl, { allowLocal: picked.provider.allowLocal, requireHttpsRemote: true });
      if (!validated.ok || !validated.url) {
        return this.baseFail('audio_transcription', 'UPSTREAM_ERROR', validated.error ?? 'Invalid Base URL.', { text: null });
      }
      const endpoint = new URL(joinUrlPath(picked.provider.baseUrl, '/audio/transcriptions'));
      const form = new FormData();
      const buffer = Buffer.from(cleanB64, 'base64');
      const blob = new Blob([buffer], { type: mime });
      form.append('file', blob, `audio.${mimeToExtension(mime)}`);
      form.append('model', picked.model);
      if (req.language?.trim()) form.append('language', req.language.trim().slice(0, 10));
      if (req.prompt?.trim()) form.append('prompt', req.prompt.trim().slice(0, 400));

      const authHeaders = buildAuthHeaders(picked.provider.authHeader, picked.apiKey);
      delete authHeaders['Content-Type']; // Let fetch attach multipart boundary

      const res = await this.fetchImpl(
        endpoint,
        {
          method: 'POST',
          headers: authHeaders,
          body: form,
        },
        timeoutMs
      );
      const raw = await res.text();
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        const cls = classifyHttpFailure(res.status, raw);
        this.recordUsage(req.accountId, picked.provider.id, picked.model, 'audio_transcription', cls.status === 'RATE_LIMITED' ? 'rate_limited' : cls.status === 'QUOTA_EXHAUSTED' ? 'quota_exhausted' : 'error', latencyMs, null, 0, cls.status, cls.message);
        return this.baseFail('audio_transcription', cls.code === 'RATE_LIMITED' ? 'RATE_LIMITED' : cls.code === 'QUOTA_EXHAUSTED' ? 'QUOTA_EXHAUSTED' : 'UPSTREAM_ERROR', cls.message, { text: null, providerId: picked.provider.id, model: picked.model, tier: picked.tier, latencyMs });
      }
      const parsed = JSON.parse(raw) as { text?: string };
      const text = parsed.text?.trim() ?? '';
      if (!text) {
        this.recordUsage(req.accountId, picked.provider.id, picked.model, 'audio_transcription', 'error', latencyMs, null, 0, 'EMPTY', 'Empty STT output');
        return this.baseFail('audio_transcription', 'UPSTREAM_ERROR', 'Transcription provider returned empty text.', { text: null, providerId: picked.provider.id, model: picked.model, tier: picked.tier, latencyMs });
      }
      this.recordUsage(req.accountId, picked.provider.id, picked.model, 'audio_transcription', 'ok', latencyMs, null, estimateTokenCount(text), null, null);
      return {
        ok: true,
        capability: 'audio_transcription',
        text,
        providerId: picked.provider.id,
        model: picked.model,
        tier: picked.tier,
        latencyMs,
        verificationStatus: 'adapter_ready_not_live_tested',
        draftOnly: true,
        requiresExplicitSendApproval: true,
      };
    } catch (err) {
      return this.mapErrorToResult<TextSpecializedResult>('audio_transcription', picked.provider, picked.model, picked.tier, Date.now() - started, err, req.accountId);
    }
  }

  // 3. Text-to-Speech (TTS)
  async synthesizeSpeech(req: TtsRequest): Promise<TtsSpecializedResult> {
    const rawText = (req.text || '').trim();
    if (!rawText) {
      return this.baseFail('tts', 'INVALID_INPUT', 'Text is required for speech synthesis.', { audioBase64: null, mimeType: null });
    }
    if (rawText.length > SPECIALIZED_LIMITS.MAX_TTS_CHARS) {
      return this.baseFail('tts', 'PAYLOAD_TOO_LARGE', `TTS text exceeds ${SPECIALIZED_LIMITS.MAX_TTS_CHARS} character limit.`, { audioBase64: null, mimeType: null });
    }

    const settings = this.ai.getSettings(req.accountId);
    const safeText = settings.privacyRedactPii ? redactPiiForAi(rawText) : rawText;

    const picked = this.resolveCandidate('tts', req, new Set(['gemini']));
    if (!picked.ok) {
      return this.baseFail('tts', picked.code, picked.error, { audioBase64: null, mimeType: null });
    }

    const timeoutMs = Math.max(1000, Math.min(60_000, req.timeoutMs ?? SPECIALIZED_LIMITS.DEFAULT_TIMEOUT_MS));
    const started = Date.now();
    try {
      const client = this.geminiFactory({ apiKey: picked.apiKey!, apiVersion: 'v1beta', timeoutMs });
      const interaction = await client.interactions.create({
        model: picked.model,
        input: safeText,
        response_format: { type: 'audio' },
        ...(req.voice?.trim() ? { generation_config: { voice: req.voice.trim().slice(0, 64) } } : {}),
        store: false,
      });
      const audioData = interaction.output_audio?.data;
      const mimeType = interaction.output_audio?.mime_type || 'audio/wav';
      const latencyMs = Date.now() - started;
      if (!audioData) {
        this.recordUsage(req.accountId, picked.provider.id, picked.model, 'tts', 'error', latencyMs, estimateTokenCount(safeText), 0, 'EMPTY', 'No audio output');
        return this.baseFail('tts', 'UPSTREAM_ERROR', 'TTS provider returned no audio output.', { audioBase64: null, mimeType: null, providerId: picked.provider.id, model: picked.model, tier: picked.tier, latencyMs });
      }
      this.recordUsage(req.accountId, picked.provider.id, picked.model, 'tts', 'ok', latencyMs, estimateTokenCount(safeText), null, null, null);
      return {
        ok: true,
        capability: 'tts',
        audioBase64: audioData,
        mimeType,
        providerId: picked.provider.id,
        model: picked.model,
        tier: picked.tier,
        latencyMs,
        verificationStatus: 'adapter_ready_not_live_tested',
        draftOnly: true,
        requiresExplicitSendApproval: true,
      };
    } catch (err) {
      return this.mapErrorToResult<TtsSpecializedResult>('tts', picked.provider, picked.model, picked.tier, Date.now() - started, err, req.accountId);
    }
  }

  // 4. Document Analysis (PDF / text / markdown / csv)
  async analyzeDocument(req: DocumentAnalysisRequest): Promise<TextSpecializedResult> {
    const mime = (req.mimeType || '').trim().toLowerCase();
    if (!ALLOWED_DOC_MIMES.has(mime)) {
      return this.baseFail('document', 'UNSUPPORTED_MIME', `Unsupported document MIME type "${mime}". Allowed: PDF, TXT, MD, CSV.`, { text: null });
    }
    const settings = this.ai.getSettings(req.accountId);
    const safePrompt = (settings.privacyRedactPii ? redactPiiForAi(req.prompt) : req.prompt).trim().slice(0, 2000);
    if (!safePrompt) {
      return this.baseFail('document', 'INVALID_INPUT', 'Prompt is required for document analysis.', { text: null });
    }

    let inputBlocks: Array<Record<string, unknown>>;
    if (req.documentBase64) {
      const cleanB64 = stripDataUrlPrefix(req.documentBase64);
      if (!isValidBase64(cleanB64)) {
        return this.baseFail('document', 'INVALID_INPUT', 'Invalid base64 document payload.', { text: null });
      }
      const bytes = estimateBase64Bytes(cleanB64);
      if (bytes > SPECIALIZED_LIMITS.MAX_DOCUMENT_BYTES) {
        return this.baseFail('document', 'PAYLOAD_TOO_LARGE', `Document exceeds ${SPECIALIZED_LIMITS.MAX_DOCUMENT_BYTES} byte limit.`, { text: null });
      }
      inputBlocks = [
        { type: 'document', mime_type: mime, data: cleanB64 },
        { type: 'text', text: safePrompt },
      ];
    } else if (req.textContent?.trim()) {
      const safeDoc = (settings.privacyRedactPii ? redactPiiForAi(req.textContent) : req.textContent).slice(0, 12_000);
      inputBlocks = [{ type: 'text', text: `Document (${mime}):\n${safeDoc}\n\nInstruction: ${safePrompt}` }];
    } else {
      return this.baseFail('document', 'INVALID_INPUT', 'Provide either documentBase64 or textContent.', { text: null });
    }

    const picked = this.resolveCandidate('document', req, new Set(['gemini']));
    if (!picked.ok) {
      return this.baseFail('document', picked.code, picked.error, { text: null });
    }

    const timeoutMs = Math.max(1000, Math.min(60_000, req.timeoutMs ?? SPECIALIZED_LIMITS.DEFAULT_TIMEOUT_MS));
    const started = Date.now();
    try {
      const client = this.geminiFactory({ apiKey: picked.apiKey!, timeoutMs });
      const interaction = await client.interactions.create({
        model: picked.model,
        input: inputBlocks,
        store: false,
      });
      const text = interaction.output_text?.trim() ?? '';
      const latencyMs = Date.now() - started;
      if (!text) {
        this.recordUsage(req.accountId, picked.provider.id, picked.model, 'document', 'error', latencyMs, null, 0, 'EMPTY', 'Empty document response');
        return this.baseFail('document', 'UPSTREAM_ERROR', 'Document provider returned empty output.', { text: null, providerId: picked.provider.id, model: picked.model, tier: picked.tier, latencyMs });
      }
      this.recordUsage(req.accountId, picked.provider.id, picked.model, 'document', 'ok', latencyMs, estimateTokenCount(safePrompt), estimateTokenCount(text), null, null);
      return {
        ok: true,
        capability: 'document',
        text,
        providerId: picked.provider.id,
        model: picked.model,
        tier: picked.tier,
        latencyMs,
        verificationStatus: 'adapter_ready_not_live_tested',
        draftOnly: true,
        requiresExplicitSendApproval: true,
      };
    } catch (err) {
      return this.mapErrorToResult<TextSpecializedResult>('document', picked.provider, picked.model, picked.tier, Date.now() - started, err, req.accountId);
    }
  }

  // 5. Embeddings (semantic_search)
  async embedTexts(req: EmbeddingRequest): Promise<EmbeddingSpecializedResult> {
    if (!Array.isArray(req.texts) || req.texts.length === 0) {
      return this.baseFail('embedding', 'INVALID_INPUT', 'Provide at least one text string to embed.', { embeddings: null, dimensions: null });
    }
    if (req.texts.length > SPECIALIZED_LIMITS.MAX_EMBED_TEXTS) {
      return this.baseFail('embedding', 'PAYLOAD_TOO_LARGE', `Maximum ${SPECIALIZED_LIMITS.MAX_EMBED_TEXTS} texts per embedding request.`, { embeddings: null, dimensions: null });
    }
    const settings = this.ai.getSettings(req.accountId);
    const safeTexts = req.texts
      .map((t) => (settings.privacyRedactPii ? redactPiiForAi(String(t)) : String(t)).trim().slice(0, SPECIALIZED_LIMITS.MAX_EMBED_TEXT_CHARS))
      .filter(Boolean);
    if (safeTexts.length === 0) {
      return this.baseFail('embedding', 'INVALID_INPUT', 'No non-empty text strings provided.', { embeddings: null, dimensions: null });
    }

    const picked = this.resolveCandidate('embedding', req, new Set(['gemini', 'cohere', 'cloudflare_ai', 'openai_compat']));
    if (!picked.ok) {
      return this.baseFail('embedding', picked.code, picked.error, { embeddings: null, dimensions: null });
    }

    const timeoutMs = Math.max(1000, Math.min(60_000, req.timeoutMs ?? SPECIALIZED_LIMITS.DEFAULT_TIMEOUT_MS));
    const started = Date.now();
    try {
      if (picked.provider.adapter === 'gemini') {
        const client = this.geminiFactory({ apiKey: picked.apiKey!, timeoutMs });
        const result = await client.models.embedContent({
          model: picked.model,
          contents: safeTexts,
        });
        const vectors = (result.embeddings ?? []).map((e) => e.values ?? []).filter((v) => v.length > 0);
        const latencyMs = Date.now() - started;
        if (vectors.length === 0) {
          return this.baseFail('embedding', 'UPSTREAM_ERROR', 'Gemini returned no embedding vectors.', { embeddings: null, dimensions: null, providerId: picked.provider.id, model: picked.model, tier: picked.tier, latencyMs });
        }
        this.recordUsage(req.accountId, picked.provider.id, picked.model, 'embedding', 'ok', latencyMs, safeTexts.reduce((s, t) => s + estimateTokenCount(t), 0), null, null, null);
        return {
          ok: true,
          capability: 'embedding',
          embeddings: vectors,
          dimensions: vectors[0].length,
          providerId: picked.provider.id,
          model: picked.model,
          tier: picked.tier,
          latencyMs,
          verificationStatus: 'adapter_ready_not_live_tested',
          draftOnly: true,
          requiresExplicitSendApproval: true,
        };
      }

      const validated = validateAiBaseUrl(picked.provider.baseUrl, { allowLocal: picked.provider.allowLocal, requireHttpsRemote: true });
      if (!validated.ok || !validated.url) {
        return this.baseFail('embedding', 'UPSTREAM_ERROR', validated.error ?? 'Invalid Base URL.', { embeddings: null, dimensions: null });
      }

      let endpoint: URL;
      let payload: Record<string, unknown>;
      if (picked.provider.adapter === 'cohere') {
        endpoint = new URL(joinUrlPath(picked.provider.baseUrl, '/embed'));
        payload = { model: picked.model, texts: safeTexts, input_type: 'search_document', embedding_types: ['float'] };
      } else if (picked.provider.adapter === 'cloudflare_ai') {
        if (!picked.provider.baseUrl.includes('/accounts/')) {
          return this.baseFail('embedding', 'UPSTREAM_ERROR', 'Cloudflare Base URL must include /accounts/<ACCOUNT_ID>/ai.', { embeddings: null, dimensions: null });
        }
        endpoint = new URL(joinUrlPath(picked.provider.baseUrl, `/run/${picked.model}`));
        payload = { text: safeTexts };
      } else {
        endpoint = new URL(joinUrlPath(picked.provider.baseUrl, '/embeddings'));
        payload = { model: picked.model, input: safeTexts };
      }

      const res = await this.fetchImpl(
        endpoint,
        {
          method: 'POST',
          headers: buildAuthHeaders(picked.provider.authHeader || 'Authorization', picked.apiKey),
          body: JSON.stringify(payload),
        },
        timeoutMs
      );
      const raw = await res.text();
      const latencyMs = Date.now() - started;
      const rl = readRateLimitHeaders(res.headers);
      if (!res.ok) {
        const cls = classifyHttpFailure(res.status, raw);
        this.recordUsage(req.accountId, picked.provider.id, picked.model, 'embedding', cls.status === 'RATE_LIMITED' ? 'rate_limited' : cls.status === 'QUOTA_EXHAUSTED' ? 'quota_exhausted' : 'error', latencyMs, null, null, cls.status, cls.message);
        return this.baseFail('embedding', cls.code === 'RATE_LIMITED' ? 'RATE_LIMITED' : cls.code === 'QUOTA_EXHAUSTED' ? 'QUOTA_EXHAUSTED' : 'UPSTREAM_ERROR', `${cls.message}${rl.remaining ? ` (remaining=${rl.remaining})` : ''}`, { embeddings: null, dimensions: null, providerId: picked.provider.id, model: picked.model, tier: picked.tier, latencyMs });
      }

      const parsed = JSON.parse(raw) as {
        embeddings?: { float?: number[][] } | number[][];
        result?: { data?: number[][] };
        data?: Array<{ embedding?: number[] }>;
      };

      let vectors: number[][] = [];
      if (picked.provider.adapter === 'cohere') {
        const rawVecs = Array.isArray(parsed.embeddings)
          ? parsed.embeddings
          : Array.isArray(parsed.embeddings?.float)
            ? parsed.embeddings.float
            : [];
        vectors = rawVecs.filter((v) => Array.isArray(v) && v.length > 0);
      } else if (picked.provider.adapter === 'cloudflare_ai') {
        const rawVecs = Array.isArray(parsed.result?.data) ? parsed.result.data : [];
        vectors = rawVecs.filter((v) => Array.isArray(v) && v.length > 0);
      } else {
        vectors = (parsed.data ?? []).map((d) => d.embedding ?? []).filter((v) => Array.isArray(v) && v.length > 0);
      }

      if (vectors.length === 0) {
        this.recordUsage(req.accountId, picked.provider.id, picked.model, 'embedding', 'error', latencyMs, safeTexts.reduce((s, t) => s + estimateTokenCount(t), 0), null, 'EMPTY', 'Empty embedding vectors');
        return this.baseFail('embedding', 'UPSTREAM_ERROR', 'Embedding provider returned empty vectors.', { embeddings: null, dimensions: null, providerId: picked.provider.id, model: picked.model, tier: picked.tier, latencyMs });
      }
      this.recordUsage(req.accountId, picked.provider.id, picked.model, 'embedding', 'ok', latencyMs, safeTexts.reduce((s, t) => s + estimateTokenCount(t), 0), null, null, null);
      return {
        ok: true,
        capability: 'embedding',
        embeddings: vectors,
        dimensions: vectors[0].length,
        providerId: picked.provider.id,
        model: picked.model,
        tier: picked.tier,
        latencyMs,
        verificationStatus: 'adapter_ready_not_live_tested',
        draftOnly: true,
        requiresExplicitSendApproval: true,
      };
    } catch (err) {
      return this.mapErrorToResult<EmbeddingSpecializedResult>('embedding', picked.provider, picked.model, picked.tier, Date.now() - started, err, req.accountId);
    }
  }

  // 6. Reranking (Cohere v2 /rerank)
  async rerankDocuments(req: RerankRequest): Promise<RerankSpecializedResult> {
    const query = (req.query || '').trim();
    if (!query || !Array.isArray(req.documents) || req.documents.length === 0) {
      return this.baseFail('rerank', 'INVALID_INPUT', 'Query and at least one document are required.', { results: null });
    }
    if (req.documents.length > SPECIALIZED_LIMITS.MAX_RERANK_DOCS) {
      return this.baseFail('rerank', 'PAYLOAD_TOO_LARGE', `Maximum ${SPECIALIZED_LIMITS.MAX_RERANK_DOCS} documents per rerank request.`, { results: null });
    }
    const settings = this.ai.getSettings(req.accountId);
    const safeQuery = (settings.privacyRedactPii ? redactPiiForAi(query) : query).slice(0, 1000);
    const safeDocs = req.documents.map((d) =>
      (settings.privacyRedactPii ? redactPiiForAi(String(d)) : String(d)).slice(0, SPECIALIZED_LIMITS.MAX_RERANK_DOC_CHARS)
    );

    const picked = this.resolveCandidate('rerank', req, new Set(['cohere']));
    if (!picked.ok) {
      return this.baseFail('rerank', picked.code, picked.error, { results: null });
    }

    const validated = validateAiBaseUrl(picked.provider.baseUrl, { allowLocal: false, requireHttpsRemote: true });
    if (!validated.ok || !validated.url) {
      return this.baseFail('rerank', 'UPSTREAM_ERROR', validated.error ?? 'Invalid Cohere Base URL.', { results: null });
    }

    const timeoutMs = Math.max(1000, Math.min(60_000, req.timeoutMs ?? SPECIALIZED_LIMITS.DEFAULT_TIMEOUT_MS));
    const started = Date.now();
    try {
      const endpoint = new URL(joinUrlPath(picked.provider.baseUrl, '/rerank'));
      const res = await this.fetchImpl(
        endpoint,
        {
          method: 'POST',
          headers: buildAuthHeaders(picked.provider.authHeader || 'Authorization', picked.apiKey),
          body: JSON.stringify({
            model: picked.model,
            query: safeQuery,
            documents: safeDocs,
            top_n: Math.max(1, Math.min(safeDocs.length, req.topN ?? safeDocs.length)),
          }),
        },
        timeoutMs
      );
      const raw = await res.text();
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        const cls = classifyHttpFailure(res.status, raw);
        this.recordUsage(req.accountId, picked.provider.id, picked.model, 'rerank', cls.status === 'RATE_LIMITED' ? 'rate_limited' : cls.status === 'QUOTA_EXHAUSTED' ? 'quota_exhausted' : 'error', latencyMs, null, null, cls.status, cls.message);
        return this.baseFail('rerank', cls.code === 'RATE_LIMITED' ? 'RATE_LIMITED' : cls.code === 'QUOTA_EXHAUSTED' ? 'QUOTA_EXHAUSTED' : 'UPSTREAM_ERROR', cls.message, { results: null, providerId: picked.provider.id, model: picked.model, tier: picked.tier, latencyMs });
      }
      const parsed = JSON.parse(raw) as {
        results?: Array<{ index: number; relevance_score: number }>;
      };
      const items: RerankItem[] = (Array.isArray(parsed.results) ? parsed.results : [])
        .filter(
          (r) =>
            typeof r?.index === 'number' &&
            Number.isInteger(r.index) &&
            r.index >= 0 &&
            r.index < safeDocs.length &&
            typeof r?.relevance_score === 'number' &&
            Number.isFinite(r.relevance_score)
        )
        .map((r) => ({
          index: r.index,
          relevanceScore: r.relevance_score,
          document: safeDocs[r.index],
        }))
        .sort((a, b) => b.relevanceScore - a.relevanceScore);
      this.recordUsage(req.accountId, picked.provider.id, picked.model, 'rerank', 'ok', latencyMs, estimateTokenCount(safeQuery), null, null, null);
      return {
        ok: true,
        capability: 'rerank',
        results: items,
        providerId: picked.provider.id,
        model: picked.model,
        tier: picked.tier,
        latencyMs,
        verificationStatus: 'adapter_ready_not_live_tested',
        draftOnly: true,
        requiresExplicitSendApproval: true,
      };
    } catch (err) {
      return this.mapErrorToResult<RerankSpecializedResult>('rerank', picked.provider, picked.model, picked.tier, Date.now() - started, err, req.accountId);
    }
  }
}
