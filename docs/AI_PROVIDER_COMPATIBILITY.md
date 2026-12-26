# WA AGENT — AI Provider Compatibility Matrix

**Last Verified Date:** 2026-12-25  
All pricing/quota details that vary by account or plan are honestly labeled `UNKNOWN`. Trial credits are never labeled as permanent free tiers.

## 13 Provider Presets
| Provider ID | Adapter | Tier Classification | Capabilities | Status |
| --- | --- | --- | --- | --- |
| `gemini` | `gemini` (`@google/genai`) | `free_tier` / paid available | `chat`, `summarize`, `smart_reply`, `translation`, `vision`, `audio_transcription`, `tts`, `document`, `embedding`, `structured_output`, `tool_calling`, `coding` | `MOCK_TESTED_ONLY` (not live tested) |
| `groq` | `openai_compat` | `free_tier` / paid available | `chat`, `summarize`, `smart_reply`, `translation`, `audio_transcription` (Whisper multipart), `structured_output`, `tool_calling`, `coding` | `MOCK_TESTED_ONLY` (not live tested) |
| `openrouter` | `openai_compat` | `free_tier` (`:free`) / paid available | `chat`, `summarize`, `smart_reply`, `translation`, `vision` (`qwen/qwen2.5-vl-72b-instruct:free`), `coding` | `MOCK_TESTED_ONLY` (not live tested) |
| `mistral` | `openai_compat` | `free_tier` (Experiment) / paid available | `chat`, `summarize`, `smart_reply`, `translation`, `embedding` (`mistral-embed`), `structured_output`, `tool_calling`, `coding` | `MOCK_TESTED_ONLY` (not live tested) |
| `cohere` | `cohere` (native v2) | `trial_credit` / paid available | `chat`, `summarize`, `smart_reply`, `translation`, `embedding`, `rerank`, `structured_output`, `tool_calling` | `MOCK_TESTED_ONLY` (not live tested) |
| `sambanova` | `openai_compat` | `trial_credit` / paid available | `chat`, `summarize`, `smart_reply`, `translation`, `coding` | `MOCK_TESTED_ONLY` (not live tested) |
| `nvidia_nim` | `openai_compat` | `trial_credit` / paid available | `chat`, `summarize`, `smart_reply`, `translation`, `coding` | `MOCK_TESTED_ONLY` (not live tested) |
| `cerebras` | `openai_compat` | `free_tier` / paid available | `chat`, `summarize`, `smart_reply`, `translation` | `MOCK_TESTED_ONLY` (not live tested) |
| `huggingface` | `openai_compat` | `free_tier` / paid available | `chat`, `summarize`, `smart_reply`, `translation`, `coding` | `MOCK_TESTED_ONLY` (not live tested) |
| `cloudflare_ai` | `cloudflare_ai` | `free_tier` (daily neurons) / paid available | `chat`, `summarize`, `smart_reply`, `translation`, `embedding` (`@cf/baai/bge-m3`) | `MOCK_TESTED_ONLY` (not live tested) |
| `ollama` | `ollama` | `local_free` (loopback only) | `chat`, `summarize`, `smart_reply`, `translation`, `coding` | `MOCK_TESTED_ONLY` (not live tested) |
| `local_openai` | `openai_compat` | `local_free` (loopback only) | `chat`, `summarize`, `smart_reply`, `translation`, `coding` | `MOCK_TESTED_ONLY` (not live tested) |
| `custom_openai` | `openai_compat` | `unknown` (public HTTPS only) | General text only unless model explicitly verified | `MOCK_TESTED_ONLY` (not live tested) |

## 6 Specialized Capability Adapters (`bot-core/aiSpecialized.ts`)
| Capability | Feature Key | Implemented Providers | Limits | Status |
| --- | --- | --- | --- | --- |
| `vision` | `media_understanding` | Gemini Interactions (`image` block), OpenAI-compat (`image_url`) | 6 MB max; JPEG/PNG/WEBP/GIF | `MOCK_TESTED_ONLY` |
| `audio_transcription` | `audio_transcription` | Gemini 3.5 Transcribe (`v1beta`), Groq Whisper (`multipart/form-data`) | 10 MB max (HTTP JSON cap ~7.8 MB b64) | `MOCK_TESTED_ONLY` |
| `tts` | `audio_generation` | Gemini 3.8 Flash Lite TTS (`v1beta`, `response_format: { type: 'audio' }`) | 4000 chars max | `MOCK_TESTED_ONLY` |
| `document` | `document_analysis` | Gemini Interactions (`document` block / text content) | 6 MB max; PDF/TXT/MD/CSV | `MOCK_TESTED_ONLY` |
| `embedding` | `semantic_search` | Gemini (`embedContent`), Cohere v2 (`/embed`), Cloudflare (`bge-m3`), OpenAI-compat (`/embeddings`) | 32 texts, 2000 chars each | `MOCK_TESTED_ONLY` |
| `rerank` | `reranking` | Cohere v2 (`/rerank`) | 50 docs, 2000 chars each | `MOCK_TESTED_ONLY` |

Text-only `POST /api/accounts/:id/ai/generate` continues to fail closed with `CAPABILITY_MISMATCH` and directs callers to `POST /api/accounts/:id/ai/specialized/:capability`.
