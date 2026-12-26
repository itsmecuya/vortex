/**
 * Read Receipt Governance — Adapted from itsmecuya/wa-agent (developer-owned).
 *
 * Strictly separates four independent states:
 *   1. receivedAt       — Message arrived via Baileys socket event.
 *   2. persistedAt      — Message committed to local SQLite store.
 *   3. viewedInInboxAt  — Opened inside Vortex Studio Inbox (LOCAL ONLY).
 *   4. receiptSentAt    — Baileys readMessages() explicitly sent to WhatsApp.
 *
 * Default policy is 'never' (privacy-first). Opening a chat in Studio Inbox
 * NEVER invokes sock.readMessages().
 */

import type { ReadReceiptPolicy, StudioReadReceiptStatus } from './types.ts';

export interface BaileysReadKey {
  remoteJid: string;
  id: string;
  participant?: string;
}

export function buildStudioReadReceiptStatus(
  _policy: ReadReceiptPolicy,
  _autoReadStatusEnabled: boolean
): StudioReadReceiptStatus {
  return {
    policy: 'never',
    studioNeverSendsReadReceipts: true,
    autoReadStatusEnabled: false,
    privacyNote:
      'Strict privacy mode enforced: readReceiptPolicy is locked to "never". WA AGENT never calls sock.readMessages() automatically or manually, and viewing chats in Studio Inbox only updates local state.',
  };
}

export function shouldAutoSendReceipt(
  _policy: ReadReceiptPolicy,
  _isCommand: boolean,
  _fromMe: boolean
): boolean {
  return false;
}

export function canManualMarkRead(_policy: ReadReceiptPolicy): {
  allowed: boolean;
  reason?: string;
} {
  return {
    allowed: false,
    reason:
      'Read receipts are strictly disabled (policy: NEVER). WA AGENT never sends WhatsApp read receipts.',
  };
}

export function buildReadReceiptKeys(
  items: Array<{ chatId: string; waMessageId: string; participantJid: string | null }>
): BaileysReadKey[] {
  return items.map((item) => {
    const isGroup = item.chatId.endsWith('@g.us');
    const key: BaileysReadKey = {
      remoteJid: item.chatId,
      id: item.waMessageId,
    };
    if (isGroup && item.participantJid) {
      key.participant = item.participantJid;
    }
    return key;
  });
}
