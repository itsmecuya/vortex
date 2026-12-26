import type {
  AccountConfig,
  AutoForwardTarget,
  AutomationRule,
  FeatureForwardingRule,
  ForwardingFeatureKey,
  ForwardingTarget,
  ViewOnceDestinationMode,
} from './types.ts';
import { canonicalizePhoneDigits, normalizeDigits } from './commandParser.ts';

const PLACEHOLDER_OWNER_DIGITS = new Set([
  '628000000000',
  '6281234567890',
  '0000000000',
  '1234567890',
]);

export function isPlaceholderOwnerNumber(raw: string | null | undefined): boolean {
  const digits = normalizeDigits(raw ?? '');
  if (!digits || digits.length < 7) return true;
  if (PLACEHOLDER_OWNER_DIGITS.has(digits)) return true;
  if (/^0+$/.test(digits)) return true;
  if (/^6280{6,}$/.test(digits)) return true;
  return false;
}

const MAX_AUTOMATION_REGEX_LENGTH = 128;

/**
 * Rejects oversized, backreference, or nested-quantifier regex patterns so a
 * malformed user automation rule cannot stall the Node.js event loop.
 */
export function isSafeRegexPattern(pattern: string): boolean {
  if (!pattern || pattern.length > MAX_AUTOMATION_REGEX_LENGTH) return false;
  // Reject backreferences which can force exponential backtracking
  if (/\\[1-9]/.test(pattern)) return false;

  const groupHasQuantifier: boolean[] = [];
  let inCharClass = false;
  let escaped = false;

  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (ch === ']') {
      inCharClass = false;
      continue;
    }
    if (inCharClass) continue;

    if (ch === '(') {
      groupHasQuantifier.push(false);
      continue;
    }
    if (ch === ')') {
      const innerHadQuant = groupHasQuantifier.pop() ?? false;
      const next = pattern[i + 1];
      const quantifiedGroup = next === '+' || next === '*' || next === '{';
      if (quantifiedGroup) {
        if (innerHadQuant) return false;
        if (groupHasQuantifier.length > 0) {
          groupHasQuantifier[groupHasQuantifier.length - 1] = true;
        }
      }
      continue;
    }
    if (ch === '+' || ch === '*' || ch === '{') {
      const prev = pattern[i - 1];
      if (prev === '+' || prev === '*') return false;
      if (groupHasQuantifier.length > 0) {
        groupHasQuantifier[groupHasQuantifier.length - 1] = true;
      }
    }
  }
  return true;
}

export function normalizeBareJid(jid: string | null | undefined): string | null {
  if (!jid || typeof jid !== 'string') return null;
  const trimmed = jid.trim();
  if (!trimmed) return null;
  if (trimmed.includes('@')) {
    const [userPart, domain] = trimmed.split('@');
    if (!userPart || !domain) return null;
    const cleanUser = userPart.split(':')[0];
    if (!cleanUser) return null;
    return `${cleanUser}@${domain}`;
  }
  const digits = canonicalizePhoneDigits(trimmed);
  if (digits.length < 7 || digits.length > 16) return null;
  return `${digits}@s.whatsapp.net`;
}

export type OwnerDestinationReasonCode =
  | 'OK'
  | 'MISSING_OWNER_NUMBER'
  | 'PLACEHOLDER_OWNER_NUMBER'
  | 'INVALID_OWNER_NUMBER'
  | 'SELF_CHAT_NOT_CONNECTED'
  | 'INVALID_CUSTOM_JID'
  | 'CUSTOM_JID_PLACEHOLDER';

export interface OwnerDestinationResolution {
  jid: string | null;
  mode: ViewOnceDestinationMode;
  status: 'READY' | 'BLOCKED_CONFIG';
  reasonCode: OwnerDestinationReasonCode;
  error: string | null;
  normalizedPhone: string | null;
  warnings: string[];
}

export interface NotificationReadinessSummary {
  ownerDestination: OwnerDestinationResolution;
  modes: {
    OWNER_DM: OwnerDestinationResolution;
    SELF_CHAT: OwnerDestinationResolution;
    CUSTOM_JID: OwnerDestinationResolution;
  };
  antiDelete: {
    enabled: boolean;
    mode: AccountConfig['antiDeleteMode'];
    status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
    destinationJid: string | null;
    reason: string | null;
  };
  antiEdit: {
    enabled: boolean;
    status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
    destinationJid: string | null;
    reason: string | null;
  };
  startupNotification: {
    enabled: boolean;
    status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
    destinationJid: string | null;
    reason: string | null;
  };
  viewOnce: {
    enabled: boolean;
    status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
    destinationJid: string | null;
    reason: string | null;
  };
  autoDownloadStatus?: {
    enabled: boolean;
    status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
    destinationJid: string | null;
    reason: string | null;
  };
  autoForward?: {
    enabled: boolean;
    status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
    destinationJid: string | null;
    reason: string | null;
  };
}

