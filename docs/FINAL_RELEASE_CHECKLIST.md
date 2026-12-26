# WA AGENT v1.0.0 — Final Release Checklist

Statuses used strictly and honestly: `PASS` | `FAIL` | `BLOCKED` | `NOT_TESTED` | `WAIVED_WITH_REASON`.

## Gate 1 — Identity & Repository Boundaries
- [x] **PASS** Product name `WA AGENT`, `applicationId = wa.agent.cuya`, `versionName = 1.0.0`, `versionCode = 1`, developer `@ITSME.CUYA - SURYA ALFARIZKY`.
- [x] **PASS** No `git commit`, `git push`, GitHub Release, or GitHub Actions execution performed.
- [x] **PASS** No WhatsApp messages sent, no channel follow/unfollow executed, no DB/session reset.
- [x] **WAIVED_WITH_REASON** Local Git branch/commit unavailable because `.git` directory is absent in imported workspace.

## Gate 2 — Shared Core, API & Database
- [x] **PASS** Single shared `bot-core/` across all 5 target platforms.
- [x] **PASS** `data/vortex.sqlite` read-only check: `integrity_check = ok`, `foreign_key_check = []`, 36 tables, migrations `1..11`.
- [x] **PASS** Existing account `s1-5a3f01` preserved intact (unlinked).
- [x] **PASS** Defaults verified: `autoLikeStatus: false`, `autoDownloadStatus: true`, `readReceiptPolicy: never`.
- [x] **PASS** Local HTTP checks: `GET /` (200), `GET /api/health` (200), `GET /api/channels/policy` (200, 8 channels).

## Gate 3 — Official Channel Manifest Integrity
- [x] **PASS** Exact 8 canonical ASCII-sorted `@newsletter` JIDs in `config/channels.manifest.json`.
- [x] **PASS** `120363413806503179@newsletter` removed and logged as `SERVER_CONFIRMED_NON_EXISTING` (0 replacements).
- [x] **PASS** SHA-256 matches across manifest, `.sha256`, `src/security/channelPublicKey.ts`, and `ChannelTrustAnchor.kt` (`7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922`).
- [x] **PASS** `node scripts/channel-signing.mjs check-anchors` returns `CHANNEL_INTEGRITY_SHA256_ONLY`.

## Gate 4 — WhatsApp `w:mex` / Argo Read-Only Protocol
- [x] **PASS** `bot-core/mexProtocol.ts` strictly read-only (`6563316087068696` & `6388546374527196` only); zero mutations.
- [x] **PASS** Binary/Argo responses never misclassified as `GUEST`; unknown/absent membership stays `UNKNOWN`.
- [ ] **NOT_TESTED** Live WhatsApp server test of `xwa2_newsletter_subscribed` (`6388546374527196`) against a real paired account.

## Gate 5 — Security, Privacy & Read-Receipt Policy
- [x] **PASS** Zero executable `sock.readMessages()`, `sendReceipt()`, or `sendReceipts()` calls in `bot-core/`, `server.ts`, `src/`.
- [x] **PASS** Zero `shell: true`, `child_process.exec(`, `dangerouslySetInnerHTML`, `innerHTML`, `eval(`, `new Function`.
- [x] **PASS** Zero leaked secrets, private keys, tokens, cookies, or passphrases in code, checkpoints, or docs.
- [x] **PASS** `android:allowBackup="false"`, `network_security_config` blocks global cleartext (localhost/127.0.0.1 only), `KeystoreVault` uses AES-256-GCM.

## Gate 6 — Offline Ed25519 Key Provisioning
- [ ] **BLOCKED** Production Ed25519 keypair must be generated offline outside this cloud workspace.
- [ ] **BLOCKED** `config/channels.manifest.sig` remains `UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY` (`NOT_PROVISIONED`).
- [ ] **BLOCKED** `CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64` / `PUBLIC_KEY_SPKI_BASE64` remain empty until offline provisioning completes.

## Gate 7 — Cross-Platform Guides & Windows Offline Signer
- [x] **PASS** `README.md` covers Linux, Windows PowerShell/CMD, Android Termux, Browser Dashboard/Preview, and Android APK.
- [x] **PASS** `tools/offline-signer/WaAgentOfflineSigner/` source complete (DPAPI `CurrentUser`, NTFS ACLs, 8 channels, RFC 8410 SPKI, public-only export, WPF UI, README).
- [ ] **BLOCKED** `.NET 8 SDK` (`net8.0-windows`) compilation of `WaAgentOfflineSigner` must be run on Windows 10/11.

## Gate 8 — Android Staging & CI APK Pipeline
- [x] **PASS** `scripts/stage-android-deps.mjs` dry-run: 263 packages, 3,737 files, 72.65 MB, 0 native binaries.
- [x] **PASS** `scripts/fetch-android-binaries.sh` stages deps and verifies channel anchors.
- [x] **PASS** `.github/workflows/build-apk.yml` validates **both** Debug and Release APKs with `scripts/validate-apk.mjs` and generates `.sha256` checksums (`permissions: contents: read`).
- [ ] **BLOCKED** `assembleDebug` / `assembleRelease` blocked in container (`java`, `javac`, `gradle`, `adb`, `ANDROID_HOME` absent).
- [ ] **NOT_TESTED** GitHub Actions workflow execution not dispatched per user boundary.

## Gate 9 — Physical Device Validation & Final Sign-Off
- [ ] **NOT_TESTED** Redmi Note 8 Pro (Android 13) real-device test checklist (`docs/PROJECT_HANDOFF.md`).
- [ ] **NOT_TESTED** Xiaomi 14 real-device & 16 KB page compatibility test checklist (`docs/PROJECT_HANDOFF.md`).
- [ ] **NOT_TESTED** End-to-end signed Release APK verification (`CHANNEL_INTEGRITY_VALID`).
