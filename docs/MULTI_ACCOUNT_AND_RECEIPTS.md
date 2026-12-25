# Multi-Account Isolation & Read Receipt Governance

## Multi-Account Isolation
Each account created in Vortex receives:
- Separate auth directory: `data/accounts/<accountId>/auth/`
- Separate media directory: `data/accounts/<accountId>/media/`
- Strictly scoped SQLite rows (`account_id` foreign key with `ON DELETE CASCADE`)
- Independent config, plugin toggles, encrypted Gemini API key, and read-receipt policy.

Host capacity is calculated dynamically in `computeDynamicCapacity()` from OS total/free RAM and CPU cores — there is no hardcoded account cap.

## Read Receipt Governance (Adapted from `itsmecuya/wa-agent`)
Every incoming message tracks four separate timestamps:
1. `receivedAt` — Received on the Baileys socket.
2. `persistedAt` — Written to local SQLite.
3. `viewedInInboxAt` — Opened locally in Studio Inbox.
4. `receiptSentAt` — `sock.readMessages(keys)` actually transmitted to WhatsApp.

Default policy per account is **`never`**:
- **`never`**: Never sends automatic or manual read receipts.
- **`manual`**: Only sends receipts when the user clicks **Mark Read on WA**.
- **`auto_commands`**: Sends receipts only for messages executing a bot command.
- **`auto_all`**: Sends receipts for all incoming messages.

Opening a conversation in Studio Inbox (`GET /api/accounts/:id/chats/:chatId/messages`) **only** updates `viewedInInboxAt` and holds zero references to `WASocket`.
