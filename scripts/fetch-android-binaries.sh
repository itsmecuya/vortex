#!/usr/bin/env bash
set -euo pipefail

# Bundles the shared WA AGENT server + built web UI into Android assets/bot-runtime.
# Optional ARM64 native FFmpeg/FFprobe binaries can be staged via pinned env vars:
#   FFMPEG_ARM64_URL + FFMPEG_ARM64_SHA256
#   FFPROBE_ARM64_URL + FFPROBE_ARM64_SHA256

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNTIME_DIR="${ROOT_DIR}/android/app/src/main/assets/bot-runtime"
JNILIBS_DIR="${ROOT_DIR}/android/app/src/main/jniLibs/arm64-v8a"

mkdir -p "${RUNTIME_DIR}" "${JNILIBS_DIR}"

echo "[stage] Building frontend dist/..."
(cd "${ROOT_DIR}" && npm run build)

echo "[stage] Bundling shared server.ts -> server.mjs via esbuild..."
npx esbuild "${ROOT_DIR}/server.ts" \
  --bundle \
  --platform=node \
  --format=esm \
  --target=node22 \
  --outfile="${RUNTIME_DIR}/server.mjs" \
  --external:node:sqlite \
  --external:vite \
  --external:@whiskeysockets/baileys \
  --external:pino \
  --external:qrcode \
  --external:yt-search \
  --external:node-webpmux \
  --external:jszip \
  --external:express \
  --external:dotenv \
  --external:@google/genai \
  --external:zod \
  --external:pdf-lib \
  --external:docx
# NOTE: Production APK packaging must also copy runtime node_modules/ for --external packages above.

echo "[stage] Copying built web UI into bot-runtime/dist/..."
rm -rf "${RUNTIME_DIR}/dist"
cp -r "${ROOT_DIR}/dist" "${RUNTIME_DIR}/dist"

download_verified_binary() {
  local name="$1"
  local url="${2:-}"
  local expected_sha="${3:-}"
  local dest="${JNILIBS_DIR}/lib${name}.so"

  if [[ -z "${url}" || -z "${expected_sha}" ]]; then
    echo "[stage] Skipping ${name} (provide ${name^^}_ARM64_URL and ${name^^}_ARM64_SHA256 to embed)."
    return 0
  fi

  echo "[stage] Downloading pinned ${name} (arm64-v8a)..."
  curl -fsSL "${url}" -o "${dest}.tmp"
  local actual_sha
  actual_sha="$(sha256sum "${dest}.tmp" | awk '{print $1}')"
  if [[ "${actual_sha}" != "${expected_sha}" ]]; then
    echo "[stage] ERROR: SHA-256 mismatch for ${name}! expected=${expected_sha} actual=${actual_sha}" >&2
    rm -f "${dest}.tmp"
    exit 1
  fi
  chmod 0755 "${dest}.tmp"
  mv "${dest}.tmp" "${dest}"
  echo "[stage] Verified and staged ${dest}"
}

download_verified_binary "ffmpeg" "${FFMPEG_ARM64_URL:-}" "${FFMPEG_ARM64_SHA256:-}"
download_verified_binary "ffprobe" "${FFPROBE_ARM64_URL:-}" "${FFPROBE_ARM64_SHA256:-}"

echo "[stage] Generating SHA-256 manifest for bot-runtime..."
(cd "${RUNTIME_DIR}" && find . -type f ! -name 'SHA256SUMS' -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
echo "[stage] Done."
