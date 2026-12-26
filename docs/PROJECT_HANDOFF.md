# WA AGENT — Project Handoff & Physical Device QA

This document enables any engineer or AI agent on a fresh session to continue **WA AGENT** (`wa.agent.cuya`, `versionName = 1.0.0`, `versionCode = 1`) from the latest verified GitHub baseline.

## 1. Quick Context Snapshot

- **Repository / Branch:** `https://github.com/itsmecuya/vortex` (`main`)
- **Verified Commit SHA:** `8c4397128e180988cc1aae8160e7178533be9fef` (**`VERIFIED`** on GitHub `main`)
- **Single Shared Core:** `bot-core/` powering Linux, Windows, Android Termux, browser dashboard (`127.0.0.1:3000`), and Android APK (`android/`, Javet Node Android, WebView `127.0.0.1:4822`).
- **Single Android Identity:** Both Debug and Release use `applicationId = "wa.agent.cuya"` (`.debug` suffix removed). Switching between Debug-signed and Release-signed APKs requires uninstalling the existing app first.
- **Manifest State:** Exact **8** canonical ASCII-sorted `@newsletter` JIDs in `config/channels.manifest.json` (`120363413806503179@newsletter` removed as `SERVER_CONFIRMED_NON_EXISTING`; zero replacements).
- **Canonical SHA-256:** `7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922`
- **Integrity / Signing:** `CHANNEL_INTEGRITY_SHA256_ONLY` / **`NOT_PROVISIONED`** (Ed25519 signing awaits offline execution on Windows).
- **APK Status:** **`BLOCKED` (container) / `PENDING` (GitHub Actions)** — no APK built or validated yet.
- **Privacy Defaults:** `autoLikeStatus: false`, `autoDownloadStatus: true`, `readReceiptPolicy: never` (zero executable `readMessages()`, `sendReceipt()`, `sendReceipts()` calls).
- **Database:** `data/vortex.sqlite` (36 tables, migrations `1..11`, `integrity_check = ok`, account `s1-5a3f01` unlinked; ignored by `.gitignore`).

## 2. Files to Read First on Resume

1. `docs/PROJECT_CHECKPOINT.json`
2. `docs/PROJECT_COMPLETION_STATUS.md`
3. `docs/WINDOWS_OFFLINE_SIGNER_GUIDE.md` & `tools/offline-signer/README.md`
4. `docs/FINAL_RELEASE_CHECKLIST.md`
5. `docs/CHANNEL_SECURITY.md`

## 3. Next Actions (User / Trusted Windows Machine)

1. **Offline Ed25519 Signing (Visual Windows Guide — No Terminal Needed):**
   - Open [`tools/offline-signer/README.md`](../tools/offline-signer/README.md) (ringkasan: [`docs/WINDOWS_OFFLINE_SIGNER_GUIDE.md`](WINDOWS_OFFLINE_SIGNER_GUIDE.md)).
   - Open `tools\offline-signer\WaAgentOfflineSigner\WaAgentOfflineSigner.csproj` in **Visual Studio 2022 Community**, create the DPAPI vault in a separate folder outside the repo, sign `config\channels.manifest.json`, and export the public-only bundle to a separate folder.
   - Copy **only** `channels.manifest.sig` and `channels.manifest.sha256` to `config\`, and paste **only** the Base64 SPKI public key via Notepad into `src/security/channelPublicKey.ts` and `android/app/src/main/java/wa/agent/cuya/security/ChannelTrustAnchor.kt`.
2. **Android APK Build (After Offline Signing):**
   - Dispatch `.github/workflows/build-apk.yml` on GitHub Actions (`build_release: "false"` first for Debug APK, then `"true"` with keystore secrets for signed Release APK).
   - Verify artifacts `wa-agent-debug-arm64` and `wa-agent-release-arm64` each include `.apk` and `.apk.sha256`.
3. **Live Read-Only WhatsApp Protocol Test:**
   - With an active paired test session, verify read-only `xwa2_newsletter_subscribed` (`6388546374527196`) response format. Keep unknown/absent membership strictly `UNKNOWN` without blind following.

## 4. Physical Device QA Checklist

### Device A: Redmi Note 8 Pro (Android 13, API 33, MIUI)
- [ ] Confirm single launcher app icon **WA AGENT** with package `wa.agent.cuya` (`versionName=1.0.0`, `versionCode=1`).
- [ ] Confirm uninstalling Debug APK before installing Release APK works cleanly.
- [ ] Verify first launch integrity gate runs before Javet V8 starts (`CHANNEL_INTEGRITY_VALID` post-signing).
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
