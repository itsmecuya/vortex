# WA AGENT — Media Engine Acceptance Report

**Date:** 2026-12-25  
**Product:** WA AGENT (`itsmecuya/vortex`)  
**Android Application ID:** `wa.agent.cuya`  
**Version:** `1.0.0` (`versionCode = 1`)  
**Developer:** `@ITSME.CUYA - SURYA ALFARIZKY`

## 1. Recovery Baseline & Preserved Work

- Imported repository migrated to npm (`bun.lock` removed) and verified on Node.js `v22.24.0` (`node:sqlite`, `ffmpeg`, `ffprobe`, `magick`, `yt-dlp` all available).
- Existing `.git` metadata is absent in this container workspace (`not a git repository`).
- Live SQLite database (`data/vortex.sqlite`, migrations `[1..9]`, account `s1-3e24d1`, `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`) and `data/.master.key` were strictly preserved and never modified destructively.
- `.play` implementation and `.dl` TikTok video path were preserved without behavioral regression.
- Zero direct `node:child_process` imports exist outside `bot-core/mediaExecEngine.ts` (100% shared execution engine coverage including `soundSticker.ts` and `dependencyHealth.ts`).

## 2. Root Causes Identified & Fixed

1. **Short TikTok URLs (`vt.tiktok.com` / `vm.tiktok.com` / `/t/...`) bypassing `/photo/` detection (`bot-core/mediaPipeline.ts`, `bot-core/plugins/mediaPlugins.ts`):**
   - *Root cause:* `resolveMediaSourceType` only checked the raw input URL, so `https://vt.tiktok.com/ZStdSuNj3/` returned `type: 'UNKNOWN'` and fell through to `yt-dlp`, which resolved `/photo/...` and failed with `Unsupported URL`.
   - *Fix:* Added SSRF-checked `resolveCanonicalRedirectUrl()` (manual redirect following, max 5 hops, cancels body immediately, zero cookies/bypass) invoked in both `.dl` and `.s+a` before routing.
   - *TikTok Photo Mode:* Added `SIGI_STATE` (`ItemModule`) and `displayImage.urlList` fallbacks in `parseTikTokPhotoHtml()` while preserving exact slide order and never invoking FFmpeg audio/video on photos.

2. **Instagram Carousel nested JSON truncation & mixed photo+video handling (`bot-core/mediaPipeline.ts`, `bot-core/plugins/mediaPlugins.ts`):**
   - *Root cause:* Non-greedy regex `/"edge_sidecar_to_children"...(\[[\s\S]*?\])/` truncated at the first nested `]` (e.g., `display_resources` or caption arrays). In addition, `.dl` filtered out video slides in carousels and silently dropped invalid `img_index=0` / `>50` values.
   - *Fix:* Replaced regex extraction with balanced JSON bracket parser (`extractBalancedJsonValue` / `findJsonArrayAfterKey`), added `carousel_media` support, preserved invalid `img_index` flags for honest `INDEX_OUT_OF_RANGE` errors, added streaming disk download `fetchValidatedMediaToFile()` (no unlimited RAM buffering) for video slides in mixed carousels, and enforced `sendRes.confirmed === false` checks so unconfirmed deliveries never fake success.

3. **Instagram Reel MP4 playback hardening (`bot-core/mediaPipeline.ts`):**
   - *Root cause:* `ensurePlayableWhatsAppMp4()` did not check even pixel dimensions, audio channel count, or H.264 profile/level, nor did it verify output codec/pixel format/`moov` faststart after FFmpeg processing.
   - *Fix:* Extended `probeMediaFile()` with `videoProfile`, `audioSampleRate`, and `audioChannels`; enforced even dimensions on remux decisions; added `-vf scale=trunc(iw/2)*2:trunc(ih/2)*2 -profile:v main -level 4.0` and `-ar 44100 -ac 2` on transcode; and re-verified output `h264`, `yuv420p`, `aac`, positive duration, and `hasMp4FastStart()` before returning `ok: true`.

