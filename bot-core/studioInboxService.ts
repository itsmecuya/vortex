/**
 * Studio Inbox Archive Service — Strictly LOCAL & READ-ONLY w.r.t. WhatsApp.
 *
 * Adapted from itsmecuya/wa-agent's StudioArchiveStore design:
 *   - Holds ZERO references to WASocket.
 *   - NEVER calls readMessages() or any WhatsApp read-receipt API.
 *   - Opening a chat in Studio Inbox only updates local `viewed_in_inbox_at`.
 */

import fs from 'node:fs';
import { VortexDatabase } from './database.ts';
import { buildStudioReadReceiptStatus } from './readReceipts.ts';
import { resolveSafeSubpath } from './security.ts';
import type {
  ConversationSummary,
  StoredMedia,
  StoredMessage,
  StudioReadReceiptStatus,
} from './types.ts';

export class StudioInboxService {
  private readonly db: VortexDatabase;

  constructor(db: VortexDatabase) {
    this.db = db;
  }

  getReadReceiptStatus(accountId: string): StudioReadReceiptStatus | null {
    const account = this.db.getAccount(accountId);
    if (!account) return null;
    return buildStudioReadReceiptStatus(
      account.config.readReceiptPolicy,
      account.config.autoReadStatus
    );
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
  ): {
    accountId: string;
    total: number;
    counts: { all: number; private: number; group: number; unread: number; unreplied: number };
    items: ConversationSummary[];
    readReceiptStatus: StudioReadReceiptStatus;
  } | null {
    const account = this.db.getAccount(accountId);
    if (!account) return null;
    const res = this.db.listConversations(accountId, opts);
    return {
      accountId,
      total: res.total,
      counts: res.counts,
      items: res.items,
      readReceiptStatus: buildStudioReadReceiptStatus(
        account.config.readReceiptPolicy,
        account.config.autoReadStatus
      ),
    };
  }

  getMessages(
    accountId: string,
    chatId: string,
    opts?: { limit?: number; offset?: number; markViewedLocally?: boolean }
  ): {
    accountId: string;
    chatId: string;
    total: number;
    items: StoredMessage[];
    markedViewedCount: number;
    readReceiptStatus: StudioReadReceiptStatus;
  } | null {
    const account = this.db.getAccount(accountId);
    if (!account) return null;
    let markedViewedCount = 0;
    if (opts?.markViewedLocally) {
      // Strictly local SQLite timestamp update — NEVER triggers WhatsApp read receipt!
      markedViewedCount = this.db.markChatViewedLocally(accountId, chatId);
    }
    const res = this.db.listMessages(accountId, chatId, opts);
    return {
      accountId,
      chatId,
      total: res.total,
      items: res.items,
      markedViewedCount,
      readReceiptStatus: buildStudioReadReceiptStatus(
        account.config.readReceiptPolicy,
        account.config.autoReadStatus
      ),
    };
  }

  deleteConversation(accountId: string, chatId: string): boolean {
    return this.db.deleteConversation(accountId, chatId);
  }

  resolveMediaFile(accountId: string, mediaId: string): { media: StoredMedia; absPath: string } | null {
    const media = this.db.getMediaById(accountId, mediaId);
    if (!media || !media.available || !media.localPath) return null;
    const accountMediaBase = resolveSafeSubpath(this.db.dataDir, 'accounts', accountId, 'media');
    try {
      const safePath = resolveSafeSubpath(accountMediaBase, media.localPath);
      if (!fs.existsSync(safePath)) return null;
      return { media, absPath: safePath };
    } catch {
      return null;
    }
  }
}