/**
 * Shared Owner Destination Resolver for all private owner notifications:
 * Anti-Delete (private), Anti-Edit, Startup Notification, and View Once forwarding.
 *
 * Strict invariants:
 * - Never fabricates an owner number.
 * - Never assumes connected bot JID === owner JID.
 * - Never silently falls back from an invalid OWNER_DM / CUSTOM_JID to SELF_CHAT.
 */
export function resolveOwnerDestination(
  config: Pick<
    AccountConfig,
    'ownerNumber' | 'ownerDestinationMode' | 'ownerCustomJid' | 'viewOnceDestinationMode' | 'viewOnceCustomJid'
  >,
  connectedJid: string | null,
  overrideMode?: ViewOnceDestinationMode
): OwnerDestinationResolution {
  const mode: ViewOnceDestinationMode =
    overrideMode ?? config.ownerDestinationMode ?? config.viewOnceDestinationMode ?? 'OWNER_DM';
  const rawCustomJid = (config.ownerCustomJid || config.viewOnceCustomJid || '').trim();
  const warnings: string[] = [];

  if (mode === 'CUSTOM_JID') {
    const custom = normalizeBareJid(rawCustomJid);
    if (!custom || (!custom.endsWith('@s.whatsapp.net') && !custom.endsWith('@g.us'))) {
      return {
        jid: null,
        mode,
        status: 'BLOCKED_CONFIG',
        reasonCode: 'INVALID_CUSTOM_JID',
        error: 'BLOCKED_CONFIG: CUSTOM_JID belum valid. Isi nomor internasional atau JID lengkap (@s.whatsapp.net / @g.us).',
        normalizedPhone: null,
        warnings,
      };
    }
    if (custom.endsWith('@s.whatsapp.net')) {
      const userDigits = custom.split('@')[0];
      if (isPlaceholderOwnerNumber(userDigits)) {
        return {
          jid: null,
          mode,
          status: 'BLOCKED_CONFIG',
          reasonCode: 'CUSTOM_JID_PLACEHOLDER',
          error: 'BLOCKED_CONFIG: CUSTOM_JID menggunakan nomor placeholder yang diblokir.',
          normalizedPhone: null,
          warnings,
        };
      }
      return { jid: custom, mode, status: 'READY', reasonCode: 'OK', error: null, normalizedPhone: userDigits, warnings };
    }
    return { jid: custom, mode, status: 'READY', reasonCode: 'OK', error: null, normalizedPhone: null, warnings };
  }

  if (mode === 'SELF_CHAT') {
    const selfJid = normalizeBareJid(connectedJid);
    if (!selfJid || !selfJid.endsWith('@s.whatsapp.net')) {
      return {
        jid: null,
        mode,
        status: 'BLOCKED_CONFIG',
        reasonCode: 'SELF_CHAT_NOT_CONNECTED',
        error: 'BLOCKED_CONFIG: SELF_CHAT belum READY karena JID akun aktif belum teridentifikasi dari sesi WhatsApp.',
        normalizedPhone: null,
        warnings,
      };
    }
    const selfDigits = selfJid.split('@')[0];
    return {
      jid: selfJid,
      mode,
      status: 'READY',
      reasonCode: 'OK',
      error: null,
      normalizedPhone: selfDigits || null,
      warnings,
    };
  }

  // OWNER_DM (default) — must explicitly configure a valid non-placeholder ownerNumber
  const rawOwner = (config.ownerNumber ?? '').trim();
  if (!rawOwner) {
    return {
      jid: null,
      mode,
      status: 'BLOCKED_CONFIG',
      reasonCode: 'MISSING_OWNER_NUMBER',
      error: 'BLOCKED_CONFIG (OWNER_DESTINATION_NOT_CONFIGURED): OWNER_DM belum dikonfigurasi dengan nomor Owner valid. Buka Pengaturan -> Tujuan Penerima Owner untuk mengisi nomor Owner atau pilih SELF_CHAT / CUSTOM_JID.',
      normalizedPhone: null,
      warnings,
    };
  }
  const ownerDigits = canonicalizePhoneDigits(rawOwner);
  if (isPlaceholderOwnerNumber(ownerDigits)) {
    const isTooShortOrInvalid = ownerDigits.length > 0 && ownerDigits.length < 7;
    return {
      jid: null,
      mode,
      status: 'BLOCKED_CONFIG',
      reasonCode: isTooShortOrInvalid ? 'INVALID_OWNER_NUMBER' : 'PLACEHOLDER_OWNER_NUMBER',
      error: 'BLOCKED_CONFIG (OWNER_DESTINATION_NOT_CONFIGURED): OWNER_DM belum dikonfigurasi dengan nomor Owner valid (placeholder diblokir). Buka Pengaturan -> Tujuan Penerima Owner untuk mengisi nomor Owner atau pilih SELF_CHAT / CUSTOM_JID.',
      normalizedPhone: null,
      warnings,
    };
  }
  if (ownerDigits.length > 16 || /^(\d)\1+$/.test(ownerDigits)) {
    return {
      jid: null,
      mode,
      status: 'BLOCKED_CONFIG',
      reasonCode: 'INVALID_OWNER_NUMBER',
      error: 'BLOCKED_CONFIG (OWNER_DESTINATION_NOT_CONFIGURED): Format nomor Owner tidak valid (harus 7–16 digit internasional, bukan angka berulang).',
      normalizedPhone: null,
      warnings,
    };
  }
  const selfJid = normalizeBareJid(connectedJid);
  if (selfJid && selfJid === `${ownerDigits}@s.whatsapp.net`) {
    warnings.push('Nomor Owner sama dengan JID akun WhatsApp bot aktif.');
  }
  return {
    jid: `${ownerDigits}@s.whatsapp.net`,
    mode,
    status: 'READY',
    reasonCode: 'OK',
    error: null,
    normalizedPhone: ownerDigits,
    warnings,
  };
}

