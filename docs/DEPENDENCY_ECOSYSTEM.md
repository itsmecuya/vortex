# WA AGENT — Dependency Ecosystem & Canvas Audit

**Audit Date:** 2026-12-25  
**Product:** WA AGENT (`itsmecuya/vortex`, `wa.agent.cuya`, v1.0.0)  
**Target Runtimes:** Node.js `v22.24.0` (Linux x64 dev/server) & Android `arm64-v8a` (Javet embedded Node runtime)

## 1. Classification Legend

- `REQUIRED` — Installed and actively used by core app/runtime.
- `OPTIONAL` — Installed or pluggable only when a specific workflow requires it.
- `FUTURE-READY` — Recommended candidate for future plugin expansion (not installed to avoid bloat).
- `EXTERNAL_BINARY` — System CLI binary invoked safely via `execFile` (no shell interpolation).
- `ANDROID_NATIVE` — Must be staged as ARM64 native binary / JNI lib or replaced with Web/JS alternative.

## 2. Installed Runtime Dependencies (`package.json`)

| Package | Version | License | Class | Linux x64 | Android ARM64 | Role & Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `@google/genai` | `^2.4.0` | Apache-2.0 | `REQUIRED` | Yes | Yes (JS) | Official Gemini Interactions API SDK |
| `@whiskeysockets/baileys` | `^7.3.0` | MIT | `REQUIRED` | Yes | Yes (JS) | WhatsApp Web multi-device protocol |
| `express` | `^4.21.2` | MIT | `REQUIRED` | Yes | Yes (JS) | Local API server & static UI host |
| `zod` | `^4.6.7` | MIT | `REQUIRED` | Yes | Yes (JS) | Strict request schema validation |
| `dotenv` | `^17.2.3` | BSD-2-Clause | `REQUIRED` | Yes | Yes (JS) | Env variable loading |
| `pino` | `^10.4.0` | MIT | `REQUIRED` | Yes | Yes (JS) | Baileys structured logger (redacted) |
| `qrcode` | `^1.5.4` | MIT | `REQUIRED` | Yes | Yes (JS) | QR pairing data URL generation |
| `jszip` | `^3.10.2` | MIT/GPL-3.0 (dual) | `REQUIRED` | Yes | Yes (JS) | Pure-JS ZIP/OOXML (`xlsx`, `pptx`, archive validation) |
| `node-webpmux` | `^3.2.1` | MIT | `REQUIRED` | Yes | Yes (JS) | Sticker WebP EXIF pack metadata |
| `yt-search` | `^2.13.1` | MIT | `REQUIRED` | Yes | Yes (JS) | Pure-JS YouTube search metadata |
| `pdf-lib` | `^1.17.1` | MIT | `REQUIRED` | Yes | Yes (JS) | Pure-JS PDF generation (zero native deps) |
| `docx` | `^9.21.0` | MIT | `REQUIRED` | Yes | Yes (JS) | Pure-JS DOCX generation (zero native deps) |
| `react` / `react-dom` | `^19.0.1` | MIT | `REQUIRED` | Build | WebView | Dashboard & AI Studio UI |
| `lucide-react` | `^0.546.0` | ISC | `REQUIRED` | Build | WebView | Consistent minimal UI icons |
| `@tailwindcss/vite` / `tailwindcss` | `^4.3.3` | MIT | `REQUIRED` | Build | WebView | CSS variables & 7-theme design system |
| `vite` | `^8.3.0` | MIT | `REQUIRED` | Build | WebView | Frontend build toolchain |

## 3. Native `canvas` Decision (`node-canvas` vs `@napi-rs/canvas` vs Alternatives)

| Option | Native C++/Rust? | Node 22 Linux x64 | Android ARM64 / Javet | Verdict |
| --- | --- | --- | --- | --- |
| `canvas` (`node-canvas`) | Yes (Cairo/Pango/libjpeg/libpng) | Requires native build or prebuild | **FAIL / HIGH RISK** (heavy C libs unavailable in Javet APK) | **DO NOT INSTALL** |
| `@napi-rs/canvas` | Yes (Rust Skia prebuilds) | Works on desktop | **HIGH RISK** (+40–60 MB binary bloat, missing official Javet ARM64 packaging) | **DO NOT INSTALL** |
| HTML `<canvas>` / `OffscreenCanvas` | No (built into Chromium/WebView) | Browser/Preview | Built into Android System WebView | **RECOMMENDED for UI rendering & client image manipulation** |
| `pdf-lib` + `docx` + `jszip` | No (pure JS) | Full | Full | **INSTALLED & ACTIVE for Document Studio** |
| `ffmpeg` + `magick` | External binary | Optional CLI | Stage ARM64 `libffmpeg.so` in `jniLibs/` | **OPTIONAL / EXTERNAL_BINARY** |

**Decision:** Keep server runtime 100% pure-JS for document and media metadata tasks. Do **not** add `node-canvas` or `@napi-rs/canvas`.

