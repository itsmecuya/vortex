import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import {
  AI_FEATURES,
  AI_PROVIDER_CATALOG,
  getAiFeatureDefinition,
  getCatalogModel,
  getCatalogProvider,
  type AiAdapterKind,
  type AiFeatureKey,
  type AiModelCapability,
  type AiProviderCatalogEntry,
  type AiProviderConnectionStatus,
  type AiRoutingMode,
  type AiTier,
} from './aiCatalog.ts';
import type { VortexDatabase } from './database.ts';
import { redactSecrets, sanitizeErrorMessage, type RedactedLogger } from './logger.ts';
import { isPrivateOrLoopbackHost } from './security.ts';

export interface AiFeatureRouteConfig {
  enabled: boolean;
  providerId?: string;
  modelId?: string;
  fallbackProviderId?: string;
  fallbackModelId?: string;
  dailyLimit?: number;
  monthlySpendLimitUsd?: number;
  priority?: number;
}

export interface AiCompatibleModelOption {
  providerId: string;
  providerName: string;
  adapter: AiAdapterKind;
  modelId: string;
  modelLabel: string;
  tier: AiTier;
  capabilities: AiModelCapability[];
  enabled: boolean;
  configured: boolean;
}

export const SPECIALIZED_CAPABILITIES: ReadonlySet<AiModelCapability> = new Set([
  'vision',
  'audio_transcription',
  'tts',
  'document',
  'embedding',
  'rerank',
  'image_generation',
  'image_editing',
  'document_generation',
]);

export interface AiAccountSettings {
  routingMode: AiRoutingMode;
  allowPaidProvider: boolean;
  autoPaidFallback: boolean;
  requireUserApprovalForPaid: boolean;
  defaultProviderId: string | null;
  dailyRequestLimit: number;
  monthlySpendingLimitUsd: number;
  emergencyDisableAi: boolean;
  sharedApiKeyEnabled: boolean;
  mode: 'PERSONAL' | 'SAFE_SHARING';
  privacyExcludePrivateChats: boolean;
  privacyRedactPii: boolean;
  privacyRequireConsent: boolean;
  featureRoutes: Partial<Record<AiFeatureKey, AiFeatureRouteConfig>>;
}

export const DEFAULT_AI_ACCOUNT_SETTINGS: AiAccountSettings = {
  routingMode: 'FREE_ONLY',
  allowPaidProvider: false,
  autoPaidFallback: false,
  requireUserApprovalForPaid: true,
  defaultProviderId: null,
  dailyRequestLimit: 100,
  monthlySpendingLimitUsd: 0,
  emergencyDisableAi: false,
  sharedApiKeyEnabled: false,
  mode: 'PERSONAL',
  privacyExcludePrivateChats: true,
  privacyRedactPii: true,
  privacyRequireConsent: true,
  featureRoutes: Object.fromEntries(
    AI_FEATURES.map((f) => [f.key, { enabled: f.defaultEnabled }])
  ) as Partial<Record<AiFeatureKey, AiFeatureRouteConfig>>,
};

