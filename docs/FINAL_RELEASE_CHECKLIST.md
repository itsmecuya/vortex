# WA AGENT v1.0.0 — Final Release Checklist

Statuses used strictly: `PASS` | `BLOCKED` | `NOT_TESTED` | `PENDING`.

## Gate 1 — Identity & Repository Boundaries
- [x] **PASS** Product `WA AGENT`, `applicationId = wa.agent.cuya` (unified across Debug & Release; `.debug` suffix removed), `namespace = wa.agent.cuya`, `versionName = 1.0.0`, `versionCode = 1`, developer `@ITSME.CUYA - SURYA ALFARIZKY`.
- [x] **PASS** No GitHub remote operations, no Actions dispatch, no APK build, no WhatsApp messages, no follow/unfollow, no DB/session reset, and `Dino_MD_V2` untouched.
- [ ] **PENDING** Remote commit SHA on `itsmecuya/vortex` branch `main` requires verification directly on GitHub (no `.git` or GitHub credentials inside container).

## Gate 2 — Shared Core, API & Database
- [x] **PASS** Single shared `bot-core/` across Linux, Windows, Termux, browser dashboard (`127.0.0.1:3000`), and Android APK (`127.0.0.1:4822`).
- [x] **PASS** `data/vortex.sqlite` read-only check: `integrity_check = ok`, `foreign_key_check = []`, 36 tables, migrations `1..11`; account `s1-5a3f01` preserved untouched (unlinked).
- [x] **PASS** Privacy defaults verified: `autoLikeStatus: false`, `autoDownloadStatus: true`, `readReceiptPolicy: never`.

## Gate 3 — Official Channel Manifest Integrity
- [x] **PASS** Exact 8 canonical ASCII-sorted `@newsletter` JIDs in `config/channels.manifest.json` (no replacement IDs added).
- [x] **PASS** `120363413806503179@newsletter` remains excluded (`SERVER_CONFIRMED_NON_EXISTING`).
- [x] **PASS** SHA-256 unchanged and matched across manifest, `.sha256`, `src/security/channelPublicKey.ts`, and `ChannelTrustAnchor.kt`: `7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922`.
- [x] **PASS** `UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY` marker and strict `requireSignature` behavior preserved intact.
- [x] **PASS** `node scripts/channel-signing.mjs check-anchors` returns `ok: true` / `CHANNEL_INTEGRITY_SHA256_ONLY`.

## Gate 4 — WhatsApp `w:mex` / Argo Read-Only Protocol
- [x] **PASS** Unit/static: `bot-core/mexProtocol.ts` strictly read-only (`6563316087068696` & `6388546374527196`); zero mutations; binary/absent stays `UNKNOWN`.
- [ ] **NOT_TESTED** Live WhatsApp verification of `xwa2_newsletter_subscribed` (`6388546374527196`) requires an active paired account.

## Gate 5 — Security, Privacy & `.gitignore`
- [x] **PASS** Zero executable `readMessages()`, `sendReceipt()`, or `sendReceipts()` calls in `bot-core/`, `server.ts`, `src/`.
- [x] **PASS** Zero real secrets, private keys, tokens, or cookies in code/docs/manifest/checkpoint.
- [x] **PASS** `.gitignore` excludes `data/`, `*.sqlite*`, `.master.key`, `*.key`, `*.pem`, `*.jks`, `*.keystore`, `*.dpapi`, `*.vault.dpapi`, `creds.json`, `auth/`, `node_modules/`, `dist/`, `.env*`, Android Gradle caches, and `.NET` build outputs.
- [x] **PASS** `android:allowBackup="false"`, `network_security_config` blocks global cleartext (localhost/`127.0.0.1` only), `KeystoreVault` uses AES-256-GCM.

## Gate 6 — Offline Ed25519 Key Provisioning
- [ ] **BLOCKED** Production Ed25519 keypair must NOT be generated in this cloud workspace.
- [ ] **BLOCKED** `config/channels.manifest.sig` remains `UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY` (`NOT_PROVISIONED`).
- [ ] **BLOCKED** `CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64` / `PUBLIC_KEY_SPKI_BASE64` remain empty until offline signing completes.

## Gate 7 — Cross-Platform Guides & Windows Offline Signer
- [x] **PASS** `README.md` covers Linux, Windows PowerShell/CMD, Android Termux, Browser Dashboard/Preview, and Android APK.
- [x] **PASS** `tools/offline-signer/WaAgentOfflineSigner/` source complete (DPAPI `CurrentUser`, NTFS ACLs, exact 8 channels, RFC 8410 SPKI, public-only export).
- [ ] **BLOCKED** `.NET 8 SDK` (`net8.0-windows`) compilation of `WaAgentOfflineSigner` requires Windows 10/11.

## Gate 8 — Android Packaging & CI Workflow
- [x] **PASS** Static config: `wa.agent.cuya` (Debug & Release unified), `versionName = 1.0.0`, `versionCode = 1`, `minSdk = 26`, `targetSdk/compileSdk = 36`, `arm64-v8a`, `useLegacyPackaging = false`, `tink-android:1.24.0`, `javet-node-android:4.1.4`.
- [x] **PASS** `scripts/stage-android-deps.mjs` dry-run: 263 packages, 3,737 files, 72.65 MB, 0 native binaries.
- [x] **PASS** `.github/workflows/build-apk.yml` validates **both** Debug and Release APKs with `scripts/validate-apk.mjs` and generates `.sha256` checksums (`permissions: contents: read`).
- [ ] **BLOCKED** APK compilation (`assembleDebug` / `assembleRelease`) blocked in container (`java`, `javac`, `gradle`, `adb`, `ANDROID_HOME` absent).
- [ ] **PENDING** GitHub Actions workflow execution awaits user dispatch after offline signing.

## Gate 9 — Physical Device Validation & Final Release Sign-Off
- [ ] **NOT_TESTED** Redmi Note 8 Pro (Android 13) checklist (`docs/PROJECT_HANDOFF.md`).
- [ ] **NOT_TESTED** Xiaomi 14 (16 KB page alignment) checklist (`docs/PROJECT_HANDOFF.md`).
- [ ] **NOT_TESTED** End-to-end signed Release APK verification (`CHANNEL_INTEGRITY_VALID`).
