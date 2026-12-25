# Changelog

## 2.0.0 — 2026-12-25
- Added shared `bot-core/` architecture powering both desktop and Android targets.
- Replaced mock/sample inbox workflows with real SQLite-backed **Studio Inbox** (`node:sqlite`, WAL mode, deduplication, pagination, path-confined media streaming).
- Added real **Multi-Account Manager** with isolated auth/media/config/policies and dynamic host capacity estimation.
- Adapted **Read Receipt Governance** from developer-owned `itsmecuya/wa-agent`: strict separation of `receivedAt`, `persistedAt`, `viewedInInboxAt`, and `receiptSentAt`, defaulting to `never`.
- Added real `@whiskeysockets/baileys` socket lifecycle with live QR rendering, pairing code requests, exponential backoff reconnect, and crash-loop protection.
- Added fault-isolated `PluginEngine` and independently re-implemented core, group, media, music, download, and utility plugins.
- Added `SecretVault` (AES-256-GCM), `RedactedLogger`, SSRF checks, path traversal confinement, and optional `VORTEX_API_TOKEN` auth guard.
- Added real `/android/` project (API 36, `arm64-v8a`, Javet Node Android, `dataSync` Foreground Service with `onTimeout`, Android Keystore vault), `scripts/fetch-android-binaries.sh`, `scripts/validate-apk.mjs`, and `.github/workflows/build-apk.yml`.
