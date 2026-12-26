# WA AGENT — Multimodal AI & 13-Provider Capability Matrix

**Updated:** 2026-12-25  
**Source of Truth:** `bot-core/aiCatalog.ts` (`AI_PROVIDER_CAPABILITY_MATRIX`)

## 1. Status Definitions

- `IMPLEMENTED_AND_LIVE_TESTED` — Verified against a live external API response with a real user key. *(Zero external providers have been live-tested in this environment because no API keys are stored here.)*
- `IMPLEMENTED_NOT_LIVE_TESTED` — Adapter code implemented and wired end-to-end; awaiting user API key for live testing.
- `MOCK_TESTED_ONLY` — Adapter code verified against automated deterministic mock HTTP / SDK tests.
- `PROVIDER_UNSUPPORTED` — Provider does not expose this capability via the configured adapter.
- `NOT_IMPLEMENTED` — Reserved/planned; not wired yet.
- `UNKNOWN` — Depends on the user's selected model or upstream endpoint.

## 2. Billing & Safety Policy

- **Default routing mode:** `FREE_ONLY`
- **Silent paid fallback:** **Disabled** (`autoPaidFallback = false`).
- **Gemini image models** (`gemini-3.1-flash-lite-image`, `gemini-nano-banana-3`) are strictly classified as `tier: 'paid'` and return `PAID_BLOCKED` under `FREE_ONLY` until the user explicitly enables paid providers.
- **Output isolation:** Generated images and documents are saved exclusively to `<dataDir>/ai-media/<accountId>/` (`AiMediaStore`), strictly separated from WhatsApp chats and archived media.
- **Draft-only invariant:** Every AI response and generated artifact returns `draftOnly: true` and `requiresExplicitSendApproval: true`. WA AGENT never auto-sends generated outputs over WhatsApp.

## 3. Document Studio (Pure-JS, Zero Native Dependencies)

Implemented in `bot-core/documentGenerator.ts` with post-generation structural validation (`validateGeneratedDocument`):

| Format | Engine | Validation | Security |
| --- | --- | --- | --- |
| `pdf` | `pdf-lib` | `%PDF-` header check | WinAnsi text sanitization |
| `docx` | `docx` | ZIP signature + `word/document.xml` + `[Content_Types].xml` | OOXML safe text runs |
| `xlsx` | `jszip` OOXML | ZIP signature + `xl/worksheets/sheet1.xml` + `[Content_Types].xml` | XML escaping + CWE-1236 formula neutralization |
| `pptx` | `jszip` OOXML | ZIP signature + `ppt/presentation.xml` + `[Content_Types].xml` | XML escaping (16:9 deck) |
| `csv` | Pure JS (RFC 4180) | Non-empty UTF-8 check | CWE-1236 formula neutralization |
| `md` | Pure JS | Non-empty UTF-8 check | UTF-8 safe output |
| `txt` | Pure JS | Non-empty UTF-8 check | UTF-8 safe output |

## 4. Image Generation & Editing Adapters

Implemented in `bot-core/aiMultimodal.ts` (`AiMultimodalService`):

- **Google Gemini** (`gemini-3.1-flash-lite-image`, `gemini-nano-banana-3`): Uses modern `@google/genai` `interactions.create` with `response_format: { type: 'image', aspect_ratio, image_size? }` and `store: false`. Strictly `tier: 'paid'` — blocked under `FREE_ONLY`.
- **Cloudflare Workers AI** (`@cf/black-forest-labs/flux-1-schnell`): Free-tier catalog entry invoking `/run/<model>` via `safeProviderFetch` (SSRF + redirect guard).
- **OpenAI-Compatible endpoints**: `/images/generations` JSON adapter for user-supplied endpoints (public HTTPS required, except loopback when `allowLocal: true`). Image editing returns `PROVIDER_UNSUPPORTED` honestly on generic JSON endpoints.

## 5. 13-Provider Summary

All 13 catalog providers are registered in `AI_PROVIDER_CAPABILITY_MATRIX`: `gemini`, `groq`, `openrouter`, `mistral`, `cohere`, `sambanova`, `nvidia_nim`, `cerebras`, `huggingface`, `cloudflare_ai`, `ollama`, `local_openai`, `custom_openai`. Query live matrix JSON via `GET /api/accounts/:id/ai/capability-matrix` or view the **Capability Matrix** tab inside **AI Studio**.
