# WA AGENT — Resume Instructions

Use this guide to resume **WA AGENT** (`wa.agent.cuya`, `versionName = 1.0.0`, `versionCode = 1`, repository `itsmecuya/vortex`, branch `main`) from the latest verified checkpoint.

## Verified Baseline

- **Repository / Branch:** `https://github.com/itsmecuya/vortex` (`main`)
- **Commit SHA (`VERIFIED`):** `8c4397128e180988cc1aae8160e7178533be9fef`
- **Manifest SHA-256:** `7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922` (exact 8 channels)
- **Ed25519 Signing:** `NOT_PROVISIONED` (`CHANNEL_INTEGRITY_SHA256_ONLY`)
- **APK Status:** `BLOCKED` (container) / `PENDING` (GitHub Actions)

## Copy-Paste Master Resume Instruction

```text
MASTER RESUME INSTRUCTION — WA AGENT (wa.agent.cuya v1.0.0)

Continue WA AGENT from the persisted checkpoint on disk.
Repository: https://github.com/itsmecuya/vortex
Branch: main
Verified baseline commit SHA: 8c4397128e180988cc1aae8160e7178533be9fef

First read these exact files:
1. docs/PROJECT_CHECKPOINT.json
2. docs/PROJECT_COMPLETION_STATUS.md
3. docs/WINDOWS_OFFLINE_SIGNER_GUIDE.md
4. docs/FINAL_RELEASE_CHECKLIST.md
5. docs/PROJECT_HANDOFF.md

Verified state at checkpoint wa-agent-v1.0.0-offline-signer-ready-2026-12-26:
- GitHub main baseline verified at commit 8c4397128e180988cc1aae8160e7178533be9fef.
- Single shared core bot-core/ (browser dashboard localhost:3000; Android WebView localhost:4822).
- Single Android identity: BOTH Debug and Release use applicationId "wa.agent.cuya" (no .debug suffix).
- Exact 8 canonical ASCII-sorted @newsletter JIDs (120363413806503179@newsletter excluded).
- Manifest SHA-256: 7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922.
- Ed25519 signing: NOT_PROVISIONED (CHANNEL_INTEGRITY_SHA256_ONLY, UNSIGNED marker intact).
- Windows Offline Signer source audited & hardened at tools/offline-signer/ with visual zero-terminal guide.
- APK status: BLOCKED in container / PENDING GitHub Actions after offline signing.

Strict boundaries (unless explicitly overridden by user):
- NO git commit, git push, GitHub Actions dispatch, or APK publishing.
- NO WhatsApp messages, newsletterFollow/newsletterUnfollow, logout/re-pair, or DB/session resets.
- NO production Ed25519 private key generation inside cloud environments and NO fake signatures.
- NEVER modify Dino_MD_V2 or delete user data / bun.lock / data/vortex.sqlite.
- NEVER ask for private keys or passphrases.
```