export interface AiProviderRecord {
  id: string;
  accountId: string;
  catalogId: string;
  displayName: string;
  adapter: AiAdapterKind;
  baseUrl: string;
  authHeader: string;
  defaultModel: string;
  customModels: string[];
  hasApiKey: boolean;
  keyMasked: string | null;
  enabled: boolean;
  priority: number;
  tierOverride: AiTier | null;
  allowLocal: boolean;
  status: AiProviderConnectionStatus;
  lastTestedAt: number | null;
  lastError: string | null;
  lastLatencyMs: number | null;
  consecutiveFailures: number;
  circuitOpenUntil: number | null;
  rateLimitRemaining: string | null;
  rateLimitResetAt: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface AiUsageLogRecord {
  id: string;
  accountId: string;
  providerId: string;
  model: string;
  feature: string;
  status: 'ok' | 'rate_limited' | 'quota_exhausted' | 'blocked_paid' | 'blocked_limit' | 'error';
  inputTokens: number | null;
  outputTokens: number | null;
  tokensEstimated: boolean;
  estimatedCostUsd: number | null;
  latencyMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: number;
}

export interface AiAuditLogRecord {
  id: string;
  accountId: string;
  action: string;
  providerId: string | null;
  detail: string;
  createdAt: number;
}

export interface AiGenerateRequest {
  accountId: string;
  feature: AiFeatureKey;
  prompt: string;
  systemInstruction?: string;
  providerId?: string;
  modelId?: string;
  isPrivateChat?: boolean;
  consentGranted?: boolean;
  allowPaidOverride?: boolean;
  maxOutputTokens?: number;
  timeoutMs?: number;
}

export interface AiGenerateResult {
  ok: boolean;
  text: string | null;
  providerId: string | null;
  model: string | null;
  tier: AiTier;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  tokensEstimated: boolean;
  estimatedCostUsd: number | null;
  attemptedProviders: Array<{ providerId: string; model: string; status: string; error?: string }>;
  error?: string;
  code?:
    | 'AI_DISABLED'
    | 'NO_PROVIDER'
    | 'PAID_BLOCKED'
    | 'CONSENT_REQUIRED'
    | 'PRIVATE_CHAT_EXCLUDED'
    | 'LIMIT_EXCEEDED'
    | 'SPEND_LIMIT_EXCEEDED'
    | 'CAPABILITY_MISMATCH'
    | 'FEATURE_DISABLED'
    | 'RATE_LIMITED'
    | 'QUOTA_EXHAUSTED'
    | 'UPSTREAM_ERROR';
  draftOnly: true;
  requiresExplicitSendApproval: true;
}

export interface AiProviderTestResult {
  ok: boolean;
  providerId: string;
  model: string;
  status: AiProviderConnectionStatus;
  latencyMs: number;
  httpStatus?: number;
  rateLimitRemaining?: string | null;
  rateLimitResetAt?: string | null;
  sampleReply?: string;
  error?: string;
  checkedAt: number;
}

export interface UrlValidationResult {
  ok: boolean;
  url?: URL;
  isLocal?: boolean;
  error?: string;
}

const ALLOWED_CUSTOM_HEADERS = new Set([
  'authorization',
  'x-api-key',
  'api-key',
  'x-goog-api-key',
  'x-auth-token',
]);

export function sanitizeAuthHeaderName(raw?: string | null): string {
  const cleaned = (raw ?? 'Authorization').trim().toLowerCase();
  if (!ALLOWED_CUSTOM_HEADERS.has(cleaned)) {
    throw new Error(
      `Unsupported auth header "${cleaned}". Allowed: ${Array.from(ALLOWED_CUSTOM_HEADERS).join(', ')}.`
    );
  }
  if (cleaned === 'authorization') return 'Authorization';
  return cleaned;
}

export function maskSecretKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}••••`;
  }
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function isLoopbackHostnameStrict(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1';
}

/**
 * Validates AI provider base URLs with strict SSRF protection.
 * - Remote endpoints MUST use https:// and cannot target loopback, private, link-local, or metadata hosts.
 * - Local AI endpoints (Ollama / local OpenAI-compatible) require explicit `allowLocal: true`
 *   and are restricted strictly to loopback (localhost, 127.0.0.1, ::1) — never RFC1918 or metadata IPs.
 */
export function validateAiBaseUrl(
  rawUrl: string,
  options: { allowLocal?: boolean; requireHttpsRemote?: boolean } = {}
): UrlValidationResult {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Base URL is required.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Embedded credentials in Base URL are not allowed.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Only https:// (or explicit loopback http://) URLs are allowed.' };
  }

  const hostname = parsed.hostname.trim().toLowerCase();
  const isLoopback = isLoopbackHostnameStrict(hostname);

  if (isLoopback) {
    if (!options.allowLocal) {
      return {
        ok: false,
        error: 'Local/loopback AI endpoints are blocked unless Local Endpoint is explicitly enabled.',
      };
    }
    return { ok: true, url: parsed, isLocal: true };
  }

  // Block private, link-local (169.254.169.254), metadata, CGNAT, and .local/.internal hosts
  if (isPrivateOrLoopbackHost(hostname)) {
    return {
      ok: false,
      error: 'Private, link-local, internal, and metadata addresses are strictly blocked.',
    };
  }

  const requireHttps = options.requireHttpsRemote !== false;
  if (requireHttps && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Remote AI provider endpoints must use HTTPS.' };
  }

  return { ok: true, url: parsed, isLocal: false };
}

/**
 * Redacts obvious PII and secrets before text leaves the device toward external AI providers.
 */
export function redactPiiForAi(text: string): string {
  if (!text) return text;
  let out = redactSecrets(text);
  // Emails
  out = out.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]');
  // Phone-like sequences (+62..., 08..., international 9–15 digits)
  out = out.replace(/(?:\+?\d[\d\s\-()]{8,16}\d)/g, '[REDACTED_PHONE]');
  // 16-digit IDs (e.g. NIK / card-like numbers)
  out = out.replace(/\b\d{16}\b/g, '[REDACTED_ID]');
  return out;
}

export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function classifyHttpFailure(
  status: number,
  bodyText: string
): { status: AiProviderConnectionStatus; code: AiGenerateResult['code']; message: string } {
  const lower = bodyText.toLowerCase();
  if (status === 401 || status === 403 || lower.includes('invalid api key') || lower.includes('api_key_invalid')) {
    return {
      status: 'INVALID_KEY',
      code: 'UPSTREAM_ERROR',
      message: `Authentication rejected by provider (HTTP ${status}). Verify your API key.`,
    };
  }
  if (
    status === 402 ||
    lower.includes('insufficient_quota') ||
    lower.includes('quota exceeded') ||
    lower.includes('credit balance')
  ) {
    return {
      status: 'QUOTA_EXHAUSTED',
      code: 'QUOTA_EXHAUSTED',
      message: `Provider quota or credits exhausted (HTTP ${status}).`,
    };
  }
  if (status === 429 || lower.includes('rate limit') || lower.includes('resource_exhausted')) {
    return {
      status: 'RATE_LIMITED',
      code: 'RATE_LIMITED',
      message: `Provider rate limit reached (HTTP ${status}).`,
    };
  }
  if (status === 404) {
    return {
      status: 'ERROR',
      code: 'UPSTREAM_ERROR',
      message: `Endpoint or model not found (HTTP 404). Verify Base URL and Model ID.`,
    };
  }
  if (status >= 500) {
    return {
      status: 'UNAVAILABLE',
      code: 'UPSTREAM_ERROR',
      message: `Provider temporarily unavailable (HTTP ${status}).`,
    };
  }
  return {
    status: 'ERROR',
    code: 'UPSTREAM_ERROR',
    message: `Provider returned HTTP ${status}.`,
  };
}

export function buildAuthHeaders(
  authHeaderName: string,
  apiKey: string | null,
  extra?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extra,
  };
  if (apiKey && apiKey.trim()) {
    if (authHeaderName.toLowerCase() === 'authorization') {
      headers.Authorization = `Bearer ${apiKey.trim()}`;
    } else {
      headers[authHeaderName] = apiKey.trim();
    }
  }
  return headers;
}

/**
 * Safe fetch that refuses HTTP redirects so API keys can never be bounced to an untrusted host.
 */
export async function safeProviderFetch(
  url: URL,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Math.min(60_000, timeoutMs)));
  try {
    const res = await fetch(url.toString(), {
      ...init,
      redirect: 'manual',
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      throw new Error('Provider attempted an HTTP redirect, which is blocked to protect API keys.');
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

export interface AdapterCallInput {
  provider: AiProviderRecord;
  apiKey: string | null;
  model: string;
  prompt: string;
  systemInstruction?: string;
  maxOutputTokens?: number;
  timeoutMs?: number;
}

export interface AdapterCallOutput {
  ok: boolean;
  text: string | null;
  httpStatus?: number;
  failureStatus?: AiProviderConnectionStatus;
  failureCode?: AiGenerateResult['code'];
  error?: string;
  inputTokens: number | null;
  outputTokens: number | null;
  tokensEstimated: boolean;
  rateLimitRemaining?: string | null;
  rateLimitResetAt?: string | null;
}

export function readRateLimitHeaders(headers: Headers): { remaining: string | null; resetAt: string | null } {
  const remaining =
    headers.get('x-ratelimit-remaining-requests') ??
    headers.get('x-ratelimit-remaining') ??
    headers.get('ratelimit-remaining') ??
    null;
  const resetAt =
    headers.get('retry-after') ??
    headers.get('x-ratelimit-reset-requests') ??
    headers.get('x-ratelimit-reset') ??
    headers.get('ratelimit-reset') ??
    null;
  return { remaining, resetAt };
}

export function joinUrlPath(baseUrl: string, suffix: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  const path = suffix.startsWith('/') ? suffix : `/${suffix}`;
  return `${base}${path}`;
}

export type FetchOverride = typeof safeProviderFetch;

async function callGeminiAdapter(input: AdapterCallInput): Promise<AdapterCallOutput> {
  if (!input.apiKey) {
    return {
      ok: false,
      text: null,
      failureStatus: 'NOT_CONFIGURED',
      failureCode: 'NO_PROVIDER',
      error: 'Google Gemini API key is not configured.',
      inputTokens: null,
      outputTokens: null,
      tokensEstimated: true,
    };
  }
  try {
    const client = new GoogleGenAI({
      apiKey: input.apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        timeout: input.timeoutMs ?? 20_000,
      },
    });
    const isChatLikeModel =
      !input.model.includes('embedding') &&
      !input.model.includes('transcribe') &&
      !input.model.includes('tts');
    const interaction = await client.interactions.create({
      model: input.model,
      input: input.prompt,
      system_instruction: input.systemInstruction,
      ...(isChatLikeModel ? { generation_config: { thinking_level: 'low' as const } } : {}),
      store: false,
    });
    const text = interaction.output_text?.trim() ?? '';
    if (!text) {
      return {
        ok: false,
        text: null,
        failureStatus: 'ERROR',
        failureCode: 'UPSTREAM_ERROR',
        error: 'Gemini returned an empty response.',
        inputTokens: estimateTokenCount(input.prompt),
        outputTokens: 0,
        tokensEstimated: true,
      };
    }
    const usage = (interaction as { usage?: { total_input_tokens?: number; total_output_tokens?: number } }).usage;
    const hasRealUsage =
      typeof usage?.total_input_tokens === 'number' && typeof usage?.total_output_tokens === 'number';
    return {
      ok: true,
      text,
      httpStatus: 200,
      inputTokens: hasRealUsage ? usage!.total_input_tokens! : estimateTokenCount(input.prompt),
      outputTokens: hasRealUsage ? usage!.total_output_tokens! : estimateTokenCount(text),
      tokensEstimated: !hasRealUsage,
    };
  } catch (err) {
    const msg = sanitizeErrorMessage(err);
    const statusMatch = msg.match(/\b(400|401|402|403|404|429|5\d{2})\b/);
    const httpStatus = statusMatch ? Number(statusMatch[1]) : undefined;
    const cls = classifyHttpFailure(httpStatus ?? 500, msg);
    return {
      ok: false,
      text: null,
      httpStatus,
      failureStatus: cls.status,
      failureCode: cls.code,
      error: redactSecrets(msg).slice(0, 280),
      inputTokens: estimateTokenCount(input.prompt),
      outputTokens: 0,
      tokensEstimated: true,
    };
  }
}

async function callOpenAiCompatAdapter(
  input: AdapterCallInput,
  fetchFn: FetchOverride
): Promise<AdapterCallOutput> {
  const validated = validateAiBaseUrl(input.provider.baseUrl, {
    allowLocal: input.provider.allowLocal,
    requireHttpsRemote: true,
  });
  if (!validated.ok || !validated.url) {
    return {
      ok: false,
      text: null,
      failureStatus: 'ERROR',
      failureCode: 'UPSTREAM_ERROR',
      error: validated.error ?? 'Invalid Base URL.',
      inputTokens: null,
      outputTokens: null,
      tokensEstimated: true,
    };
  }

  const endpoint = new URL(joinUrlPath(input.provider.baseUrl, '/chat/completions'));
  const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
  if (input.systemInstruction) {
    messages.push({ role: 'system', content: input.systemInstruction });
  }
  messages.push({ role: 'user', content: input.prompt });

  const body: Record<string, unknown> = {
    model: input.model,
    messages,
    max_tokens: Math.max(16, Math.min(4096, input.maxOutputTokens ?? 512)),
    temperature: 0.3,
  };

  try {
    const res = await fetchFn(
      endpoint,
      {
        method: 'POST',
        headers: buildAuthHeaders(input.provider.authHeader, input.apiKey),
        body: JSON.stringify(body),
      },
      input.timeoutMs ?? 20_000
    );
    const rl = readRateLimitHeaders(res.headers);
    const raw = await res.text();
    if (!res.ok) {
      const cls = classifyHttpFailure(res.status, raw);
      return {
        ok: false,
        text: null,
        httpStatus: res.status,
        failureStatus: cls.status,
        failureCode: cls.code,
        error: cls.message,
        inputTokens: estimateTokenCount(input.prompt),
        outputTokens: 0,
        tokensEstimated: true,
        rateLimitRemaining: rl.remaining,
        rateLimitResetAt: rl.resetAt,
      };
    }

    const parsed = JSON.parse(raw) as {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const msgContent = parsed.choices?.[0]?.message?.content;
    const text =
      typeof msgContent === 'string'
        ? msgContent.trim()
        : Array.isArray(msgContent)
          ? msgContent.map((p) => p?.text ?? '').join('').trim()
          : '';
    if (!text) {
      return {
        ok: false,
        text: null,
        httpStatus: res.status,
        failureStatus: 'ERROR',
        failureCode: 'UPSTREAM_ERROR',
        error: 'Provider returned an empty completion.',
        inputTokens: estimateTokenCount(input.prompt),
        outputTokens: 0,
        tokensEstimated: true,
        rateLimitRemaining: rl.remaining,
        rateLimitResetAt: rl.resetAt,
      };
    }
    const hasUsage =
      typeof parsed.usage?.prompt_tokens === 'number' &&
      typeof parsed.usage?.completion_tokens === 'number';
    return {
      ok: true,
      text,
      httpStatus: res.status,
      inputTokens: hasUsage ? parsed.usage!.prompt_tokens! : estimateTokenCount(input.prompt),
      outputTokens: hasUsage ? parsed.usage!.completion_tokens! : estimateTokenCount(text),
      tokensEstimated: !hasUsage,
      rateLimitRemaining: rl.remaining,
      rateLimitResetAt: rl.resetAt,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      text: null,
      failureStatus: 'UNAVAILABLE',
      failureCode: 'UPSTREAM_ERROR',
      error: isAbort ? 'Request timed out.' : sanitizeErrorMessage(err).slice(0, 240),
      inputTokens: estimateTokenCount(input.prompt),
      outputTokens: 0,
      tokensEstimated: true,
    };
  }
}

async function callCohereAdapter(
  input: AdapterCallInput,
  fetchFn: FetchOverride
): Promise<AdapterCallOutput> {
  const validated = validateAiBaseUrl(input.provider.baseUrl, {
    allowLocal: false,
    requireHttpsRemote: true,
  });
  if (!validated.ok || !validated.url) {
    return {
      ok: false,
      text: null,
      failureStatus: 'ERROR',
      failureCode: 'UPSTREAM_ERROR',
      error: validated.error ?? 'Invalid Cohere Base URL.',
      inputTokens: null,
      outputTokens: null,
      tokensEstimated: true,
    };
  }
  const endpoint = new URL(joinUrlPath(input.provider.baseUrl, '/chat'));
  const messages: Array<{ role: string; content: string }> = [];
  if (input.systemInstruction) {
    messages.push({ role: 'system', content: input.systemInstruction });
  }
  messages.push({ role: 'user', content: input.prompt });

  try {
    const res = await fetchFn(
      endpoint,
      {
        method: 'POST',
        headers: buildAuthHeaders(input.provider.authHeader || 'Authorization', input.apiKey),
        body: JSON.stringify({
          model: input.model,
          messages,
          max_tokens: Math.max(16, Math.min(4096, input.maxOutputTokens ?? 512)),
        }),
      },
      input.timeoutMs ?? 20_000
    );
    const rl = readRateLimitHeaders(res.headers);
    const raw = await res.text();
    if (!res.ok) {
      const cls = classifyHttpFailure(res.status, raw);
      return {
        ok: false,
        text: null,
        httpStatus: res.status,
        failureStatus: cls.status,
        failureCode: cls.code,
        error: cls.message,
        inputTokens: estimateTokenCount(input.prompt),
        outputTokens: 0,
        tokensEstimated: true,
        rateLimitRemaining: rl.remaining,
        rateLimitResetAt: rl.resetAt,
      };
    }
    const parsed = JSON.parse(raw) as {
      message?: { content?: Array<{ text?: string }> };
      usage?: { tokens?: { input_tokens?: number; output_tokens?: number } };
    };
    const text = parsed.message?.content?.map((c) => c.text ?? '').join('').trim() ?? '';
    if (!text) {
      return {
        ok: false,
        text: null,
        httpStatus: res.status,
        failureStatus: 'ERROR',
        failureCode: 'UPSTREAM_ERROR',
        error: 'Cohere returned an empty response.',
        inputTokens: estimateTokenCount(input.prompt),
        outputTokens: 0,
        tokensEstimated: true,
      };
    }
    const hasUsage =
      typeof parsed.usage?.tokens?.input_tokens === 'number' &&
      typeof parsed.usage?.tokens?.output_tokens === 'number';
    return {
      ok: true,
      text,
      httpStatus: res.status,
      inputTokens: hasUsage ? parsed.usage!.tokens!.input_tokens! : estimateTokenCount(input.prompt),
      outputTokens: hasUsage ? parsed.usage!.tokens!.output_tokens! : estimateTokenCount(text),
      tokensEstimated: !hasUsage,
      rateLimitRemaining: rl.remaining,
      rateLimitResetAt: rl.resetAt,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      text: null,
      failureStatus: 'UNAVAILABLE',
      failureCode: 'UPSTREAM_ERROR',
      error: isAbort ? 'Request timed out.' : sanitizeErrorMessage(err).slice(0, 240),
      inputTokens: estimateTokenCount(input.prompt),
      outputTokens: 0,
      tokensEstimated: true,
    };
  }
}

async function callCloudflareAiAdapter(
  input: AdapterCallInput,
  fetchFn: FetchOverride
): Promise<AdapterCallOutput> {
  const validated = validateAiBaseUrl(input.provider.baseUrl, {
    allowLocal: false,
    requireHttpsRemote: true,
  });
  if (!validated.ok || !validated.url || !input.provider.baseUrl.includes('/accounts/')) {
    return {
      ok: false,
      text: null,
      failureStatus: 'ERROR',
      failureCode: 'UPSTREAM_ERROR',
      error: 'Cloudflare Workers AI Base URL must include /accounts/<ACCOUNT_ID>/ai.',
      inputTokens: null,
      outputTokens: null,
      tokensEstimated: true,
    };
  }
  const endpoint = new URL(joinUrlPath(input.provider.baseUrl, `/run/${input.model}`));
  const messages: Array<{ role: string; content: string }> = [];
  if (input.systemInstruction) messages.push({ role: 'system', content: input.systemInstruction });
  messages.push({ role: 'user', content: input.prompt });

  try {
    const res = await fetchFn(
      endpoint,
      {
        method: 'POST',
        headers: buildAuthHeaders('Authorization', input.apiKey),
        body: JSON.stringify({ messages }),
      },
      input.timeoutMs ?? 20_000
    );
    const rl = readRateLimitHeaders(res.headers);
    const raw = await res.text();
    if (!res.ok) {
      const cls = classifyHttpFailure(res.status, raw);
      return {
        ok: false,
        text: null,
        httpStatus: res.status,
        failureStatus: cls.status,
        failureCode: cls.code,
        error: cls.message,
        inputTokens: estimateTokenCount(input.prompt),
        outputTokens: 0,
        tokensEstimated: true,
        rateLimitRemaining: rl.remaining,
        rateLimitResetAt: rl.resetAt,
      };
    }
    const parsed = JSON.parse(raw) as {
      success?: boolean;
      errors?: Array<{ message?: string }>;
      result?: {
        response?: string;
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
    };
    if (parsed.success === false) {
      const cfErr = parsed.errors?.[0]?.message ? redactSecrets(parsed.errors[0].message).slice(0, 200) : 'Cloudflare Workers AI returned success=false.';
      return {
        ok: false,
        text: null,
        httpStatus: res.status,
        failureStatus: 'ERROR',
        failureCode: 'UPSTREAM_ERROR',
        error: cfErr,
        inputTokens: estimateTokenCount(input.prompt),
        outputTokens: 0,
        tokensEstimated: true,
        rateLimitRemaining: rl.remaining,
        rateLimitResetAt: rl.resetAt,
      };
    }
    const text =
      parsed.result?.response?.trim() ||
      parsed.result?.choices?.[0]?.message?.content?.trim() ||
      '';
    const hasUsage =
      typeof parsed.result?.usage?.prompt_tokens === 'number' &&
      typeof parsed.result?.usage?.completion_tokens === 'number';
    return {
      ok: Boolean(text),
      text: text || null,
      httpStatus: res.status,
      failureStatus: text ? undefined : 'ERROR',
      failureCode: text ? undefined : 'UPSTREAM_ERROR',
      error: text ? undefined : 'Cloudflare Workers AI returned an empty response.',
      inputTokens: hasUsage ? parsed.result!.usage!.prompt_tokens! : estimateTokenCount(input.prompt),
      outputTokens: hasUsage ? parsed.result!.usage!.completion_tokens! : estimateTokenCount(text),
      tokensEstimated: !hasUsage,
      rateLimitRemaining: rl.remaining,
      rateLimitResetAt: rl.resetAt,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      text: null,
      failureStatus: 'UNAVAILABLE',
      failureCode: 'UPSTREAM_ERROR',
      error: isAbort ? 'Request timed out.' : sanitizeErrorMessage(err).slice(0, 240),
      inputTokens: estimateTokenCount(input.prompt),
      outputTokens: 0,
      tokensEstimated: true,
    };
  }
}

async function callOllamaAdapter(
  input: AdapterCallInput,
  fetchFn: FetchOverride
): Promise<AdapterCallOutput> {
  const validated = validateAiBaseUrl(input.provider.baseUrl, {
    allowLocal: input.provider.allowLocal,
    requireHttpsRemote: true,
  });
  if (!validated.ok || !validated.url) {
    return {
      ok: false,
      text: null,
      failureStatus: 'ERROR',
      failureCode: 'UPSTREAM_ERROR',
      error: validated.error ?? 'Invalid Ollama endpoint.',
      inputTokens: null,
      outputTokens: null,
      tokensEstimated: true,
    };
  }
  const endpoint = new URL(joinUrlPath(input.provider.baseUrl, '/api/chat'));
  const messages: Array<{ role: string; content: string }> = [];
  if (input.systemInstruction) messages.push({ role: 'system', content: input.systemInstruction });
  messages.push({ role: 'user', content: input.prompt });

  try {
    const res = await fetchFn(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: input.model, messages, stream: false }),
      },
      input.timeoutMs ?? 25_000
    );
    const raw = await res.text();
    if (!res.ok) {
      const cls = classifyHttpFailure(res.status, raw);
      return {
        ok: false,
        text: null,
        httpStatus: res.status,
        failureStatus: cls.status,
        failureCode: cls.code,
        error: cls.message,
        inputTokens: estimateTokenCount(input.prompt),
        outputTokens: 0,
        tokensEstimated: true,
      };
    }
    const parsed = JSON.parse(raw) as {
      message?: { content?: string };
      prompt_eval_count?: number;
      eval_count?: number;
    };
    const text = parsed.message?.content?.trim() ?? '';
    const hasUsage = typeof parsed.prompt_eval_count === 'number' && typeof parsed.eval_count === 'number';
    return {
      ok: Boolean(text),
      text: text || null,
      httpStatus: res.status,
      failureStatus: text ? undefined : 'ERROR',
      failureCode: text ? undefined : 'UPSTREAM_ERROR',
      error: text ? undefined : 'Ollama returned an empty response.',
      inputTokens: hasUsage ? parsed.prompt_eval_count! : estimateTokenCount(input.prompt),
      outputTokens: hasUsage ? parsed.eval_count! : estimateTokenCount(text),
      tokensEstimated: !hasUsage,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      text: null,
      failureStatus: 'UNAVAILABLE',
      failureCode: 'UPSTREAM_ERROR',
      error: isAbort ? 'Local Ollama request timed out.' : `Local Ollama endpoint unreachable: ${sanitizeErrorMessage(err).slice(0, 180)}`,
      inputTokens: estimateTokenCount(input.prompt),
      outputTokens: 0,
      tokensEstimated: true,
    };
  }
}

export class AiEcosystemService {
  private readonly db: VortexDatabase;
  private readonly logger: RedactedLogger;
  private readonly fetchImpl: FetchOverride;
  private readonly inFlight = new Map<string, Promise<AiGenerateResult>>();

  constructor(db: VortexDatabase, logger: RedactedLogger, fetchImpl?: FetchOverride) {
    this.db = db;
    this.logger = logger;
    this.fetchImpl = fetchImpl ?? safeProviderFetch;
  }

  getCatalog(): AiProviderCatalogEntry[] {
    return AI_PROVIDER_CATALOG;
  }

  getFeatures() {
    return AI_FEATURES;
  }

  getSettings(accountId: string): AiAccountSettings {
    const stored = this.db.getAiSettings(accountId);
    if (!stored) return { ...DEFAULT_AI_ACCOUNT_SETTINGS, featureRoutes: { ...DEFAULT_AI_ACCOUNT_SETTINGS.featureRoutes } };
    return {
      ...DEFAULT_AI_ACCOUNT_SETTINGS,
      ...stored,
      featureRoutes: {
        ...DEFAULT_AI_ACCOUNT_SETTINGS.featureRoutes,
        ...(stored.featureRoutes ?? {}),
      },
    };
  }

  /**
   * Lists configured providers for an account (never exposes plaintext API keys).
   * Respects legacy `accounts.encrypted_gemini_key` if no explicit `gemini` row exists yet.
   * Respects `sharedApiKeyEnabled` (OFF by default) — owner/env keys never silently leak to other accounts.
   */
  listProviders(accountId: string): AiProviderRecord[] {
    const rows = this.db.listAiProviders(accountId);
    const hasGeminiRow = rows.some((r) => r.id === 'gemini');
    if (!hasGeminiRow) {
      const legacyKey = this.db.getAccountGeminiKey(accountId);
      if (legacyKey) {
        const now = Date.now();
        rows.push({
          id: 'gemini',
          accountId,
          catalogId: 'gemini',
          displayName: 'Google Gemini (Legacy Key)',
          adapter: 'gemini',
          baseUrl: 'https://generativelanguage.googleapis.com',
          authHeader: 'x-goog-api-key',
          defaultModel: 'gemini-helium',
          customModels: [],
          hasApiKey: true,
          keyMasked: maskSecretKey(legacyKey),
          enabled: true,
          priority: 10,
          tierOverride: null,
          allowLocal: false,
          status: 'CONFIGURED',
          lastTestedAt: null,
          lastError: null,
          lastLatencyMs: null,
          consecutiveFailures: 0,
          circuitOpenUntil: null,
          rateLimitRemaining: null,
          rateLimitResetAt: null,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    return rows.sort((a, b) => a.priority - b.priority || a.displayName.localeCompare(b.displayName));
  }

  private resolveDecryptedKey(accountId: string, providerId: string): string | null {
    const fromTable = this.db.getAiProviderApiKey(accountId, providerId);
    if (fromTable) return fromTable;
    if (providerId === 'gemini') {
      const legacy = this.db.getAccountGeminiKey(accountId);
      if (legacy) return legacy;
      // Only use server env GEMINI_API_KEY in Personal mode or when explicitly shared
      const settings = this.getSettings(accountId);
      const envKey = process.env.GEMINI_API_KEY?.trim();
      if (envKey && (settings.mode === 'PERSONAL' || settings.sharedApiKeyEnabled)) {
        return envKey;
      }
    }
    return null;
  }

  getDb(): VortexDatabase {
    return this.db;
  }

  getFetchImpl(): FetchOverride {
    return this.fetchImpl;
  }

  resolveDecryptedKeyPublic(accountId: string, providerId: string): string | null {
    return this.resolveDecryptedKey(accountId, providerId);
  }

  getCompatibleModelsForCapability(accountId: string, capability: AiModelCapability): AiCompatibleModelOption[] {
    const providers = this.listProviders(accountId);
    const out: AiCompatibleModelOption[] = [];
    for (const p of providers) {
      const cat = getCatalogProvider(p.catalogId);
      const key = this.resolveDecryptedKey(accountId, p.id);
      const configured = cat?.requiresApiKey === false ? p.allowLocal : Boolean(key);
      const modelIds = new Set<string>();
      if (p.defaultModel) modelIds.add(p.defaultModel);
      for (const cm of p.customModels) modelIds.add(cm);
      if (cat) {
        for (const m of cat.models) modelIds.add(m.id);
      }
      for (const modelId of modelIds) {
        if (!this.modelSupportsCapability(p, modelId, capability)) continue;
        const catModel = getCatalogModel(p.catalogId, modelId);
        out.push({
          providerId: p.id,
          providerName: p.displayName,
          adapter: p.adapter,
          modelId,
          modelLabel: catModel?.label ?? modelId,
          tier: this.getEffectiveTier(p, modelId),
          capabilities: catModel?.capabilities ?? ['chat', 'summarize', 'smart_reply', 'translation', 'coding'],
          enabled: p.enabled,
          configured,
        });
      }
    }
    return out;
  }

  getCompatibleModelsByFeature(accountId: string): Record<AiFeatureKey, AiCompatibleModelOption[]> {
    const result = {} as Record<AiFeatureKey, AiCompatibleModelOption[]>;
    for (const feat of AI_FEATURES) {
      result[feat.key] = this.getCompatibleModelsForCapability(accountId, feat.requiredCapability);
    }
    return result;
  }

  getOverview(accountId: string) {
    const providers = this.listProviders(accountId);
    const settings = this.getSettings(accountId);
    const usageSummary = this.db.getAiUsageSummary(accountId);
    const recentErrors = this.db.listAiUsageLogs(accountId, { onlyErrors: true, limit: 25 });
    const auditLogs = this.db.listAiAuditLogs(accountId, 30);
    const connectedCount = providers.filter((p) => p.enabled && p.status === 'CONNECTED').length;
    const configuredCount = providers.filter((p) => p.enabled && (p.hasApiKey || p.allowLocal)).length;
    const envGeminiPresent = Boolean(process.env.GEMINI_API_KEY?.trim());
    const compatibleModelsByFeature = this.getCompatibleModelsByFeature(accountId);

    return {
      accountId,
      status: settings.emergencyDisableAi
        ? 'DISABLED'
        : connectedCount > 0
          ? 'CONNECTED'
          : configuredCount > 0
            ? 'CONFIGURED'
            : 'NOT_CONFIGURED',
      connectedCount,
      configuredCount,
      envGeminiPresent,
      envGeminiScopeNote: envGeminiPresent
        ? settings.mode === 'PERSONAL'
          ? 'Server GEMINI_API_KEY is available in Personal Mode (value never exposed).'
          : settings.sharedApiKeyEnabled
            ? 'Shared API key explicitly enabled by owner.'
            : 'Server GEMINI_API_KEY is NOT shared in Safe Sharing Mode (BYOK required).'
        : 'No server-level GEMINI_API_KEY configured. Add a free or BYOK provider below.',
      providers,
      settings,
      catalog: AI_PROVIDER_CATALOG,
      features: AI_FEATURES,
      compatibleModelsByFeature,
      specializedAdaptersReady: true,
      usageSummary,
      recentErrors,
      auditLogs,
      sharingNotice:
        settings.mode === 'SAFE_SHARING'
          ? 'Safe Sharing Mode isolates AI credentials, usage limits, and audit logs per accountId. Note: full public multi-user login/RBAC is NOT implemented yet — do not expose WA AGENT directly to the public internet without external authentication.'
          : 'Personal Mode active (default). Your API keys are encrypted at rest via AES-256-GCM on this server and are never sent to the browser.',
    };
  }

  saveProvider(
    accountId: string,
    input: {
      id?: string;
      catalogId: string;
      displayName?: string;
      baseUrl?: string;
      authHeader?: string;
      defaultModel?: string;
      customModels?: string[];
      apiKey?: string | null;
      enabled?: boolean;
      priority?: number;
      tierOverride?: AiTier | null;
      allowLocal?: boolean;
    }
  ): AiProviderRecord {
    const catalogEntry = getCatalogProvider(input.catalogId) ?? getCatalogProvider('custom_openai')!;
    const rawId = (input.id?.trim() || catalogEntry.id).toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 48);
    if (!rawId) {
      throw new Error('Invalid provider ID.');
    }

    const existing = this.db.getAiProvider(accountId, rawId);
    const allowLocal = input.allowLocal ?? existing?.allowLocal ?? Boolean(catalogEntry.isLocalOnly);
    const baseUrl = (input.baseUrl ?? existing?.baseUrl ?? catalogEntry.defaultBaseUrl).trim();
    const validation = validateAiBaseUrl(baseUrl, { allowLocal, requireHttpsRemote: true });
    if (!validation.ok) {
      throw new Error(validation.error ?? 'Invalid provider Base URL.');
    }
    if (catalogEntry.id === 'cloudflare_ai' && !validation.url!.pathname.includes('/accounts/')) {
      throw new Error('Cloudflare Workers AI Base URL must include /accounts/<ACCOUNT_ID>/ai.');
    }

    const authHeader = sanitizeAuthHeaderName(input.authHeader ?? existing?.authHeader ?? catalogEntry.defaultAuthHeader);
    const defaultModel = (
      input.defaultModel ??
      existing?.defaultModel ??
      catalogEntry.models[0]?.id ??
      ''
    ).trim();
    if (!defaultModel) {
      throw new Error('Default Model ID is required.');
    }

    const customModels = Array.isArray(input.customModels)
      ? Array.from(new Set(input.customModels.map((m) => m.trim()).filter(Boolean))).slice(0, 30)
      : existing?.customModels ?? [];

    const hasIncomingKey = typeof input.apiKey === 'string' && input.apiKey.trim().length > 0;
    const clearKey = input.apiKey === null;

    const record = this.db.upsertAiProvider({
      id: rawId,
      accountId,
      catalogId: catalogEntry.id,
      displayName: (input.displayName?.trim() || existing?.displayName || catalogEntry.name).slice(0, 64),
      adapter: catalogEntry.adapter,
      baseUrl: validation.url!.toString().replace(/\/+$/, ''),
      authHeader,
      defaultModel: defaultModel.slice(0, 128),
      customModels,
      apiKey: clearKey ? null : hasIncomingKey ? input.apiKey!.trim() : undefined,
      keyMasked: clearKey ? null : hasIncomingKey ? maskSecretKey(input.apiKey!.trim()) : existing?.keyMasked ?? null,
      enabled: input.enabled ?? existing?.enabled ?? true,
      priority: typeof input.priority === 'number' ? Math.max(1, Math.min(999, Math.floor(input.priority))) : existing?.priority ?? 50,
      tierOverride: input.tierOverride !== undefined ? input.tierOverride : existing?.tierOverride ?? null,
      allowLocal,
      status:
        (input.enabled ?? existing?.enabled ?? true) === false
          ? 'DISABLED'
          : hasIncomingKey || clearKey || (!catalogEntry.requiresApiKey && allowLocal)
            ? hasIncomingKey || (!catalogEntry.requiresApiKey && allowLocal)
              ? 'CONFIGURED'
              : 'NOT_CONFIGURED'
            : existing?.status ?? 'NOT_CONFIGURED',
    });

    if (clearKey && rawId === 'gemini') {
      this.db.setAccountGeminiKey(accountId, null);
    }

    const auditAction = clearKey
      ? 'key_removed'
      : hasIncomingKey
        ? existing?.hasApiKey
          ? 'key_rotated'
          : 'key_added'
        : existing
          ? 'provider_updated'
          : 'provider_added';

    this.db.appendAiAuditLog(
      accountId,
      auditAction,
      rawId,
      `${record.displayName} (${record.adapter}, model=${record.defaultModel}${record.keyMasked ? `, key=${record.keyMasked}` : ''})`
    );
    this.logger.security('AiVault', `action=${auditAction} provider=${rawId}`, accountId);
    return record;
  }

  deleteProvider(accountId: string, providerId: string): boolean {
    const ok = this.db.deleteAiProvider(accountId, providerId);
    if (ok) {
      this.db.appendAiAuditLog(accountId, 'provider_removed', providerId, 'Removed provider and wiped encrypted key.');
      this.logger.security('AiVault', `action=provider_removed provider=${providerId}`, accountId);
    }
    return ok;
  }

  private validateFeatureRouteCompatibility(
    accountId: string,
    featureKey: AiFeatureKey,
    route: AiFeatureRouteConfig | undefined,
    providers: AiProviderRecord[]
  ): void {
    if (!route) return;
    const featDef = getAiFeatureDefinition(featureKey);
    if (!featDef) {
      throw new Error(`Unknown AI feature "${featureKey}".`);
    }
    const checkPair = (providerId?: string, modelId?: string, role: 'primary' | 'fallback' = 'primary') => {
      if (!providerId && !modelId) return;
      if (modelId && !providerId) {
        throw new Error(`Feature "${featureKey}" ${role} model override requires selecting a provider.`);
      }
      if (!providerId) return;
      const prov = providers.find((p) => p.id === providerId);
      if (!prov) {
        throw new Error(`Feature "${featureKey}" ${role} provider "${providerId}" is not configured for this account.`);
      }
      const chosenModel = (modelId?.trim() || prov.defaultModel).trim();
      if (!this.modelSupportsCapability(prov, chosenModel, featDef.requiredCapability)) {
        throw new Error(
          `Incompatible ${role} model "${chosenModel}" on "${prov.displayName}" for "${featureKey}" (requires capability "${featDef.requiredCapability}").`
        );
      }
    };
    checkPair(route.providerId, route.modelId, 'primary');
    checkPair(route.fallbackProviderId, route.fallbackModelId, 'fallback');
  }

  updateSettings(accountId: string, patch: Partial<AiAccountSettings>): AiAccountSettings {
    const current = this.getSettings(accountId);
    const providers = this.listProviders(accountId);

    let mergedFeatureRoutes: Partial<Record<AiFeatureKey, AiFeatureRouteConfig>> = { ...current.featureRoutes };
    if (patch.featureRoutes) {
      for (const [rawKey, incoming] of Object.entries(patch.featureRoutes)) {
        const key = rawKey as AiFeatureKey;
        const normalized: AiFeatureRouteConfig = {
          enabled: Boolean(incoming?.enabled),
          ...(incoming?.providerId?.trim() ? { providerId: incoming.providerId.trim() } : {}),
          ...(incoming?.modelId?.trim() ? { modelId: incoming.modelId.trim() } : {}),
          ...(incoming?.fallbackProviderId?.trim()
            ? { fallbackProviderId: incoming.fallbackProviderId.trim() }
            : {}),
          ...(incoming?.fallbackModelId?.trim() ? { fallbackModelId: incoming.fallbackModelId.trim() } : {}),
          ...(typeof incoming?.dailyLimit === 'number'
            ? { dailyLimit: Math.max(1, Math.min(10_000, Math.floor(incoming.dailyLimit))) }
            : {}),
          ...(typeof incoming?.monthlySpendLimitUsd === 'number'
            ? { monthlySpendLimitUsd: Math.max(0, Math.min(10_000, Number(incoming.monthlySpendLimitUsd.toFixed(4)))) }
            : {}),
          ...(typeof incoming?.priority === 'number'
            ? { priority: Math.max(1, Math.min(999, Math.floor(incoming.priority))) }
            : {}),
        };
        this.validateFeatureRouteCompatibility(accountId, key, normalized, providers);
        mergedFeatureRoutes[key] = normalized;
      }
    }

    const next: AiAccountSettings = {
      ...current,
      ...patch,
      dailyRequestLimit:
        typeof patch.dailyRequestLimit === 'number'
          ? Math.max(1, Math.min(100_000, Math.floor(patch.dailyRequestLimit)))
          : current.dailyRequestLimit,
      monthlySpendingLimitUsd:
        typeof patch.monthlySpendingLimitUsd === 'number'
          ? Math.max(0, Math.min(10_000, Number(patch.monthlySpendingLimitUsd.toFixed(4))))
          : current.monthlySpendingLimitUsd,
      featureRoutes: mergedFeatureRoutes,
    };
    this.db.saveAiSettings(accountId, next);
    this.db.appendAiAuditLog(
      accountId,
      'settings_updated',
      null,
      `mode=${next.mode} routing=${next.routingMode} allowPaid=${next.allowPaidProvider} emergencyDisable=${next.emergencyDisableAi} sharedKey=${next.sharedApiKeyEnabled}`
    );
    return next;
  }

  resetFeatureRoute(accountId: string, featureKey: AiFeatureKey): AiAccountSettings {
    const featDef = getAiFeatureDefinition(featureKey);
    if (!featDef) {
      throw new Error(`Unknown AI feature "${featureKey}".`);
    }
    const current = this.getSettings(accountId);
    const nextRoutes: Partial<Record<AiFeatureKey, AiFeatureRouteConfig>> = {
      ...current.featureRoutes,
      [featureKey]: { enabled: featDef.defaultEnabled },
    };
    const next: AiAccountSettings = { ...current, featureRoutes: nextRoutes };
    this.db.saveAiSettings(accountId, next);
    this.db.appendAiAuditLog(
      accountId,
      'feature_route_reset',
      null,
      `feature=${featureKey} enabled=${featDef.defaultEnabled} (credentials preserved)`
    );
    return next;
  }

  async invokeAdapter(input: AdapterCallInput): Promise<AdapterCallOutput> {
    switch (input.provider.adapter) {
      case 'gemini':
        return callGeminiAdapter(input);
      case 'cohere':
        return callCohereAdapter(input, this.fetchImpl);
      case 'cloudflare_ai':
        return callCloudflareAiAdapter(input, this.fetchImpl);
      case 'ollama':
        return callOllamaAdapter(input, this.fetchImpl);
      case 'openai_compat':
      default:
        return callOpenAiCompatAdapter(input, this.fetchImpl);
    }
  }

  async testConnection(accountId: string, providerId: string, modelOverride?: string): Promise<AiProviderTestResult> {
    const provider = this.listProviders(accountId).find((p) => p.id === providerId);
    if (!provider) {
      return {
        ok: false,
        providerId,
        model: modelOverride ?? '',
        status: 'NOT_CONFIGURED',
        latencyMs: 0,
        error: 'Provider not found.',
        checkedAt: Date.now(),
      };
    }

    const catalog = getCatalogProvider(provider.catalogId);
    const apiKey = this.resolveDecryptedKey(accountId, provider.id);
    if (catalog?.requiresApiKey !== false && !provider.allowLocal && !apiKey) {
      return {
        ok: false,
        providerId,
        model: modelOverride ?? provider.defaultModel,
        status: 'NOT_CONFIGURED',
        latencyMs: 0,
        error: 'No API key saved for this provider.',
        checkedAt: Date.now(),
      };
    }

    const model = (modelOverride?.trim() || provider.defaultModel).trim();
    const hasTableRow = Boolean(this.db.getAiProvider(accountId, provider.id));
    if (hasTableRow) {
      this.db.updateAiProviderStatus(accountId, provider.id, { status: 'VALIDATING', lastError: null });
    }

    const startedAt = Date.now();
    const output = await this.invokeAdapter({
      provider,
      apiKey,
      model,
      prompt: 'Reply with exactly: OK',
      systemInstruction: 'Connectivity test. Reply with OK.',
      maxOutputTokens: 16,
      timeoutMs: 15_000,
    });
    const latencyMs = Date.now() - startedAt;
    const status: AiProviderConnectionStatus = output.ok
      ? 'CONNECTED'
      : output.failureStatus ?? 'ERROR';

    if (hasTableRow) {
      this.db.updateAiProviderStatus(accountId, provider.id, {
        status,
        lastTestedAt: Date.now(),
        lastLatencyMs: latencyMs,
        lastError: output.ok ? null : output.error ?? 'Connection test failed.',
        consecutiveFailures: output.ok ? 0 : provider.consecutiveFailures + 1,
        circuitOpenUntil: output.ok ? null : undefined,
        rateLimitRemaining: output.rateLimitRemaining ?? provider.rateLimitRemaining,
        rateLimitResetAt: output.rateLimitResetAt ?? provider.rateLimitResetAt,
      });
    }

    this.db.appendAiUsageLog({
      id: `aiu-${crypto.randomUUID().slice(0, 12)}`,
      accountId,
      providerId,
      model,
      feature: 'connection_test',
      status: output.ok
        ? 'ok'
        : status === 'RATE_LIMITED'
          ? 'rate_limited'
          : status === 'QUOTA_EXHAUSTED'
            ? 'quota_exhausted'
            : 'error',
      inputTokens: output.inputTokens,
      outputTokens: output.outputTokens,
      tokensEstimated: output.tokensEstimated,
      estimatedCostUsd: null,
      latencyMs,
      errorCode: output.ok ? null : status,
      errorMessage: output.ok ? null : output.error ?? null,
      createdAt: Date.now(),
    });

    this.db.appendAiAuditLog(
      accountId,
      output.ok ? 'provider_connected' : 'provider_test_failed',
      providerId,
      `model=${model} status=${status} latency=${latencyMs}ms`
    );

    return {
      ok: output.ok,
      providerId,
      model,
      status,
      latencyMs,
      httpStatus: output.httpStatus,
      rateLimitRemaining: output.rateLimitRemaining ?? null,
      rateLimitResetAt: output.rateLimitResetAt ?? null,
      sampleReply: output.ok ? (output.text ?? '').slice(0, 64) : undefined,
      error: output.ok ? undefined : output.error,
      checkedAt: Date.now(),
    };
  }

  getEffectiveTier(provider: AiProviderRecord, modelId: string): AiTier {
    if (provider.tierOverride) return provider.tierOverride;
    if (provider.allowLocal && isLoopbackHostnameStrict(new URL(provider.baseUrl).hostname)) {
      return 'local';
    }
    if (modelId.endsWith(':free')) return 'free';
    const catModel = getCatalogModel(provider.catalogId, modelId);
    if (catModel) return catModel.tier;
    const catProvider = getCatalogProvider(provider.catalogId);
    if (catProvider?.freeTierStatus === 'free_tier') return 'free';
    if (catProvider?.freeTierStatus === 'trial_credit') return 'trial';
    if (catProvider?.freeTierStatus === 'local_free') return 'local';
    if (catProvider?.freeTierStatus === 'paid_only') return 'paid';
    return 'unknown';
  }

  modelSupportsCapability(provider: AiProviderRecord, modelId: string, cap: AiModelCapability): boolean {
    const catModel = getCatalogModel(provider.catalogId, modelId);
    if (!catModel) {
      // Custom models are assumed general text only (never claim unverified vision/STT/TTS/embedding/rerank)
      return cap === 'chat' || cap === 'summarize' || cap === 'smart_reply' || cap === 'translation' || cap === 'coding';
    }
    return catModel.capabilities.includes(cap);
  }

  estimateCostUsd(provider: AiProviderRecord, modelId: string, inputTokens: number | null, outputTokens: number | null): number | null {
    const tier = this.getEffectiveTier(provider, modelId);
    if (tier === 'free' || tier === 'local') return 0;
    const catModel = getCatalogModel(provider.catalogId, modelId);
    if (
      !catModel ||
      catModel.inputPricePer1mUsd === null ||
      catModel.outputPricePer1mUsd === null ||
      inputTokens === null ||
      outputTokens === null
    ) {
      return null; // UNKNOWN — never fabricate pricing
    }
    return Number(
      (
        (inputTokens / 1_000_000) * catModel.inputPricePer1mUsd +
        (outputTokens / 1_000_000) * catModel.outputPricePer1mUsd
      ).toFixed(6)
    );
  }

  /**
   * Free-First Intelligence Router with circuit breaker, bounded backoff retry,
   * rate-limit cooldown, spending limits, privacy redaction, and in-flight dedup.
   */
  async generate(req: AiGenerateRequest): Promise<AiGenerateResult> {
    const baseFail = (
      code: NonNullable<AiGenerateResult['code']>,
      error: string,
      attempted: AiGenerateResult['attemptedProviders'] = []
    ): AiGenerateResult => ({
      ok: false,
      text: null,
      providerId: null,
      model: null,
      tier: 'unknown',
      latencyMs: 0,
      inputTokens: null,
      outputTokens: null,
      tokensEstimated: true,
      estimatedCostUsd: null,
      attemptedProviders: attempted,
      error,
      code,
      draftOnly: true,
      requiresExplicitSendApproval: true,
    });

    const settings = this.getSettings(req.accountId);
    if (settings.emergencyDisableAi) {
      return baseFail('AI_DISABLED', 'AI is disabled by Emergency Disable toggle.');
    }

    const featureDef = getAiFeatureDefinition(req.feature);
    const featureRoute = settings.featureRoutes[req.feature];
    if (featureRoute && featureRoute.enabled === false) {
      return baseFail('FEATURE_DISABLED', `AI feature "${req.feature}" is disabled in settings.`);
    }

    if (req.isPrivateChat && settings.privacyExcludePrivateChats) {
      return baseFail(
        'PRIVATE_CHAT_EXCLUDED',
        'Private chat content is excluded from external AI processing by your privacy settings.'
      );
    }

    if (settings.privacyRequireConsent && req.consentGranted === false) {
      return baseFail('CONSENT_REQUIRED', 'Explicit consent is required before sending text to an AI provider.');
    }

    const usageSummary = this.db.getAiUsageSummary(req.accountId);
    if (usageSummary.dailyRequests >= settings.dailyRequestLimit) {
      this.db.appendAiUsageLog({
        id: `aiu-${crypto.randomUUID().slice(0, 12)}`,
        accountId: req.accountId,
        providerId: 'router',
        model: '-',
        feature: req.feature,
        status: 'blocked_limit',
        inputTokens: null,
        outputTokens: null,
        tokensEstimated: true,
        estimatedCostUsd: null,
        latencyMs: 0,
        errorCode: 'LIMIT_EXCEEDED',
        errorMessage: 'Daily AI request limit reached.',
        createdAt: Date.now(),
      });
      return baseFail('LIMIT_EXCEEDED', `Daily AI request limit (${settings.dailyRequestLimit}) reached.`);
    }

    if (
      settings.allowPaidProvider &&
      settings.monthlySpendingLimitUsd > 0 &&
      usageSummary.monthlyEstimatedCostUsd >= settings.monthlySpendingLimitUsd
    ) {
      return baseFail(
        'SPEND_LIMIT_EXCEEDED',
        `Monthly estimated AI spend limit ($${settings.monthlySpendingLimitUsd}) reached.`
      );
    }

    if (featureRoute?.dailyLimit || (settings.allowPaidProvider && featureRoute?.monthlySpendLimitUsd)) {
      const featUsage = this.db.getAiFeatureUsage(req.accountId, req.feature);
      if (featureRoute.dailyLimit && featUsage.dailyRequests >= featureRoute.dailyLimit) {
        this.db.appendAiUsageLog({
          id: `aiu-${crypto.randomUUID().slice(0, 12)}`,
          accountId: req.accountId,
          providerId: 'router',
          model: '-',
          feature: req.feature,
          status: 'blocked_limit',
          inputTokens: null,
          outputTokens: null,
          tokensEstimated: true,
          estimatedCostUsd: null,
          latencyMs: 0,
          errorCode: 'LIMIT_EXCEEDED',
          errorMessage: `Daily limit reached for feature ${req.feature}.`,
          createdAt: Date.now(),
        });
        return baseFail('LIMIT_EXCEEDED', `Daily AI request limit (${featureRoute.dailyLimit}) reached for "${req.feature}".`);
      }
      if (
        settings.allowPaidProvider &&
        featureRoute.monthlySpendLimitUsd &&
        featureRoute.monthlySpendLimitUsd > 0 &&
        featUsage.monthlyEstimatedCostUsd >= featureRoute.monthlySpendLimitUsd
      ) {
        return baseFail(
          'SPEND_LIMIT_EXCEEDED',
          `Monthly spend limit ($${featureRoute.monthlySpendLimitUsd}) reached for "${req.feature}".`
        );
      }
    }

    const safePrompt = (settings.privacyRedactPii ? redactPiiForAi(req.prompt) : req.prompt).slice(0, 6000);
    const dedupKey = crypto
      .createHash('sha256')
      .update(`${req.accountId}:${req.feature}:${req.providerId ?? ''}:${req.modelId ?? ''}:${safePrompt}`)
      .digest('hex');

    const existingFlight = this.inFlight.get(dedupKey);
    if (existingFlight) {
      return existingFlight;
    }

    const runPromise = this.executeRoutedRequest(req, safePrompt, settings, featureDef?.requiredCapability ?? 'chat');
    this.inFlight.set(dedupKey, runPromise);
    try {
      return await runPromise;
    } finally {
      this.inFlight.delete(dedupKey);
    }
  }

  private async executeRoutedRequest(
    req: AiGenerateRequest,
    safePrompt: string,
    settings: AiAccountSettings,
    requiredCapability: AiModelCapability
  ): Promise<AiGenerateResult> {
    const now = Date.now();
    const featureRoute = settings.featureRoutes[req.feature];
    const requestedProviderId = req.providerId || featureRoute?.providerId || undefined;
    const requestedModelId = req.modelId || featureRoute?.modelId || undefined;
    const fallbackProviderId = !req.providerId ? featureRoute?.fallbackProviderId : undefined;
    const fallbackModelId = !req.providerId ? featureRoute?.fallbackModelId : undefined;

    // Text-only generate() refuses binary/vector specialized capabilities — callers must use aiSpecialized.ts
    if (SPECIALIZED_CAPABILITIES.has(requiredCapability)) {
      return {
        ok: false,
        text: null,
        providerId: null,
        model: null,
        tier: 'unknown',
        latencyMs: 0,
        inputTokens: null,
        outputTokens: null,
        tokensEstimated: true,
        estimatedCostUsd: null,
        attemptedProviders: [],
        error: `Specialized "${requiredCapability}" requests must use the dedicated /ai/specialized/${requiredCapability} endpoint with media/audio/document/vector input.`,
        code: 'CAPABILITY_MISMATCH',
        draftOnly: true,
        requiresExplicitSendApproval: true,
      };
    }

    const allProviders = this.listProviders(req.accountId).filter((p) => {
      if (!p.enabled) return false;
      if (p.circuitOpenUntil && p.circuitOpenUntil > now) return false;
      const key = this.resolveDecryptedKey(req.accountId, p.id);
      const cat = getCatalogProvider(p.catalogId);
      if (cat?.requiresApiKey !== false && !p.allowLocal && !key) return false;
      return true;
    });

    if (allProviders.length === 0) {
      return {
        ok: false,
        text: null,
        providerId: null,
        model: null,
        tier: 'unknown',
        latencyMs: 0,
        inputTokens: null,
        outputTokens: null,
        tokensEstimated: true,
        estimatedCostUsd: null,
        attemptedProviders: [],
        error: 'No enabled AI provider configured. Open Settings → AI Intelligence → AI Provider Center.',
        code: 'NO_PROVIDER',
        draftOnly: true,
        requiresExplicitSendApproval: true,
      };
    }

    const allowPaid = Boolean(
      (settings.allowPaidProvider && settings.routingMode !== 'FREE_ONLY') ||
        (req.allowPaidOverride && settings.allowPaidProvider)
    );

    const candidates: Array<{ provider: AiProviderRecord; model: string; tier: AiTier; score: number }> = [];
    let sawPaidBlocked = false;
    let sawCapabilityMismatch = false;

    for (const p of allProviders) {
      const isPrimaryMatch = Boolean(requestedProviderId && p.id === requestedProviderId);
      const isFallbackMatch = Boolean(fallbackProviderId && p.id === fallbackProviderId && p.id !== requestedProviderId);
      if (requestedProviderId && !isPrimaryMatch && !isFallbackMatch) {
        continue;
      }
      const model = isPrimaryMatch && requestedModelId
        ? requestedModelId
        : isFallbackMatch && fallbackModelId
          ? fallbackModelId
          : p.defaultModel;
      if (!this.modelSupportsCapability(p, model, requiredCapability)) {
        sawCapabilityMismatch = true;
        continue;
      }
      const tier = this.getEffectiveTier(p, model);
      const isFreeLike = tier === 'free' || tier === 'local' || tier === 'trial';
      if (!isFreeLike && !allowPaid) {
        sawPaidBlocked = true;
        continue;
      }
      if (settings.routingMode === 'FREE_ONLY' && !isFreeLike) {
        sawPaidBlocked = true;
        continue;
      }
      if (!isFreeLike && settings.requireUserApprovalForPaid && !settings.autoPaidFallback && !req.allowPaidOverride) {
        sawPaidBlocked = true;
        continue;
      }

      const catModel = getCatalogModel(p.catalogId, model);
      let score = 0;
      if (isPrimaryMatch) score += 1000;
      else if (isFallbackMatch) score += 500;
      if (p.id === settings.defaultProviderId) score += 20;
      if (p.status === 'CONNECTED') score += 15;
      if (settings.routingMode === 'FREE_ONLY' || settings.routingMode === 'FREE_FIRST') {
        score += tier === 'local' ? 120 : tier === 'free' ? 100 : tier === 'trial' ? 60 : 10;
        score += Math.max(0, 30 - p.priority);
      } else if (settings.routingMode === 'LOWEST_LATENCY') {
        score += p.lastLatencyMs ? Math.max(0, 100 - Math.min(100, p.lastLatencyMs / 50)) : 30;
        if (catModel?.latencyClass === 'ultra_fast') score += 50;
        else if (catModel?.latencyClass === 'fast') score += 30;
      } else if (settings.routingMode === 'BEST_QUALITY') {
        score += (catModel?.qualityRank ?? 3) * 30;
      } else if (settings.routingMode === 'LOWEST_COST') {
        score += tier === 'local' ? 120 : tier === 'free' ? 110 : tier === 'trial' ? 70 : 10;
      } else {
        // BALANCED / MANUAL
        score += tier === 'free' || tier === 'local' ? 50 : 25;
        score += (catModel?.qualityRank ?? 3) * 10;
        score += Math.max(0, 40 - p.priority);
      }
      candidates.push({ provider: p, model, tier, score });
    }

    candidates.sort((a, b) => b.score - a.score);

    if (candidates.length === 0) {
      if (sawPaidBlocked) {
        this.db.appendAiAuditLog(req.accountId, 'paid_blocked', requestedProviderId ?? null, `Blocked paid routing for ${req.feature} (mode=${settings.routingMode}).`);
        return {
          ok: false,
          text: null,
          providerId: null,
          model: null,
          tier: 'paid',
          latencyMs: 0,
          inputTokens: null,
          outputTokens: null,
          tokensEstimated: true,
          estimatedCostUsd: null,
          attemptedProviders: [],
          error: 'Free-Only / Paid protection blocked paid provider usage. Add a free/local provider or explicitly allow paid mode.',
          code: 'PAID_BLOCKED',
          draftOnly: true,
          requiresExplicitSendApproval: true,
        };
      }
      if (sawCapabilityMismatch) {
        return {
          ok: false,
          text: null,
          providerId: null,
          model: null,
          tier: 'unknown',
          latencyMs: 0,
          inputTokens: null,
          outputTokens: null,
          tokensEstimated: true,
          estimatedCostUsd: null,
          attemptedProviders: [],
          error: `No configured model supports required capability "${requiredCapability}".`,
          code: 'CAPABILITY_MISMATCH',
          draftOnly: true,
          requiresExplicitSendApproval: true,
        };
      }
      return {
        ok: false,
        text: null,
        providerId: null,
        model: null,
        tier: 'unknown',
        latencyMs: 0,
        inputTokens: null,
        outputTokens: null,
        tokensEstimated: true,
        estimatedCostUsd: null,
        attemptedProviders: [],
        error: 'No eligible AI provider is currently available (check circuit breakers / filters).',
        code: 'NO_PROVIDER',
        draftOnly: true,
        requiresExplicitSendApproval: true,
      };
    }

    const attempted: AiGenerateResult['attemptedProviders'] = [];
    const startedOverall = Date.now();
    let lastCode: AiGenerateResult['code'] = 'UPSTREAM_ERROR';
    let lastError = 'All AI providers failed.';

    for (const candidate of candidates) {
      const apiKey = this.resolveDecryptedKey(req.accountId, candidate.provider.id);
      const maxAttempts = 2; // Bounded exponential backoff retry (max 1 retry per provider)
      let failureCount = candidate.provider.consecutiveFailures;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, 250 * attempt));
        }
        const t0 = Date.now();
        const out = await this.invokeAdapter({
          provider: candidate.provider,
          apiKey,
          model: candidate.model,
          prompt: safePrompt,
          systemInstruction: req.systemInstruction,
          maxOutputTokens: req.maxOutputTokens,
          timeoutMs: req.timeoutMs ?? 20_000,
        });
        const latencyMs = Date.now() - t0;

        if (out.ok && out.text) {
          const estCost = this.estimateCostUsd(candidate.provider, candidate.model, out.inputTokens, out.outputTokens);
          const hasRow = Boolean(this.db.getAiProvider(req.accountId, candidate.provider.id));
          if (hasRow) {
            this.db.updateAiProviderStatus(req.accountId, candidate.provider.id, {
              status: 'CONNECTED',
              lastLatencyMs: latencyMs,
              lastError: null,
              consecutiveFailures: 0,
              circuitOpenUntil: null,
              rateLimitRemaining: out.rateLimitRemaining ?? candidate.provider.rateLimitRemaining,
              rateLimitResetAt: out.rateLimitResetAt ?? candidate.provider.rateLimitResetAt,
            });
          }
          this.db.appendAiUsageLog({
            id: `aiu-${crypto.randomUUID().slice(0, 12)}`,
            accountId: req.accountId,
            providerId: candidate.provider.id,
            model: candidate.model,
            feature: req.feature,
            status: 'ok',
            inputTokens: out.inputTokens,
            outputTokens: out.outputTokens,
            tokensEstimated: out.tokensEstimated,
            estimatedCostUsd: estCost,
            latencyMs,
            errorCode: null,
            errorMessage: null,
            createdAt: Date.now(),
          });
          attempted.push({ providerId: candidate.provider.id, model: candidate.model, status: 'ok' });
          return {
            ok: true,
            text: out.text,
            providerId: candidate.provider.id,
            model: candidate.model,
            tier: candidate.tier,
            latencyMs: Date.now() - startedOverall,
            inputTokens: out.inputTokens,
            outputTokens: out.outputTokens,
            tokensEstimated: out.tokensEstimated,
            estimatedCostUsd: estCost,
            attemptedProviders: attempted,
            draftOnly: true,
            requiresExplicitSendApproval: true,
          };
        }

        const failStatus = out.failureStatus ?? 'ERROR';
        lastCode = out.failureCode ?? 'UPSTREAM_ERROR';
        lastError = out.error ?? 'Provider error.';
        attempted.push({ providerId: candidate.provider.id, model: candidate.model, status: failStatus, error: lastError });

        failureCount += 1;
        const openCircuit = failureCount >= 3 ? Date.now() + 60_000 : null;
        const hasRow = Boolean(this.db.getAiProvider(req.accountId, candidate.provider.id));
        if (hasRow) {
          this.db.updateAiProviderStatus(req.accountId, candidate.provider.id, {
            status: failStatus,
            lastLatencyMs: latencyMs,
            lastError,
            consecutiveFailures: failureCount,
            circuitOpenUntil: openCircuit ?? undefined,
            rateLimitRemaining: out.rateLimitRemaining ?? candidate.provider.rateLimitRemaining,
            rateLimitResetAt: out.rateLimitResetAt ?? candidate.provider.rateLimitResetAt,
          });
        }
        this.db.appendAiUsageLog({
          id: `aiu-${crypto.randomUUID().slice(0, 12)}`,
          accountId: req.accountId,
          providerId: candidate.provider.id,
          model: candidate.model,
          feature: req.feature,
          status:
            failStatus === 'RATE_LIMITED'
              ? 'rate_limited'
              : failStatus === 'QUOTA_EXHAUSTED'
                ? 'quota_exhausted'
                : 'error',
          inputTokens: out.inputTokens,
          outputTokens: out.outputTokens,
          tokensEstimated: out.tokensEstimated,
          estimatedCostUsd: null,
          latencyMs,
          errorCode: failStatus,
          errorMessage: lastError,
          createdAt: Date.now(),
        });

        // Do not retry non-transient auth/quota/rate-limit errors on the same provider — fall through to next free provider
        if (failStatus === 'INVALID_KEY' || failStatus === 'QUOTA_EXHAUSTED' || failStatus === 'RATE_LIMITED') {
          break;
        }
      }
    }

    return {
      ok: false,
      text: null,
      providerId: null,
      model: null,
      tier: 'unknown',
      latencyMs: Date.now() - startedOverall,
      inputTokens: null,
      outputTokens: null,
      tokensEstimated: true,
      estimatedCostUsd: null,
      attemptedProviders: attempted,
      error: lastError,
      code: lastCode,
      draftOnly: true,
      requiresExplicitSendApproval: true,
    };
  }
}
