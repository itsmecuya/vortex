/**
 * Multi-Provider AI Catalog & Feature Capability Registry for WA AGENT.
 *
 * Truthfulness rules:
 * - Never invent pricing, free quota limits, or permanent free-tier claims.
 * - Unverified or account-dependent pricing/rate limits are explicitly marked "UNKNOWN".
 * - Trial credits are strictly separated from ongoing free tiers (`trial_credit` vs `free_tier`).
 * - Gemini models follow the modern Interactions API catalog (no deprecated 1.5 / 2.0 models).
 */

export type AiProviderCategory = 'general' | 'aggregator' | 'serverless' | 'local' | 'custom';

export type AiAdapterKind =
  | 'gemini'
  | 'openai_compat'
  | 'cohere'
  | 'cloudflare_ai'
  | 'ollama';

export type AiProviderConnectionStatus =
  | 'NOT_CONFIGURED'
  | 'CONFIGURED'
  | 'VALIDATING'
  | 'CONNECTED'
  | 'RATE_LIMITED'
  | 'QUOTA_EXHAUSTED'
  | 'INVALID_KEY'
  | 'UNAVAILABLE'
  | 'DISABLED'
  | 'ERROR';

export type AiModelCapability =
  | 'chat'
  | 'summarize'
  | 'smart_reply'
  | 'translation'
  | 'vision'
  | 'audio_transcription'
  | 'tts'
  | 'document'
  | 'embedding'
  | 'rerank'
  | 'structured_output'
  | 'tool_calling'
  | 'coding'
  | 'image_generation'
  | 'image_editing'
  | 'document_generation';

export type AiTier = 'free' | 'paid' | 'trial' | 'local' | 'unknown';

export type AiFreeTierStatus =
  | 'free_tier'
  | 'trial_credit'
  | 'paid_only'
  | 'local_free'
  | 'unknown';

export type AiRoutingMode =
  | 'FREE_ONLY'
  | 'FREE_FIRST'
  | 'BALANCED'
  | 'BEST_QUALITY'
  | 'LOWEST_LATENCY'
  | 'LOWEST_COST'
  | 'MANUAL';

export type AiFeatureKey =
  | 'general_chat'
  | 'message_summarization'
  | 'long_conversation_summary'
  | 'smart_reply'
  | 'translation'
  | 'tone_rewrite'
  | 'text_extraction'
  | 'media_understanding'
  | 'audio_transcription'
  | 'audio_generation'
  | 'document_analysis'
  | 'semantic_search'
  | 'reranking'
  | 'automation_assistant'
  | 'plugin_assistant'
  | 'error_diagnosis'
  | 'bot_config_assistant'
  | 'inbox_organization'
  | 'image_generation'
  | 'image_editing'
  | 'document_generation';

export interface AiModelCatalogEntry {
  id: string;
  label: string;
  tier: AiTier;
  capabilities: AiModelCapability[];
  contextWindow: number | null; // null = UNKNOWN
  inputPricePer1mUsd: number | null; // null = UNKNOWN
  outputPricePer1mUsd: number | null; // null = UNKNOWN
  latencyClass: 'ultra_fast' | 'fast' | 'balanced' | 'deep' | 'unknown';
  qualityRank: number; // 1 (basic) .. 5 (flagship), internal routing hint only
  notes?: string;
}

export interface AiProviderCatalogEntry {
  id: string;
  name: string;
  category: AiProviderCategory;
  adapter: AiAdapterKind;
  websiteUrl: string;
  docsUrl: string;
  apiKeyGuideUrl: string;
  defaultBaseUrl: string;
  authType: 'bearer' | 'x_api_key' | 'api_key_header' | 'none' | 'custom_header';
  defaultAuthHeader: string;
  requiresApiKey: boolean;
  requiresAccountId?: boolean;
  freeTierStatus: AiFreeTierStatus;
  paidTierStatus: 'available' | 'none' | 'unknown';
  rateLimitNote: string;
  pricingNote: string;
  lastVerifiedDate: string;
  integrationStatus: 'native_sdk' | 'adapter_ready' | 'custom_template';
  summaryId: string;
  summaryEn: string;
  keyHintId: string;
  keyHintEn: string;
  models: AiModelCatalogEntry[];
  isLocalOnly?: boolean;
}

export interface AiFeatureDefinition {
  key: AiFeatureKey;
  labelId: string;
  labelEn: string;
  descriptionId: string;
  descriptionEn: string;
  requiredCapability: AiModelCapability;
  preferLatency: boolean;
  defaultEnabled: boolean;
  draftOnly: true;
  sendWarningId?: string;
  sendWarningEn?: string;
}

export const CATALOG_VERIFIED_DATE = '2026-12-25';

