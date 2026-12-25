# WA AGENT — Standalone Android & Desktop WhatsApp Automation

**WA AGENT** (`wa.agent.cuya`, v1.0.0) by **@ITSME.CUYA - SURYA ALFARIZKY** is a dual-mode WhatsApp automation platform sharing a single TypeScript core (`bot-core/`):

- **Desktop & Web Dashboard** (`npm install && npm start`) using Node.js 22 with built-in `node:sqlite`.
- **Standalone Android project** (`android/`, API 36 / `arm64-v8a`) embedding Node.js via **Javet Node Android** and a `dataSync` Foreground Service, built via GitHub Actions (`.github/workflows/build-apk.yml`).

> **Disclaimer**: `@whiskeysockets/baileys` is an unofficial WhatsApp Web client library. Use responsibly and understand that automated clients carry account suspension and protocol-compatibility risks.

## Quick Start (Desktop)

1. Install Node.js **22+** (built-in `node:sqlite` required).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env` if you want optional Gemini AI (`GEMINI_API_KEY`). No API access token is required for local use; the server binds to `127.0.0.1` by default.
4. Build the dashboard UI:
   ```bash
   npm run build
   ```
5. Start the server:
   ```bash
   npm start
   ```
6. Open `http://localhost:3000`, create an account in **Accounts**, and link WhatsApp in **Pair & QR**.

For Windows, macOS, and Linux notes: ensure `ffmpeg`, `ffprobe`, and optionally ImageMagick (`magick`/`convert`) and `yt-dlp` are on your `PATH` for full media features. Missing tools report honest errors instead of failing silently.

## Key Features

- **Shared Core (`bot-core/`)**: `@whiskeysockets/baileys`, fault-isolated `PluginEngine`, command parser, `MediaEngine` (safe `execFile`, never `shell: true`), SQLite persistence (`WAL`, additive migrations v1–v3, deduplication, pagination).
- **Multi-Account Isolation**: Separate `data/accounts/<id>/auth/`, media storage, statuses, config, plugin toggles, access lists, and read-receipt policy per account with dynamic host capacity estimation.
- **Automation Center & Protection**: Auto Like Status (default ON, `❤️`), Auto Download Status, centralized Whitelist/Blacklist precedence, Anti-Delete/Anti-Edit recovered copies, opt-in Auto Forward Private Chat, Contact & History Sync, Media Filters & Unlimited Mode, Story/Status HD publisher, and Official Channel Follow policy (`0/9` awaiting verified source `@newsletter` JIDs).
- **Studio Inbox**: Real persisted WhatsApp chats (no mock/sample chats in production), media viewer/player, quoted replies, search, filters, and live composer.
- **Read Receipt Governance**: Strict separation of `receivedAt`, `persistedAt`, `viewedInInboxAt`, and `receiptSentAt`. Default policy is `never`. Opening a chat in Studio Inbox **never** calls `sock.readMessages()`.
- **Security**: `SecretVault` (AES-256-GCM), Android Keystore wrapper, redacted logs, outbound URL safety validation, strict path confinement, localhost-only default binding, and `Host`/`Origin`/`Sec-Fetch-Site` cross-site protection (unauthenticated public network binding is blocked).
- **Optional AI**: Gemini integration is strictly optional; all core bot commands run with zero API key.

## Scripts

- `npm run dev` — Development server (Express + Vite middleware on port 3000)
- `npm run build` — Production frontend build
- `npm start` — Run server natively on Node.js 22
- `npm run lint` — TypeScript type check (`tsc --noEmit`)
- `npm test` — Run automated test suite
- `npm run validate:apk -- <path>` — Validate APK structure and scan for leaked secrets

## Documentation

- [Android Build Architecture](docs/ANDROID_BUILD.md)
- [GitHub Actions APK Pipeline](docs/GITHUB_ACTIONS.md)
- [Multi-Account & Read Receipt Governance](docs/MULTI_ACCOUNT_AND_RECEIPTS.md)
- [Security Policy](SECURITY.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md)