/**
 * Computes delivery readiness across all private owner notification pipelines.
 */
export function evaluateNotificationReadiness(
  config: Pick<
    AccountConfig,
    | 'ownerNumber'
    | 'ownerDestinationMode'
    | 'ownerCustomJid'
    | 'viewOnceDestinationMode'
    | 'viewOnceCustomJid'
    | 'antiDeleteMode'
    | 'antiEditEnabled'
    | 'startupMessage'
    | 'autoSaveViewOnce'
  > & Partial<Pick<AccountConfig, 'autoDownloadStatus' | 'autoForwardEnabled' | 'autoForwardTargets' | 'autoForwardDestinationJid'>>,
  connectedJid: string | null
): NotificationReadinessSummary {
  const ownerDestination = resolveOwnerDestination(config, connectedJid);
  const modes = {
    OWNER_DM: resolveOwnerDestination(config, connectedJid, 'OWNER_DM'),
    SELF_CHAT: resolveOwnerDestination(config, connectedJid, 'SELF_CHAT'),
    CUSTOM_JID: resolveOwnerDestination(config, connectedJid, 'CUSTOM_JID'),
  };
  const voDest = resolveOwnerDestination(
    {
      ...config,
      ownerDestinationMode: config.viewOnceDestinationMode ?? config.ownerDestinationMode,
      ownerCustomJid: config.viewOnceCustomJid || config.ownerCustomJid,
    },
    connectedJid
  );

  const antiDelete =
    config.antiDeleteMode === 'off'
      ? { enabled: false, mode: config.antiDeleteMode, status: 'DISABLED' as const, destinationJid: null, reason: null }
      : config.antiDeleteMode === 'chat'
        ? { enabled: true, mode: config.antiDeleteMode, status: 'READY' as const, destinationJid: 'source_chat', reason: null }
        : ownerDestination.status === 'READY'
          ? { enabled: true, mode: config.antiDeleteMode, status: 'READY' as const, destinationJid: ownerDestination.jid, reason: null }
          : { enabled: true, mode: config.antiDeleteMode, status: 'BLOCKED_CONFIG' as const, destinationJid: null, reason: ownerDestination.error };

  const antiEdit = !config.antiEditEnabled
    ? { enabled: false, status: 'DISABLED' as const, destinationJid: null, reason: null }
    : ownerDestination.status === 'READY'
      ? { enabled: true, status: 'READY' as const, destinationJid: ownerDestination.jid, reason: null }
      : { enabled: true, status: 'BLOCKED_CONFIG' as const, destinationJid: null, reason: ownerDestination.error };

  const startupNotification = !config.startupMessage
    ? { enabled: false, status: 'DISABLED' as const, destinationJid: null, reason: null }
    : ownerDestination.status === 'READY'
      ? { enabled: true, status: 'READY' as const, destinationJid: ownerDestination.jid, reason: null }
      : { enabled: true, status: 'BLOCKED_CONFIG' as const, destinationJid: null, reason: ownerDestination.error };

  const viewOnce = !config.autoSaveViewOnce
    ? { enabled: false, status: 'DISABLED' as const, destinationJid: null, reason: null }
    : voDest.status === 'READY'
      ? { enabled: true, status: 'READY' as const, destinationJid: voDest.jid, reason: null }
      : { enabled: true, status: 'BLOCKED_CONFIG' as const, destinationJid: null, reason: voDest.error };

  const statusEnabled = config.autoDownloadStatus !== false;
  const autoDownloadStatus = !statusEnabled
    ? { enabled: false, status: 'DISABLED' as const, destinationJid: null, reason: null }
    : ownerDestination.status === 'READY'
      ? { enabled: true, status: 'READY' as const, destinationJid: ownerDestination.jid, reason: null }
      : { enabled: true, status: 'BLOCKED_CONFIG' as const, destinationJid: null, reason: ownerDestination.error };

  const explicitAfTargets =
    (Array.isArray(config.autoForwardTargets) && config.autoForwardTargets.some((t) => t.type !== 'current_chat' && t.value.trim())) ||
    Boolean((config.autoForwardDestinationJid ?? '').trim());
  const afEnabled = Boolean(config.autoForwardEnabled);
  const autoForward = !afEnabled
    ? { enabled: false, status: 'DISABLED' as const, destinationJid: null, reason: null }
    : explicitAfTargets
      ? {
          enabled: true,
          status: 'READY' as const,
          destinationJid:
            config.autoForwardTargets?.find((t) => t.type !== 'current_chat' && t.value.trim())?.value ||
            config.autoForwardDestinationJid ||
            null,
          reason: null,
        }
      : ownerDestination.status === 'READY'
        ? { enabled: true, status: 'READY' as const, destinationJid: ownerDestination.jid, reason: null }
        : { enabled: true, status: 'BLOCKED_CONFIG' as const, destinationJid: null, reason: ownerDestination.error };

  return {
    ownerDestination,
    modes,
    antiDelete,
    antiEdit,
    startupNotification,
    viewOnce,
    autoDownloadStatus,
    autoForward,
  };
}

