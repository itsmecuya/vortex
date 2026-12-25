import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_ACCOUNT_CONFIG,
  type AccessListFeature,
  type AccessListRuleRecord,
  type AccessListType,
  type AccountConfig,
  type AccountRecord,
  type AutoForwardLogRecord,
  type AutomationLog,
  type AutomationRule,
  type ChannelFollowStateRecord,
  type ContactRecord,
  type ConversationSummary,
  type GroupPolicyRecord,
  type MediaFilterRuleRecord,
  type MessageKind,
  type QuotedRef,
  type ReminderRecord,
  type StatusItemRecord,
  type StickerBindingRecord,
  type StoredMedia,
  type StoredMessage,
  type StoryPublishRecord,
  type SyncStatusRecord,
  type VaultItem,
} from './types.ts';
import { SecretVault, resolveSafeSubpath } from './security.ts';

export class VortexDatabase {
  private readonly db: DatabaseSync;
  public readonly vault: SecretVault;
  public readonly dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.vault = new SecretVault(this.dataDir);
    const dbPath = resolveSafeSubpath(this.dataDir, 'vortex.sqlite');
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at INTEGER NOT NULL
      );
    `);

    const applied = new Set<number>(
      (this.db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map(
        (r) => r.version
      )
    );

    const migrations: Array<{ version: number; sql: string }> = [
      {
        version: 1,
        sql: `
          CREATE TABLE IF NOT EXISTS accounts (
            id TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            phone_number TEXT,
            enabled INTEGER NOT NULL DEFAULT 1,
            config_json TEXT NOT NULL,
            plugin_states_json TEXT NOT NULL DEFAULT '{}',
            encrypted_gemini_key TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );

          CREATE TABLE IF NOT EXISTS conversations (
            account_id TEXT NOT NULL,
            chat_id TEXT NOT NULL,
            chat_type TEXT NOT NULL,
            display_name TEXT NOT NULL,
            last_message_text TEXT NOT NULL DEFAULT '',
            last_message_kind TEXT NOT NULL DEFAULT 'TEXT',
            last_message_from_me INTEGER NOT NULL DEFAULT 0,
            last_message_at INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (account_id, chat_id),
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE TABLE IF NOT EXISTS messages (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            chat_id TEXT NOT NULL,
            wa_message_id TEXT NOT NULL,
            sender_jid TEXT NOT NULL,
            sender_name TEXT NOT NULL,
            participant_jid TEXT,
            from_me INTEGER NOT NULL DEFAULT 0,
            is_group INTEGER NOT NULL DEFAULT 0,
            kind TEXT NOT NULL,
            text TEXT NOT NULL DEFAULT '',
            caption TEXT,
            quoted_json TEXT,
            is_view_once INTEGER NOT NULL DEFAULT 0,
            is_deleted INTEGER NOT NULL DEFAULT 0,
            edited_from_text TEXT,
            timestamp_ms INTEGER NOT NULL,
            received_at INTEGER NOT NULL,
            persisted_at INTEGER NOT NULL,
            viewed_in_inbox_at INTEGER,
            receipt_sent_at INTEGER,
            UNIQUE (account_id, chat_id, wa_message_id),
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_messages_chat_time
            ON messages(account_id, chat_id, timestamp_ms DESC);

          CREATE TABLE IF NOT EXISTS media_items (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            message_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            file_name TEXT NOT NULL,
            size_bytes INTEGER NOT NULL DEFAULT 0,
            local_path TEXT,
            available INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE,
            FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_media_message ON media_items(message_id);

          CREATE TABLE IF NOT EXISTS sticker_bindings (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            sticker_sha256 TEXT NOT NULL,
            label TEXT NOT NULL,
            command TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            UNIQUE (account_id, sticker_sha256),
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE TABLE IF NOT EXISTS reminders (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            chat_id TEXT NOT NULL,
            sender_jid TEXT NOT NULL,
            message TEXT NOT NULL,
            due_at INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            sent INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(sent, due_at);

          CREATE TABLE IF NOT EXISTS group_policies (
            account_id TEXT NOT NULL,
            group_jid TEXT NOT NULL,
            antilink INTEGER NOT NULL DEFAULT 0,
            antispam INTEGER NOT NULL DEFAULT 0,
            antitoxic INTEGER NOT NULL DEFAULT 0,
            antifake_prefixes_json TEXT NOT NULL DEFAULT '[]',
            pdm INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (account_id, group_jid),
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE TABLE IF NOT EXISTS group_warns (
            account_id TEXT NOT NULL,
            group_jid TEXT NOT NULL,
            user_jid TEXT NOT NULL,
            count INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (account_id, group_jid, user_jid),
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE TABLE IF NOT EXISTS economy_wallets (
            account_id TEXT NOT NULL,
            user_jid TEXT NOT NULL,
            name TEXT NOT NULL DEFAULT 'User',
            wallet INTEGER NOT NULL DEFAULT 500,
            bank INTEGER NOT NULL DEFAULT 0,
            streak INTEGER NOT NULL DEFAULT 0,
            last_daily_at INTEGER NOT NULL DEFAULT 0,
            last_work_at INTEGER NOT NULL DEFAULT 0,
            inventory_json TEXT NOT NULL DEFAULT '[]',
            PRIMARY KEY (account_id, user_jid),
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE TABLE IF NOT EXISTS kv_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at INTEGER NOT NULL
          );
        `,
      },
      {
        version: 2,
        sql: `
          CREATE TABLE IF NOT EXISTS automation_rules (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            name TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 1,
            scope TEXT NOT NULL DEFAULT 'all',
            match_type TEXT NOT NULL DEFAULT 'contains',
            keyword TEXT NOT NULL DEFAULT '',
            sender_filter TEXT NOT NULL DEFAULT '',
            time_start TEXT NOT NULL DEFAULT '',
            time_end TEXT NOT NULL DEFAULT '',
            response_text TEXT NOT NULL DEFAULT '',
            else_response_text TEXT NOT NULL DEFAULT '',
            cooldown_seconds INTEGER NOT NULL DEFAULT 30,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_automation_rules_account
            ON automation_rules(account_id, enabled, created_at ASC);

          CREATE TABLE IF NOT EXISTS automation_logs (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            rule_id TEXT NOT NULL,
            rule_name TEXT NOT NULL,
            chat_id TEXT NOT NULL,
            sender_jid TEXT NOT NULL,
            branch TEXT NOT NULL,
            status TEXT NOT NULL,
            detail TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_automation_logs_account
            ON automation_logs(account_id, created_at DESC);

          CREATE TABLE IF NOT EXISTS vault_items (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'note',
            title TEXT NOT NULL,
            content TEXT NOT NULL DEFAULT '',
            tags_json TEXT NOT NULL DEFAULT '[]',
            source_chat_id TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_vault_items_account
            ON vault_items(account_id, category, updated_at DESC);
        `,
      },
      {
        version: 3,
        sql: `
          CREATE TABLE IF NOT EXISTS contacts (
            account_id TEXT NOT NULL,
            jid TEXT NOT NULL,
            lid TEXT,
            phone_number TEXT,
            name TEXT,
            notify TEXT,
            verified_name TEXT,
            is_saved INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (account_id, jid),
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_contacts_account_phone
            ON contacts(account_id, phone_number);

          CREATE TABLE IF NOT EXISTS sync_status (
            account_id TEXT PRIMARY KEY,
            state TEXT NOT NULL DEFAULT 'idle',
            total_chats INTEGER NOT NULL DEFAULT 0,
            total_contacts INTEGER NOT NULL DEFAULT 0,
            total_groups INTEGER NOT NULL DEFAULT 0,
            old_messages_recovered INTEGER NOT NULL DEFAULT 0,
            new_messages INTEGER NOT NULL DEFAULT 0,
            total_media INTEGER NOT NULL DEFAULT 0,
            last_sync_at INTEGER,
            last_error TEXT,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE TABLE IF NOT EXISTS access_list_rules (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            feature TEXT NOT NULL DEFAULT 'global',
            list_type TEXT NOT NULL,
            target TEXT NOT NULL,
            label TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL,
            UNIQUE (account_id, feature, list_type, target),
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_access_list_account
            ON access_list_rules(account_id, feature, list_type);

          CREATE TABLE IF NOT EXISTS status_items (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            status_id TEXT NOT NULL,
            poster_jid TEXT NOT NULL,
            poster_name TEXT NOT NULL DEFAULT '',
            kind TEXT NOT NULL DEFAULT 'TEXT',
            mime_type TEXT,
            file_name TEXT,
            local_path TEXT,
            size_bytes INTEGER NOT NULL DEFAULT 0,
            caption TEXT,
            liked INTEGER NOT NULL DEFAULT 0,
            liked_emoji TEXT,
            downloaded INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            UNIQUE (account_id, status_id),
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_status_items_account
            ON status_items(account_id, created_at DESC);

          CREATE TABLE IF NOT EXISTS auto_forward_logs (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            source_chat_id TEXT NOT NULL,
            source_message_id TEXT NOT NULL,
            sender_jid TEXT NOT NULL,
            destination_jid TEXT NOT NULL,
            kind TEXT NOT NULL DEFAULT 'TEXT',
            status TEXT NOT NULL,
            error TEXT,
            created_at INTEGER NOT NULL,
            UNIQUE (account_id, source_message_id, destination_jid),
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_auto_forward_logs_account
            ON auto_forward_logs(account_id, created_at DESC);

          CREATE TABLE IF NOT EXISTS media_filter_rules (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            scope TEXT NOT NULL DEFAULT 'account',
            target_jid TEXT NOT NULL DEFAULT '',
            action TEXT NOT NULL DEFAULT 'allow',
            media_kinds_json TEXT NOT NULL DEFAULT '[]',
            mime_prefixes_json TEXT NOT NULL DEFAULT '[]',
            extensions_json TEXT NOT NULL DEFAULT '[]',
            min_size_bytes INTEGER,
            max_size_bytes INTEGER,
            min_duration_sec INTEGER,
            max_duration_sec INTEGER,
            enabled INTEGER NOT NULL DEFAULT 1,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE TABLE IF NOT EXISTS channel_follow_states (
            account_id TEXT NOT NULL,
            channel_jid TEXT NOT NULL,
            channel_name TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending',
            attempts INTEGER NOT NULL DEFAULT 0,
            last_attempt_at INTEGER,
            last_error TEXT,
            PRIMARY KEY (account_id, channel_jid),
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE TABLE IF NOT EXISTS story_publish_history (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            caption TEXT NOT NULL DEFAULT '',
            mime_type TEXT,
            file_name TEXT,
            size_bytes INTEGER NOT NULL DEFAULT 0,
            wa_message_id TEXT,
            status TEXT NOT NULL,
            error TEXT,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_story_publish_account
            ON story_publish_history(account_id, created_at DESC);
        `,
      },
    ];

    const recordStmt = this.db.prepare(
      'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)'
    );
    for (const m of migrations) {
      if (applied.has(m.version)) continue;
      this.db.exec('BEGIN');
      try {
        this.db.exec(m.sql);
        recordStmt.run(m.version, Date.now());
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }
  }

  close(): void {
    this.db.close();
  }

  // --- Accounts ---

  private mapAccountRow(row: Record<string, unknown>): AccountRecord {
    const parsedConfig = JSON.parse(String(row.config_json || '{}')) as Partial<AccountConfig>;
    const pluginStates = JSON.parse(String(row.plugin_states_json || '{}')) as Record<string, boolean>;
    const id = String(row.id);
    const authDir = resolveSafeSubpath(this.dataDir, 'accounts', id, 'auth');
    const hasAuthState = fs.existsSync(path.join(authDir, 'creds.json'));
    return {
      id,
      label: String(row.label),
      phoneNumber: row.phone_number ? String(row.phone_number) : null,
      enabled: Number(row.enabled) === 1,
      hasAuthState,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      config: { ...DEFAULT_ACCOUNT_CONFIG, ...parsedConfig },
      pluginStates,
      hasCustomGeminiKey: Boolean(row.encrypted_gemini_key),
    };
  }

  listAccounts(): AccountRecord[] {
    const rows = this.db.prepare('SELECT * FROM accounts ORDER BY created_at ASC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => this.mapAccountRow(r));
  }

  getAccount(accountId: string): AccountRecord | null {
    const row = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapAccountRow(row) : null;
  }

  createAccount(input: {
    id: string;
    label: string;
    config?: Partial<AccountConfig>;
    pluginStates?: Record<string, boolean>;
  }): AccountRecord {
    const now = Date.now();
    const config: AccountConfig = { ...DEFAULT_ACCOUNT_CONFIG, ...(input.config ?? {}) };
    const pluginStates = input.pluginStates ?? {};
    this.db
      .prepare(
        `INSERT INTO accounts (id, label, phone_number, enabled, config_json, plugin_states_json, created_at, updated_at)
         VALUES (?, ?, NULL, 1, ?, ?, ?, ?)`
      )
      .run(input.id, input.label, JSON.stringify(config), JSON.stringify(pluginStates), now, now);
    return this.getAccount(input.id)!;
  }

  updateAccount(
    accountId: string,
    patch: {
      label?: string;
      phoneNumber?: string | null;
      enabled?: boolean;
      config?: Partial<AccountConfig>;
      pluginStates?: Record<string, boolean>;
    }
  ): AccountRecord | null {
    const existing = this.getAccount(accountId);
    if (!existing) return null;
    const nextLabel = patch.label ?? existing.label;
    const nextPhone = patch.phoneNumber !== undefined ? patch.phoneNumber : existing.phoneNumber;
    const nextEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0;
    const nextConfig: AccountConfig = { ...existing.config, ...(patch.config ?? {}) };
    const nextPlugins = patch.pluginStates ? { ...existing.pluginStates, ...patch.pluginStates } : existing.pluginStates;
    this.db
      .prepare(
        `UPDATE accounts
         SET label = ?, phone_number = ?, enabled = ?, config_json = ?, plugin_states_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextLabel,
        nextPhone,
        nextEnabled,
        JSON.stringify(nextConfig),
        JSON.stringify(nextPlugins),
        Date.now(),
        accountId
      );
    return this.getAccount(accountId);
  }

  setAccountGeminiKey(accountId: string, apiKey: string | null): void {
    const encrypted = apiKey && apiKey.trim() ? this.vault.encrypt(apiKey.trim()) : null;
    this.db
      .prepare('UPDATE accounts SET encrypted_gemini_key = ?, updated_at = ? WHERE id = ?')
      .run(encrypted, Date.now(), accountId);
  }

  getAccountGeminiKey(accountId: string): string | null {
    const row = this.db
      .prepare('SELECT encrypted_gemini_key FROM accounts WHERE id = ?')
      .get(accountId) as { encrypted_gemini_key: string | null } | undefined;
    if (!row?.encrypted_gemini_key) return null;
    return this.vault.decrypt(row.encrypted_gemini_key);
  }

  deleteAccount(accountId: string): boolean {
    const info = this.db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId);
    return Number(info.changes) > 0;
  }

  // --- Messages & Conversations (deduplicated, paginated) ---

  upsertMessage(input: {
    id: string;
    accountId: string;
    chatId: string;
    chatType: ConversationSummary['chatType'];
    displayName: string;
    waMessageId: string;
    senderJid: string;
    senderName: string;
    participantJid?: string | null;
    fromMe: boolean;
    isGroup: boolean;
    kind: MessageKind;
    text: string;
    caption?: string | null;
    quoted?: QuotedRef | null;
    isViewOnce?: boolean;
    timestampMs: number;
    receivedAt?: number;
    media?: Omit<StoredMedia, 'messageId' | 'accountId'> | null;
  }): { inserted: boolean; message: StoredMessage } {
    const now = Date.now();
    const receivedAt = input.receivedAt ?? now;

    const existing = this.db
      .prepare('SELECT id FROM messages WHERE account_id = ? AND chat_id = ? AND wa_message_id = ?')
      .get(input.accountId, input.chatId, input.waMessageId) as { id: string } | undefined;

    let inserted = false;
    let messageId = input.id;

    if (existing) {
      messageId = existing.id;
    } else {
      this.db
        .prepare(
          `INSERT INTO messages (
            id, account_id, chat_id, wa_message_id, sender_jid, sender_name, participant_jid,
            from_me, is_group, kind, text, caption, quoted_json, is_view_once, is_deleted,
            timestamp_ms, received_at, persisted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
        )
        .run(
          messageId,
          input.accountId,
          input.chatId,
          input.waMessageId,
          input.senderJid,
          input.senderName,
          input.participantJid ?? null,
          input.fromMe ? 1 : 0,
          input.isGroup ? 1 : 0,
          input.kind,
          input.text,
          input.caption ?? null,
          input.quoted ? JSON.stringify(input.quoted) : null,
          input.isViewOnce ? 1 : 0,
          input.timestampMs,
          receivedAt,
          now
        );
      inserted = true;

      if (input.media) {
        this.db
          .prepare(
            `INSERT OR IGNORE INTO media_items (
              id, account_id, message_id, kind, mime_type, file_name, size_bytes, local_path, available, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            input.media.id,
            input.accountId,
            messageId,
            input.media.kind,
            input.media.mimeType,
            input.media.fileName,
            input.media.sizeBytes,
            input.media.localPath,
            input.media.available ? 1 : 0,
            input.media.createdAt
          );
      }
    }

    const preview = input.text || input.caption || `[${input.kind}]`;
    this.db
      .prepare(
        `INSERT INTO conversations (
          account_id, chat_id, chat_type, display_name, last_message_text,
          last_message_kind, last_message_from_me, last_message_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(account_id, chat_id) DO UPDATE SET
          display_name = CASE WHEN excluded.display_name != '' AND excluded.display_name != excluded.chat_id THEN excluded.display_name ELSE conversations.display_name END,
          last_message_text = CASE WHEN excluded.last_message_at >= conversations.last_message_at THEN excluded.last_message_text ELSE conversations.last_message_text END,
          last_message_kind = CASE WHEN excluded.last_message_at >= conversations.last_message_at THEN excluded.last_message_kind ELSE conversations.last_message_kind END,
          last_message_from_me = CASE WHEN excluded.last_message_at >= conversations.last_message_at THEN excluded.last_message_from_me ELSE conversations.last_message_from_me END,
          last_message_at = MAX(conversations.last_message_at, excluded.last_message_at),
          updated_at = excluded.updated_at`
      )
      .run(
        input.accountId,
        input.chatId,
        input.chatType,
        input.displayName || input.chatId,
        preview.slice(0, 200),
        input.kind,
        input.fromMe ? 1 : 0,
        input.timestampMs,
        now
      );

    return { inserted, message: this.getMessageById(messageId)! };
  }

  upsertConversationMetadata(input: {
    accountId: string;
    chatId: string;
    chatType: ConversationSummary['chatType'];
    displayName: string;
    lastMessageAt?: number;
  }): void {
    const cleanName = input.displayName.trim();
    if (!input.chatId || input.chatId === 'status@broadcast') return;
    const now = Date.now();
    const ts = input.lastMessageAt && Number.isFinite(input.lastMessageAt) ? input.lastMessageAt : 0;
    this.db
      .prepare(
        `INSERT INTO conversations (
          account_id, chat_id, chat_type, display_name, last_message_text,
          last_message_kind, last_message_from_me, last_message_at, updated_at
        ) VALUES (?, ?, ?, ?, '', 'SYSTEM', 0, ?, ?)
        ON CONFLICT(account_id, chat_id) DO UPDATE SET
          chat_type = excluded.chat_type,
          display_name = CASE
            WHEN excluded.display_name != '' AND excluded.display_name != excluded.chat_id
            THEN excluded.display_name
            ELSE conversations.display_name
          END,
          last_message_at = MAX(conversations.last_message_at, excluded.last_message_at),
          updated_at = excluded.updated_at`
      )
      .run(input.accountId, input.chatId, input.chatType, cleanName || input.chatId, ts, now);
  }

  private mapMessageRow(row: Record<string, unknown>, media?: StoredMedia | null): StoredMessage {
    return {
      id: String(row.id),
      accountId: String(row.account_id),
      chatId: String(row.chat_id),
      waMessageId: String(row.wa_message_id),
      senderJid: String(row.sender_jid),
      senderName: String(row.sender_name),
      participantJid: row.participant_jid ? String(row.participant_jid) : null,
      fromMe: Number(row.from_me) === 1,
      isGroup: Number(row.is_group) === 1,
      kind: String(row.kind) as MessageKind,
      text: String(row.text),
      caption: row.caption ? String(row.caption) : null,
      quoted: row.quoted_json ? (JSON.parse(String(row.quoted_json)) as QuotedRef) : null,
      media: media ?? null,
      isViewOnce: Number(row.is_view_once) === 1,
      isDeleted: Number(row.is_deleted) === 1,
      editedFromText: row.edited_from_text ? String(row.edited_from_text) : null,
      timestampMs: Number(row.timestamp_ms),
      receivedAt: Number(row.received_at),
      persistedAt: Number(row.persisted_at),
      viewedInInboxAt: row.viewed_in_inbox_at ? Number(row.viewed_in_inbox_at) : null,
      receiptSentAt: row.receipt_sent_at ? Number(row.receipt_sent_at) : null,
    };
  }

  private getMediaForMessageIds(messageIds: string[]): Map<string, StoredMedia> {
    const map = new Map<string, StoredMedia>();
    if (messageIds.length === 0) return map;
    const placeholders = messageIds.map(() => '?').join(',');
    const rows = this.db
      .prepare(`SELECT * FROM media_items WHERE message_id IN (${placeholders})`)
      .all(...messageIds) as Array<Record<string, unknown>>;
    for (const r of rows) {
      map.set(String(r.message_id), {
        id: String(r.id),
        accountId: String(r.account_id),
        messageId: String(r.message_id),
        kind: String(r.kind) as MessageKind,
        mimeType: String(r.mime_type),
        fileName: String(r.file_name),
        sizeBytes: Number(r.size_bytes),
        localPath: r.local_path ? String(r.local_path) : null,
        available: Number(r.available) === 1,
        createdAt: Number(r.created_at),
      });
    }
    return map;
  }

  getMessageById(id: string): StoredMessage | null {
    const row = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    const mediaMap = this.getMediaForMessageIds([id]);
    return this.mapMessageRow(row, mediaMap.get(id) ?? null);
  }

  getMessageByWaId(accountId: string, chatId: string, waMessageId: string): StoredMessage | null {
    const row = this.db
      .prepare('SELECT * FROM messages WHERE account_id = ? AND chat_id = ? AND wa_message_id = ?')
      .get(accountId, chatId, waMessageId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const id = String(row.id);
    const mediaMap = this.getMediaForMessageIds([id]);
    return this.mapMessageRow(row, mediaMap.get(id) ?? null);
  }

  markMessageDeleted(accountId: string, chatId: string, waMessageId: string): StoredMessage | null {
    const existing = this.getMessageByWaId(accountId, chatId, waMessageId);
    if (!existing) return null;
    this.db.prepare('UPDATE messages SET is_deleted = 1 WHERE id = ?').run(existing.id);
    return this.getMessageById(existing.id);
  }

  recordMessageEdit(accountId: string, chatId: string, waMessageId: string, newText: string): {
    before: string;
    after: string;
    message: StoredMessage;
  } | null {
    const existing = this.getMessageByWaId(accountId, chatId, waMessageId);
    if (!existing) return null;
    const before = existing.text;
    if (before === newText) return null;
    this.db
      .prepare('UPDATE messages SET edited_from_text = COALESCE(edited_from_text, ?), text = ? WHERE id = ?')
      .run(before, newText, existing.id);
    return { before, after: newText, message: this.getMessageById(existing.id)! };
  }

  listConversations(
    accountId: string,
    opts?: { search?: string; filter?: 'ALL' | 'PRIVATE' | 'GROUP' | 'UNREAD'; limit?: number; offset?: number }
  ): { total: number; items: ConversationSummary[] } {
    const limit = Math.max(1, Math.min(200, opts?.limit ?? 50));
    const offset = Math.max(0, opts?.offset ?? 0);
    const q = opts?.search?.trim() ? `%${opts.search.trim().toLowerCase()}%` : null;

    const where: string[] = ['c.account_id = ?'];
    const params: Array<string | number> = [accountId];
    if (q) {
      where.push('(LOWER(c.display_name) LIKE ? OR LOWER(c.chat_id) LIKE ? OR LOWER(c.last_message_text) LIKE ?)');
      params.push(q, q, q);
    }
    if (opts?.filter === 'PRIVATE') {
      where.push("c.chat_type IN ('PRIVATE', 'UNSAVED')");
    } else if (opts?.filter === 'GROUP') {
      where.push("c.chat_type = 'GROUP'");
    }

    const having =
      opts?.filter === 'UNREAD' ? 'HAVING unread_in_inbox_count > 0' : '';

    const sql = `
      SELECT
        c.account_id,
        c.chat_id,
        c.chat_type,
        c.display_name,
        c.last_message_text,
        c.last_message_kind,
        c.last_message_from_me,
        c.last_message_at,
        COUNT(m.id) AS message_count,
        SUM(CASE WHEN m.from_me = 0 AND m.viewed_in_inbox_at IS NULL THEN 1 ELSE 0 END) AS unread_in_inbox_count,
        SUM(CASE WHEN m.from_me = 0 AND m.receipt_sent_at IS NULL THEN 1 ELSE 0 END) AS pending_receipt_count
      FROM conversations c
      LEFT JOIN messages m ON m.account_id = c.account_id AND m.chat_id = c.chat_id
      WHERE ${where.join(' AND ')}
      GROUP BY c.account_id, c.chat_id
      ${having}
      ORDER BY c.last_message_at DESC
      LIMIT ? OFFSET ?
    `;

    const rows = this.db.prepare(sql).all(...params, limit, offset) as Array<Record<string, unknown>>;
    const countSql =
      opts?.filter === 'UNREAD'
        ? `SELECT COUNT(*) AS cnt FROM (
            SELECT c.chat_id,
              SUM(CASE WHEN m.from_me = 0 AND m.viewed_in_inbox_at IS NULL THEN 1 ELSE 0 END) AS unread_in_inbox_count
            FROM conversations c
            LEFT JOIN messages m ON m.account_id = c.account_id AND m.chat_id = c.chat_id
            WHERE ${where.join(' AND ')}
            GROUP BY c.account_id, c.chat_id
            HAVING unread_in_inbox_count > 0
          )`
        : `SELECT COUNT(*) AS cnt FROM conversations c WHERE ${where.join(' AND ')}`;
    const countRow = this.db.prepare(countSql).get(...params) as { cnt: number };

    return {
      total: Number(countRow.cnt),
      items: rows.map((r) => ({
        accountId: String(r.account_id),
        chatId: String(r.chat_id),
        chatType: String(r.chat_type) as ConversationSummary['chatType'],
        displayName: String(r.display_name),
        lastMessageText: String(r.last_message_text),
        lastMessageKind: String(r.last_message_kind) as MessageKind,
        lastMessageFromMe: Number(r.last_message_from_me) === 1,
        lastMessageAt: Number(r.last_message_at),
        messageCount: Number(r.message_count),
        unreadInInboxCount: Number(r.unread_in_inbox_count ?? 0),
        pendingReceiptCount: Number(r.pending_receipt_count ?? 0),
      })),
    };
  }

  listMessages(
    accountId: string,
    chatId: string,
    opts?: { limit?: number; offset?: number }
  ): { total: number; items: StoredMessage[] } {
    const limit = Math.max(1, Math.min(200, opts?.limit ?? 60));
    const offset = Math.max(0, opts?.offset ?? 0);

    const countRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM messages WHERE account_id = ? AND chat_id = ?')
      .get(accountId, chatId) as { cnt: number };

    const rows = this.db
      .prepare(
        `SELECT * FROM messages
         WHERE account_id = ? AND chat_id = ?
         ORDER BY timestamp_ms DESC
         LIMIT ? OFFSET ?`
      )
      .all(accountId, chatId, limit, offset) as Array<Record<string, unknown>>;

    const mediaMap = this.getMediaForMessageIds(rows.map((r) => String(r.id)));
    return {
      total: Number(countRow.cnt),
      items: rows.reverse().map((r) => this.mapMessageRow(r, mediaMap.get(String(r.id)) ?? null)),
    };
  }

  // Strictly LOCAL Studio Inbox view state — NEVER sends a WhatsApp read receipt!
  markChatViewedLocally(accountId: string, chatId: string): number {
    const now = Date.now();
    const info = this.db
      .prepare(
        `UPDATE messages
         SET viewed_in_inbox_at = ?
         WHERE account_id = ? AND chat_id = ? AND from_me = 0 AND viewed_in_inbox_at IS NULL`
      )
      .run(now, accountId, chatId);
    return Number(info.changes);
  }

  // Lists message keys that have NOT yet had a WhatsApp read receipt sent
  getMessagesPendingReadReceipt(
    accountId: string,
    chatId: string,
    messageIds?: string[]
  ): Array<{ id: string; waMessageId: string; chatId: string; participantJid: string | null }> {
    if (messageIds && messageIds.length > 0) {
      const placeholders = messageIds.map(() => '?').join(',');
      const rows = this.db
        .prepare(
          `SELECT id, wa_message_id, chat_id, participant_jid
           FROM messages
           WHERE account_id = ? AND chat_id = ? AND from_me = 0 AND receipt_sent_at IS NULL
             AND wa_message_id IN (${placeholders})`
        )
        .all(accountId, chatId, ...messageIds) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        id: String(r.id),
        waMessageId: String(r.wa_message_id),
        chatId: String(r.chat_id),
        participantJid: r.participant_jid ? String(r.participant_jid) : null,
      }));
    }

    const rows = this.db
      .prepare(
        `SELECT id, wa_message_id, chat_id, participant_jid
         FROM messages
         WHERE account_id = ? AND chat_id = ? AND from_me = 0 AND receipt_sent_at IS NULL
         ORDER BY timestamp_ms ASC
         LIMIT 50`
      )
      .all(accountId, chatId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      waMessageId: String(r.wa_message_id),
      chatId: String(r.chat_id),
      participantJid: r.participant_jid ? String(r.participant_jid) : null,
    }));
  }

  markReceiptsSent(accountId: string, chatId: string, waMessageIds: string[]): number {
    if (waMessageIds.length === 0) return 0;
    const now = Date.now();
    const placeholders = waMessageIds.map(() => '?').join(',');
    const info = this.db
      .prepare(
        `UPDATE messages
         SET receipt_sent_at = COALESCE(receipt_sent_at, ?)
         WHERE account_id = ? AND chat_id = ? AND wa_message_id IN (${placeholders})`
      )
      .run(now, accountId, chatId, ...waMessageIds);
    return Number(info.changes);
  }

  deleteConversation(accountId: string, chatId: string): boolean {
    const mediaRows = this.db
      .prepare(
        `SELECT mi.local_path FROM media_items mi
         JOIN messages m ON m.id = mi.message_id
         WHERE m.account_id = ? AND m.chat_id = ? AND mi.local_path IS NOT NULL`
      )
      .all(accountId, chatId) as Array<{ local_path: string }>;

    const mediaBase = resolveSafeSubpath(this.dataDir, 'accounts', accountId, 'media');
    for (const row of mediaRows) {
      try {
        const candidate = path.isAbsolute(row.local_path)
          ? resolveSafeSubpath(mediaBase, path.basename(row.local_path))
          : resolveSafeSubpath(mediaBase, row.local_path);
        if (fs.existsSync(candidate)) fs.unlinkSync(candidate);
      } catch {
        // Ignore cleanup or traversal errors
      }
    }

    this.db.prepare('DELETE FROM messages WHERE account_id = ? AND chat_id = ?').run(accountId, chatId);
    const info = this.db
      .prepare('DELETE FROM conversations WHERE account_id = ? AND chat_id = ?')
      .run(accountId, chatId);
    return Number(info.changes) > 0;
  }

  getMediaById(accountId: string, mediaId: string): StoredMedia | null {
    const row = this.db
      .prepare('SELECT * FROM media_items WHERE account_id = ? AND id = ?')
      .get(accountId, mediaId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      accountId: String(row.account_id),
      messageId: String(row.message_id),
      kind: String(row.kind) as MessageKind,
      mimeType: String(row.mime_type),
      fileName: String(row.file_name),
      sizeBytes: Number(row.size_bytes),
      localPath: row.local_path ? String(row.local_path) : null,
      available: Number(row.available) === 1,
      createdAt: Number(row.created_at),
    };
  }

  getMediaStorageUsage(accountId: string): { count: number; totalBytes: number } {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS total FROM media_items WHERE account_id = ? AND available = 1')
      .get(accountId) as { cnt: number; total: number };
    return { count: Number(row.cnt), totalBytes: Number(row.total) };
  }

  // --- Sticker Command Bindings ---

  listStickerBindings(accountId: string): StickerBindingRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM sticker_bindings WHERE account_id = ? ORDER BY created_at DESC')
      .all(accountId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      stickerSha256: String(r.sticker_sha256),
      label: String(r.label),
      command: String(r.command),
      createdAt: Number(r.created_at),
    }));
  }

  upsertStickerBinding(input: {
    id: string;
    accountId: string;
    stickerSha256: string;
    label: string;
    command: string;
  }): StickerBindingRecord {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO sticker_bindings (id, account_id, sticker_sha256, label, command, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, sticker_sha256) DO UPDATE SET
           label = excluded.label,
           command = excluded.command`
      )
      .run(input.id, input.accountId, input.stickerSha256, input.label, input.command, now);
    return this.listStickerBindings(input.accountId).find((b) => b.stickerSha256 === input.stickerSha256)!;
  }

  deleteStickerBinding(accountId: string, id: string): boolean {
    const info = this.db
      .prepare('DELETE FROM sticker_bindings WHERE account_id = ? AND id = ?')
      .run(accountId, id);
    return Number(info.changes) > 0;
  }

  // --- Reminders ---

  addReminder(input: Omit<ReminderRecord, 'sent'>): ReminderRecord {
    this.db
      .prepare(
        `INSERT INTO reminders (id, account_id, chat_id, sender_jid, message, due_at, created_at, sent)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
      )
      .run(
        input.id,
        input.accountId,
        input.chatId,
        input.senderJid,
        input.message,
        input.dueAt,
        input.createdAt
      );
    return { ...input, sent: false };
  }

  listPendingReminders(accountId: string, chatId?: string): ReminderRecord[] {
    const rows = (chatId
      ? this.db
          .prepare('SELECT * FROM reminders WHERE account_id = ? AND chat_id = ? AND sent = 0 ORDER BY due_at ASC')
          .all(accountId, chatId)
      : this.db
          .prepare('SELECT * FROM reminders WHERE account_id = ? AND sent = 0 ORDER BY due_at ASC')
          .all(accountId)) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      chatId: String(r.chat_id),
      senderJid: String(r.sender_jid),
      message: String(r.message),
      dueAt: Number(r.due_at),
      createdAt: Number(r.created_at),
      sent: Number(r.sent) === 1,
    }));
  }

  getDueReminders(now = Date.now()): ReminderRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM reminders WHERE sent = 0 AND due_at <= ? ORDER BY due_at ASC LIMIT 25')
      .all(now) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      chatId: String(r.chat_id),
      senderJid: String(r.sender_jid),
      message: String(r.message),
      dueAt: Number(r.due_at),
      createdAt: Number(r.created_at),
      sent: false,
    }));
  }

  markReminderSent(id: string): void {
    this.db.prepare('UPDATE reminders SET sent = 1 WHERE id = ?').run(id);
  }

  deleteReminder(accountId: string, id: string): boolean {
    const info = this.db.prepare('DELETE FROM reminders WHERE account_id = ? AND id = ?').run(accountId, id);
    return Number(info.changes) > 0;
  }

  // --- Group Policies & Warns ---

  getGroupPolicy(accountId: string, groupJid: string): GroupPolicyRecord {
    const row = this.db
      .prepare('SELECT * FROM group_policies WHERE account_id = ? AND group_jid = ?')
      .get(accountId, groupJid) as Record<string, unknown> | undefined;
    if (!row) {
      return {
        accountId,
        groupJid,
        antilink: false,
        antispam: false,
        antitoxic: false,
        antifakePrefixes: [],
        pdm: false,
        updatedAt: 0,
      };
    }
    return {
      accountId,
      groupJid,
      antilink: Number(row.antilink) === 1,
      antispam: Number(row.antispam) === 1,
      antitoxic: Number(row.antitoxic) === 1,
      antifakePrefixes: JSON.parse(String(row.antifake_prefixes_json || '[]')) as string[],
      pdm: Number(row.pdm) === 1,
      updatedAt: Number(row.updated_at),
    };
  }

  updateGroupPolicy(
    accountId: string,
    groupJid: string,
    patch: Partial<Omit<GroupPolicyRecord, 'accountId' | 'groupJid' | 'updatedAt'>>
  ): GroupPolicyRecord {
    const cur = this.getGroupPolicy(accountId, groupJid);
    const next = { ...cur, ...patch, updatedAt: Date.now() };
    this.db
      .prepare(
        `INSERT INTO group_policies (account_id, group_jid, antilink, antispam, antitoxic, antifake_prefixes_json, pdm, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, group_jid) DO UPDATE SET
           antilink = excluded.antilink,
           antispam = excluded.antispam,
           antitoxic = excluded.antitoxic,
           antifake_prefixes_json = excluded.antifake_prefixes_json,
           pdm = excluded.pdm,
           updated_at = excluded.updated_at`
      )
      .run(
        accountId,
        groupJid,
        next.antilink ? 1 : 0,
        next.antispam ? 1 : 0,
        next.antitoxic ? 1 : 0,
        JSON.stringify(next.antifakePrefixes),
        next.pdm ? 1 : 0,
        next.updatedAt
      );
    return next;
  }

  listGroupPolicies(accountId: string): GroupPolicyRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM group_policies WHERE account_id = ? ORDER BY updated_at DESC')
      .all(accountId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      accountId: String(row.account_id),
      groupJid: String(row.group_jid),
      antilink: Number(row.antilink) === 1,
      antispam: Number(row.antispam) === 1,
      antitoxic: Number(row.antitoxic) === 1,
      antifakePrefixes: JSON.parse(String(row.antifake_prefixes_json || '[]')) as string[],
      pdm: Number(row.pdm) === 1,
      updatedAt: Number(row.updated_at),
    }));
  }

  incrementWarn(accountId: string, groupJid: string, userJid: string): number {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO group_warns (account_id, group_jid, user_jid, count, updated_at)
         VALUES (?, ?, ?, 1, ?)
         ON CONFLICT(account_id, group_jid, user_jid) DO UPDATE SET
           count = group_warns.count + 1,
           updated_at = excluded.updated_at`
      )
      .run(accountId, groupJid, userJid, now);
    return this.getWarnCount(accountId, groupJid, userJid);
  }

  getWarnCount(accountId: string, groupJid: string, userJid: string): number {
    const row = this.db
      .prepare('SELECT count FROM group_warns WHERE account_id = ? AND group_jid = ? AND user_jid = ?')
      .get(accountId, groupJid, userJid) as { count: number } | undefined;
    return row ? Number(row.count) : 0;
  }

  resetWarn(accountId: string, groupJid: string, userJid: string): void {
    this.db
      .prepare('DELETE FROM group_warns WHERE account_id = ? AND group_jid = ? AND user_jid = ?')
      .run(accountId, groupJid, userJid);
  }

  // --- Economy ---

  getWallet(accountId: string, userJid: string, name = 'User'): {
    accountId: string;
    userJid: string;
    name: string;
    wallet: number;
    bank: number;
    streak: number;
    lastDailyAt: number;
    lastWorkAt: number;
    inventory: string[];
  } {
    const row = this.db
      .prepare('SELECT * FROM economy_wallets WHERE account_id = ? AND user_jid = ?')
      .get(accountId, userJid) as Record<string, unknown> | undefined;
    if (!row) {
      this.db
        .prepare(
          'INSERT INTO economy_wallets (account_id, user_jid, name, wallet, bank, streak, last_daily_at, last_work_at, inventory_json) VALUES (?, ?, ?, 500, 0, 0, 0, 0, ?)'
        )
        .run(accountId, userJid, name, '[]');
      return {
        accountId,
        userJid,
        name,
        wallet: 500,
        bank: 0,
        streak: 0,
        lastDailyAt: 0,
        lastWorkAt: 0,
        inventory: [],
      };
    }
    return {
      accountId,
      userJid,
      name: String(row.name),
      wallet: Number(row.wallet),
      bank: Number(row.bank),
      streak: Number(row.streak),
      lastDailyAt: Number(row.last_daily_at),
      lastWorkAt: Number(row.last_work_at),
      inventory: JSON.parse(String(row.inventory_json || '[]')) as string[],
    };
  }

  updateWallet(
    accountId: string,
    userJid: string,
    patch: Partial<{
      name: string;
      wallet: number;
      bank: number;
      streak: number;
      lastDailyAt: number;
      lastWorkAt: number;
      inventory: string[];
    }>
  ): void {
    const cur = this.getWallet(accountId, userJid, patch.name ?? 'User');
    this.db
      .prepare(
        `UPDATE economy_wallets
         SET name = ?, wallet = ?, bank = ?, streak = ?, last_daily_at = ?, last_work_at = ?, inventory_json = ?
         WHERE account_id = ? AND user_jid = ?`
      )
      .run(
        patch.name ?? cur.name,
        Math.max(0, Math.floor(patch.wallet ?? cur.wallet)),
        Math.max(0, Math.floor(patch.bank ?? cur.bank)),
        Math.max(0, Math.floor(patch.streak ?? cur.streak)),
        patch.lastDailyAt ?? cur.lastDailyAt,
        patch.lastWorkAt ?? cur.lastWorkAt,
        JSON.stringify(patch.inventory ?? cur.inventory),
        accountId,
        userJid
      );
  }

  getLeaderboard(accountId: string, limit = 10): Array<{ name: string; userJid: string; total: number }> {
    const rows = this.db
      .prepare(
        'SELECT name, user_jid, (wallet + bank) AS total FROM economy_wallets WHERE account_id = ? ORDER BY total DESC LIMIT ?'
      )
      .all(accountId, Math.max(1, Math.min(25, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      name: String(r.name),
      userJid: String(r.user_jid),
      total: Number(r.total),
    }));
  }

  // --- KV settings ---

  getKv(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM kv_settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  setKv(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO kv_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, value, Date.now());
  }

  getDatabaseStats(): {
    accounts: number;
    conversations: number;
    messages: number;
    mediaItems: number;
    sizeBytes: number;
  } {
    const accounts = Number((this.db.prepare('SELECT COUNT(*) AS c FROM accounts').get() as { c: number }).c);
    const conversations = Number(
      (this.db.prepare('SELECT COUNT(*) AS c FROM conversations').get() as { c: number }).c
    );
    const messages = Number((this.db.prepare('SELECT COUNT(*) AS c FROM messages').get() as { c: number }).c);
    const mediaItems = Number(
      (this.db.prepare('SELECT COUNT(*) AS c FROM media_items').get() as { c: number }).c
    );
    const dbPath = resolveSafeSubpath(this.dataDir, 'vortex.sqlite');
    const sizeBytes = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
    return { accounts, conversations, messages, mediaItems, sizeBytes };
  }

  // --- Automation Studio (Rules & Logs) ---

  private mapAutomationRule(r: Record<string, unknown>): AutomationRule {
    return {
      id: String(r.id),
      accountId: String(r.account_id),
      name: String(r.name),
      enabled: Number(r.enabled) === 1,
      scope: (String(r.scope || 'all') as AutomationRule['scope']),
      matchType: (String(r.match_type || 'contains') as AutomationRule['matchType']),
      keyword: String(r.keyword || ''),
      senderFilter: String(r.sender_filter || ''),
      timeStart: String(r.time_start || ''),
      timeEnd: String(r.time_end || ''),
      responseText: String(r.response_text || ''),
      elseResponseText: String(r.else_response_text || ''),
      cooldownSeconds: Number(r.cooldown_seconds ?? 30),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  listAutomationRules(accountId: string): AutomationRule[] {
    const rows = this.db
      .prepare('SELECT * FROM automation_rules WHERE account_id = ? ORDER BY created_at ASC')
      .all(accountId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAutomationRule(r));
  }

  createAutomationRule(
    input: Omit<AutomationRule, 'createdAt' | 'updatedAt'>
  ): AutomationRule {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO automation_rules (
          id, account_id, name, enabled, scope, match_type, keyword, sender_filter,
          time_start, time_end, response_text, else_response_text, cooldown_seconds, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.id,
        input.accountId,
        input.name.trim(),
        input.enabled ? 1 : 0,
        input.scope,
        input.matchType,
        input.keyword,
        input.senderFilter,
        input.timeStart,
        input.timeEnd,
        input.responseText,
        input.elseResponseText,
        Math.max(0, Math.floor(input.cooldownSeconds)),
        now,
        now
      );
    const row = this.db.prepare('SELECT * FROM automation_rules WHERE id = ?').get(input.id) as Record<string, unknown>;
    return this.mapAutomationRule(row);
  }

  updateAutomationRule(
    accountId: string,
    ruleId: string,
    patch: Partial<Omit<AutomationRule, 'id' | 'accountId' | 'createdAt' | 'updatedAt'>>
  ): AutomationRule | null {
    const curRow = this.db
      .prepare('SELECT * FROM automation_rules WHERE account_id = ? AND id = ?')
      .get(accountId, ruleId) as Record<string, unknown> | undefined;
    if (!curRow) return null;
    const cur = this.mapAutomationRule(curRow);
    const next: AutomationRule = {
      ...cur,
      ...patch,
      updatedAt: Date.now(),
    };
    this.db
      .prepare(
        `UPDATE automation_rules SET
          name = ?, enabled = ?, scope = ?, match_type = ?, keyword = ?, sender_filter = ?,
          time_start = ?, time_end = ?, response_text = ?, else_response_text = ?, cooldown_seconds = ?, updated_at = ?
         WHERE account_id = ? AND id = ?`
      )
      .run(
        next.name.trim(),
        next.enabled ? 1 : 0,
        next.scope,
        next.matchType,
        next.keyword,
        next.senderFilter,
        next.timeStart,
        next.timeEnd,
        next.responseText,
        next.elseResponseText,
        Math.max(0, Math.floor(next.cooldownSeconds)),
        next.updatedAt,
        accountId,
        ruleId
      );
    return next;
  }

  deleteAutomationRule(accountId: string, ruleId: string): boolean {
    const info = this.db
      .prepare('DELETE FROM automation_rules WHERE account_id = ? AND id = ?')
      .run(accountId, ruleId);
    return Number(info.changes) > 0;
  }

  addAutomationLog(input: Omit<AutomationLog, 'createdAt'>): AutomationLog {
    const createdAt = Date.now();
    this.db
      .prepare(
        `INSERT INTO automation_logs (id, account_id, rule_id, rule_name, chat_id, sender_jid, branch, status, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.id,
        input.accountId,
        input.ruleId,
        input.ruleName,
        input.chatId,
        input.senderJid,
        input.branch,
        input.status,
        input.detail.slice(0, 400),
        createdAt
      );
    return { ...input, createdAt };
  }

  listAutomationLogs(accountId: string, limit = 100): AutomationLog[] {
    const safeLimit = Math.max(1, Math.min(300, limit));
    const rows = this.db
      .prepare('SELECT * FROM automation_logs WHERE account_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(accountId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      ruleId: String(r.rule_id),
      ruleName: String(r.rule_name),
      chatId: String(r.chat_id),
      senderJid: String(r.sender_jid),
      branch: String(r.branch) as AutomationLog['branch'],
      status: String(r.status) as AutomationLog['status'],
      detail: String(r.detail || ''),
      createdAt: Number(r.created_at),
    }));
  }

  // --- Personal Vault ---

  private mapVaultItem(r: Record<string, unknown>): VaultItem {
    let tags: string[] = [];
    try {
      const parsed = JSON.parse(String(r.tags_json || '[]'));
      if (Array.isArray(parsed)) tags = parsed.map(String);
    } catch {
      tags = [];
    }
    return {
      id: String(r.id),
      accountId: String(r.account_id),
      category: String(r.category || 'note') as VaultItem['category'],
      title: String(r.title),
      content: String(r.content || ''),
      tags,
      sourceChatId: r.source_chat_id ? String(r.source_chat_id) : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  listVaultItems(accountId: string, opts?: { category?: string; search?: string }): VaultItem[] {
    const where: string[] = ['account_id = ?'];
    const params: Array<string | number> = [accountId];
    if (opts?.category && opts.category !== 'all') {
      where.push('category = ?');
      params.push(opts.category);
    }
    if (opts?.search?.trim()) {
      const q = `%${opts.search.trim().toLowerCase()}%`;
      where.push('(LOWER(title) LIKE ? OR LOWER(content) LIKE ? OR LOWER(tags_json) LIKE ?)');
      params.push(q, q, q);
    }
    const rows = this.db
      .prepare(`SELECT * FROM vault_items WHERE ${where.join(' AND ')} ORDER BY updated_at DESC`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapVaultItem(r));
  }

  upsertVaultItem(input: Omit<VaultItem, 'createdAt' | 'updatedAt'>): VaultItem {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO vault_items (id, account_id, category, title, content, tags_json, source_chat_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           category = excluded.category,
           title = excluded.title,
           content = excluded.content,
           tags_json = excluded.tags_json,
           source_chat_id = excluded.source_chat_id,
           updated_at = excluded.updated_at
         WHERE vault_items.account_id = excluded.account_id`
      )
      .run(
        input.id,
        input.accountId,
        input.category,
        input.title.trim(),
        input.content,
        JSON.stringify(input.tags.slice(0, 12)),
        input.sourceChatId,
        now,
        now
      );
    const row = this.db
      .prepare('SELECT * FROM vault_items WHERE account_id = ? AND id = ?')
      .get(input.accountId, input.id) as Record<string, unknown>;
    return this.mapVaultItem(row);
  }

  deleteVaultItem(accountId: string, itemId: string): boolean {
    const info = this.db
      .prepare('DELETE FROM vault_items WHERE account_id = ? AND id = ?')
      .run(accountId, itemId);
    return Number(info.changes) > 0;
  }

  // --- Contacts (Migration v3) ---

  upsertContact(input: Omit<ContactRecord, 'updatedAt'>): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO contacts (account_id, jid, lid, phone_number, name, notify, verified_name, is_saved, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, jid) DO UPDATE SET
           lid = COALESCE(excluded.lid, contacts.lid),
           phone_number = COALESCE(excluded.phone_number, contacts.phone_number),
           name = COALESCE(excluded.name, contacts.name),
           notify = COALESCE(excluded.notify, contacts.notify),
           verified_name = COALESCE(excluded.verified_name, contacts.verified_name),
           is_saved = CASE WHEN excluded.is_saved = 1 THEN 1 ELSE contacts.is_saved END,
           updated_at = excluded.updated_at`
      )
      .run(
        input.accountId,
        input.jid,
        input.lid,
        input.phoneNumber,
        input.name,
        input.notify,
        input.verifiedName,
        input.isSaved ? 1 : 0,
        now
      );
  }

  listContacts(accountId: string, opts?: { search?: string; savedOnly?: boolean; limit?: number }): ContactRecord[] {
    const clauses: string[] = ['account_id = ?'];
    const params: unknown[] = [accountId];
    if (opts?.savedOnly) {
      clauses.push('is_saved = 1');
    }
    if (opts?.search?.trim()) {
      const q = `%${opts.search.trim().toLowerCase()}%`;
      clauses.push('(LOWER(COALESCE(name, \'\')) LIKE ? OR LOWER(COALESCE(notify, \'\')) LIKE ? OR LOWER(COALESCE(phone_number, \'\')) LIKE ? OR LOWER(jid) LIKE ?)');
      params.push(q, q, q, q);
    }
    const limit = Math.max(1, Math.min(500, Number(opts?.limit ?? 200)));
    params.push(limit);
    const rows = this.db
      .prepare(`SELECT * FROM contacts WHERE ${clauses.join(' AND ')} ORDER BY is_saved DESC, COALESCE(name, notify, phone_number, jid) ASC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      accountId: String(r.account_id),
      jid: String(r.jid),
      lid: r.lid ? String(r.lid) : null,
      phoneNumber: r.phone_number ? String(r.phone_number) : null,
      name: r.name ? String(r.name) : null,
      notify: r.notify ? String(r.notify) : null,
      verifiedName: r.verified_name ? String(r.verified_name) : null,
      isSaved: Number(r.is_saved) === 1,
      updatedAt: Number(r.updated_at),
    }));
  }

  getContactCount(accountId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM contacts WHERE account_id = ?')
      .get(accountId) as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  // --- History Sync Status (Migration v3) ---

  getSyncStatus(accountId: string): SyncStatusRecord {
    const row = this.db
      .prepare('SELECT * FROM sync_status WHERE account_id = ?')
      .get(accountId) as Record<string, unknown> | undefined;
    const chatCounts = this.db
      .prepare(
        `SELECT COUNT(*) AS total_chats,
                SUM(CASE WHEN chat_type = 'GROUP' THEN 1 ELSE 0 END) AS total_groups
         FROM conversations WHERE account_id = ?`
      )
      .get(accountId) as { total_chats?: number; total_groups?: number } | undefined;
    const mediaCountRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM media_items WHERE account_id = ?')
      .get(accountId) as { cnt?: number } | undefined;
    const contactCount = this.getContactCount(accountId);

    if (!row) {
      return {
        accountId,
        state: 'idle',
        totalChats: Number(chatCounts?.total_chats ?? 0),
        totalContacts: contactCount,
        totalGroups: Number(chatCounts?.total_groups ?? 0),
        oldMessagesRecovered: 0,
        newMessages: 0,
        totalMedia: Number(mediaCountRow?.cnt ?? 0),
        lastSyncAt: null,
        lastError: null,
      };
    }

    return {
      accountId,
      state: String(row.state) as SyncStatusRecord['state'],
      totalChats: Math.max(Number(row.total_chats ?? 0), Number(chatCounts?.total_chats ?? 0)),
      totalContacts: Math.max(Number(row.total_contacts ?? 0), contactCount),
      totalGroups: Math.max(Number(row.total_groups ?? 0), Number(chatCounts?.total_groups ?? 0)),
      oldMessagesRecovered: Number(row.old_messages_recovered ?? 0),
      newMessages: Number(row.new_messages ?? 0),
      totalMedia: Number(mediaCountRow?.cnt ?? 0),
      lastSyncAt: row.last_sync_at ? Number(row.last_sync_at) : null,
      lastError: row.last_error ? String(row.last_error) : null,
    };
  }

  updateSyncStatus(accountId: string, patch: Partial<Omit<SyncStatusRecord, 'accountId'>>): SyncStatusRecord {
    const cur = this.getSyncStatus(accountId);
    const next: SyncStatusRecord = {
      accountId,
      state: patch.state ?? cur.state,
      totalChats: patch.totalChats ?? cur.totalChats,
      totalContacts: patch.totalContacts ?? cur.totalContacts,
      totalGroups: patch.totalGroups ?? cur.totalGroups,
      oldMessagesRecovered: patch.oldMessagesRecovered ?? cur.oldMessagesRecovered,
      newMessages: patch.newMessages ?? cur.newMessages,
      totalMedia: patch.totalMedia ?? cur.totalMedia,
      lastSyncAt: patch.lastSyncAt === undefined ? cur.lastSyncAt : patch.lastSyncAt,
      lastError: patch.lastError === undefined ? cur.lastError : patch.lastError,
    };
    this.db
      .prepare(
        `INSERT INTO sync_status (account_id, state, total_chats, total_contacts, total_groups, old_messages_recovered, new_messages, total_media, last_sync_at, last_error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id) DO UPDATE SET
           state = excluded.state,
           total_chats = excluded.total_chats,
           total_contacts = excluded.total_contacts,
           total_groups = excluded.total_groups,
           old_messages_recovered = excluded.old_messages_recovered,
           new_messages = excluded.new_messages,
           total_media = excluded.total_media,
           last_sync_at = excluded.last_sync_at,
           last_error = excluded.last_error`
      )
      .run(
        next.accountId,
        next.state,
        next.totalChats,
        next.totalContacts,
        next.totalGroups,
        next.oldMessagesRecovered,
        next.newMessages,
        next.totalMedia,
        next.lastSyncAt,
        next.lastError
      );
    return next;
  }

  // --- Centralized Whitelist / Blacklist Rules (Migration v3) ---

  listAccessRules(accountId: string, opts?: { feature?: AccessListFeature; listType?: AccessListType }): AccessListRuleRecord[] {
    const clauses: string[] = ['account_id = ?'];
    const params: unknown[] = [accountId];
    if (opts?.feature) {
      clauses.push('feature = ?');
      params.push(opts.feature);
    }
    if (opts?.listType) {
      clauses.push('list_type = ?');
      params.push(opts.listType);
    }
    const rows = this.db
      .prepare(`SELECT * FROM access_list_rules WHERE ${clauses.join(' AND ')} ORDER BY feature ASC, list_type ASC, created_at DESC`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      feature: String(r.feature) as AccessListFeature,
      listType: String(r.list_type) as AccessListType,
      target: String(r.target),
      label: String(r.label ?? ''),
      createdAt: Number(r.created_at),
    }));
  }

  getEffectiveAccessLists(accountId: string, feature: AccessListFeature): { whitelist: string[]; blacklist: string[] } {
    const rows = this.db
      .prepare(`SELECT feature, list_type, target FROM access_list_rules WHERE account_id = ? AND (feature = 'global' OR feature = ?)`)
      .all(accountId, feature) as Array<{ feature: string; list_type: string; target: string }>;
    const whitelist = new Set<string>();
    const blacklist = new Set<string>();
    for (const r of rows) {
      if (r.list_type === 'whitelist') whitelist.add(r.target);
      if (r.list_type === 'blacklist') blacklist.add(r.target);
    }
    return { whitelist: Array.from(whitelist), blacklist: Array.from(blacklist) };
  }

  addAccessRule(input: Omit<AccessListRuleRecord, 'createdAt'>): AccessListRuleRecord {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO access_list_rules (id, account_id, feature, list_type, target, label, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, feature, list_type, target) DO UPDATE SET label = excluded.label`
      )
      .run(input.id, input.accountId, input.feature, input.listType, input.target.trim(), input.label.trim(), now);
    const row = this.db
      .prepare('SELECT * FROM access_list_rules WHERE account_id = ? AND feature = ? AND list_type = ? AND target = ?')
      .get(input.accountId, input.feature, input.listType, input.target.trim()) as Record<string, unknown>;
    return {
      id: String(row.id),
      accountId: String(row.account_id),
      feature: String(row.feature) as AccessListFeature,
      listType: String(row.list_type) as AccessListType,
      target: String(row.target),
      label: String(row.label ?? ''),
      createdAt: Number(row.created_at),
    };
  }

  deleteAccessRule(accountId: string, ruleId: string): boolean {
    const info = this.db
      .prepare('DELETE FROM access_list_rules WHERE account_id = ? AND id = ?')
      .run(accountId, ruleId);
    return Number(info.changes) > 0;
  }

  // --- Status Items (Auto Like & Auto Download History / Dedup) ---

  getStatusItem(accountId: string, statusId: string): StatusItemRecord | null {
    const row = this.db
      .prepare('SELECT * FROM status_items WHERE account_id = ? AND status_id = ?')
      .get(accountId, statusId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      accountId: String(row.account_id),
      statusId: String(row.status_id),
      posterJid: String(row.poster_jid),
      posterName: String(row.poster_name ?? ''),
      kind: String(row.kind) as MessageKind,
      mimeType: row.mime_type ? String(row.mime_type) : null,
      fileName: row.file_name ? String(row.file_name) : null,
      localPath: row.local_path ? String(row.local_path) : null,
      sizeBytes: Number(row.size_bytes ?? 0),
      caption: row.caption ? String(row.caption) : null,
      liked: Number(row.liked) === 1,
      likedEmoji: row.liked_emoji ? String(row.liked_emoji) : null,
      downloaded: Number(row.downloaded) === 1,
      createdAt: Number(row.created_at),
    };
  }

  upsertStatusItem(input: Omit<StatusItemRecord, 'createdAt'>): StatusItemRecord {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO status_items (id, account_id, status_id, poster_jid, poster_name, kind, mime_type, file_name, local_path, size_bytes, caption, liked, liked_emoji, downloaded, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, status_id) DO UPDATE SET
           poster_name = excluded.poster_name,
           mime_type = COALESCE(excluded.mime_type, status_items.mime_type),
           file_name = COALESCE(excluded.file_name, status_items.file_name),
           local_path = COALESCE(excluded.local_path, status_items.local_path),
           size_bytes = CASE WHEN excluded.size_bytes > 0 THEN excluded.size_bytes ELSE status_items.size_bytes END,
           caption = COALESCE(excluded.caption, status_items.caption),
           liked = CASE WHEN excluded.liked = 1 THEN 1 ELSE status_items.liked END,
           liked_emoji = COALESCE(excluded.liked_emoji, status_items.liked_emoji),
           downloaded = CASE WHEN excluded.downloaded = 1 THEN 1 ELSE status_items.downloaded END`
      )
      .run(
        input.id,
        input.accountId,
        input.statusId,
        input.posterJid,
        input.posterName,
        input.kind,
        input.mimeType,
        input.fileName,
        input.localPath,
        input.sizeBytes,
        input.caption,
        input.liked ? 1 : 0,
        input.likedEmoji,
        input.downloaded ? 1 : 0,
        now
      );
    return this.getStatusItem(input.accountId, input.statusId)!;
  }

  listStatusItems(accountId: string, limit = 100): StatusItemRecord[] {
    const safeLimit = Math.max(1, Math.min(300, limit));
    const rows = this.db
      .prepare('SELECT * FROM status_items WHERE account_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(accountId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      accountId: String(row.account_id),
      statusId: String(row.status_id),
      posterJid: String(row.poster_jid),
      posterName: String(row.poster_name ?? ''),
      kind: String(row.kind) as MessageKind,
      mimeType: row.mime_type ? String(row.mime_type) : null,
      fileName: row.file_name ? String(row.file_name) : null,
      localPath: row.local_path ? String(row.local_path) : null,
      sizeBytes: Number(row.size_bytes ?? 0),
      caption: row.caption ? String(row.caption) : null,
      liked: Number(row.liked) === 1,
      likedEmoji: row.liked_emoji ? String(row.liked_emoji) : null,
      downloaded: Number(row.downloaded) === 1,
      createdAt: Number(row.created_at),
    }));
  }

  // --- Auto Forward Logs ---

  hasAutoForwardSent(accountId: string, sourceMessageId: string, destinationJid: string): boolean {
    const row = this.db
      .prepare('SELECT id FROM auto_forward_logs WHERE account_id = ? AND source_message_id = ? AND destination_jid = ?')
      .get(accountId, sourceMessageId, destinationJid);
    return Boolean(row);
  }

  addAutoForwardLog(input: Omit<AutoForwardLogRecord, 'createdAt'>): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO auto_forward_logs (id, account_id, source_chat_id, source_message_id, sender_jid, destination_jid, kind, status, error, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.id,
        input.accountId,
        input.sourceChatId,
        input.sourceMessageId,
        input.senderJid,
        input.destinationJid,
        input.kind,
        input.status,
        input.error,
        Date.now()
      );
  }

  listAutoForwardLogs(accountId: string, limit = 100): AutoForwardLogRecord[] {
    const safeLimit = Math.max(1, Math.min(300, limit));
    const rows = this.db
      .prepare('SELECT * FROM auto_forward_logs WHERE account_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(accountId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      sourceChatId: String(r.source_chat_id),
      sourceMessageId: String(r.source_message_id),
      senderJid: String(r.sender_jid),
      destinationJid: String(r.destination_jid),
      kind: String(r.kind) as MessageKind,
      status: String(r.status) as AutoForwardLogRecord['status'],
      error: r.error ? String(r.error) : null,
      createdAt: Number(r.created_at),
    }));
  }

  // --- Media Filter Rules ---

  listMediaFilterRules(accountId: string): MediaFilterRuleRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM media_filter_rules WHERE account_id = ? ORDER BY created_at DESC')
      .all(accountId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      scope: String(r.scope) as MediaFilterRuleRecord['scope'],
      targetJid: String(r.target_jid ?? ''),
      action: String(r.action) as MediaFilterRuleRecord['action'],
      mediaKinds: JSON.parse(String(r.media_kinds_json || '[]')) as string[],
      mimePrefixes: JSON.parse(String(r.mime_prefixes_json || '[]')) as string[],
      extensions: JSON.parse(String(r.extensions_json || '[]')) as string[],
      minSizeBytes: r.min_size_bytes === null || r.min_size_bytes === undefined ? null : Number(r.min_size_bytes),
      maxSizeBytes: r.max_size_bytes === null || r.max_size_bytes === undefined ? null : Number(r.max_size_bytes),
      minDurationSec: r.min_duration_sec === null || r.min_duration_sec === undefined ? null : Number(r.min_duration_sec),
      maxDurationSec: r.max_duration_sec === null || r.max_duration_sec === undefined ? null : Number(r.max_duration_sec),
      enabled: Number(r.enabled) === 1,
      createdAt: Number(r.created_at),
    }));
  }

  upsertMediaFilterRule(input: Omit<MediaFilterRuleRecord, 'createdAt'>): MediaFilterRuleRecord {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO media_filter_rules (id, account_id, scope, target_jid, action, media_kinds_json, mime_prefixes_json, extensions_json, min_size_bytes, max_size_bytes, min_duration_sec, max_duration_sec, enabled, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           scope = excluded.scope,
           target_jid = excluded.target_jid,
           action = excluded.action,
           media_kinds_json = excluded.media_kinds_json,
           mime_prefixes_json = excluded.mime_prefixes_json,
           extensions_json = excluded.extensions_json,
           min_size_bytes = excluded.min_size_bytes,
           max_size_bytes = excluded.max_size_bytes,
           min_duration_sec = excluded.min_duration_sec,
           max_duration_sec = excluded.max_duration_sec,
           enabled = excluded.enabled
         WHERE media_filter_rules.account_id = excluded.account_id`
      )
      .run(
        input.id,
        input.accountId,
        input.scope,
        input.targetJid,
        input.action,
        JSON.stringify(input.mediaKinds),
        JSON.stringify(input.mimePrefixes),
        JSON.stringify(input.extensions),
        input.minSizeBytes,
        input.maxSizeBytes,
        input.minDurationSec,
        input.maxDurationSec,
        input.enabled ? 1 : 0,
        now
      );
    return { ...input, createdAt: now };
  }

  deleteMediaFilterRule(accountId: string, ruleId: string): boolean {
    const info = this.db
      .prepare('DELETE FROM media_filter_rules WHERE account_id = ? AND id = ?')
      .run(accountId, ruleId);
    return Number(info.changes) > 0;
  }

  // --- Channel Follow States ---

  listChannelFollowStates(accountId: string): ChannelFollowStateRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM channel_follow_states WHERE account_id = ? ORDER BY channel_name ASC')
      .all(accountId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      accountId: String(r.account_id),
      channelJid: String(r.channel_jid),
      channelName: String(r.channel_name ?? ''),
      status: String(r.status) as ChannelFollowStateRecord['status'],
      attempts: Number(r.attempts ?? 0),
      lastAttemptAt: r.last_attempt_at ? Number(r.last_attempt_at) : null,
      lastError: r.last_error ? String(r.last_error) : null,
    }));
  }

  upsertChannelFollowState(input: ChannelFollowStateRecord): void {
    this.db
      .prepare(
        `INSERT INTO channel_follow_states (account_id, channel_jid, channel_name, status, attempts, last_attempt_at, last_error)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, channel_jid) DO UPDATE SET
           channel_name = excluded.channel_name,
           status = excluded.status,
           attempts = excluded.attempts,
           last_attempt_at = excluded.last_attempt_at,
           last_error = excluded.last_error`
      )
      .run(
        input.accountId,
        input.channelJid,
        input.channelName,
        input.status,
        input.attempts,
        input.lastAttemptAt,
        input.lastError
      );
  }

  // --- Story Publish History ---

  addStoryPublishRecord(input: Omit<StoryPublishRecord, 'createdAt'>): StoryPublishRecord {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO story_publish_history (id, account_id, kind, caption, mime_type, file_name, size_bytes, wa_message_id, status, error, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.id,
        input.accountId,
        input.kind,
        input.caption,
        input.mimeType,
        input.fileName,
        input.sizeBytes,
        input.waMessageId,
        input.status,
        input.error,
        now
      );
    return { ...input, createdAt: now };
  }

  listStoryPublishHistory(accountId: string, limit = 50): StoryPublishRecord[] {
    const safeLimit = Math.max(1, Math.min(200, limit));
    const rows = this.db
      .prepare('SELECT * FROM story_publish_history WHERE account_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(accountId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      kind: String(r.kind) as StoryPublishRecord['kind'],
      caption: String(r.caption ?? ''),
      mimeType: r.mime_type ? String(r.mime_type) : null,
      fileName: r.file_name ? String(r.file_name) : null,
      sizeBytes: Number(r.size_bytes ?? 0),
      waMessageId: r.wa_message_id ? String(r.wa_message_id) : null,
      status: String(r.status) as StoryPublishRecord['status'],
      error: r.error ? String(r.error) : null,
      createdAt: Number(r.created_at),
    }));
  }

  // --- Anti-Delete & Anti-Edit Recovered History ---

  listRecoveredMessages(accountId: string, limit = 100): Array<{
    id: string;
    chatId: string;
    waMessageId: string;
    senderName: string;
    senderJid: string;
    kind: MessageKind;
    text: string;
    caption: string | null;
    isDeleted: boolean;
    editedFromText: string | null;
    timestampMs: number;
    recoveryType: 'deleted_copy' | 'edited_diff';
  }> {
    const safeLimit = Math.max(1, Math.min(300, limit));
    const rows = this.db
      .prepare(
        `SELECT id, chat_id, wa_message_id, sender_name, sender_jid, kind, text, caption, is_deleted, edited_from_text, timestamp_ms
         FROM messages
         WHERE account_id = ? AND (is_deleted = 1 OR edited_from_text IS NOT NULL)
         ORDER BY timestamp_ms DESC LIMIT ?`
      )
      .all(accountId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      chatId: String(r.chat_id),
      waMessageId: String(r.wa_message_id),
      senderName: String(r.sender_name),
      senderJid: String(r.sender_jid),
      kind: String(r.kind) as MessageKind,
      text: String(r.text ?? ''),
      caption: r.caption ? String(r.caption) : null,
      isDeleted: Number(r.is_deleted) === 1,
      editedFromText: r.edited_from_text ? String(r.edited_from_text) : null,
      timestampMs: Number(r.timestamp_ms),
      recoveryType: Number(r.is_deleted) === 1 ? 'deleted_copy' : 'edited_diff',
    }));
  }
}
