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
  policy: ReadReceiptPolicy,
  autoReadStatusEnabled: boolean
): StudioReadReceiptStatus {
  let privacyNote =
    'Viewing messages inside Studio Inbox never sends WhatsApp read receipts.';
  if (policy === 'never') {
    privacyNote += ' Read receipts are strictly disabled for this account.';
  } else if (policy === 'manual') {
    privacyNote += ' Receipts are only sent when you click Mark as Read manually.';
  } else if (policy === 'auto_commands') {
    privacyNote += ' Receipts are sent only for messages executing a bot command.';
  } else {
    privacyNote += ' Automatic read receipts are enabled for all incoming chats.';
  }

  return {
    policy,
    studioNeverSendsReadReceipts: true,
    autoReadStatusEnabled,
    privacyNote,
  };
}

export function shouldAutoSendReceipt(
  policy: ReadReceiptPolicy,
  isCommand: boolean,
  fromMe: boolean
): boolean {
  if (fromMe) return false;
  if (policy === 'never' || policy === 'manual') return false;
  if (policy === 'auto_commands') return isCommand;
  return policy === 'auto_all';
}

export function canManualMarkRead(policy: ReadReceiptPolicy): {
  allowed: boolean;
  reason?: string;
} {
  if (policy === 'never') {
    return {
      allowed: false,
      reason:
        'Account read receipt policy is set to "never". Switch to "manual" or another mode in account settings to send read receipts.',
    };
  }
  return { allowed: true };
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