/**
 * Resolves the View Once destination JID strictly according to account settings.
 * Delegates to the shared resolveOwnerDestination resolver.
 * NEVER assumes owner JID === connected bot JID.
 */
export function resolveViewOnceDestination(
  config: Pick<
    AccountConfig,
    'ownerNumber' | 'ownerDestinationMode' | 'ownerCustomJid' | 'viewOnceDestinationMode' | 'viewOnceCustomJid'
  >,
  connectedJid: string | null
): {
  jid: string | null;
  mode: ViewOnceDestinationMode;
  status: 'READY' | 'BLOCKED_CONFIG';
  error: string | null;
} {
  const effectiveMode = config.viewOnceDestinationMode ?? config.ownerDestinationMode ?? 'OWNER_DM';
  const res = resolveOwnerDestination(config, connectedJid, effectiveMode);
  return {
    jid: res.jid,
    mode: res.mode,
    status: res.status,
    error: res.error,
  };
}

/**
 * Checks whether a reply text is strictly a single grapheme (1 letter, 1 digit, 1 emoji, or 1 symbol).
 * Handles multi-codepoint emoji clusters (skin tones, flags, ZWJ, variation selectors).
 */
export function isSingleGraphemeTrigger(rawText: string | null | undefined): boolean {
  if (!rawText) return false;
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.length > 16) return false;
  // Do not treat command prefixes alone as unintended triggers? Actually single char like "." is 1 grapheme,
  // wait: avoid triggering on "." or "/" if it could start a command reply? Keep alphanumeric, emoji, or symbol != prefix.
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('und', { granularity: 'grapheme' });
    const segments = Array.from(segmenter.segment(trimmed));
    if (segments.length !== 1) return false;
    const ch = segments[0].segment;
    return !/\s/.test(ch);
  }
  const chars = Array.from(trimmed);
  return chars.length === 1 && !/\s/.test(chars[0]);
}

export interface JakartaClock {
  dayOfWeek: number; // 0=Sun, 1=Mon, ..., 6=Sat
  minutesOfDay: number; // 0..1439
  hhmm: string;
}

