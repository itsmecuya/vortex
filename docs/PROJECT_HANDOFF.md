# WA AGENT — Project Handoff & Physical Device QA

This document enables any engineer or AI agent on a fresh session to continue **WA AGENT** (`wa.agent.cuya`, `versionName = 1.0.0`, `versionCode = 1`) accurately from the current state.

## 1. Quick Context Snapshot

- **Target Repository / Branch:** `https://github.com/itsmecuya/vortex` (`main`). Note: this container workspace has no `.git` or GitHub credentials, so live remote commit SHA must be verified directly in GitHub.
- **Single Shared Core:** `bot-core/` powering Linux, Windows PowerShell/CMD, Android Termux, localhost browser dashboard (`127.0.0.1:3000`), and Android APK (`android/`, Javet Node Android, WebView `127.0.0.1:4822`).
- **Single Android Identity:** Both Debug and Release builds use `applicationId = "wa.agent.cuya"` (`applicationIdSuffix = ".debug"` removed so there are no duplicate apps or port `4822` collisions). Switching between Debug-signed and Release-signed APKs requires uninstalling the existing app first.
- **Manifest State:** Exact **8** canonical ASCII-sorted `@newsletter` JIDs in `config/channels.manifest.json` (`120363413806503179@newsletter` removed as `SERVER_CONFIRMED_NON_EXISTING`; zero replacements).
- **Canonical SHA-256:** `7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922`
- **Integrity / Signing:** `CHANNEL_INTEGRITY_SHA256_ONLY` / `NOT_PROVISIONED` (awaiting offline Ed25519 signing).
- **Privacy Defaults:** `autoLikeStatus: false`, `autoDownloadStatus: true`, `readReceiptPolicy: never` (zero executable `readMessages()`, `sendReceipt()`, `sendReceipts()` calls).
- **Database:** `data/vortex.sqlite` (36 tables, migrations `1..11`, `integrity_check = ok`, account `s1-5a3f01` unlinked; ignored by `.gitignore`).

## 2. Files to Read First on Resume

1. `docs/PROJECT_CHECKPOINT.json`
2. `docs/PROJECT_COMPLETION_STATUS.md`
3. `docs/FINAL_RELEASE_CHECKLIST.md`
4. `docs/CHANNEL_SECURITY.md`
5. `tools/offline-signer/README.md`

## 3. Immediate Next Actions (User / Trusted Machine Only)

1. **Sync Local Audit Changes to GitHub (`main`):**
   - Push the updated `android/app/build.gradle.kts`, `.gitignore`, and reconciled `docs/*` files via AI Studio's GitHub panel or local Git client, and record the verified commit SHA from GitHub.
   - Confirm `data/`, `node_modules/`, `dist/`, `*.jks`, `*.keystore`, and `*.dpapi` are NOT committed.
2. **Offline Ed25519 Key Generation & Signing (Outside Repo):**
   - **Windows GUI:** Build `tools/offline-signer/WaAgentOfflineSigner` on Windows 10/11 with .NET 8 SDK (`dotnet publish -c Release -r win-x64 --self-contained false -o ..\publish`), generate DPAPI vault outside the repo (e.g. `D:\SecureKeys\WA-AGENT`), sign `config\channels.manifest.json`, and export public-only bundle.
   - **Cross-platform CLI:** `node scripts/channel-signing.mjs keygen --out-dir /path/outside/repo` then `node scripts/channel-signing.mjs sign --key /path/outside/repo/private-key.pem`.
   - Copy **only public artifacts**: `channels.manifest.sig`, `channels.manifest.sha256`, and paste Base64 SPKI public key into `src/security/channelPublicKey.ts` and `android/app/src/main/java/wa/agent/cuya/security/ChannelTrustAnchor.kt`.
   - Re-verify with `node scripts/channel-signing.mjs check-anchors` and `npm test` (expect `CHANNEL_INTEGRITY_VALID`).
3. **Android APK Build (GitHub Actions):**
   - Dispatch `.github/workflows/build-apk.yml` manually (`build_release: "false"` first for Debug APK, then `"true"` with keystore secrets for signed Release APK).
   - Verify artifacts `wa-agent-debug-arm64` and `wa-agent-release-arm64` each include `.apk` and `.apk.sha256`.
4. **Live Read-Only WhatsApp Protocol Test:**
   - With an active paired test session, verify read-only `xwa2_newsletter_subscribed` (`6388546374527196`) response format (JSON vs Argo binary). Keep unknown/absent membership strictly `UNKNOWN` without blind following.

## 4. Physical Device QA Checklist

### Device A: Redmi Note 8 Pro (Android 13, API 33, MIUI)
- [ ] Confirm single launcher app icon **WA AGENT** with package `wa.agent.cuya` (`versionName=1.0.0`, `versionCode=1`).
- [ ] Confirm uninstalling Debug APK before installing Release APK works cleanly (expected behavior after removing `.debug` suffix).
- [ ] Verify first launch integrity gate runs before Javet V8 starts (`CHANNEL_INTEGRITY_SHA256_ONLY` pre-signing or `CHANNEL_INTEGRITY_VALID` post-signing).
- [ ] Confirm `BotForegroundService` (`dataSync`) starts and persists notification.
- [ ] Verify embedded WebView loads `http://127.0.0.1:4822` and external cleartext HTTP remains blocked.
- [ ] Verify MIUI battery optimization / autostart handling over 30+ minutes background run without OOM/ANR.
- [ ] Test reboot recovery (`BootReceiver`).
- [ ] Confirm zero read receipts sent when opening chats in Studio Inbox.

### Device B: Xiaomi 14 (Android 14/15/16, HyperOS, 16 KB page compatibility)
- [ ] Verify install succeeds with `useLegacyPackaging = false` (16 KB ELF alignment).
- [ ] Confirm Javet Node Android initializes ES module `entry.mjs` without native library load error.
- [ ] Verify `KeystoreVault` AES-256-GCM encryption/decryption works reliably.
- [ ] Verify `POST_NOTIFICATIONS` request and denial recovery.
- [ ] Monitor RAM/thermal/battery footprint over 1+ hour background session.
- [ ] Verify `android:allowBackup="false"` on reinstall and confirm redacted `logcat` logs zero secrets/keys/messages.
