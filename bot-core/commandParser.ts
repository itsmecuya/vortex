import type { AccountConfig, PluginCommandSpec } from './types.ts';

export interface ParsedCommand {
  prefix: string;
  command: string;
  args: string[];
  rawArgs: string;
}

export function normalizeDigits(raw: string): string {
  return raw.replace(/\D/g, '');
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
  const ownerDigits = normalizeDigits(config.ownerNumber);
  return Boolean(ownerDigits && senderDigits && ownerDigits === senderDigits);
}

export function isSudoSender(senderDigits: string, isOwner: boolean, config: AccountConfig): boolean {
  if (isOwner) return true;
  if (!senderDigits) return false;
  return config.sudoNumbers.some((n) => normalizeDigits(n) === senderDigits);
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
  isGroup: boolean;
  isGroupAdmin: boolean;
}): PermissionCheckResult {
  const { spec, config, isOwner, isSudo, isGroup, isGroupAdmin } = params;

  if (config.blockedCommands.includes(spec.name.toLowerCase()) && !isOwner) {
    return { allowed: false, reason: `Command "${spec.name}" is disabled by owner.` };
  }

  // Private mode blocks non-sudo/non-owner users from every command
  if (config.mode === 'private' && !isSudo && !isOwner) {
    return { allowed: false, reason: 'Bot is in private mode (owner/sudo only).' };
  }

  switch (spec.permission) {
    case 'owner':
      return isOwner ? { allowed: true } : { allowed: false, reason: 'Owner permission required.' };
    case 'sudo':
      return isSudo ? { allowed: true } : { allowed: false, reason: 'Owner or sudo permission required.' };
    case 'group':
      return isGroup ? { allowed: true } : { allowed: false, reason: 'This command only works in groups.' };
    case 'group_admin':
      if (!isGroup) return { allowed: false, reason: 'This command only works in groups.' };
      return isGroupAdmin || isSudo
        ? { allowed: true }
        : { allowed: false, reason: 'Group admin permission required.' };
    case 'all':
    default:
      return { allowed: true };
  }
}
