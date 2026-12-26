# WA AGENT — Android Build Readiness Audit

**Date:** 2026-12-25  
**Product:** WA AGENT (`wa.agent.cuya`)  
**Version:** `1.0.0` (`versionCode = 1`)  
**Developer:** `@ITSME.CUYA - SURYA ALFARIZKY`

## 1. Static Configuration Status

| Item | Value / Finding | Status |
| --- | --- | --- |
| `applicationId` / `namespace` | `wa.agent.cuya` | PASS |
| `compileSdk` / `targetSdk` / `minSdk` | `36` / `36` / `26` | PASS |
| `versionName` / `versionCode` | `1.0.0` / `1` | PASS |
| ABI & 16 KB page alignment | `arm64-v8a`, `useLegacyPackaging = false` | PASS |
| Gradle / AGP / Kotlin | Gradle `8.11.1`, AGP `8.9.1`, Kotlin `2.1.20`, Java target `17` | PASS (static) |
| Manifest & Permissions | `INTERNET`, `ACCESS_NETWORK_STATE`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `POST_NOTIFICATIONS`, `WAKE_LOCK`, `RECEIVE_BOOT_COMPLETED`, `allowBackup="false"` | PASS |
| Network Security Config | Cleartext blocked globally; allowed only for `127.0.0.1` and `localhost` | PASS |
| Branding (`strings.xml`) | `app_name = WA AGENT` | PASS |
| Keystore Encryption | `KeystoreVault.kt` uses Android Keystore `AES/GCM/NoPadding` (`KEY_ALIAS = vortex_core_master_key_v1` preserved for compatibility) | PASS |
| Asset Extraction | `AssetExtractor.kt` enforces canonical path prefix check against sandbox root | PASS |
| Boot Recovery & Service Lifecycle | `BootReceiver.kt` respects `desiredState == RUNNING` and catches `ForegroundServiceStartNotAllowedException`; `BotForegroundService.kt` implements `onTimeout(startId, fgsType)` and `START_STICKY`/`START_NOT_STICKY` honestly. Force Stop OS limit respected. | PASS |
| ESM Execution (`JavetNodeRuntime.kt`) | Updated to call `runtime.getExecutor(entryFile).setModule(true).executeVoid()` for `entry.mjs` | FIXED |
| WebView Origin Lock (`MainActivity.kt`) | Updated `shouldOverrideUrlLoading` `isLocal` check to require `uri.scheme == "http"` | FIXED |

## 2. Build & Runtime Blockers

1. **Container Toolchain Missing (`BLOCKED`):**
   - `java` / `javac`: **Not installed**
   - `gradle`: **Not installed**
   - `ANDROID_HOME` / Android SDK 36 / `sdkmanager` / `adb`: **Not installed**
   - `compileDebugKotlin`, Gradle lint, Android unit tests, and APK packaging validation could **not** run in this container.
2. **External Runtime Dependency Staging Gap (`BLOCKED` for runnable APK):**
   - `scripts/fetch-android-binaries.sh` compiles `server.ts -> server.mjs` with `--external:express`, `--external:@whiskeysockets/baileys`, `--external:dotenv`, `--external:pino`, `--external:qrcode`, `--external:yt-search`, `--external:node-webpmux`, `--external:jszip`, `--external:@google/genai`, and `--external:zod`, but does **not** copy `node_modules/` into `android/app/src/main/assets/bot-runtime/`. On device, `entry.mjs` would throw `ERR_MODULE_NOT_FOUND` unless production `node_modules` are staged or bundled.
3. **Javet `node:sqlite` Compatibility Check Required (`NOT VERIFIED`):**
   - `com.caoccao.javet:javet-node-android:4.1.1` targets the Node.js 22.x line; verify on a real arm64-v8a device whether `node:sqlite` (`DatabaseSync`) loads without experimental flags or whether upgrading to a newer Javet artifact is needed.
4. **Minor Polish Items:**
   - `BotForegroundService.kt:301` uses `android.R.drawable.stat_notify_sync` as notification small icon rather than a custom monochrome drawable.
   - `MainActivity.kt:74` loads `http://127.0.0.1:4822` immediately after starting the foreground service; cold start may briefly show connection refused until the embedded Node HTTP listener binds.
   - `.github/workflows/build-apk.yml` still carries legacy workflow/artifact names (`Build Vortex Android APK`, `vortex-core-*-arm64`).

## 3. Verdicts

- **READY FOR ANDROID BUILD:** **BLOCKED** (missing JDK/SDK/Gradle toolchain in container + staging `node_modules` gap).
- **READY FOR ANDROID RELEASE:** **NOT VERIFIED** (requires successful build, `validate-apk.mjs` check on generated APK, Javet `node:sqlite` runtime test, and physical arm64-v8a device verification).


---

## Turn 3 Addendum — Master Upgrade (2026-12-25)

- **Workflow & artifacts renamed:** `.github/workflows/build-apk.yml` now builds `Build WA AGENT Android APK` with artifacts `wa-agent-debug-arm64` and `wa-agent-release-arm64`.
- **Pure-JS document dependencies:** Added `pdf-lib` (`^1.17.1`, MIT) and `docx` (`^9.21.0`, MIT) — zero native C++/Rust binaries, safe for Android ARM64/Javet. Did **not** install `node-canvas` or `@napi-rs/canvas`.
- **Bundling reminder:** `scripts/fetch-android-binaries.sh` now lists `--external:pdf-lib` and `--external:docx`. Any production APK CI build must also copy the runtime `node_modules/` packages matching `--external:*` into `bot-runtime/node_modules/`.
- **APK build status:** `BLOCKED` in this environment (no Java/JDK, Gradle, or Android SDK installed).
