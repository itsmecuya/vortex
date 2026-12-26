# WA AGENT — Resume Instructions

Use this guide to resume **WA AGENT** (`wa.agent.cuya`, `versionName = 1.0.0`, `versionCode = 1`, target `itsmecuya/vortex` branch `main`) cleanly from disk without losing verified context or violating security boundaries.

## Step 1: Verify Baseline Locally

1. Read `docs/PROJECT_CHECKPOINT.json` and `docs/PROJECT_COMPLETION_STATUS.md`.
2. Confirm manifest SHA-256 and anchors:
   ```bash
   node scripts/channel-signing.mjs check-anchors
   ```
   Expected: `7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922` (`CHANNEL_INTEGRITY_SHA256_ONLY`).
3. Run tests and type checks:
   ```bash
   npm run lint
   npm test
   npm run build
   ```

## Step 2: Copy-Paste Master Resume Instruction

```text
MASTER RESUME INSTRUCTION — WA AGENT (wa.agent.cuya v1.0.0)

Continue WA AGENT from the persisted checkpoint on disk. Target repository: https://github.com/itsmecuya/vortex (branch: main). Do NOT rebuild from scratch and do NOT fabricate commit SHAs, test results, APK builds, or live WhatsApp checks.

First read these exact files:
1. docs/PROJECT_CHECKPOINT.json
2. docs/PROJECT_COMPLETION_STATUS.md
3. docs/FINAL_RELEASE_CHECKLIST.md
4. docs/PROJECT_HANDOFF.md
5. docs/CHANNEL_SECURITY.md

Verified baseline at checkpoint wa-agent-v1.0.0-audit-reconciled-2026-12-26:
- Shared core: bot-core/ (browser dashboard localhost:3000; Android WebView localhost:4822).
- Android identity: BOTH Debug and Release use applicationId "wa.agent.cuya" (applicationIdSuffix ".debug" removed to avoid duplicate apps and port 4822 conflicts). versionName=1.0.0, versionCode=1, minSdk=26, targetSdk=36, arm64-v8a, useLegacyPackaging=false.
- Manifest: exact 8 canonical ASCII-sorted @newsletter JIDs (120363413806503179@newsletter removed as SERVER_CONFIRMED_NON_EXISTING).
- Manifest SHA-256: 7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922
- Integrity: CHANNEL_INTEGRITY_SHA256_ONLY (signingStatus: NOT_PROVISIONED, UNSIGNED marker and requireSignature intact).
- Privacy: readReceiptPolicy=never, zero readMessages()/sendReceipt()/sendReceipts() calls, autoLikeStatus=false, autoDownloadStatus=true.
- .gitignore hardened for data/, *.sqlite*, *.key, *.pem, *.jks, *.keystore, *.dpapi, *.vault.dpapi, Android Gradle caches, and .NET build outputs.
- Windows Offline Signer source complete at tools/offline-signer/WaAgentOfflineSigner/ (DPAPI CurrentUser, 8 channels, public-only export).
- .github/workflows/build-apk.yml validates both Debug and Release APKs with scripts/validate-apk.mjs and generates .sha256 checksums.

Strict boundaries (unless explicitly overridden by user):
- NO git commit, git push, GitHub Actions dispatch, or APK publishing.
- NO WhatsApp messages, newsletterFollow/newsletterUnfollow, logout/re-pair, or DB/session resets.
- NO production Ed25519 private key generation inside cloud environments and NO fake signatures.
- NEVER modify Dino_MD_V2 or delete user data / bun.lock / data/vortex.sqlite.
- Use strictly PASS / BLOCKED / NOT_TESTED / PENDING statuses with no misleading percentage claims.

Verify current workspace state first, then assist ONLY with remaining unblocked tasks or guide the user through offline Ed25519 signing, GitHub Actions APK build, live read-only 6388546374527196 check, and physical device QA (Redmi Note 8 Pro Android 13, Xiaomi 14). Update docs/PROJECT_CHECKPOINT.json and docs/PROJECT_COMPLETION_STATUS.md before finishing.
```
