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
  type AvatarStatus,
  type ChannelFollowStateRecord,
  type ContactListCounts,
  type ContactListItem,
  type ContactRecord,
  type ConversationCounts,
  type ConversationSummary,
  type ForwardingFeatureKey,
  type GroupListItem,
  type GroupPolicyRecord,
  type MediaFilterRuleRecord,
  type MediaLibraryCategory,
  type MediaLibraryCounts,
  type MediaLibraryItem,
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
import { canonicalizePhoneDigits, formatIdentityDisplayLabel } from './commandParser.ts';
import type { AiAdapterKind, AiProviderConnectionStatus, AiTier } from './aiCatalog.ts';
import type { AiAccountSettings, AiAuditLogRecord, AiProviderRecord, AiUsageLogRecord } from './aiEcosystem.ts';

export type AiPermissionScope = 'ai_chat' | 'ai_media' | 'ai_tools';
export type AiPermissionStatus = 'pending' | 'approved' | 'denied' | 'revoked';

export interface AiPermissionRequestRecord {
  id: string;
  accountId: string;
  senderJid: string;
  senderDigits: string;
  chatId: string;
  requestText: string;
  scope: AiPermissionScope;
  status: AiPermissionStatus;
  decidedBy: string | null;
  decidedAt: number | null;
  expiresAt: number | null;
  createdAt: number;
}

