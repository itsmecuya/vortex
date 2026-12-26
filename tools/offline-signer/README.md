# WA AGENT — Panduan Visual Windows Offline Security Signer (Tanpa Terminal)

Panduan ini dirancang khusus agar Anda bisa membuat kunci **Ed25519**, menandatangani manifest **8 channel resmi**, dan mengekspor file **public-only** hanya dengan **klik mouse di Windows** — **tanpa mengetik satu perintah terminal pun**.

> **Status kompilasi saat ini:** Kode sumber sudah diaudit dan lengkap, namun belum dapat dikompilasi di container Linux ini (**`BLOCKED`** — membutuhkan Windows 10/11 dengan `.NET 8` / Visual Studio).

---

## Persiapan Awal (Dilakukan Saat Online Sekali Saja)

1. Unduh dan pasang **Visual Studio 2022 Community** (gratis) dari situs resmi Microsoft (`visualstudio.microsoft.com`).
2. Saat jendela pilihan komponen muncul, centang **".NET desktop development"**, lalu klik **Install**.
3. Pastikan proyek WA AGENT sudah berada di komputer Windows Anda (unduh ZIP dari GitHub `itsmecuya/vortex` branch `main` lalu ekstrak, atau gunakan folder hasil sinkronisasi Anda).
4. **Siapkan dua folder terpisah di luar folder proyek** lewat File Explorer (misalnya):
   - Folder kunci rahasia (TIDAK BOLEH diunggah/dibagikan): `D:\SecureKeys\WA-AGENT-Vault`
   - Folder hasil ekspor publik (aman disalin): `D:\SecureKeys\WA-AGENT-Export`

---

## Langkah 1 — Buka dan Jalankan Aplikasi (Klik Saja)

1. Buka File Explorer → masuk ke folder:
   `tools\offline-signer\WaAgentOfflineSigner`
2. Klik dua kali file **`WaAgentOfflineSigner.csproj`**.
3. Tunggu Visual Studio terbuka dan selesai memuat komponen secara otomatis (sekitar 10–30 detik saat pertama kali).
4. **Opsional (Direkomendasikan untuk keamanan maksimal):** Setelah pemuatan paket selesai, **matikan Wi-Fi / cabut kabel LAN** agar seluruh proses pembuatan kunci berlangsung offline.
5. Klik tombol segitiga hijau **▶ (Start / Debug)** di bagian atas Visual Studio.
   Jendela visual **"WA AGENT — Offline Security Signer"** akan terbuka.

> **Cara menyimpan file `.exe` siap pakai (Opsional):** Di Visual Studio, klik menu atas **Build → Publish Selection** → pilih **Folder** → klik **Finish** → klik **Publish**. Nantinya Anda cukup klik dua kali `WaAgentOfflineSigner.exe` di folder hasil publish.

---

## Langkah 2 — Buat Vault Kunci Offline (Bagian 1 di Jendela Aplikasi)

1. Klik tombol **`Pilih Folder...`** pada kotak **1. Vault Kunci Offline (DPAPI CurrentUser)**.
2. Pilih folder rahasia yang sudah dibuat di luar proyek, misalnya `D:\SecureKeys\WA-AGENT-Vault`.
   *(Aplikasi otomatis menolak jika Anda memilih folder di dalam proyek WA AGENT atau Git.)*
3. Klik tombol **`Buat Vault Baru (Ed25519)`**.
4. Pastikan muncul teks panjang di kotak **Public Key SPKI (Base64)** dan **Fingerprint Public Key (SHA-256)**.
   - File kunci privat disimpan terenkripsi **Windows DPAPI `CurrentUser`** sebagai `wa-agent-channel-ed25519.vault.dpapi` (hanya bisa dibuka oleh akun Windows Anda saat ini) dan **tidak pernah ditampilkan di layar**.

---

## Langkah 3 — Pilih & Cek Manifest 8 Channel (Bagian 2)

1. Klik tombol **`Pilih Manifest...`** pada kotak **2. Manifest 8 Channel Resmi**.
2. Arahkan ke file `config\channels.manifest.json` di dalam folder proyek WA AGENT.
3. Periksa dengan mata:
   - Daftar menampilkan tepat **8** channel `@newsletter`.
   - Tidak ada ID `120363413806503179@newsletter`.
   - Kotak **Manifest SHA-256 (Hex)** cocok persis dengan:
     `7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922`

---

## Langkah 4 — Tandatangani Offline & Ekspor Bundel Publik (Bagian 3)

1. Klik tombol **`Pilih Output...`** pada kotak **3. Tandatangani & Ekspor Bundel Public-Only**.
2. Pilih folder ekspor yang **terpisah** dari folder vault, misalnya `D:\SecureKeys\WA-AGENT-Export`.
   *(Aplikasi otomatis menolak jika folder ekspor sama dengan atau berada di dalam folder vault.)*
3. Klik tombol **`Tandatangani Offline & Ekspor Bundel`**.
4. Pastikan lencana status di kanan atas berubah warna hijau bertuliskan **`CHANNEL_INTEGRITY_VALID`** dan muncul pesan konfirmasi sukses.

Isi folder `D:\SecureKeys\WA-AGENT-Export` hanya berisi **file publik** (tanpa private key):
- `channels.manifest.sig`
- `channels.manifest.sha256`
- `wa-agent-channel-ed25519.public.spki.b64`
- `wa-agent-channel-ed25519.fingerprint.sha256`
- `verification-report.json`

---

## Langkah 5 — Pasang Hanya File Publik ke Proyek WA AGENT (Via File Explorer & Notepad)

1. Dari `D:\SecureKeys\WA-AGENT-Export`, salin & timpa 2 file ini ke folder `config\` proyek WA AGENT:
   - `channels.manifest.sig` → `config\channels.manifest.sig`
   - `channels.manifest.sha256` → `config\channels.manifest.sha256`
2. Klik tombol **`Salin`** di sebelah **Public Key SPKI (Base64)** pada jendela aplikasi.
3. Buka 2 file berikut menggunakan **Notepad**, lalu tempel teks Public Key tersebut:
   - `src\security\channelPublicKey.ts` → ubah baris `export const CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64: string | null = null;` menjadi `export const CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64: string | null = 'TEMPEL_DI_SINI';`
   - `android\app\src\main\java\wa\agent\cuya\security\ChannelTrustAnchor.kt` → ubah baris `const val PUBLIC_KEY_SPKI_BASE64: String = ""` menjadi `const val PUBLIC_KEY_SPKI_BASE64: String = "TEMPEL_DI_SINI"`
4. Simpan kedua file (**Ctrl + S**).
5. **Simpan backup aman folder `D:\SecureKeys\WA-AGENT-Vault`** ke media offline terenkripsi pribadi. **JANGAN PERNAH** menyalin file `*.vault.dpapi` ke GitHub, Google Drive, chat, atau folder proyek.

---

## Catatan Keamanan Penting

- Anda dapat selalu menguji ulang kapan saja dengan tombol **`Jalankan Verifikasi Penuh`** di bagian 4 aplikasi.
- Jika Anda menggunakan **satu perangkat Windows baru**, vault DPAPI `CurrentUser` terikat pada akun Windows pembuatnya — simpan cadangan terenkripsi offline sesuai kebutuhan Anda.
- Setelah kedua file publik terpasang, Anda dapat melanjutkan ke tahap verifikasi & build APK di GitHub Actions.
