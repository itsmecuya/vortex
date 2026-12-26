# WA AGENT — Project Handoff & Physical Device QA

This document enables any engineer or AI agent on a fresh session to continue **WA AGENT** (`wa.agent.cuya`, v1.0.0) without losing context or repeating completed audits.

## 1. Quick Context Snapshot

- **Single source of truth:** `bot-core/` shared across Linux, Windows PowerShell/CMD, Android Termux, localhost browser dashboard (`127.0.0.1:3000`), and Android APK (`android/`, Javet Node Android).
- **Manifest state:** **8** canonical ASCII-sorted `@newsletter` JIDs in `config/channels.manifest.json` (`120363413806503179@newsletter` removed as `SERVER_CONFIRMED_NON_EXISTING` with user approval).
- **Canonical SHA-256:** `7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922`
- **Integrity / signing:** `CHANNEL_INTEGRITY_SHA256_ONLY` / `NOT_PROVISIONED` (awaiting offline Ed25519 keygen + signing).
- **Key defaults:** `autoLikeStatus: false`, `autoDownloadStatus: true`, `readReceiptPolicy: never`.
- **Database:** `data/vortex.sqlite` (36 tables, migrations 1–11, `integrity_check = ok`, account `s1-5a3f01` unlinked).
- **Strict workspace rules:** Never commit/push, run GitHub Actions, send WhatsApp messages, follow/unfollow channels, reset sessions/DB, or generate production Ed25519 private keys in cloud environments. Do **not** delete `bun.lock`.

## 2. Files to Read First on Resume

1. `docs/PROJECT_CHECKPOINT.json`
2. `docs/PROJECT_COMPLETION_STATUS.md`
3. `docs/FINAL_RELEASE_CHECKLIST.md`
4. `docs/CHANNEL_SECURITY.md`
5. `tools/offline-signer/README.md`

## 3. Immediate Next Actions (Human / Trusted Machine)

1. **Offline Ed25519 Signing (Windows or local terminal outside repo):**
   - Option A (GUI): Build `tools/offline-signer/WaAgentOfflineSigner` on Windows 10/11 with .NET 8 SDK (`dotnet publish -c Release -r win-x64 --self-contained false -o ..\publish`), generate vault in e.g. `D:\SecureKeys\WA-AGENT`, sign `config\channels.manifest.json`, and export public-only bundle.
   - Option B (CLI): Run `node scripts/channel-signing.mjs keygen --out-dir /path/outside/repo` and `node scripts/channel-signing.mjs sign --key /path/outside/repo/private-key.pem`.
   - Copy **only public artifacts**: `channels.manifest.sig`, `channels.manifest.sha256`, and paste Base64 SPKI public key into `src/security/channelPublicKey.ts` and `android/app/src/main/java/wa/agent/cuya/security/ChannelTrustAnchor.kt`.
   - Verify with `node scripts/channel-signing.mjs check-anchors` and `npm test`. Expect `CHANNEL_INTEGRITY_VALID`.
2. **Android APK Build (GitHub Actions):**
   - After user explicitly approves pushing to GitHub, dispatch `.github/workflows/build-apk.yml` (`build_release: "false"` first for Debug APK, then `"true"` with keystore secrets for signed Release APK).
   - Verify both `wa-agent-debug-arm64` and `wa-agent-release-arm64` include `.apk` and `.apk.sha256` checksum files.
3. **Live Read-Only WhatsApp Protocol Test:**
   - Once the user links a test account, verify read-only `xwa2_newsletter_subscribed` (`6388546374527196`) response format (JSON vs Argo binary). Do **not** blindly treat absent channels as `GUEST` or trigger `newsletterFollow`.

## 4. Physical Device QA Checklist

### Device A: Redmi Note 8 Pro (Android 13, API 33, MIUI)
- [ ] Install APK cleanly via `adb install` (verify signature & `wa.agent.cuya` v1.0.0 `versionCode=1`).
- [ ] Verify first launch integrity gate passes (`CHANNEL_INTEGRITY_SHA256_ONLY` pre-signing or `CHANNEL_INTEGRITY_VALID` post-signing) before Javet starts.
- [ ] Confirm `BotForegroundService` (`dataSync`) starts and displays persistent notification.
- [ ] Verify localhost dashboard loads cleanly in WebView / browser (`127.0.0.1:3000`) and external cleartext HTTP remains blocked.
- [ ] Check MIUI battery optimization / autostart prompt handling; leave running in background for 30+ minutes without OOM/ANR.
- [ ] Test device reboot recovery (`BootReceiver`).
- [ ] Confirm zero read receipts sent when opening a chat in Studio Inbox.
- [ ] Verify media processing (`ffmpeg`/`ffprobe` if bundled) and error messaging if missing.

### Device B: Xiaomi 14 (Android 14/15/16, HyperOS, 16 KB page compatibility check)
- [ ] Verify install succeeds with `useLegacyPackaging = false` (16 KB ELF alignment).
- [ ] Confirm Javet Node Android initializes ES module `entry.mjs` without native library load error.
- [ ] Verify `KeystoreVault` AES-256-GCM encryption/decryption works reliably.
- [ ] Verify foreground notification permission (`POST_NOTIFICATIONS`) request and denial recovery.
- [ ] Monitor RAM/thermal/battery footprint over 1+ hour background session.
- [ ] Test clean uninstall/reinstall behavior and verify `android:allowBackup="false"`.
- [ ] Capture redacted `logcat` (confirm zero tokens, keys, cookies, or chat contents logged).
