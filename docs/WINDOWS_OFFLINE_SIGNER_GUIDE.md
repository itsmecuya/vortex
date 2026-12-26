# Panduan Visual Windows Offline Security Signer

Panduan lengkap berbasis antarmuka visual (tanpa mengetik perintah terminal) tersedia langsung di:

- [`tools/offline-signer/README.md`](../tools/offline-signer/README.md)

## Ringkasan Alur Klik-Saja (5 Langkah)

1. Pasang **Visual Studio 2022 Community** dengan opsi **".NET desktop development"**.
2. Buka `tools\offline-signer\WaAgentOfflineSigner\WaAgentOfflineSigner.csproj` dengan klik dua kali → matikan Wi-Fi (opsional, disarankan) → klik tombol hijau **▶ (Start)**.
3. Pilih folder vault **di luar** folder proyek (mis. `D:\SecureKeys\WA-AGENT-Vault`) → klik **`Buat Vault Baru (Ed25519)`**.
4. Pilih `config\channels.manifest.json` (pastikan tepat **8 channel** dan SHA-256 `7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922`) → pilih folder ekspor **terpisah** (mis. `D:\SecureKeys\WA-AGENT-Export`) → klik **`Tandatangani Offline & Ekspor Bundel`** → pastikan lencana hijau **`CHANNEL_INTEGRITY_VALID`**.
5. Salin **hanya file publik** (`channels.manifest.sig` dan `channels.manifest.sha256` ke `config\`), lalu tempel **Public Key SPKI (Base64)** melalui Notepad ke:
   - `src\security\channelPublicKey.ts`
   - `android\app\src\main\java\wa\agent\cuya\security\ChannelTrustAnchor.kt`

> **Penting:** Jangan pernah menyalin `*.vault.dpapi` ke GitHub, folder proyek, cloud drive, atau APK.
