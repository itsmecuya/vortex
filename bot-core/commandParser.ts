import type { AccountConfig, PluginCommandSpec } from './types.ts';

export interface ParsedCommand {
  prefix: string;
  command: string;
  args: string[];
  rawArgs: string;
}

export const DEVELOPER_CANONICAL_DIGITS = '628172300004';
export const DEVELOPER_IDENTITY_LABEL = '@ITSME.CUYA - SURYA ALFARIZKY';

export function normalizeDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

/**
 * Normalizes phone numbers & user JIDs into one canonical international digit form.
 * Converts Indonesian local numbers (08172300004 -> 628172300004) and strips
 * JID device suffixes (`:N@s.whatsapp.net`), `+`, spaces, and punctuation.
 * Returns empty string for non-phone technical identifiers (`@g.us`, `@lid`, `@newsletter`).
 */
export function canonicalizePhoneDigits(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  if (
    trimmed.endsWith('@g.us') ||
    trimmed.endsWith('@lid') ||
    trimmed.endsWith('@newsletter') ||
    trimmed.endsWith('@broadcast')
  ) {
    return '';
  }
  const userPart = trimmed.includes('@') ? trimmed.split('@')[0].split(':')[0] : trimmed.split(':')[0];
  let digits = userPart.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  // Indonesian local format: 08xxxx (or 02x..09x) -> 62xxxx
  if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 14) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8') && digits.length >= 9 && digits.length <= 13) {
    digits = `62${digits}`;
  }
  return digits;
}

/**
 * Returns a clean user-facing contact or sender label without exposing raw JID/LID strings.
 * - Saved contact: `628172300004 ITSME.CUYA`
 * - Unsaved with profile name: `628xxx Nama Profil`
 * - Unsaved without profile name: `628xxx` (caller shows "Belum disimpan" badge/subtitle)
 */
export function formatIdentityDisplayLabel(params: {
  phoneNumber?: string | null;
  contactName?: string | null;
  profileName?: string | null;
  isGroup?: boolean;
  groupSubject?: string | null;
}): {
  displayLabel: string;
  phoneNumber: string | null;
  isSavedContact: boolean;
  hasProfileName: boolean;
} {
  if (params.isGroup) {
    const subj = params.groupSubject?.trim();
    return {
      displayLabel: subj && !subj.includes('@g.us') ? subj : 'Grup WhatsApp',
      phoneNumber: null,
      isSavedContact: Boolean(subj),
      hasProfileName: Boolean(subj),
    };
  }
  const phone = canonicalizePhoneDigits(params.phoneNumber ?? '') || null;
  const saved = params.contactName?.trim() || '';
  const cleanSaved = saved && !saved.includes('@s.whatsapp.net') && !saved.includes('@lid') ? saved : '';
  const prof = params.profileName?.trim() || '';
  const cleanProf = prof && !prof.includes('@s.whatsapp.net') && !prof.includes('@lid') ? prof : '';

  if (cleanSaved) {
    return {
      displayLabel: phone && !cleanSaved.startsWith(phone) ? `${phone} ${cleanSaved}` : cleanSaved,
      phoneNumber: phone,
      isSavedContact: true,
      hasProfileName: Boolean(cleanProf),
    };
  }
  if (cleanProf) {
    return {
      displayLabel: phone && !cleanProf.startsWith(phone) ? `${phone} ${cleanProf}` : cleanProf,
      phoneNumber: phone,
      isSavedContact: false,
      hasProfileName: true,
    };
  }
  return {
    displayLabel: phone || 'Kontak WhatsApp',
    phoneNumber: phone,
    isSavedContact: false,
    hasProfileName: false,
  };
}

export function isDeveloperSender(senderDigitsOrJid: string | null | undefined): boolean {
  const canonical = canonicalizePhoneDigits(senderDigitsOrJid ?? '');
  return canonical === DEVELOPER_CANONICAL_DIGITS;
}

export function parseCommandText(text: string, prefix: string): ParsedCommand | null {
  const trimmed = text.trim();
  if (!trimmed || !prefix) return null;
  if (!trimmed.startsWith(prefix)) return null;

  const afterPrefix = trimmed.slice(prefix.length).trim();
  if (!afterPrefix) return null;

  const firstSpace = afterPrefix.search(/\s/);
  if (firstSpace === -1) {
    return {
      prefix,
      command: afterPrefix.toLowerCase(),
      args: [],
      rawArgs: '',
    };
  }

  const command = afterPrefix.slice(0, firstSpace).toLowerCase();
  const rawArgs = afterPrefix.slice(firstSpace + 1).trim();
  const args = rawArgs ? rawArgs.split(/\s+/) : [];
  return { prefix, command, args, rawArgs };
}

