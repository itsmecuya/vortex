# WA AGENT v1.0.0 — Pre-Release Notes

- **Application:** WA AGENT (`wa.agent.cuya`)
- **Version:** `1.0.0` (`versionCode = 1`)
- **Developer:** `@ITSME.CUYA - SURYA ALFARIZKY`
- **Repository:** `https://github.com/itsmecuya/vortex`
- **Release Readiness Status:** **Pre-Release Candidate (Awaiting Offline Ed25519 Signing, CI APK Build & Physical Device QA)**

## Highlights

- **Single Shared Core (`bot-core/`):** Unified runtime logic powering Linux, Windows PowerShell/CMD, Android Termux, localhost browser dashboard (`127.0.0.1:3000`), and standalone Android APK (`android/`, Javet Node Android).
- **Hardened Official Channel Manifest (8 Canonical Channels):**
  - Removed confirmed non-existent channel `120363413806503179@newsletter` (`SERVER_CONFIRMED_NON_EXISTING`) with zero replacements.
  - Canonical ASCII-sorted SHA-256 pinned across backend, CLI, Android `ChannelTrustAnchor.kt`, and Windows Offline Signer: `7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922`.
  - Fail-closed startup verification (`CHANNEL_INTEGRITY_SHA256_ONLY` pre-signing; upgrades to `CHANNEL_INTEGRITY_VALID` once Ed25519 is provisioned offline).
- **Meta Argo Binary `w:mex` Compatibility:** Read-only adapter (`bot-core/mexProtocol.ts`) supporting `xwa2_newsletter` (`6563316087068696`) and read-only `xwa2_newsletter_subscribed` (`6388546374527196`) fallback without blind following or mutations.
- **Privacy & Security Baseline:**
  - `readReceiptPolicy: never` enforced with zero executable `sock.readMessages()`, `sendReceipt()`, or `sendReceipts()` calls.
  - `autoLikeStatus: false` (default OFF), `autoDownloadStatus: true`.
  - Zero `shell: true`, `exec()`, `dangerouslySetInnerHTML`, `eval()`, or hardcoded secrets.
  - Android `minSdk = 26`, `targetSdk = 36`, `arm64-v8a`, `useLegacyPackaging = false` (16 KB alignment), `allowBackup = false`, Tink `Ed25519Verify`, and Keystore AES-256-GCM.
- **Windows Offline Security Signer (`tools/offline-signer/`):** Full .NET 8 WPF utility using Windows DPAPI `CurrentUser`, NTFS owner-only ACLs, symlink/repo guards, exact 8-channel canonical verification, and public-only bundle export.
- **CI APK Hardening:** `.github/workflows/build-apk.yml` validates **both** Debug and Release APKs with `scripts/validate-apk.mjs` and attaches `.sha256` checksum artifacts.

## Known Remaining Blockers Before Final Public Release

1. **Offline Ed25519 Signing:** Generate keypair and sign `config/channels.manifest.json` offline outside the repository, then populate `CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64` / `PUBLIC_KEY_SPKI_BASE64` and re-run `check-anchors`.
2. **Windows Signer Binary Build:** Compile `tools/offline-signer/WaAgentOfflineSigner` on Windows 10/11 with .NET 8 SDK.
3. **Android APK CI Build:** Run `.github/workflows/build-apk.yml` on GitHub Actions to produce signed/validated Debug & Release APKs with `.sha256` checksums.
4. **Live Protocol & Device Verification:** Verify read-only `6388546374527196` against a paired account and complete physical device QA on **Redmi Note 8 Pro (Android 13)** and **Xiaomi 14**.
