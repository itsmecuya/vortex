# WA AGENT — Resume Instructions

If work is interrupted (usage limit, new session, or different machine), follow this guide to resume cleanly from the exact checkpoint without repeating finished work or violating security boundaries.

## Step 1: Verify Checkpoint Integrity

Read `docs/PROJECT_CHECKPOINT.json` and confirm:
- `currentManifestHash` matches `node scripts/channel-signing.mjs digest` (`7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922`)
- `node scripts/channel-signing.mjs check-anchors` passes
- `npm test` passes with zero failures

## Step 2: Copy-Paste Master Resume Instruction

Paste the block below verbatim into a new AI coding session:

```text
MASTER RESUME INSTRUCTION — WA AGENT (wa.agent.cuya v1.0.0)

Continue WA AGENT from the persisted checkpoint on disk. Do NOT rebuild from scratch and do NOT trust prior chat summaries without verifying actual files.

First read these exact files:
1. docs/PROJECT_CHECKPOINT.json
2. docs/PROJECT_COMPLETION_STATUS.md
3. docs/FINAL_RELEASE_CHECKLIST.md
4. docs/PROJECT_HANDOFF.md
5. docs/CHANNEL_SECURITY.md

Verified baseline at checkpoint wa-agent-v1.0.0-pre-signing-2026-12-26:
- Shared core: bot-core/ (single source of truth for Linux, Windows, Termux, localhost browser dashboard, and Android APK).
- Manifest: 8 canonical ASCII-sorted @newsletter JIDs (removed 120363413806503179@newsletter as SERVER_CONFIRMED_NON_EXISTING).
- Manifest SHA-256: 7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922
- Integrity status: CHANNEL_INTEGRITY_SHA256_ONLY (signingStatus: NOT_PROVISIONED).
- Defaults: autoLikeStatus=false, autoDownloadStatus=true, readReceiptPolicy=never.
- Windows Offline Signer source completed at tools/offline-signer/WaAgentOfflineSigner/ (DPAPI CurrentUser, 8 channels, public-only export).
- .github/workflows/build-apk.yml validates both Debug and Release APKs with scripts/validate-apk.mjs and generates .sha256 checksums.

Strict boundaries (DO NOT violate unless explicitly authorized by the user):
- NO git commit, git push, GitHub Release, or GitHub Actions dispatch.
- NO WhatsApp messages, newsletterFollow/newsletterUnfollow, logout/re-pair, or DB/session resets.
- NO production Ed25519 private key generation inside cloud environments and NO fake signatures.
- NEVER claim APK build, .NET WPF build, physical device test, or live WhatsApp verification as PASS without real execution evidence.
- Preserve bun.lock and data/vortex.sqlite.

Inspect the current state, verify check-anchors and npm test if needed, then proceed ONLY with the remaining unblocked tasks (or assist the user through offline Ed25519 signing, GitHub Actions APK build verification, live read-only QueryId 6388546374527196 validation, and physical device QA on Redmi Note 8 Pro Android 13 and Xiaomi 14). Update docs/PROJECT_CHECKPOINT.json and docs/PROJECT_COMPLETION_STATUS.md before finishing.
```