const VALID_AI_PERMISSION_SCOPES: ReadonlySet<string> = new Set(['ai_chat', 'ai_media', 'ai_tools']);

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
      {
        version: 7,
        sql: `
          CREATE TABLE IF NOT EXISTS ai_providers (
            account_id TEXT NOT NULL,
            id TEXT NOT NULL,
            catalog_id TEXT NOT NULL,
            display_name TEXT NOT NULL,
            adapter TEXT NOT NULL,
            base_url TEXT NOT NULL,
            auth_header TEXT NOT NULL DEFAULT 'Authorization',
            default_model TEXT NOT NULL,
            custom_models_json TEXT NOT NULL DEFAULT '[]',
            encrypted_api_key TEXT,
            key_masked TEXT,
            enabled INTEGER NOT NULL DEFAULT 1,
            priority INTEGER NOT NULL DEFAULT 50,
            tier_override TEXT,
            allow_local INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'NOT_CONFIGURED',
            last_tested_at INTEGER,
            last_error TEXT,
            last_latency_ms INTEGER,
            consecutive_failures INTEGER NOT NULL DEFAULT 0,
            circuit_open_until INTEGER,
            rate_limit_remaining TEXT,
            rate_limit_reset_at TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (account_id, id),
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_ai_providers_account
            ON ai_providers(account_id, enabled, priority ASC);

          CREATE TABLE IF NOT EXISTS ai_settings (
            account_id TEXT PRIMARY KEY,
            settings_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE TABLE IF NOT EXISTS ai_usage_logs (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            provider_id TEXT NOT NULL,
            model TEXT NOT NULL,
            feature TEXT NOT NULL,
            status TEXT NOT NULL,
            input_tokens INTEGER,
            output_tokens INTEGER,
            tokens_estimated INTEGER NOT NULL DEFAULT 1,
            estimated_cost_usd REAL,
            latency_ms INTEGER,
            error_code TEXT,
            error_message TEXT,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_ai_usage_account_time
            ON ai_usage_logs(account_id, created_at DESC);

          CREATE TABLE IF NOT EXISTS ai_audit_logs (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            action TEXT NOT NULL,
            provider_id TEXT,
            detail TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_ai_audit_account_time
            ON ai_audit_logs(account_id, created_at DESC);
        `,
      },
      {
        version: 11,
        sql: `
          CREATE TABLE IF NOT EXISTS channel_audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            account_id TEXT NOT NULL,
            at INTEGER NOT NULL,
            event TEXT,
            trigger TEXT NOT NULL,
            channel_jid TEXT NOT NULL,
            status TEXT NOT NULL,
            integrity_status TEXT,
            scheduler_decision TEXT,
            viewer_role TEXT,
            attempts INTEGER NOT NULL DEFAULT 0,
            retry_count INTEGER,
            timeout_ms INTEGER,
            duration_ms INTEGER,
            error_category TEXT,
            message TEXT NOT NULL DEFAULT '',
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_channel_audit_account_time
            ON channel_audit_logs(account_id, at DESC, id DESC);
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

    // Migration v4 — additive & idempotent (never drops or rewrites existing user data)
    if (!applied.has(4)) {
      this.db.exec('BEGIN');
      try {
        const msgCols = this.db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>;
        if (!msgCols.some((c) => c.name === 'is_automated')) {
          this.db.exec('ALTER TABLE messages ADD COLUMN is_automated INTEGER NOT NULL DEFAULT 0;');
        }
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS avatar_cache (
            account_id TEXT NOT NULL,
            jid TEXT NOT NULL,
            url TEXT,
            status TEXT NOT NULL DEFAULT 'unknown',
            error TEXT,
            fetched_at INTEGER NOT NULL,
            PRIMARY KEY (account_id, jid),
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_messages_reply_state
            ON messages(account_id, chat_id, from_me, is_automated, kind, timestamp_ms DESC);

          CREATE INDEX IF NOT EXISTS idx_media_account_created
            ON media_items(account_id, kind, created_at DESC);

          CREATE INDEX IF NOT EXISTS idx_contacts_account_lid
            ON contacts(account_id, lid);
        `);
        recordStmt.run(4, Date.now());
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }

    // Migration v5 — additive & idempotent: persistent disk-backed avatar thumbnail cache column
    if (!applied.has(5)) {
      this.db.exec('BEGIN');
      try {
        const avCols = this.db.prepare('PRAGMA table_info(avatar_cache)').all() as Array<{ name: string }>;
        if (!avCols.some((c) => c.name === 'local_file')) {
          this.db.exec('ALTER TABLE avatar_cache ADD COLUMN local_file TEXT;');
        }
        recordStmt.run(5, Date.now());
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }

    // Migration v6 — additive & idempotent: persistent desiredState & recovery metadata on accounts
    if (!applied.has(6)) {
      this.db.exec('BEGIN');
      try {
        const accCols = this.db.prepare('PRAGMA table_info(accounts)').all() as Array<{ name: string }>;
        const names = new Set(accCols.map((c) => c.name));
        if (!names.has('desired_state')) {
          this.db.exec("ALTER TABLE accounts ADD COLUMN desired_state TEXT NOT NULL DEFAULT 'STOPPED';");
        }
        if (!names.has('last_connected_at')) {
          this.db.exec('ALTER TABLE accounts ADD COLUMN last_connected_at INTEGER;');
        }
        if (!names.has('last_disconnect_reason')) {
          this.db.exec('ALTER TABLE accounts ADD COLUMN last_disconnect_reason TEXT;');
        }
        if (!names.has('retry_count')) {
          this.db.exec('ALTER TABLE accounts ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0;');
        }
        if (!names.has('recovery_history_json')) {
          this.db.exec("ALTER TABLE accounts ADD COLUMN recovery_history_json TEXT NOT NULL DEFAULT '[]';");
        }
        recordStmt.run(6, Date.now());
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }

    // Migration v8 — additive & idempotent: server-side Owner Permission Gate request queue & audit history
    if (!applied.has(8)) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS ai_permission_requests (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            sender_jid TEXT NOT NULL,
            sender_digits TEXT NOT NULL DEFAULT '',
            chat_id TEXT NOT NULL DEFAULT '',
            request_text TEXT NOT NULL,
            scope TEXT NOT NULL DEFAULT 'ai_chat',
            status TEXT NOT NULL DEFAULT 'pending',
            decided_by TEXT,
            decided_at INTEGER,
            expires_at INTEGER,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_ai_perm_account_status
            ON ai_permission_requests(account_id, status, created_at DESC);
        `);
        recordStmt.run(8, Date.now());
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }

    // Migration v9 — additive & idempotent: Multi API Keys, Multi-Agent Orchestrator, Token Cache, and MCP Registry
    if (!applied.has(9)) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS ai_credentials (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            provider_id TEXT NOT NULL,
            label TEXT NOT NULL,
            encrypted_secret TEXT NOT NULL,
            key_masked TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 1,
            priority INTEGER NOT NULL DEFAULT 10,
            health_status TEXT NOT NULL DEFAULT 'UNKNOWN',
            last_used_at INTEGER,
            last_tested_at INTEGER,
            last_error TEXT,
            cooldown_until INTEGER,
            rate_limit_remaining INTEGER,
            rate_limit_reset_at INTEGER,
            request_count INTEGER NOT NULL DEFAULT 0,
            error_count INTEGER NOT NULL DEFAULT 0,
            total_tokens INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_ai_creds_account_provider
            ON ai_credentials(account_id, provider_id, enabled, priority ASC);

          CREATE TABLE IF NOT EXISTS ai_agents (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            name TEXT NOT NULL,
            role TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            provider_id TEXT,
            model_id TEXT,
            capabilities_json TEXT NOT NULL DEFAULT '[]',
            permissions_json TEXT NOT NULL DEFAULT '[]',
            context_budget INTEGER NOT NULL DEFAULT 1500,
            token_budget INTEGER NOT NULL DEFAULT 800,
            timeout_ms INTEGER NOT NULL DEFAULT 30000,
            enabled INTEGER NOT NULL DEFAULT 1,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_ai_agents_account
            ON ai_agents(account_id, enabled);

          CREATE TABLE IF NOT EXISTS ai_orchestration_runs (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            mode TEXT NOT NULL,
            task_class TEXT NOT NULL,
            prompt_summary TEXT NOT NULL,
            agents_invoked_json TEXT NOT NULL DEFAULT '[]',
            conflicts_json TEXT NOT NULL DEFAULT '[]',
            total_tokens_est INTEGER NOT NULL DEFAULT 0,
            estimated_cost_usd REAL NOT NULL DEFAULT 0,
            latency_ms INTEGER NOT NULL DEFAULT 0,
            cache_hit INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL,
            error_message TEXT,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_ai_orch_account_time
            ON ai_orchestration_runs(account_id, created_at DESC);

          CREATE TABLE IF NOT EXISTS ai_response_cache (
            cache_key TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            prompt_hash TEXT NOT NULL,
            response_text TEXT NOT NULL,
            provider_id TEXT,
            model_id TEXT,
            token_count INTEGER NOT NULL DEFAULT 0,
            hit_count INTEGER NOT NULL DEFAULT 0,
            expires_at INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_ai_cache_account_exp
            ON ai_response_cache(account_id, expires_at);

          CREATE TABLE IF NOT EXISTS mcp_servers (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            name TEXT NOT NULL,
            transport TEXT NOT NULL,
            endpoint_or_cmd TEXT NOT NULL,
            args_json TEXT NOT NULL DEFAULT '[]',
            encrypted_auth_token TEXT,
            enabled INTEGER NOT NULL DEFAULT 0,
            approved INTEGER NOT NULL DEFAULT 0,
            approval_note TEXT,
            protocol_version TEXT,
            status TEXT NOT NULL DEFAULT 'DISCONNECTED',
            last_checked_at INTEGER,
            last_error TEXT,
            allowed_tools_json TEXT NOT NULL DEFAULT '[]',
            risk_level TEXT NOT NULL DEFAULT 'medium',
            timeout_ms INTEGER NOT NULL DEFAULT 15000,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_mcp_servers_account
            ON mcp_servers(account_id, enabled, approved);

          CREATE TABLE IF NOT EXISTS mcp_execution_logs (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            server_id TEXT NOT NULL,
            tool_name TEXT NOT NULL,
            agent_id TEXT,
            status TEXT NOT NULL,
            duration_ms INTEGER NOT NULL DEFAULT 0,
            error_message TEXT,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_mcp_exec_account_time
            ON mcp_execution_logs(account_id, created_at DESC);
        `);
        recordStmt.run(9, Date.now());
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }

    if (!applied.has(10)) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const ensureColumn = (table: string, col: string, ddl: string) => {
          const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
          }
        };
        ensureColumn('conversations', 'member_count', 'member_count INTEGER');
        ensureColumn('auto_forward_logs', 'feature', "feature TEXT");
        ensureColumn('auto_forward_logs', 'source_type', "source_type TEXT");
        ensureColumn('auto_forward_logs', 'destination_label', "destination_label TEXT");
        ensureColumn('auto_forward_logs', 'wa_message_id', "wa_message_id TEXT");
        this.db.exec(
          `CREATE INDEX IF NOT EXISTS idx_auto_forward_logs_filter
           ON auto_forward_logs(account_id, feature, status, created_at DESC)`
        );
        recordStmt.run(10, Date.now());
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
    const rawDesired = String(row.desired_state || 'STOPPED').toUpperCase();
    const desiredState = rawDesired === 'RUNNING' ? 'RUNNING' : 'STOPPED';
    let recoveryHistory: AccountRecord['recoveryHistory'] = [];
    try {
      const parsedHist = JSON.parse(String(row.recovery_history_json || '[]'));
      if (Array.isArray(parsedHist)) {
        recoveryHistory = parsedHist.slice(0, 20);
      }
    } catch {
      recoveryHistory = [];
    }
    return {
      id,
      label: String(row.label),
      phoneNumber: row.phone_number ? String(row.phone_number) : null,
      enabled: Number(row.enabled) === 1,
      hasAuthState,
      desiredState,
      lastConnectedAt: row.last_connected_at ? Number(row.last_connected_at) : null,
      lastDisconnectReason: row.last_disconnect_reason ? String(row.last_disconnect_reason) : null,
      retryCount: Number(row.retry_count ?? 0) || 0,
      recoveryHistory,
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
    const merged: AccountConfig = { ...DEFAULT_ACCOUNT_CONFIG, ...(input.config ?? {}) };
    const config: AccountConfig = {
      ...merged,
      readReceiptPolicy: 'never',
      autoReadStatus: false,
      readReceiptsPrivacySync: merged.readReceiptsPrivacySync === 'all' ? 'default' : merged.readReceiptsPrivacySync,
    };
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
    const mergedConfig: AccountConfig = { ...existing.config, ...(patch.config ?? {}) };
    const nextConfig: AccountConfig = {
      ...mergedConfig,
      readReceiptPolicy: 'never',
      autoReadStatus: false,
      readReceiptsPrivacySync:
        mergedConfig.readReceiptsPrivacySync === 'all' ? 'default' : mergedConfig.readReceiptsPrivacySync,
    };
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

  updateAccountRuntimeMeta(
    accountId: string,
    patch: {
      desiredState?: 'RUNNING' | 'STOPPED';
      lastConnectedAt?: number | null;
      lastDisconnectReason?: string | null;
      retryCount?: number;
      recoveryHistory?: AccountRecord['recoveryHistory'];
    }
  ): void {
    const sets: string[] = ['updated_at = ?'];
    const args: Array<string | number | null> = [Date.now()];
    if (patch.desiredState !== undefined) {
      sets.push('desired_state = ?');
      args.push(patch.desiredState);
    }
    if (patch.lastConnectedAt !== undefined) {
      sets.push('last_connected_at = ?');
      args.push(patch.lastConnectedAt);
    }
    if (patch.lastDisconnectReason !== undefined) {
      sets.push('last_disconnect_reason = ?');
      args.push(patch.lastDisconnectReason ? patch.lastDisconnectReason.slice(0, 400) : null);
    }
    if (patch.retryCount !== undefined) {
      sets.push('retry_count = ?');
      args.push(Math.max(0, Math.floor(patch.retryCount)));
    }
    if (patch.recoveryHistory !== undefined) {
      sets.push('recovery_history_json = ?');
      args.push(JSON.stringify(patch.recoveryHistory.slice(0, 20)));
    }
    args.push(accountId);
    this.db.prepare(`UPDATE accounts SET ${sets.join(', ')} WHERE id = ?`).run(...args);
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
    isAutomated?: boolean;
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
            from_me, is_automated, is_group, kind, text, caption, quoted_json, is_view_once, is_deleted,
            timestamp_ms, received_at, persisted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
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
          input.isAutomated ? 1 : 0,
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
          display_name = CASE
            WHEN excluded.display_name != ''
             AND excluded.display_name != excluded.chat_id
             AND excluded.display_name != substr(excluded.chat_id, 1, instr(excluded.chat_id || '@', '@') - 1)
             AND excluded.display_name GLOB '*[^0-9+() -]*'
            THEN excluded.display_name
            WHEN conversations.display_name = '' OR conversations.display_name = conversations.chat_id
            THEN excluded.display_name
            ELSE conversations.display_name
          END,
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
      isAutomated: Number(row.is_automated ?? 0) === 1,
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

  private normalizeLookupJid(jid: string | null | undefined): string {
    if (!jid) return '';
    const trimmed = jid.trim().toLowerCase();
    if (!trimmed.includes('@')) return trimmed;
    const [userPart, domain] = trimmed.split('@');
    return `${userPart.split(':')[0]}@${domain}`;
  }

  private contactQualityScore(c: ContactRecord): number {
    let score = 0;
    const hasPhone = Boolean(canonicalizePhoneDigits(c.phoneNumber ?? '') || canonicalizePhoneDigits(c.jid));
    if (c.isSaved && c.name?.trim()) score += 8;
    else if (c.name?.trim()) score += 5;
    if (hasPhone) score += 4;
    if (c.notify?.trim()) score += 2;
    if (c.verifiedName?.trim()) score += 2;
    if (!c.jid.toLowerCase().endsWith('@lid')) score += 1;
    return score;
  }

  /**
   * Merge missing fields from secondary into primary ONLY when both rows refer to the exact
   * same WhatsApp account identity (matching normalized LID or canonical phone number).
   * Never merges unrelated people who happen to share a display name.
   */
  private mergeContactRecords(a: ContactRecord, b: ContactRecord): ContactRecord {
    const aScore = this.contactQualityScore(a);
    const bScore = this.contactQualityScore(b);
    const primary = bScore > aScore || (bScore === aScore && b.updatedAt > a.updatedAt) ? b : a;
    const secondary = primary === a ? b : a;

    const pPhone = canonicalizePhoneDigits(primary.phoneNumber ?? primary.jid);
    const sPhone = canonicalizePhoneDigits(secondary.phoneNumber ?? secondary.jid);
    const pLid = this.normalizeLookupJid(primary.lid);
    const sLid = this.normalizeLookupJid(secondary.lid);
    const sameIdentity =
      (Boolean(pLid) && pLid === sLid) ||
      (Boolean(pPhone) && pPhone === sPhone) ||
      this.normalizeLookupJid(primary.jid) === this.normalizeLookupJid(secondary.jid);

    if (!sameIdentity) return primary;

    return {
      ...primary,
      lid: primary.lid || secondary.lid,
      phoneNumber: primary.phoneNumber || secondary.phoneNumber,
      name: primary.name?.trim() ? primary.name : secondary.name,
      notify: primary.notify?.trim() ? primary.notify : secondary.notify,
      verifiedName: primary.verifiedName?.trim() ? primary.verifiedName : secondary.verifiedName,
      isSaved: primary.isSaved || secondary.isSaved,
      updatedAt: Math.max(primary.updatedAt, secondary.updatedAt),
    };
  }

  private setBestContact(map: Map<string, ContactRecord>, key: string, candidate: ContactRecord): void {
    if (!key) return;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, candidate);
      return;
    }
    map.set(key, this.mergeContactRecords(existing, candidate));
  }

  private loadContactsIndex(accountId: string): {
    byJid: Map<string, ContactRecord>;
    byLid: Map<string, ContactRecord>;
    byPhone: Map<string, ContactRecord>;
  } {
    const byJid = new Map<string, ContactRecord>();
    const byLid = new Map<string, ContactRecord>();
    const byPhone = new Map<string, ContactRecord>();
    const rows = this.db
      .prepare('SELECT * FROM contacts WHERE account_id = ?')
      .all(accountId) as Array<Record<string, unknown>>;
    for (const r of rows) {
      const rec: ContactRecord = {
        accountId: String(r.account_id),
        jid: String(r.jid),
        lid: r.lid ? String(r.lid) : null,
        phoneNumber: r.phone_number ? canonicalizePhoneDigits(String(r.phone_number)) || String(r.phone_number) : null,
        name: r.name ? String(r.name) : null,
        notify: r.notify ? String(r.notify) : null,
        verifiedName: r.verified_name ? String(r.verified_name) : null,
        isSaved: Number(r.is_saved) === 1,
        updatedAt: Number(r.updated_at),
      };
      const normJid = this.normalizeLookupJid(rec.jid);
      this.setBestContact(byJid, normJid, rec);
      if (rec.lid) {
        this.setBestContact(byLid, this.normalizeLookupJid(rec.lid), rec);
      } else if (normJid.endsWith('@lid')) {
        this.setBestContact(byLid, normJid, rec);
      }
      const phoneDigits = canonicalizePhoneDigits(rec.phoneNumber ?? rec.jid);
      if (phoneDigits) this.setBestContact(byPhone, phoneDigits, rec);
    }
    return { byJid, byLid, byPhone };
  }

  private loadAvatarIndex(accountId: string): Map<string, { url: string | null; status: AvatarStatus }> {
    const map = new Map<string, { url: string | null; status: AvatarStatus }>();
    const rows = this.db
      .prepare('SELECT jid, url, local_file, status FROM avatar_cache WHERE account_id = ?')
      .all(accountId) as Array<Record<string, unknown>>;
    for (const r of rows) {
      const localFile = r.local_file ? String(r.local_file) : null;
      const localUrl = localFile
        ? `/api/accounts/${encodeURIComponent(accountId)}/avatar-file/${encodeURIComponent(localFile)}`
        : null;
      map.set(this.normalizeLookupJid(String(r.jid)), {
        url: localUrl || (r.url ? String(r.url) : null),
        status: (String(r.status) as AvatarStatus) || 'unknown',
      });
    }
    return map;
  }

  private resolveIdentityFromIndex(
    idx: ReturnType<VortexDatabase['loadContactsIndex']>,
    jid: string,
    fallbackName?: string | null,
    isGroup = false
  ): {
    phoneNumber: string | null;
    contactName: string | null;
    profileName: string | null;
    isSavedContact: boolean;
    displayLabel: string;
  } {
    if (isGroup || jid.endsWith('@g.us')) {
      const fmt = formatIdentityDisplayLabel({ isGroup: true, groupSubject: fallbackName });
      return {
        phoneNumber: null,
        contactName: fmt.displayLabel,
        profileName: null,
        isSavedContact: fmt.isSavedContact,
        displayLabel: fmt.displayLabel,
      };
    }
    const norm = this.normalizeLookupJid(jid);
    const phoneFromJid = canonicalizePhoneDigits(jid);

    // Collect ALL matching records across jid, lid, and canonical phone (never stop at an empty @lid stub!)
    const candidates: ContactRecord[] = [];
    const byJidHit = idx.byJid.get(norm);
    if (byJidHit) candidates.push(byJidHit);
    const byLidHit = idx.byLid.get(norm);
    if (byLidHit && byLidHit !== byJidHit) candidates.push(byLidHit);
    if (phoneFromJid) {
      const byPhoneHit = idx.byPhone.get(phoneFromJid);
      if (byPhoneHit && !candidates.includes(byPhoneHit)) candidates.push(byPhoneHit);
    }
    // Also chain from any candidate's resolved lid/phone to catch split stub + rich rows
    for (const c of [...candidates]) {
      if (c.lid) {
        const linked = idx.byLid.get(this.normalizeLookupJid(c.lid));
        if (linked && !candidates.includes(linked)) candidates.push(linked);
      }
      const cPhone = canonicalizePhoneDigits(c.phoneNumber ?? c.jid);
      if (cPhone) {
        const linked = idx.byPhone.get(cPhone);
        if (linked && !candidates.includes(linked)) candidates.push(linked);
      }
    }

    let contact: ContactRecord | undefined;
    for (const c of candidates) {
      if (!contact) {
        contact = c;
      } else {
        const merged = this.mergeContactRecords(contact, c);
        contact = merged;
      }
    }

    const phone =
      canonicalizePhoneDigits(contact?.phoneNumber ?? '') ||
      phoneFromJid ||
      (contact?.jid ? canonicalizePhoneDigits(contact.jid) : '') ||
      null;
    const savedName = contact?.isSaved && contact.name?.trim() ? contact.name.trim() : null;
    const rawLidDigits = norm.endsWith('@lid') ? norm.split('@')[0] : '';
    const cleanFallback =
      fallbackName &&
      !fallbackName.includes('@s.whatsapp.net') &&
      !fallbackName.includes('@lid') &&
      !fallbackName.includes('@g.us') &&
      canonicalizePhoneDigits(fallbackName) !== phone &&
      fallbackName.trim() !== rawLidDigits
        ? fallbackName.trim()
        : null;
    const profileName =
      contact?.notify?.trim() ||
      contact?.verifiedName?.trim() ||
      (!contact?.isSaved && contact?.name?.trim() ? contact.name.trim() : null) ||
      cleanFallback ||
      null;

    // Honest fallback when LID has no phone and no name yet — avoid exposing raw @lid suffix
    if (!phone && !savedName && !profileName && norm.endsWith('@lid')) {
      return {
        phoneNumber: null,
        contactName: null,
        profileName: null,
        isSavedContact: false,
        displayLabel: 'Kontak WhatsApp (Belum Tersinkron)',
      };
    }

    const fmt = formatIdentityDisplayLabel({
      phoneNumber: phone,
      contactName: savedName,
      profileName,
      isGroup: false,
    });
    return {
      phoneNumber: fmt.phoneNumber,
      contactName: savedName,
      profileName,
      isSavedContact: fmt.isSavedContact,
      displayLabel: fmt.displayLabel,
    };
  }

  resolveLidToPhone(accountId: string, lid: string | null | undefined): string | null {
    if (!lid) return null;
    const norm = this.normalizeLookupJid(lid);
    if (!norm) return null;
    const rows = this.db
      .prepare(
        `SELECT phone_number, jid, is_saved, updated_at
         FROM contacts
         WHERE account_id = ? AND (LOWER(COALESCE(lid, '')) = ? OR LOWER(jid) = ?)
         ORDER BY
           CASE WHEN phone_number IS NOT NULL AND TRIM(phone_number) != '' THEN 0 ELSE 1 END,
           CASE WHEN LOWER(jid) LIKE '%@s.whatsapp.net' THEN 0 ELSE 1 END,
           CASE WHEN is_saved = 1 THEN 0 ELSE 1 END,
           updated_at DESC`
      )
      .all(accountId, norm, norm) as Array<{ phone_number: string | null; jid: string }>;
    for (const row of rows) {
      const digits = canonicalizePhoneDigits(row.phone_number ?? '') || canonicalizePhoneDigits(row.jid);
      if (digits) return digits;
    }
    return null;
  }

  getAvatarCache(
    accountId: string,
    jid: string
  ): { url: string | null; localFile: string | null; status: AvatarStatus; fetchedAt: number; error: string | null } | null {
    const norm = this.normalizeLookupJid(jid);
    const row = this.db
      .prepare('SELECT url, local_file, status, fetched_at, error FROM avatar_cache WHERE account_id = ? AND jid = ?')
      .get(accountId, norm) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      url: row.url ? String(row.url) : null,
      localFile: row.local_file ? String(row.local_file) : null,
      status: (String(row.status) as AvatarStatus) || 'unknown',
      fetchedAt: Number(row.fetched_at),
      error: row.error ? String(row.error) : null,
    };
  }

  upsertAvatarCache(
    accountId: string,
    jid: string,
    data: { url: string | null; localFile?: string | null; status: AvatarStatus; error?: string | null }
  ): void {
    const norm = this.normalizeLookupJid(jid);
    if (!norm) return;
    this.db
      .prepare(
        `INSERT INTO avatar_cache (account_id, jid, url, local_file, status, error, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, jid) DO UPDATE SET
           url = excluded.url,
           local_file = COALESCE(excluded.local_file, avatar_cache.local_file),
           status = excluded.status,
           error = excluded.error,
           fetched_at = excluded.fetched_at`
      )
      .run(accountId, norm, data.url, data.localFile ?? null, data.status, data.error ?? null, Date.now());
  }

  invalidateAvatarCache(accountId: string, jid: string): void {
    const norm = this.normalizeLookupJid(jid);
    this.db.prepare('DELETE FROM avatar_cache WHERE account_id = ? AND jid = ?').run(accountId, norm);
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
    opts?: {
      search?: string;
      filter?: 'ALL' | 'PRIVATE' | 'GROUP' | 'UNREAD' | 'UNREPLIED';
      sort?: 'recent' | 'unread' | 'unreplied' | 'priority' | 'name';
      limit?: number;
      offset?: number;
    }
  ): { total: number; counts: ConversationCounts; items: ConversationSummary[] } {
    const limit = Math.max(1, Math.min(200, opts?.limit ?? 50));
    const offset = Math.max(0, opts?.offset ?? 0);
    const sortMode = opts?.sort ?? 'recent';
    const rawSearch = opts?.search?.trim().toLowerCase() ?? '';
    const q = rawSearch ? `%${rawSearch}%` : null;

    const baseWhere: string[] = ['c.account_id = ?'];
    const baseParams: Array<string | number> = [accountId];
    if (q) {
      baseWhere.push(`(
        LOWER(c.display_name) LIKE ?
        OR LOWER(c.chat_id) LIKE ?
        OR LOWER(c.last_message_text) LIKE ?
        OR EXISTS (
          SELECT 1 FROM contacts ct
          WHERE ct.account_id = c.account_id
            AND (
              LOWER(ct.jid) = LOWER(c.chat_id)
              OR LOWER(COALESCE(ct.lid, '')) = LOWER(c.chat_id)
              OR (
                c.chat_id LIKE '%@s.whatsapp.net'
                AND ct.phone_number IS NOT NULL
                AND ct.phone_number != ''
                AND ct.phone_number = CASE
                  WHEN instr(c.chat_id, ':') > 0 THEN substr(c.chat_id, 1, instr(c.chat_id, ':') - 1)
                  ELSE substr(c.chat_id, 1, instr(c.chat_id, '@') - 1)
                END
              )
              OR (
                c.chat_id LIKE '%@lid'
                AND ct.phone_number IS NOT NULL
                AND ct.phone_number != ''
                AND ct.phone_number IN (
                  SELECT cl.phone_number FROM contacts cl
                  WHERE cl.account_id = c.account_id
                    AND cl.phone_number IS NOT NULL
                    AND cl.phone_number != ''
                    AND (LOWER(cl.jid) = LOWER(c.chat_id) OR LOWER(COALESCE(cl.lid, '')) = LOWER(c.chat_id))
                )
              )
            )
            AND (
              LOWER(COALESCE(ct.name, '')) LIKE ?
              OR LOWER(COALESCE(ct.notify, '')) LIKE ?
              OR LOWER(COALESCE(ct.verified_name, '')) LIKE ?
              OR LOWER(COALESCE(ct.phone_number, '')) LIKE ?
            )
        )
        OR EXISTS (
          SELECT 1 FROM messages ms
          WHERE ms.account_id = c.account_id
            AND ms.chat_id = c.chat_id
            AND LOWER(ms.text) LIKE ?
        )
      )`);
      baseParams.push(q, q, q, q, q, q, q, q);
    }

    // Real counts across all conversations of this account (independent of current filter)
    const countRows = this.db
      .prepare(
        `SELECT
          c.chat_type,
          SUM(CASE WHEN m.from_me = 0 AND m.viewed_in_inbox_at IS NULL THEN 1 ELSE 0 END) AS unread_cnt,
          MAX(CASE WHEN m.from_me = 0 AND m.kind != 'SYSTEM' THEN m.timestamp_ms END) AS last_in,
          MAX(CASE WHEN m.from_me = 1 AND COALESCE(m.is_automated, 0) = 0 AND m.kind != 'SYSTEM' THEN m.timestamp_ms END) AS last_out
        FROM conversations c
        LEFT JOIN messages m ON m.account_id = c.account_id AND m.chat_id = c.chat_id
        WHERE c.account_id = ?
        GROUP BY c.account_id, c.chat_id`
      )
      .all(accountId) as Array<Record<string, unknown>>;

    const counts: ConversationCounts = { all: 0, private: 0, group: 0, unread: 0, unreplied: 0 };
    for (const cr of countRows) {
      counts.all += 1;
      const ct = String(cr.chat_type);
      if (ct === 'PRIVATE' || ct === 'UNSAVED') counts.private += 1;
      if (ct === 'GROUP') counts.group += 1;
      if (Number(cr.unread_cnt ?? 0) > 0) counts.unread += 1;
      const li = cr.last_in !== null && cr.last_in !== undefined ? Number(cr.last_in) : null;
      const lo = cr.last_out !== null && cr.last_out !== undefined ? Number(cr.last_out) : null;
      if (li !== null && (lo === null || li > lo)) counts.unreplied += 1;
    }

    const filterWhere = [...baseWhere];
    let havingClause = '';
    if (opts?.filter === 'PRIVATE') {
      filterWhere.push("c.chat_type IN ('PRIVATE', 'UNSAVED')");
    } else if (opts?.filter === 'GROUP') {
      filterWhere.push("c.chat_type = 'GROUP'");
    } else if (opts?.filter === 'UNREAD') {
      havingClause = 'HAVING unread_in_inbox_count > 0';
    } else if (opts?.filter === 'UNREPLIED') {
      havingClause = 'HAVING last_incoming_at IS NOT NULL AND (last_outgoing_reply_at IS NULL OR last_incoming_at > last_outgoing_reply_at)';
    }

    let orderClause = 'c.last_message_at DESC';
    if (sortMode === 'unread') {
      orderClause = 'unread_in_inbox_count DESC, c.last_message_at DESC';
    } else if (sortMode === 'unreplied') {
      orderClause =
        'CASE WHEN last_incoming_at IS NOT NULL AND (last_outgoing_reply_at IS NULL OR last_incoming_at > last_outgoing_reply_at) THEN 0 ELSE 1 END ASC, c.last_message_at DESC';
    } else if (sortMode === 'priority') {
      orderClause =
        'CASE WHEN unread_in_inbox_count > 0 AND last_incoming_at IS NOT NULL AND (last_outgoing_reply_at IS NULL OR last_incoming_at > last_outgoing_reply_at) THEN 0 WHEN unread_in_inbox_count > 0 THEN 1 WHEN last_incoming_at IS NOT NULL AND (last_outgoing_reply_at IS NULL OR last_incoming_at > last_outgoing_reply_at) THEN 2 ELSE 3 END ASC, c.last_message_at DESC';
    }

    const limitOffsetSql = sortMode === 'name' ? '' : 'LIMIT ? OFFSET ?';
    const queryParams = sortMode === 'name' ? baseParams : [...baseParams, limit, offset];

    const filteredAggSql = `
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
        SUM(CASE WHEN m.from_me = 0 AND m.receipt_sent_at IS NULL THEN 1 ELSE 0 END) AS pending_receipt_count,
        MAX(CASE WHEN m.from_me = 0 AND m.kind != 'SYSTEM' THEN m.timestamp_ms END) AS last_incoming_at,
        MAX(CASE WHEN m.from_me = 1 AND COALESCE(m.is_automated, 0) = 0 AND m.kind != 'SYSTEM' THEN m.timestamp_ms END) AS last_outgoing_reply_at
      FROM conversations c
      LEFT JOIN messages m ON m.account_id = c.account_id AND m.chat_id = c.chat_id
      WHERE ${filterWhere.join(' AND ')}
      GROUP BY c.account_id, c.chat_id
      ${havingClause}
      ORDER BY ${orderClause}
      ${limitOffsetSql}
    `;

    const totalSql = `
      SELECT COUNT(*) AS cnt FROM (
        SELECT
          c.chat_id,
          SUM(CASE WHEN m.from_me = 0 AND m.viewed_in_inbox_at IS NULL THEN 1 ELSE 0 END) AS unread_in_inbox_count,
          MAX(CASE WHEN m.from_me = 0 AND m.kind != 'SYSTEM' THEN m.timestamp_ms END) AS last_incoming_at,
          MAX(CASE WHEN m.from_me = 1 AND COALESCE(m.is_automated, 0) = 0 AND m.kind != 'SYSTEM' THEN m.timestamp_ms END) AS last_outgoing_reply_at
        FROM conversations c
        LEFT JOIN messages m ON m.account_id = c.account_id AND m.chat_id = c.chat_id
        WHERE ${filterWhere.join(' AND ')}
        GROUP BY c.account_id, c.chat_id
        ${havingClause}
      )
    `;

    const rows = this.db.prepare(filteredAggSql).all(...queryParams) as Array<Record<string, unknown>>;
    const countRow = this.db.prepare(totalSql).get(...baseParams) as { cnt: number };
    const contactsIdx = this.loadContactsIndex(accountId);
    const avatarIdx = this.loadAvatarIndex(accountId);

    const mapped = rows.map((r) => {
      const chatId = String(r.chat_id);
      const chatType = String(r.chat_type) as ConversationSummary['chatType'];
      const isGroup = chatType === 'GROUP' || chatId.endsWith('@g.us');
      const ident = this.resolveIdentityFromIndex(contactsIdx, chatId, String(r.display_name), isGroup);
      const phoneJid = ident.phoneNumber ? `${ident.phoneNumber}@s.whatsapp.net` : '';
      const av =
        avatarIdx.get(this.normalizeLookupJid(chatId)) ??
        (phoneJid ? avatarIdx.get(phoneJid) : undefined);
      const lastIn = r.last_incoming_at !== null && r.last_incoming_at !== undefined ? Number(r.last_incoming_at) : null;
      const lastOut = r.last_outgoing_reply_at !== null && r.last_outgoing_reply_at !== undefined ? Number(r.last_outgoing_reply_at) : null;
      const isUnreplied = lastIn !== null && (lastOut === null || lastIn > lastOut);

      return {
        accountId: String(r.account_id),
        chatId,
        chatType,
        displayName:
          String(r.display_name || '').trim() &&
          !String(r.display_name).includes('@s.whatsapp.net') &&
          !String(r.display_name).includes('@lid')
            ? String(r.display_name).trim()
            : ident.displayLabel,
        phoneNumber: ident.phoneNumber,
        contactName: ident.contactName,
        profileName: ident.profileName,
        isSavedContact: ident.isSavedContact,
        avatarUrl: av?.url ?? null,
        avatarStatus: av?.status ?? 'unknown',
        displayLabel: ident.displayLabel,
        lastMessageText: String(r.last_message_text),
        lastMessageKind: String(r.last_message_kind) as MessageKind,
        lastMessageFromMe: Number(r.last_message_from_me) === 1,
        lastMessageAt: Number(r.last_message_at),
        lastIncomingAt: lastIn,
        lastOutgoingReplyAt: lastOut,
        isUnreplied,
        messageCount: Number(r.message_count),
        unreadInInboxCount: Number(r.unread_in_inbox_count ?? 0),
        pendingReceiptCount: Number(r.pending_receipt_count ?? 0),
      };
    });

    if (sortMode === 'name') {
      mapped.sort((a, b) =>
        a.displayLabel.localeCompare(b.displayLabel, 'id', { sensitivity: 'base' })
      );
      return {
        total: Number(countRow.cnt),
        counts,
        items: mapped.slice(offset, offset + limit),
      };
    }

    return {
      total: Number(countRow.cnt),
      counts,
      items: mapped,
    };
  }

  getAccountDiagnostics(accountId: string): {
    accountId: string;
    conversations: { total: number; lidChats: number; lidResolved: number; lidUnresolved: number; groups: number };
    contacts: { total: number; saved: number; unsaved: number; emptyLidStubs: number };
    messages: { total: number; automated: number; system: number };
    avatars: { total: number; available: number; unavailable: number; restricted: number };
    media: { total: number; availableLocal: number; totalBytes: number; statusesDownloaded: number };
    automations: { rules: number; forwardLogs: number; recoveredMessages: number; accessRules: number };
  } {
    const convRows = this.db
      .prepare('SELECT chat_id, chat_type, display_name FROM conversations WHERE account_id = ?')
      .all(accountId) as Array<{ chat_id: string; chat_type: string; display_name: string }>;
    const idx = this.loadContactsIndex(accountId);
    let lidChats = 0;
    let lidResolved = 0;
    let groups = 0;
    for (const c of convRows) {
      if (c.chat_type === 'GROUP' || c.chat_id.endsWith('@g.us')) {
        groups += 1;
        continue;
      }
      if (c.chat_id.endsWith('@lid')) {
        lidChats += 1;
        const ident = this.resolveIdentityFromIndex(idx, c.chat_id, c.display_name, false);
        if (ident.phoneNumber || ident.contactName || ident.profileName) {
          lidResolved += 1;
        }
      }
    }

    const cRow = this.db
      .prepare(
        `SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN is_saved = 1 THEN 1 ELSE 0 END) AS saved,
          SUM(CASE WHEN is_saved = 0 THEN 1 ELSE 0 END) AS unsaved,
          SUM(CASE WHEN LOWER(jid) LIKE '%@lid' AND (phone_number IS NULL OR TRIM(phone_number) = '') AND (name IS NULL OR TRIM(name) = '') AND (notify IS NULL OR TRIM(notify) = '') THEN 1 ELSE 0 END) AS stubs
         FROM contacts WHERE account_id = ?`
      )
      .get(accountId) as Record<string, unknown>;

    const mRow = this.db
      .prepare(
        `SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN COALESCE(is_automated, 0) = 1 THEN 1 ELSE 0 END) AS automated,
          SUM(CASE WHEN kind = 'SYSTEM' THEN 1 ELSE 0 END) AS system
         FROM messages WHERE account_id = ?`
      )
      .get(accountId) as Record<string, unknown>;

    const aRow = this.db
      .prepare(
        `SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END) AS available,
          SUM(CASE WHEN status = 'unavailable' THEN 1 ELSE 0 END) AS unavailable,
          SUM(CASE WHEN status = 'restricted' THEN 1 ELSE 0 END) AS restricted
         FROM avatar_cache WHERE account_id = ?`
      )
      .get(accountId) as Record<string, unknown>;

    const medRow = this.db
      .prepare(
        `SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN available = 1 THEN 1 ELSE 0 END) AS avail,
          COALESCE(SUM(CASE WHEN available = 1 THEN size_bytes ELSE 0 END), 0) AS bytes
         FROM media_items WHERE account_id = ?`
      )
      .get(accountId) as Record<string, unknown>;

    const stRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM status_items WHERE account_id = ? AND downloaded = 1')
      .get(accountId) as { cnt: number };

    const ruleRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM automation_rules WHERE account_id = ?')
      .get(accountId) as { cnt: number };

    const fwdRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM auto_forward_logs WHERE account_id = ?')
      .get(accountId) as { cnt: number };

    const recRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM messages WHERE account_id = ? AND (is_deleted = 1 OR edited_from_text IS NOT NULL)')
      .get(accountId) as { cnt: number };

    const accRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM access_list_rules WHERE account_id = ?')
      .get(accountId) as { cnt: number };

    return {
      accountId,
      conversations: {
        total: convRows.length,
        lidChats,
        lidResolved,
        lidUnresolved: Math.max(0, lidChats - lidResolved),
        groups,
      },
      contacts: {
        total: Number(cRow.total ?? 0),
        saved: Number(cRow.saved ?? 0),
        unsaved: Number(cRow.unsaved ?? 0),
        emptyLidStubs: Number(cRow.stubs ?? 0),
      },
      messages: {
        total: Number(mRow.total ?? 0),
        automated: Number(mRow.automated ?? 0),
        system: Number(mRow.system ?? 0),
      },
      avatars: {
        total: Number(aRow.total ?? 0),
        available: Number(aRow.available ?? 0),
        unavailable: Number(aRow.unavailable ?? 0),
        restricted: Number(aRow.restricted ?? 0),
      },
      media: {
        total: Number(medRow.total ?? 0),
        availableLocal: Number(medRow.avail ?? 0),
        totalBytes: Number(medRow.bytes ?? 0),
        statusesDownloaded: Number(stRow.cnt ?? 0),
      },
      automations: {
        rules: Number(ruleRow.cnt ?? 0),
        forwardLogs: Number(fwdRow.cnt ?? 0),
        recoveredMessages: Number(recRow.cnt ?? 0),
        accessRules: Number(accRow.cnt ?? 0),
      },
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
         ORDER BY timestamp_ms DESC, rowid DESC
         LIMIT ? OFFSET ?`
      )
      .all(accountId, chatId, limit, offset) as Array<Record<string, unknown>>;

    const mediaMap = this.getMediaForMessageIds(rows.map((r) => String(r.id)));
    const contactsIdx = this.loadContactsIndex(accountId);

    return {
      total: Number(countRow.cnt),
      items: rows.reverse().map((r) => {
        const msg = this.mapMessageRow(r, mediaMap.get(String(r.id)) ?? null);
        if (!msg.fromMe) {
          const senderKey = msg.isGroup && msg.participantJid ? msg.participantJid : msg.senderJid;
          const ident = this.resolveIdentityFromIndex(contactsIdx, senderKey, msg.senderName, false);
          msg.senderPhone = ident.phoneNumber;
          msg.senderContactName = ident.contactName;
          msg.senderProfileName = ident.profileName;
          msg.senderIsSaved = ident.isSavedContact;
          msg.senderDisplayLabel = ident.displayLabel;
        } else {
          msg.senderDisplayLabel = 'Anda';
        }
        if (msg.quoted?.senderJid) {
          const qIdent = this.resolveIdentityFromIndex(contactsIdx, msg.quoted.senderJid, msg.quoted.senderName, false);
          msg.quoted = { ...msg.quoted, senderName: qIdent.displayLabel };
        }
        return msg;
      }),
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

  listContactsPaginated(
    accountId: string,
    opts?: {
      filter?: 'all' | 'saved' | 'unsaved' | 'recent';
      search?: string;
      limit?: number;
      offset?: number;
    }
  ): { items: ContactListItem[]; total: number; counts: ContactListCounts } {
    const limit = Math.max(1, Math.min(200, Number(opts?.limit ?? 48)));
    const offset = Math.max(0, Number(opts?.offset ?? 0));
    const filter = opts?.filter ?? 'all';

    const countRow = this.db
      .prepare(
        `SELECT
          COUNT(*) AS all_cnt,
          SUM(CASE WHEN is_saved = 1 THEN 1 ELSE 0 END) AS saved_cnt,
          SUM(CASE WHEN is_saved = 0 THEN 1 ELSE 0 END) AS unsaved_cnt
         FROM contacts WHERE account_id = ?`
      )
      .get(accountId) as { all_cnt: number; saved_cnt: number; unsaved_cnt: number };

    const recentCountRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM contacts ct
         WHERE ct.account_id = ?
           AND EXISTS (
             SELECT 1 FROM conversations cv
             WHERE cv.account_id = ct.account_id AND (cv.chat_id = ct.jid OR cv.chat_id = ct.lid) AND cv.last_message_at > 0
           )`
      )
      .get(accountId) as { cnt: number };

    const counts: ContactListCounts = {
      all: Number(countRow.all_cnt ?? 0),
      saved: Number(countRow.saved_cnt ?? 0),
      unsaved: Number(countRow.unsaved_cnt ?? 0),
      recent: Number(recentCountRow.cnt ?? 0),
    };

    const where: string[] = ['ct.account_id = ?'];
    const params: Array<string | number> = [accountId];
    if (filter === 'saved') {
      where.push('ct.is_saved = 1');
    } else if (filter === 'unsaved') {
      where.push('ct.is_saved = 0');
    } else if (filter === 'recent') {
      where.push(
        `EXISTS (
          SELECT 1 FROM conversations cv
          WHERE cv.account_id = ct.account_id
            AND (cv.chat_id = ct.jid OR (ct.lid IS NOT NULL AND cv.chat_id = ct.lid))
            AND cv.last_message_at > 0
        )`
      );
    }
    if (opts?.search?.trim()) {
      const q = `%${opts.search.trim().toLowerCase()}%`;
      where.push(
        "(LOWER(COALESCE(ct.name, '')) LIKE ? OR LOWER(COALESCE(ct.notify, '')) LIKE ? OR LOWER(COALESCE(ct.verified_name, '')) LIKE ? OR LOWER(COALESCE(ct.phone_number, '')) LIKE ?)"
      );
      params.push(q, q, q, q);
    }

    const orderBy =
      filter === 'recent'
        ? 'COALESCE(conv_last_msg_at, 0) DESC, ct.updated_at DESC'
        : 'ct.is_saved DESC, COALESCE(ct.name, ct.notify, ct.phone_number, ct.jid) ASC';

    const totalRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM contacts ct
         WHERE ${where.join(' AND ')}`
      )
      .get(...params) as { cnt: number };

    const rows = this.db
      .prepare(
        `SELECT
          ct.*,
          (
            SELECT MAX(cv.last_message_at) FROM conversations cv
            WHERE cv.account_id = ct.account_id
              AND (cv.chat_id = ct.jid OR (ct.lid IS NOT NULL AND cv.chat_id = ct.lid))
          ) AS conv_last_msg_at,
          av.local_file AS avatar_local_file,
          av.url AS avatar_url,
          av.status AS avatar_status
         FROM contacts ct
         LEFT JOIN avatar_cache av ON av.account_id = ct.account_id AND av.jid = LOWER(ct.jid)
         WHERE ${where.join(' AND ')}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Array<Record<string, unknown>>;

    return {
      total: Number(totalRow.cnt ?? 0),
      counts,
      items: rows.map((r) => {
        const jid = String(r.jid);
        const phone = canonicalizePhoneDigits(String(r.phone_number ?? '')) || canonicalizePhoneDigits(jid) || null;
        const name = r.name ? String(r.name) : null;
        const notify = r.notify ? String(r.notify) : null;
        const verifiedName = r.verified_name ? String(r.verified_name) : null;
        const isSaved = Number(r.is_saved) === 1;
        const localFile = r.avatar_local_file ? String(r.avatar_local_file) : null;
        const avatarUrl = localFile
          ? `/api/accounts/${encodeURIComponent(accountId)}/avatar-file/${encodeURIComponent(localFile)}`
          : r.avatar_url
            ? String(r.avatar_url)
            : null;
        const fmt = formatIdentityDisplayLabel({
          phoneNumber: phone,
          contactName: isSaved ? name : null,
          profileName: notify || verifiedName || (!isSaved ? name : null),
          isGroup: false,
        });
        return {
          accountId: String(r.account_id),
          jid,
          lid: r.lid ? String(r.lid) : null,
          phoneNumber: phone,
          name,
          notify,
          verifiedName,
          isSaved,
          updatedAt: Number(r.updated_at),
          displayLabel: fmt.displayLabel,
          avatarUrl,
          avatarStatus: (r.avatar_status ? String(r.avatar_status) : 'unknown') as AvatarStatus,
          lastMessageAt: r.conv_last_msg_at ? Number(r.conv_last_msg_at) : null,
        };
      }),
    };
  }

  listGroups(
    accountId: string,
    opts?: { search?: string; limit?: number; offset?: number }
  ): { items: GroupListItem[]; total: number } {
    const limit = Math.max(1, Math.min(200, Number(opts?.limit ?? 100)));
    const offset = Math.max(0, Number(opts?.offset ?? 0));
    const where: string[] = ["c.account_id = ?", "c.chat_type = 'GROUP'"];
    const params: Array<string | number> = [accountId];
    if (opts?.search?.trim()) {
      const q = `%${opts.search.trim().toLowerCase()}%`;
      where.push('LOWER(c.display_name) LIKE ?');
      params.push(q);
    }
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM conversations c WHERE ${where.join(' AND ')}`)
      .get(...params) as { cnt: number };
    const rows = this.db
      .prepare(
        `SELECT
          c.account_id,
          c.chat_id,
          c.display_name,
          c.last_message_at,
          c.member_count,
          (SELECT COUNT(*) FROM messages m WHERE m.account_id = c.account_id AND m.chat_id = c.chat_id) AS msg_cnt,
          av.local_file AS avatar_local_file,
          av.url AS avatar_url,
          av.status AS avatar_status
         FROM conversations c
         LEFT JOIN avatar_cache av ON av.account_id = c.account_id AND av.jid = LOWER(c.chat_id)
         WHERE ${where.join(' AND ')}
         ORDER BY c.last_message_at DESC, c.display_name ASC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Array<Record<string, unknown>>;
    return {
      total: Number(totalRow.cnt ?? 0),
      items: rows.map((r) => {
        const localFile = r.avatar_local_file ? String(r.avatar_local_file) : null;
        const avatarUrl = localFile
          ? `/api/accounts/${encodeURIComponent(accountId)}/avatar-file/${encodeURIComponent(localFile)}`
          : r.avatar_url
            ? String(r.avatar_url)
            : null;
        return {
          accountId: String(r.account_id),
          groupJid: String(r.chat_id),
          displayName: String(r.display_name).includes('@g.us') ? 'Grup WhatsApp' : String(r.display_name),
          messageCount: Number(r.msg_cnt ?? 0),
          lastMessageAt: Number(r.last_message_at ?? 0),
          participantCount: typeof r.member_count === 'number' ? r.member_count : r.member_count != null ? Number(r.member_count) : null,
          avatarUrl,
          avatarStatus: (r.avatar_status ? String(r.avatar_status) : 'unknown') as AvatarStatus,
        };
      }),
    };
  }

  upsertGroupDirectoryEntry(
    accountId: string,
    groupJid: string,
    displayName: string,
    participantCount: number | null
  ): void {
    const cleanJid = groupJid.trim();
    if (!cleanJid.endsWith('@g.us')) return;
    const cleanName = displayName.trim();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO conversations (account_id, chat_id, chat_type, display_name, last_message_text, last_message_kind, last_message_from_me, last_message_at, updated_at, member_count)
         VALUES (?, ?, 'GROUP', ?, '', 'TEXT', 0, 0, ?, ?)
         ON CONFLICT(account_id, chat_id) DO UPDATE SET
           chat_type = 'GROUP',
           display_name = CASE WHEN excluded.display_name != '' AND excluded.display_name NOT LIKE '%@g.us' THEN excluded.display_name ELSE conversations.display_name END,
           member_count = COALESCE(excluded.member_count, conversations.member_count),
           updated_at = excluded.updated_at`
      )
      .run(accountId, cleanJid, cleanName || cleanJid, now, participantCount);
  }

  listMediaLibrary(
    accountId: string,
    opts?: {
      category?: MediaLibraryCategory;
      search?: string;
      limit?: number;
      offset?: number;
    }
  ): { items: MediaLibraryItem[]; total: number; counts: MediaLibraryCounts } {
    const limit = Math.max(1, Math.min(120, Number(opts?.limit ?? 36)));
    const offset = Math.max(0, Number(opts?.offset ?? 0));
    const category: MediaLibraryCategory = opts?.category ?? 'all';
    const q = opts?.search?.trim() ? `%${opts.search.trim().toLowerCase()}%` : null;

    const msgCountsRow = this.db
      .prepare(
        `SELECT
          COUNT(*) AS total_cnt,
          SUM(CASE WHEN mi.kind = 'IMAGE' THEN 1 ELSE 0 END) AS img_cnt,
          SUM(CASE WHEN mi.kind IN ('VIDEO', 'GIF') THEN 1 ELSE 0 END) AS vid_cnt,
          SUM(CASE WHEN mi.kind IN ('AUDIO', 'VOICE_NOTE') THEN 1 ELSE 0 END) AS aud_cnt,
          SUM(CASE WHEN mi.kind = 'DOCUMENT' THEN 1 ELSE 0 END) AS doc_cnt,
          SUM(CASE WHEN c.chat_type IN ('PRIVATE', 'UNSAVED') THEN 1 ELSE 0 END) AS priv_cnt,
          SUM(CASE WHEN c.chat_type = 'GROUP' THEN 1 ELSE 0 END) AS grp_cnt
         FROM media_items mi
         JOIN messages m ON m.id = mi.message_id
         LEFT JOIN conversations c ON c.account_id = m.account_id AND c.chat_id = m.chat_id
         WHERE mi.account_id = ?`
      )
      .get(accountId) as Record<string, unknown>;

    const statusCountRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM status_items WHERE account_id = ? AND downloaded = 1')
      .get(accountId) as { cnt: number };

    const counts: MediaLibraryCounts = {
      all: Number(msgCountsRow.total_cnt ?? 0) + Number(statusCountRow.cnt ?? 0),
      image: Number(msgCountsRow.img_cnt ?? 0),
      video: Number(msgCountsRow.vid_cnt ?? 0),
      audio: Number(msgCountsRow.aud_cnt ?? 0),
      document: Number(msgCountsRow.doc_cnt ?? 0),
      private: Number(msgCountsRow.priv_cnt ?? 0),
      group: Number(msgCountsRow.grp_cnt ?? 0),
      status: Number(statusCountRow.cnt ?? 0),
    };

    const contactsIdx = this.loadContactsIndex(accountId);

    if (category === 'status') {
      const sWhere: string[] = ['account_id = ?', 'downloaded = 1'];
      const sParams: Array<string | number> = [accountId];
      if (q) {
        sWhere.push("(LOWER(COALESCE(file_name, '')) LIKE ? OR LOWER(COALESCE(poster_name, '')) LIKE ? OR LOWER(COALESCE(caption, '')) LIKE ?)");
        sParams.push(q, q, q);
      }
      const totalRow = this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM status_items WHERE ${sWhere.join(' AND ')}`)
        .get(...sParams) as { cnt: number };
      const rows = this.db
        .prepare(
          `SELECT * FROM status_items
           WHERE ${sWhere.join(' AND ')}
           ORDER BY created_at DESC
           LIMIT ? OFFSET ?`
        )
        .all(...sParams, limit, offset) as Array<Record<string, unknown>>;
      return {
        total: Number(totalRow.cnt ?? 0),
        counts,
        items: rows.map((r) => {
          const ident = this.resolveIdentityFromIndex(contactsIdx, String(r.poster_jid), String(r.poster_name ?? ''), false);
          return {
            id: String(r.id),
            source: 'status',
            accountId,
            messageId: null,
            chatId: String(r.poster_jid),
            chatType: 'STATUS',
            sourceLabel: 'Status WhatsApp',
            senderLabel: ident.displayLabel,
            kind: String(r.kind) as MessageKind,
            mimeType: String(r.mime_type ?? 'application/octet-stream'),
            fileName: r.local_path ? path.basename(String(r.local_path)) : String(r.file_name ?? 'status-media'),
            sizeBytes: Number(r.size_bytes ?? 0),
            available: Boolean(r.downloaded) && Boolean(r.local_path),
            caption: r.caption ? String(r.caption) : null,
            createdAt: Number(r.created_at),
          };
        }),
      };
    }

    const where: string[] = ['mi.account_id = ?'];
    const params: Array<string | number> = [accountId];
    if (category === 'image') where.push("mi.kind = 'IMAGE'");
    else if (category === 'video') where.push("mi.kind IN ('VIDEO', 'GIF')");
    else if (category === 'audio') where.push("mi.kind IN ('AUDIO', 'VOICE_NOTE')");
    else if (category === 'document') where.push("mi.kind = 'DOCUMENT'");
    else if (category === 'private') where.push("c.chat_type IN ('PRIVATE', 'UNSAVED')");
    else if (category === 'group') where.push("c.chat_type = 'GROUP'");

    if (q) {
      where.push("(LOWER(mi.file_name) LIKE ? OR LOWER(COALESCE(c.display_name, '')) LIKE ? OR LOWER(COALESCE(m.caption, m.text, '')) LIKE ?)");
      params.push(q, q, q);
    }

    const totalRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM media_items mi
         JOIN messages m ON m.id = mi.message_id
         LEFT JOIN conversations c ON c.account_id = m.account_id AND c.chat_id = m.chat_id
         WHERE ${where.join(' AND ')}`
      )
      .get(...params) as { cnt: number };

    const rows = this.db
      .prepare(
        `SELECT
          mi.*,
          m.chat_id AS msg_chat_id,
          m.sender_jid AS msg_sender_jid,
          m.participant_jid AS msg_participant_jid,
          m.sender_name AS msg_sender_name,
          m.from_me AS msg_from_me,
          m.caption AS msg_caption,
          m.is_group AS msg_is_group,
          COALESCE(c.chat_type, 'PRIVATE') AS chat_type,
          COALESCE(c.display_name, '') AS chat_display_name
         FROM media_items mi
         JOIN messages m ON m.id = mi.message_id
         LEFT JOIN conversations c ON c.account_id = m.account_id AND c.chat_id = m.chat_id
         WHERE ${where.join(' AND ')}
         ORDER BY mi.created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Array<Record<string, unknown>>;

    return {
      total: Number(totalRow.cnt ?? 0),
      counts,
      items: rows.map((r) => {
        const chatId = String(r.msg_chat_id);
        const isGroup = Number(r.msg_is_group) === 1 || String(r.chat_type) === 'GROUP';
        const srcIdent = this.resolveIdentityFromIndex(contactsIdx, chatId, String(r.chat_display_name), isGroup);
        const senderKey = isGroup && r.msg_participant_jid ? String(r.msg_participant_jid) : String(r.msg_sender_jid);
        const senderIdent = Number(r.msg_from_me) === 1
          ? { displayLabel: 'Anda' }
          : this.resolveIdentityFromIndex(contactsIdx, senderKey, String(r.msg_sender_name), false);
        return {
          id: String(r.id),
          source: 'message',
          accountId,
          messageId: String(r.message_id),
          chatId,
          chatType: String(r.chat_type) as MediaLibraryItem['chatType'],
          sourceLabel: srcIdent.displayLabel,
          senderLabel: senderIdent.displayLabel,
          kind: String(r.kind) as MessageKind,
          mimeType: String(r.mime_type),
          fileName: String(r.file_name),
          sizeBytes: Number(r.size_bytes ?? 0),
          available: Number(r.available) === 1,
          caption: r.msg_caption ? String(r.msg_caption) : null,
          createdAt: Number(r.created_at),
        };
      }),
    };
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
      .prepare(
        `SELECT id FROM auto_forward_logs
         WHERE account_id = ? AND source_message_id = ? AND destination_jid = ?
           AND status IN ('SUCCESS', 'SENT', 'SKIPPED_DUPLICATE')`
      )
      .get(accountId, sourceMessageId, destinationJid);
    return Boolean(row);
  }

  addAutoForwardLog(input: Omit<AutoForwardLogRecord, 'createdAt'>): void {
    this.db
      .prepare(
        `INSERT INTO auto_forward_logs (id, account_id, source_chat_id, source_message_id, sender_jid, destination_jid, kind, status, error, feature, source_type, destination_label, wa_message_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, source_message_id, destination_jid) DO UPDATE SET
           status = CASE WHEN auto_forward_logs.status IN ('SUCCESS', 'SENT', 'SKIPPED_DUPLICATE') THEN auto_forward_logs.status ELSE excluded.status END,
           error = CASE WHEN auto_forward_logs.status IN ('SUCCESS', 'SENT', 'SKIPPED_DUPLICATE') THEN auto_forward_logs.error ELSE excluded.error END,
           feature = COALESCE(excluded.feature, auto_forward_logs.feature),
           source_type = COALESCE(excluded.source_type, auto_forward_logs.source_type),
           destination_label = COALESCE(excluded.destination_label, auto_forward_logs.destination_label),
           wa_message_id = COALESCE(excluded.wa_message_id, auto_forward_logs.wa_message_id),
           created_at = CASE WHEN auto_forward_logs.status IN ('SUCCESS', 'SENT', 'SKIPPED_DUPLICATE') THEN auto_forward_logs.created_at ELSE excluded.created_at END`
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
        input.feature ?? null,
        input.sourceType ?? null,
        input.destinationLabel ?? null,
        input.waMessageId ?? null,
        Date.now()
      );
  }

  resolveContactDisplayForAlert(
    accountId: string,
    jid: string | null | undefined
  ): { phone: string | null; name: string | null } {
    const clean = (jid ?? '').trim();
    if (!clean) return { phone: null, name: null };
    const bare = clean.replace(/:\d+(@)/, '$1');
    const digits = canonicalizePhoneDigits(bare.endsWith('@s.whatsapp.net') ? bare : '');
    const row = this.db
      .prepare(
        `SELECT phone_number, name, notify, verified_name, is_saved FROM contacts
         WHERE account_id = ? AND (
           LOWER(jid) = LOWER(?)
           OR LOWER(COALESCE(lid, '')) = LOWER(?)
           OR (? != '' AND phone_number = ?)
         )
         ORDER BY is_saved DESC, updated_at DESC
         LIMIT 1`
      )
      .get(accountId, bare, bare, digits, digits) as Record<string, unknown> | undefined;
    if (!row) {
      return { phone: digits || null, name: null };
    }
    const phone = canonicalizePhoneDigits(String(row.phone_number ?? '')) || digits || null;
    const savedName = Number(row.is_saved) === 1 && row.name ? String(row.name).trim() : '';
    const profileName = String(row.notify ?? row.verified_name ?? row.name ?? '').trim();
    return {
      phone,
      name: savedName || profileName || null,
    };
  }

  getConversationDisplayName(accountId: string, chatId: string | null | undefined): string | null {
    const clean = (chatId ?? '').trim();
    if (!clean) return null;
    const row = this.db
      .prepare('SELECT display_name FROM conversations WHERE account_id = ? AND chat_id = ? LIMIT 1')
      .get(accountId, clean) as { display_name?: string | null } | undefined;
    const name = (row?.display_name ?? '').trim();
    return name || null;
  }

  listAutoForwardLogs(
    accountId: string,
    limit = 100,
    opts?: { feature?: ForwardingFeatureKey | 'all'; status?: 'ALL' | 'SUCCESS' | 'PROCESSING' | 'FAILED' | 'BLOCKED_CONFIG' }
  ): AutoForwardLogRecord[] {
    const safeLimit = Math.max(1, Math.min(300, limit));
    const where: string[] = ['account_id = ?'];
    const params: Array<string | number> = [accountId];

    if (opts?.feature && opts.feature !== 'all') {
      if (opts.feature === 'auto_forward') {
        where.push("(feature = 'auto_forward' OR (feature IS NULL AND source_message_id NOT LIKE 'antidelete:%' AND source_message_id NOT LIKE 'antiedit:%' AND source_message_id NOT LIKE 'status:%' AND source_message_id NOT LIKE 'viewonce:%'))");
      } else if (opts.feature === 'anti_delete') {
        where.push("(feature = 'anti_delete' OR (feature IS NULL AND source_message_id LIKE 'antidelete:%'))");
      } else if (opts.feature === 'anti_edit') {
        where.push("(feature = 'anti_edit' OR (feature IS NULL AND source_message_id LIKE 'antiedit:%'))");
      } else if (opts.feature === 'status_download') {
        where.push("(feature = 'status_download' OR (feature IS NULL AND source_message_id LIKE 'status:%'))");
      } else if (opts.feature === 'view_once') {
        where.push("(feature = 'view_once' OR (feature IS NULL AND source_message_id LIKE 'viewonce:%'))");
      }
    }

    if (opts?.status && opts.status !== 'ALL') {
      if (opts.status === 'SUCCESS') {
        where.push("status IN ('SUCCESS', 'SENT', 'SKIPPED_DUPLICATE')");
      } else {
        where.push('status = ?');
        params.push(opts.status);
      }
    }

    const rows = this.db
      .prepare(`SELECT * FROM auto_forward_logs WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, safeLimit) as Array<Record<string, unknown>>;

    return rows.map((r) => {
      const srcMsgId = String(r.source_message_id);
      const inferredFeature: ForwardingFeatureKey =
        (r.feature as ForwardingFeatureKey | null) ||
        (srcMsgId.startsWith('antidelete:')
          ? 'anti_delete'
          : srcMsgId.startsWith('antiedit:')
            ? 'anti_edit'
            : srcMsgId.startsWith('status:')
              ? 'status_download'
              : srcMsgId.startsWith('viewonce:')
                ? 'view_once'
                : 'auto_forward');
      const srcChat = String(r.source_chat_id);
      const inferredSourceType: 'private' | 'group' | 'status' =
        (r.source_type as 'private' | 'group' | 'status' | null) ||
        (srcChat === 'status@broadcast' ? 'status' : srcChat.endsWith('@g.us') ? 'group' : 'private');
      const rawStatus = String(r.status);
      return {
        id: String(r.id),
        accountId: String(r.account_id),
        sourceChatId: srcChat,
        sourceMessageId: srcMsgId,
        senderJid: String(r.sender_jid),
        destinationJid: String(r.destination_jid),
        kind: String(r.kind) as MessageKind,
        status: rawStatus as AutoForwardLogRecord['status'],
        error: r.error ? String(r.error) : null,
        feature: inferredFeature,
        sourceType: inferredSourceType,
        destinationLabel: r.destination_label ? String(r.destination_label) : null,
        waMessageId: r.wa_message_id ? String(r.wa_message_id) : null,
        createdAt: Number(r.created_at),
      };
    });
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

  /**
   * Non-destructively marks cached channel follow states as 'pending' when an account
   * logs out or unlinks so re-pairing never assumes the new session is already subscribed.
   * Preserves all rows, attempt counts, and channel names (zero deletes).
   */
  resetChannelFollowStatesForRepairing(accountId: string, reason = 'Session logged out; awaiting fresh verification after re-pairing.'): number {
    const info = this.db
      .prepare(
        `UPDATE channel_follow_states
         SET status = 'pending',
             last_error = ?
         WHERE account_id = ? AND status != 'pending'`
      )
      .run(reason.slice(0, 500), accountId);
    return Number(info.changes);
  }

  appendChannelAuditLogs(
    accountId: string,
    entries: Array<{
      at: number;
      event?: string;
      trigger: string;
      channelJid: string;
      status: string;
      integrityStatus?: string;
      schedulerDecision?: string;
      viewerRole: string | null;
      attempts: number;
      retryCount?: number;
      timeoutMs?: number;
      durationMs?: number;
      errorCategory: string | null;
      message: string;
    }>,
    maxPerAccount = 200
  ): void {
    if (!entries.length) return;
    if (!this.getAccount(accountId)) return;
    const stmt = this.db.prepare(
      `INSERT INTO channel_audit_logs (
        account_id, at, event, trigger, channel_jid, status, integrity_status,
        scheduler_decision, viewer_role, attempts, retry_count, timeout_ms,
        duration_ms, error_category, message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    this.db.exec('BEGIN');
    try {
      for (const e of entries) {
        stmt.run(
          accountId,
          e.at,
          e.event ?? null,
          e.trigger,
          e.channelJid,
          e.status,
          e.integrityStatus ?? null,
          e.schedulerDecision ?? null,
          e.viewerRole ?? null,
          e.attempts ?? 0,
          e.retryCount ?? null,
          e.timeoutMs ?? null,
          e.durationMs ?? null,
          e.errorCategory ?? null,
          (e.message ?? '').slice(0, 500)
        );
      }
      this.db
        .prepare(
          `DELETE FROM channel_audit_logs
           WHERE account_id = ?
             AND id NOT IN (
               SELECT id FROM channel_audit_logs
               WHERE account_id = ?
               ORDER BY id DESC
               LIMIT ?
             )`
        )
        .run(accountId, accountId, Math.max(20, Math.floor(maxPerAccount)));
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  listChannelAuditLogs(accountId: string, limit = 200): Array<{
    at: number;
    accountId: string;
    event?: string;
    trigger: string;
    channelJid: string;
    status: string;
    integrityStatus?: string;
    schedulerDecision?: string;
    viewerRole: string | null;
    attempts: number;
    retryCount?: number;
    timeoutMs?: number;
    durationMs?: number;
    errorCategory: string | null;
    message: string;
  }> {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT * FROM channel_audit_logs
           WHERE account_id = ?
           ORDER BY id DESC
           LIMIT ?
         ) ORDER BY id ASC`
      )
      .all(accountId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      at: Number(r.at),
      accountId: String(r.account_id),
      ...(r.event ? { event: String(r.event) } : {}),
      trigger: String(r.trigger),
      channelJid: String(r.channel_jid),
      status: String(r.status),
      ...(r.integrity_status ? { integrityStatus: String(r.integrity_status) } : {}),
      ...(r.scheduler_decision ? { schedulerDecision: String(r.scheduler_decision) } : {}),
      viewerRole: r.viewer_role ? String(r.viewer_role) : null,
      attempts: Number(r.attempts ?? 0),
      ...(r.retry_count !== null && r.retry_count !== undefined ? { retryCount: Number(r.retry_count) } : {}),
      ...(r.timeout_ms !== null && r.timeout_ms !== undefined ? { timeoutMs: Number(r.timeout_ms) } : {}),
      ...(r.duration_ms !== null && r.duration_ms !== undefined ? { durationMs: Number(r.duration_ms) } : {}),
      errorCategory: r.error_category ? String(r.error_category) : null,
      message: String(r.message ?? ''),
    }));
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

  // --- Multi-Provider AI Ecosystem (encrypted per-account vault, zero plaintext leaks) ---

  private mapAiProviderRow(r: Record<string, unknown>): AiProviderRecord {
    let customModels: string[] = [];
    try {
      const parsed = JSON.parse(String(r.custom_models_json ?? '[]'));
      if (Array.isArray(parsed)) customModels = parsed.map(String);
    } catch {
      customModels = [];
    }
    return {
      id: String(r.id),
      accountId: String(r.account_id),
      catalogId: String(r.catalog_id),
      displayName: String(r.display_name),
      adapter: String(r.adapter) as AiAdapterKind,
      baseUrl: String(r.base_url),
      authHeader: String(r.auth_header ?? 'Authorization'),
      defaultModel: String(r.default_model),
      customModels,
      hasApiKey: Boolean(r.encrypted_api_key),
      keyMasked: r.key_masked ? String(r.key_masked) : null,
      enabled: Number(r.enabled) === 1,
      priority: Number(r.priority ?? 50),
      tierOverride: r.tier_override ? (String(r.tier_override) as AiTier) : null,
      allowLocal: Number(r.allow_local) === 1,
      status: String(r.status ?? 'NOT_CONFIGURED') as AiProviderConnectionStatus,
      lastTestedAt: r.last_tested_at !== null && r.last_tested_at !== undefined ? Number(r.last_tested_at) : null,
      lastError: r.last_error ? String(r.last_error) : null,
      lastLatencyMs: r.last_latency_ms !== null && r.last_latency_ms !== undefined ? Number(r.last_latency_ms) : null,
      consecutiveFailures: Number(r.consecutive_failures ?? 0),
      circuitOpenUntil: r.circuit_open_until !== null && r.circuit_open_until !== undefined ? Number(r.circuit_open_until) : null,
      rateLimitRemaining: r.rate_limit_remaining ? String(r.rate_limit_remaining) : null,
      rateLimitResetAt: r.rate_limit_reset_at ? String(r.rate_limit_reset_at) : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  listAiProviders(accountId: string): AiProviderRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM ai_providers WHERE account_id = ? ORDER BY priority ASC, display_name ASC')
      .all(accountId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAiProviderRow(r));
  }

  getAiProvider(accountId: string, providerId: string): AiProviderRecord | null {
    const row = this.db
      .prepare('SELECT * FROM ai_providers WHERE account_id = ? AND id = ?')
      .get(accountId, providerId) as Record<string, unknown> | undefined;
    return row ? this.mapAiProviderRow(row) : null;
  }

  getAiProviderApiKey(accountId: string, providerId: string): string | null {
    const row = this.db
      .prepare('SELECT encrypted_api_key FROM ai_providers WHERE account_id = ? AND id = ?')
      .get(accountId, providerId) as { encrypted_api_key: string | null } | undefined;
    if (!row?.encrypted_api_key) return null;
    return this.vault.decrypt(row.encrypted_api_key);
  }

  upsertAiProvider(input: {
    accountId: string;
    id: string;
    catalogId: string;
    displayName: string;
    adapter: AiAdapterKind;
    baseUrl: string;
    authHeader: string;
    defaultModel: string;
    customModels: string[];
    apiKey?: string | null; // undefined = keep existing, null = clear, string = encrypt & replace
    keyMasked: string | null;
    enabled: boolean;
    priority: number;
    tierOverride: AiTier | null;
    allowLocal: boolean;
    status: AiProviderConnectionStatus;
  }): AiProviderRecord {
    const now = Date.now();
    const existing = this.db
      .prepare('SELECT encrypted_api_key, key_masked, created_at FROM ai_providers WHERE account_id = ? AND id = ?')
      .get(input.accountId, input.id) as
      | { encrypted_api_key: string | null; key_masked: string | null; created_at: number }
      | undefined;

    let encryptedKey: string | null;
    let masked: string | null;
    if (input.apiKey === undefined) {
      encryptedKey = existing?.encrypted_api_key ?? null;
      masked = existing?.key_masked ?? null;
    } else if (input.apiKey === null || !input.apiKey.trim()) {
      encryptedKey = null;
      masked = null;
    } else {
      encryptedKey = this.vault.encrypt(input.apiKey.trim());
      masked = input.keyMasked;
    }

    this.db
      .prepare(
        `INSERT INTO ai_providers (
          account_id, id, catalog_id, display_name, adapter, base_url, auth_header,
          default_model, custom_models_json, encrypted_api_key, key_masked, enabled,
          priority, tier_override, allow_local, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(account_id, id) DO UPDATE SET
          catalog_id = excluded.catalog_id,
          display_name = excluded.display_name,
          adapter = excluded.adapter,
          base_url = excluded.base_url,
          auth_header = excluded.auth_header,
          default_model = excluded.default_model,
          custom_models_json = excluded.custom_models_json,
          encrypted_api_key = excluded.encrypted_api_key,
          key_masked = excluded.key_masked,
          enabled = excluded.enabled,
          priority = excluded.priority,
          tier_override = excluded.tier_override,
          allow_local = excluded.allow_local,
          status = excluded.status,
          updated_at = excluded.updated_at`
      )
      .run(
        input.accountId,
        input.id,
        input.catalogId,
        input.displayName,
        input.adapter,
        input.baseUrl,
        input.authHeader,
        input.defaultModel,
        JSON.stringify(input.customModels),
        encryptedKey,
        masked,
        input.enabled ? 1 : 0,
        input.priority,
        input.tierOverride,
        input.allowLocal ? 1 : 0,
        input.status,
        existing?.created_at ?? now,
        now
      );

    return this.getAiProvider(input.accountId, input.id)!;
  }

  updateAiProviderStatus(
    accountId: string,
    providerId: string,
    patch: {
      status?: AiProviderConnectionStatus;
      lastTestedAt?: number | null;
      lastError?: string | null;
      lastLatencyMs?: number | null;
      consecutiveFailures?: number;
      circuitOpenUntil?: number | null;
      rateLimitRemaining?: string | null;
      rateLimitResetAt?: string | null;
    }
  ): void {
    const sets: string[] = ['updated_at = ?'];
    const args: Array<string | number | null> = [Date.now()];
    if (patch.status !== undefined) {
      sets.push('status = ?');
      args.push(patch.status);
    }
    if (patch.lastTestedAt !== undefined) {
      sets.push('last_tested_at = ?');
      args.push(patch.lastTestedAt);
    }
    if (patch.lastError !== undefined) {
      sets.push('last_error = ?');
      args.push(patch.lastError ? patch.lastError.slice(0, 400) : null);
    }
    if (patch.lastLatencyMs !== undefined) {
      sets.push('last_latency_ms = ?');
      args.push(patch.lastLatencyMs);
    }
    if (patch.consecutiveFailures !== undefined) {
      sets.push('consecutive_failures = ?');
      args.push(Math.max(0, Math.floor(patch.consecutiveFailures)));
    }
    if (patch.circuitOpenUntil !== undefined) {
      sets.push('circuit_open_until = ?');
      args.push(patch.circuitOpenUntil);
    }
    if (patch.rateLimitRemaining !== undefined) {
      sets.push('rate_limit_remaining = ?');
      args.push(patch.rateLimitRemaining);
    }
    if (patch.rateLimitResetAt !== undefined) {
      sets.push('rate_limit_reset_at = ?');
      args.push(patch.rateLimitResetAt);
    }
    args.push(accountId, providerId);
    this.db.prepare(`UPDATE ai_providers SET ${sets.join(', ')} WHERE account_id = ? AND id = ?`).run(...args);
  }

  deleteAiProvider(accountId: string, providerId: string): boolean {
    const info = this.db
      .prepare('DELETE FROM ai_providers WHERE account_id = ? AND id = ?')
      .run(accountId, providerId);
    return Number(info.changes) > 0;
  }

  getAiSettings(accountId: string): Partial<AiAccountSettings> | null {
    const row = this.db
      .prepare('SELECT settings_json FROM ai_settings WHERE account_id = ?')
      .get(accountId) as { settings_json: string } | undefined;
    if (!row?.settings_json) return null;
    try {
      return JSON.parse(row.settings_json) as Partial<AiAccountSettings>;
    } catch {
      return null;
    }
  }

  saveAiSettings(accountId: string, settings: AiAccountSettings): void {
    this.db
      .prepare(
        `INSERT INTO ai_settings (account_id, settings_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(account_id) DO UPDATE SET
           settings_json = excluded.settings_json,
           updated_at = excluded.updated_at`
      )
      .run(accountId, JSON.stringify(settings), Date.now());
  }

  appendAiUsageLog(entry: AiUsageLogRecord): void {
    this.db
      .prepare(
        `INSERT INTO ai_usage_logs (
          id, account_id, provider_id, model, feature, status,
          input_tokens, output_tokens, tokens_estimated, estimated_cost_usd,
          latency_ms, error_code, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.accountId,
        entry.providerId,
        entry.model,
        entry.feature,
        entry.status,
        entry.inputTokens,
        entry.outputTokens,
        entry.tokensEstimated ? 1 : 0,
        entry.estimatedCostUsd,
        entry.latencyMs,
        entry.errorCode,
        entry.errorMessage ? entry.errorMessage.slice(0, 400) : null,
        entry.createdAt
      );
  }

  listAiUsageLogs(accountId: string, opts?: { onlyErrors?: boolean; limit?: number }): AiUsageLogRecord[] {
    const safeLimit = Math.max(1, Math.min(200, opts?.limit ?? 50));
    const whereExtra = opts?.onlyErrors ? "AND status != 'ok'" : '';
    const rows = this.db
      .prepare(
        `SELECT * FROM ai_usage_logs WHERE account_id = ? ${whereExtra} ORDER BY created_at DESC LIMIT ?`
      )
      .all(accountId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      providerId: String(r.provider_id),
      model: String(r.model),
      feature: String(r.feature),
      status: String(r.status) as AiUsageLogRecord['status'],
      inputTokens: r.input_tokens !== null && r.input_tokens !== undefined ? Number(r.input_tokens) : null,
      outputTokens: r.output_tokens !== null && r.output_tokens !== undefined ? Number(r.output_tokens) : null,
      tokensEstimated: Number(r.tokens_estimated) === 1,
      estimatedCostUsd: r.estimated_cost_usd !== null && r.estimated_cost_usd !== undefined ? Number(r.estimated_cost_usd) : null,
      latencyMs: r.latency_ms !== null && r.latency_ms !== undefined ? Number(r.latency_ms) : null,
      errorCode: r.error_code ? String(r.error_code) : null,
      errorMessage: r.error_message ? String(r.error_message) : null,
      createdAt: Number(r.created_at),
    }));
  }

  getAiUsageSummary(accountId: string): {
    dailyRequests: number;
    monthlyRequests: number;
    totalRequests: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    tokensEstimatedAny: boolean;
    monthlyEstimatedCostUsd: number;
    costHasUnknownEntries: boolean;
    failedRequests: number;
    rateLimitEvents: number;
    byProvider: Array<{ providerId: string; requests: number; inputTokens: number; outputTokens: number; failures: number }>;
  } {
    const now = Date.now();
    const startOfDay = now - 24 * 60 * 60 * 1000;
    const startOfMonth = now - 30 * 24 * 60 * 60 * 1000;

    const totals = this.db
      .prepare(
        `SELECT
          COUNT(*) as total_requests,
          SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) as daily_requests,
          SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) as monthly_requests,
          COALESCE(SUM(input_tokens), 0) as total_input_tokens,
          COALESCE(SUM(output_tokens), 0) as total_output_tokens,
          MAX(CASE WHEN tokens_estimated = 1 THEN 1 ELSE 0 END) as tokens_estimated_any,
          COALESCE(SUM(CASE WHEN created_at >= ? AND estimated_cost_usd IS NOT NULL THEN estimated_cost_usd ELSE 0 END), 0) as monthly_cost,
          MAX(CASE WHEN status = 'ok' AND estimated_cost_usd IS NULL THEN 1 ELSE 0 END) as cost_unknown_any,
          SUM(CASE WHEN status != 'ok' THEN 1 ELSE 0 END) as failed_requests,
          SUM(CASE WHEN status = 'rate_limited' THEN 1 ELSE 0 END) as rate_limit_events
         FROM ai_usage_logs WHERE account_id = ?`
      )
      .get(startOfDay, startOfMonth, startOfMonth, accountId) as Record<string, unknown>;

    const byProviderRows = this.db
      .prepare(
        `SELECT
          provider_id,
          COUNT(*) as requests,
          COALESCE(SUM(input_tokens), 0) as input_tokens,
          COALESCE(SUM(output_tokens), 0) as output_tokens,
          SUM(CASE WHEN status != 'ok' THEN 1 ELSE 0 END) as failures
         FROM ai_usage_logs
         WHERE account_id = ? AND provider_id != 'router'
         GROUP BY provider_id
         ORDER BY requests DESC`
      )
      .all(accountId) as Array<Record<string, unknown>>;

    return {
      dailyRequests: Number(totals?.daily_requests ?? 0),
      monthlyRequests: Number(totals?.monthly_requests ?? 0),
      totalRequests: Number(totals?.total_requests ?? 0),
      totalInputTokens: Number(totals?.total_input_tokens ?? 0),
      totalOutputTokens: Number(totals?.total_output_tokens ?? 0),
      tokensEstimatedAny: Number(totals?.tokens_estimated_any ?? 0) === 1,
      monthlyEstimatedCostUsd: Number(Number(totals?.monthly_cost ?? 0).toFixed(6)),
      costHasUnknownEntries: Number(totals?.cost_unknown_any ?? 0) === 1,
      failedRequests: Number(totals?.failed_requests ?? 0),
      rateLimitEvents: Number(totals?.rate_limit_events ?? 0),
      byProvider: byProviderRows.map((r) => ({
        providerId: String(r.provider_id),
        requests: Number(r.requests ?? 0),
        inputTokens: Number(r.input_tokens ?? 0),
        outputTokens: Number(r.output_tokens ?? 0),
        failures: Number(r.failures ?? 0),
      })),
    };
  }

  appendAiAuditLog(accountId: string, action: string, providerId: string | null, detail: string): void {
    this.db
      .prepare(
        `INSERT INTO ai_audit_logs (id, account_id, action, provider_id, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        `aia-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        accountId,
        action.slice(0, 64),
        providerId ? providerId.slice(0, 64) : null,
        detail.slice(0, 400),
        Date.now()
      );
  }

  listAiAuditLogs(accountId: string, limit = 30): AiAuditLogRecord[] {
    const safeLimit = Math.max(1, Math.min(200, limit));
    const rows = this.db
      .prepare('SELECT * FROM ai_audit_logs WHERE account_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(accountId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      action: String(r.action),
      providerId: r.provider_id ? String(r.provider_id) : null,
      detail: String(r.detail ?? ''),
      createdAt: Number(r.created_at),
    }));
  }

  getAiFeatureUsage(accountId: string, feature: string): {
    dailyRequests: number;
    monthlyEstimatedCostUsd: number;
  } {
    const now = Date.now();
    const startOfDay = now - 24 * 60 * 60 * 1000;
    const startOfMonth = now - 30 * 24 * 60 * 60 * 1000;
    const row = this.db
      .prepare(
        `SELECT
          SUM(CASE WHEN created_at >= ? AND status != 'blocked_limit' THEN 1 ELSE 0 END) as daily_requests,
          COALESCE(SUM(CASE WHEN created_at >= ? AND estimated_cost_usd IS NOT NULL THEN estimated_cost_usd ELSE 0 END), 0) as monthly_cost
         FROM ai_usage_logs
         WHERE account_id = ? AND feature = ?`
      )
      .get(startOfDay, startOfMonth, accountId, feature) as Record<string, unknown> | undefined;
    return {
      dailyRequests: Number(row?.daily_requests ?? 0),
      monthlyEstimatedCostUsd: Number(Number(row?.monthly_cost ?? 0).toFixed(6)),
    };
  }

  // --- Server-Side Owner Permission Gate (syncs with ai_allow / ai_deny KV used by .ai) ---

  private readKvStringArray(key: string): string[] {
    const raw = this.getKv(key);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? Array.from(new Set(parsed.map((v) => String(v).trim()).filter(Boolean)))
        : [];
    } catch {
      return [];
    }
  }

  private mapAiPermissionRow(row: Record<string, unknown>): AiPermissionRequestRecord {
    const rawScope = String(row.scope || 'ai_chat');
    const scope: AiPermissionScope = VALID_AI_PERMISSION_SCOPES.has(rawScope)
      ? (rawScope as AiPermissionScope)
      : 'ai_chat';
    const rawStatus = String(row.status || 'pending');
    const status: AiPermissionStatus =
      rawStatus === 'approved' || rawStatus === 'denied' || rawStatus === 'revoked' ? rawStatus : 'pending';
    return {
      id: String(row.id),
      accountId: String(row.account_id),
      senderJid: String(row.sender_jid),
      senderDigits: String(row.sender_digits ?? ''),
      chatId: String(row.chat_id ?? ''),
      requestText: String(row.request_text ?? ''),
      scope,
      status,
      decidedBy: row.decided_by ? String(row.decided_by) : null,
      decidedAt: row.decided_at !== null && row.decided_at !== undefined ? Number(row.decided_at) : null,
      expiresAt: row.expires_at !== null && row.expires_at !== undefined ? Number(row.expires_at) : null,
      createdAt: Number(row.created_at),
    };
  }

  listAiPermissionRequests(
    accountId: string,
    opts?: { status?: AiPermissionStatus; limit?: number }
  ): AiPermissionRequestRecord[] {
    const safeLimit = Math.max(1, Math.min(200, opts?.limit ?? 100));
    const rows = opts?.status
      ? (this.db
          .prepare(
            'SELECT * FROM ai_permission_requests WHERE account_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?'
          )
          .all(accountId, opts.status, safeLimit) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM ai_permission_requests WHERE account_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(accountId, safeLimit) as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapAiPermissionRow(r));
  }

  getAiPermissionState(accountId: string): {
    allowList: string[];
    denyList: string[];
    requests: AiPermissionRequestRecord[];
    boundaryNote: string;
  } {
    return {
      allowList: this.readKvStringArray(`ai_allow:${accountId}`),
      denyList: this.readKvStringArray(`ai_deny:${accountId}`),
      requests: this.listAiPermissionRequests(accountId, { limit: 100 }),
      boundaryNote:
        'AI access approval strictly governs AI command scopes (ai_chat, ai_media, ai_tools) and NEVER grants WhatsApp send or sudo privileges.',
    };
  }

  createAiPermissionRequest(input: {
    id: string;
    accountId: string;
    senderJid: string;
    senderDigits?: string;
    chatId?: string;
    requestText: string;
    scope?: AiPermissionScope;
    expiresAt?: number | null;
  }): AiPermissionRequestRecord {
    const scope = input.scope ?? 'ai_chat';
    if (!VALID_AI_PERMISSION_SCOPES.has(scope)) {
      throw new Error('Invalid permission scope. Allowed: ai_chat, ai_media, ai_tools.');
    }
    const senderJid = input.senderJid.trim().slice(0, 128);
    if (!senderJid) {
      throw new Error('Sender identifier is required.');
    }
    const digits = (input.senderDigits ?? senderJid).replace(/\D+/g, '').slice(0, 24);
    const chatId = (input.chatId ?? senderJid).trim().slice(0, 128);
    const requestText = input.requestText.trim().slice(0, 300);
    if (!requestText) {
      throw new Error('Request description is required.');
    }
    const now = Date.now();
    if (input.expiresAt !== null && input.expiresAt !== undefined && input.expiresAt <= now) {
      throw new Error('Permission expiration timestamp must be in the future.');
    }
    const targetKey = digits || senderJid;
    const existingPending = this.db
      .prepare(
        `SELECT id, expires_at FROM ai_permission_requests
         WHERE account_id = ? AND status = 'pending' AND scope = ?
           AND (sender_digits = ? OR sender_jid = ?)
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(input.accountId, scope, targetKey, senderJid) as { id: string; expires_at: number | null } | undefined;
    if (existingPending && (existingPending.expires_at === null || existingPending.expires_at > now)) {
      throw new Error(`A pending "${scope}" permission request already exists for this target (${existingPending.id}).`);
    }
    this.db
      .prepare(
        `INSERT INTO ai_permission_requests (
          id, account_id, sender_jid, sender_digits, chat_id, request_text, scope, status, decided_by, decided_at, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?, ?)`
      )
      .run(
        input.id,
        input.accountId,
        senderJid,
        digits,
        chatId,
        requestText,
        scope,
        input.expiresAt ?? null,
        now
      );
    this.appendAiAuditLog(
      input.accountId,
      'permission_requested',
      null,
      `id=${input.id} scope=${scope} target=${digits || senderJid}`
    );
    const row = this.db
      .prepare('SELECT * FROM ai_permission_requests WHERE account_id = ? AND id = ?')
      .get(input.accountId, input.id) as Record<string, unknown>;
    return this.mapAiPermissionRow(row);
  }

  decideAiPermissionRequest(
    accountId: string,
    requestId: string,
    decision: 'approved' | 'denied' | 'revoked',
    decidedBy = 'owner'
  ): { request: AiPermissionRequestRecord; allowList: string[]; denyList: string[] } | null {
    const now = Date.now();
    const actor = decidedBy.trim().slice(0, 64) || 'owner';

    this.db.exec('BEGIN IMMEDIATE');
    let allowArr: string[] = [];
    let denyArr: string[] = [];
    try {
      const existing = this.db
        .prepare('SELECT * FROM ai_permission_requests WHERE account_id = ? AND id = ?')
        .get(accountId, requestId) as Record<string, unknown> | undefined;
      if (!existing) {
        this.db.exec('ROLLBACK');
        return null;
      }

      const record = this.mapAiPermissionRow(existing);
      if (decision === 'approved' && record.expiresAt !== null && record.expiresAt <= now) {
        throw new Error('Cannot approve an expired permission request.');
      }

      const primaryTarget = record.senderDigits || record.senderJid;
      const allowSet = new Set(this.readKvStringArray(`ai_allow:${accountId}`));
      const denySet = new Set(this.readKvStringArray(`ai_deny:${accountId}`));

      this.db
        .prepare(
          `UPDATE ai_permission_requests
           SET status = ?, decided_by = ?, decided_at = ?
           WHERE account_id = ? AND id = ?`
        )
        .run(decision, actor, now, accountId, requestId);

      if (decision === 'approved') {
        denySet.delete(primaryTarget);
        denySet.delete(record.senderJid);
        allowSet.add(primaryTarget);
      } else {
        allowSet.delete(primaryTarget);
        allowSet.delete(record.senderJid);
        denySet.add(primaryTarget);
      }

      allowArr = Array.from(allowSet);
      denyArr = Array.from(denySet);
      this.setKv(`ai_allow:${accountId}`, JSON.stringify(allowArr));
      this.setKv(`ai_deny:${accountId}`, JSON.stringify(denyArr));
      this.appendAiAuditLog(
        accountId,
        `permission_${decision}`,
        null,
        `id=${requestId} scope=${record.scope} target=${primaryTarget} by=${actor}`
      );
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    const updated = this.db
      .prepare('SELECT * FROM ai_permission_requests WHERE account_id = ? AND id = ?')
      .get(accountId, requestId) as Record<string, unknown>;
    return {
      request: this.mapAiPermissionRow(updated),
      allowList: allowArr,
      denyList: denyArr,
    };
  }

  removeAiPermissionRule(
    accountId: string,
    target: string
  ): { allowList: string[]; denyList: string[]; removed: boolean } {
    const cleaned = target.trim();
    const digits = cleaned.replace(/\D+/g, '');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const allowList = this.readKvStringArray(`ai_allow:${accountId}`);
      const denyList = this.readKvStringArray(`ai_deny:${accountId}`);
      const nextAllow = allowList.filter((v) => v !== cleaned && (!digits || v !== digits));
      const nextDeny = denyList.filter((v) => v !== cleaned && (!digits || v !== digits));
      const removed = nextAllow.length !== allowList.length || nextDeny.length !== denyList.length;
      if (removed) {
        this.setKv(`ai_allow:${accountId}`, JSON.stringify(nextAllow));
        this.setKv(`ai_deny:${accountId}`, JSON.stringify(nextDeny));
        this.appendAiAuditLog(accountId, 'permission_rule_removed', null, `target=${digits || cleaned}`);
      }
      this.db.exec('COMMIT');
      return { allowList: nextAllow, denyList: nextDeny, removed };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  deleteAiPermissionRequest(accountId: string, requestId: string): boolean {
    const info = this.db
      .prepare('DELETE FROM ai_permission_requests WHERE account_id = ? AND id = ?')
      .run(accountId, requestId);
    const ok = Number(info.changes) > 0;
    if (ok) {
      this.appendAiAuditLog(accountId, 'permission_request_deleted', null, `id=${requestId}`);
    }
    return ok;
  }

  // --- Migration v9: Multi API Key Credentials, Multi-Agent, Token Cache, MCP ---

  encryptSecretForAccount(secret: string): string {
    return this.vault.encrypt(secret);
  }

  decryptSecretForAccount(encrypted: string | null | undefined): string | null {
    if (!encrypted) return null;
    return this.vault.decrypt(encrypted);
  }

  getRawDb(): DatabaseSync {
    return this.db;
  }
}
