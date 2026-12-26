import type { MessageKind } from './types.ts';
import { canonicalizePhoneDigits } from './commandParser.ts';

export type AlertEventType =
  | 'anti_delete'
  | 'anti_edit'
  | 'status_download'
  | 'auto_forward'
  | 'view_once';

export interface AlertEventDescriptor {
  symbol: string;
  title: string;
}

export const ALERT_EVENT_DESCRIPTORS: Record<AlertEventType, AlertEventDescriptor> = {
  anti_delete: { symbol: '🗑️', title: 'ANTI DELETE' },
  anti_edit: { symbol: '✏️', title: 'ANTI EDIT' },
  status_download: { symbol: '📥', title: 'AUTO DOWNLOAD STATUS' },
  auto_forward: { symbol: '🔁', title: 'AUTO FORWARD PRIVATE CHAT' },
  view_once: { symbol: '👁️', title: 'VIEW ONCE' },
};

const ID_WEEKDAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const ID_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export const DEFAULT_ALERT_MAX_PART_CHARS = 3500;
export const DEFAULT_MEDIA_CAPTION_LIMIT = 1000;

export interface FormattedJakartaTimestamp {
  dateLine: string;
  timeLine: string;
  combined: string;
}

/**
 * Formats a Unix epoch timestamp (ms) into Indonesian WIB (Asia/Jakarta) date and time lines.
 * Uses UTC arithmetic offset via Intl.DateTimeFormat parts so output never depends on host OS locale.
 */
export function formatAlertTimestampWib(timestampMs: number): FormattedJakartaTimestamp {
  const safeMs = Number.isFinite(timestampMs) && timestampMs > 0 ? timestampMs : Date.now();
  const dateObj = new Date(safeMs);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    weekday: 'short',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(dateObj);

  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? '';

  const wdMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const weekdayIdx = wdMap[get('weekday')] ?? 0;
  const day = Number(get('day')) || 1;
  const monthIdx = Math.max(0, Math.min(11, (Number(get('month')) || 1) - 1));
  const year = get('year') || '1970';
  const hour = String(Number(get('hour')) % 24).padStart(2, '0');
  const minute = String(Number(get('minute')) % 60).padStart(2, '0');
  const second = String(Number(get('second')) % 60).padStart(2, '0');

  const dateLine = `${ID_WEEKDAYS[weekdayIdx]}, ${day} ${ID_MONTHS[monthIdx]} ${year}`;
  const timeLine = `${hour}:${minute}:${second} WIB`;
  return {
    dateLine,
    timeLine,
    combined: `${dateLine}\n${timeLine}`,
  };
}

/**
 * Formats a participant identity as "<number> · <name>" when both exist,
 * "<number>" when only the real phone number is known, or "<name>" when only
 * a non-phone identifier/name exists. Never fabricates missing numbers or names.
 */
export function formatAlertIdentity(input: {
  phone?: string | null;
  jid?: string | null;
  name?: string | null;
  fallbackLabel?: string;
}): string {
  const rawPhone =
    canonicalizePhoneDigits(input.phone ?? '') ||
    (input.jid && input.jid.includes('@s.whatsapp.net') ? canonicalizePhoneDigits(input.jid) : '');
  const cleanName = (input.name ?? '').trim();

  // Avoid redundant "628xxx · 628xxx" when pushName/name is just the phone digits.
  const nameDigits = canonicalizePhoneDigits(cleanName);
  const isNameJustPhone = Boolean(cleanName && rawPhone && nameDigits === rawPhone && /^[\d+\s\-()]+$/.test(cleanName));
  const effectiveName = isNameJustPhone ? '' : cleanName;

  if (rawPhone && effectiveName) {
    return `${rawPhone} · ${effectiveName}`;
  }
  if (rawPhone) {
    return rawPhone;
  }
  if (effectiveName) {
    return effectiveName;
  }
  const jidClean = (input.jid ?? '').trim();
  if (jidClean && jidClean !== 'unknown@s.whatsapp.net') {
    const userPart = jidClean.split('@')[0]?.split(':')[0]?.trim();
    if (userPart) return userPart;
  }
  return input.fallbackLabel ?? 'Tidak diketahui';
}

