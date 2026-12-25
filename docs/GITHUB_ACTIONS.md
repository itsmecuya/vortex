# GitHub Actions APK Build Pipeline

The workflow at `.github/workflows/build-apk.yml` runs on manual `workflow_dispatch`:

1. Sets up Node.js 22, Java 21 (Temurin), and Android SDK API 36.
2. Runs `npm run lint` and `npm test`.
3. Runs `scripts/fetch-android-binaries.sh` to bundle the shared Vortex server and built UI into `android/app/src/main/assets/bot-runtime/` (plus optional pinned `FFMPEG_ARM64_URL`/`FFMPEG_ARM64_SHA256` and `FFPROBE_ARM64_URL`/`FFPROBE_ARM64_SHA256` repo variables).
4. Always builds and validates the `arm64-v8a` **Debug APK** via `scripts/validate-apk.mjs` and uploads it as an artifact.
5. Optionally builds a signed **Release APK** when `build_release=true` and these repository secrets are configured:
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEY_PASSWORD`
