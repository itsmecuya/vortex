/**
 * Multimodal AI Image Generation & Editing Adapters for WA AGENT.
 *
 * Security & truthfulness guarantees:
 * - Strictly honors FREE_ONLY default, allowPaidProvider guard, autoPaidFallback=false,
 *   emergencyDisableAi, consent check, SSRF guard, and redirect blocking.
 * - Gemini image models (gemini-3.1-flash-lite-image, gemini-nano-banana-3) are strictly
 *   treated as paid tier and NEVER invoked silently under FREE_ONLY.
 * - Output images are stored inside the isolated AI Media Store (never mixed with WA media).
 * - Never auto-sends WhatsApp messages (`draftOnly: true`, `requiresExplicitSendApproval: true`).
 * - Live external calls are NOT verified until user supplies real API keys.
 */
import { GoogleGenAI } from '@google/genai';
import { getCatalogProvider, type AiTier } from './aiCatalog.ts';
import {
  buildAuthHeaders,
  classifyHttpFailure,
  joinUrlPath,
  redactPiiForAi,
  safeProviderFetch,
  validateAiBaseUrl,
  type AiEcosystemService,
  type AiProviderRecord,
  type FetchOverride,
} from './aiEcosystem.ts';
import { redactSecrets, sanitizeErrorMessage } from './logger.ts';
import type { AiMediaItemRecord, AiMediaStore } from './aiMediaStore.ts';

export type MultimodalImageAspect = '1:1' | '16:9' | '9:16' | '4:3' | '3:4';

export interface ImageGenerationRequest {
  accountId: string;
  prompt: string;
  aspectRatio?: MultimodalImageAspect;
  size?: '1K' | '2K';
  providerId?: string;
  modelId?: string;
  consentGranted?: boolean;
  allowPaidOverride?: boolean;
  saveToLibrary?: boolean;
  timeoutMs?: number;
}

export interface ImageEditingRequest extends ImageGenerationRequest {
  sourceImageBase64: string;
  sourceMimeType: string;
}

export interface ImageMultimodalResult {
  ok: boolean;
  capability: 'image_generation' | 'image_editing';
  providerId: string | null;
  model: string | null;
  tier: AiTier;
  mimeType: string | null;
  imageBase64: string | null;
  mediaItem: AiMediaItemRecord | null;
  latencyMs: number;
  error?: string;
  code?:
    | 'INVALID_INPUT'
    | 'PAYLOAD_TOO_LARGE'
    | 'UNSUPPORTED_MIME'
    | 'AI_DISABLED'
    | 'CONSENT_REQUIRED'
    | 'PAID_BLOCKED'
    | 'NO_PROVIDER'
    | 'CAPABILITY_MISMATCH'
    | 'PROVIDER_UNSUPPORTED'
    | 'UPSTREAM_ERROR';
  verificationStatus: 'adapter_ready_not_live_tested';
  draftOnly: true;
  requiresExplicitSendApproval: true;
}

const ALLOWED_SOURCE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_SOURCE_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_ASPECTS = new Set<MultimodalImageAspect>(['1:1', '16:9', '9:16', '4:3', '3:4']);

export interface MultimodalGeminiClientLike {
  interactions: {
    create(params: Record<string, unknown>): Promise<{
      output_image?: { data?: string; mime_type?: string };
      status?: string;
    }>;
  };
}

export interface AiMultimodalDeps {
  fetchImpl?: FetchOverride;
  geminiClientFactory?: (apiKey: string) => MultimodalGeminiClientLike;
  mediaStore?: AiMediaStore;
}

function defaultGeminiClient(apiKey: string): MultimodalGeminiClientLike {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
    },
  }) as unknown as MultimodalGeminiClientLike;
}

function inferImageTier(provider: AiProviderRecord, modelId: string): AiTier {
  if (provider.tierOverride) return provider.tierOverride;
  const cat = getCatalogProvider(provider.catalogId);
  const found = cat?.models.find((m) => m.id === modelId);
  if (found) return found.tier;
  if (cat?.id === 'gemini' && (modelId.includes('image') || modelId.includes('banana'))) return 'paid';
  if (cat?.isLocalOnly) return 'local';
  if (cat?.freeTierStatus === 'free_tier') return 'free';
  if (cat?.freeTierStatus === 'trial_credit') return 'trial';
  return 'unknown';
}

