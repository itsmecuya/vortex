# Matriks Kompatibilitas Android & Lifecycle — WA AGENT (`wa.agent.cuya` v1.0.0)

Dokumen ini memisahkan **bukti kode/simulasi** dari **verifikasi perangkat Android fisik**.

## Ringkasan Kompatibilitas OS

| Versi Android | Izin & Pembatasan Utama | Perilaku `BotForegroundService` | Recovery Reboot (`BOOT_COMPLETED`) | Status Verifikasi |
|---|---|---|---|---|
| Android 12 (API 31–32) | Pembatasan start Foreground Service dari background | `START_STICKY` saat `desiredState=RUNNING`; `ConnectivityManager.NetworkCallback` aktif | Menangkap `ForegroundServiceStartNotAllowedException` tanpa crash | `NOT TESTED` (belum ada APK/perangkat fisik) |
| Android 13 (API 33) | `POST_NOTIFICATIONS` runtime wajib | Diminta via `MainActivity` sebelum menampilkan notifikasi persisten | Mengikuti `wa_agent_runtime.desired_state == RUNNING` | `NOT TESTED` |
| Android 14 (API 34) | Wajib `foregroundServiceType="dataSync"` | Sudah dideklarasikan di `AndroidManifest.xml` & `startForeground` | Mengikuti `desiredState`; ditolak diam-diam bila OS memblokir | `NOT TESTED` |
| Android 15 / 16 (API 35–36) | Kuota timeout `dataSync` foreground service (`onTimeout`) | `onTimeout()` menghentikan Node bersih **tanpa** mengubah `desiredState` menjadi `STOPPED` | Jika OS membatasi start FGS saat boot, pengguna cukup membuka WA AGENT sekali | `NOT TESTED` |

## Perilaku Lifecycle yang Dijamin (vs Batasan OS)

| Skenario | Target Perilaku | Batasan OS yang Jujur |
|---|---|---|
| Refresh Dashboard / navigasi halaman | Runtime WhatsApp tetap hidup | Tidak tergantung WebView |
| Menutup `MainActivity` / background | `onDestroy()` hanya menutup WebView; service tetap berjalan | Tunduk pada OEM battery killer |
| Swipe dari Recent Apps | Service `START_STICKY` mempertahankan runtime | Beberapa OEM (Xiaomi/Oppo/Vivo/Huawei) dapat mematikan proses agresif bila optimasi baterai aktif |
| Internet mati / Wi-Fi ↔ seluler | Masuk `WAITING_FOR_NETWORK` tanpa logout/hapus auth; auto-reconnect saat jaringan pulih | Menunggu callback `ConnectivityManager` |
| Server / proses internal restart | `suspendForShutdown()` menjaga `desiredState=RUNNING`; `autoResumeDesiredAccounts()` menyambung ulang otomatis | Terverifikasi live di environment Preview |
| Reboot perangkat | `BootReceiver` memeriksa `desiredState == RUNNING` dan `MY_PACKAGE_REPLACED` | Android 12+ dapat memblokir FGS start dari boot pada perangkat tertentu |
| **Force Stop** dari Android Settings | OS mematikan seluruh proses dan memblokir broadcast sampai dibuka manual | **Tidak dapat dilewati** oleh aplikasi Android sah mana pun |
| Tombol **STOP** di WA AGENT / notifikasi | Menulis `desiredState=STOPPED` secara persisten, membatalkan timer/retry, menghentikan service | Reboot & `START_STICKY` tidak akan menghidupkan kembali sampai pengguna menekan START |

## Panduan Pengguna Android
- Nonaktifkan *Battery Optimization / Restricted Background* untuk **WA AGENT** pada pengaturan perangkat jika ingin runtime berjalan konsisten saat layar mati.
- Pastikan izin **Notifikasi** aktif agar status koneksi live dapat terlihat di panel notifikasi.
- Gunakan tombol **STOP** (bukan *Force Stop*) untuk mematikan bot dengan bersih tanpa kehilangan sesi atau histori.