4. **`.s+a` URL & local hardening + per-account temp isolation (`bot-core/soundSticker.ts`, `bot-core/mediaEngine.ts`, `bot-core/plugins/mediaPlugins.ts`):**
   - *Root cause:* `soundSticker.ts` wrote temp files directly to shared `os.tmpdir()` with `vortex-*` prefixes; `.s+a` relied solely on `mimeType` for extension detection and did not catch/report `sendSoundSticker` delivery failures or verify output WebP/OggS signatures.
   - *Fix:* Isolated `soundSticker.ts` temp files under `wa-agent-media/<accountId>/`, changed `MediaEngine` default temp root to `wa-agent-media`, validated `OggS` magic bytes on extracted audio and `image/webp` signature on generated stickers, rejected empty source buffers, used `detectMediaSignature()` for extension detection, and wrapped `sendSoundSticker` with explicit `[SEND]` error reporting. Tightened dead relay ack check in `soundSticker.ts`.

5. **YouTube authentication / bot-verification classification (`bot-core/plugins/ytdlpHelper.ts`):**
   - Broadened `BOT_VERIFICATION` / `LOGIN_REQUIRED` patterns (`bot check`, `please sign in`) strictly ahead of `FFMPEG_ERROR`. Zero login/CAPTCHA/protection bypasses added; `cookiesPath` remains `null` for YouTube in `.dl`.

## 3. Feature Status & Test Evidence

| Feature | Status | Evidence Type |
| --- | --- | --- |
| `.play` | **PASS (Preserved)** | Existing suite + no changes made to `.play` handler |
| `.dl` TikTok video | **PASS (Preserved)** | Routing preserved; `tiktok:mobile-ua` test PASS |
| `.dl` TikTok photo/carousel (incl. `vt.tiktok.com` short URL) | **PASS (Local/Mock)** | Redirect resolution, SSRF block, `__UNIVERSAL_DATA_FOR_REHYDRATION__` + `SIGI_STATE` parsing, signature validation, no FFmpeg invoked |
| `.dl` Instagram photo/carousel (`?img_index=N` & mixed) | **PASS (Local/Mock)** | Balanced JSON nested-bracket test, `carousel_media` test, `img_index=0/99` error test, streaming disk download + signature rejection |
| `.dl` Instagram Reel (MP4 compatibility) | **PASS (Local FFmpeg/FFprobe)** | Synthetic non-faststart MP4 remuxed & WebM VP8/Vorbis transcoded to H.264 `yuv420p` AAC faststart MP4; corrupt bytes rejected |
| `.s+a` reply / caption / TikTok URL / IG Reel URL | **PASS (Local FFmpeg/FFprobe + Mock)** | Real synthetic WebP + OggS Opus extraction verified, silent video fallback verified, empty buffer rejected, `sendSoundSticker` error reported, short TikTok `/photo/` rejected |
| YouTube bot verification (`LOGIN_REQUIRED`) | **PASS (Unit)** | Classified as `BOT_VERIFICATION`/`LOGIN_REQUIRED`, never `FFMPEG_ERROR`, `isRetryableYtDlpError === false` |
| Shared `mediaExecEngine` audit | **PASS** | `grep` confirms `node:child_process` imported only in `bot-core/mediaExecEngine.ts` |
| Temp isolation & cleanup | **PASS (Local)** | `wa-agent-media/<accountId>/` verified zero leaked `wa-ss-*`/`wa-wf-*` files |
| Live external downloads (TikTok/IG/YouTube) | **NOT VERIFIED** | Requires live upstream network access without CAPTCHA/login walls |
| Live WhatsApp sends | **NOT VERIFIED** | Intentionally not sent without Owner approval |

## 4. Verification Results

- **`npm test`:** `161/161` tests passed (`0` fail, `0` skipped, `3` suites).
- **`tsc --noEmit` (`lint_applet`):** Clean (0 errors — also fixed missing `senderDigits` in `mediaPipelineRepair.test.ts`).
- **`vite build` (`compile_applet`):** Clean production bundle.
- **SQLite integrity check:** `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`, migrations `[1..9]`.
- **Remaining external blockers:** Live upstream TikTok/Instagram login/CAPTCHA walls and live YouTube bot verification cannot and will not be bypassed. Live WhatsApp E2E delivery testing requires Owner approval on a paired session.