export const AI_PROVIDER_CATALOG: AiProviderCatalogEntry[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    category: 'general',
    adapter: 'gemini',
    websiteUrl: 'https://aistudio.google.com',
    docsUrl: 'https://ai.google.dev/gemini-api/docs',
    apiKeyGuideUrl: 'https://aistudio.google.com/apikey',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    authType: 'x_api_key',
    defaultAuthHeader: 'x-goog-api-key',
    requiresApiKey: true,
    freeTierStatus: 'free_tier',
    paidTierStatus: 'available',
    rateLimitNote: 'UNKNOWN — depends on model and Google AI Studio tier (free vs billing-enabled).',
    pricingNote: 'UNKNOWN — free tier available for select Gemini models; paid tier billed per token. Verify current rates in official docs.',
    lastVerifiedDate: CATALOG_VERIFIED_DATE,
    integrationStatus: 'native_sdk',
    summaryId: 'SDK resmi @google/genai (Interactions API) dengan dukungan teks, multimodal, transkripsi audio, TTS, dan embedding.',
    summaryEn: 'Official @google/genai SDK (Interactions API) supporting text, multimodal, transcription, TTS, and embeddings.',
    keyHintId: 'Buat API key di Google AI Studio (aistudio.google.com/apikey). Kunci gratis tersedia untuk model tertentu tanpa kartu kredit.',
    keyHintEn: 'Create an API key in Google AI Studio (aistudio.google.com/apikey). Free tier is available on select models without billing.',
    models: [
      {
        id: 'gemini-helium',
        label: 'Gemini Helium (Fast Default)',
        tier: 'free',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation', 'vision', 'document', 'structured_output', 'tool_calling', 'coding'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'fast',
        qualityRank: 4,
      },
      {
        id: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash Lite',
        tier: 'free',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation', 'vision', 'structured_output'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'ultra_fast',
        qualityRank: 3,
      },
      {
        id: 'gemini-4-neon',
        label: 'Gemini 4 Neon (Paid Tier)',
        tier: 'paid',
        capabilities: ['chat', 'summarize', 'translation', 'vision', 'document', 'structured_output', 'tool_calling', 'coding'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'balanced',
        qualityRank: 5,
        notes: 'Requires billing-enabled API key.',
      },
      {
        id: 'gemini-3.5-transcribe',
        label: 'Gemini 3.5 Transcribe (Audio STT)',
        tier: 'free',
        capabilities: ['audio_transcription'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'fast',
        qualityRank: 4,
      },
      {
        id: 'gemini-3.8-flash-lite-tts',
        label: 'Gemini 3.8 Flash Lite TTS',
        tier: 'free',
        capabilities: ['tts'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'fast',
        qualityRank: 4,
      },
      {
        id: 'gemini-embedding-2',
        label: 'Gemini Embedding 2',
        tier: 'free',
        capabilities: ['embedding'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'fast',
        qualityRank: 4,
      },
      {
        id: 'gemini-3.1-flash-lite-image',
        label: 'Gemini 3.1 Flash Lite Image (Paid Tier)',
        tier: 'paid',
        capabilities: ['image_generation', 'image_editing'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'fast',
        qualityRank: 4,
        notes: 'Requires billing-enabled API key. Blocked under FREE_ONLY.',
      },
      {
        id: 'gemini-nano-banana-3',
        label: 'Gemini Nano Banana 3 (Paid Tier)',
        tier: 'paid',
        capabilities: ['image_generation', 'image_editing'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'balanced',
        qualityRank: 5,
        notes: 'Requires billing-enabled API key. Blocked under FREE_ONLY.',
      },
    ],
  },
  {
    id: 'groq',
    name: 'Groq Cloud',
    category: 'general',
    adapter: 'openai_compat',
    websiteUrl: 'https://groq.com',
    docsUrl: 'https://console.groq.com/docs',
    apiKeyGuideUrl: 'https://console.groq.com/keys',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    authType: 'bearer',
    defaultAuthHeader: 'Authorization',
    requiresApiKey: true,
    freeTierStatus: 'free_tier',
    paidTierStatus: 'available',
    rateLimitNote: 'UNKNOWN — Groq applies per-model RPM/RPD/TPM limits visible in response headers and console.',
    pricingNote: 'UNKNOWN — free developer plan available; paid Developer tier priced per model.',
    lastVerifiedDate: CATALOG_VERIFIED_DATE,
    integrationStatus: 'adapter_ready',
    summaryId: 'Inferensi latensi sangat rendah (OpenAI-compatible) cocok untuk smart reply dan balasan cepat.',
    summaryEn: 'Ultra-low-latency OpenAI-compatible inference ideal for smart replies and quick chat tasks.',
    keyHintId: 'Daftar di console.groq.com lalu buat API key (berawalan gsk_).',
    keyHintEn: 'Sign in at console.groq.com and generate an API key (starts with gsk_).',
    models: [
      {
        id: 'llama-3.3-70b-versatile',
        label: 'Llama 3.3 70B Versatile',
        tier: 'free',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation', 'structured_output', 'tool_calling', 'coding'],
        contextWindow: 131072,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'ultra_fast',
        qualityRank: 4,
      },
      {
        id: 'llama-3.1-8b-instant',
        label: 'Llama 3.1 8B Instant',
        tier: 'free',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation', 'structured_output'],
        contextWindow: 131072,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'ultra_fast',
        qualityRank: 3,
      },
      {
        id: 'whisper-large-v3-turbo',
        label: 'Whisper Large v3 Turbo (STT)',
        tier: 'free',
        capabilities: ['audio_transcription'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'ultra_fast',
        qualityRank: 4,
      },
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    category: 'aggregator',
    adapter: 'openai_compat',
    websiteUrl: 'https://openrouter.ai',
    docsUrl: 'https://openrouter.ai/docs',
    apiKeyGuideUrl: 'https://openrouter.ai/settings/keys',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    authType: 'bearer',
    defaultAuthHeader: 'Authorization',
    requiresApiKey: true,
    freeTierStatus: 'free_tier',
    paidTierStatus: 'available',
    rateLimitNote: 'UNKNOWN — free `:free` models have strict shared RPM/RPD caps that vary by model.',
    pricingNote: 'UNKNOWN — `:free` suffix models are $0 subject to rate limits; paid models billed per token.',
    lastVerifiedDate: CATALOG_VERIFIED_DATE,
    integrationStatus: 'adapter_ready',
    summaryId: 'Agregator multi-model yang memberi akses satu kunci ke ratusan model gratis (`:free`) dan berbayar.',
    summaryEn: 'Model aggregator exposing one API key to free (`:free`) and paid models across many providers.',
    keyHintId: 'Buat API key di openrouter.ai/settings/keys. Pilih model berakhiran :free untuk tetap gratis.',
    keyHintEn: 'Create an API key at openrouter.ai/settings/keys. Choose `:free` model IDs to avoid billing.',
    models: [
      {
        id: 'openrouter/free',
        label: 'OpenRouter Auto Free Router',
        tier: 'free',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation', 'coding'],
        contextWindow: null,
        inputPricePer1mUsd: 0,
        outputPricePer1mUsd: 0,
        latencyClass: 'balanced',
        qualityRank: 3,
      },
      {
        id: 'meta-llama/llama-3.3-70b-instruct:free',
        label: 'Llama 3.3 70B Instruct (:free)',
        tier: 'free',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation', 'coding'],
        contextWindow: null,
        inputPricePer1mUsd: 0,
        outputPricePer1mUsd: 0,
        latencyClass: 'balanced',
        qualityRank: 4,
      },
      {
        id: 'qwen/qwen2.5-vl-72b-instruct:free',
        label: 'Qwen 2.5 VL 72B (:free, Vision)',
        tier: 'free',
        capabilities: ['chat', 'vision', 'summarize', 'translation'],
        contextWindow: null,
        inputPricePer1mUsd: 0,
        outputPricePer1mUsd: 0,
        latencyClass: 'balanced',
        qualityRank: 4,
      },
    ],
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    category: 'general',
    adapter: 'openai_compat',
    websiteUrl: 'https://mistral.ai',
    docsUrl: 'https://docs.mistral.ai',
    apiKeyGuideUrl: 'https://console.mistral.ai/api-keys',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    authType: 'bearer',
    defaultAuthHeader: 'Authorization',
    requiresApiKey: true,
    freeTierStatus: 'free_tier',
    paidTierStatus: 'available',
    rateLimitNote: 'UNKNOWN — Experiment free plan applies strict rate limits and may allow data use unless opted out.',
    pricingNote: 'UNKNOWN — check console.mistral.ai for current Experiment vs Scale pricing.',
    lastVerifiedDate: CATALOG_VERIFIED_DATE,
    integrationStatus: 'adapter_ready',
    summaryId: 'Provider model Eropa (OpenAI-compatible) dengan paket Experiment gratis dan dukungan multibahasa kuat.',
    summaryEn: 'OpenAI-compatible European model provider with multilingual strength and an Experiment tier.',
    keyHintId: 'Ambil API key dari console.mistral.ai/api-keys.',
    keyHintEn: 'Create an API key at console.mistral.ai/api-keys.',
    models: [
      {
        id: 'mistral-small-latest',
        label: 'Mistral Small Latest',
        tier: 'free',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation', 'structured_output', 'tool_calling', 'coding'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'fast',
        qualityRank: 4,
      },
      {
        id: 'mistral-embed',
        label: 'Mistral Embed',
        tier: 'unknown',
        capabilities: ['embedding'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'fast',
        qualityRank: 3,
      },
    ],
  },
  {
    id: 'cohere',
    name: 'Cohere',
    category: 'general',
    adapter: 'cohere',
    websiteUrl: 'https://cohere.com',
    docsUrl: 'https://docs.cohere.com',
    apiKeyGuideUrl: 'https://dashboard.cohere.com/api-keys',
    defaultBaseUrl: 'https://api.cohere.com/v2',
    authType: 'bearer',
    defaultAuthHeader: 'Authorization',
    requiresApiKey: true,
    freeTierStatus: 'trial_credit',
    paidTierStatus: 'available',
    rateLimitNote: 'UNKNOWN — trial API keys have monthly call caps and are intended for evaluation, not unlimited production.',
    pricingNote: 'UNKNOWN — trial key is rate-capped evaluation access; verify production pricing on cohere.com.',
    lastVerifiedDate: CATALOG_VERIFIED_DATE,
    integrationStatus: 'adapter_ready',
    summaryId: 'API native Cohere v2 untuk chat multibahasa, embedding semantik, dan reranking hasil pencarian.',
    summaryEn: 'Native Cohere v2 API specializing in multilingual chat, semantic embeddings, and search reranking.',
    keyHintId: 'Buat trial key di dashboard.cohere.com/api-keys (kuota evaluasi, bukan free tier permanen tanpa batas).',
    keyHintEn: 'Create a trial key at dashboard.cohere.com/api-keys (evaluation quota, not unlimited permanent free tier).',
    models: [
      {
        id: 'command-a-03-2025',
        label: 'Command A',
        tier: 'trial',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation', 'structured_output', 'tool_calling'],
        contextWindow: 256000,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'balanced',
        qualityRank: 4,
      },
      {
        id: 'rerank-v3.5',
        label: 'Rerank v3.5',
        tier: 'trial',
        capabilities: ['rerank'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'fast',
        qualityRank: 4,
      },
      {
        id: 'embed-multilingual-v3.0',
        label: 'Embed Multilingual v3.0',
        tier: 'trial',
        capabilities: ['embedding'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'fast',
        qualityRank: 4,
      },
    ],
  },
  {
    id: 'sambanova',
    name: 'SambaNova Cloud',
    category: 'general',
    adapter: 'openai_compat',
    websiteUrl: 'https://cloud.sambanova.ai',
    docsUrl: 'https://docs.sambanova.ai',
    apiKeyGuideUrl: 'https://cloud.sambanova.ai/apis',
    defaultBaseUrl: 'https://api.sambanova.ai/v1',
    authType: 'bearer',
    defaultAuthHeader: 'Authorization',
    requiresApiKey: true,
    freeTierStatus: 'trial_credit',
    paidTierStatus: 'available',
    rateLimitNote: 'UNKNOWN — free/trial developer limits vary by account and model.',
    pricingNote: 'UNKNOWN — verify free tier vs trial credit terms in cloud.sambanova.ai.',
    lastVerifiedDate: CATALOG_VERIFIED_DATE,
    integrationStatus: 'adapter_ready',
    summaryId: 'Inferensi OpenAI-compatible berkecepatan tinggi untuk model open-weights besar.',
    summaryEn: 'High-speed OpenAI-compatible inference hosting large open-weights models.',
    keyHintId: 'Ambil API key dari cloud.sambanova.ai/apis.',
    keyHintEn: 'Create an API key at cloud.sambanova.ai/apis.',
    models: [
      {
        id: 'Meta-Llama-3.3-70B-Instruct',
        label: 'Meta Llama 3.3 70B Instruct',
        tier: 'trial',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation', 'coding'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'ultra_fast',
        qualityRank: 4,
      },
    ],
  },
  {
    id: 'nvidia_nim',
    name: 'NVIDIA NIM',
    category: 'general',
    adapter: 'openai_compat',
    websiteUrl: 'https://build.nvidia.com',
    docsUrl: 'https://docs.api.nvidia.com',
    apiKeyGuideUrl: 'https://build.nvidia.com',
    defaultBaseUrl: 'https://integrate.api.nvidia.com/v1',
    authType: 'bearer',
    defaultAuthHeader: 'Authorization',
    requiresApiKey: true,
    freeTierStatus: 'trial_credit',
    paidTierStatus: 'available',
    rateLimitNote: 'UNKNOWN — developer trial credits and RPM limits depend on NVIDIA account tier.',
    pricingNote: 'UNKNOWN — trial credits are not permanent free usage; check build.nvidia.com.',
    lastVerifiedDate: CATALOG_VERIFIED_DATE,
    integrationStatus: 'adapter_ready',
    summaryId: 'Katalog endpoint OpenAI-compatible NVIDIA untuk model teks, coding, dan multimodal.',
    summaryEn: 'NVIDIA OpenAI-compatible API catalog for text, coding, and multimodal models.',
    keyHintId: 'Buat API key (berawalan nvapi-) di build.nvidia.com.',
    keyHintEn: 'Generate an API key (starts with nvapi-) at build.nvidia.com.',
    models: [
      {
        id: 'meta/llama-3.3-70b-instruct',
        label: 'Llama 3.3 70B Instruct (NIM)',
        tier: 'trial',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation', 'coding'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'balanced',
        qualityRank: 4,
      },
    ],
  },
  {
    id: 'cerebras',
    name: 'Cerebras Inference',
    category: 'general',
    adapter: 'openai_compat',
    websiteUrl: 'https://cerebras.ai',
    docsUrl: 'https://inference-docs.cerebras.ai',
    apiKeyGuideUrl: 'https://cloud.cerebras.ai',
    defaultBaseUrl: 'https://api.cerebras.ai/v1',
    authType: 'bearer',
    defaultAuthHeader: 'Authorization',
    requiresApiKey: true,
    freeTierStatus: 'free_tier',
    paidTierStatus: 'available',
    rateLimitNote: 'UNKNOWN — free tier RPM/RPD/TPM limits are visible in Cerebras Cloud dashboard and headers.',
    pricingNote: 'UNKNOWN — check cloud.cerebras.ai for current free tier vs pay-as-you-go rates.',
    lastVerifiedDate: CATALOG_VERIFIED_DATE,
    integrationStatus: 'adapter_ready',
    summaryId: 'Inferensi OpenAI-compatible ultra-cepat untuk model Llama dan Qwen.',
    summaryEn: 'Ultra-fast OpenAI-compatible inference for Llama and Qwen models.',
    keyHintId: 'Daftar di cloud.cerebras.ai lalu salin API key (berawalan csk-).',
    keyHintEn: 'Sign up at cloud.cerebras.ai and create an API key (starts with csk-).',
    models: [
      {
        id: 'llama3.1-8b',
        label: 'Llama 3.1 8B',
        tier: 'free',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'ultra_fast',
        qualityRank: 3,
      },
    ],
  },
  {
    id: 'huggingface',
    name: 'Hugging Face Inference Providers',
    category: 'aggregator',
    adapter: 'openai_compat',
    websiteUrl: 'https://huggingface.co',
    docsUrl: 'https://huggingface.co/docs/inference-providers',
    apiKeyGuideUrl: 'https://huggingface.co/settings/tokens',
    defaultBaseUrl: 'https://router.huggingface.co/v1',
    authType: 'bearer',
    defaultAuthHeader: 'Authorization',
    requiresApiKey: true,
    freeTierStatus: 'free_tier',
    paidTierStatus: 'available',
    rateLimitNote: 'UNKNOWN — monthly free credit allowance varies by Hugging Face account plan.',
    pricingNote: 'UNKNOWN — verify current Inference Providers free allowance and pass-through rates.',
    lastVerifiedDate: CATALOG_VERIFIED_DATE,
    integrationStatus: 'adapter_ready',
    summaryId: 'Router OpenAI-compatible Hugging Face ke banyak provider inferensi open-weights.',
    summaryEn: 'Hugging Face OpenAI-compatible router across multiple open-weights inference providers.',
    keyHintId: 'Buat fine-grained token dengan izin Inference Providers di huggingface.co/settings/tokens (berawalan hf_).',
    keyHintEn: 'Create a fine-grained token with Inference Providers permission at huggingface.co/settings/tokens (starts with hf_).',
    models: [
      {
        id: 'meta-llama/Llama-3.3-70B-Instruct',
        label: 'Llama 3.3 70B Instruct',
        tier: 'free',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation', 'coding'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'balanced',
        qualityRank: 4,
      },
    ],
  },
  {
    id: 'cloudflare_ai',
    name: 'Cloudflare Workers AI',
    category: 'serverless',
    adapter: 'cloudflare_ai',
    websiteUrl: 'https://developers.cloudflare.com/workers-ai',
    docsUrl: 'https://developers.cloudflare.com/workers-ai/get-started/rest-api/',
    apiKeyGuideUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    defaultBaseUrl: 'https://api.cloudflare.com/client/v4',
    authType: 'bearer',
    defaultAuthHeader: 'Authorization',
    requiresApiKey: true,
    requiresAccountId: true,
    freeTierStatus: 'free_tier',
    paidTierStatus: 'available',
    rateLimitNote: 'UNKNOWN — daily free neuron allowance applies; verify current quota in Cloudflare dashboard.',
    pricingNote: 'UNKNOWN — free allocation available daily; usage beyond quota is billed per neuron.',
    lastVerifiedDate: CATALOG_VERIFIED_DATE,
    integrationStatus: 'adapter_ready',
    summaryId: 'Model open-weights serverless via REST API Cloudflare (membutuhkan Account ID di Base URL kustom atau kolom Account ID).',
    summaryEn: 'Serverless open-weights REST API on Cloudflare Workers AI (uses Account ID in endpoint path).',
    keyHintId: 'Masukkan API Token Workers AI dan Account ID Cloudflare (isi di Base URL: https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/ai).',
    keyHintEn: 'Provide a Workers AI API token and your Account ID in Base URL: https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/ai.',
    models: [
      {
        id: '@cf/meta/llama-3.1-8b-instruct',
        label: 'Llama 3.1 8B Instruct (CF)',
        tier: 'free',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'fast',
        qualityRank: 3,
      },
      {
        id: '@cf/baai/bge-m3',
        label: 'BGE-M3 Multilingual Embedding (CF)',
        tier: 'free',
        capabilities: ['embedding'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'fast',
        qualityRank: 4,
      },
      {
        id: '@cf/black-forest-labs/flux-1-schnell',
        label: 'FLUX.1 Schnell (CF Image Gen)',
        tier: 'free',
        capabilities: ['image_generation'],
        contextWindow: null,
        inputPricePer1mUsd: null,
        outputPricePer1mUsd: null,
        latencyClass: 'fast',
        qualityRank: 4,
        notes: 'Uses Cloudflare daily free neuron allowance when available.',
      },
    ],
  },
  {
    id: 'ollama',
    name: 'Ollama (Local AI)',
    category: 'local',
    adapter: 'ollama',
    websiteUrl: 'https://ollama.com',
    docsUrl: 'https://github.com/ollama/ollama/blob/main/docs/api.md',
    apiKeyGuideUrl: 'https://ollama.com/download',
    defaultBaseUrl: 'http://127.0.0.1:11434',
    authType: 'none',
    defaultAuthHeader: 'Authorization',
    requiresApiKey: false,
    freeTierStatus: 'local_free',
    paidTierStatus: 'none',
    rateLimitNote: 'Local hardware bound — zero external API quota.',
    pricingNote: 'FREE (local compute only; requires Ollama running on loopback 127.0.0.1 / localhost).',
    lastVerifiedDate: CATALOG_VERIFIED_DATE,
    integrationStatus: 'adapter_ready',
    isLocalOnly: true,
    summaryId: 'Jalankan model AI sepenuhnya secara lokal & privat di mesin yang sama dengan backend WA AGENT.',
    summaryEn: 'Run AI models locally and privately on the same host as WA AGENT backend (loopback only).',
    keyHintId: 'Tidak butuh API key. Aktifkan izin Local Endpoint secara eksplisit lalu pastikan Ollama aktif di 127.0.0.1:11434.',
    keyHintEn: 'No API key required. Explicitly enable Local Endpoint and ensure Ollama runs on 127.0.0.1:11434.',
    models: [
      {
        id: 'llama3.2',
        label: 'Llama 3.2 (Local)',
        tier: 'local',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation'],
        contextWindow: null,
        inputPricePer1mUsd: 0,
        outputPricePer1mUsd: 0,
        latencyClass: 'unknown',
        qualityRank: 3,
      },
      {
        id: 'qwen2.5:7b',
        label: 'Qwen 2.5 7B (Local)',
        tier: 'local',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation', 'coding'],
        contextWindow: null,
        inputPricePer1mUsd: 0,
        outputPricePer1mUsd: 0,
        latencyClass: 'unknown',
        qualityRank: 3,
      },
    ],
  },
  {
    id: 'local_openai',
    name: 'Local OpenAI-Compatible Server',
    category: 'local',
    adapter: 'openai_compat',
    websiteUrl: 'https://github.com/ggml-org/llama.cpp',
    docsUrl: 'https://github.com/ggml-org/llama.cpp/tree/master/tools/server',
    apiKeyGuideUrl: 'https://lmstudio.ai',
    defaultBaseUrl: 'http://127.0.0.1:1234/v1',
    authType: 'none',
    defaultAuthHeader: 'Authorization',
    requiresApiKey: false,
    freeTierStatus: 'local_free',
    paidTierStatus: 'none',
    rateLimitNote: 'Local hardware bound — zero external API quota.',
    pricingNote: 'FREE (local compute only; loopback 127.0.0.1 / localhost only).',
    lastVerifiedDate: CATALOG_VERIFIED_DATE,
    integrationStatus: 'adapter_ready',
    isLocalOnly: true,
    summaryId: 'Server lokal LM Studio, llama.cpp, vLLM, atau server OpenAI-compatible lain di loopback.',
    summaryEn: 'LM Studio, llama.cpp, vLLM, or any OpenAI-compatible inference server on loopback.',
    keyHintId: 'Hanya mengizinkan host localhost/127.0.0.1/[::1] saat Local Endpoint diaktifkan secara eksplisit.',
    keyHintEn: 'Strictly limited to localhost/127.0.0.1/[::1] when Local Endpoint is explicitly enabled.',
    models: [
      {
        id: 'local-model',
        label: 'Custom Local Model ID',
        tier: 'local',
        capabilities: ['chat', 'summarize', 'smart_reply', 'translation', 'coding'],
        contextWindow: null,
        inputPricePer1mUsd: 0,
        outputPricePer1mUsd: 0,
        latencyClass: 'unknown',
        qualityRank: 3,
      },
    ],
  },
  {
    id: 'custom_openai',
    name: 'Custom OpenAI-Compatible Endpoint',
    category: 'custom',
    adapter: 'openai_compat',
    websiteUrl: 'https://platform.openai.com/docs/api-reference/chat',
    docsUrl: 'https://platform.openai.com/docs/api-reference/chat',
    apiKeyGuideUrl: 'https://platform.openai.com/docs/api-reference/chat',
    defaultBaseUrl: '',
    authType: 'custom_header',
    defaultAuthHeader: 'Authorization',
    requiresApiKey: true,
    freeTierStatus: 'unknown',
    paidTierStatus: 'unknown',
    rateLimitNote: 'UNKNOWN — depends on your custom endpoint.',
    pricingNote: 'UNKNOWN — verify pricing directly with your chosen provider.',
    lastVerifiedDate: CATALOG_VERIFIED_DATE,
    integrationStatus: 'custom_template',
    summaryId: 'Hubungkan provider HTTPS kustom yang mendukung /chat/completions dengan Base URL, Model ID, dan header autentikasi kustom.',
    summaryEn: 'Connect any remote HTTPS OpenAI-compatible endpoint with custom Base URL, model ID, and auth header.',
    keyHintId: 'Wajib HTTPS publik. Alamat localhost, IP privat, dan metadata endpoint otomatis diblokir untuk keamanan.',
    keyHintEn: 'Public HTTPS required. Localhost, private IPs, and cloud metadata endpoints are automatically blocked.',
    models: [],
  },
];

export const AI_FEATURES: AiFeatureDefinition[] = [
  {
    key: 'general_chat',
    labelId: 'Asisten Chat Umum',
    labelEn: 'General Chat Assistant',
    descriptionId: 'Pertanyaan bebas melalui AI Sandbox & perintah .ai.',
    descriptionEn: 'General questions in AI Sandbox and .ai command.',
    requiredCapability: 'chat',
    preferLatency: false,
    defaultEnabled: true,
    draftOnly: true,
  },
  {
    key: 'smart_reply',
    labelId: 'Saran Balasan Cepat',
    labelEn: 'Smart Reply Suggestions',
    descriptionId: 'Membuat draf balasan singkat (tidak pernah mengirim otomatis).',
    descriptionEn: 'Generates short draft replies (never auto-sends).',
    requiredCapability: 'smart_reply',
    preferLatency: true,
    defaultEnabled: true,
    draftOnly: true,
  },
  {
    key: 'message_summarization',
    labelId: 'Ringkasan Pesan',
    labelEn: 'Message Summarization',
    descriptionId: 'Meringkas pesan panjang atau utas chat pilihan Anda.',
    descriptionEn: 'Summarizes long messages or selected chat threads.',
    requiredCapability: 'summarize',
    preferLatency: false,
    defaultEnabled: true,
    draftOnly: true,
  },
  {
    key: 'long_conversation_summary',
    labelId: 'Ringkasan Percakapan Panjang',
    labelEn: 'Long Conversation Summary',
    descriptionId: 'Meringkas diskusi panjang atau grup hanya saat diminta.',
    descriptionEn: 'Summarizes long or group discussions only on request.',
    requiredCapability: 'summarize',
    preferLatency: false,
    defaultEnabled: true,
    draftOnly: true,
  },
  {
    key: 'translation',
    labelId: 'Terjemahan Chat',
    labelEn: 'Chat Translation',
    descriptionId: 'Menerjemahkan draf pesan atau teks yang dipilih.',
    descriptionEn: 'Translates selected messages or drafts.',
    requiredCapability: 'translation',
    preferLatency: true,
    defaultEnabled: true,
    draftOnly: true,
  },
  {
    key: 'tone_rewrite',
    labelId: 'Ubah Gaya Bahasa',
    labelEn: 'Tone Rewriting',
    descriptionId: 'Menyusun ulang draf menjadi formal, santai, atau ringkas.',
    descriptionEn: 'Rewrites drafts into formal, friendly, or concise tone.',
    requiredCapability: 'chat',
    preferLatency: true,
    defaultEnabled: true,
    draftOnly: true,
  },
  {
    key: 'text_extraction',
    labelId: 'Ekstraksi Teks & Poin Penting',
    labelEn: 'Text Extraction',
    descriptionId: 'Mengekstrak tugas, jadwal, dan poin kunci dari teks.',
    descriptionEn: 'Extracts action items, dates, and key facts from text.',
    requiredCapability: 'summarize',
    preferLatency: false,
    defaultEnabled: true,
    draftOnly: true,
  },
  {
    key: 'media_understanding',
    labelId: 'Pemahaman Gambar (Vision)',
    labelEn: 'Image Understanding (Vision)',
    descriptionId: 'Hanya menggunakan model yang benar-benar mendukung vision.',
    descriptionEn: 'Routes strictly to models verified with vision support.',
    requiredCapability: 'vision',
    preferLatency: false,
    defaultEnabled: false,
    draftOnly: true,
  },
  {
    key: 'audio_transcription',
    labelId: 'Transkripsi Audio / Voice Note',
    labelEn: 'Audio Transcription (STT)',
    descriptionId: 'Hanya menggunakan model speech-to-text yang kompatibel.',
    descriptionEn: 'Routes strictly to compatible speech-to-text models.',
    requiredCapability: 'audio_transcription',
    preferLatency: false,
    defaultEnabled: false,
    draftOnly: true,
  },
  {
    key: 'audio_generation',
    labelId: 'Text-to-Speech AI',
    labelEn: 'AI Text-to-Speech',
    descriptionId: 'Membuat audio dari teks bila provider TTS dikonfigurasi.',
    descriptionEn: 'Generates speech audio when a TTS provider is configured.',
    requiredCapability: 'tts',
    preferLatency: true,
    defaultEnabled: false,
    draftOnly: true,
  },
  {
    key: 'document_analysis',
    labelId: 'Analisis Dokumen',
    labelEn: 'Document Analysis',
    descriptionId: 'Membantu memahami isi dokumen yang dipilih secara eksplisit.',
    descriptionEn: 'Helps inspect explicitly selected documents.',
    requiredCapability: 'document',
    preferLatency: false,
    defaultEnabled: false,
    draftOnly: true,
  },
  {
    key: 'semantic_search',
    labelId: 'Pencarian Semantik (Embedding)',
    labelEn: 'Semantic Search (Embeddings)',
    descriptionId: 'Hanya tersedia bila provider embedding dikonfigurasi.',
    descriptionEn: 'Available only when an embedding model is configured.',
    requiredCapability: 'embedding',
    preferLatency: true,
    defaultEnabled: false,
    draftOnly: true,
  },
  {
    key: 'reranking',
    labelId: 'Reranking Pencarian',
    labelEn: 'Search Reranking',
    descriptionId: 'Mengurutkan ulang hasil pencarian dengan model reranker.',
    descriptionEn: 'Re-orders search candidates via a compatible reranker.',
    requiredCapability: 'rerank',
    preferLatency: true,
    defaultEnabled: false,
    draftOnly: true,
  },
  {
    key: 'automation_assistant',
    labelId: 'Asisten Pembuat Otomasi',
    labelEn: 'Automation Rule Builder Assistant',
    descriptionId: 'Menyarankan aturan IF/ELSE sebagai draf (tanpa mengaktifkan otomatis).',
    descriptionEn: 'Drafts IF/ELSE automation rules without auto-enabling them.',
    requiredCapability: 'chat',
    preferLatency: false,
    defaultEnabled: true,
    draftOnly: true,
  },
  {
    key: 'plugin_assistant',
    labelId: 'Asisten Pengembangan Plugin',
    labelEn: 'Plugin Development Assistant',
    descriptionId: 'Membantu menulis sketsa kode plugin WA AGENT.',
    descriptionEn: 'Assists with drafting WA AGENT plugin code.',
    requiredCapability: 'coding',
    preferLatency: false,
    defaultEnabled: true,
    draftOnly: true,
  },
  {
    key: 'error_diagnosis',
    labelId: 'Diagnostik Error',
    labelEn: 'Error Diagnosis Assistant',
    descriptionId: 'Menjelaskan log error yang sudah disamarkan (redacted).',
    descriptionEn: 'Explains already-redacted error logs.',
    requiredCapability: 'chat',
    preferLatency: false,
    defaultEnabled: true,
    draftOnly: true,
  },
  {
    key: 'bot_config_assistant',
    labelId: 'Asisten Konfigurasi Bot',
    labelEn: 'Bot Configuration Assistant',
    descriptionId: 'Memberi rekomendasi setelan tanpa mengubah konfigurasi otomatis.',
    descriptionEn: 'Recommends configuration tweaks without auto-applying them.',
    requiredCapability: 'chat',
    preferLatency: false,
    defaultEnabled: true,
    draftOnly: true,
  },
  {
    key: 'inbox_organization',
    labelId: 'Organisasi Inbox AI',
    labelEn: 'AI-Assisted Inbox Organization',
    descriptionId: 'Menyarankan label & prioritas untuk pesan pilihan Anda.',
    descriptionEn: 'Suggests labels and priority for selected messages.',
    requiredCapability: 'summarize',
    preferLatency: true,
    defaultEnabled: false,
    draftOnly: true,
  },
  {
    key: 'image_generation',
    labelId: 'Generasi Gambar AI',
    labelEn: 'AI Image Generation',
    descriptionId: 'Membuat gambar dari prompt teks ke Galeri AI terpisah (model berbayar diblokir pada FREE_ONLY).',
    descriptionEn: 'Generates images from text prompts into the isolated AI library (paid models blocked on FREE_ONLY).',
    requiredCapability: 'image_generation',
    preferLatency: false,
    defaultEnabled: false,
    draftOnly: true,
  },
  {
    key: 'image_editing',
    labelId: 'Editing Gambar AI',
    labelEn: 'AI Image Editing',
    descriptionId: 'Mengedit gambar dari instruksi teks tanpa menimpa file asli.',
    descriptionEn: 'Edits source images via instructions without overwriting originals.',
    requiredCapability: 'image_editing',
    preferLatency: false,
    defaultEnabled: false,
    draftOnly: true,
  },
  {
    key: 'document_generation',
    labelId: 'Generator Dokumen (PDF/DOCX/XLSX/PPTX)',
    labelEn: 'Document Generation (PDF/DOCX/XLSX/PPTX)',
    descriptionId: 'Membangun file dokumen valid langsung di server tanpa dependensi native.',
    descriptionEn: 'Builds validated documents server-side with pure-JS libraries.',
    requiredCapability: 'chat',
    preferLatency: false,
    defaultEnabled: true,
    draftOnly: true,
  },
];

export type AiCapabilityVerificationStatus =
  | 'IMPLEMENTED_AND_LIVE_TESTED'
  | 'IMPLEMENTED_NOT_LIVE_TESTED'
  | 'MOCK_TESTED_ONLY'
  | 'PROVIDER_UNSUPPORTED'
  | 'NOT_IMPLEMENTED'
  | 'UNKNOWN';

export interface AiProviderCapabilityMatrixRow {
  providerId: string;
  text: AiCapabilityVerificationStatus;
  imageInput: AiCapabilityVerificationStatus;
  imageGeneration: AiCapabilityVerificationStatus;
  imageEditing: AiCapabilityVerificationStatus;
  audioInput: AiCapabilityVerificationStatus;
  stt: AiCapabilityVerificationStatus;
  tts: AiCapabilityVerificationStatus;
  documentAnalysis: AiCapabilityVerificationStatus;
  documentGeneration: AiCapabilityVerificationStatus;
  embedding: AiCapabilityVerificationStatus;
  rerank: AiCapabilityVerificationStatus;
  streaming: AiCapabilityVerificationStatus;
  notes: string;
}

export const AI_PROVIDER_CAPABILITY_MATRIX: readonly AiProviderCapabilityMatrixRow[] = Object.freeze([
  {
    providerId: 'gemini',
    text: 'IMPLEMENTED_NOT_LIVE_TESTED',
    imageInput: 'IMPLEMENTED_NOT_LIVE_TESTED',
    imageGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    imageEditing: 'IMPLEMENTED_NOT_LIVE_TESTED',
    audioInput: 'IMPLEMENTED_NOT_LIVE_TESTED',
    stt: 'IMPLEMENTED_NOT_LIVE_TESTED',
    tts: 'IMPLEMENTED_NOT_LIVE_TESTED',
    documentAnalysis: 'IMPLEMENTED_NOT_LIVE_TESTED',
    documentGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    embedding: 'IMPLEMENTED_NOT_LIVE_TESTED',
    rerank: 'PROVIDER_UNSUPPORTED',
    streaming: 'NOT_IMPLEMENTED',
    notes: 'Image gen/edit models (gemini-3.1-flash-lite-image, gemini-nano-banana-3) are paid tier; blocked under FREE_ONLY.',
  },
  {
    providerId: 'groq',
    text: 'MOCK_TESTED_ONLY',
    imageInput: 'UNKNOWN',
    imageGeneration: 'PROVIDER_UNSUPPORTED',
    imageEditing: 'PROVIDER_UNSUPPORTED',
    audioInput: 'MOCK_TESTED_ONLY',
    stt: 'MOCK_TESTED_ONLY',
    tts: 'PROVIDER_UNSUPPORTED',
    documentAnalysis: 'PROVIDER_UNSUPPORTED',
    documentGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    embedding: 'PROVIDER_UNSUPPORTED',
    rerank: 'PROVIDER_UNSUPPORTED',
    streaming: 'NOT_IMPLEMENTED',
    notes: 'Whisper STT via /audio/transcriptions; document generation drafts via text + local pure-JS builder.',
  },
  {
    providerId: 'openrouter',
    text: 'MOCK_TESTED_ONLY',
    imageInput: 'MOCK_TESTED_ONLY',
    imageGeneration: 'UNKNOWN',
    imageEditing: 'PROVIDER_UNSUPPORTED',
    audioInput: 'UNKNOWN',
    stt: 'PROVIDER_UNSUPPORTED',
    tts: 'PROVIDER_UNSUPPORTED',
    documentAnalysis: 'UNKNOWN',
    documentGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    embedding: 'PROVIDER_UNSUPPORTED',
    rerank: 'PROVIDER_UNSUPPORTED',
    streaming: 'NOT_IMPLEMENTED',
    notes: 'Depends on selected upstream model (:free vision/text verified in catalog).',
  },
  {
    providerId: 'mistral',
    text: 'MOCK_TESTED_ONLY',
    imageInput: 'UNKNOWN',
    imageGeneration: 'PROVIDER_UNSUPPORTED',
    imageEditing: 'PROVIDER_UNSUPPORTED',
    audioInput: 'PROVIDER_UNSUPPORTED',
    stt: 'PROVIDER_UNSUPPORTED',
    tts: 'PROVIDER_UNSUPPORTED',
    documentAnalysis: 'UNKNOWN',
    documentGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    embedding: 'MOCK_TESTED_ONLY',
    rerank: 'PROVIDER_UNSUPPORTED',
    streaming: 'NOT_IMPLEMENTED',
    notes: 'Chat + embeddings via OpenAI-compatible adapter.',
  },
  {
    providerId: 'cohere',
    text: 'MOCK_TESTED_ONLY',
    imageInput: 'PROVIDER_UNSUPPORTED',
    imageGeneration: 'PROVIDER_UNSUPPORTED',
    imageEditing: 'PROVIDER_UNSUPPORTED',
    audioInput: 'PROVIDER_UNSUPPORTED',
    stt: 'PROVIDER_UNSUPPORTED',
    tts: 'PROVIDER_UNSUPPORTED',
    documentAnalysis: 'PROVIDER_UNSUPPORTED',
    documentGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    embedding: 'MOCK_TESTED_ONLY',
    rerank: 'MOCK_TESTED_ONLY',
    streaming: 'NOT_IMPLEMENTED',
    notes: 'Native Cohere v2 adapter for chat, embeddings, and rerank-v3.5 (trial credit capped).',
  },
  {
    providerId: 'sambanova',
    text: 'MOCK_TESTED_ONLY',
    imageInput: 'UNKNOWN',
    imageGeneration: 'PROVIDER_UNSUPPORTED',
    imageEditing: 'PROVIDER_UNSUPPORTED',
    audioInput: 'PROVIDER_UNSUPPORTED',
    stt: 'PROVIDER_UNSUPPORTED',
    tts: 'PROVIDER_UNSUPPORTED',
    documentAnalysis: 'PROVIDER_UNSUPPORTED',
    documentGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    embedding: 'PROVIDER_UNSUPPORTED',
    rerank: 'PROVIDER_UNSUPPORTED',
    streaming: 'NOT_IMPLEMENTED',
    notes: 'Text/code inference via OpenAI-compatible endpoint (trial credit).',
  },
  {
    providerId: 'nvidia_nim',
    text: 'MOCK_TESTED_ONLY',
    imageInput: 'UNKNOWN',
    imageGeneration: 'UNKNOWN',
    imageEditing: 'PROVIDER_UNSUPPORTED',
    audioInput: 'PROVIDER_UNSUPPORTED',
    stt: 'PROVIDER_UNSUPPORTED',
    tts: 'PROVIDER_UNSUPPORTED',
    documentAnalysis: 'PROVIDER_UNSUPPORTED',
    documentGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    embedding: 'UNKNOWN',
    rerank: 'PROVIDER_UNSUPPORTED',
    streaming: 'NOT_IMPLEMENTED',
    notes: 'Catalog supports text models out of box; other NIM endpoints require explicit user model ID.',
  },
  {
    providerId: 'cerebras',
    text: 'MOCK_TESTED_ONLY',
    imageInput: 'PROVIDER_UNSUPPORTED',
    imageGeneration: 'PROVIDER_UNSUPPORTED',
    imageEditing: 'PROVIDER_UNSUPPORTED',
    audioInput: 'PROVIDER_UNSUPPORTED',
    stt: 'PROVIDER_UNSUPPORTED',
    tts: 'PROVIDER_UNSUPPORTED',
    documentAnalysis: 'PROVIDER_UNSUPPORTED',
    documentGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    embedding: 'PROVIDER_UNSUPPORTED',
    rerank: 'PROVIDER_UNSUPPORTED',
    streaming: 'NOT_IMPLEMENTED',
    notes: 'Ultra-fast text inference only.',
  },
  {
    providerId: 'huggingface',
    text: 'MOCK_TESTED_ONLY',
    imageInput: 'UNKNOWN',
    imageGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    imageEditing: 'PROVIDER_UNSUPPORTED',
    audioInput: 'UNKNOWN',
    stt: 'UNKNOWN',
    tts: 'UNKNOWN',
    documentAnalysis: 'PROVIDER_UNSUPPORTED',
    documentGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    embedding: 'UNKNOWN',
    rerank: 'PROVIDER_UNSUPPORTED',
    streaming: 'NOT_IMPLEMENTED',
    notes: 'Image generation depends on selected router model supporting /images/generations.',
  },
  {
    providerId: 'cloudflare_ai',
    text: 'MOCK_TESTED_ONLY',
    imageInput: 'UNKNOWN',
    imageGeneration: 'MOCK_TESTED_ONLY',
    imageEditing: 'PROVIDER_UNSUPPORTED',
    audioInput: 'UNKNOWN',
    stt: 'UNKNOWN',
    tts: 'PROVIDER_UNSUPPORTED',
    documentAnalysis: 'PROVIDER_UNSUPPORTED',
    documentGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    embedding: 'MOCK_TESTED_ONLY',
    rerank: 'PROVIDER_UNSUPPORTED',
    streaming: 'NOT_IMPLEMENTED',
    notes: 'Supports @cf/meta/llama-3.1-8b-instruct, @cf/baai/bge-m3, and @cf/black-forest-labs/flux-1-schnell.',
  },
  {
    providerId: 'ollama',
    text: 'MOCK_TESTED_ONLY',
    imageInput: 'UNKNOWN',
    imageGeneration: 'PROVIDER_UNSUPPORTED',
    imageEditing: 'PROVIDER_UNSUPPORTED',
    audioInput: 'PROVIDER_UNSUPPORTED',
    stt: 'PROVIDER_UNSUPPORTED',
    tts: 'PROVIDER_UNSUPPORTED',
    documentAnalysis: 'PROVIDER_UNSUPPORTED',
    documentGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    embedding: 'UNKNOWN',
    rerank: 'PROVIDER_UNSUPPORTED',
    streaming: 'NOT_IMPLEMENTED',
    notes: 'Loopback local only (explicit enable required).',
  },
  {
    providerId: 'local_openai',
    text: 'MOCK_TESTED_ONLY',
    imageInput: 'UNKNOWN',
    imageGeneration: 'UNKNOWN',
    imageEditing: 'PROVIDER_UNSUPPORTED',
    audioInput: 'UNKNOWN',
    stt: 'UNKNOWN',
    tts: 'UNKNOWN',
    documentAnalysis: 'PROVIDER_UNSUPPORTED',
    documentGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    embedding: 'UNKNOWN',
    rerank: 'PROVIDER_UNSUPPORTED',
    streaming: 'NOT_IMPLEMENTED',
    notes: 'Loopback local OpenAI-compatible server (LM Studio / llama.cpp / vLLM).',
  },
  {
    providerId: 'custom_openai',
    text: 'MOCK_TESTED_ONLY',
    imageInput: 'UNKNOWN',
    imageGeneration: 'MOCK_TESTED_ONLY',
    imageEditing: 'PROVIDER_UNSUPPORTED',
    audioInput: 'UNKNOWN',
    stt: 'UNKNOWN',
    tts: 'UNKNOWN',
    documentAnalysis: 'UNKNOWN',
    documentGeneration: 'IMPLEMENTED_NOT_LIVE_TESTED',
    embedding: 'UNKNOWN',
    rerank: 'PROVIDER_UNSUPPORTED',
    streaming: 'NOT_IMPLEMENTED',
    notes: 'Public HTTPS only; SSRF & private IP guard enforced. Capabilities depend on target endpoint.',
  },
]);

export function getCatalogProvider(providerId: string): AiProviderCatalogEntry | undefined {
  return AI_PROVIDER_CATALOG.find((p) => p.id === providerId);
}

export function getCatalogModel(providerId: string, modelId: string): AiModelCatalogEntry | undefined {
  const provider = getCatalogProvider(providerId);
  if (!provider) return undefined;
  return provider.models.find((m) => m.id === modelId);
}

export function getAiFeatureDefinition(key: AiFeatureKey): AiFeatureDefinition | undefined {
  return AI_FEATURES.find((f) => f.key === key);
}