export function getClockInTimezone(dateMs = Date.now(), timeZone = 'Asia/Jakarta'): JakartaClock {
  const tz = timeZone || 'Asia/Jakarta';
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(dateMs));
  } catch {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jakarta',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(dateMs));
  }
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0') % 60;
  return {
    dayOfWeek: weekdayMap[weekday] ?? 1,
    minutesOfDay: hour * 60 + minute,
    hhmm: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

function parseHhMm(value: string | null | undefined): number | null {
  if (!value) return null;
  const m = value.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function isTimeWithinWindow(startStr: string, endStr: string, minutesOfDay: number): boolean {
  const start = parseHhMm(startStr);
  const end = parseHhMm(endStr);
  if (start === null || end === null) return true;
  if (start === end) return true;
  if (start < end) {
    return minutesOfDay >= start && minutesOfDay <= end;
  }
  // Overnight window (e.g., 22:00 -> 06:00)
  return minutesOfDay >= start || minutesOfDay <= end;
}

export function isWithinBusinessHours(
  config: Pick<AccountConfig, 'businessHoursEnabled' | 'businessHoursStart' | 'businessHoursEnd' | 'businessHoursDays' | 'timezone'>,
  nowMs = Date.now()
): boolean {
  if (!config.businessHoursEnabled) return true;
  const clock = getClockInTimezone(nowMs, config.timezone || 'Asia/Jakarta');
  const activeDays = Array.isArray(config.businessHoursDays) && config.businessHoursDays.length > 0
    ? config.businessHoursDays
    : [1, 2, 3, 4, 5];
  if (!activeDays.includes(clock.dayOfWeek)) return false;
  return isTimeWithinWindow(config.businessHoursStart, config.businessHoursEnd, clock.minutesOfDay);
}

export interface AutomationEvent {
  text: string;
  chatId: string;
  senderJid: string;
  senderDigits: string;
  isGroup: boolean;
  fromMe: boolean;
  isBotGenerated?: boolean;
  timeZone?: string;
}

export interface AutomationMatchResult {
  rule: AutomationRule;
  branch: 'IF' | 'ELSE';
  responseText: string;
}

export function evaluateAutomationRules(
  rules: AutomationRule[],
  event: AutomationEvent,
  options?: { nowMs?: number; lastFiredByRuleChat?: Map<string, number> }
): { match: AutomationMatchResult | null; skippedReason: 'LOOP' | 'COOLDOWN' | null } {
  // Anti-loop protection: never respond to own or bot-generated messages
  if (event.fromMe || event.isBotGenerated) {
    return { match: null, skippedReason: 'LOOP' };
  }
  const text = event.text.trim();
  if (!text) return { match: null, skippedReason: null };
  const nowMs = options?.nowMs ?? Date.now();
  const clock = getClockInTimezone(nowMs, event.timeZone || 'Asia/Jakarta');
  const lower = text.toLowerCase();

  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.scope === 'group' && !event.isGroup) continue;
    if (rule.scope === 'private' && event.isGroup) continue;

    if (rule.senderFilter.trim()) {
      const allowed = rule.senderFilter
        .split(',')
        .map((s) => normalizeDigits(s))
        .filter(Boolean);
      if (allowed.length > 0 && !allowed.includes(event.senderDigits)) {
        continue;
      }
    }

    if (rule.timeStart && rule.timeEnd && !isTimeWithinWindow(rule.timeStart, rule.timeEnd, clock.minutesOfDay)) {
      continue;
    }

    const kw = rule.keyword.trim();
    let matched = false;
    if (!kw) {
      matched = true;
    } else if (rule.matchType === 'equals') {
      matched = lower === kw.toLowerCase();
    } else if (rule.matchType === 'starts_with') {
      matched = lower.startsWith(kw.toLowerCase());
    } else if (rule.matchType === 'regex') {
      if (!isSafeRegexPattern(kw)) {
        matched = false;
      } else {
        try {
          matched = new RegExp(kw, 'i').test(text);
        } catch {
          matched = false;
        }
      }
    } else {
      matched = lower.includes(kw.toLowerCase());
    }

    const branch: 'IF' | 'ELSE' = matched ? 'IF' : 'ELSE';
    const responseText = (matched ? rule.responseText : rule.elseResponseText).trim();
    if (!responseText) continue;

    const cooldownMs = Math.max(0, Number(rule.cooldownSeconds || 0)) * 1000;
    const key = `${rule.id}|${event.chatId}`;
    const lastFired = options?.lastFiredByRuleChat?.get(key);
    if (cooldownMs > 0 && lastFired !== undefined && nowMs - lastFired < cooldownMs) {
      return { match: null, skippedReason: 'COOLDOWN' };
    }

    return {
      match: { rule, branch, responseText },
      skippedReason: null,
    };
  }

  return { match: null, skippedReason: null };
}

export interface AccessListEvaluationResult {
  allowed: boolean;
  reason:
    | 'lists_disabled'
    | 'whitelist_match'
    | 'whitelist_miss'
    | 'blacklist_match'
    | 'blacklist_miss'
    | 'whitelist_and_blacklist_excluded';
  matchedRule?: string;
}

export function normalizeAccessIdentity(value: string | null | undefined): string {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.includes('@g.us') || trimmed.includes('@newsletter') || trimmed.includes('@lid')) {
    return trimmed;
  }
  const canonical = canonicalizePhoneDigits(trimmed);
  if (canonical) return canonical;
  const userPart = trimmed.includes('@') ? trimmed.split('@')[0].split(':')[0] : trimmed;
  const digits = normalizeDigits(userPart);
  return digits || trimmed;
}

/**
 * Centralized Whitelist & Blacklist rule precedence:
 * - Both OFF: allowed
 * - Whitelist ON, Blacklist OFF: allowed ONLY if matched in whitelist
 * - Whitelist OFF, Blacklist ON: allowed UNLESS matched in blacklist
 * - Both ON: whitelist defines scope, blacklist excludes from scope
 */