function selectCompatibleImageProvider(
  ai: AiEcosystemService,
  capability: 'image_generation' | 'image_editing',
  accountId: string,
  requestedProviderId?: string,
  requestedModelId?: string
): { provider: AiProviderRecord; modelId: string; tier: AiTier } | null {
  const providers = ai.listProviders(accountId).filter((p) => p.enabled);
  const pool = requestedProviderId
    ? providers.filter((p) => p.id === requestedProviderId || p.catalogId === requestedProviderId)
    : providers;

  for (const p of pool) {
    const cat = getCatalogProvider(p.catalogId);
    if (!cat) continue;

    // Explicit model requested by user
    if (requestedModelId) {
      const tier = inferImageTier(p, requestedModelId);
      const isSupportedAdapter =
        cat.adapter === 'gemini' || cat.adapter === 'openai_compat' || cat.adapter === 'cloudflare_ai';
      if (isSupportedAdapter) {
        return { provider: p, modelId: requestedModelId, tier };
      }
      continue;
    }

    const matchingModel = cat.models.find((m) => m.capabilities.includes(capability));
    if (matchingModel) {
      return { provider: p, modelId: matchingModel.id, tier: inferImageTier(p, matchingModel.id) };
    }
  }
  return null;
}

export class AiMultimodalService {
  private readonly ai: AiEcosystemService;
  private readonly fetchFn: FetchOverride;
  private readonly geminiFactory: (apiKey: string) => MultimodalGeminiClientLike;
  private readonly mediaStore?: AiMediaStore;

  constructor(ai: AiEcosystemService, deps?: AiMultimodalDeps) {
    this.ai = ai;
    this.fetchFn = deps?.fetchImpl ?? safeProviderFetch;
    this.geminiFactory = deps?.geminiClientFactory ?? defaultGeminiClient;
    this.mediaStore = deps?.mediaStore;
  }