## 4. 30-Category Dependency Ecosystem Matrix

| # | Category | Current Choice / Candidate | Class | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| 1 | WhatsApp Protocol | `@whiskeysockets/baileys` | `REQUIRED` | Installed | Multi-device session, no browser needed |
| 2 | Database | `node:sqlite` (Node 22 built-in) | `REQUIRED` | Built-in | Zero native npm module, WAL mode |
| 3 | Encryption / Vault | `node:crypto` (AES-256-GCM) | `REQUIRED` | Built-in | Android Keystore wraps master key |
| 4 | Schema Validation | `zod` | `REQUIRED` | Installed | Strict API body validation |
| 5 | Web Server | `express` | `REQUIRED` | Installed | Local-only loopback binding |
| 6 | Frontend UI | `react` 19 + `tailwindcss` 4 | `REQUIRED` | Installed | 7-theme design system |
| 7 | Icons | `lucide-react` | `REQUIRED` | Installed | Minimal crisp icons |
| 8 | Logging | `pino` + custom `RedactedLogger` | `REQUIRED` | Installed | Redacts keys/tokens/session strings |
| 9 | QR Generation | `qrcode` | `REQUIRED` | Installed | Pure JS PNG/dataURL output |
| 10 | Official Gemini SDK | `@google/genai` | `REQUIRED` | Installed | Interactions API (`gemini-helium`, etc.) |
| 11 | Multi-Provider HTTP | `safeProviderFetch` (`node` native) | `REQUIRED` | Built-in | Redirect-blocking + SSRF guard |
| 12 | PDF Generation | `pdf-lib` | `REQUIRED` | Installed | Pure JS A4 PDFs with page footers |
| 13 | DOCX Generation | `docx` | `REQUIRED` | Installed | Pure JS WordprocessingML |
| 14 | XLSX Generation | `jszip` (OOXML builder) | `REQUIRED` | Installed | XML-escaped + formula neutralized |
| 15 | PPTX Generation | `jszip` (OOXML builder) | `REQUIRED` | Installed | 16:9 PresentationML decks |
| 16 | CSV / MD / TXT | Built-in pure JS | `REQUIRED` | Built-in | RFC 4180 + CWE-1236 neutralization |
| 17 | PDF Text Parsing | `pdf-parse` / `unpdf` | `FUTURE-READY` | Not installed | Add when offline local PDF extraction is requested |
| 18 | Image Manipulation (Server) | `magick` / `sharp` | `OPTIONAL` / `EXTERNAL_BINARY` | Optional | Avoid `sharp` native build in Android APK |
| 19 | Image Rendering (UI) | Browser `<canvas>` / `OffscreenCanvas` | `REQUIRED` | Built-in | Zero bundle weight |
| 20 | Video/Audio Transcoding | `ffmpeg` + `ffprobe` | `EXTERNAL_BINARY` / `ANDROID_NATIVE` | Optional | Checked dynamically by `dependencyHealth.ts` |
| 21 | Sticker EXIF Metadata | `node-webpmux` | `REQUIRED` | Installed | Pure JS WebP chunks |
| 22 | Media Search | `yt-search` | `REQUIRED` | Installed | Metadata search without binary |
| 23 | Media Downloader | `yt-dlp` | `EXTERNAL_BINARY` | Optional | Invoked strictly with `execFile` |
| 24 | TTS / STT Cloud | Gemini / Groq / Cohere / OpenAI-compat | `OPTIONAL` | Adapter-ready | Mock-tested; requires user API key |
| 25 | Offline Local TTS/STT | `whisper.cpp` / `piper` | `FUTURE-READY` | Not installed | Heavy native ARM64 weights |
| 26 | Embeddings / Rerank | Gemini / Cohere / Cloudflare Workers AI | `OPTIONAL` | Adapter-ready | Pure HTTP JSON adapters |
| 27 | Vector Database | SQLite cosine helper / `sqlite-vec` | `FUTURE-READY` | Not installed | Keep pure-JS cosine until corpus >50k chunks |
| 28 | Charts / Data Viz | CSS bars / SVG / `recharts` | `FUTURE-READY` | CSS/SVG built-in | Avoid heavy chart bundle until needed |
| 29 | Background Scheduling | Built-in Node timers + SQLite | `REQUIRED` | Built-in | Android `BootReceiver` + foreground service |
| 30 | Native Testing | `node:test` + `tsx` | `REQUIRED` (dev) | Built-in | Zero external test framework bloat |

## 5. Android Bundling Note

`scripts/fetch-android-binaries.sh` now lists `--external:pdf-lib` and `--external:docx` alongside the existing externals. Production APK packaging (outside this environment, which lacks Java/Gradle/Android SDK) must also stage the corresponding `node_modules/` entries into `bot-runtime/node_modules/` so Javet resolves them at runtime.