export function isOwnerSender(senderDigits: string, isFromMe: boolean, config: AccountConfig): boolean {
  if (isFromMe) return true;
  const senderCanonical = canonicalizePhoneDigits(senderDigits);
  if (!senderCanonical) return false;
  if (senderCanonical === DEVELOPER_CANONICAL_DIGITS) return true;
  const ownerCanonical = canonicalizePhoneDigits(config.ownerNumber);
  return Boolean(ownerCanonical && ownerCanonical === senderCanonical);
}

export function isSudoSender(senderDigits: string, isOwner: boolean, config: AccountConfig): boolean {
  if (isOwner) return true;
  const senderCanonical = canonicalizePhoneDigits(senderDigits);
  if (!senderCanonical) return false;
  if (senderCanonical === DEVELOPER_CANONICAL_DIGITS) return true;
  return config.sudoNumbers.some((n) => {
    const sudoCanonical = canonicalizePhoneDigits(n);
    return Boolean(sudoCanonical && sudoCanonical === senderCanonical);
  });
}

export interface SenderAuthority {
  canonicalDigits: string;
  isDeveloper: boolean;
  isOwner: boolean;
  isSudo: boolean;
  isFromMe: boolean;
  role: 'developer' | 'owner' | 'sudo' | 'member';
}

/**
 * Single centralized authority resolver for commands, plugins, hooks, and triggers.
 * Always pass actual WhatsApp sender metadata (senderJid / participantJid / fromMe),
 * optionally augmented with LID->phone lookup from the contacts store.
 * NEVER derive senderDigits from message body text.
 */
export function resolveSenderAuthority(params: {
  senderJid?: string | null;
  participantJid?: string | null;
  resolvedPhoneDigits?: string | null;
  isFromMe: boolean;
  config: AccountConfig;
}): SenderAuthority {
  const fromResolved = canonicalizePhoneDigits(params.resolvedPhoneDigits ?? '');
  const fromParticipant = canonicalizePhoneDigits(params.participantJid ?? '');
  const fromSender = canonicalizePhoneDigits(params.senderJid ?? '');
  const canonicalDigits = fromResolved || fromParticipant || fromSender;

  const isDeveloper = canonicalDigits === DEVELOPER_CANONICAL_DIGITS;
  const isOwner = isDeveloper || isOwnerSender(canonicalDigits, params.isFromMe, params.config);
  const isSudo = isOwner || isSudoSender(canonicalDigits, isOwner, params.config);
  const role: SenderAuthority['role'] = isDeveloper
    ? 'developer'
    : isOwner
      ? 'owner'
      : isSudo
        ? 'sudo'
        : 'member';

  return {
    canonicalDigits,
    isDeveloper,
    isOwner,
    isSudo,
    isFromMe: params.isFromMe,
    role,
  };
}

export interface PermissionCheckResult {
  allowed: boolean;
  reason?: string;
}

export function checkCommandPermission(params: {
  spec: PluginCommandSpec;
  config: AccountConfig;
  isOwner: boolean;
  isSudo: boolean;
  isDeveloper?: boolean;
  isGroup: boolean;
  isGroupAdmin: boolean;
}): PermissionCheckResult {
  const { spec, config, isGroup, isGroupAdmin } = params;
  const effectiveOwner = Boolean(params.isOwner || params.isDeveloper);
  const effectiveSudo = Boolean(params.isSudo || effectiveOwner);

  if (config.blockedCommands.includes(spec.name.toLowerCase()) && !effectiveOwner) {
    return { allowed: false, reason: `Command "${spec.name}" is disabled by owner.` };
  }

  // Private mode blocks non-sudo/non-owner/non-developer users from every command
  if (config.mode === 'private' && !effectiveSudo && !effectiveOwner) {
    return { allowed: false, reason: 'Bot is in private mode (owner/sudo only).' };
  }

  switch (spec.permission) {
    case 'owner':
      return effectiveOwner ? { allowed: true } : { allowed: false, reason: 'Owner permission required.' };
    case 'sudo':
      return effectiveSudo ? { allowed: true } : { allowed: false, reason: 'Owner or sudo permission required.' };
    case 'group':
      return isGroup ? { allowed: true } : { allowed: false, reason: 'This command only works in groups.' };
    case 'group_admin':
      if (!isGroup) return { allowed: false, reason: 'This command only works in groups.' };
      return isGroupAdmin || effectiveSudo
        ? { allowed: true }
        : { allowed: false, reason: 'Group admin permission required.' };
    case 'all':
    default:
      return { allowed: true };
  }
}
