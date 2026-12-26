# WA AGENT — Windows Offline Security Signer

Aplikasi desktop Windows WPF (`net8.0-windows`) untuk membuat kunci **Ed25519** secara offline, melindungi private key dengan **Windows DPAPI (`CurrentUser`)** dan ACL NTFS khusus pemilik, memverifikasi manifest **8 channel resmi**, menandatangani secara offline, dan mengekspor bundel **public-only** tanpa pernah mengekspor atau menyimpan private key di dalam repository.

> **Status kompilasi di environment cloud Linux:** `BLOCKED` karena `.NET 8 SDK` dan target `net8.0-windows` tidak tersedia di container Linux ini. Kode sumber telah lengkap dan harus dibangun pada komputer Windows 10/11 lokal.

## Fitur Keamanan Utama

- **Tepat 8 channel resmi** (`@newsletter`), urutan kanonis ASCII, identik dengan `src/security/channelIntegrity.ts`, `scripts/channel-signing.mjs`, dan Android `ChannelTrustAnchor.kt`.
- Menolak ID yang telah dihapus (`120363413806503179@newsletter`, `SERVER_CONFIRMED_NON_EXISTING`).
- **Private key vault** dienkripsi menggunakan **DPAPI `DataProtectionScope.CurrentUser`** (`wa-agent-channel-ed25519.vault.dpapi`).
- Memblokir pembuatan/penyimpanan vault di dalam repository Git atau folder proyek WA AGENT.
- Memblokir symlink, junction, dan NTFS reparse point (`PathSecurityGuard`).
- Memori buffer PKCS#8 plaintext langsung dihapus menggunakan `CryptographicOperations.ZeroMemory`.
- Ekspor **public-only** hanya berisi: `channels.manifest.sig`, `channels.manifest.sha256`, `wa-agent-channel-ed25519.public.spki.b64`, `wa-agent-channel-ed25519.fingerprint.sha256`, dan `verification-report.json`.

## Build di Windows (PowerShell)

Prasyarat: **Windows 10/11** dan **.NET 8 SDK** (`https://dotnet.microsoft.com/download/dotnet/8.0`).

```powershell
cd tools\offline-signer\WaAgentOfflineSigner
dotnet restore
dotnet publish -c Release -r win-x64 --self-contained false -o ..\publish
```

Atau jalankan langsung:

```powershell
dotnet run
```

## Panduan Penggunaan Pemula (Offline)

1. Disarankan memutuskan koneksi internet saat membuat atau menggunakan vault kunci.
2. Buat folder vault **di luar** repository, misalnya `D:\SecureKeys\WA-AGENT`.
3. Buka **WaAgentOfflineSigner.exe**, pilih folder vault pada langkah **1**, lalu klik **Buat Vault Baru (Ed25519)**.
4. Pada langkah **2**, pilih file `config\channels.manifest.json` dari proyek WA AGENT. Pastikan muncul **8 channel** dan SHA-256:
   `7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922`
5. Pada langkah **3**, pilih folder output ekspor (mis. `D:\SecureKeys\WA-AGENT-export`), lalu klik **Tandatangani Offline & Ekspor Bundel**.
6. Pastikan status berubah menjadi **`CHANNEL_INTEGRITY_VALID`**.
7. Salin **hanya file public-only** ke proyek WA AGENT:
   - `channels.manifest.sig` → `config/channels.manifest.sig`
   - `channels.manifest.sha256` → `config/channels.manifest.sha256` (pastikan hash cocok)
   - Isi `wa-agent-channel-ed25519.public.spki.b64` → `CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64` di `src/security/channelPublicKey.ts`
   - Isi `wa-agent-channel-ed25519.public.spki.b64` → `PUBLIC_KEY_SPKI_BASE64` di `android/app/src/main/java/wa/agent/cuya/security/ChannelTrustAnchor.kt`
8. Dari folder proyek WA AGENT, jalankan verifikasi:
   ```powershell
   node scripts/channel-signing.mjs check-anchors
   npm test
   ```
9. **JANGAN PERNAH** menyalin file `*.vault.dpapi` ke Git, GitHub, cloud drive, atau APK.

## Alternatif CLI Lintas Platform

Jika Anda berada di Linux, macOS, atau Windows tanpa .NET 8 SDK, Anda dapat menggunakan skrip resmi yang sudah tersedia (tetap wajib diarahkan ke folder di luar repository):

```bash
node scripts/channel-signing.mjs keygen --out-dir /path/outside/repo
node scripts/channel-signing.mjs sign --key /path/outside/repo/private-key.pem
node scripts/channel-signing.mjs check-anchors
```