export function evaluateAccessList(params: {
  target: string;
  whitelist: string[];
  blacklist: string[];
  whitelistEnabled: boolean;
  blacklistEnabled: boolean;
}): AccessListEvaluationResult {
  const { whitelistEnabled, blacklistEnabled } = params;
  if (!whitelistEnabled && !blacklistEnabled) {
    return { allowed: true, reason: 'lists_disabled' };
  }
  const needle = normalizeAccessIdentity(params.target);
  const inList = (entries: string[]) =>
    entries.find((e) => {
      const norm = normalizeAccessIdentity(e);
      return Boolean(norm) && norm === needle;
    });

  const whiteMatch = whitelistEnabled ? inList(params.whitelist) : undefined;
  const blackMatch = blacklistEnabled ? inList(params.blacklist) : undefined;

  if (whitelistEnabled && blacklistEnabled) {
    if (!whiteMatch) {
      return { allowed: false, reason: 'whitelist_miss' };
    }
    if (blackMatch) {
      return {
        allowed: false,
        reason: 'whitelist_and_blacklist_excluded',
        matchedRule: blackMatch,
      };
    }
    return { allowed: true, reason: 'whitelist_match', matchedRule: whiteMatch };
  }

  if (whitelistEnabled) {
    return whiteMatch
      ? { allowed: true, reason: 'whitelist_match', matchedRule: whiteMatch }
      : { allowed: false, reason: 'whitelist_miss' };
  }

  return blackMatch
    ? { allowed: false, reason: 'blacklist_match', matchedRule: blackMatch }
    : { allowed: true, reason: 'blacklist_miss' };
}

export interface MediaFilterCandidate {
  kind: string;
  mimeType?: string | null;
  fileName?: string | null;
  sizeBytes?: number | null;
  durationSec?: number | null;
  senderJid?: string | null;
  chatId?: string | null;
}

export interface MediaFilterCriteria {
  action: 'allow' | 'block';
  mediaKinds?: string[];
  mimePrefixes?: string[];
  extensions?: string[];
  minSizeBytes?: number | null;
  maxSizeBytes?: number | null;
  minDurationSec?: number | null;
  maxDurationSec?: number | null;
}

export function evaluateMediaFilter(
  criteria: MediaFilterCriteria,
  candidate: MediaFilterCandidate
): { matched: boolean; allowed: boolean } {
  let matched = true;

  if (criteria.mediaKinds && criteria.mediaKinds.length > 0) {
    const upper = candidate.kind.toUpperCase();
    if (!criteria.mediaKinds.some((k) => k.toUpperCase() === upper)) {
      matched = false;
    }
  }
  if (matched && criteria.mimePrefixes && criteria.mimePrefixes.length > 0) {
    const mime = (candidate.mimeType || '').toLowerCase();
    if (!criteria.mimePrefixes.some((p) => mime.startsWith(p.toLowerCase()))) {
      matched = false;
    }
  }
  if (matched && criteria.extensions && criteria.extensions.length > 0) {
    const ext = (candidate.fileName || '').split('.').pop()?.toLowerCase() ?? '';
    if (!ext || !criteria.extensions.some((e) => e.replace(/^\./, '').toLowerCase() === ext)) {
      matched = false;
    }
  }
  if (matched && typeof criteria.minSizeBytes === 'number' && criteria.minSizeBytes >= 0) {
    if ((candidate.sizeBytes ?? 0) < criteria.minSizeBytes) matched = false;
  }
  if (matched && typeof criteria.maxSizeBytes === 'number' && criteria.maxSizeBytes > 0) {
    if ((candidate.sizeBytes ?? 0) > criteria.maxSizeBytes) matched = false;
  }
  if (matched && typeof criteria.minDurationSec === 'number' && criteria.minDurationSec >= 0) {
    if ((candidate.durationSec ?? 0) < criteria.minDurationSec) matched = false;
  }
  if (matched && typeof criteria.maxDurationSec === 'number' && criteria.maxDurationSec > 0) {
    if ((candidate.durationSec ?? 0) > criteria.maxDurationSec) matched = false;
  }

  if (!matched) {
    return { matched: false, allowed: criteria.action === 'block' };
  }
  return { matched: true, allowed: criteria.action === 'allow' };
}

export function shouldAutoForwardMessage(params: {
  enabled: boolean;
  fromMe: boolean;
  isGroup: boolean;
  destinationJid: string | null;
  chatId: string;
  senderJid: string;
  kind: string;
  text: string;
  mediaFilter: string[];
  textFilter: string;
  whitelist: string[];
  blacklist: string[];
  whitelistEnabled: boolean;
  blacklistEnabled: boolean;
}): { forward: boolean; reason: string; destinationJid: string | null } {
  if (!params.enabled) return { forward: false, reason: 'disabled', destinationJid: null };
  if (params.fromMe) return { forward: false, reason: 'from_me', destinationJid: null };
  if (params.isGroup) return { forward: false, reason: 'group_ignored', destinationJid: null };

  const dest = normalizeBareJid(params.destinationJid);
  if (!dest) return { forward: false, reason: 'invalid_destination', destinationJid: null };
  if (normalizeAccessIdentity(dest) === normalizeAccessIdentity(params.chatId)) {
    return { forward: false, reason: 'self_loop_prevented', destinationJid: null };
  }

  const listCheck = evaluateAccessList({
    target: params.senderJid || params.chatId,
    whitelist: params.whitelist,
    blacklist: params.blacklist,
    whitelistEnabled: params.whitelistEnabled,
    blacklistEnabled: params.blacklistEnabled,
  });
  if (!listCheck.allowed) {
    return { forward: false, reason: listCheck.reason, destinationJid: null };
  }

  if (params.mediaFilter.length > 0 && !params.mediaFilter.some((k) => k.toUpperCase() === params.kind.toUpperCase())) {
    return { forward: false, reason: 'media_kind_filtered', destinationJid: null };
  }

  const tf = params.textFilter.trim().toLowerCase();
  if (tf && !params.text.toLowerCase().includes(tf)) {
    return { forward: false, reason: 'text_filter_miss', destinationJid: null };
  }

  return { forward: true, reason: 'matched', destinationJid: dest };
}

