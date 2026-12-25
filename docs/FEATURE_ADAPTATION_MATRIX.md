# WA AGENT — Feature Adaptation Matrix (`itsmecuya/CUYARA-Core`)

Dokumen ini memetakan seluruh fitur dari repositori referensi **`itsmecuya/CUYARA-Core`** (Lisensi: **CUYARA Core Proprietary License — CCPL v1.0**, pemilik yang sama: `SURYA ALFARIZKY / @ITSME.CUYA`) ke dalam produk **`WA AGENT`** (`wa.agent.cuya`, v1.0.0).

Prinsip seleksi: hanya fitur yang memperkuat otomasi WhatsApp, pengalaman Light Mode, observabilitas real-time, keamanan, dan produktivitas personal yang diadaptasi. Seluruh modul retail/POS/akuntansi **dikeluarkan**.

---

## Ringkasan Klasifikasi

| Modul / Fitur CUYARA Core | Sumber Referensi (`CUYARA-Core`) | Klasifikasi | Status di WA AGENT |
|---|---|---|---|
| **Light Liquid Glass Design System + 5 Material You Palettes** | `src/core/designTokens.ts`, `dashboard-light.png` | `ADAPT NOW` | Diadaptasi: default Light Mode, 5 palet (`Iris Glass`, `Nordic Sky`, `Mineral Moss`, `Warm Pearl`, `Studio Silver`) |
| **MaterialYouPalettePicker** | `src/components/MaterialYouPalettePicker.tsx` | `ADAPT NOW` | Diadaptasi ke `SettingsView` & modal Quick Actions |
| **Collapsible Grouped Sidebar + Menu Search + Bottom Nav** | `src/App.tsx`, `MobileQuickActionsSheet.tsx` | `ADAPT NOW` | Diadaptasi: sidebar desktop collapsible + bottom nav mobile (`Home`, `Bots`, `Pair`, `Log`, `Menu`) |
| **Beginner vs Technical Experience Mode** | `src/core/corePreferences.ts` | `ADAPT NOW` | Diadaptasi dengan migrasi kompatibel dari `vortex_core_prefs_v2` |
| **Shared Modals & Controls (`ConfirmActionModal`, `GlassDropdown`)** | `src/components/ConfirmActionModal.tsx` | `ADAPT NOW` | Diadaptasi untuk aksi destruktif & pemilih konfigurasi |
| **Automation Studio (IF/ELSE, Anti-Loop, Logs)** | `server/automationEngine.ts`, `src/components/AutomationStudioView.tsx` | `ADAPT NOW` | Diimplementasikan: tabel SQLite `automation_rules` & `automation_logs`, API CRUD, hook runtime & UI |
| **AFK & Business Hours (`Asia/Jakarta`, Cooldown Anti-Spam)** | `server/groupAutomationSuite.ts` (subset otomasi) | `ADAPT NOW` | Diimplementasikan: konfigurasi per akun di SQLite, evaluator `Asia/Jakarta`, hook runtime & UI |
| **Personal Vault (Pesan/Catatan/Media Lokal + Export/Import JSON)** | `server/personalVaultManager.ts`, `src/components/PersonalVaultView.tsx` | `ADAPT NOW` | Diimplementasikan: tabel SQLite `vault_items`, pencarian kategori, ekspor/impor JSON & UI |
| **Plugin Integrity (SHA-256 Digest & Error Isolation)** | Pola keamanan plugin lokal | `ADAPT NOW` | Ditambahkan hash SHA-256 per plugin di API `/api/accounts/:id/plugins` & tampilan `PluginsView` |
| **View Once Automation (Reaction, 1-Char Reply, Dest Mode, Dedup)** | Rekonstruksi inti WA AGENT | `ADAPT NOW` | Diperbaiki: konfirmasi pengiriman nyata, `OWNER_DM`/`SELF_CHAT`/`CUSTOM_JID`, dedup download & send |
| **Multi-Bot Manager & Studio Inbox (`readReceiptPolicy: never`)** | Pola `itsmecuya/wa-agent` & `CUYARA-Core` | `ADAPT NOW` | Dipertahankan & ditingkatkan tanpa mengubah sesi aktif `preview-sandbox` |
| **Smart Group Tools, Scheduler & Reminders (`Asia/Jakarta`)** | `server/groupAutomationSuite.ts` | `ADAPT NOW` | Dipertahankan & tetap terhubung dengan runtime nyata |
| **Anti-Delete, Anti-Edit, Polls, Status, Blacklist/Whitelist** | `server/groupIntelligenceEngine.ts` | `ADAPT AFTER CORE STABILIZATION` | Fitur inti tersedia di `GroupControlView` & `whatsappRuntime`; analitik perilaku grup lanjutan dijadwalkan bertahap |
| **Group Intelligence Analytics & Sentiment Scoring** | `server/groupIntelligenceEngine.ts` | `ADAPT AFTER CORE STABILIZATION` | Membutuhkan dataset histori percakapan multi-grup stabil & kebijakan privasi opt-in |
| **Automated Backup Scheduler ke Cloud Eksternal** | Pola vault lokal | `OPTIONAL` | Saat ini didukung export/import JSON lokal; sinkronisasi cloud opsional |
| **Custom Theme Wallpapers / Animated Shaders** | Preferensi visual lanjutan | `OPTIONAL` | Dihindari agar konsumsi RAM/baterai Android & keterbacaan WCAG AA tetap optimal |
| **POS / Kasir (Point of Sale)** | Modul bisnis retail | `NOT SUITABLE` | **Dikeluarkan** — di luar fokus produk WA AGENT |
| **Inventory & Manajemen Stok** | Modul bisnis retail | `NOT SUITABLE` | **Dikeluarkan** — di luar fokus produk WA AGENT |
| **HPP / COGS Calculator** | Modul bisnis retail | `NOT SUITABLE` | **Dikeluarkan** — di luar fokus produk WA AGENT |
| **Accounting / Buku Kas / Faktur Pajak** | Modul bisnis retail | `NOT SUITABLE` | **Dikeluarkan** — di luar fokus produk WA AGENT |
| **Thermal Printer (ESC/POS Bluetooth/USB)** | Modul bisnis retail | `NOT SUITABLE` | **Dikeluarkan** — di luar fokus produk WA AGENT |
