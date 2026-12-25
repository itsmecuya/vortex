import type { AccountConfig, AutomationRule, ViewOnceDestinationMode } from './types.ts';
import { normalizeDigits } from './commandParser.ts';

const PLACEHOLDER_OWNER_DIGITS = new Set(['6281234567890', '0000000000', '1234567890']);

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
  const digits = normalizeDigits(trimmed);
  if (digits.length < 7 || digits.length > 16) return null;
  return `${digits}@s.whatsapp.net`;
}

/**
 * Resolves the View Once destination JID strictly according to account settings.
 * NEVER assumes owner JID === connected bot JID.
 */
export function resolveViewOnceDestination(
  config: Pick<AccountConfig, 'ownerNumber' | 'viewOnceDestinationMode' | 'viewOnceCustomJid'>,
  connectedJid: string | null
): { jid: string | null; mode: ViewOnceDestinationMode; error: string | null } {
  const mode: ViewOnceDestinationMode = config.viewOnceDestinationMode ?? 'OWNER_DM';

  if (mode === 'CUSTOM_JID') {
    const custom = normalizeBareJid(config.viewOnceCustomJid);
    if (!custom || (!custom.endsWith('@s.whatsapp.net') && !custom.endsWith('@g.us'))) {
      return {
        jid: null,
        mode,
        error: 'CUSTOM_JID belum valid. Isi nomor internasional atau JID lengkap (@s.whatsapp.net / @g.us).',
      };
    }
    return { jid: custom, mode, error: null };
  }

  if (mode === 'SELF_CHAT') {
    const selfJid = normalizeBareJid(connectedJid);
    if (!selfJid) {
      return {
        jid: null,
        mode,
        error: 'SELF_CHAT belum tersedia karena akun WhatsApp belum terhubung.',
      };
    }
    return { jid: selfJid, mode, error: null };
  }

  // OWNER_DM (default) — must explicitly configure ownerNumber (do NOT conflate with bot JID)
  const ownerDigits = normalizeDigits(config.ownerNumber);
  if (!ownerDigits || ownerDigits.length < 7 || PLACEHOLDER_OWNER_DIGITS.has(ownerDigits)) {
    return {
      jid: null,
      mode,
      error: 'OWNER_DM belum dikonfigurasi. Isi nomor Owner di Pengaturan (atau pilih SELF_CHAT / CUSTOM_JID).',
    };
  }
  return { jid: `${ownerDigits}@s.whatsapp.net`, mode, error: null };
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
      try {
        matched = new RegExp(kw, 'i').test(text);
      } catch {
        matched = false;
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
