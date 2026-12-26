# WA AGENT — Standalone Android & Desktop WhatsApp Automation

**WA AGENT** (`wa.agent.cuya`, `versionName = 1.0.0`, `versionCode = 1`) by **@ITSME.CUYA - SURYA ALFARIZKY** is a cross-platform WhatsApp automation platform powered by a single shared TypeScript core (`bot-core/`).

- **Shared Core (`bot-core/`)**: Baileys 7.3.1, Argo/w:mex read-only compatibility layer, `PluginEngine`, `MediaEngine`, SQLite persistence (`node:sqlite`, WAL, migrations 1–11), multi-account isolation, and strict `readReceiptPolicy: never`.
- **Browser Dashboard / Preview**: Express + React 19 UI bound to `127.0.0.1:3000` by default.
- **Standalone Android APK (`android/`)**: API 26–36 / `arm64-v8a` embedding Node.js via **Javet Node Android**, Google Tink `Ed25519Verify`, Keystore AES-256-GCM vault, and a `dataSync` Foreground Service (built via `.github/workflows/build-apk.yml`).

> **Disclaimer**: `@whiskeysockets/baileys` is an unofficial WhatsApp Web client library. Use responsibly and understand that automated clients carry account suspension and protocol-compatibility risks.

---

## Cross-Platform Setup Guides

All platforms run the exact same `bot-core/` logic.

### 1. Linux

```bash
# Requires Node.js 22+ (built-in node:sqlite)
# Optional media tools: ffmpeg, ffprobe, imagemagick, yt-dlp
npm install
cp .env.example .env   # Optional: add GEMINI_API_KEY only if you want AI features
npm run build
npm start
```

Open `http://127.0.0.1:3000`.

### 2. Windows (PowerShell / CMD)

**PowerShell:**
```powershell
# Requires Node.js 22+ (https://nodejs.org)
npm install
Copy-Item .env.example .env
npm run build
npm start
```

**CMD:**
```cmd
npm install
copy .env.example .env
npm run build
npm start
```

Install `ffmpeg`, `ffprobe`, and optionally ImageMagick (`magick`) / `yt-dlp` on your `PATH` for full media conversion and download commands.

### 3. Android Termux

```bash
pkg update && pkg upgrade -y
pkg install -y nodejs-lts ffmpeg imagemagick python git
npm install
npm run build
npm start
```

Open `http://127.0.0.1:3000` in your phone browser. Keep Termux alive with `termux-wake-lock` if running background automation.

### 4. Browser Dashboard / Preview

```bash
npm run dev
```

Starts Express + Vite middleware on `http://localhost:3000` (binds `127.0.0.1` by default). Create an account in **Accounts**, then link WhatsApp via QR or Pairing Code in **Pair & QR**.

### 5. Android APK (`wa.agent.cuya`)

The Android project (`android/`) uses `compileSdk = 36`, `targetSdk = 36`, `minSdk = 26`, `arm64-v8a`, and `useLegacyPackaging = false` (16 KB page alignment).

- **Cloud CI Build**: Run `.github/workflows/build-apk.yml` manually via `workflow_dispatch` on GitHub Actions (builds Debug APK by default, optional signed Release APK when keystore secrets are configured). Both Debug and Release APKs are validated by `scripts/validate-apk.mjs` and accompanied by `.sha256` checksum files.
- **Asset Staging**: `scripts/fetch-android-binaries.sh` invokes `scripts/stage-android-deps.mjs` and `node scripts/channel-signing.mjs check-anchors` before packaging.
- **Local Pre-Check**:
  ```bash
  node scripts/channel-signing.mjs check-anchors
  npm run validate:apk -- <path-to-apk>
  ```

---

## Key Features & Current Defaults

- **Shared Core (`bot-core/`)**: `@whiskeysockets/baileys`, fault-isolated `PluginEngine`, command parser, `MediaEngine` (safe `execFile`, zero `shell: true`), SQLite persistence (`WAL`, migrations v1–v11, deduplication, pagination).
- **Multi-Account Isolation**: Separate `data/accounts/<id>/auth/`, media storage, statuses, config, plugin toggles, access lists, and read-receipt policy per account.
- **Automation Center & Protection**:
  - `autoLikeStatus`: **`false`** (default OFF; emoji `❤️` when enabled)
  - `autoDownloadStatus`: **`true`** (default ON)
  - `readReceiptPolicy`: **`never`** (opening a chat in Studio Inbox never calls `sock.readMessages()`, `sendReceipt()`, or `sendReceipts()`)
  - Centralized Whitelist/Blacklist precedence, Anti-Delete/Anti-Edit recovered copies, opt-in Auto Forward Private Chat, Contact & History Sync, Media Filters & Unlimited Mode, Story/Status HD publisher.
- **Official Channel Manifest & Integrity**:
  - **8/8 active canonical `@newsletter` channels** (1 `SERVER_CONFIRMED_NON_EXISTING` ID `120363413806503179@newsletter` removed with user approval; zero replacements).
  - Canonical SHA-256: `7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922`.
  - Current integrity status: **`CHANNEL_INTEGRITY_SHA256_ONLY`** (Ed25519 signing **`NOT_PROVISIONED`** — awaiting offline signing using Windows Offline Signer at `tools/offline-signer/` or `scripts/channel-signing.mjs`).
  - Read-only `w:mex` protocol adapter (`bot-core/mexProtocol.ts`) supports Meta Argo binary GraphQL responses for `6563316087068696` (`xwa2_newsletter`) and read-only `6388546374527196` (`xwa2_newsletter_subscribed`) fallback without blind following.
- **Studio Inbox**: Real persisted WhatsApp chats (no mock/sample chats in production), media viewer/player, quoted replies, search, filters, and live composer.
- **Security**: `SecretVault` (AES-256-GCM), Android Keystore wrapper, redacted logs, outbound URL safety validation, strict path confinement, localhost-only default binding, and `Host`/`Origin`/`Sec-Fetch-Site` cross-site protection.
- **Optional AI**: Gemini integration is strictly optional; all core bot commands run with zero API key.

## Scripts

- `npm run dev` — Development server (Express + Vite middleware on port 3000)
- `npm run build` — Production frontend build
- `npm start` — Run server natively on Node.js 22
- `npm run lint` — TypeScript type check (`tsc --noEmit`)
- `npm test` — Run automated test suite
- `npm run validate:apk -- <path>` — Validate APK structure and scan for leaked secrets
- `node scripts/channel-signing.mjs check-anchors` — Verify canonical manifest, SHA-256, backend anchor, and Android anchor

## Documentation

- [Project Completion Status](docs/PROJECT_COMPLETION_STATUS.md)
- [Project Handoff & Device QA](docs/PROJECT_HANDOFF.md)
- [Final Release Checklist](docs/FINAL_RELEASE_CHECKLIST.md)
- [Resume Instructions](docs/RESUME_INSTRUCTIONS.md)
- [Release Notes v1.0.0](docs/RELEASE_NOTES_v1.0.0.md)
- [Channel Security & Manifest Integrity](docs/CHANNEL_SECURITY.md)
- [Windows Offline Security Signer](tools/offline-signer/README.md)
- [Android Build Architecture](docs/ANDROID_BUILD.md)
- [GitHub Actions APK Pipeline](docs/GITHUB_ACTIONS.md)
- [Multi-Account & Read Receipt Governance](docs/MULTI_ACCOUNT_AND_RECEIPTS.md)
- [Security Policy](SECURITY.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md)