  private async runImageTask(
    capability: 'image_generation' | 'image_editing',
    req: ImageGenerationRequest & { sourceImageBase64?: string; sourceMimeType?: string }
  ): Promise<ImageMultimodalResult> {
    const started = Date.now();
    const baseErr = (
      code: ImageMultimodalResult['code'],
      error: string,
      providerId: string | null = null,
      model: string | null = null,
      tier: AiTier = 'unknown'
    ): ImageMultimodalResult => ({
      ok: false,
      capability,
      providerId,
      model,
      tier,
      mimeType: null,
      imageBase64: null,
      mediaItem: null,
      latencyMs: Date.now() - started,
      code,
      error: redactSecrets(error),
      verificationStatus: 'adapter_ready_not_live_tested',
      draftOnly: true,
      requiresExplicitSendApproval: true,
    });

    const rawPrompt = String(req.prompt ?? '').trim();
    if (!rawPrompt) {
      return baseErr('INVALID_INPUT', 'Prompt is required.');
    }
    if (rawPrompt.length > 2000) {
      return baseErr('INVALID_INPUT', 'Prompt exceeds 2000 characters.');
    }

    const aspectRatio: MultimodalImageAspect =
      req.aspectRatio && ALLOWED_ASPECTS.has(req.aspectRatio) ? req.aspectRatio : '1:1';

    let sourceBuf: Buffer | null = null;
    let sourceMime = '';
    if (capability === 'image_editing') {
      sourceMime = String(req.sourceMimeType ?? '').split(';')[0].trim().toLowerCase();
      if (!ALLOWED_SOURCE_IMAGE_MIMES.has(sourceMime)) {
        return baseErr('UNSUPPORTED_MIME', `Unsupported source image MIME: ${sourceMime}`);
      }
      if (!req.sourceImageBase64) {
        return baseErr('INVALID_INPUT', 'Source image is required for editing.');
      }
      sourceBuf = Buffer.from(req.sourceImageBase64, 'base64');
      if (sourceBuf.length === 0) {
        return baseErr('INVALID_INPUT', 'Source image payload is empty.');
      }
      if (sourceBuf.length > MAX_SOURCE_IMAGE_BYTES) {
        return baseErr('PAYLOAD_TOO_LARGE', 'Source image exceeds 8 MB limit.');
      }
    }

    const settings = this.ai.getSettings(req.accountId);
    if (settings.emergencyDisableAi) {
      return baseErr('AI_DISABLED', 'AI is disabled by emergency kill-switch.');
    }
    if (settings.privacyRequireConsent && !req.consentGranted) {
      return baseErr('CONSENT_REQUIRED', 'Explicit consent is required before sending content to an AI provider.');
    }

    const selected = selectCompatibleImageProvider(
      this.ai,
      capability,
      req.accountId,
      req.providerId,
      req.modelId
    );
    if (!selected) {
      return baseErr(
        'CAPABILITY_MISMATCH',
        `No enabled provider supports ${capability}. Configure a compatible provider (e.g., Gemini with billing-enabled image model, Cloudflare Workers AI, or custom OpenAI-compatible image endpoint).`
      );
    }

    const { provider, modelId, tier } = selected;
    const paidAllowed = Boolean(settings.allowPaidProvider && req.allowPaidOverride !== false) ||
      (settings.allowPaidProvider && !settings.requireUserApprovalForPaid);
    if (tier === 'paid' && (settings.routingMode === 'FREE_ONLY' || !paidAllowed)) {
      return baseErr(
        'PAID_BLOCKED',
        `Model "${modelId}" on ${provider.displayName} is classified as paid tier and is blocked by your FREE_ONLY / paid-approval policy. No silent fallback was executed.`,
        provider.id,
        modelId,
        tier
      );
    }

    const prompt = settings.privacyRedactPii ? redactPiiForAi(rawPrompt) : rawPrompt;
    const cat = getCatalogProvider(provider.catalogId);
    const apiKey = this.ai.resolveDecryptedKeyPublic(req.accountId, provider.id);

    if (cat?.requiresApiKey && !apiKey) {
      return baseErr('NO_PROVIDER', `Provider "${provider.displayName}" has no API key configured.`, provider.id, modelId, tier);
    }

    try {
      let outBase64 = '';
      let outMime = 'image/png';

      if (cat?.adapter === 'gemini') {
        const client = this.geminiFactory(apiKey ?? '');
        const input =
          capability === 'image_editing' && sourceBuf
            ? [
                { type: 'image', data: sourceBuf.toString('base64'), mime_type: sourceMime },
                { type: 'text', text: prompt },
              ]
            : prompt;

        const responseFormat: Record<string, unknown> = {
          type: 'image',
          aspect_ratio: aspectRatio,
        };
        if (modelId === 'gemini-nano-banana-3' && req.size) {
          responseFormat.image_size = req.size;
        }

        const interaction = await client.interactions.create({
          model: modelId,
          input,
          response_format: responseFormat,
          store: false,
        });

        const img = interaction.output_image;
        if (!img?.data) {
          return baseErr(
            'UPSTREAM_ERROR',
            `Gemini returned no image output (status: ${interaction.status ?? 'unknown'}).`,
            provider.id,
            modelId,
            tier
          );
        }
        outBase64 = img.data;
        outMime = img.mime_type || 'image/png';
      } else if (cat?.adapter === 'openai_compat') {
        const urlCheck = validateAiBaseUrl(provider.baseUrl, {
          allowLocal: provider.allowLocal,
          requireHttpsRemote: true,
        });
        if (!urlCheck.ok) {
          return baseErr('UPSTREAM_ERROR', urlCheck.error ?? 'Blocked provider URL.', provider.id, modelId, tier);
        }
        if (capability === 'image_editing') {
          return baseErr(
            'PROVIDER_UNSUPPORTED',
            `Image editing adapter is not supported via generic OpenAI-compatible JSON endpoint on ${provider.displayName}.`,
            provider.id,
            modelId,
            tier
          );
        }
        const endpoint = new URL(joinUrlPath(provider.baseUrl, '/images/generations'));
        const headers = buildAuthHeaders(provider.authHeader, apiKey);
        const sizeMap: Record<MultimodalImageAspect, string> = {
          '1:1': '1024x1024',
          '16:9': '1792x1024',
          '9:16': '1024x1792',
          '4:3': '1024x1024',
          '3:4': '1024x1024',
        };
        const res = await this.fetchFn(
          endpoint,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: modelId,
              prompt,
              n: 1,
              size: sizeMap[aspectRatio],
              response_format: 'b64_json',
            }),
          },
          req.timeoutMs ?? 45_000
        );
        if (!res.ok) {
          const bodyText = await res.text().catch(() => '');
          const classified = classifyHttpFailure(res.status, bodyText);
          return baseErr('UPSTREAM_ERROR', `${classified.status}: ${classified.message}`, provider.id, modelId, tier);
        }
        const data = (await res.json()) as { data?: Array<{ b64_json?: string }> };
        const b64 = data?.data?.[0]?.b64_json;
        if (!b64) {
          return baseErr('UPSTREAM_ERROR', 'Provider returned empty image data.', provider.id, modelId, tier);
        }
        outBase64 = b64;
        outMime = 'image/png';
      } else if (cat?.adapter === 'cloudflare_ai') {
        const urlCheck = validateAiBaseUrl(provider.baseUrl, {
          allowLocal: false,
          requireHttpsRemote: true,
        });
        if (!urlCheck.ok) {
          return baseErr('UPSTREAM_ERROR', urlCheck.error ?? 'Blocked provider URL.', provider.id, modelId, tier);
        }
        const endpoint = new URL(joinUrlPath(provider.baseUrl, `/run/${modelId}`));
        const res = await this.fetchFn(
          endpoint,
          {
            method: 'POST',
            headers: buildAuthHeaders(provider.authHeader, apiKey),
            body: JSON.stringify({ prompt }),
          },
          req.timeoutMs ?? 45_000
        );
        if (!res.ok) {
          const bodyText = await res.text().catch(() => '');
          const classified = classifyHttpFailure(res.status, bodyText);
          return baseErr('UPSTREAM_ERROR', `${classified.status}: ${classified.message}`, provider.id, modelId, tier);
        }
        const ct = String(res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.startsWith('image/')) {
          outMime = ct.split(';')[0];
          outBase64 = Buffer.from(await res.arrayBuffer()).toString('base64');
        } else {
          const json = (await res.json()) as { result?: { image?: string } };
          if (!json?.result?.image) {
            return baseErr('UPSTREAM_ERROR', 'Cloudflare Workers AI returned no image payload.', provider.id, modelId, tier);
          }
          outBase64 = json.result.image;
          outMime = 'image/png';
        }
      } else {
        return baseErr(
          'PROVIDER_UNSUPPORTED',
          `Adapter "${cat?.adapter ?? 'unknown'}" does not support ${capability}.`,
          provider.id,
          modelId,
          tier
        );
      }

      let mediaItem: AiMediaItemRecord | null = null;
      if (req.saveToLibrary !== false && this.mediaStore) {
        const ext = outMime.includes('jpeg') ? 'jpg' : outMime.includes('webp') ? 'webp' : 'png';
        mediaItem = this.mediaStore.saveItem({
          accountId: req.accountId,
          buffer: Buffer.from(outBase64, 'base64'),
          mimeType: outMime,
          fileName: `${capability === 'image_editing' ? 'edited' : 'generated'}-${Date.now()}.${ext}`,
          source: capability === 'image_editing' ? 'ai_image_edit' : 'ai_image_gen',
          providerId: provider.id,
          model: modelId,
          promptSummary: prompt,
        });
      }

      return {
        ok: true,
        capability,
        providerId: provider.id,
        model: modelId,
        tier,
        mimeType: outMime,
        imageBase64: outBase64,
        mediaItem,
        latencyMs: Date.now() - started,
        verificationStatus: 'adapter_ready_not_live_tested',
        draftOnly: true,
        requiresExplicitSendApproval: true,
      };
    } catch (err) {
      return baseErr('UPSTREAM_ERROR', sanitizeErrorMessage(err), provider.id, modelId, tier);
    }
  }

  async generateImage(req: ImageGenerationRequest): Promise<ImageMultimodalResult> {
    return this.runImageTask('image_generation', req);
  }

  async editImage(req: ImageEditingRequest): Promise<ImageMultimodalResult> {
    return this.runImageTask('image_editing', req);
  }
}