export function formatAlertMediaKindLabel(
  kind: MessageKind | string,
  options?: { isStatus?: boolean; isViewOnce?: boolean; mimeType?: string | null; ptt?: boolean }
): string {
  const upper = String(kind || 'TEXT').toUpperCase();
  let base: string;
  switch (upper) {
    case 'TEXT':
      base = 'Pesan teks';
      break;
    case 'IMAGE':
      base = 'Foto';
      break;
    case 'VIDEO':
      base = 'Video';
      break;
    case 'GIF':
      base = 'GIF';
      break;
    case 'AUDIO':
      base = options?.ptt ? 'Voice note' : 'Audio';
      break;
    case 'VOICE_NOTE':
      base = 'Voice note';
      break;
    case 'STICKER':
      base = 'Stiker';
      break;
    case 'DOCUMENT':
      base = 'Dokumen';
      break;
    case 'LOCATION':
      base = 'Lokasi';
      break;
    case 'CONTACT':
      base = 'Kontak';
      break;
    case 'SYSTEM':
      base = 'Pesan sistem';
      break;
    default:
      base = upper;
  }

  if (options?.isStatus) {
    if (upper === 'TEXT') return 'Status teks';
    return `Status ${base.toLowerCase()}`;
  }
  if (options?.isViewOnce) {
    return `View Once · ${base}`;
  }
  return base;
}

export interface AlertDetailEntry {
  label: string;
  value: string;
}

export interface WaAgentAlertParams {
  eventType: AlertEventType;
  recipient: string;
  sender: string;
  sourceLabel?: string | null;
  destinationLabel?: string | null;
  timestampMs: number;
  kindLabel: string;
  body?: string | null;
  hasMedia?: boolean;
  groupName?: string | null;
  editBefore?: string | null;
  editAfter?: string | null;
  fileName?: string | null;
  mimeType?: string | null;
  replyContext?: string | null;
  extraDetails?: AlertDetailEntry[];
  partInfo?: { index: number; total: number } | null;
}

const ALERT_TOP = '╭━━━〔 🛡️ WA AGENT ALERT 〕';
const ALERT_DIV = '┣━━━━━━━━━━━━━━';
const ALERT_BOT = '╰━━━━━━━━━━━━━━';
const ALERT_FOOTER = '       @ITSME.CUYA\n       SURYA ALFARIZKY';

function prefixLines(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (line.length > 0 ? `┃ ${line}` : '┃'))
    .join('\n');
}

function resolveBodyText(params: WaAgentAlertParams): string {
  if (params.eventType === 'anti_edit' && (params.editBefore !== undefined || params.editAfter !== undefined)) {
    const before = (params.editBefore ?? '').trim() || '(Tidak tersedia)';
    const after = (params.editAfter ?? '').trim() || '(Kosong)';
    return `SEBELUM:\n${before}\n\nSESUDAH:\n${after}`;
  }
  const trimmed = (params.body ?? '').trim();
  if (trimmed) return trimmed;
  if (params.hasMedia) return 'Tidak ada caption';
  return 'Tidak ada isi pesan';
}

function buildAlertEnvelope(params: WaAgentAlertParams, bodyContent: string, partInfo?: { index: number; total: number } | null): string {
  const desc = ALERT_EVENT_DESCRIPTORS[params.eventType];
  const ts = formatAlertTimestampWib(params.timestampMs);
  const titleSuffix = partInfo && partInfo.total > 1 ? ` (Bagian ${partInfo.index}/${partInfo.total})` : '';

  const lines: string[] = [
    ALERT_TOP,
    `┃ ${desc.symbol} ${desc.title}${titleSuffix}`,
    ALERT_DIV,
    '┃ 👤 PENERIMA',
    prefixLines(params.recipient.trim() || 'Tidak diketahui'),
    '┃',
    '┃ 📩 PENGIRIM',
    prefixLines(params.sender.trim() || 'Tidak diketahui'),
  ];

  if (params.groupName && params.groupName.trim()) {
    lines.push('┃', '┃ 👥 GRUP', prefixLines(params.groupName.trim()));
  }

  if (params.sourceLabel && params.sourceLabel.trim()) {
    lines.push('┃', '┃ 📍 SUMBER', prefixLines(params.sourceLabel.trim()));
  }

  if (params.destinationLabel && params.destinationLabel.trim()) {
    lines.push('┃', '┃ 📤 TUJUAN', prefixLines(params.destinationLabel.trim()));
  }

  lines.push(
    '┃',
    '┃ 🕒 WAKTU',
    `┃ ${ts.dateLine}`,
    `┃ ${ts.timeLine}`,
    '┃',
    '┃ 🏷️ JENIS',
    prefixLines(params.kindLabel.trim() || 'Pesan teks')
  );

  if (params.fileName && params.fileName.trim()) {
    lines.push('┃', '┃ 📎 FILE', prefixLines(params.fileName.trim()));
  }
  if (params.mimeType && params.mimeType.trim()) {
    lines.push('┃', '┃ 🧾 MIME', prefixLines(params.mimeType.trim()));
  }
  if (params.replyContext && params.replyContext.trim()) {
    lines.push('┃', '┃ ↩️ MEMBALAS', prefixLines(params.replyContext.trim()));
  }
  if (params.extraDetails && params.extraDetails.length > 0) {
    for (const d of params.extraDetails) {
      if (!d.label.trim() || !d.value.trim()) continue;
      lines.push('┃', `┃ ${d.label.trim()}`, prefixLines(d.value.trim()));
    }
  }

  lines.push(
    ALERT_DIV,
    '┃ 📝 ISI PESAN',
    prefixLines(bodyContent),
    ALERT_BOT,
    '',
    ALERT_FOOTER
  );

  return lines.join('\n');
}

