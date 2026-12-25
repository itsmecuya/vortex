# Vortex Core — Standalone Android & Desktop WhatsApp Bot

Vortex Core is a dual-mode WhatsApp bot sharing a single TypeScript core (`bot-core/`):

- **Desktop runtime** (`npm install && npm start`) using Node.js 22 with built-in `node:sqlite`.
- **Standalone Android project** (`android/`, API 36 / `arm64-v8a`) embedding Node.js via **Javet Node Android** and a `dataSync` Foreground Service, built via GitHub Actions (`.github/workflows/build-apk.yml`).

> **Disclaimer**: `@whiskeysockets/baileys` is an unofficial WhatsApp Web client library. Use responsibly and understand that automated clients carry account suspension and protocol-compatibility risks.

## Quick Start (Desktop)

1. Install Node.js **22+** (built-in `node:sqlite` required).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env` if you want optional Gemini AI (`GEMINI_API_KEY`) or API token auth (`VORTEX_API_TOKEN`).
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

- **Shared Core (`bot-core/`)**: `@whiskeysockets/baileys`, fault-isolated `PluginEngine`, command parser, `MediaEngine` (safe `execFile`, never `shell: true`), SQLite persistence (`WAL`, deduplication, pagination).
- **Multi-Account Isolation**: Separate `data/accounts/<id>/auth/`, media storage, config, plugin toggles, and read-receipt policy per account with dynamic host capacity estimation.
- **Studio Inbox**: Real persisted WhatsApp chats (no mock/sample chats in production), media viewer/player, quoted replies, search, filters, and live composer.
- **Read Receipt Governance** (adapted from developer-owned `itsmecuya/wa-agent`): Strict separation of `receivedAt`, `persistedAt`, `viewedInInboxAt`, and `receiptSentAt`. Default policy is `never`. Opening a chat in Studio Inbox **never** calls `sock.readMessages()`.
- **Security**: `SecretVault` (AES-256-GCM), Android Keystore wrapper, redacted logs, SSRF validation, strict path confinement, optional bearer token auth (`VORTEX_API_TOKEN`).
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