/**
 * Resolves deduplicated, anti-loop-safe forwarding destination JIDs from both the new
 * `autoForwardTargets` array and legacy single `autoForwardDestinationJid` field.
 */
export function resolveAutoForwardDestinations(params: {
  targets?: AutoForwardTarget[];
  legacyDestinationJid?: string | null;
  ownerDestinationJid?: string | null;
  sourceChatId: string;
}): string[] {
  const sourceNorm = normalizeAccessIdentity(params.sourceChatId);
  const seen = new Set<string>();
  const resolved: string[] = [];

  const pushCandidate = (raw: string | null | undefined) => {
    const bare = normalizeBareJid(raw);
    if (!bare) return;
    if (!bare.endsWith('@s.whatsapp.net') && !bare.endsWith('@g.us')) return;
    const norm = normalizeAccessIdentity(bare);
    if (!norm || norm === sourceNorm || seen.has(norm)) return;
    seen.add(norm);
    resolved.push(bare);
  };

  if (Array.isArray(params.targets) && params.targets.length > 0) {
    for (const t of params.targets) {
      if (t.type === 'current_chat') {
        // Current chat is intentionally skipped by anti-loop for passive auto-forwarding
        continue;
      }
      pushCandidate(t.value);
    }
  } else if (params.legacyDestinationJid && params.legacyDestinationJid.trim()) {
    pushCandidate(params.legacyDestinationJid);
  } else if (params.ownerDestinationJid && params.ownerDestinationJid.trim()) {
    pushCandidate(params.ownerDestinationJid);
  }

  return resolved;
}

export interface ResolvedForwardingDestination {
  jid: string;
  label: string;
  type: ForwardingTarget['type'];
  phone?: string;
}

export interface FeatureDestinationResolution {
  feature: ForwardingFeatureKey;
  enabled: boolean;
  mode: 'primary' | 'custom';
  status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
  destinations: ResolvedForwardingDestination[];
  blockedReason: string | null;
}

/**
 * Returns the effective per-feature forwarding rule combining explicit `forwardingRouting`
 * overrides with legacy top-level feature flags (backward-compatible & additive).
 */
export function getEffectiveFeatureForwardingRule(
  config: AccountConfig,
  feature: ForwardingFeatureKey
): FeatureForwardingRule {
  const override = config.forwardingRouting?.[feature];
  const flagEnabled = (() => {
    switch (feature) {
      case 'anti_delete':
        return config.antiDeleteMode !== 'off';
      case 'anti_edit':
        return Boolean(config.antiEditEnabled);
      case 'status_download':
        return config.autoDownloadStatus !== false;
      case 'auto_forward':
        return Boolean(config.autoForwardEnabled);
      case 'view_once':
        return Boolean(config.autoSaveViewOnce);
    }
  })();

  if (override) {
    return {
      enabled: Boolean(override.enabled && flagEnabled),
      mode: override.mode === 'custom' ? 'custom' : 'primary',
      targets: Array.isArray(override.targets) ? override.targets : [],
    };
  }

  // Backward-compatibility for legacy accounts with explicit autoForwardTargets / viewOnceCustomJid
  if (feature === 'auto_forward') {
    const legacyTargets: ForwardingTarget[] = [];
    if (Array.isArray(config.autoForwardTargets) && config.autoForwardTargets.length > 0) {
      for (const t of config.autoForwardTargets) {
        if (t.type === 'current_chat') continue;
        legacyTargets.push({
          type: t.type === 'group' ? 'group' : t.type === 'contact' ? 'contact' : 'phone',
          value: t.value,
          label: t.label,
          phone: t.phone,
        });
      }
    } else if (config.autoForwardDestinationJid && config.autoForwardDestinationJid.trim()) {
      const bare = normalizeBareJid(config.autoForwardDestinationJid);
      if (bare) {
        legacyTargets.push({
          type: bare.endsWith('@g.us') ? 'group' : 'phone',
          value: bare,
          label: bare.split('@')[0],
        });
      }
    }
    if (legacyTargets.length > 0) {
      return { enabled: flagEnabled, mode: 'custom', targets: legacyTargets };
    }
  }

  return {
    enabled: flagEnabled,
    mode: 'primary',
    targets: [],
  };
}

