# Changelog

## 1.0.0 — WA AGENT (`wa.agent.cuya`)
- Rebranded official product identity to **WA AGENT** (`wa.agent.cuya`, version `1.0.0`, versionCode `1`) with original geometric **W+A** vector logo, favicon, and Android adaptive launcher icons.
- Adopted **CUYARA Core Light Liquid Glass × Material You** design system as the default theme (5 Material You palettes: `Iris Glass`, `Nordic Sky`, `Mineral Moss`, `Warm Pearl`, `Studio Silver`), collapsible grouped sidebar, mobile bottom nav & Quick Actions sheet, and `Beginner` / `Technical` experience modes.
- Added **`docs/FEATURE_ADAPTATION_MATRIX.md`** attributing `itsmecuya/CUYARA-Core` (CCPL v1.0) and excluding non-bot retail/POS/accounting modules.
- **View Once Automation Fix**: Fixed `.save` and `.vv me` delivery confirmation (`confirmed && messageId` verified before replying success), added explicit destination mode (`OWNER_DM`, `SELF_CHAT`, `CUSTOM_JID` without assuming owner === bot), added automatic **Reaction** and **Single-Character Reply** triggers strictly for genuine View Once messages, and added shared download & delivery deduplication while keeping `readReceiptPolicy: 'never'`.
- Added SQLite-backed **Automation Studio** (IF/ELSE rules, anti-loop protection, execution logs), **AFK & Business Hours** (`Asia/Jakarta`, cooldown anti-spam), **Personal Vault** (local categories, search, JSON export/import), and SHA-256 plugin integrity digests.
- Preserved backward-compatible local storage path (`data/`) so existing linked WhatsApp sessions and SQLite caches remain intact.
