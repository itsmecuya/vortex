# Android Build Architecture

- Target: Android 16 (`compileSdk = 36`, `targetSdk = 36`, `minSdk = 26`).
- Primary ABI: `arm64-v8a` with 16 KB page alignment (`useLegacyPackaging = false`).
- Embedded Node.js runtime: **Javet Node Android** (`com.caoccao.javet:javet-node-android:4.1.1`) executed on a dedicated thread inside `BotForegroundService` (`dataSync`, `START_NOT_STICKY`, Android 15/16 `onTimeout()`).
- Storage: Extracted assets and SQLite/auth data live under `noBackupFilesDir`, excluded from cloud backup (`android:allowBackup="false"`).
- Security: Master key protected via **Android Keystore** AES-256-GCM (`KeystoreVault.kt`); WebView locked to `127.0.0.1:4822`.
- Binary Staging: Run `bash scripts/fetch-android-binaries.sh` to bundle `dist/` + `server.mjs` into `assets/bot-runtime/` and optionally stage SHA-256 verified ARM64 `libffmpeg.so`/`libffprobe.so` into `jniLibs/arm64-v8a/`.