export function formatWaAgentAlert(params: WaAgentAlertParams): string {
  return buildAlertEnvelope(params, resolveBodyText(params), params.partInfo);
}

/**
 * Splits text into chunks up to maxChars preferring newline and whitespace boundaries,
 * without ever dropping or truncating any character.
 */
function splitRawBodyText(text: string, maxChars: number): string[] {
  const safeMax = Math.max(120, maxChars);
  const normalized = text.replace(/\r\n/g, '\n');
  if (normalized.length <= safeMax) return [normalized];

  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < normalized.length) {
    if (normalized.length - cursor <= safeMax) {
      chunks.push(normalized.slice(cursor));
      break;
    }
    const windowEnd = cursor + safeMax;
    let splitAt = normalized.lastIndexOf('\n', windowEnd);
    if (splitAt <= cursor + Math.floor(safeMax * 0.4)) {
      splitAt = normalized.lastIndexOf(' ', windowEnd);
    }
    if (splitAt <= cursor) {
      splitAt = windowEnd;
    }
    const piece = normalized.slice(cursor, splitAt);
    chunks.push(piece.length > 0 ? piece : normalized.slice(cursor, windowEnd));
    cursor = splitAt;
    if (normalized[cursor] === '\n' || normalized[cursor] === ' ') {
      cursor += 1;
    }
  }
  return chunks.filter((c) => c.length > 0);
}

/**
 * Formats a WA AGENT Alert and splits long messages across multiple numbered parts
 * (`Bagian 1/N`, `Bagian 2/N`, ...) preserving the full event header and identity on every part.
 * Never truncates message content.
 */
export function splitWhatsAppAlertMessage(
  params: WaAgentAlertParams,
  maxPartChars = DEFAULT_ALERT_MAX_PART_CHARS
): string[] {
  const fullBody = resolveBodyText(params);
  const single = buildAlertEnvelope(params, fullBody, null);
  if (single.length <= maxPartChars) {
    return [single];
  }

  // Reserve space for the box header, metadata, part badge, line prefixes, and footer.
  const emptyEnvelope = buildAlertEnvelope(params, '', { index: 99, total: 99 });
  const lineOverheadFactor = 1.08;
  const available = Math.max(160, Math.floor((maxPartChars - emptyEnvelope.length - 32) / lineOverheadFactor));
  const rawChunks = splitRawBodyText(fullBody, available);
  const total = rawChunks.length;

  return rawChunks.map((chunk, idx) =>
    buildAlertEnvelope(params, chunk, { index: idx + 1, total })
  );
}

export function canFitAlertInMediaCaption(
  alertText: string,
  limit = DEFAULT_MEDIA_CAPTION_LIMIT
): boolean {
  return alertText.length <= limit;
}

/**
 * Builds a concise media caption header when the full alert exceeds WhatsApp's caption limit.
 * The full alert parts are then sent immediately as text messages so no content is lost.
 */
export function buildCompactMediaCaption(params: WaAgentAlertParams): string {
  const desc = ALERT_EVENT_DESCRIPTORS[params.eventType];
  const ts = formatAlertTimestampWib(params.timestampMs);
  const lines = [
    ALERT_TOP,
    `┃ ${desc.symbol} ${desc.title}`,
    ALERT_DIV,
    `┃ 📩 ${params.sender.trim() || 'Tidak diketahui'}`,
    `┃ 🕒 ${ts.dateLine} · ${ts.timeLine}`,
    `┃ 🏷️ ${params.kindLabel.trim() || 'Media'}`,
    '┃ ℹ️ Pesan lengkap dikirim pada bagian berikutnya.',
    ALERT_BOT,
    '',
    ALERT_FOOTER,
  ];
  return lines.join('\n');
}