/**
 * Resolves deduplicated, validated WhatsApp destinations for one of the 5 forwarding features.
 * Strict privacy invariants:
 * - Rejects placeholder phone numbers and invalid JIDs.
 * - Never falls back silently to a wrong chat or bot JID when OWNER_DM / CUSTOM is invalid.
 * - Enforces anti-loop exclusion when sourceChatId is provided.
 */
export function resolveFeatureDestinations(
  config: AccountConfig,
  feature: ForwardingFeatureKey,
  connectedJid: string | null,
  options?: { sourceChatId?: string | null; connectedName?: string | null }
): FeatureDestinationResolution {
  const rule = getEffectiveFeatureForwardingRule(config, feature);
  if (!rule.enabled) {
    return {
      feature,
      enabled: false,
      mode: rule.mode,
      status: 'DISABLED',
      destinations: [],
      blockedReason: null,
    };
  }

  const sourceNorm = options?.sourceChatId ? normalizeAccessIdentity(options.sourceChatId) : '';
  const seen = new Set<string>();
  const destinations: ResolvedForwardingDestination[] = [];
  const pushTarget = (t: ResolvedForwardingDestination) => {
    const norm = normalizeAccessIdentity(t.jid);
    if (!norm || seen.has(norm)) return;
    if (sourceNorm && norm === sourceNorm) return;
    seen.add(norm);
    destinations.push(t);
  };

  if (rule.mode === 'custom') {
    for (const target of rule.targets) {
      if (target.type === 'self') {
        const selfJid = normalizeBareJid(connectedJid);
        if (!selfJid || !selfJid.endsWith('@s.whatsapp.net')) continue;
        const phone = selfJid.split('@')[0];
        const label =
          options?.connectedName?.trim()
            ? `Chat Pribadi Sendiri · ${phone} · ${options.connectedName.trim()}`
            : `Chat Pribadi Sendiri · ${phone}`;
        pushTarget({ jid: selfJid, label, type: 'self', phone });
        continue;
      }

      const bare = normalizeBareJid(target.value);
      if (!bare) continue;
      if (target.type === 'group') {
        if (!bare.endsWith('@g.us')) continue;
        pushTarget({
          jid: bare,
          label: target.label?.trim() ? `Grup · ${target.label.trim()}` : 'Grup WhatsApp',
          type: 'group',
        });
        continue;
      }

      if (!bare.endsWith('@s.whatsapp.net')) continue;
      const digits = canonicalizePhoneDigits(bare);
      if (!digits || isPlaceholderOwnerNumber(digits) || digits.length < 7 || digits.length > 16 || /^(\d)\1+$/.test(digits)) {
        continue;
      }
      pushTarget({
        jid: bare,
        label: target.label?.trim() || digits,
        type: target.type,
        phone: digits,
      });
    }

    if (destinations.length === 0) {
      return {
        feature,
        enabled: true,
        mode: 'custom',
        status: 'BLOCKED_CONFIG',
        destinations: [],
        blockedReason:
          'BLOCKED_CONFIG (OWNER_DESTINATION_NOT_CONFIGURED): Tujuan khusus untuk fitur ini belum dipilih atau belum valid (nomor placeholder/offline diblokir).',
      };
    }
    return {
      feature,
      enabled: true,
      mode: 'custom',
      status: 'READY',
      destinations,
      blockedReason: null,
    };
  }

  // Primary destination mode
  const primary = resolveOwnerDestination(config, connectedJid);
  if (primary.status !== 'READY' || !primary.jid) {
    return {
      feature,
      enabled: true,
      mode: 'primary',
      status: 'BLOCKED_CONFIG',
      destinations: [],
      blockedReason: primary.error,
    };
  }

  const label =
    primary.mode === 'SELF_CHAT'
      ? options?.connectedName?.trim()
        ? `Chat Pribadi Sendiri · ${primary.normalizedPhone ?? ''} · ${options.connectedName.trim()}`
        : `Chat Pribadi Sendiri · ${primary.normalizedPhone ?? primary.jid.split('@')[0]}`
      : primary.jid.endsWith('@g.us')
        ? 'Grup Utama'
        : primary.normalizedPhone ?? primary.jid.split('@')[0];

  pushTarget({
    jid: primary.jid,
    label,
    type: primary.mode === 'SELF_CHAT' ? 'self' : primary.jid.endsWith('@g.us') ? 'group' : 'phone',
    phone: primary.normalizedPhone ?? undefined,
  });

  if (destinations.length === 0) {
    // Source chat equalled primary destination (anti-loop skipped)
    return {
      feature,
      enabled: true,
      mode: 'primary',
      status: 'READY',
      destinations: [],
      blockedReason: null,
    };
  }

  return {
    feature,
    enabled: true,
    mode: 'primary',
    status: 'READY',
    destinations,
    blockedReason: null,
  };
}


