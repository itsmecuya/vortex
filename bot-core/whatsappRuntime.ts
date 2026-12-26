import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import QRCode from 'qrcode';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  proto,
  useMultiFileAuthState,
  type GroupMetadata,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import type {
  AccountConfig,
  AccountRecord,
  AccountRuntimeSnapshot,
  AvatarStatus,
  ConnectionState,
  ConversationSummary,
  DesiredRuntimeState,
  DisconnectCategory,
  ForwardingFeatureKey,
  GroupListItem,
  HostServiceState,
  MediaSendResult,
  MessageKind,
  NetworkState,
  QuotedRef,
  ReconnectHistoryEvent,
  SessionHealth,
  StoredMessage,
  ViewOnceDeliveryStatus,
  ViewOnceStatus,
} from './types.ts';
import { VortexDatabase } from './database.ts';
import { RedactedLogger, sanitizeErrorMessage } from './logger.ts';
import { MediaEngine } from './mediaEngine.ts';
import { PluginEngine } from './pluginEngine.ts';
import type { AiEcosystemService } from './aiEcosystem.ts';
import {
  canonicalizePhoneDigits,
  normalizeDigits,
  parseCommandText,
  resolveSenderAuthority,
} from './commandParser.ts';
import { canManualMarkRead } from './readReceipts.ts';
import { resolveSafeSubpath, sanitizeFileName } from './security.ts';
import { downloadAndCacheAvatar, resolveLocalAvatarFile } from './avatarDiskCache.ts';
import { AccountMessageCache, SentMessageTracker } from './messageCache.ts';
import { ViewOnceCache } from './viewOnceCache.ts';
import { installSoundStickerSupport, sendSoundSticker as sendSoundStickerRelay } from './soundSticker.ts';
import {
  evaluateAccessList,
  evaluateAutomationRules,
  evaluateNotificationReadiness,
  isPlaceholderOwnerNumber,
  isSingleGraphemeTrigger,
  isWithinBusinessHours,
  normalizeBareJid,
  resolveAutoForwardDestinations,
  resolveFeatureDestinations,
  resolveOwnerDestination,
  resolveViewOnceDestination,
  shouldAutoForwardMessage,
} from './automationEngine.ts';
import { VERIFIED_CUYARA_CHANNELS } from './channelsConfig.ts';
import {
  classifySubscribedMembership,
  executeReadOnlyWMexMetadataQuery,
  executeReadOnlyWMexSubscribedQuery,
  isBaileysBinaryMexJsonError,
  type WMexMetadataVariant,
  type WMexRawDiagnostic,
  type WMexSocketLike,
  type WMexSubscribedDecodeResult,
} from './mexProtocol.ts';
import {
  extractSubscriptionStateFromMetadata,
  runOfficialChannelAutoFollow,
  type AutoFollowTrigger,
  type ChannelAuditEntry,
  type ChannelReconcileSummary,
} from './channelAutoFollow.ts';
import {
  verifyChannelIntegrity,
  type ChannelIntegrityResult,
  type VerifyChannelIntegrityOptions,
} from '../src/security/channelIntegrity.ts';
import {
  buildCompactMediaCaption,
  canFitAlertInMediaCaption,
  formatAlertIdentity,
  formatAlertMediaKindLabel,
  splitWhatsAppAlertMessage,
  type WaAgentAlertParams,
} from './alertFormatter.ts';

// Install Baileys protobuf encode/decode support for field-134 sound stickers once before any socket is created.
installSoundStickerSupport(proto as never, { warn: () => undefined });

const BASE_RECONNECT_DELAY_MS = 2_000;
const MAX_RECONNECT_DELAY_MS = 60_000;
const CRASH_WINDOW_MS = 45_000;
const CRASH_THRESHOLD = 5;
const CRASH_COOLDOWN_MS = 120_000;
const MAX_RECONNECT_HISTORY = 20;

export function classifyDisconnectReason(
  statusCode: number | undefined,
  message?: string
): { category: DisconnectCategory; label: string } {
  const msg = (message || '').toLowerCase();

  if (statusCode === DisconnectReason.loggedOut) {
    return { category: 'logged_out', label: 'Session logged out from WhatsApp. Pair again to reconnect.' };
  }
  if (
    statusCode === DisconnectReason.badSession ||
    statusCode === DisconnectReason.forbidden ||
    statusCode === DisconnectReason.multideviceMismatch
  ) {
    return {
      category: 'auth_invalid',
      label: `Authentication/session invalid (${statusCode}). Clear session or re-pair device.`,
    };
  }
  if (statusCode === DisconnectReason.connectionReplaced) {
    return {
      category: 'connection_replaced',
      label: 'Connection replaced by another active session for this account.',
    };
  }
  if (statusCode === DisconnectReason.restartRequired) {
    return {
      category: 'restart_required',
      label: 'WhatsApp requested a clean socket restart.',
    };
  }
  if (
    statusCode === DisconnectReason.connectionClosed ||
    statusCode === DisconnectReason.connectionLost ||
    statusCode === DisconnectReason.timedOut ||
    statusCode === DisconnectReason.unavailableService ||
    statusCode === 428 ||
    statusCode === 503 ||
    statusCode === 504 ||
    msg.includes('timeout') ||
    msg.includes('network') ||
    msg.includes('econnreset') ||
    msg.includes('enotfound') ||
    msg.includes('socket') ||
    msg.includes('closed')
  ) {
    return {
      category: 'transient',
      label: `Transient disconnect (${statusCode ?? 'network'}). Will retry automatically.`,
    };
  }
  return {
    category: 'unknown',
    label: `Connection closed (${statusCode ?? 'unknown'}). Will retry with backoff.`,
  };
}

/**
 * Exponential backoff with ±25% jitter and cap.
 * Never stops retrying for transient failures — avoids rigid retry exhaustion.
 */
export function computeReconnectDelayMs(
  attempt: number,
  baseMs = BASE_RECONNECT_DELAY_MS,
  maxMs = MAX_RECONNECT_DELAY_MS,
  randomFn: () => number = Math.random
): number {
  const safeAttempt = Math.max(0, Math.min(attempt, 20));
  const raw = Math.min(maxMs, baseMs * Math.pow(2, safeAttempt));
  const jitterFactor = 0.75 + Math.max(0, Math.min(1, randomFn())) * 0.5;
  return Math.max(500, Math.min(maxMs, Math.round(raw * jitterFactor)));
}

function extFromMime(mimeType: string, fallback = 'bin'): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('mp4')) return 'mp4';
  if (lower.includes('ogg') || lower.includes('opus')) return 'ogg';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  if (lower.includes('pdf')) return 'pdf';
  return fallback;
}

export const MEDIA_MESSAGE_KINDS = new Set<MessageKind>([
  'IMAGE',
  'VIDEO',
  'GIF',
  'AUDIO',
  'VOICE_NOTE',
  'STICKER',
  'DOCUMENT',
]);

export function isMediaMessageKind(kind: MessageKind): boolean {
  return MEDIA_MESSAGE_KINDS.has(kind);
}

export class MediaPayloadError extends Error {
  public readonly code: 'NOT_MEDIA' | 'MISSING_URL' | 'INVALID_MEDIA_KEY' | 'EMPTY_BUFFER';

  constructor(code: MediaPayloadError['code'], message: string) {
    super(message);
    this.name = 'MediaPayloadError';
    this.code = code;
  }
}

export function extractContextInfo(content: Record<string, unknown>): Record<string, unknown> | undefined {
  for (const field of [
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'audioMessage',
    'stickerMessage',
    'documentMessage',
    'buttonsResponseMessage',
    'listResponseMessage',
    'templateButtonReplyMessage',
  ]) {
    const node = content[field];
    if (node && typeof node === 'object') {
      const ctx = (node as { contextInfo?: unknown }).contextInfo;
      if (ctx && typeof ctx === 'object') {
        return ctx as Record<string, unknown>;
      }
    }
  }
  return undefined;
}

export function getInnerMediaObject(content: Record<string, unknown>): Record<string, unknown> | null {
  for (const field of ['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage']) {
    const node = content[field];
    if (node && typeof node === 'object') {
      return node as Record<string, unknown>;
    }
  }
  return null;
}

function getMediaKeyByteLength(mediaKey: unknown): number {
  if (!mediaKey) return 0;
  if (Buffer.isBuffer(mediaKey) || mediaKey instanceof Uint8Array) {
    return mediaKey.byteLength;
  }
  if (typeof mediaKey === 'string') {
    const trimmed = mediaKey.trim();
    if (!trimmed) return 0;
    try {
      return Buffer.from(trimmed, 'base64').byteLength;
    } catch {
      return 0;
    }
  }
  if (typeof mediaKey === 'object') {
    // Handles serialized protobuf/Uint8Array plain objects like { "0": 1, ... }
    const keys = Object.keys(mediaKey as Record<string, unknown>);
    if (keys.length > 0 && keys.every((k) => /^\d+$/.test(k))) {
      return keys.length;
    }
  }
  return 0;
}

export function validateMediaPayload(content: Record<string, unknown>): {
  kind: MessageKind;
  mimeType: string;
  mediaObject: Record<string, unknown>;
} {
  const classified = classifyMessage(content);
  const mediaObject = getInnerMediaObject(content);
  if (!isMediaMessageKind(classified.kind) || !mediaObject) {
    throw new MediaPayloadError(
      'NOT_MEDIA',
      `Message type "${classified.kind}" is not a downloadable media message.`
    );
  }

  const rawUrl = typeof mediaObject.url === 'string' ? mediaObject.url.trim() : '';
  const rawDirectPath = typeof mediaObject.directPath === 'string' ? mediaObject.directPath.trim() : '';
  const hasUrl = /^https?:\/\//i.test(rawUrl);
  const hasDirectPath = rawDirectPath.startsWith('/');
  if (!hasUrl && !hasDirectPath) {
    throw new MediaPayloadError(
      'MISSING_URL',
      'No valid media URL or directPath present in message (WhatsApp may have stripped/expired the payload, or Preview has no live media attached).'
    );
  }

  const keyLen = getMediaKeyByteLength(mediaObject.mediaKey);
  if (keyLen !== 32) {
    throw new MediaPayloadError(
      'INVALID_MEDIA_KEY',
      keyLen === 0
        ? 'Missing mediaKey in message; cannot decrypt WhatsApp media.'
        : `Invalid mediaKey length (${keyLen} bytes, expected 32 bytes); cannot decrypt WhatsApp media.`
    );
  }

  return {
    kind: classified.kind,
    mimeType: classified.mimeType ?? 'application/octet-stream',
    mediaObject,
  };
}

export interface MediaDiagnostics {
  source: 'current' | 'quoted';
  wrappers: string[];
  isViewOnce: boolean;
  innerType: string;
  kind: MessageKind;
  hasUrl: boolean;
  hasDirectPath: boolean;
  mediaKeyStatus: 'valid_32b' | 'missing' | 'invalid_length';
  mediaKeyLength: number;
}

/**
 * Safely summarizes message structure and media field presence without ever
 * exposing URLs, directPaths, mediaKey bytes, captions, or tokens.
 */
export function inspectMessageMediaDiagnostics(
  rawMsg: unknown,
  source: 'current' | 'quoted'
): MediaDiagnostics {
  const wrappers: string[] = [];
  let cursor = (rawMsg ?? {}) as Record<string, unknown>;
  let isViewOnce = false;
  for (let i = 0; i < 8; i++) {
    let matched = false;
    for (const w of [
      'ephemeralMessage',
      'viewOnceMessage',
      'viewOnceMessageV2',
      'viewOnceMessageV2Extension',
      'documentWithCaptionMessage',
    ]) {
      const node = cursor[w];
      if (node && typeof node === 'object') {
        wrappers.push(w);
        if (w.startsWith('viewOnce')) isViewOnce = true;
        cursor = ((node as { message?: Record<string, unknown> }).message ?? {}) as Record<string, unknown>;
        matched = true;
        break;
      }
    }
    if (!matched) break;
  }

  const classified = classifyMessage(cursor);
  const innerKeys = Object.keys(cursor).filter((k) => k !== 'messageContextInfo');
  const innerType = innerKeys[0] ?? 'none';
  const mediaObject = getInnerMediaObject(cursor);
  const rawUrl = mediaObject && typeof mediaObject.url === 'string' ? mediaObject.url.trim() : '';
  const rawDirectPath = mediaObject && typeof mediaObject.directPath === 'string' ? mediaObject.directPath.trim() : '';
  const keyLen = mediaObject ? getMediaKeyByteLength(mediaObject.mediaKey) : 0;

  return {
    source,
    wrappers,
    isViewOnce,
    innerType,
    kind: classified.kind,
    hasUrl: /^https?:\/\//i.test(rawUrl),
    hasDirectPath: rawDirectPath.startsWith('/'),
    mediaKeyStatus: keyLen === 32 ? 'valid_32b' : keyLen === 0 ? 'missing' : 'invalid_length',
    mediaKeyLength: keyLen,
  };
}

export function formatMediaDiagnostics(diag: MediaDiagnostics, stage: string): string {
  const wrap = diag.wrappers.length > 0 ? diag.wrappers.join('>') : 'none';
  return `stage=${stage} source=${diag.source} wrappers=${wrap} viewOnce=${diag.isViewOnce} inner=${diag.innerType} kind=${diag.kind} hasUrl=${diag.hasUrl} hasDirectPath=${diag.hasDirectPath} mediaKey=${diag.mediaKeyStatus}${diag.mediaKeyStatus === 'invalid_length' ? `(${diag.mediaKeyLength}B)` : ''}`;
}

export function unwrapMessageContent(rawMsg: unknown): {
  content: Record<string, unknown>;
  isViewOnce: boolean;
} {
  let msg = (rawMsg ?? {}) as Record<string, unknown>;
  let isViewOnce = false;

  for (let i = 0; i < 8; i++) {
    if (msg.ephemeralMessage && typeof msg.ephemeralMessage === 'object') {
      msg = ((msg.ephemeralMessage as { message?: Record<string, unknown> }).message ?? {}) as Record<
        string,
        unknown
      >;
      continue;
    }
    if (msg.viewOnceMessage && typeof msg.viewOnceMessage === 'object') {
      isViewOnce = true;
      msg = ((msg.viewOnceMessage as { message?: Record<string, unknown> }).message ?? {}) as Record<
        string,
        unknown
      >;
      continue;
    }
    if (msg.viewOnceMessageV2 && typeof msg.viewOnceMessageV2 === 'object') {
      isViewOnce = true;
      msg = ((msg.viewOnceMessageV2 as { message?: Record<string, unknown> }).message ?? {}) as Record<
        string,
        unknown
      >;
      continue;
    }
    if (msg.viewOnceMessageV2Extension && typeof msg.viewOnceMessageV2Extension === 'object') {
      isViewOnce = true;
      msg = ((msg.viewOnceMessageV2Extension as { message?: Record<string, unknown> }).message ?? {}) as Record<
        string,
        unknown
      >;
      continue;
    }
    if (msg.documentWithCaptionMessage && typeof msg.documentWithCaptionMessage === 'object') {
      msg = ((msg.documentWithCaptionMessage as { message?: Record<string, unknown> }).message ?? {}) as Record<
        string,
        unknown
      >;
      continue;
    }
    break;
  }

  // Match strict boolean viewOnce === true on known media types only (never classify unknown structures as View Once).
  if (!isViewOnce) {
    for (const field of ['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage']) {
      const node = msg[field] as { viewOnce?: unknown } | undefined;
      if (node && typeof node === 'object' && node.viewOnce === true) {
        isViewOnce = true;
        break;
      }
    }
  }

  return { content: msg, isViewOnce };
}

export function classifyMessage(content: Record<string, unknown>): {
  kind: MessageKind;
  text: string;
  caption: string | null;
  mimeType: string | null;
  fileName: string | null;
  quoted: QuotedRef | null;
} {
  let kind: MessageKind = 'SYSTEM';
  let text = '';
  let caption: string | null = null;
  let mimeType: string | null = null;
  let fileName: string | null = null;
  let contextInfo: Record<string, unknown> | undefined;

  if (typeof content.conversation === 'string') {
    kind = 'TEXT';
    text = content.conversation;
  } else if (content.extendedTextMessage && typeof content.extendedTextMessage === 'object') {
    const ext = content.extendedTextMessage as Record<string, unknown>;
    kind = 'TEXT';
    text = String(ext.text ?? '');
    contextInfo = ext.contextInfo as Record<string, unknown> | undefined;
  } else if (content.imageMessage && typeof content.imageMessage === 'object') {
    const img = content.imageMessage as Record<string, unknown>;
    kind = 'IMAGE';
    caption = typeof img.caption === 'string' ? img.caption : null;
    text = caption ?? '';
    mimeType = String(img.mimetype ?? 'image/jpeg');
    contextInfo = img.contextInfo as Record<string, unknown> | undefined;
  } else if (content.videoMessage && typeof content.videoMessage === 'object') {
    const vid = content.videoMessage as Record<string, unknown>;
    kind = vid.gifPlayback ? 'GIF' : 'VIDEO';
    caption = typeof vid.caption === 'string' ? vid.caption : null;
    text = caption ?? '';
    mimeType = String(vid.mimetype ?? 'video/mp4');
    contextInfo = vid.contextInfo as Record<string, unknown> | undefined;
  } else if (content.audioMessage && typeof content.audioMessage === 'object') {
    const aud = content.audioMessage as Record<string, unknown>;
    kind = aud.ptt ? 'VOICE_NOTE' : 'AUDIO';
    mimeType = String(aud.mimetype ?? 'audio/ogg; codecs=opus');
    contextInfo = aud.contextInfo as Record<string, unknown> | undefined;
  } else if (content.stickerMessage && typeof content.stickerMessage === 'object') {
    const stk = content.stickerMessage as Record<string, unknown>;
    kind = 'STICKER';
    mimeType = String(stk.mimetype ?? 'image/webp');
    contextInfo = stk.contextInfo as Record<string, unknown> | undefined;
  } else if (content.documentMessage && typeof content.documentMessage === 'object') {
    const doc = content.documentMessage as Record<string, unknown>;
    kind = 'DOCUMENT';
    caption = typeof doc.caption === 'string' ? doc.caption : null;
    fileName = typeof doc.fileName === 'string' ? doc.fileName : null;
    text = caption ?? fileName ?? '';
    mimeType = String(doc.mimetype ?? 'application/octet-stream');
    contextInfo = doc.contextInfo as Record<string, unknown> | undefined;
  } else if (content.locationMessage && typeof content.locationMessage === 'object') {
    kind = 'LOCATION';
    text = '[Location]';
  } else if (content.contactMessage && typeof content.contactMessage === 'object') {
    const contact = content.contactMessage as Record<string, unknown>;
    kind = 'CONTACT';
    text = String(contact.displayName ?? '[Contact]');
  }

  let quoted: QuotedRef | null = null;
  if (contextInfo?.quotedMessage && typeof contextInfo.quotedMessage === 'object') {
    const unwrappedQuoted = unwrapMessageContent(contextInfo.quotedMessage);
    const qClass = classifyMessage(unwrappedQuoted.content);
    quoted = {
      waMessageId: String(contextInfo.stanzaId ?? ''),
      senderJid: String(contextInfo.participant ?? ''),
      senderName: String(contextInfo.participant ?? '').split('@')[0],
      text: qClass.text || qClass.caption || `[${qClass.kind}]`,
      kind: qClass.kind,
    };
  }

  return { kind, text, caption, mimeType, fileName, quoted };
}

export interface WhatsAppRuntimeEvents {
  onSnapshot?: (snapshot: AccountRuntimeSnapshot) => void;
  onMessage?: (message: StoredMessage) => void;
}

export class WhatsAppAccountRuntime {
  public readonly accountId: string;
  private readonly db: VortexDatabase;
  private readonly logger: RedactedLogger;
  private readonly plugins: PluginEngine;
  private readonly media: MediaEngine;
  private readonly events: WhatsAppRuntimeEvents;

  private sock: WASocket | null = null;
  private state: ConnectionState = 'STOPPED';
  private desiredState: DesiredRuntimeState = 'STOPPED';
  private networkState: NetworkState = 'online';
  private serviceState: HostServiceState =
    process.env.WA_AGENT_ANDROID_SERVICE === '1' ? 'running' : 'server_process';
  private connectedJid: string | null = null;
  private qrDataUrl: string | null = null;
  private qrRaw: string | null = null;
  private pairingCode: string | null = null;
  private lastError: string | null = null;
  private lastDisconnectCode: number | null = null;
  private lastDisconnectReason: string | null = null;
  private lastDisconnectCategory: DisconnectCategory | null = null;
  private reconnectAttempts = 0;
  private totalReconnects = 0;
  private nextReconnectAt: number | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private crashRecoveryTimer: NodeJS.Timeout | null = null;
  private pairingRestartTimer: NodeJS.Timeout | null = null;
  private crashTimestamps: number[] = [];
  private crashLoopLocked = false;
  private crashCooldownUntil: number | null = null;
  private reconnectHistory: ReconnectHistoryEvent[] = [];
  private stopping = false;
  private startedAt: number | null = null;
  private connectedAt: number | null = null;
  private lastConnectedAt: number | null = null;
  private startInFlight: Promise<void> | null = null;
  private socketGeneration = 0;
  private cacheGeneration = 0;

  private messagesReceived = 0;
  private messagesSent = 0;
  private commandsExecuted = 0;
  private receiptsSent = 0;
  private cachedStatuses = new Map<string, { jid: string; name: string; count: number; latestAt: number }>();
  private readonly groupMetaCache = new Map<string, { meta: GroupMetadata; at: number }>();
  private currentBrowserIsDesktop = false;
  private forceDesktopForPairing = false;
  public readonly msgCache: AccountMessageCache;
  public readonly voCache: ViewOnceCache;
  public readonly sentTracker = new SentMessageTracker(1000);
  private readonly viewOnceStates = new Map<
    string,
    { status: ViewOnceStatus; updatedAt: number; error: string | null; source: string | null }
  >();
  private readonly viewOnceInFlight = new Map<string, Promise<Buffer | null>>();
  private readonly viewOnceDeliveryStates = new Map<
    string,
    {
      status: ViewOnceDeliveryStatus;
      trigger: 'command' | 'reaction' | 'reply' | 'autosave';
      targetJid: string | null;
      messageId: string | null;
      error: string | null;
      updatedAt: number;
    }
  >();
  private readonly viewOnceDelivered = new Map<string, { at: number; messageId: string }>();
  private readonly viewOnceSendInFlight = new Map<string, Promise<MediaSendResult>>();
  private readonly messageReady = new Map<string, Promise<void>>();
  private readonly automationLastFired = new Map<string, number>();
  private readonly afkLastFired = new Map<string, number>();
  private readonly businessHoursLastFired = new Map<string, number>();
  private readonly avatarInFlight = new Map<string, Promise<{ url: string | null; status: AvatarStatus }>>();
  private startupNotifiedInSession = false;
  private channelFollowInFlight: {
    jobId: string;
    generation: number;
    sock: WASocket;
    trigger: AutoFollowTrigger;
    startedAt: number;
    promise: Promise<ChannelReconcileSummary | null>;
  } | null = null;
  private channelFollowRetryTimer: NodeJS.Timeout | null = null;
  private channelFollowSessionRetries = 0;
  private readonly maxChannelFollowSessionRetries = 3;
  private channelFollowJobSeq = 0;
  private lastChannelIntegrity: ChannelIntegrityResult | null = null;
  private channelRunSummary: ChannelReconcileSummary | null = null;
  private channelAuditLog: ChannelAuditEntry[] = [];
  private hasOpenedInProcess = false;
  private readonly channelIntegrityOptions?: VerifyChannelIntegrityOptions;
  private readonly channelAutoFollowTiming?: {
    delayMs?: number;
    timeoutMs?: number;
    maxRetries?: number;
    backoffBaseMs?: number;
    retryScheduleBaseMs?: number;
    sleepFn?: (ms: number) => Promise<void>;
  };
  private readonly mediaDownloader?: (waMsg: WAMessage) => Promise<Buffer>;
  private readonly ai?: AiEcosystemService;

  private readonly silentLogger = pino({ level: 'silent' });

  constructor(deps: {
    accountId: string;
    db: VortexDatabase;
    logger: RedactedLogger;
    plugins: PluginEngine;
    media: MediaEngine;
    ai?: AiEcosystemService;
    events?: WhatsAppRuntimeEvents;
    mediaDownloader?: (waMsg: WAMessage) => Promise<Buffer>;
    channelIntegrityOptions?: VerifyChannelIntegrityOptions;
    channelAutoFollowTiming?: {
      delayMs?: number;
      timeoutMs?: number;
      maxRetries?: number;
      backoffBaseMs?: number;
      retryScheduleBaseMs?: number;
      sleepFn?: (ms: number) => Promise<void>;
    };
  }) {
    this.accountId = deps.accountId;
    this.db = deps.db;
    this.logger = deps.logger;
    this.plugins = deps.plugins;
    this.media = deps.media;
    this.ai = deps.ai;
    this.events = deps.events ?? {};
    this.mediaDownloader = deps.mediaDownloader;
    this.channelIntegrityOptions = deps.channelIntegrityOptions;
    this.channelAutoFollowTiming = deps.channelAutoFollowTiming;
    const accountDir = resolveSafeSubpath(this.db.dataDir, 'accounts', this.accountId);
    this.msgCache = new AccountMessageCache(accountDir);
    this.voCache = new ViewOnceCache(accountDir);
    // Hydrate persisted desiredState, recovery history, and non-sensitive channel audit logs from SQLite
    const persisted = this.db.getAccount(this.accountId);
    if (persisted) {
      this.desiredState = persisted.desiredState;
      this.lastConnectedAt = persisted.lastConnectedAt;
      this.lastDisconnectReason = persisted.lastDisconnectReason;
      this.reconnectAttempts = persisted.retryCount;
      this.reconnectHistory = persisted.recoveryHistory.slice(0, MAX_RECONNECT_HISTORY);
    }
    try {
      const persistedAudit = this.db.listChannelAuditLogs?.(this.accountId, 200);
      if (Array.isArray(persistedAudit) && persistedAudit.length > 0) {
        this.channelAuditLog = persistedAudit as ChannelAuditEntry[];
      }
    } catch {
      // ignore if table not yet available
    }
  }

  /**
   * Attaches a boundary socket adapter (for automated integration tests only).
   * Production runtimes always obtain the socket via start() / makeWASocket().
   */
  attachSocketForTesting(sock: WASocket | null, connectedJid: string | null = null): void {
    this.sock = sock;
    this.stopping = !sock;
    this.desiredState = sock ? 'RUNNING' : 'STOPPED';
    this.connectedJid = connectedJid;
    this.state = sock ? 'CONNECTED' : 'STOPPED';
    this.connectedAt = sock ? Date.now() : null;
  }

  syncDesiredStateFromDb(desired: DesiredRuntimeState): void {
    this.desiredState = desired;
  }

  getCachedStatuses(): Array<{ jid: string; name: string; count: number; latestAt: number }> {
    return Array.from(this.cachedStatuses.values()).sort((a, b) => b.latestAt - a.latestAt);
  }

  private setViewOnceStatus(
    id: string | null | undefined,
    status: ViewOnceStatus,
    meta?: { error?: string | null; source?: string | null }
  ): void {
    if (!id) return;
    const prev = this.viewOnceStates.get(id);
    this.viewOnceStates.delete(id);
    this.viewOnceStates.set(id, {
      status,
      updatedAt: Date.now(),
      error: meta?.error !== undefined ? meta.error : prev?.error ?? null,
      source: meta?.source !== undefined ? meta.source : prev?.source ?? null,
    });
    while (this.viewOnceStates.size > 500) {
      const oldest = this.viewOnceStates.keys().next().value;
      if (!oldest) break;
      this.viewOnceStates.delete(oldest);
    }
  }

  getViewOnceStatus(
    id: string | null | undefined
  ): { status: ViewOnceStatus; updatedAt: number; error: string | null; source: string | null } | null {
    if (!id) return null;
    if (this.voCache.has(id)) {
      const cur = this.viewOnceStates.get(id);
      if (!cur || cur.status !== 'DOWNLOAD_SUCCESS') {
        this.setViewOnceStatus(id, 'DOWNLOAD_SUCCESS', { error: null, source: 'vocache' });
      }
    }
    return this.viewOnceStates.get(id) ?? null;
  }

  listViewOnceStates(): Array<{
    id: string;
    status: ViewOnceStatus;
    updatedAt: number;
    error: string | null;
    source: string | null;
  }> {
    return Array.from(this.viewOnceStates.entries()).map(([id, s]) => ({ id, ...s }));
  }

  private setViewOnceDeliveryStatus(
    waMessageId: string,
    info: {
      status: ViewOnceDeliveryStatus;
      trigger: 'command' | 'reaction' | 'reply' | 'autosave';
      targetJid: string | null;
      messageId: string | null;
      error: string | null;
    }
  ): void {
    this.viewOnceDeliveryStates.delete(waMessageId);
    this.viewOnceDeliveryStates.set(waMessageId, { ...info, updatedAt: Date.now() });
    while (this.viewOnceDeliveryStates.size > 500) {
      const oldest = this.viewOnceDeliveryStates.keys().next().value;
      if (!oldest) break;
      this.viewOnceDeliveryStates.delete(oldest);
    }
  }

  listViewOnceDeliveryStates(): Array<{
    id: string;
    status: ViewOnceDeliveryStatus;
    trigger: 'command' | 'reaction' | 'reply' | 'autosave';
    targetJid: string | null;
    messageId: string | null;
    error: string | null;
    updatedAt: number;
  }> {
    return Array.from(this.viewOnceDeliveryStates.entries()).map(([id, s]) => ({ id, ...s }));
  }

  getOwnerDestination(account?: AccountRecord) {
    const resolved = account ?? this.db.getAccount(this.accountId);
    if (!resolved) {
      return {
        jid: null,
        mode: 'OWNER_DM' as const,
        status: 'BLOCKED_CONFIG' as const,
        reasonCode: 'MISSING_OWNER_NUMBER' as const,
        error: 'Account not found.',
        normalizedPhone: null,
        warnings: [],
      };
    }
    return resolveOwnerDestination(resolved.config, this.connectedJid);
  }

  getNotificationReadiness(account?: AccountRecord) {
    const resolved = account ?? this.db.getAccount(this.accountId);
    if (!resolved) return null;
    return evaluateNotificationReadiness(resolved.config, this.connectedJid);
  }

  getViewOnceDestination(account?: AccountRecord) {
    const resolved = account ?? this.db.getAccount(this.accountId);
    if (!resolved) {
      return { jid: null, mode: 'OWNER_DM' as const, status: 'BLOCKED_CONFIG' as const, error: 'Account not found.' };
    }
    return resolveViewOnceDestination(resolved.config, this.connectedJid);
  }

  /**
   * Read-only live WhatsApp group directory for the active paired account.
   * Falls back honestly to SQLite cached groups when disconnected or unavailable.
   * Never fabricates group entries or IDs.
   */
  async fetchLiveGroupsDirectory(opts?: {
    search?: string;
    refresh?: boolean;
  }): Promise<{
    connected: boolean;
    source: 'live' | 'cache';
    groups: GroupListItem[];
    total: number;
    error: string | null;
  }> {
    const isConnected = Boolean(this.sock && this.state === 'CONNECTED');
    let source: 'live' | 'cache' = 'cache';
    let error: string | null = null;

    if (isConnected && this.sock && typeof (this.sock as { groupFetchAllParticipating?: unknown }).groupFetchAllParticipating === 'function') {
      try {
        const participating = await (this.sock as {
          groupFetchAllParticipating: () => Promise<Record<string, Partial<GroupMetadata> & { id?: string; subject?: string; participants?: unknown[]; size?: number }>>;
        }).groupFetchAllParticipating();

        if (participating && typeof participating === 'object') {
          for (const [key, meta] of Object.entries(participating)) {
            const jid = normalizeBareJid(meta?.id || key);
            if (!jid || !jid.endsWith('@g.us')) continue;
            const subject = typeof meta?.subject === 'string' ? meta.subject.trim() : '';
            const count = Array.isArray(meta?.participants)
              ? meta.participants.length
              : typeof meta?.size === 'number' && Number.isFinite(meta.size) && meta.size >= 0
                ? meta.size
                : null;
            this.db.upsertGroupDirectoryEntry(this.accountId, jid, subject, count);
          }
          source = 'live';
        }
      } catch (err) {
        error = sanitizeErrorMessage(err);
        source = 'cache';
      }
    } else if (!isConnected) {
      error = 'Akun WhatsApp belum terhubung. Menampilkan cache grup yang sudah tersimpan.';
    } else {
      error = 'Daftar grup langsung tidak tersedia pada koneksi saat ini.';
    }

    const cached = this.db.listGroups(this.accountId, {
      search: opts?.search,
      limit: 250,
      offset: 0,
    });

    return {
      connected: isConnected,
      source,
      groups: cached.items,
      total: cached.total,
      error,
    };
  }

  /**
   * Strictly read-only international phone validation and optional WhatsApp existence check.
   * NEVER sends any test message or triggers read receipts.
   */
  async verifyForwardingPhone(rawPhone: string): Promise<{
    valid: boolean;
    normalizedPhone: string | null;
    jid: string | null;
    displayName: string | null;
    existsOnWhatsApp: boolean | null;
    source: 'live' | 'contacts' | 'format_only';
    error: string | null;
  }> {
    const trimmed = (rawPhone ?? '').trim();
    if (!trimmed) {
      return {
        valid: false,
        normalizedPhone: null,
        jid: null,
        displayName: null,
        existsOnWhatsApp: null,
        source: 'format_only',
        error: 'Nomor WhatsApp wajib diisi.',
      };
    }

    const digits = canonicalizePhoneDigits(trimmed);
    if (!digits || digits.length < 7 || digits.length > 16 || /^(\d)\1+$/.test(digits)) {
      return {
        valid: false,
        normalizedPhone: digits || null,
        jid: null,
        displayName: null,
        existsOnWhatsApp: null,
        source: 'format_only',
        error: 'Format nomor internasional tidak valid (contoh: 6281234567890).',
      };
    }

    if (isPlaceholderOwnerNumber(digits)) {
      return {
        valid: false,
        normalizedPhone: digits,
        jid: null,
        displayName: null,
        existsOnWhatsApp: null,
        source: 'format_only',
        error: 'Nomor placeholder tidak diizinkan sebagai tujuan penerusan.',
      };
    }

    const jid = `${digits}@s.whatsapp.net`;
    const local = this.db.resolveContactDisplayForAlert(this.accountId, jid);
    let displayName = local.name || null;
    let existsOnWhatsApp: boolean | null = null;
    let source: 'live' | 'contacts' | 'format_only' = local.name ? 'contacts' : 'format_only';
    let error: string | null = null;

    if (this.sock && this.state === 'CONNECTED' && typeof (this.sock as { onWhatsApp?: unknown }).onWhatsApp === 'function') {
      try {
        const res = await (this.sock as {
          onWhatsApp: (...jids: string[]) => Promise<Array<{ exists?: boolean; jid?: string }>>;
        }).onWhatsApp(digits);
        if (Array.isArray(res) && res.length > 0) {
          existsOnWhatsApp = Boolean(res[0]?.exists);
          source = 'live';
          if (!existsOnWhatsApp) {
            error = 'Nomor tidak terdaftar di WhatsApp.';
          }
        }
      } catch (err) {
        error = `Verifikasi WhatsApp dilewati: ${sanitizeErrorMessage(err)}`;
      }
    }

    return {
      valid: existsOnWhatsApp !== false,
      normalizedPhone: digits,
      jid: existsOnWhatsApp === false ? null : jid,
      displayName,
      existsOnWhatsApp,
      source,
      error,
    };
  }

  private resolveDestinationDisplayLabel(account: AccountRecord, targetJid: string, fallbackLabel?: string | null): string {
    if (fallbackLabel && fallbackLabel.trim()) return fallbackLabel.trim();
    const bare = normalizeBareJid(targetJid);
    const connectedBare = normalizeBareJid(this.connectedJid);
    if (bare && connectedBare && bare === connectedBare) {
      const phone = canonicalizePhoneDigits(bare);
      const name = (this.sock?.user?.name ?? '').trim();
      return name ? `Chat Pribadi Sendiri · ${phone} · ${name}` : `Chat Pribadi Sendiri · ${phone}`;
    }
    if (bare && bare.endsWith('@g.us')) {
      const groupName = this.db.getConversationDisplayName(this.accountId, bare);
      return groupName ? `Grup · ${groupName}` : 'Grup WhatsApp';
    }
    return this.resolveAlertRecipientLabel(account, targetJid);
  }

  private recordForwardingHistory(input: {
    prefix: string;
    feature: ForwardingFeatureKey;
    sourceType: 'PRIVATE' | 'GROUP' | 'STATUS';
    sourceChatId: string;
    sourceMessageId: string;
    senderJid: string;
    destinationJid: string;
    destinationLabel: string | null;
    kind: MessageKind;
    status: 'SUCCESS' | 'PROCESSING' | 'FAILED' | 'BLOCKED_CONFIG' | 'SKIPPED_DUPLICATE';
    waMessageId?: string | null;
    error?: string | null;
  }): void {
    this.db.addAutoForwardLog({
      id: `${input.prefix}-${crypto.randomBytes(6).toString('hex')}`,
      accountId: this.accountId,
      sourceChatId: input.sourceChatId,
      sourceMessageId: input.sourceMessageId,
      senderJid: input.senderJid,
      destinationJid: input.destinationJid,
      kind: input.kind,
      status: input.status,
      error: input.error ?? null,
      feature: input.feature,
      sourceType: input.sourceType.toLowerCase() as 'private' | 'group' | 'status',
      destinationLabel: input.destinationLabel,
      waMessageId: input.waMessageId ?? null,
    });
  }

  private resolveAlertRecipientLabel(account: AccountRecord, targetJid: string | null): string {
    const connectedPhone = this.connectedJid
      ? canonicalizePhoneDigits(this.connectedJid.split(':')[0].split('@')[0])
      : account.phoneNumber
        ? canonicalizePhoneDigits(account.phoneNumber)
        : '';
    const connectedName = (this.sock?.user?.name ?? '').trim();
    const targetBare = normalizeBareJid(targetJid);
    const connectedBare = normalizeBareJid(this.connectedJid);

    if (!targetBare || (connectedBare && targetBare === connectedBare)) {
      const dbSelf = connectedBare ? this.db.resolveContactDisplayForAlert(this.accountId, connectedBare) : null;
      const cfgOwnerName =
        account.config.ownerName && account.config.ownerName.trim() !== 'Owner'
          ? account.config.ownerName.trim()
          : '';
      return formatAlertIdentity({
        phone: connectedPhone || dbSelf?.phone || null,
        jid: targetBare ?? connectedBare,
        name: connectedName || dbSelf?.name || cfgOwnerName || null,
      });
    }

    if (targetBare.endsWith('@g.us')) {
      const groupName = this.db.getConversationDisplayName(this.accountId, targetBare);
      return groupName || targetBare.split('@')[0];
    }

    const dbRecipient = this.db.resolveContactDisplayForAlert(this.accountId, targetBare);
    const cfgOwnerName =
      account.config.ownerName && account.config.ownerName.trim() !== 'Owner'
        ? account.config.ownerName.trim()
        : '';
    return formatAlertIdentity({
      phone: dbRecipient.phone || canonicalizePhoneDigits(targetBare),
      jid: targetBare,
      name: dbRecipient.name || cfgOwnerName || null,
    });
  }

  private resolveAlertSenderLabel(senderJid: string, fallbackName?: string | null): string {
    const info = this.db.resolveContactDisplayForAlert(this.accountId, senderJid);
    const cleanedFallback = (fallbackName ?? '').trim();
    return formatAlertIdentity({
      phone: info.phone,
      jid: senderJid,
      name: info.name || cleanedFallback || null,
    });
  }

  private resolveLocalMediaSendPayload(params: {
    dir: 'media' | 'statuses';
    localPath: string | null | undefined;
    kind: MessageKind;
    mimeType: string | null | undefined;
    fileName?: string | null;
  }): {
    kind: 'image' | 'video' | 'audio' | 'sticker' | 'document';
    buffer: Buffer;
    mimeType: string;
    fileName?: string;
    ptt?: boolean;
    gifPlayback?: boolean;
  } | null {
    if (!params.localPath) return null;
    try {
      const baseDir = params.dir === 'statuses' ? this.getStatusDir() : this.getMediaDir();
      const absPath = resolveSafeSubpath(baseDir, params.localPath);
      if (!fs.existsSync(absPath)) return null;
      const buffer = fs.readFileSync(absPath);
      if (!buffer || buffer.length === 0) return null;
      const mimeType = (params.mimeType || '').trim() || 'application/octet-stream';
      if (params.kind === 'IMAGE') {
        return { kind: 'image', buffer, mimeType };
      }
      if (params.kind === 'GIF') {
        return { kind: 'video', buffer, mimeType: mimeType.includes('video') ? mimeType : 'video/mp4', gifPlayback: true };
      }
      if (params.kind === 'VIDEO') {
        return { kind: 'video', buffer, mimeType };
      }
      if (params.kind === 'VOICE_NOTE') {
        return { kind: 'audio', buffer, mimeType, ptt: true };
      }
      if (params.kind === 'AUDIO') {
        return { kind: 'audio', buffer, mimeType, ptt: false };
      }
      if (params.kind === 'STICKER') {
        return { kind: 'sticker', buffer, mimeType: mimeType || 'image/webp' };
      }
      return {
        kind: 'document',
        buffer,
        mimeType,
        fileName: params.fileName || params.localPath,
      };
    } catch (err) {
      this.logger.warn(
        'WhatsAppRuntime',
        `Failed reading local ${params.dir} file for alert forwarding: ${sanitizeErrorMessage(err)}`,
        this.accountId
      );
      return null;
    }
  }

  private async sendAlertWithOptionalMedia(
    targetJid: string,
    alertParams: WaAgentAlertParams,
    mediaPayload: {
      kind: 'image' | 'video' | 'audio' | 'sticker' | 'document';
      buffer: Buffer;
      mimeType: string;
      fileName?: string;
      ptt?: boolean;
      gifPlayback?: boolean;
    } | null
  ): Promise<{ confirmed: boolean; messageId: string | null; error: string | null }> {
    const parts = splitWhatsAppAlertMessage(alertParams);
    let lastConfirmedId: string | null = null;

    if (!mediaPayload) {
      for (const part of parts) {
        const res = await this.sendTextWithAck(targetJid, part, undefined, { isAutomated: true });
        if (!res.ackConfirmed || !res.waMessageId) {
          return {
            confirmed: false,
            messageId: null,
            error: 'WhatsApp did not confirm alert delivery (missing message ID).',
          };
        }
        lastConfirmedId = res.waMessageId;
      }
      return { confirmed: Boolean(lastConfirmedId), messageId: lastConfirmedId, error: null };
    }

    const supportsCaption =
      mediaPayload.kind === 'image' ||
      mediaPayload.kind === 'video' ||
      mediaPayload.kind === 'document';
    const fitsInCaption = supportsCaption && parts.length === 1 && canFitAlertInMediaCaption(parts[0]);

    if (fitsInCaption) {
      const mediaRes = await this.sendMedia(targetJid, {
        ...mediaPayload,
        caption: parts[0],
      });
      return {
        confirmed: mediaRes.confirmed && Boolean(mediaRes.messageId),
        messageId: mediaRes.messageId,
        error: mediaRes.error ?? null,
      };
    }

    const mediaRes = await this.sendMedia(targetJid, {
      ...mediaPayload,
      caption: supportsCaption ? buildCompactMediaCaption(alertParams) : undefined,
    });
    if (!mediaRes.confirmed || !mediaRes.messageId) {
      return {
        confirmed: false,
        messageId: null,
        error: mediaRes.error ?? 'WhatsApp did not confirm media delivery (missing message ID).',
      };
    }
    lastConfirmedId = mediaRes.messageId;

    for (const part of parts) {
      const txtRes = await this.sendTextWithAck(targetJid, part, undefined, { isAutomated: true });
      if (!txtRes.ackConfirmed || !txtRes.waMessageId) {
        return {
          confirmed: false,
          messageId: null,
          error: 'Media sent but follow-up alert text was not confirmed by WhatsApp.',
        };
      }
      lastConfirmedId = txtRes.waMessageId;
    }

    return { confirmed: true, messageId: lastConfirmedId, error: null };
  }

  private isGenuineViewOnceMessage(
    remoteJid: string,
    targetId: string,
    quotedRaw?: unknown
  ): boolean {
    if (this.voCache.has(targetId)) return true;
    const cachedMsg = this.msgCache.get(remoteJid, targetId) ?? this.msgCache.find(targetId);
    if (cachedMsg?.message) {
      const u = unwrapMessageContent(cachedMsg.message);
      if (u.isViewOnce) return true;
    }
    if (quotedRaw) {
      const qu = unwrapMessageContent(quotedRaw);
      if (qu.isViewOnce) return true;
    }
    const stored = this.db.getMessageByWaId(this.accountId, remoteJid, targetId);
    if (stored?.isViewOnce) return true;
    return false;
  }

  private classifyDownloadError(err: unknown): {
    status: 'PAYLOAD_EXPIRED' | 'PAYLOAD_UNAVAILABLE' | 'DOWNLOAD_FAILED';
    reason: string;
  } {
    const reason = sanitizeErrorMessage(err);
    const lower = reason.toLowerCase();
    if (err instanceof MediaPayloadError) {
      return { status: 'PAYLOAD_UNAVAILABLE', reason };
    }
    if (
      /\b(404|410)\b/.test(lower) ||
      lower.includes('gone') ||
      lower.includes('expired') ||
      lower.includes('no longer available') ||
      lower.includes('not found on cdn')
    ) {
      return { status: 'PAYLOAD_EXPIRED', reason };
    }
    return { status: 'DOWNLOAD_FAILED', reason };
  }

  private getAuthDir(): string {
    const dir = resolveSafeSubpath(this.db.dataDir, 'accounts', this.accountId, 'auth');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private getMediaDir(): string {
    const dir = resolveSafeSubpath(this.db.dataDir, 'accounts', this.accountId, 'media');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private getAccount(): AccountRecord | null {
    return this.db.getAccount(this.accountId);
  }

  private emitSnapshot(): void {
    this.events.onSnapshot?.(this.getSnapshot());
  }

  private setState(next: ConnectionState, err?: string | null): void {
    this.state = next;
    if (err !== undefined) {
      this.lastError = err ? sanitizeErrorMessage(err) : null;
    }
    this.emitSnapshot();
  }

  private computeSessionHealth(hasAuthState: boolean): SessionHealth {
    if (this.state === 'CONNECTED') return 'healthy';
    if (this.state === 'AUTH_INVALID') return 'auth_invalid';
    if (this.state === 'RECOVERY_REQUIRED' || this.state === 'CRASH_LOCKED') return 'recovery_required';
    if (this.state === 'LOGGED_OUT' || !hasAuthState) return 'unlinked';
    if (
      this.state === 'RECONNECTING' ||
      this.state === 'WAITING_FOR_NETWORK' ||
      this.state === 'RECOVERING' ||
      this.state === 'DISCONNECTED'
    ) {
      return 'degraded';
    }
    return hasAuthState ? 'healthy' : 'unlinked';
  }

  private persistRuntimeMeta(patch: {
    desiredState?: DesiredRuntimeState;
    lastConnectedAt?: number | null;
    lastDisconnectReason?: string | null;
    retryCount?: number;
    recoveryHistory?: ReconnectHistoryEvent[];
  }): void {
    try {
      this.db.updateAccountRuntimeMeta(this.accountId, patch);
    } catch {
      // Non-fatal during shutdown/temp test teardown
    }
  }

  private pushReconnectEvent(ev: ReconnectHistoryEvent): void {
    this.reconnectHistory.unshift(ev);
    if (this.reconnectHistory.length > MAX_RECONNECT_HISTORY) {
      this.reconnectHistory.length = MAX_RECONNECT_HISTORY;
    }
    this.persistRuntimeMeta({ recoveryHistory: this.reconnectHistory });
  }

  setServiceState(next: HostServiceState): void {
    this.serviceState = next;
    this.emitSnapshot();
  }

  setNetworkState(next: NetworkState): void {
    const prev = this.networkState;
    this.networkState = next;

    if (next === 'offline') {
      if (this.desiredState === 'RUNNING' && !this.stopping) {
        this.clearReconnectTimer();
        this.crashTimestamps = [];
        if (this.state !== 'CONNECTED') {
          this.pushReconnectEvent({
            at: Date.now(),
            code: null,
            category: 'transient',
            reason: 'Network unavailable; pausing reconnect attempts until connectivity returns.',
            action: 'network_offline',
            delayMs: null,
          });
          this.setState('WAITING_FOR_NETWORK', 'Menunggu koneksi jaringan kembali...');
          return;
        }
      }
      this.emitSnapshot();
      return;
    }

    // Online / Wi-Fi / Cellular recovery or transport handoff
    const cameOnline = prev === 'offline' || (prev !== next && (prev === 'wifi' || prev === 'cellular'));
    const canRecover =
      this.desiredState === 'RUNNING' &&
      !this.stopping &&
      (this.state === 'WAITING_FOR_NETWORK' ||
        this.state === 'RECONNECTING' ||
        this.state === 'DISCONNECTED' ||
        this.state === 'CRASH_LOCKED');

    if (cameOnline && canRecover) {
      this.clearAllTimers();
      this.crashLoopLocked = false;
      this.crashCooldownUntil = null;
      this.crashTimestamps = [];
      this.reconnectAttempts = 0;
      this.persistRuntimeMeta({ retryCount: 0 });
      this.pushReconnectEvent({
        at: Date.now(),
        code: null,
        category: 'transient',
        reason: `Network transition (${prev} -> ${next}); auto-recovering WhatsApp socket.`,
        action: 'network_recovered',
        delayMs: 0,
      });
      this.setState('RECOVERING', `Jaringan kembali (${next}). Menghubungkan ulang otomatis...`);
      const oldSock = this.sock;
      this.sock = null;
      this.socketGeneration += 1;
      this.startInFlight = null;
      this.clearStaleChannelFollowLock('network_recovery');
      this.cleanupSocket(oldSock);
      void this.start({ resetCrashLock: true, persistDesired: false });
      return;
    }

    this.emitSnapshot();
  }

  getSnapshot(): AccountRuntimeSnapshot {
    const account = this.getAccount();
    const hasAuthState = account?.hasAuthState ?? false;
    const uptimeSeconds = this.connectedAt ? Math.max(0, Math.floor((Date.now() - this.connectedAt) / 1000)) : 0;
    return {
      accountId: this.accountId,
      label: account?.label ?? this.accountId,
      phoneNumber: account?.phoneNumber ?? null,
      desiredState: this.desiredState,
      state: this.state,
      sessionHealth: this.computeSessionHealth(hasAuthState),
      networkState: this.networkState,
      serviceState: this.serviceState,
      connectedJid: this.connectedJid,
      qrDataUrl: this.qrDataUrl,
      qrRaw: this.qrRaw,
      pairingCode: this.pairingCode,
      lastError: this.lastError,
      lastDisconnectCode: this.lastDisconnectCode,
      lastDisconnectReason: this.lastDisconnectReason,
      lastDisconnectCategory: this.lastDisconnectCategory,
      reconnectAttempts: this.reconnectAttempts,
      totalReconnects: this.totalReconnects,
      nextReconnectAt: this.nextReconnectAt,
      crashLoopLocked: this.crashLoopLocked,
      crashCooldownUntil: this.crashCooldownUntil,
      startedAt: this.startedAt,
      connectedAt: this.connectedAt,
      lastConnectedAt: this.lastConnectedAt,
      uptimeSeconds,
      messagesReceived: this.messagesReceived,
      messagesSent: this.messagesSent,
      commandsExecuted: this.commandsExecuted,
      receiptsSent: this.receiptsSent,
      readReceiptPolicy: 'never',
      hasAuthState,
      hasCustomGeminiKey: account?.hasCustomGeminiKey ?? false,
      browserIdentity: this.currentBrowserIsDesktop ? 'desktop-pairing' : 'android-viewonce',
      viewOnceCacheCount: this.voCache.size(),
      msgCacheCount: this.msgCache.size(),
      reconnectHistory: this.reconnectHistory.slice(0, MAX_RECONNECT_HISTORY),
    };
  }

  private checkCrashLoop(statusCode?: number | null, category: DisconnectCategory = 'unknown', reason = 'Rapid disconnect'): boolean {
    const now = Date.now();
    this.crashTimestamps = this.crashTimestamps.filter((t) => now - t < CRASH_WINDOW_MS);
    this.crashTimestamps.push(now);
    if (this.crashTimestamps.length >= CRASH_THRESHOLD) {
      this.crashLoopLocked = true;
      this.crashCooldownUntil = now + CRASH_COOLDOWN_MS;
      this.nextReconnectAt = this.crashCooldownUntil;
      this.pushReconnectEvent({
        at: now,
        code: statusCode ?? null,
        category,
        reason: sanitizeErrorMessage(reason),
        action: 'crash_locked',
        delayMs: CRASH_COOLDOWN_MS,
      });
      this.setState(
        'CRASH_LOCKED',
        `Crash-loop guard paused reconnects for ${Math.round(CRASH_COOLDOWN_MS / 1000)}s after ${CRASH_THRESHOLD} rapid disconnects.`
      );
      this.logger.warn(
        'WhatsAppRuntime',
        `Crash-loop guard activated; auto-recovery cooldown scheduled in ${Math.round(CRASH_COOLDOWN_MS / 1000)}s.`,
        this.accountId
      );
      this.clearCrashRecoveryTimer();
      this.crashRecoveryTimer = setTimeout(() => {
        if (this.stopping || !this.crashLoopLocked) return;
        this.crashLoopLocked = false;
        this.crashCooldownUntil = null;
        this.crashTimestamps = [];
        this.pushReconnectEvent({
          at: Date.now(),
          code: null,
          category: 'transient',
          reason: 'Crash-loop cooldown elapsed',
          action: 'crash_cooldown_reset',
          delayMs: null,
        });
        this.logger.wa('WhatsAppRuntime', 'Crash-loop cooldown elapsed; attempting clean recovery.', this.accountId);
        void this.start();
      }, CRASH_COOLDOWN_MS);
      this.crashRecoveryTimer.unref?.();
      return true;
    }
    return false;
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.nextReconnectAt = null;
  }

  private clearCrashRecoveryTimer(): void {
    if (this.crashRecoveryTimer) {
      clearTimeout(this.crashRecoveryTimer);
      this.crashRecoveryTimer = null;
    }
  }

  private clearPairingRestartTimer(): void {
    if (this.pairingRestartTimer) {
      clearTimeout(this.pairingRestartTimer);
      this.pairingRestartTimer = null;
    }
  }

  private clearChannelFollowRetryTimer(): void {
    if (this.channelFollowRetryTimer) {
      clearTimeout(this.channelFollowRetryTimer);
      this.channelFollowRetryTimer = null;
    }
  }

  private clearStaleChannelFollowLock(reason: string): void {
    if (!this.channelFollowInFlight) return;
    const stale = this.channelFollowInFlight;
    this.channelFollowInFlight = null;
    this.appendChannelAudit([
      {
        at: Date.now(),
        accountId: this.accountId,
        event: 'stale_lock_cleared',
        trigger: stale.trigger,
        channelJid: 'lifecycle',
        status: 'UNKNOWN',
        integrityStatus: this.lastChannelIntegrity?.statusLabel,
        schedulerDecision: 'RESET',
        viewerRole: null,
        attempts: 0,
        errorCategory: 'account_state',
        message: `Cleared stale Auto Follow lock (${stale.jobId}, gen=${stale.generation}) due to ${reason}.`,
      },
    ]);
  }

  private resetChannelLifecycleForLogout(reason: string): void {
    this.hasOpenedInProcess = false;
    this.startupNotifiedInSession = false;
    this.channelFollowSessionRetries = 0;
    this.channelRunSummary = null;
    this.clearChannelFollowRetryTimer();
    this.clearStaleChannelFollowLock(reason);
    let resetCount = 0;
    try {
      resetCount = this.db.resetChannelFollowStatesForRepairing(
        this.accountId,
        `Session logged out (${reason}); awaiting fresh verification after re-pairing.`
      );
    } catch {
      // Non-destructive best effort; keep account & archive untouched.
    }
    this.appendChannelAudit([
      {
        at: Date.now(),
        accountId: this.accountId,
        event: 'logout_reset',
        trigger: 'first_pairing',
        channelJid: 'lifecycle',
        status: 'UNKNOWN',
        integrityStatus: this.lastChannelIntegrity?.statusLabel,
        schedulerDecision: 'RESET',
        viewerRole: null,
        attempts: 0,
        errorCategory: 'account_state',
        message: `Auto Follow lifecycle reset on logout (${reason}); ${resetCount} cached state row(s) marked pending for fresh verification upon re-pairing.`,
      },
    ]);
  }

  private clearAllTimers(): void {
    this.clearReconnectTimer();
    this.clearCrashRecoveryTimer();
    this.clearPairingRestartTimer();
    this.clearChannelFollowRetryTimer();
  }

  private cleanupSocket(sock: WASocket | null, logout = false): void {
    if (!sock) return;
    try {
      const evAny = sock.ev as unknown as {
        removeAllListeners?: (event: string) => void;
      };
      if (typeof evAny?.removeAllListeners === 'function') {
        for (const evName of [
          'groups.update',
          'group-participants.update',
          'creds.update',
          'connection.update',
          'messages.upsert',
          'messages.update',
          'call',
          'messaging-history.set',
          'contacts.upsert',
          'contacts.update',
          'chats.upsert',
          'chats.update',
        ]) {
          evAny.removeAllListeners(evName);
        }
      }
    } catch {
      // ignore listener teardown errors
    }
    if (!logout) {
      try {
        sock.end(undefined);
      } catch {
        // ignore socket close errors
      }
    }
  }

  /**
   * Exposed for automated connection state machine / failure recovery tests only.
   */
  async handleConnectionUpdateForTesting(update: {
    connection?: string;
    lastDisconnect?: { error?: { output?: { statusCode?: number }; message?: string } };
    qr?: string;
  }): Promise<void> {
    await this.handleConnectionUpdate(update, this.sock);
  }

  async start(opts?: { resetCrashLock?: boolean; persistDesired?: boolean; reason?: 'auto_resume' }): Promise<void> {
    // Fail-closed cryptographic verification of the official 9-channel manifest BEFORE opening any socket.
    // Sessions, database, media, and archives are preserved untouched in diagnostic mode if integrity fails.
    const integrity = verifyChannelIntegrity(this.channelIntegrityOptions);
    this.lastChannelIntegrity = integrity;
    if (!integrity.ok) {
      const msg = `${integrity.code}: ${integrity.reason}`;
      this.logger.error('WhatsAppRuntime', `Runtime start blocked (${msg})`, this.accountId);
      this.appendChannelAudit([
        {
          at: Date.now(),
          accountId: this.accountId,
          trigger: 'manual_action',
          channelJid: 'integrity-manifest',
          status: 'BLOCKED_INTEGRITY',
          viewerRole: null,
          attempts: 0,
          errorCategory: 'protocol',
          message: msg,
        },
      ]);
      this.setState('RECOVERY_REQUIRED', msg);
      return;
    }

    if (opts?.persistDesired !== false) {
      this.desiredState = 'RUNNING';
      this.persistRuntimeMeta({ desiredState: 'RUNNING' });
    }
    if (opts?.resetCrashLock) {
      this.crashLoopLocked = false;
      this.crashCooldownUntil = null;
      this.crashTimestamps = [];
      this.reconnectAttempts = 0;
      this.persistRuntimeMeta({ retryCount: 0 });
      this.clearCrashRecoveryTimer();
    }
    if (this.crashLoopLocked) {
      this.logger.warn('WhatsAppRuntime', 'Account is crash-locked; wait for cooldown or pass reset.', this.accountId);
      return;
    }
    if (this.networkState === 'offline') {
      this.stopping = false;
      this.clearReconnectTimer();
      this.setState('WAITING_FOR_NETWORK', 'Menunggu koneksi jaringan sebelum menghubungkan WhatsApp...');
      return;
    }
    if (this.sock) {
      return;
    }
    // Prevent duplicate concurrent socket creation during async auth/version fetch
    if (this.startInFlight) {
      return this.startInFlight;
    }

    const gen = ++this.socketGeneration;
    this.stopping = false;
    this.clearReconnectTimer();
    this.startedAt = this.startedAt ?? Date.now();
    if (opts?.reason === 'auto_resume') {
      this.pushReconnectEvent({
        at: Date.now(),
        code: null,
        category: 'restart_required',
        reason: 'Auto-resumed persisted RUNNING desiredState on runtime startup.',
        action: 'auto_resume',
        delayMs: 0,
      });
      this.setState('RECOVERING', null);
    } else {
      this.setState('INITIALIZING', null);
    }

    const run = async (): Promise<void> => {
      try {
        const authDir = this.getAuthDir();
        const { state, saveCreds } = await useMultiFileAuthState(authDir);
        if (this.stopping || gen !== this.socketGeneration) return;

        let version: [number, number, number] | undefined;
        try {
          const fetched = await fetchLatestBaileysVersion();
          version = fetched.version;
        } catch {
          this.logger.warn(
            'WhatsAppRuntime',
            'Could not fetch latest WhatsApp Web version; using bundled Baileys default.',
            this.accountId
          );
        }
        if (this.stopping || gen !== this.socketGeneration) return;

        // Match upstream browser identity behavior:
        // - Default ['Chrome', 'Android', ''] so WhatsApp delivers view-once payloads.
        // - Pairing-code registration requires a desktop identity; once linked ('open'),
        //   the runtime automatically restarts once with the Android identity.
        this.currentBrowserIsDesktop = this.forceDesktopForPairing && !state.creds.registered;
        const browserTuple: [string, string, string] = this.currentBrowserIsDesktop
          ? Browsers.ubuntu('Chrome')
          : ['Chrome', 'Android', ''];

        const sock = makeWASocket({
          version,
          auth: state,
          logger: this.silentLogger as never,
          printQRInTerminal: false,
          browser: browserTuple,
          syncFullHistory: true,
          markOnlineOnConnect: false,
          getMessage: async (key) => {
            const cached = this.msgCache.get(key.remoteJid, key.id) ?? this.msgCache.find(key.id);
            return cached?.message ?? undefined;
          },
          cachedGroupMetadata: async (jid) => {
            const hit = this.groupMetaCache.get(jid);
            if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.meta;
            return undefined;
          },
        });

        // Double-check generation after synchronous socket creation
        if (this.stopping || gen !== this.socketGeneration) {
          this.cleanupSocket(sock);
          return;
        }

        this.sock = sock;

        sock.ev.on('groups.update', (list) => {
          if (this.sock !== sock) return;
          for (const g of list) {
            if (g.id) {
              this.groupMetaCache.delete(g.id);
              this.db.invalidateAvatarCache(this.accountId, g.id);
            }
          }
        });

        sock.ev.on('group-participants.update', (ev) => {
          if (this.sock !== sock) return;
          if (ev.id) this.groupMetaCache.delete(ev.id);
        });

        sock.ev.on('creds.update', async () => {
          if (this.sock !== sock) return;
          try {
            await saveCreds();
            this.emitSnapshot();
          } catch (err) {
            this.logger.error('WhatsAppRuntime', `Failed saving credentials: ${sanitizeErrorMessage(err)}`, this.accountId);
          }
        });

        sock.ev.on('connection.update', (update) => {
          if (this.sock !== sock) return;
          void this.handleConnectionUpdate(update, sock);
        });

        sock.ev.on('messages.upsert', (payload) => {
          if (this.sock !== sock) return;
          void this.handleMessagesUpsert(payload);
        });

        sock.ev.on('messages.update', (updates) => {
          if (this.sock !== sock) return;
          void this.handleMessagesUpdate(updates);
        });

        sock.ev.on('call', (calls) => {
          if (this.sock !== sock) return;
          void this.handleIncomingCalls(calls);
        });

        sock.ev.on('messaging-history.set', (data) => {
          if (this.sock !== sock) return;
          void this.handleMessagingHistorySet(data as {
            chats?: Array<{ id?: string; name?: string | null; conversationTimestamp?: number | bigint | null }>;
            contacts?: Array<{ id?: string; lid?: string | null; name?: string | null; notify?: string | null; verifiedName?: string | null }>;
            messages?: WAMessage[];
            isLatest?: boolean;
          });
        });

        sock.ev.on('contacts.upsert', (contacts) => {
          if (this.sock !== sock) return;
          this.handleContactsSync(contacts as Array<{ id?: string; lid?: string | null; name?: string | null; notify?: string | null; verifiedName?: string | null }>);
        });

        sock.ev.on('contacts.update', (contacts) => {
          if (this.sock !== sock) return;
          this.handleContactsSync(contacts as Array<{ id?: string; lid?: string | null; name?: string | null; notify?: string | null; verifiedName?: string | null }>);
        });

        sock.ev.on('chats.upsert', (chats) => {
          if (this.sock !== sock) return;
          this.handleChatsSync(chats as Array<{ id?: string; name?: string | null; subject?: string | null; conversationTimestamp?: number | bigint | null }>);
        });

        sock.ev.on('chats.update', (chats) => {
          if (this.sock !== sock) return;
          this.handleChatsSync(chats as Array<{ id?: string; name?: string | null; subject?: string | null; conversationTimestamp?: number | bigint | null }>);
        });

        this.logger.wa(
          'WhatsAppRuntime',
          `Baileys socket initialized (identity: ${this.currentBrowserIsDesktop ? 'desktop-pairing' : 'android-viewonce'}).`,
          this.accountId
        );
      } catch (err) {
        const msg = sanitizeErrorMessage(err);
        this.logger.error('WhatsAppRuntime', `Failed to start Baileys socket: ${msg}`, this.accountId);
        this.sock = null;
        if (this.stopping || gen !== this.socketGeneration) return;
        if (!this.checkCrashLoop(null, 'transient', msg)) {
          const delay = computeReconnectDelayMs(this.reconnectAttempts);
          this.reconnectAttempts += 1;
          this.totalReconnects += 1;
          this.clearReconnectTimer();
          this.nextReconnectAt = Date.now() + delay;
          this.pushReconnectEvent({
            at: Date.now(),
            code: null,
            category: 'transient',
            reason: msg,
            action: 'reconnect',
            delayMs: delay,
          });
          this.setState('RECONNECTING', `Init failed: ${msg}. Retrying in ${Math.round(delay / 1000)}s...`);
          this.reconnectTimer = setTimeout(() => {
            void this.start();
          }, delay);
          this.reconnectTimer.unref?.();
        }
      } finally {
        if (gen === this.socketGeneration || this.startInFlight === runPromise) {
          this.startInFlight = null;
        }
      }
    };

    const runPromise = run();
    this.startInFlight = runPromise;
    return runPromise;
  }

  async stop(): Promise<void> {
    this.desiredState = 'STOPPED';
    this.persistRuntimeMeta({ desiredState: 'STOPPED', retryCount: 0 });
    this.stopping = true;
    this.socketGeneration += 1;
    this.startInFlight = null;
    this.clearAllTimers();
    this.clearStaleChannelFollowLock('explicit_stop');
    const sock = this.sock;
    this.sock = null;
    this.qrDataUrl = null;
    this.qrRaw = null;
    this.pairingCode = null;
    this.connectedAt = null;
    this.startupNotifiedInSession = false;
    this.cleanupSocket(sock);
    this.viewOnceInFlight.clear();
    this.messageReady.clear();
    this.msgCache.flush();
    this.pushReconnectEvent({
      at: Date.now(),
      code: null,
      category: 'unknown',
      reason: 'Stopped explicitly by user; auto-recovery and boot auto-start disabled.',
      action: 'explicit_stop',
      delayMs: null,
    });
    this.setState('STOPPED', null);
    this.logger.wa('WhatsAppRuntime', 'Account runtime stopped explicitly (desiredState=STOPPED).', this.accountId);
  }

  /**
   * Stops active socket & timers during graceful process/server restart
   * WITHOUT clearing desiredState so autoResumeDesiredAccounts() restores it cleanly.
   */
  async suspendForShutdown(): Promise<void> {
    this.stopping = true;
    this.socketGeneration += 1;
    this.startInFlight = null;
    this.clearAllTimers();
    this.clearStaleChannelFollowLock('suspend_for_shutdown');
    const sock = this.sock;
    this.sock = null;
    this.qrDataUrl = null;
    this.qrRaw = null;
    this.pairingCode = null;
    this.connectedAt = null;
    this.cleanupSocket(sock);
    this.viewOnceInFlight.clear();
    this.messageReady.clear();
    this.msgCache.flush();
    this.setState('STOPPED', null);
  }

  async restart(): Promise<void> {
    const keepDesired = this.desiredState;
    await this.suspendForShutdown();
    await this.start({ resetCrashLock: true, persistDesired: keepDesired === 'RUNNING' });
  }

  async reconnect(force = false): Promise<void> {
    if ((this.state === 'LOGGED_OUT' || this.state === 'AUTH_INVALID') && !force) {
      throw new Error(`Account is in ${this.state} state. Re-pair device or pass force=true.`);
    }
    this.clearAllTimers();
    this.crashLoopLocked = false;
    this.crashCooldownUntil = null;
    this.crashTimestamps = [];
    this.reconnectAttempts = 0;
    const oldSock = this.sock;
    this.sock = null;
    this.socketGeneration += 1;
    this.startInFlight = null;
    this.clearStaleChannelFollowLock('manual_reconnect');
    this.cleanupSocket(oldSock);
    await this.start({ resetCrashLock: true });
  }

  async testConnection(): Promise<{
    ok: boolean;
    state: ConnectionState;
    sessionHealth: SessionHealth;
    hasAuthState: boolean;
    liveWhatsAppConnected: boolean;
    latencyMs: number;
    detail: string;
    cacheStats: { viewOnceCount: number; msgCacheCount: number };
  }> {
    const started = Date.now();
    const account = this.getAccount();
    const hasAuthState = account?.hasAuthState ?? false;
    const cacheStats = {
      viewOnceCount: this.voCache.size(),
      msgCacheCount: this.msgCache.size(),
    };
    const live = this.state === 'CONNECTED' && Boolean(this.sock);
    if (live && this.sock?.sendPresenceUpdate) {
      try {
        await this.sock.sendPresenceUpdate('unavailable');
        return {
          ok: true,
          state: this.state,
          sessionHealth: 'healthy',
          hasAuthState,
          liveWhatsAppConnected: true,
          latencyMs: Date.now() - started,
          detail: `Connected to WhatsApp as ${this.connectedJid ?? 'linked device'}.`,
          cacheStats,
        };
      } catch (err) {
        return {
          ok: false,
          state: this.state,
          sessionHealth: 'degraded',
          hasAuthState,
          liveWhatsAppConnected: false,
          latencyMs: Date.now() - started,
          detail: `Socket check failed: ${sanitizeErrorMessage(err)}`,
          cacheStats,
        };
      }
    }
    return {
      ok: false,
      state: this.state,
      sessionHealth: this.computeSessionHealth(hasAuthState),
      hasAuthState,
      liveWhatsAppConnected: false,
      latencyMs: Date.now() - started,
      detail: hasAuthState
        ? `Session credentials exist on disk, but live socket is currently ${this.state}.`
        : 'No WhatsApp session linked yet. Scan QR or request a pairing code to connect.',
      cacheStats,
    };
  }

  async logoutAndClearAuth(): Promise<void> {
    this.desiredState = 'STOPPED';
    this.persistRuntimeMeta({ desiredState: 'STOPPED', retryCount: 0, lastDisconnectReason: 'Logged out by user' });
    this.stopping = true;
    this.socketGeneration += 1;
    this.cacheGeneration += 1;
    this.startInFlight = null;
    this.clearAllTimers();
    const sock = this.sock;
    this.sock = null;
    if (sock) {
      try {
        await sock.logout();
      } catch {
        this.cleanupSocket(sock);
      } finally {
        this.cleanupSocket(sock, true);
      }
    }
    const authDir = this.getAuthDir();
    try {
      fs.rmSync(authDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    this.connectedJid = null;
    this.connectedAt = null;
    this.resetChannelLifecycleForLogout('local_logout');
    this.qrDataUrl = null;
    this.qrRaw = null;
    this.pairingCode = null;
    this.crashLoopLocked = false;
    this.crashCooldownUntil = null;
    this.reconnectAttempts = 0;
    this.voCache.clear();
    this.msgCache.clear();
    this.sentTracker.clear();
    this.viewOnceStates.clear();
    this.viewOnceInFlight.clear();
    this.viewOnceDeliveryStates.clear();
    this.viewOnceDelivered.clear();
    this.viewOnceSendInFlight.clear();
    this.messageReady.clear();
    this.cachedStatuses.clear();
    this.groupMetaCache.clear();
    this.db.updateAccount(this.accountId, { phoneNumber: null });
    this.setState('LOGGED_OUT', null);
    this.logger.wa('WhatsAppRuntime', 'Logged out and cleared local session credentials.', this.accountId);
  }

  async requestPairingCode(phoneRaw: string): Promise<string> {
    const digits = normalizeDigits(phoneRaw);
    if (digits.length < 7 || digits.length > 15) {
      throw new Error('Enter a valid international phone number (digits only, 7-15 digits).');
    }
    if (!this.sock) {
      this.forceDesktopForPairing = true;
      await this.start({ resetCrashLock: true });
      // Wait briefly for socket initialization
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
    if (!this.sock) {
      throw new Error('WhatsApp socket failed to initialize. Check network connectivity and retry.');
    }
    if (this.state === 'CONNECTED') {
      throw new Error('Account is already connected to WhatsApp.');
    }
    const code = await this.sock.requestPairingCode(digits);
    const formatted = code.match(/.{1,4}/g)?.join('-') ?? code;
    this.pairingCode = formatted;
    this.setState('AWAITING_PAIRING_CODE', null);
    this.logger.wa('WhatsAppRuntime', 'Pairing code issued (value redacted).', this.accountId);
    return formatted;
  }

  private async handleConnectionUpdate(
    update: {
      connection?: string;
      lastDisconnect?: { error?: { output?: { statusCode?: number }; message?: string } };
      qr?: string;
    },
    sourceSock: WASocket | null
  ): Promise<void> {
    if (sourceSock && this.sock !== sourceSock) return;

    if (update.qr) {
      try {
        const qrDataUrl = await QRCode.toDataURL(update.qr, { width: 320, margin: 1 });
        if (sourceSock && this.sock !== sourceSock) return;
        this.qrRaw = update.qr;
        this.qrDataUrl = qrDataUrl;
        this.setState('AWAITING_QR', null);
        this.appendChannelAudit([
          {
            at: Date.now(),
            accountId: this.accountId,
            event: 'qr_pairing_awaiting',
            trigger: 'first_pairing',
            channelJid: 'lifecycle',
            status: 'UNKNOWN',
            integrityStatus: this.lastChannelIntegrity?.statusLabel,
            schedulerDecision: 'SKIP',
            viewerRole: null,
            attempts: 0,
            errorCategory: null,
            message: 'QR code generated; Auto Follow waiting for pairing completion and connection open.',
          },
        ]);
        this.logger.wa('WhatsAppRuntime', 'New QR code generated for pairing.', this.accountId);
      } catch (err) {
        this.logger.error('WhatsAppRuntime', `QR render failed: ${sanitizeErrorMessage(err)}`, this.accountId);
      }
    }

    if (update.connection === 'connecting') {
      this.setState('CONNECTING', null);
      return;
    }

    if (update.connection === 'open') {
      this.clearReconnectTimer();
      this.clearCrashRecoveryTimer();
      this.reconnectAttempts = 0;
      this.crashTimestamps = [];
      this.crashLoopLocked = false;
      this.crashCooldownUntil = null;
      this.qrDataUrl = null;
      this.qrRaw = null;
      this.pairingCode = null;
      const now = Date.now();
      this.connectedAt = now;
      this.lastConnectedAt = now;
      this.lastDisconnectReason = null;
      this.persistRuntimeMeta({ lastConnectedAt: now, lastDisconnectReason: null, retryCount: 0 });
      const jid = this.sock?.user?.id ?? null;
      this.connectedJid = jid;
      const phone = jid ? normalizeDigits(jid.split(':')[0].split('@')[0]) : null;
      if (phone) {
        this.db.updateAccount(this.accountId, { phoneNumber: phone });
      }
      this.setState('CONNECTED', null);
      this.logger.wa('WhatsAppRuntime', 'WhatsApp Web session connected.', this.accountId);

      // Auto-switch from desktop pairing identity to Android identity once linked so view-once works.
      if (this.currentBrowserIsDesktop && this.sock?.authState?.creds?.registered) {
        this.currentBrowserIsDesktop = false;
        this.forceDesktopForPairing = false;
        this.appendChannelAudit([
          {
            at: Date.now(),
            accountId: this.accountId,
            event: 'pairing_identity_restart_deferred',
            trigger: this.hasOpenedInProcess ? 'reconnect' : 'first_pairing',
            channelJid: 'lifecycle',
            status: 'UNKNOWN',
            integrityStatus: this.lastChannelIntegrity?.statusLabel,
            schedulerDecision: 'DEFERRED',
            viewerRole: null,
            attempts: 0,
            errorCategory: null,
            message: 'Linked via pairing code; Auto Follow deferred until 3s restart with Android identity completes.',
          },
        ]);
        this.logger.wa(
          'WhatsAppRuntime',
          'Linked via pairing code — restarting once with Android identity for view-once delivery.',
          this.accountId
        );
        this.clearPairingRestartTimer();
        this.pairingRestartTimer = setTimeout(() => {
          if (this.stopping || this.desiredState === 'STOPPED') {
            this.appendChannelAudit([
              {
                at: Date.now(),
                accountId: this.accountId,
                event: 'pairing_identity_restart_cancelled',
                trigger: this.hasOpenedInProcess ? 'reconnect' : 'first_pairing',
                channelJid: 'lifecycle',
                status: 'UNKNOWN',
                integrityStatus: this.lastChannelIntegrity?.statusLabel,
                schedulerDecision: 'ABORT',
                viewerRole: null,
                attempts: 0,
                errorCategory: 'account_state',
                message: 'Deferred Android-identity restart cancelled because runtime is stopped.',
              },
            ]);
            return;
          }
          void this.restart();
        }, 3000);
        this.pairingRestartTimer.unref?.();
        return;
      }

      // Apply optional read-receipt privacy hardening (only 'none' is permitted)
      const account = this.getAccount();
      if (account && account.config.readReceiptsPrivacySync === 'none') {
        await this.syncReadReceiptsPrivacy('none').catch(() => undefined);
      }

      // Fail-closed cryptographic verification before startup notifications & automatic channel reconciliation.
      const openIntegrity = verifyChannelIntegrity(this.channelIntegrityOptions);
      this.lastChannelIntegrity = openIntegrity;
      const openTrigger: AutoFollowTrigger = this.hasOpenedInProcess ? 'reconnect' : 'first_pairing';
      if (!openIntegrity.ok) {
        const msg = sanitizeErrorMessage(`${openIntegrity.code}: ${openIntegrity.reason}`);
        this.logger.error(
          'WhatsAppRuntime',
          `Automation & Auto Follow blocked on connection open (${msg}). Session and archives preserved.`,
          this.accountId
        );
        this.appendChannelAudit([
          {
            at: Date.now(),
            accountId: this.accountId,
            event: 'integrity_blocked',
            trigger: openTrigger,
            channelJid: 'integrity-manifest',
            status: 'BLOCKED_INTEGRITY',
            integrityStatus: openIntegrity.statusLabel,
            schedulerDecision: 'BLOCKED',
            viewerRole: null,
            attempts: 0,
            errorCategory: 'protocol',
            message: msg,
          },
        ]);
        this.setState('CONNECTED', msg);
        return;
      }

      // Send optional startup notification once per runtime start session (avoid spamming on transient reconnects)
      if (
        account &&
        account.config.startupMessage &&
        this.connectedAt !== null &&
        !this.startupNotifiedInSession
      ) {
        this.startupNotifiedInSession = true;
        const dest = this.getOwnerDestination(account);
        // Safety: Never send startup notifications to placeholder/unverified numbers or fallback implicitly
        if (dest.status !== 'READY' || !dest.jid) {
          this.logger.warn(
            'WhatsAppRuntime',
            `Startup notification skipped (${dest.error ?? 'BLOCKED_CONFIG'}).`,
            this.accountId
          );
        } else {
          const msgText =
            `WA AGENT aktif & terhubung.\n` +
            `Akun: ${account.label}\n` +
            `Mode: ${account.config.mode === 'private' ? 'Private (Owner & Developer)' : 'Public'}\n` +
            `Prefix: ${account.config.prefix}`;
          const delivery = await this.sendTextWithAck(dest.jid, msgText, undefined, { isAutomated: true }).catch(
            (err) => {
              this.logger.warn(
                'WhatsAppRuntime',
                `Startup notification failed: ${sanitizeErrorMessage(err)}`,
                this.accountId
              );
              return null;
            }
          );
          if (delivery && !delivery.ackConfirmed) {
            this.logger.warn(
              'WhatsAppRuntime',
              `Startup notification unacknowledged for ${dest.jid} (missing WhatsApp message ID).`,
              this.accountId
            );
          }
        }
      }

      // Automatic official 9-channel reconciliation on first pairing and every reconnect.
      // Runs non-blocking behind a generation-bound per-account lock so concurrent reconnects never duplicate follows
      // and stale locks from dead sockets never block a fresh reconnect/re-pair.
      this.hasOpenedInProcess = true;
      this.channelFollowSessionRetries = 0;
      this.clearChannelFollowRetryTimer();
      this.appendChannelAudit([
        {
          at: Date.now(),
          accountId: this.accountId,
          event: openTrigger === 'first_pairing' ? 'first_pairing_open' : 'reconnect_open',
          trigger: openTrigger,
          channelJid: 'lifecycle',
          status: 'FOLLOWING',
          integrityStatus: openIntegrity.statusLabel,
          schedulerDecision: 'RUN',
          viewerRole: null,
          attempts: 0,
          errorCategory: null,
          message: `Connection open (${openTrigger}); scheduling Auto Follow reconciliation (integrity=${openIntegrity.statusLabel}).`,
        },
      ]);
      void this.reconcileOfficialChannelFollows({ trigger: openTrigger }).catch((err) => {
        this.logger.warn(
          'WhatsAppRuntime',
          `Auto Follow reconciliation error (${openTrigger}): ${sanitizeErrorMessage(err)}`,
          this.accountId
        );
      });
      return;
    }

    if (update.connection === 'close') {
      const closingSock = this.sock;
      this.sock = null;
      this.cleanupSocket(closingSock);
      this.connectedAt = null;
      this.qrDataUrl = null;
      this.qrRaw = null;

      const statusCode = update.lastDisconnect?.error?.output?.statusCode;
      const rawReason = update.lastDisconnect?.error?.message ?? 'Connection closed';
      const sanitizedReason = sanitizeErrorMessage(rawReason);
      const { category, label } = classifyDisconnectReason(statusCode, rawReason);
      const now = Date.now();

      this.lastDisconnectCode = statusCode ?? null;
      this.lastDisconnectReason = sanitizedReason;
      this.lastDisconnectCategory = category;
      this.persistRuntimeMeta({ lastDisconnectReason: sanitizedReason });

      if (this.stopping || this.desiredState === 'STOPPED') {
        this.setState('STOPPED', null);
        return;
      }

      if (this.networkState === 'offline') {
        this.clearReconnectTimer();
        this.crashTimestamps = [];
        this.pushReconnectEvent({
          at: now,
          code: statusCode ?? null,
          category: 'transient',
          reason: sanitizedReason,
          action: 'network_offline',
          delayMs: null,
        });
        this.setState('WAITING_FOR_NETWORK', 'Koneksi terputus karena jaringan offline. Akan otomatis terhubung saat online.');
        return;
      }

      if (category === 'logged_out') {
        this.connectedJid = null;
        this.clearAllTimers();
        this.resetChannelLifecycleForLogout('remote_logged_out');
        this.pushReconnectEvent({
          at: now,
          code: statusCode ?? null,
          category,
          reason: sanitizedReason,
          action: 'stop_logged_out',
          delayMs: null,
        });
        this.setState('LOGGED_OUT', label);
        this.logger.wa('WhatsAppRuntime', 'WhatsApp session logged out remotely.', this.accountId);
        return;
      }

      if (category === 'auth_invalid') {
        this.clearAllTimers();
        this.pushReconnectEvent({
          at: now,
          code: statusCode ?? null,
          category,
          reason: sanitizedReason,
          action: 'stop_auth_invalid',
          delayMs: null,
        });
        this.setState('AUTH_INVALID', label);
        this.logger.warn('WhatsAppRuntime', label, this.accountId);
        return;
      }

      if (category === 'connection_replaced') {
        this.clearAllTimers();
        this.pushReconnectEvent({
          at: now,
          code: statusCode ?? null,
          category,
          reason: sanitizedReason,
          action: 'stop_replaced',
          delayMs: null,
        });
        this.setState('RECOVERY_REQUIRED', label);
        this.logger.warn('WhatsAppRuntime', label, this.accountId);
        return;
      }

      if (category === 'restart_required') {
        const delay = 1_000;
        this.clearReconnectTimer();
        this.nextReconnectAt = now + delay;
        this.totalReconnects += 1;
        this.pushReconnectEvent({
          at: now,
          code: statusCode ?? null,
          category,
          reason: sanitizedReason,
          action: 'restart_immediate',
          delayMs: delay,
        });
        this.setState('RECONNECTING', label);
        this.logger.wa('WhatsAppRuntime', 'Restart requested by WhatsApp; reconnecting cleanly in 1s.', this.accountId);
        this.reconnectTimer = setTimeout(() => {
          if (this.stopping || this.desiredState === 'STOPPED') return;
          void this.start({ persistDesired: false });
        }, delay);
        this.reconnectTimer.unref?.();
        return;
      }

      // Transient or unknown disconnect: check crash loop guard (auto-recoverable via cooldown),
      // otherwise schedule unlimited capped exponential backoff with jitter.
      if (this.checkCrashLoop(statusCode ?? null, category, sanitizedReason)) return;

      const delay = computeReconnectDelayMs(this.reconnectAttempts);
      this.reconnectAttempts += 1;
      this.totalReconnects += 1;
      this.persistRuntimeMeta({ retryCount: this.reconnectAttempts });
      this.clearReconnectTimer();
      this.nextReconnectAt = now + delay;
      this.pushReconnectEvent({
        at: now,
        code: statusCode ?? null,
        category,
        reason: sanitizedReason,
        action: 'reconnect',
        delayMs: delay,
      });
      this.setState(
        'RECONNECTING',
        `Disconnected (${statusCode ?? 'network'}). Auto-reconnecting (attempt #${this.reconnectAttempts}) in ${Math.round(delay / 1000)}s...`
      );
      this.logger.wa(
        'WhatsAppRuntime',
        `Connection closed (${statusCode ?? 'unknown'}, ${category}). Reconnect attempt #${this.reconnectAttempts} in ${delay}ms.`,
        this.accountId
      );

      this.reconnectTimer = setTimeout(() => {
        if (this.stopping || this.desiredState === 'STOPPED') return;
        void this.start({ persistDesired: false });
      }, delay);
      this.reconnectTimer.unref?.();
    }
  }

  private async saveIncomingMedia(
    waMsg: WAMessage,
    mediaId: string,
    kind: MessageKind,
    mimeType: string,
    preferredName: string | null,
    maxMb: number
  ): Promise<{ localPath: string; fileName: string; sizeBytes: number; buffer: Buffer } | null> {
    if (!this.sock) return null;
    if (!isMediaMessageKind(kind)) {
      return null;
    }

    try {
      const unwrappedIncoming = unwrapMessageContent(waMsg.message);
      const buffer = this.mediaDownloader
        ? await this.mediaDownloader({
            ...waMsg,
            message: unwrappedIncoming.content as WAMessage['message'],
          })
        : ((await (() => {
            validateMediaPayload(unwrappedIncoming.content);
            return downloadMediaMessage(
              {
                ...waMsg,
                message: unwrappedIncoming.content as WAMessage['message'],
              },
              'buffer',
              {},
              {
                logger: this.silentLogger as never,
                reuploadRequest: this.sock!.updateMediaMessage,
              }
            );
          })()) as Buffer);

      if (!buffer || buffer.length === 0) return null;
      const account = this.getAccount();
      const enforceLimit = account ? account.config.unlimitedMedia === false : false;
      if (enforceLimit && maxMb > 0 && buffer.length > maxMb * 1024 * 1024) {
        this.logger.media(
          'WhatsAppRuntime',
          `Skipped saving ${kind} (${Math.round(buffer.length / 1024)} KB) exceeding maxMb=${maxMb}.`,
          this.accountId
        );
        return null;
      }

      const ext = extFromMime(mimeType);
      const safeName = sanitizeFileName(preferredName ?? `${mediaId}.${ext}`, `${mediaId}.${ext}`);
      const diskName = `${mediaId}.${ext}`;
      const absPath = resolveSafeSubpath(this.getMediaDir(), diskName);
      fs.writeFileSync(absPath, buffer);
      return { localPath: diskName, fileName: safeName, sizeBytes: buffer.length, buffer };
    } catch (err) {
      this.logger.warn(
        'WhatsAppRuntime',
        `Could not download incoming ${kind}: ${sanitizeErrorMessage(err)}`,
        this.accountId
      );
      return null;
    }
  }

  async handleMessagesUpsert(payload: { messages?: WAMessage[]; type?: string }): Promise<void> {
    const account = this.getAccount();
    if (!account || !payload.messages?.length) return;

    for (const waMsg of payload.messages) {
      try {
        const key = waMsg.key;
        const chatId = key?.remoteJid;
        const waMessageId = key?.id;
        // Cache every message (incoming, outgoing, status, view-once) for retries & recovery
        this.msgCache.set(waMsg);
        if (waMessageId) {
          this.setViewOnceStatus(waMessageId, 'MESSAGE_CACHED');
        }

        if (!chatId || !waMessageId || chatId === 'status@broadcast') {
          if (chatId === 'status@broadcast' && key && waMessageId) {
            await this.handleIncomingStatusBroadcast(waMsg, key, waMessageId, account);
          }
          continue;
        }

        // Ignore echo of messages sent by the bot itself
        if (this.sentTracker.has(waMessageId)) continue;

        const receivedAt = Date.now();
        const isGroup = chatId.endsWith('@g.us');
        const fromMe = Boolean(key.fromMe);
        const participantJid = isGroup ? key.participant ?? null : null;
        const senderJid = fromMe
          ? this.connectedJid ?? `${account.phoneNumber ?? 'me'}@s.whatsapp.net`
          : participantJid ?? chatId;
        const senderDigits = normalizeDigits(senderJid.split(':')[0].split('@')[0]);
        const senderName = waMsg.pushName?.trim() || senderDigits || chatId.split('@')[0];

        const { content, isViewOnce } = unwrapMessageContent(waMsg.message);

        // Handle View Once reaction trigger (owner / developer / sudo only, strictly verified View Once)
        const reaction = content.reactionMessage as { text?: string; key?: { remoteJid?: string; id?: string; participant?: string } } | undefined;
        if (reaction?.text && reaction.key?.id && payload.type === 'notify') {
          const reactSaveEnabled =
            account.config.viewOnceAutoReaction !== false &&
            this.db.getKv(`reactsave:${this.accountId}`) !== 'off';
          const resolvedLidPhoneR = senderJid.endsWith('@lid')
            ? this.db.resolveLidToPhone(this.accountId, senderJid)
            : null;
          const reactAuth = resolveSenderAuthority({
            senderJid,
            participantJid,
            resolvedPhoneDigits: resolvedLidPhoneR,
            isFromMe: fromMe,
            config: account.config,
          });
          if (reactSaveEnabled && (reactAuth.isOwner || reactAuth.isSudo)) {
            const norm = (e: string) => e.replace(/\uFE0F/g, '');
            const matchesConfiguredEmoji =
              account.config.viewOnceReactionAnyEmoji !== false ||
              account.config.saveEmojis.some((e) => norm(e) === norm(reaction.text!));
            if (matchesConfiguredEmoji) {
              void this.forwardViewOnceToDestination(
                reaction.key.remoteJid ?? chatId,
                reaction.key.id,
                'reaction',
                account
              );
            }
          }
          continue;
        }

        // Handle protocolMessage revoke / edit in messages.upsert (upstream parity)
        const pm = content.protocolMessage as
          | { type?: number | string; key?: { id?: string; remoteJid?: string }; editedMessage?: unknown }
          | undefined;
        if (pm?.key?.id && !fromMe) {
          const pType = pm.type ?? 0;
          if (pType === 0 || pType === 'REVOKE') {
            await this.handleMessagesUpdate([
              { key: { remoteJid: pm.key.remoteJid ?? chatId, id: pm.key.id }, update: { messageStubType: 1 } },
            ]);
          } else if (pType === 14 || pType === 'MESSAGE_EDIT' || pm.editedMessage) {
            await this.handleMessagesUpdate([
              {
                key: { remoteJid: pm.key.remoteJid ?? chatId, id: pm.key.id },
                update: { message: { editedMessage: { message: pm.editedMessage } } },
              },
            ]);
          }
          continue;
        }

        const classified = classifyMessage(content);
        if (classified.kind === 'SYSTEM' && !classified.text) continue;

        if (isViewOnce) {
          this.setViewOnceStatus(waMessageId, 'VIEW_ONCE_DETECTED');
          try {
            validateMediaPayload(content);
            this.setViewOnceStatus(waMessageId, 'PAYLOAD_AVAILABLE', { error: null });
          } catch (err) {
            this.setViewOnceStatus(waMessageId, 'PAYLOAD_UNAVAILABLE', { error: sanitizeErrorMessage(err) });
          }
        }

        // Track per-message readiness latch so concurrent commands/reactions wait for initial cache + DB upsert + download registration.
        let resolveReady = (): void => undefined;
        const readyPromise = new Promise<void>((resolve) => {
          resolveReady = resolve;
        });
        this.messageReady.set(waMessageId, readyPromise);

        let savedMedia: { id: string; kind: MessageKind; mimeType: string; fileName: string; sizeBytes: number; localPath: string | null; available: boolean; createdAt: number } | null = null;
        let upsertRes: ReturnType<VortexDatabase['upsertMessage']>;

        try {
          const msgId = `msg-${crypto.randomBytes(10).toString('hex')}`;
          const shouldSaveToInbox = Boolean(classified.mimeType && (!isViewOnce || account.config.autoSaveViewOnce));
          let attemptedViewOnceDownload = false;

          if (isViewOnce && !fromMe && classified.mimeType && classified.kind !== 'STICKER' && shouldSaveToInbox) {
            // Single coordinated download shared with any concurrent .vv/.retrieve/.save/reaction-save
            attemptedViewOnceDownload = true;
            const cacheGen = this.cacheGeneration;
            const voBuf = await this.downloadAndCacheViewOnce(waMsg, waMessageId, content, classified, account.config.maxMb);
            if (voBuf && voBuf.length > 0 && !this.stopping && cacheGen === this.cacheGeneration) {
              const mediaId = `med-${crypto.randomBytes(8).toString('hex')}`;
              const ext = extFromMime(classified.mimeType);
              const safeName = sanitizeFileName(classified.fileName ?? `${mediaId}.${ext}`, `${mediaId}.${ext}`);
              const diskName = `${mediaId}.${ext}`;
              try {
                const absPath = resolveSafeSubpath(this.getMediaDir(), diskName);
                fs.writeFileSync(absPath, voBuf);
                savedMedia = {
                  id: mediaId,
                  kind: classified.kind,
                  mimeType: classified.mimeType,
                  fileName: safeName,
                  sizeBytes: voBuf.length,
                  localPath: diskName,
                  available: true,
                  createdAt: receivedAt,
                };
              } catch (err) {
                this.logger.warn('WhatsAppRuntime', `Failed writing inbox media copy: ${sanitizeErrorMessage(err)}`, this.accountId);
              }
            }
          } else if (shouldSaveToInbox && classified.mimeType) {
            const mediaId = `med-${crypto.randomBytes(8).toString('hex')}`;
            const saved = await this.saveIncomingMedia(
              waMsg,
              mediaId,
              classified.kind,
              classified.mimeType,
              classified.fileName,
              account.config.maxMb
            );
            if (saved) {
              savedMedia = {
                id: mediaId,
                kind: classified.kind,
                mimeType: classified.mimeType,
                fileName: saved.fileName,
                sizeBytes: saved.sizeBytes,
                localPath: saved.localPath,
                available: true,
                createdAt: receivedAt,
              };
            }
          }

          // Pre-download incoming view-once media even when autoSaveViewOnce is off (skip if already attempted above so failures don't double-download)
          if (
            !attemptedViewOnceDownload &&
            isViewOnce &&
            !fromMe &&
            payload.type === 'notify' &&
            classified.mimeType &&
            classified.kind !== 'STICKER'
          ) {
            const inFlight = this.preDownloadViewOnce(waMsg, waMessageId, content, classified, account.config.maxMb);
            void inFlight.catch((err) => {
              this.logger.warn(
                'ViewOnceCache',
                `Pre-download failed for ${waMessageId}: ${sanitizeErrorMessage(err)}`,
                this.accountId
              );
            });
          }

          const timestampMs =
            typeof waMsg.messageTimestamp === 'number'
              ? waMsg.messageTimestamp * 1000
              : Number(waMsg.messageTimestamp ?? 0) * 1000 || receivedAt;

          const chatType: ConversationSummary['chatType'] = isGroup
            ? 'GROUP'
            : chatId.endsWith('@broadcast')
              ? 'BROADCAST'
              : 'PRIVATE';

          upsertRes = this.db.upsertMessage({
            id: msgId,
            accountId: this.accountId,
            chatId,
            chatType,
            displayName: isGroup || fromMe ? '' : senderName,
            waMessageId,
            senderJid,
            senderName,
            participantJid,
            fromMe,
            isGroup,
            kind: classified.kind,
            text: classified.text,
            caption: classified.caption,
            quoted: classified.quoted,
            isViewOnce,
            timestampMs,
            receivedAt,
            media: savedMedia,
          });
        } finally {
          resolveReady();
          if (this.messageReady.get(waMessageId) === readyPromise) {
            this.messageReady.delete(waMessageId);
          }
        }

        if (!upsertRes.inserted) continue; // Deduplicated

        if (!fromMe) {
          this.messagesReceived += 1;
        }
        this.events.onMessage?.(upsertRes.message);

        // Only process live notify events for hooks/commands/auto-receipts
        if (payload.type !== 'notify') continue;

        const resolvedLidPhone =
          (participantJid?.endsWith('@lid') ? this.db.resolveLidToPhone(this.accountId, participantJid) : null) ||
          (senderJid.endsWith('@lid') ? this.db.resolveLidToPhone(this.accountId, senderJid) : null);
        const senderAuth = resolveSenderAuthority({
          senderJid,
          participantJid,
          resolvedPhoneDigits: resolvedLidPhone,
          isFromMe: fromMe,
          config: account.config,
        });
        const isDeveloper = senderAuth.isDeveloper;
        const isOwner = senderAuth.isOwner;
        const isSudo = senderAuth.isSudo;

        // Resolve sticker SHA-256 command binding if applicable
        let commandText = classified.text;
        if (classified.kind === 'STICKER' && savedMedia?.localPath) {
          try {
            const absStk = resolveSafeSubpath(this.getMediaDir(), savedMedia.localPath);
            const buf = fs.readFileSync(absStk);
            const sha = crypto.createHash('sha256').update(buf).digest('hex');
            const bind = this.db
              .listStickerBindings(this.accountId)
              .find((b) => b.stickerSha256 === sha);
            if (bind) {
              commandText = bind.command;
            }
          } catch {
            // ignore sticker lookup errors
          }
        }

        const parsed = parseCommandText(commandText, account.config.prefix);
        const isCommand = Boolean(parsed && this.plugins.hasCommand(parsed.command));

        // Strict privacy compliance: WA AGENT enforces readReceiptPolicy = NEVER
        // and never sends WhatsApp read receipts for incoming messages or commands.

        // Single-character / single-emoji Reply Trigger — STRICTLY only for genuine View Once messages
        if (
          account.config.viewOnceAutoReply !== false &&
          !isCommand &&
          (isOwner || isSudo) &&
          classified.quoted?.waMessageId &&
          isSingleGraphemeTrigger(classified.text) &&
          classified.text.trim() !== account.config.prefix
        ) {
          const qCtxForVo = extractContextInfo(content) as { quotedMessage?: unknown } | undefined;
          if (this.isGenuineViewOnceMessage(chatId, classified.quoted.waMessageId, qCtxForVo?.quotedMessage)) {
            await this.forwardViewOnceToDestination(
              chatId,
              classified.quoted.waMessageId,
              'reply',
              account,
              qCtxForVo?.quotedMessage
            );
            continue;
          }
        }

        if (fromMe && !isCommand) continue;

        // Auto Forward Private Chat (centralized Pusat Penerusan routing; default ON + SELF_CHAT for new accounts; skips View Once so it is handled solely by View Once routing; supports whitelist/blacklist, media/text filter, dedup, anti-loop, real media)
        if (!fromMe && !isGroup && !isViewOnce && account.config.autoForwardEnabled && this.sock) {
          const lists = this.db.getEffectiveAccessLists(this.accountId, 'auto_forward');
          const resolution = resolveFeatureDestinations(account.config, 'auto_forward', this.connectedJid, {
            sourceChatId: chatId,
            connectedName: this.sock?.user?.name ?? null,
          });
          if (resolution.status === 'BLOCKED_CONFIG') {
            this.recordForwardingHistory({
              prefix: 'af',
              feature: 'auto_forward',
              sourceType: 'PRIVATE',
              sourceChatId: chatId,
              sourceMessageId: waMessageId,
              senderJid,
              destinationJid: 'BLOCKED_CONFIG',
              destinationLabel: 'Belum dikonfigurasi',
              kind: classified.kind,
              status: 'BLOCKED_CONFIG',
              error: resolution.blockedReason ?? 'OWNER_DESTINATION_NOT_CONFIGURED',
            });
            this.logger.warn(
              'AutoForward',
              `Auto Forward skipped (${resolution.blockedReason ?? 'OWNER_DESTINATION_NOT_CONFIGURED'}).`,
              this.accountId
            );
          }
          for (const destItem of resolution.destinations) {
            const fwdCheck = shouldAutoForwardMessage({
              enabled: account.config.autoForwardEnabled,
              fromMe,
              isGroup,
              destinationJid: destItem.jid,
              chatId,
              senderJid,
              kind: classified.kind,
              text: classified.text || classified.caption || '',
              mediaFilter: account.config.autoForwardMediaFilter ?? [],
              textFilter: account.config.autoForwardTextFilter ?? '',
              whitelist: lists.whitelist,
              blacklist: lists.blacklist,
              whitelistEnabled: lists.whitelist.length > 0,
              blacklistEnabled: lists.blacklist.length > 0,
            });
            if (fwdCheck.forward && fwdCheck.destinationJid) {
              const destLabel = this.resolveDestinationDisplayLabel(account, fwdCheck.destinationJid, destItem.label);
              if (this.db.hasAutoForwardSent(this.accountId, waMessageId, fwdCheck.destinationJid)) {
                this.recordForwardingHistory({
                  prefix: 'af',
                  feature: 'auto_forward',
                  sourceType: 'PRIVATE',
                  sourceChatId: chatId,
                  sourceMessageId: waMessageId,
                  senderJid,
                  destinationJid: fwdCheck.destinationJid,
                  destinationLabel: destLabel,
                  kind: classified.kind,
                  status: 'SKIPPED_DUPLICATE',
                });
              } else {
                this.recordForwardingHistory({
                  prefix: 'af',
                  feature: 'auto_forward',
                  sourceType: 'PRIVATE',
                  sourceChatId: chatId,
                  sourceMessageId: waMessageId,
                  senderJid,
                  destinationJid: fwdCheck.destinationJid,
                  destinationLabel: destLabel,
                  kind: classified.kind,
                  status: 'PROCESSING',
                });
                try {
                  const mediaPayload = savedMedia?.localPath
                    ? this.resolveLocalMediaSendPayload({
                        dir: 'media',
                        localPath: savedMedia.localPath,
                        kind: classified.kind,
                        mimeType: savedMedia.mimeType,
                        fileName: savedMedia.fileName,
                      })
                    : null;
                  const replyContext = classified.quoted
                    ? `${classified.quoted.senderName || classified.quoted.senderJid.split('@')[0]}: ${
                        classified.quoted.text || `[${formatAlertMediaKindLabel(classified.quoted.kind)}]`
                      }`
                    : null;
                  const alertParams: WaAgentAlertParams = {
                    eventType: 'auto_forward',
                    recipient: this.resolveAlertRecipientLabel(account, fwdCheck.destinationJid),
                    sender: this.resolveAlertSenderLabel(senderJid, senderName),
                    sourceLabel: 'Chat pribadi',
                    destinationLabel: destLabel,
                    timestampMs: upsertRes.message.timestampMs,
                    kindLabel: formatAlertMediaKindLabel(classified.kind, { mimeType: classified.mimeType }),
                    body: classified.kind === 'TEXT' ? classified.text : classified.caption || '',
                    hasMedia: Boolean(mediaPayload || classified.mimeType),
                    fileName: savedMedia?.fileName || classified.fileName || null,
                    mimeType: savedMedia?.mimeType || classified.mimeType || null,
                    replyContext,
                  };
                  const delivery = await this.sendAlertWithOptionalMedia(
                    fwdCheck.destinationJid,
                    alertParams,
                    mediaPayload
                  );
                  const ok = Boolean(delivery.confirmed && delivery.messageId);
                  this.recordForwardingHistory({
                    prefix: 'af',
                    feature: 'auto_forward',
                    sourceType: 'PRIVATE',
                    sourceChatId: chatId,
                    sourceMessageId: waMessageId,
                    senderJid,
                    destinationJid: fwdCheck.destinationJid,
                    destinationLabel: destLabel,
                    kind: classified.kind,
                    status: ok ? 'SUCCESS' : 'FAILED',
                    waMessageId: ok ? delivery.messageId : null,
                    error: ok ? null : delivery.error ?? 'Unconfirmed delivery',
                  });
                } catch (err) {
                  this.recordForwardingHistory({
                    prefix: 'af',
                    feature: 'auto_forward',
                    sourceType: 'PRIVATE',
                    sourceChatId: chatId,
                    sourceMessageId: waMessageId,
                    senderJid,
                    destinationJid: fwdCheck.destinationJid,
                    destinationLabel: destLabel,
                    kind: classified.kind,
                    status: 'FAILED',
                    error: sanitizeErrorMessage(err),
                  });
                }
              }
            }
          }
        }

        // Automation Studio IF/ELSE rules (with anti-loop + cooldown + SQLite audit log)
        if (!fromMe && !isCommand && classified.text.trim()) {
          const rules = this.db.listAutomationRules(this.accountId);
          if (rules.length > 0) {
            const evalRes = evaluateAutomationRules(
              rules,
              {
                text: classified.text,
                chatId,
                senderJid,
                senderDigits,
                isGroup,
                fromMe,
                isBotGenerated: false,
                timeZone: account.config.timezone || 'Asia/Jakarta',
              },
              { nowMs: Date.now(), lastFiredByRuleChat: this.automationLastFired }
            );
            if (evalRes.match) {
              const { rule, branch, responseText } = evalRes.match;
              this.automationLastFired.set(`${rule.id}|${chatId}`, Date.now());
              try {
                await this.sendText(chatId, responseText, waMsg, { isAutomated: true });
                this.db.addAutomationLog({
                  id: `al-${crypto.randomBytes(8).toString('hex')}`,
                  accountId: this.accountId,
                  ruleId: rule.id,
                  ruleName: rule.name,
                  chatId,
                  senderJid,
                  branch,
                  status: 'SENT',
                  detail: responseText.slice(0, 120),
                });
              } catch (err) {
                this.db.addAutomationLog({
                  id: `al-${crypto.randomBytes(8).toString('hex')}`,
                  accountId: this.accountId,
                  ruleId: rule.id,
                  ruleName: rule.name,
                  chatId,
                  senderJid,
                  branch,
                  status: 'FAILED',
                  detail: sanitizeErrorMessage(err),
                });
              }
            }
          }

          // AFK & Business Hours auto-response (private chats by default, cooldown protected)
          if (!isGroup) {
            const cooldownMs = Math.max(10, Number(account.config.afkCooldownSeconds || 60)) * 1000;
            const nowMs = Date.now();
            if (account.config.afkEnabled && account.config.afkMessage.trim()) {
              const last = this.afkLastFired.get(chatId) ?? 0;
              if (nowMs - last >= cooldownMs) {
                this.afkLastFired.set(chatId, nowMs);
                await this.sendText(chatId, account.config.afkMessage.trim(), waMsg, { isAutomated: true }).catch(() => undefined);
              }
            } else if (
              account.config.businessHoursEnabled &&
              account.config.businessHoursAwayMessage.trim() &&
              !isWithinBusinessHours(account.config, nowMs)
            ) {
              const last = this.businessHoursLastFired.get(chatId) ?? 0;
              if (nowMs - last >= cooldownMs) {
                this.businessHoursLastFired.set(chatId, nowMs);
                await this.sendText(chatId, account.config.businessHoursAwayMessage.trim(), waMsg, { isAutomated: true }).catch(() => undefined);
              }
            }
          }
        }

        // Run passive message hooks (e.g. group guard antilink/antispam/antitoxic)
        const stopped = await this.plugins.runMessageHooks(
          {
            accountId: this.accountId,
            config: account.config,
            chatId,
            senderJid,
            senderDigits,
            senderName,
            isGroup,
            isDeveloper,
            isOwner,
            isSudo,
            isFromMe: fromMe,
            messageId: waMessageId,
            text: classified.text,
            kind: classified.kind,
            reply: async (t) => {
              await this.sendText(chatId, t, waMsg, { isAutomated: true });
            },
            deleteMessage: async () => {
              if (this.sock) {
                await this.sock.sendMessage(chatId, { delete: key });
              }
            },
          },
          account.pluginStates
        );
        if (stopped) continue;

        if (!parsed) continue;

        let isGroupAdmin = false;
        let isBotGroupAdmin = false;
        if (isGroup && this.sock) {
          try {
            const meta = await this.sock.groupMetadata(chatId);
            const senderNorm = normalizeDigits(senderJid.split(':')[0].split('@')[0]);
            const botNorm = normalizeDigits((this.connectedJid ?? '').split(':')[0].split('@')[0]);
            for (const p of meta.participants) {
              const pNorm = normalizeDigits(p.id.split(':')[0].split('@')[0]);
              if (p.admin === 'admin' || p.admin === 'superadmin') {
                if (senderNorm && pNorm === senderNorm) isGroupAdmin = true;
                if (botNorm && pNorm === botNorm) isBotGroupAdmin = true;
              }
            }
          } catch {
            // ignore metadata errors
          }
        }

        const geminiKey =
          this.db.getAccountGeminiKey(this.accountId) || process.env.GEMINI_API_KEY?.trim() || null;

        const dispatchRes = await this.plugins.dispatch(
          parsed.command,
          {
            accountId: this.accountId,
            config: account.config,
            command: parsed.command,
            prefix: parsed.prefix,
            args: parsed.args,
            rawArgs: parsed.rawArgs,
            text: commandText,
            chatId,
            senderJid,
            senderDigits,
            senderName,
            isGroup,
            isDeveloper,
            isOwner,
            isSudo,
            isFromMe: fromMe,
            isGroupAdmin,
            isBotGroupAdmin,
            messageId: waMessageId,
            quoted: classified.quoted
              ? {
                  waMessageId: classified.quoted.waMessageId,
                  senderJid: classified.quoted.senderJid,
                  text: classified.quoted.text,
                  kind: classified.quoted.kind,
                  rawMessage: extractContextInfo(content)?.quotedMessage,
                }
              : null,
            rawMessage: waMsg,
            capabilities: {
              ...this.media.getCapabilities(),
              geminiAvailable: Boolean(
                geminiKey ||
                  this.ai?.listProviders(this.accountId).some((p) => p.enabled && (p.hasApiKey || p.allowLocal))
              ),
            },
            geminiApiKey: geminiKey,
            aiGenerate: this.ai
              ? async ({ prompt, systemInstruction, isPrivateChat }) => {
                  const res = await this.ai!.generate({
                    accountId: this.accountId,
                    feature: 'general_chat',
                    prompt,
                    systemInstruction,
                    isPrivateChat,
                    consentGranted: true,
                  });
                  return {
                    ok: res.ok,
                    text: res.text,
                    providerId: res.providerId,
                    model: res.model,
                    error: res.error,
                  };
                }
              : undefined,
            reply: async (t) => {
              await this.sendText(chatId, t, waMsg, { isAutomated: true });
            },
            sendMedia: async (p) => {
              return this.sendMedia(p.toJid ?? chatId, p, waMsg);
            },
            react: async (emoji) => {
              if (!this.sock) return;
              await this.sock.sendMessage(chatId, { react: { text: emoji, key } });
            },
            downloadMedia: async (target) => {
              if (!this.sock) {
                this.logger.warn(
                  'MediaDownload',
                  `stage=socket_check source=${target} reason=socket_not_connected`,
                  this.accountId
                );
                return null;
              }
              if (target === 'current') {
                const diag = inspectMessageMediaDiagnostics(waMsg.message, 'current');
                // Plain text / non-media command messages must return null instead of crashing Baileys
                if (!isMediaMessageKind(classified.kind)) {
                  return null;
                }
                let validated: ReturnType<typeof validateMediaPayload>;
                try {
                  validated = validateMediaPayload(content);
                } catch (err) {
                  this.logger.warn(
                    'MediaDownload',
                    formatMediaDiagnostics(diag, err instanceof MediaPayloadError ? err.code.toLowerCase() : 'validate_error'),
                    this.accountId
                  );
                  throw err;
                }
                const unwrappedWaMsg = {
                  ...waMsg,
                  message: content as WAMessage['message'],
                } as WAMessage;
                let buf: Buffer;
                try {
                  buf = this.mediaDownloader
                    ? await this.mediaDownloader(unwrappedWaMsg)
                    : ((await downloadMediaMessage(
                        unwrappedWaMsg,
                        'buffer',
                        {},
                        { logger: this.silentLogger as never, reuploadRequest: this.sock.updateMediaMessage }
                      )) as Buffer);
                } catch (err) {
                  this.logger.warn(
                    'MediaDownload',
                    `${formatMediaDiagnostics(diag, 'baileys_download')} err=${sanitizeErrorMessage(err)}`,
                    this.accountId
                  );
                  throw err;
                }
                if (!buf || buf.length === 0) {
                  this.logger.warn('MediaDownload', formatMediaDiagnostics(diag, 'empty_buffer'), this.accountId);
                  throw new MediaPayloadError('EMPTY_BUFFER', 'Downloaded media buffer is empty.');
                }
                return { buffer: buf, mimeType: validated.mimeType, kind: validated.kind };
              }

              const qCtx = extractContextInfo(content) as
                | { quotedMessage?: unknown; stanzaId?: string; participant?: string }
                | undefined;
              if (!qCtx?.quotedMessage) return null;
              const diag = inspectMessageMediaDiagnostics(qCtx.quotedMessage, 'quoted');
              const qUnwrapped = unwrapMessageContent(qCtx.quotedMessage);
              const qClass = classifyMessage(qUnwrapped.content);
              // Quoted text / non-media replies return null so plugins can show clean usage prompts
              if (!isMediaMessageKind(qClass.kind)) {
                this.logger.media(
                  'MediaDownload',
                  formatMediaDiagnostics(diag, 'non_media_quoted'),
                  this.accountId
                );
                return null;
              }
              let validated: ReturnType<typeof validateMediaPayload>;
              try {
                validated = validateMediaPayload(qUnwrapped.content);
              } catch (err) {
                this.logger.warn(
                  'MediaDownload',
                  formatMediaDiagnostics(diag, err instanceof MediaPayloadError ? err.code.toLowerCase() : 'validate_error'),
                  this.accountId
                );
                throw err;
              }
              const fakeMsg = {
                key: { remoteJid: chatId, id: qCtx.stanzaId ?? waMessageId, participant: qCtx.participant },
                message: qUnwrapped.content as WAMessage['message'],
              } as WAMessage;
              let buf: Buffer;
              try {
                buf = this.mediaDownloader
                  ? await this.mediaDownloader(fakeMsg)
                  : ((await downloadMediaMessage(
                      fakeMsg,
                      'buffer',
                      {},
                      { logger: this.silentLogger as never, reuploadRequest: this.sock.updateMediaMessage }
                    )) as Buffer);
              } catch (err) {
                this.logger.warn(
                  'MediaDownload',
                  `${formatMediaDiagnostics(diag, 'baileys_download')} err=${sanitizeErrorMessage(err)}`,
                  this.accountId
                );
                throw err;
              }
              if (!buf || buf.length === 0) {
                this.logger.warn('MediaDownload', formatMediaDiagnostics(diag, 'empty_buffer'), this.accountId);
                throw new MediaPayloadError('EMPTY_BUFFER', 'Downloaded quoted media buffer is empty.');
              }
              return { buffer: buf, mimeType: validated.mimeType, kind: validated.kind };
            },
            groupOps: {
              getMetadata: async (jid) => {
                if (!this.sock) return null;
                const m = await this.sock.groupMetadata(jid);
                return {
                  subject: m.subject,
                  participants: m.participants.map((p) => ({
                    id: p.id,
                    admin: (p.admin as 'admin' | 'superadmin' | null) ?? null,
                  })),
                };
              },
              updateParticipants: async (jid, participants, action) => {
                if (!this.sock) throw new Error('Not connected.');
                await this.sock.groupParticipantsUpdate(jid, participants, action);
              },
              updateSetting: async (jid, setting) => {
                if (!this.sock) throw new Error('Not connected.');
                await this.sock.groupSettingUpdate(jid, setting);
              },
              getInviteCode: async (jid) => {
                if (!this.sock) return null;
                return (await this.sock.groupInviteCode(jid)) ?? null;
              },
              revokeInviteCode: async (jid) => {
                if (!this.sock) return null;
                return (await this.sock.groupRevokeInvite(jid)) ?? null;
              },
              updateSubject: async (jid, subject) => {
                if (!this.sock) throw new Error('Not connected.');
                await this.sock.groupUpdateSubject(jid, subject);
              },
              updateDescription: async (jid, description) => {
                if (!this.sock) throw new Error('Not connected.');
                await this.sock.groupUpdateDescription(jid, description);
              },
              updatePicture: async (jid, image) => {
                if (!this.sock) throw new Error('Not connected.');
                await this.sock.updateProfilePicture(jid, image);
              },
              sendPoll: async (jid, name, values, selectableCount = 1) => {
                if (!this.sock) throw new Error('Not connected.');
                await this.sock.sendMessage(jid, {
                  poll: { name, values, selectableCount },
                });
              },
              deleteMessage: async (jid, delKey) => {
                if (!this.sock) return;
                await this.sock.sendMessage(jid, { delete: delKey });
              },
            },
            accountOps: {
              getProfilePicture: async (jid) => {
                if (!this.sock) return null;
                return (await this.sock.profilePictureUrl(jid, 'image').catch(() => null)) ?? null;
              },
              updateProfilePicture: async (jid, image) => {
                if (!this.sock) throw new Error('Not connected.');
                await this.sock.updateProfilePicture(jid, image);
              },
              updateProfileStatus: async (status) => {
                if (!this.sock) throw new Error('Not connected.');
                await this.sock.updateProfileStatus(status);
              },
              updateBlockStatus: async (jid, action) => {
                if (!this.sock) throw new Error('Not connected.');
                await this.sock.updateBlockStatus(jid, action);
              },
              listCachedStatuses: () => this.getCachedStatuses(),
            },
            updateConfig: (patch: Partial<AccountConfig>) => {
              const updated = this.db.updateAccount(this.accountId, { config: patch });
              this.emitSnapshot();
              return updated!.config;
            },
            getOwnerJid: () => this.getOwnerDestination(account).jid,
            resolveViewOnceDestination: () => this.getViewOnceDestination(account),
            getUptimeSeconds: () =>
              this.connectedAt ? Math.max(0, Math.floor((Date.now() - this.connectedAt) / 1000)) : 0,
            getPluginSummaries: () =>
              this.plugins
                .getPluginSummaries(account.pluginStates, this.media.getCapabilities())
                .map((p) => ({
                  id: p.id,
                  name: p.name,
                  enabled: p.enabled,
                  commands: p.commands.map((c) => c.name),
                })),
            resolveViewOnceMedia: async (stanzaId) => {
              const targetId = stanzaId ?? classified.quoted?.waMessageId;

              // Await initial message cache/DB readiness & any in-flight download BEFORE inspecting cache (prevents race condition & duplicate downloads).
              if (targetId && targetId !== waMessageId) {
                const ready = this.messageReady.get(targetId);
                if (ready) {
                  await ready;
                }
                const inFlight = this.viewOnceInFlight.get(targetId);
                if (inFlight) {
                  await inFlight.catch(() => null);
                }
              }

              // 1. Persistent ViewOnceCache (disk bytes, works even after phone opens & CDN expires)
              if (targetId) {
                const cachedVo = this.voCache.get(targetId);
                if (cachedVo) {
                  const buf = await this.voCache.read(targetId);
                  if (buf && buf.length > 0) {
                    this.setViewOnceStatus(targetId, 'DOWNLOAD_SUCCESS', { error: null, source: 'vocache' });
                    const cachedMsg = this.msgCache.get(chatId, targetId) ?? this.msgCache.find(targetId);
                    const cachedNode = cachedMsg?.message
                      ? (getInnerMediaObject(unwrapMessageContent(cachedMsg.message).content) ?? undefined)
                      : undefined;
                    return {
                      id: targetId,
                      buffer: buf,
                      type: cachedVo.type,
                      kind: cachedVo.kind,
                      mimeType: cachedVo.mimeType,
                      caption: cachedVo.caption ?? null,
                      fileName: cachedVo.fileName ?? null,
                      ptt: Boolean(cachedVo.ptt),
                      source: 'vocache',
                      status: 'DOWNLOAD_SUCCESS',
                      statusError: null,
                      rawMediaNode: cachedNode,
                      mediaKeyField: cachedVo.mediaKeyField,
                    };
                  }
                }
              }

              // 2. Original cached WAMessage from msgCache (has full mediaKey + directPath)
              const originalMsg = targetId
                ? (this.msgCache.get(chatId, targetId) ?? this.msgCache.find(targetId))
                : null;
              if (originalMsg?.message) {
                const origUnwrapped = unwrapMessageContent(originalMsg.message);
                const origCls = classifyMessage(origUnwrapped.content);
                const origObj = getInnerMediaObject(origUnwrapped.content);
                const field = this.detectMediaField(origUnwrapped.content);
                if (origObj && field && isMediaMessageKind(origCls.kind)) {
                  let origErr: string | null = null;
                  try {
                    validateMediaPayload(origUnwrapped.content);
                  } catch (err) {
                    origErr = sanitizeErrorMessage(err);
                  }
                  if (origErr) {
                    this.setViewOnceStatus(targetId!, 'PAYLOAD_UNAVAILABLE', { error: origErr, source: 'msgcache' });
                    return {
                      id: targetId!,
                      buffer: null,
                      type: this.mediaFieldToType(field),
                      kind: origCls.kind,
                      mimeType: origCls.mimeType ?? 'application/octet-stream',
                      caption: origCls.caption,
                      fileName: origCls.fileName,
                      ptt: Boolean(origObj.ptt),
                      source: 'msgcache',
                      status: 'PAYLOAD_UNAVAILABLE',
                      statusError: origErr,
                      rawMediaNode: origObj,
                      mediaKeyField: field,
                    };
                  }
                  this.setViewOnceStatus(targetId!, 'PAYLOAD_AVAILABLE', { error: null, source: 'msgcache' });
                  const buf = await this.downloadAndCacheViewOnce(
                    originalMsg,
                    targetId!,
                    origUnwrapped.content,
                    origCls,
                    account.config.maxMb
                  );
                  const state = this.viewOnceStates.get(targetId!);
                  const status: ViewOnceStatus =
                    buf && buf.length > 0
                      ? 'DOWNLOAD_SUCCESS'
                      : state?.status ?? (this.sock || this.mediaDownloader ? 'DOWNLOAD_FAILED' : 'PAYLOAD_UNAVAILABLE');
                  return {
                    id: targetId!,
                    buffer: buf && buf.length > 0 ? buf : null,
                    type: this.mediaFieldToType(field),
                    kind: origCls.kind,
                    mimeType: origCls.mimeType ?? 'application/octet-stream',
                    caption: origCls.caption,
                    fileName: origCls.fileName,
                    ptt: Boolean(origObj.ptt),
                    source: buf && buf.length > 0 ? 'msgcache' : 'msgcache',
                    status,
                    statusError: buf && buf.length > 0 ? null : state?.error ?? null,
                    rawMediaNode: origObj,
                    mediaKeyField: field,
                  };
                }
              }

              // 3. Fallback: stripped quoted message copy (only if payload validates; otherwise return null so downloadMedia reports exact reason)
              const qCtx = extractContextInfo(content) as
                | { quotedMessage?: unknown; stanzaId?: string; participant?: string }
                | undefined;
              if (!qCtx?.quotedMessage) return null;
              const qUnwrapped = unwrapMessageContent(qCtx.quotedMessage);
              const qCls = classifyMessage(qUnwrapped.content);
              const qObj = getInnerMediaObject(qUnwrapped.content);
              const field = this.detectMediaField(qUnwrapped.content);
              if (!qObj || !field || !isMediaMessageKind(qCls.kind)) return null;
              const resolvedId = qCtx.stanzaId ?? waMessageId;
              try {
                validateMediaPayload(qUnwrapped.content);
              } catch (err) {
                if (resolvedId) {
                  this.setViewOnceStatus(resolvedId, 'PAYLOAD_UNAVAILABLE', {
                    error: sanitizeErrorMessage(err),
                    source: 'quoted',
                  });
                }
                return null;
              }
              const fakeMsg = {
                key: { remoteJid: chatId, id: resolvedId, participant: qCtx.participant },
                message: qUnwrapped.content as WAMessage['message'],
              } as WAMessage;
              const buf = await this.downloadAndCacheViewOnce(
                fakeMsg,
                resolvedId,
                qUnwrapped.content,
                qCls,
                account.config.maxMb
              );
              const state = this.viewOnceStates.get(resolvedId);
              const status: ViewOnceStatus =
                buf && buf.length > 0
                  ? 'DOWNLOAD_SUCCESS'
                  : state?.status ?? (this.sock || this.mediaDownloader ? 'DOWNLOAD_FAILED' : 'PAYLOAD_UNAVAILABLE');
              return {
                id: resolvedId,
                buffer: buf && buf.length > 0 ? buf : null,
                type: this.mediaFieldToType(field),
                kind: qCls.kind,
                mimeType: qCls.mimeType ?? 'application/octet-stream',
                caption: qCls.caption,
                fileName: qCls.fileName,
                ptt: Boolean(qObj.ptt),
                source: 'quoted',
                status,
                statusError: buf && buf.length > 0 ? null : state?.error ?? null,
                rawMediaNode: qObj,
                mediaKeyField: field,
              };
            },
            relayMediaCopy: async (jid): Promise<MediaSendResult> => {
              // Speculative raw relayMessage fallback is disabled: relaying an unverified
              // or expired protobuf descriptor can send broken media and report false success.
              return {
                messageId: null,
                confirmed: false,
                targetJid: jid.replace(/:\d+(@)/, '$1'),
                error: 'Speculative raw relay fallback is disabled; verified downloaded media bytes are required.',
              };
            },
            sendSoundSticker: async (ssPayload) => {
              if (!this.sock) throw new Error('WhatsApp socket not connected.');
              await sendSoundStickerRelay(
                this.sock,
                ssPayload.toJid ?? chatId,
                {
                  sticker: ssPayload.sticker,
                  audio: ssPayload.audio,
                  seconds: ssPayload.seconds,
                  waveform: ssPayload.waveform,
                },
                {
                  quoted: waMsg,
                  onMessageId: (id) => this.sentTracker.add(id),
                }
              );
              this.messagesSent += 1;
              this.emitSnapshot();
            },
          },
          account.pluginStates
        );

        if (dispatchRes.handled) {
          this.commandsExecuted += 1;
          this.emitSnapshot();
        }
      } catch (err) {
        this.logger.error(
          'WhatsAppRuntime',
          `Message handling error: ${sanitizeErrorMessage(err)}`,
          this.accountId
        );
      }
    }
  }

  async handleMessagesUpdate(
    updates: Array<{ key?: { remoteJid?: string | null; id?: string | null }; update?: { message?: unknown; messageStubType?: number | null } }>
  ): Promise<void> {
    const account = this.getAccount();
    if (!account) return;

    for (const item of updates) {
      const chatId = item.key?.remoteJid;
      const waMessageId = item.key?.id;
      if (!chatId || !waMessageId) continue;

      // Protocol revoke / delete detection
      if (item.update?.messageStubType === 1 || item.update?.messageStubType === 68) {
        const deleted = this.db.markMessageDeleted(this.accountId, chatId, waMessageId);
        if (deleted && account.config.antiDeleteMode !== 'off' && this.sock && !deleted.fromMe) {
          const lists = this.db.getEffectiveAccessLists(this.accountId, 'anti_delete');
          const allowed = evaluateAccessList({
            target: deleted.senderJid || chatId,
            whitelist: lists.whitelist,
            blacklist: lists.blacklist,
            whitelistEnabled: Boolean(account.config.antiDeleteWhitelistEnabled),
            blacklistEnabled: Boolean(account.config.antiDeleteBlacklistEnabled),
          });
          if (allowed.allowed) {
            const customAntiDelete = account.config.forwardingRouting?.anti_delete?.mode === 'custom';
            const dedupMsgId = `antidelete:${waMessageId}`;
            const sourceType = deleted.isGroup ? 'GROUP' : 'PRIVATE';
            const sourceLabel = deleted.isGroup ? 'Grup' : 'Chat pribadi';
            const resolvedTargets =
              account.config.antiDeleteMode === 'chat' && !customAntiDelete
                ? [{ jid: chatId, label: deleted.isGroup ? this.db.getConversationDisplayName(this.accountId, chatId) || 'Grup asal' : 'Chat asal' }]
                : (() => {
                    const res = resolveFeatureDestinations(account.config, 'anti_delete', this.connectedJid, {
                      connectedName: this.sock?.user?.name ?? null,
                    });
                    if (res.status === 'BLOCKED_CONFIG') {
                      this.recordForwardingHistory({
                        prefix: 'ad',
                        feature: 'anti_delete',
                        sourceType,
                        sourceChatId: chatId,
                        sourceMessageId: dedupMsgId,
                        senderJid: deleted.senderJid,
                        destinationJid: 'BLOCKED_CONFIG',
                        destinationLabel: 'Belum dikonfigurasi',
                        kind: deleted.kind,
                        status: 'BLOCKED_CONFIG',
                        error: res.blockedReason ?? 'OWNER_DESTINATION_NOT_CONFIGURED',
                      });
                      this.logger.warn(
                        'WhatsAppRuntime',
                        `Anti-Delete notification skipped (${res.blockedReason ?? 'OWNER_DESTINATION_NOT_CONFIGURED'}).`,
                        this.accountId
                      );
                    }
                    return res.destinations.map((d) => ({
                      jid: d.jid,
                      label: this.resolveDestinationDisplayLabel(account, d.jid, d.label),
                    }));
                  })();

            if (resolvedTargets.length > 0) {
              const mediaPayload = deleted.media?.available
                ? this.resolveLocalMediaSendPayload({
                    dir: 'media',
                    localPath: deleted.media.localPath,
                    kind: deleted.kind,
                    mimeType: deleted.media.mimeType,
                    fileName: deleted.media.fileName,
                  })
                : null;
              const groupName = deleted.isGroup
                ? this.db.getConversationDisplayName(this.accountId, chatId)
                : null;
              for (const targetEntry of resolvedTargets) {
                const target = targetEntry.jid;
                if (this.db.hasAutoForwardSent(this.accountId, dedupMsgId, target)) continue;
                this.recordForwardingHistory({
                  prefix: 'ad',
                  feature: 'anti_delete',
                  sourceType,
                  sourceChatId: chatId,
                  sourceMessageId: dedupMsgId,
                  senderJid: deleted.senderJid,
                  destinationJid: target,
                  destinationLabel: targetEntry.label,
                  kind: deleted.kind,
                  status: 'PROCESSING',
                });
                const alertParams: WaAgentAlertParams = {
                  eventType: 'anti_delete',
                  recipient: this.resolveAlertRecipientLabel(account, target),
                  sender: this.resolveAlertSenderLabel(deleted.senderJid, deleted.senderName),
                  sourceLabel,
                  destinationLabel: targetEntry.label,
                  timestampMs: deleted.timestampMs,
                  kindLabel: formatAlertMediaKindLabel(deleted.kind, { mimeType: deleted.media?.mimeType }),
                  body: deleted.caption || deleted.text || '',
                  hasMedia: Boolean(deleted.media || mediaPayload),
                  groupName,
                  fileName: deleted.media?.fileName ?? null,
                  mimeType: deleted.media?.mimeType ?? null,
                };
                const delivery = await this.sendAlertWithOptionalMedia(target, alertParams, mediaPayload).catch((err) => {
                  this.logger.warn(
                    'WhatsAppRuntime',
                    `Anti-Delete delivery failed: ${sanitizeErrorMessage(err)}`,
                    this.accountId
                  );
                  return { confirmed: false, messageId: null, error: sanitizeErrorMessage(err) };
                });
                const ok = Boolean(delivery.confirmed && delivery.messageId);
                this.recordForwardingHistory({
                  prefix: 'ad',
                  feature: 'anti_delete',
                  sourceType,
                  sourceChatId: chatId,
                  sourceMessageId: dedupMsgId,
                  senderJid: deleted.senderJid,
                  destinationJid: target,
                  destinationLabel: targetEntry.label,
                  kind: deleted.kind,
                  status: ok ? 'SUCCESS' : 'FAILED',
                  waMessageId: ok ? delivery.messageId : null,
                  error: ok ? null : delivery.error ?? 'Unconfirmed delivery',
                });
                if (!ok) {
                  this.logger.warn(
                    'WhatsAppRuntime',
                    `Anti-Delete delivery unacknowledged for ${target}.`,
                    this.accountId
                  );
                }
              }
            }
          }
        }
      }

      // Edit detection
      const editedPayload = item.update?.message as { editedMessage?: { message?: unknown } } | undefined;
      if (editedPayload?.editedMessage?.message && account.config.antiEditEnabled) {
        const { content } = unwrapMessageContent(editedPayload.editedMessage.message);
        const cls = classifyMessage(content);
        if (cls.text) {
          const diff = this.db.recordMessageEdit(this.accountId, chatId, waMessageId, cls.text);
          if (diff && this.sock && !diff.message.fromMe) {
            const lists = this.db.getEffectiveAccessLists(this.accountId, 'anti_edit');
            const allowed = evaluateAccessList({
              target: diff.message.senderJid || chatId,
              whitelist: lists.whitelist,
              blacklist: lists.blacklist,
              whitelistEnabled: Boolean(account.config.antiEditWhitelistEnabled),
              blacklistEnabled: Boolean(account.config.antiEditBlacklistEnabled),
            });
            if (allowed.allowed) {
              const sourceType = diff.message.isGroup ? 'GROUP' : 'PRIVATE';
              const sourceLabel = diff.message.isGroup ? 'Grup' : 'Chat pribadi';
              const editHash = crypto.createHash('sha1').update(diff.after).digest('hex').slice(0, 8);
              const dedupEditId = `antiedit:${waMessageId}:${editHash}`;
              const res = resolveFeatureDestinations(account.config, 'anti_edit', this.connectedJid, {
                connectedName: this.sock?.user?.name ?? null,
              });
              if (res.status === 'BLOCKED_CONFIG') {
                this.recordForwardingHistory({
                  prefix: 'ae',
                  feature: 'anti_edit',
                  sourceType,
                  sourceChatId: chatId,
                  sourceMessageId: dedupEditId,
                  senderJid: diff.message.senderJid,
                  destinationJid: 'BLOCKED_CONFIG',
                  destinationLabel: 'Belum dikonfigurasi',
                  kind: diff.message.kind,
                  status: 'BLOCKED_CONFIG',
                  error: res.blockedReason ?? 'OWNER_DESTINATION_NOT_CONFIGURED',
                });
                this.logger.warn(
                  'WhatsAppRuntime',
                  `Anti-Edit notification skipped (${res.blockedReason ?? 'OWNER_DESTINATION_NOT_CONFIGURED'}).`,
                  this.accountId
                );
              } else {
                const groupName = diff.message.isGroup
                  ? this.db.getConversationDisplayName(this.accountId, chatId)
                  : null;
                for (const destItem of res.destinations) {
                  if (this.db.hasAutoForwardSent(this.accountId, dedupEditId, destItem.jid)) continue;
                  const destLabel = this.resolveDestinationDisplayLabel(account, destItem.jid, destItem.label);
                  this.recordForwardingHistory({
                    prefix: 'ae',
                    feature: 'anti_edit',
                    sourceType,
                    sourceChatId: chatId,
                    sourceMessageId: dedupEditId,
                    senderJid: diff.message.senderJid,
                    destinationJid: destItem.jid,
                    destinationLabel: destLabel,
                    kind: diff.message.kind,
                    status: 'PROCESSING',
                  });
                  const alertParams: WaAgentAlertParams = {
                    eventType: 'anti_edit',
                    recipient: this.resolveAlertRecipientLabel(account, destItem.jid),
                    sender: this.resolveAlertSenderLabel(diff.message.senderJid, diff.message.senderName),
                    sourceLabel,
                    destinationLabel: destLabel,
                    timestampMs: diff.message.timestampMs,
                    kindLabel: formatAlertMediaKindLabel(diff.message.kind, { mimeType: diff.message.media?.mimeType }),
                    editBefore: diff.before,
                    editAfter: diff.after,
                    groupName,
                  };
                  const delivery = await this.sendAlertWithOptionalMedia(destItem.jid, alertParams, null).catch((err) => {
                    this.logger.warn(
                      'WhatsAppRuntime',
                      `Anti-Edit delivery failed: ${sanitizeErrorMessage(err)}`,
                      this.accountId
                    );
                    return { confirmed: false, messageId: null, error: sanitizeErrorMessage(err) };
                  });
                  const ok = Boolean(delivery.confirmed && delivery.messageId);
                  this.recordForwardingHistory({
                    prefix: 'ae',
                    feature: 'anti_edit',
                    sourceType,
                    sourceChatId: chatId,
                    sourceMessageId: dedupEditId,
                    senderJid: diff.message.senderJid,
                    destinationJid: destItem.jid,
                    destinationLabel: destLabel,
                    kind: diff.message.kind,
                    status: ok ? 'SUCCESS' : 'FAILED',
                    waMessageId: ok ? delivery.messageId : null,
                    error: ok ? null : delivery.error ?? 'Unconfirmed delivery',
                  });
                  if (!ok) {
                    this.logger.warn(
                      'WhatsAppRuntime',
                      `Anti-Edit delivery unacknowledged for ${destItem.jid}.`,
                      this.accountId
                    );
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  async handleIncomingCalls(calls: Array<{ id: string; from: string; status: string }>): Promise<void> {
    const account = this.getAccount();
    if (!account?.config.antiCallEnabled || !this.sock) return;

    for (const call of calls) {
      if (call.status === 'offer') {
        try {
          await this.sock.rejectCall(call.id, call.from);
          this.logger.security('WhatsAppRuntime', `Rejected incoming call from ${call.from}.`, this.accountId);
        } catch (err) {
          this.logger.warn('WhatsAppRuntime', `Failed rejecting call: ${sanitizeErrorMessage(err)}`, this.accountId);
        }
      }
    }
  }

  async sendTextWithAck(
    chatId: string,
    text: string,
    quoted?: WAMessage,
    options?: { isAutomated?: boolean }
  ): Promise<{ message: StoredMessage; ackConfirmed: boolean; waMessageId: string | null }> {
    if (!this.sock || this.state !== 'CONNECTED') {
      throw new Error('WhatsApp account is not connected.');
    }
    const sent = await this.sock.sendMessage(chatId, { text }, quoted ? { quoted } : undefined);
    const ackId = sent?.key?.id ? String(sent.key.id) : null;
    const ackConfirmed = Boolean(ackId);
    const now = Date.now();
    if (ackConfirmed) {
      this.messagesSent += 1;
      this.sentTracker.add(ackId!);
    }
    const isGroup = chatId.endsWith('@g.us');
    const waMessageId = ackId ?? `unacked-${crypto.randomBytes(8).toString('hex')}`;
    const upsert = this.db.upsertMessage({
      id: `msg-${crypto.randomBytes(10).toString('hex')}`,
      accountId: this.accountId,
      chatId,
      chatType: isGroup ? 'GROUP' : chatId.endsWith('@broadcast') ? 'BROADCAST' : 'PRIVATE',
      displayName: '',
      waMessageId,
      senderJid: this.connectedJid ?? 'me@s.whatsapp.net',
      senderName: 'Me',
      fromMe: true,
      isAutomated: Boolean(options?.isAutomated),
      isGroup,
      kind: 'TEXT',
      text,
      timestampMs: now,
      receivedAt: now,
    });
    this.events.onMessage?.(upsert.message);
    this.emitSnapshot();
    return { message: upsert.message, ackConfirmed, waMessageId: ackId };
  }

  async sendText(
    chatId: string,
    text: string,
    quoted?: WAMessage,
    options?: { isAutomated?: boolean }
  ): Promise<StoredMessage> {
    const result = await this.sendTextWithAck(chatId, text, quoted, options);
    return result.message;
  }

  /**
   * Validates or sends a test message to the resolved Owner destination.
   * Dry-run ONLY by default (`confirmSend !== true`) — NEVER sends automatically without explicit approval.
   */
  async testOwnerDestination(options?: { confirmSend?: boolean }): Promise<{
    sent: boolean;
    dryRun: boolean;
    requiresConfirmation: boolean;
    ackConfirmed: boolean;
    waMessageId: string | null;
    destination: ReturnType<WhatsAppAccountRuntime['getOwnerDestination']>;
    connected: boolean;
    error: string | null;
  }> {
    const destination = this.getOwnerDestination();
    const connected = Boolean(this.sock && this.state === 'CONNECTED');
    if (destination.status !== 'READY' || !destination.jid) {
      return {
        sent: false,
        dryRun: true,
        requiresConfirmation: false,
        ackConfirmed: false,
        waMessageId: null,
        destination,
        connected,
        error: destination.error,
      };
    }
    if (!options?.confirmSend) {
      return {
        sent: false,
        dryRun: true,
        requiresConfirmation: true,
        ackConfirmed: false,
        waMessageId: null,
        destination,
        connected,
        error: null,
      };
    }
    if (!connected) {
      return {
        sent: false,
        dryRun: false,
        requiresConfirmation: false,
        ackConfirmed: false,
        waMessageId: null,
        destination,
        connected,
        error: 'Akun WhatsApp belum terhubung. Pengiriman test dibatalkan.',
      };
    }
    const account = this.getAccount();
    const delivery = await this.sendTextWithAck(
      destination.jid,
      `[WA AGENT Test Destination]\nMode: ${destination.mode}\nAkun: ${account?.label ?? this.accountId}\nTujuan terkonfirmasi.`,
      undefined,
      { isAutomated: true }
    );
    return {
      sent: delivery.ackConfirmed,
      dryRun: false,
      requiresConfirmation: false,
      ackConfirmed: delivery.ackConfirmed,
      waMessageId: delivery.waMessageId,
      destination,
      connected,
      error: delivery.ackConfirmed ? null : 'Pesan dikirim tanpa acknowledgement (key.id) dari WhatsApp.',
    };
  }

  /**
   * Fetches and caches a real WhatsApp profile picture URL via Baileys.
   * Never fabricates avatars. Returns `unavailable` or `restricted` when WhatsApp hides or omits a photo.
   */
  async getProfilePictureUrlCached(
    jid: string,
    forceRefresh = false
  ): Promise<{ url: string | null; status: AvatarStatus; cached: boolean }> {
    const cleanJid = normalizeBareJid(jid);
    if (!cleanJid || cleanJid === 'status@broadcast') {
      return { url: null, status: 'unavailable', cached: false };
    }

    const TTL_HIT_MS = 6 * 60 * 60 * 1000;
    const TTL_MISS_MS = 60 * 60 * 1000;
    const toLocalUrl = (fileName: string) =>
      `/api/accounts/${encodeURIComponent(this.accountId)}/avatar-file/${encodeURIComponent(fileName)}`;

    const cached = this.db.getAvatarCache(this.accountId, cleanJid);
    const localHit = cached?.localFile
      ? resolveLocalAvatarFile(this.db.dataDir, this.accountId, cached.localFile)
      : null;
    const now = Date.now();
    if (!forceRefresh && cached) {
      const age = now - cached.fetchedAt;
      if (cached.status === 'available' && age < TTL_HIT_MS) {
        if (localHit && cached.localFile) {
          return { url: toLocalUrl(cached.localFile), status: 'available', cached: true };
        }
        if (cached.url) {
          // Backfill local disk thumbnail in-place if missing
          const downloaded = await downloadAndCacheAvatar({
            dataDir: this.db.dataDir,
            accountId: this.accountId,
            jid: cleanJid,
            url: cached.url,
          });
          if (downloaded) {
            this.db.upsertAvatarCache(this.accountId, cleanJid, {
              url: cached.url,
              localFile: downloaded,
              status: 'available',
              error: null,
            });
            return { url: toLocalUrl(downloaded), status: 'available', cached: true };
          }
          return { url: cached.url, status: 'available', cached: true };
        }
      }
      if ((cached.status === 'unavailable' || cached.status === 'restricted') && age < TTL_MISS_MS) {
        return { url: null, status: cached.status, cached: true };
      }
    }

    if (!this.sock || this.state !== 'CONNECTED') {
      if (localHit && cached?.localFile) {
        return { url: toLocalUrl(cached.localFile), status: 'available', cached: true };
      }
      return {
        url: cached?.url ?? null,
        status: cached?.status ?? 'unknown',
        cached: Boolean(cached),
      };
    }

    const existingFlight = this.avatarInFlight.get(cleanJid);
    if (existingFlight) {
      const res = await existingFlight;
      return { ...res, cached: false };
    }

    const task = (async (): Promise<{ url: string | null; status: AvatarStatus }> => {
      try {
        const url = await this.sock!.profilePictureUrl(cleanJid, 'image');
        if (url && typeof url === 'string') {
          const downloaded = await downloadAndCacheAvatar({
            dataDir: this.db.dataDir,
            accountId: this.accountId,
            jid: cleanJid,
            url,
          });
          this.db.upsertAvatarCache(this.accountId, cleanJid, {
            url,
            localFile: downloaded,
            status: 'available',
            error: null,
          });
          return { url: downloaded ? toLocalUrl(downloaded) : url, status: 'available' };
        }
        this.db.upsertAvatarCache(this.accountId, cleanJid, { url: null, status: 'unavailable', error: null });
        return { url: null, status: 'unavailable' };
      } catch (err) {
        const msg = sanitizeErrorMessage(err).toLowerCase();
        const status: AvatarStatus =
          msg.includes('401') || msg.includes('forbidden') || msg.includes('not-authorized') || msg.includes('privacy')
            ? 'restricted'
            : 'unavailable';
        this.db.upsertAvatarCache(this.accountId, cleanJid, { url: null, status, error: msg.slice(0, 120) });
        return { url: null, status };
      } finally {
        this.avatarInFlight.delete(cleanJid);
      }
    })();

    this.avatarInFlight.set(cleanJid, task);
    const res = await task;
    return { ...res, cached: false };
  }

  async sendMedia(
    chatId: string,
    payload: {
      kind: 'image' | 'video' | 'audio' | 'sticker' | 'document';
      buffer: Buffer;
      mimeType: string;
      caption?: string;
      fileName?: string;
      ptt?: boolean;
      gifPlayback?: boolean;
    },
    quoted?: WAMessage
  ): Promise<MediaSendResult> {
    const targetJid = chatId.replace(/:\d+(@)/, '$1');
    if (!this.sock || this.state !== 'CONNECTED') {
      throw new Error('WhatsApp account is not connected.');
    }

    let content: Record<string, unknown>;
    if (payload.kind === 'image') {
      content = { image: payload.buffer, caption: payload.caption, mimetype: payload.mimeType };
    } else if (payload.kind === 'video') {
      content = {
        video: payload.buffer,
        caption: payload.caption,
        mimetype: payload.mimeType,
        ...(payload.gifPlayback ? { gifPlayback: true } : {}),
      };
    } else if (payload.kind === 'audio') {
      content = { audio: payload.buffer, mimetype: payload.mimeType, ptt: Boolean(payload.ptt) };
    } else if (payload.kind === 'sticker') {
      content = { sticker: payload.buffer, mimetype: payload.mimeType };
    } else {
      content = {
        document: payload.buffer,
        mimetype: payload.mimeType,
        fileName: payload.fileName ?? 'document.bin',
        caption: payload.caption,
      };
    }

    const sentMsg = await this.sock.sendMessage(targetJid, content as never, quoted ? { quoted } : undefined);
    const confirmedId = sentMsg?.key?.id ?? null;
    if (confirmedId) {
      this.sentTracker.add(confirmedId);
      this.messagesSent += 1;
      this.emitSnapshot();
    }
    return {
      messageId: confirmedId,
      confirmed: Boolean(confirmedId),
      targetJid,
      error: confirmedId ? null : 'WhatsApp did not return a confirmed message ID.',
    };
  }

  private detectMediaField(
    content: Record<string, unknown>
  ): 'imageMessage' | 'videoMessage' | 'audioMessage' | 'documentMessage' | 'stickerMessage' | null {
    for (const f of ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage'] as const) {
      if (content[f] && typeof content[f] === 'object') return f;
    }
    return null;
  }

  private mediaFieldToType(
    field: 'imageMessage' | 'videoMessage' | 'audioMessage' | 'documentMessage' | 'stickerMessage'
  ): 'image' | 'video' | 'audio' | 'document' | 'sticker' {
    if (field === 'imageMessage') return 'image';
    if (field === 'videoMessage') return 'video';
    if (field === 'audioMessage') return 'audio';
    if (field === 'documentMessage') return 'document';
    return 'sticker';
  }

  /**
   * Race-free, deduplicated View-Once media downloader & persistent cache writer.
   * Ensures concurrent pre-download, .vv/.retrieve/.save, and emoji-save reactions
   * share a single in-flight download promise per message ID per account.
   */
  private async downloadAndCacheViewOnce(
    waMsg: WAMessage,
    waMessageId: string,
    content: Record<string, unknown>,
    classified: ReturnType<typeof classifyMessage>,
    maxMb?: number
  ): Promise<Buffer | null> {
    // 1. Await existing in-flight download/read for this message ID (prevents duplicate CDN downloads & microtask races)
    const active = this.viewOnceInFlight.get(waMessageId);
    if (active) {
      return active;
    }

    // 2. Fast synchronous hit check on persistent ViewOnceCache index
    const hasCachedEntry = this.voCache.has(waMessageId);

    const field = this.detectMediaField(content);
    const mediaObj = getInnerMediaObject(content);
    if (!hasCachedEntry) {
      if (!field || !mediaObj) {
        this.setViewOnceStatus(waMessageId, 'PAYLOAD_UNAVAILABLE', {
          error: 'Message does not contain a supported media object.',
        });
        return null;
      }

      try {
        validateMediaPayload(content);
      } catch (err) {
        this.setViewOnceStatus(waMessageId, 'PAYLOAD_UNAVAILABLE', { error: sanitizeErrorMessage(err) });
        return null;
      }

      this.setViewOnceStatus(waMessageId, 'PAYLOAD_AVAILABLE', { error: null });

      if (!this.sock && !this.mediaDownloader) {
        this.setViewOnceStatus(waMessageId, 'PAYLOAD_UNAVAILABLE', {
          error: 'WhatsApp socket is not connected; cannot download media.',
        });
        return null;
      }

      this.setViewOnceStatus(waMessageId, 'DOWNLOAD_IN_PROGRESS', { error: null });
    }

    // Synchronously register the task promise BEFORE any await so concurrent commands never race past it.
    const cacheGen = this.cacheGeneration;
    let task!: Promise<Buffer | null>;
    task = (async (): Promise<Buffer | null> => {
      try {
        if (hasCachedEntry) {
          const existing = await this.voCache.read(waMessageId);
          if (cacheGen !== this.cacheGeneration) return null;
          if (existing && existing.length > 0) {
            this.setViewOnceStatus(waMessageId, 'DOWNLOAD_SUCCESS', { error: null, source: 'vocache' });
            return existing;
          }
          // Entry disappeared from disk — validate before falling through to network download
          if (!field || !mediaObj) {
            this.setViewOnceStatus(waMessageId, 'PAYLOAD_UNAVAILABLE', {
              error: 'Cached entry missing and message has no supported media object.',
            });
            return null;
          }
          try {
            validateMediaPayload(content);
          } catch (err) {
            this.setViewOnceStatus(waMessageId, 'PAYLOAD_UNAVAILABLE', { error: sanitizeErrorMessage(err) });
            return null;
          }
          if (!this.sock && !this.mediaDownloader) {
            this.setViewOnceStatus(waMessageId, 'PAYLOAD_UNAVAILABLE', {
              error: 'WhatsApp socket is not connected; cannot download media.',
            });
            return null;
          }
          this.setViewOnceStatus(waMessageId, 'DOWNLOAD_IN_PROGRESS', { error: null });
        }

        const wrappedMsg = {
          ...waMsg,
          message: content as WAMessage['message'],
        } as WAMessage;

        const buf = this.mediaDownloader
          ? await this.mediaDownloader(wrappedMsg)
          : ((await downloadMediaMessage(
              wrappedMsg,
              'buffer',
              {},
              { logger: this.silentLogger as never, reuploadRequest: this.sock!.updateMediaMessage }
            )) as Buffer);

        // If account logged out & cleared cache while downloading, never repopulate stale bytes/state.
        if (cacheGen !== this.cacheGeneration) return null;

        if (!buf || buf.length === 0) {
          this.setViewOnceStatus(waMessageId, 'DOWNLOAD_FAILED', {
            error: 'Downloader returned an empty media buffer.',
          });
          return null;
        }
        if (maxMb && buf.length > maxMb * 1024 * 1024) {
          this.setViewOnceStatus(waMessageId, 'DOWNLOAD_FAILED', {
            error: `Media size (${Math.round(buf.length / 1024)} KB) exceeds maxMb=${maxMb}.`,
          });
          return null;
        }

        if (field && field !== 'stickerMessage' && mediaObj) {
          const saved = await this.voCache.save({
            id: waMessageId,
            type: this.mediaFieldToType(field) as 'image' | 'video' | 'audio' | 'document',
            kind: classified.kind,
            mediaKeyField: field,
            mimeType: classified.mimeType ?? 'application/octet-stream',
            caption: classified.caption,
            fileName: classified.fileName,
            ptt: Boolean(mediaObj.ptt),
            buffer: buf,
          });
          if (cacheGen !== this.cacheGeneration) return null;
          if (saved) {
            this.logger.media('ViewOnceCache', `Cached view-once ${classified.kind} (${waMessageId}).`, this.accountId);
          }
        }

        this.setViewOnceStatus(waMessageId, 'DOWNLOAD_SUCCESS', { error: null, source: 'vocache' });
        return buf;
      } catch (err) {
        if (cacheGen !== this.cacheGeneration) return null;
        const classifiedErr = this.classifyDownloadError(err);
        this.setViewOnceStatus(waMessageId, classifiedErr.status, { error: classifiedErr.reason });
        this.logger.warn(
          'ViewOnceCache',
          `Download failed for ${waMessageId} [${classifiedErr.status}]: ${classifiedErr.reason}`,
          this.accountId
        );
        return null;
      } finally {
        if (this.viewOnceInFlight.get(waMessageId) === task) {
          this.viewOnceInFlight.delete(waMessageId);
        }
      }
    })();

    this.viewOnceInFlight.set(waMessageId, task);
    return task;
  }

  private async preDownloadViewOnce(
    waMsg: WAMessage,
    waMessageId: string,
    content: Record<string, unknown>,
    classified: ReturnType<typeof classifyMessage>,
    maxMb?: number
  ): Promise<void> {
    if (!this.sock && !this.mediaDownloader) return;
    const field = this.detectMediaField(content);
    if (!field || field === 'stickerMessage') return;
    await this.downloadAndCacheViewOnce(waMsg, waMessageId, content, classified, maxMb);
  }

  /**
   * Unified, deduplicated View Once forwarder used by Reaction and Single-Character Reply triggers.
   * - Strictly verifies the target is a genuine View Once message (never triggers on ordinary messages)
   * - Resolves destination explicitly (OWNER_DM / SELF_CHAT / CUSTOM_JID)
   * - Shares in-flight download & delivery promises (no duplicate downloads or duplicate sends)
   * - Never calls sock.readMessages() (preserves readReceiptPolicy: 'never')
   */
  public async forwardViewOnceToDestination(
    remoteJid: string,
    targetId: string,
    trigger: 'reaction' | 'reply' | 'autosave',
    account: AccountRecord,
    quotedRaw?: unknown
  ): Promise<{ delivered: boolean; status: ViewOnceDeliveryStatus; targetJid: string | null; messageId: string | null; error: string | null }> {
    if (!this.sock || this.state !== 'CONNECTED') {
      return { delivered: false, status: 'SEND_FAILED', targetJid: null, messageId: null, error: 'WhatsApp socket is not connected.' };
    }

    const ready = this.messageReady.get(targetId);
    if (ready) await ready;

    // Strict View Once guard — NEVER trigger on ordinary messages!
    if (!this.isGenuineViewOnceMessage(remoteJid, targetId, quotedRaw)) {
      return { delivered: false, status: 'NOT_ATTEMPTED', targetJid: null, messageId: null, error: 'Target message is not a View Once message.' };
    }

    const customVoRule = account.config.forwardingRouting?.view_once;
    const voTargets: Array<{ jid: string; label: string; modeLabel: string }> = [];
    let voBlockedReason: string | null = null;

    if (customVoRule?.mode === 'custom') {
      if (!customVoRule.enabled) {
        return { delivered: false, status: 'NOT_ATTEMPTED', targetJid: null, messageId: null, error: 'View Once forwarding is disabled.' };
      }
      const res = resolveFeatureDestinations(account.config, 'view_once', this.connectedJid, {
        connectedName: this.sock?.user?.name ?? null,
      });
      if (res.status !== 'READY' || res.destinations.length === 0) {
        voBlockedReason = res.blockedReason ?? 'OWNER_DESTINATION_NOT_CONFIGURED';
      } else {
        for (const d of res.destinations) {
          voTargets.push({
            jid: d.jid,
            label: this.resolveDestinationDisplayLabel(account, d.jid, d.label),
            modeLabel: `CUSTOM:${d.type}`,
          });
        }
      }
    } else {
      const destInfo = this.getViewOnceDestination(account);
      if (!destInfo.jid) {
        voBlockedReason = destInfo.error ?? 'OWNER_DESTINATION_NOT_CONFIGURED';
      } else {
        voTargets.push({
          jid: destInfo.jid,
          label: this.resolveDestinationDisplayLabel(account, destInfo.jid),
          modeLabel: destInfo.mode,
        });
      }
    }

    if (voTargets.length === 0) {
      this.setViewOnceDeliveryStatus(targetId, {
        status: 'DESTINATION_UNRESOLVED',
        trigger,
        targetJid: null,
        messageId: null,
        error: voBlockedReason,
      });
      this.recordForwardingHistory({
        prefix: 'vo',
        feature: 'view_once',
        sourceType: remoteJid.endsWith('@g.us') ? 'GROUP' : 'PRIVATE',
        sourceChatId: remoteJid,
        sourceMessageId: `viewonce:${targetId}`,
        senderJid: remoteJid,
        destinationJid: 'BLOCKED_CONFIG',
        destinationLabel: 'Belum dikonfigurasi',
        kind: 'IMAGE',
        status: 'BLOCKED_CONFIG',
        error: voBlockedReason,
      });
      this.logger.warn('ViewOnceDelivery', `${trigger} skipped for ${targetId}: ${voBlockedReason}`, this.accountId);
      return { delivered: false, status: 'DESTINATION_UNRESOLVED', targetJid: null, messageId: null, error: voBlockedReason };
    }

    const voIsGroup = remoteJid.endsWith('@g.us');
    const sourceType: 'GROUP' | 'PRIVATE' = voIsGroup ? 'GROUP' : 'PRIVATE';
    const sourceLabel = voIsGroup ? 'Grup' : 'Chat pribadi';
    const primaryTarget = voTargets[0];
    let anyDelivered = false;
    let lastStatus: ViewOnceDeliveryStatus = 'NOT_ATTEMPTED';
    let lastMessageId: string | null = null;
    let lastError: string | null = null;

    const inFlightDl = this.viewOnceInFlight.get(targetId);
    if (inFlightDl) await inFlightDl.catch(() => null);

    // Pre-resolve payload once so multi-target delivery never downloads twice.
    const storedVo = this.db.getMessageByWaId(this.accountId, remoteJid, targetId);
    const cachedMsgMeta = this.msgCache.get(remoteJid, targetId) ?? this.msgCache.find(targetId);
    const voSenderJid =
      storedVo?.senderJid ||
      cachedMsgMeta?.key?.participant ||
      (voIsGroup ? 'unknown@s.whatsapp.net' : remoteJid);
    const voSenderName = storedVo?.senderName || cachedMsgMeta?.pushName || null;
    const voTimestampMs =
      storedVo?.timestampMs ||
      (typeof cachedMsgMeta?.messageTimestamp === 'number'
        ? cachedMsgMeta.messageTimestamp * 1000
        : Number(cachedMsgMeta?.messageTimestamp ?? 0) * 1000) ||
      Date.now();
    const voGroupName = voIsGroup ? this.db.getConversationDisplayName(this.accountId, remoteJid) : null;

    let preparedMedia: {
      kind: 'image' | 'video' | 'audio' | 'sticker' | 'document';
      buffer: Buffer;
      mimeType: string;
      fileName?: string;
      ptt?: boolean;
      kindLabel: string;
      caption: string;
      msgKind: MessageKind;
    } | null = null;
    let prepError: string | null = null;

    try {
      const voBuf = await this.voCache.read(targetId);
      const voEntry = this.voCache.get(targetId);
      if (voBuf && voBuf.length > 0 && voEntry) {
        preparedMedia = {
          kind:
            voEntry.type === 'video' ? 'video' : voEntry.type === 'audio' ? 'audio' : voEntry.type === 'document' ? 'document' : 'image',
          buffer: voBuf,
          mimeType: voEntry.mimeType,
          fileName: voEntry.fileName ?? undefined,
          ptt: voEntry.ptt,
          kindLabel: formatAlertMediaKindLabel(voEntry.kind, {
            isViewOnce: true,
            mimeType: voEntry.mimeType,
            ptt: voEntry.ptt,
          }),
          caption: voEntry.caption ?? '',
          msgKind: voEntry.kind,
        };
      } else {
        const cachedMsg = cachedMsgMeta;
        const rawSource = cachedMsg?.message ?? quotedRaw;
        if (!rawSource) {
          prepError = 'Original View Once payload is unavailable or expired.';
        } else {
          const unwrapped = unwrapMessageContent(rawSource);
          const cls = classifyMessage(unwrapped.content);
          const field = this.detectMediaField(unwrapped.content);
          if (!field || field === 'stickerMessage') {
            prepError = 'Unsupported View Once media type.';
          } else {
            const dlMsg =
              cachedMsg ??
              ({
                key: { remoteJid, id: targetId },
                message: unwrapped.content as WAMessage['message'],
              } as WAMessage);
            const buf = await this.downloadAndCacheViewOnce(dlMsg, targetId, unwrapped.content, cls, account.config.maxMb);
            if (buf && buf.length > 0) {
              const t = this.mediaFieldToType(field);
              const innerObj = getInnerMediaObject(unwrapped.content);
              const isPtt = Boolean(innerObj?.ptt);
              preparedMedia = {
                kind: t === 'sticker' ? 'sticker' : t,
                buffer: buf,
                mimeType: cls.mimeType ?? 'application/octet-stream',
                fileName: cls.fileName ?? undefined,
                ptt: isPtt,
                kindLabel: formatAlertMediaKindLabel(cls.kind, {
                  isViewOnce: true,
                  mimeType: cls.mimeType,
                  ptt: isPtt,
                }),
                caption: cls.caption ?? '',
                msgKind: cls.kind,
              };
            } else {
              const dlState = this.viewOnceStates.get(targetId);
              prepError =
                dlState?.error ??
                `View Once media bytes unavailable [${dlState?.status ?? 'DOWNLOAD_FAILED'}]. No message was sent.`;
            }
          }
        }
      }
    } catch (err) {
      prepError = sanitizeErrorMessage(err);
    }

    for (const target of voTargets) {
      const dest = target.jid;
      const dedupKey = `${targetId}|${dest}`;
      const historyMsgId = `viewonce:${targetId}`;

      if (this.viewOnceDelivered.has(dedupKey)) {
        const prev = this.viewOnceDelivered.get(dedupKey)!;
        anyDelivered = true;
        lastStatus = 'SKIPPED_DUPLICATE';
        lastMessageId = prev.messageId;
        this.setViewOnceDeliveryStatus(targetId, {
          status: 'SKIPPED_DUPLICATE',
          trigger,
          targetJid: dest,
          messageId: prev.messageId,
          error: null,
        });
        continue;
      }

      const existingSend = this.viewOnceSendInFlight.get(dedupKey);
      if (existingSend) {
        const awaited = await existingSend.catch((err) => ({
          messageId: null,
          confirmed: false,
          targetJid: dest,
          error: sanitizeErrorMessage(err),
        }));
        if (awaited.confirmed) anyDelivered = true;
        lastStatus = awaited.confirmed ? 'SKIPPED_DUPLICATE' : 'SEND_FAILED';
        lastMessageId = awaited.messageId;
        lastError = awaited.error ?? null;
        continue;
      }

      if (!preparedMedia) {
        lastStatus = 'SEND_FAILED';
        lastError = prepError ?? 'View Once media bytes unavailable.';
        this.setViewOnceDeliveryStatus(targetId, {
          status: 'SEND_FAILED',
          trigger,
          targetJid: dest,
          messageId: null,
          error: lastError,
        });
        this.recordForwardingHistory({
          prefix: 'vo',
          feature: 'view_once',
          sourceType,
          sourceChatId: remoteJid,
          sourceMessageId: historyMsgId,
          senderJid: voSenderJid,
          destinationJid: dest,
          destinationLabel: target.label,
          kind: storedVo?.kind ?? 'IMAGE',
          status: 'FAILED',
          error: lastError,
        });
        continue;
      }

      this.setViewOnceDeliveryStatus(targetId, {
        status: 'PENDING',
        trigger,
        targetJid: dest,
        messageId: null,
        error: null,
      });
      this.recordForwardingHistory({
        prefix: 'vo',
        feature: 'view_once',
        sourceType,
        sourceChatId: remoteJid,
        sourceMessageId: historyMsgId,
        senderJid: voSenderJid,
        destinationJid: dest,
        destinationLabel: target.label,
        kind: preparedMedia.msgKind,
        status: 'PROCESSING',
      });

      const mediaToSend = preparedMedia;
      const sendTask = (async (): Promise<MediaSendResult> => {
        try {
          const voAlert: WaAgentAlertParams = {
            eventType: 'view_once',
            recipient: this.resolveAlertRecipientLabel(account, dest),
            sender: this.resolveAlertSenderLabel(voSenderJid, voSenderName),
            sourceLabel,
            destinationLabel: target.label,
            timestampMs: voTimestampMs,
            kindLabel: mediaToSend.kindLabel,
            body: mediaToSend.caption,
            hasMedia: true,
            groupName: voGroupName,
            fileName: mediaToSend.fileName ?? null,
            mimeType: mediaToSend.mimeType,
          };
          const res = await this.sendAlertWithOptionalMedia(dest, voAlert, {
            kind: mediaToSend.kind,
            buffer: mediaToSend.buffer,
            mimeType: mediaToSend.mimeType,
            fileName: mediaToSend.fileName,
            ptt: mediaToSend.ptt,
          });
          return {
            messageId: res.messageId,
            confirmed: res.confirmed,
            targetJid: dest,
            error: res.error,
          };
        } catch (err) {
          return { messageId: null, confirmed: false, targetJid: dest, error: sanitizeErrorMessage(err) };
        }
      })();

      this.viewOnceSendInFlight.set(dedupKey, sendTask);
      try {
        const result = await sendTask;
        if (result.confirmed && result.messageId) {
          anyDelivered = true;
          lastStatus = 'SENT_CONFIRMED';
          lastMessageId = result.messageId;
          this.viewOnceDelivered.set(dedupKey, { at: Date.now(), messageId: result.messageId });
          this.setViewOnceDeliveryStatus(targetId, {
            status: 'SENT_CONFIRMED',
            trigger,
            targetJid: dest,
            messageId: result.messageId,
            error: null,
          });
          this.recordForwardingHistory({
            prefix: 'vo',
            feature: 'view_once',
            sourceType,
            sourceChatId: remoteJid,
            sourceMessageId: historyMsgId,
            senderJid: voSenderJid,
            destinationJid: dest,
            destinationLabel: target.label,
            kind: mediaToSend.msgKind,
            status: 'SUCCESS',
            waMessageId: result.messageId,
          });
          this.logger.media('ViewOnceDelivery', `Delivered ${targetId} via ${trigger} to ${target.modeLabel} (id: ${result.messageId}).`, this.accountId);
        } else {
          lastStatus = 'SEND_FAILED';
          lastError = result.error ?? 'Delivery not confirmed by WhatsApp.';
          this.setViewOnceDeliveryStatus(targetId, {
            status: 'SEND_FAILED',
            trigger,
            targetJid: dest,
            messageId: null,
            error: lastError,
          });
          this.recordForwardingHistory({
            prefix: 'vo',
            feature: 'view_once',
            sourceType,
            sourceChatId: remoteJid,
            sourceMessageId: historyMsgId,
            senderJid: voSenderJid,
            destinationJid: dest,
            destinationLabel: target.label,
            kind: mediaToSend.msgKind,
            status: 'FAILED',
            error: lastError,
          });
          this.logger.warn('ViewOnceDelivery', `Failed delivering ${targetId} via ${trigger}: ${lastError}`, this.accountId);
        }
      } finally {
        if (this.viewOnceSendInFlight.get(dedupKey) === sendTask) {
          this.viewOnceSendInFlight.delete(dedupKey);
        }
      }
    }

    return {
      delivered: anyDelivered,
      status: lastStatus,
      targetJid: primaryTarget.jid,
      messageId: lastMessageId,
      error: anyDelivered ? null : lastError,
    };
  }

  // Read receipts are strictly disabled (policy: NEVER).
  // Kept only to fail closed if invoked by legacy callers.
  async markChatReadOnWhatsApp(
    _chatId: string,
    _messageIds?: string[]
  ): Promise<{ sentCount: number; keysCount: number }> {
    const check = canManualMarkRead('never');
    throw new Error(
      check.reason ?? 'Read receipts are strictly disabled (policy: NEVER).'
    );
  }

  async syncReadReceiptsPrivacy(mode: 'all' | 'none'): Promise<void> {
    if (mode !== 'none') {
      throw new Error('Only readReceiptsPrivacySync="none" is permitted under strict NEVER compliance.');
    }
    if (!this.sock || this.state !== 'CONNECTED') return;
    await this.sock.updateReadReceiptsPrivacy('none');
    this.logger.security('WhatsAppRuntime', 'Synced WhatsApp read receipts privacy to "none".', this.accountId);
  }

  private getStatusDir(): string {
    const dir = resolveSafeSubpath(this.db.dataDir, 'accounts', this.accountId, 'statuses');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private handleContactsSync(
    contacts: Array<{
      id?: string;
      lid?: string | null;
      phoneNumber?: string | null;
      pn?: string | null;
      name?: string | null;
      notify?: string | null;
      verifiedName?: string | null;
      imgUrl?: string | null;
    }>
  ): void {
    const account = this.getAccount();
    if (account && account.config.autoSyncContacts === false) {
      return;
    }
    let savedCount = 0;
    for (const c of contacts) {
      const rawJid = c.id?.trim();
      if (!rawJid || rawJid === 'status@broadcast' || rawJid.endsWith('@g.us')) continue;
      const isLid = rawJid.endsWith('@lid');
      const normalized = normalizeBareJid(rawJid) ?? rawJid;
      const phoneHint = (c.phoneNumber || c.pn || '').trim();
      const phone =
        (!isLid ? canonicalizePhoneDigits(normalized) : canonicalizePhoneDigits(phoneHint)) || null;
      const name = c.name?.trim() || null;
      const notify = c.notify?.trim() || null;
      const verifiedName = c.verifiedName?.trim() || null;
      this.db.upsertContact({
        accountId: this.accountId,
        jid: normalized,
        lid: c.lid?.trim() || (isLid ? normalized : null),
        phoneNumber: phone,
        name,
        notify,
        verifiedName,
        isSaved: Boolean(name),
      });
      if ('imgUrl' in c && c.imgUrl !== undefined) {
        this.db.invalidateAvatarCache(this.accountId, normalized);
      }
      savedCount += 1;
    }
    if (savedCount > 0) {
      this.db.updateSyncStatus(this.accountId, {
        totalContacts: this.db.getContactCount(this.accountId),
        lastSyncAt: Date.now(),
      });
    }
  }

  private handleChatsSync(
    chats: Array<{
      id?: string;
      name?: string | null;
      subject?: string | null;
      conversationTimestamp?: number | bigint | null;
    }>
  ): void {
    for (const ch of chats) {
      const chatId = ch.id?.trim();
      if (!chatId || chatId === 'status@broadcast') continue;
      const isGroup = chatId.endsWith('@g.us');
      const displayName = ch.name?.trim() || ch.subject?.trim() || '';
      const tsRaw = ch.conversationTimestamp;
      const tsNum = typeof tsRaw === 'bigint' ? Number(tsRaw) : Number(tsRaw ?? 0);
      const lastMessageAt = tsNum > 1_000_000_000_000 ? tsNum : tsNum > 0 ? tsNum * 1000 : 0;
      this.db.upsertConversationMetadata({
        accountId: this.accountId,
        chatId,
        chatType: isGroup ? 'GROUP' : 'PRIVATE',
        displayName,
        lastMessageAt,
      });
    }
  }

  async handleMessagingHistorySet(data: {
    chats?: Array<{ id?: string; name?: string | null; subject?: string | null; conversationTimestamp?: number | bigint | null }>;
    contacts?: Array<{ id?: string; lid?: string | null; name?: string | null; notify?: string | null; verifiedName?: string | null }>;
    messages?: WAMessage[];
    isLatest?: boolean;
  }): Promise<void> {
    this.db.updateSyncStatus(this.accountId, { state: 'syncing', lastError: null });
    try {
      const nameByChat = new Map<string, string>();
      if (data.contacts?.length) {
        this.handleContactsSync(data.contacts);
        for (const c of data.contacts) {
          const cid = c.id?.trim();
          const label = c.name?.trim() || c.verifiedName?.trim() || c.notify?.trim();
          if (cid && label) {
            nameByChat.set(normalizeBareJid(cid) ?? cid, label);
          }
        }
      }

      if (data.chats?.length) {
        this.handleChatsSync(data.chats);
        for (const ch of data.chats) {
          const cid = ch.id?.trim();
          const label = ch.name?.trim() || ch.subject?.trim();
          if (cid && label) {
            nameByChat.set(cid, label);
          }
        }
      }

      let recovered = 0;
      if (data.messages?.length) {
        const normalizedMsgs = data.messages
          .map((waMsg) => {
            const tsRaw = waMsg.messageTimestamp;
            const tsSec = typeof tsRaw === 'object' && tsRaw !== null && 'toNumber' in tsRaw
              ? (tsRaw as { toNumber: () => number }).toNumber()
              : Number(tsRaw ?? 0);
            const timestampMs = tsSec > 1_000_000_000_000 ? tsSec : tsSec > 0 ? tsSec * 1000 : Date.now();
            return { waMsg, timestampMs };
          })
          .sort((a, b) => a.timestampMs - b.timestampMs);

        for (const { waMsg, timestampMs } of normalizedMsgs) {
          const chatId = waMsg.key?.remoteJid;
          const waMessageId = waMsg.key?.id;
          if (!chatId || !waMessageId || chatId === 'status@broadcast') continue;
          const isGroup = chatId.endsWith('@g.us');
          const fromMe = Boolean(waMsg.key?.fromMe);
          const participantJid = isGroup ? waMsg.key?.participant ?? null : null;
          const senderJid = fromMe ? this.connectedJid ?? 'me@s.whatsapp.net' : participantJid ?? chatId;
          const senderDigits = normalizeDigits(senderJid.split(':')[0].split('@')[0]);
          const senderName =
            waMsg.pushName?.trim() ||
            nameByChat.get(normalizeBareJid(senderJid) ?? senderJid) ||
            senderDigits ||
            chatId.split('@')[0];
          const displayName =
            nameByChat.get(chatId) ||
            nameByChat.get(normalizeBareJid(chatId) ?? chatId) ||
            (isGroup ? chatId.split('@')[0] : (!fromMe ? waMsg.pushName?.trim() : '') || senderDigits || chatId.split('@')[0]);

          const { content, isViewOnce } = unwrapMessageContent(waMsg.message);
          const classified = classifyMessage(content);
          if (classified.kind === 'SYSTEM' && !classified.text) continue;

          // Note: WhatsApp history sync delivers metadata/thumbnails only; media binaries remain null until fetched.
          const res = this.db.upsertMessage({
            id: `hist-${crypto.randomBytes(8).toString('hex')}`,
            accountId: this.accountId,
            chatId,
            chatType: isGroup ? 'GROUP' : 'PRIVATE',
            displayName,
            waMessageId,
            senderJid,
            senderName,
            participantJid,
            fromMe,
            isGroup,
            kind: classified.kind,
            text: classified.text,
            caption: classified.caption,
            quoted: classified.quoted,
            isViewOnce,
            timestampMs,
            receivedAt: Date.now(),
            media: null,
          });
          if (res.inserted) {
            recovered += 1;
          }
        }
      }

      const prev = this.db.getSyncStatus(this.accountId);
      const nextState = data.isLatest ? 'complete' : 'partial';
      const totalChats = Math.max(prev.totalChats, data.chats?.length ?? 0);
      this.db.updateSyncStatus(this.accountId, {
        state: nextState,
        totalChats,
        totalContacts: this.db.getContactCount(this.accountId),
        oldMessagesRecovered: prev.oldMessagesRecovered + recovered,
        lastSyncAt: Date.now(),
        lastError: null,
      });
      this.logger.wa(
        'HistorySync',
        `History sync ${nextState}: recovered ${recovered} message(s), ${data.contacts?.length ?? 0} contact(s), ${data.chats?.length ?? 0} chat(s).`,
        this.accountId
      );
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      this.db.updateSyncStatus(this.accountId, { state: 'partial', lastError: msg, lastSyncAt: Date.now() });
      this.logger.warn('HistorySync', `History sync warning: ${msg}`, this.accountId);
    }
  }

  private async handleIncomingStatusBroadcast(
    waMsg: WAMessage,
    key: NonNullable<WAMessage['key']>,
    statusId: string,
    account: AccountRecord
  ): Promise<void> {
    const posterJid = normalizeBareJid(key.participant) || key.participant || 'unknown@s.whatsapp.net';
    const posterName = waMsg.pushName?.trim() || posterJid.split('@')[0];
    const prev = this.cachedStatuses.get(posterJid);
    this.cachedStatuses.set(posterJid, {
      jid: posterJid,
      name: posterName,
      count: (prev?.count ?? 0) + 1,
      latestAt: Date.now(),
    });
    if (this.cachedStatuses.size > 200) {
      const oldest = this.cachedStatuses.keys().next().value;
      if (oldest) this.cachedStatuses.delete(oldest);
    }

    const { content } = unwrapMessageContent(waMsg.message);
    const classified = classifyMessage(content);
    const existing = this.db.getStatusItem(this.accountId, statusId);

    // Strict privacy compliance: never send WhatsApp read receipts for status feeds.

    // 1. Auto Like Status (default OFF, ❤️, dedup ON, whitelist/blacklist precedence)
    let liked = existing?.liked ?? false;
    let likedEmoji = existing?.likedEmoji ?? null;
    if (account.config.autoLikeStatus === true && !liked && this.sock && !key.fromMe) {
      const likeLists = this.db.getEffectiveAccessLists(this.accountId, 'auto_like');
      const likeAllowed = evaluateAccessList({
        target: posterJid,
        whitelist: likeLists.whitelist,
        blacklist: likeLists.blacklist,
        whitelistEnabled: Boolean(account.config.autoLikeWhitelistEnabled),
        blacklistEnabled: Boolean(account.config.autoLikeBlacklistEnabled),
      });
      if (likeAllowed.allowed) {
        const emoji = (account.config.autoLikeEmoji || '❤️').trim() || '❤️';
        try {
          await this.sock.sendMessage(
            'status@broadcast',
            { react: { key, text: emoji } },
            { statusJidList: [posterJid] } as never
          );
          liked = true;
          likedEmoji = emoji;
        } catch (err) {
          this.logger.warn('AutoLike', `Failed reacting to status from ${posterJid}: ${sanitizeErrorMessage(err)}`, this.accountId);
        }
      }
    }

    // 2. Auto Download Status (per-account photo/video filter, whitelist/blacklist, dedup, AND forward real media to Owner)
    let downloaded = existing?.downloaded ?? false;
    let localPath = existing?.localPath ?? null;
    let fileName = existing?.fileName ?? null;
    let mimeType = existing?.mimeType ?? classified.mimeType;
    let sizeBytes = existing?.sizeBytes ?? 0;
    let freshBuffer: Buffer | null = null;

    const kindMatch =
      (classified.kind === 'IMAGE' && account.config.autoDownloadStatusPhoto !== false) ||
      (classified.kind === 'VIDEO' && account.config.autoDownloadStatusVideo !== false);

    const statusTimestampMs =
      typeof waMsg.messageTimestamp === 'number'
        ? waMsg.messageTimestamp * 1000
        : Number(waMsg.messageTimestamp ?? 0) * 1000 || existing?.createdAt || Date.now();

    if (account.config.autoDownloadStatus && kindMatch && this.sock) {
      const dlLists = this.db.getEffectiveAccessLists(this.accountId, 'auto_download');
      const dlAllowed = evaluateAccessList({
        target: posterJid,
        whitelist: dlLists.whitelist,
        blacklist: dlLists.blacklist,
        whitelistEnabled: Boolean(account.config.autoDownloadStatusWhitelistEnabled),
        blacklistEnabled: Boolean(account.config.autoDownloadStatusBlacklistEnabled),
      });
      if (dlAllowed.allowed && !downloaded) {
        try {
          const wrappedStatusMsg = { ...waMsg, message: content as WAMessage['message'] };
          const buf = this.mediaDownloader
            ? await this.mediaDownloader(wrappedStatusMsg)
            : ((await downloadMediaMessage(
                wrappedStatusMsg,
                'buffer',
                {},
                { logger: this.silentLogger as never, reuploadRequest: this.sock.updateMediaMessage }
              )) as Buffer);
          if (buf && buf.length > 0) {
            const ext = extFromMime(classified.mimeType || (classified.kind === 'VIDEO' ? 'video/mp4' : 'image/jpeg'));
            const diskName = `st-${statusId.replace(/[^A-Za-z0-9_-]/g, '')}.${ext}`;
            const absPath = resolveSafeSubpath(this.getStatusDir(), diskName);
            fs.writeFileSync(absPath, buf);
            freshBuffer = buf;
            localPath = diskName;
            fileName = diskName;
            mimeType = classified.mimeType || (classified.kind === 'VIDEO' ? 'video/mp4' : 'image/jpeg');
            sizeBytes = buf.length;
            downloaded = true;
          }
        } catch (err) {
          this.logger.warn('AutoDownloadStatus', `Failed downloading status ${statusId}: ${sanitizeErrorMessage(err)}`, this.accountId);
        }
      }

      // Forward downloaded status media + metadata via centralized Pusat Penerusan routing (deduped across reconnects)
      if (dlAllowed.allowed && downloaded && localPath && !key.fromMe) {
        const dedupStatusKey = `status:${statusId}`;
        const res = resolveFeatureDestinations(account.config, 'status_download', this.connectedJid, {
          connectedName: this.sock?.user?.name ?? null,
        });
        if (res.status === 'BLOCKED_CONFIG') {
          this.recordForwardingHistory({
            prefix: 'stf',
            feature: 'status_download',
            sourceType: 'STATUS',
            sourceChatId: 'status@broadcast',
            sourceMessageId: dedupStatusKey,
            senderJid: posterJid,
            destinationJid: 'BLOCKED_CONFIG',
            destinationLabel: 'Belum dikonfigurasi',
            kind: classified.kind,
            status: 'BLOCKED_CONFIG',
            error: res.blockedReason ?? 'OWNER_DESTINATION_NOT_CONFIGURED',
          });
          this.logger.warn(
            'AutoDownloadStatus',
            `Status forward skipped (${res.blockedReason ?? 'OWNER_DESTINATION_NOT_CONFIGURED'}).`,
            this.accountId
          );
        } else if (res.destinations.length > 0) {
          const resolvedMime = mimeType || (classified.kind === 'VIDEO' ? 'video/mp4' : 'image/jpeg');
          const mediaPayload = freshBuffer
            ? {
                kind: classified.kind === 'VIDEO' ? ('video' as const) : ('image' as const),
                buffer: freshBuffer,
                mimeType: resolvedMime,
                fileName: fileName ?? undefined,
              }
            : this.resolveLocalMediaSendPayload({
                dir: 'statuses',
                localPath,
                kind: classified.kind,
                mimeType: resolvedMime,
                fileName,
              });
          if (mediaPayload) {
            const statusCaption = classified.caption || existing?.caption || '';
            for (const destItem of res.destinations) {
              if (this.db.hasAutoForwardSent(this.accountId, dedupStatusKey, destItem.jid)) continue;
              const destLabel = this.resolveDestinationDisplayLabel(account, destItem.jid, destItem.label);
              this.recordForwardingHistory({
                prefix: 'stf',
                feature: 'status_download',
                sourceType: 'STATUS',
                sourceChatId: 'status@broadcast',
                sourceMessageId: dedupStatusKey,
                senderJid: posterJid,
                destinationJid: destItem.jid,
                destinationLabel: destLabel,
                kind: classified.kind,
                status: 'PROCESSING',
              });
              const statusAlert: WaAgentAlertParams = {
                eventType: 'status_download',
                recipient: this.resolveAlertRecipientLabel(account, destItem.jid),
                sender: this.resolveAlertSenderLabel(posterJid, posterName),
                sourceLabel: 'Status WhatsApp',
                destinationLabel: destLabel,
                timestampMs: statusTimestampMs,
                kindLabel: formatAlertMediaKindLabel(classified.kind, { isStatus: true, mimeType: resolvedMime }),
                body: statusCaption,
                hasMedia: true,
                mimeType: resolvedMime,
              };
              const delivery = await this.sendAlertWithOptionalMedia(destItem.jid, statusAlert, mediaPayload).catch(
                (err) => {
                  this.logger.warn(
                    'AutoDownloadStatus',
                    `Failed forwarding status ${statusId}: ${sanitizeErrorMessage(err)}`,
                    this.accountId
                  );
                  return { confirmed: false, messageId: null, error: sanitizeErrorMessage(err) };
                }
              );
              const ok = Boolean(delivery.confirmed && delivery.messageId);
              this.recordForwardingHistory({
                prefix: 'stf',
                feature: 'status_download',
                sourceType: 'STATUS',
                sourceChatId: 'status@broadcast',
                sourceMessageId: dedupStatusKey,
                senderJid: posterJid,
                destinationJid: destItem.jid,
                destinationLabel: destLabel,
                kind: classified.kind,
                status: ok ? 'SUCCESS' : 'FAILED',
                waMessageId: ok ? delivery.messageId : null,
                error: ok ? null : delivery.error ?? 'Unconfirmed delivery',
              });
            }
          }
        }
      }
    }

    this.db.upsertStatusItem({
      id: existing?.id ?? `si-${crypto.randomBytes(6).toString('hex')}`,
      accountId: this.accountId,
      statusId,
      posterJid,
      posterName,
      kind: classified.kind,
      mimeType,
      fileName,
      localPath,
      sizeBytes,
      caption: classified.caption || (classified.kind === 'TEXT' ? classified.text : null),
      liked,
      likedEmoji,
      downloaded,
    });
  }

  private appendChannelAudit(entries: ChannelAuditEntry[]): void {
    if (!entries.length) return;
    const sanitized = entries.map((e) => ({
      ...e,
      message: sanitizeErrorMessage(e.message ?? ''),
    }));
    this.channelAuditLog.push(...sanitized);
    if (this.channelAuditLog.length > 200) {
      this.channelAuditLog = this.channelAuditLog.slice(this.channelAuditLog.length - 200);
    }
    try {
      this.db.appendChannelAuditLogs?.(this.accountId, sanitized, 200);
    } catch {
      // Never let audit persistence failures interrupt runtime lifecycle
    }
  }

  /** Read-only local subscription state inspection (never hits WhatsApp network). */
  getOfficialChannelSubscriptionStates() {
    return this.db.listChannelFollowStates(this.accountId);
  }

  /** Exposes live integrity, in-flight lock, rich 7-status summary, and bounded audit log for dashboard/API. */
  getOfficialChannelStatusSnapshot() {
    const integrity = verifyChannelIntegrity(this.channelIntegrityOptions);
    this.lastChannelIntegrity = integrity;
    return {
      integrity,
      inFlight: this.channelFollowInFlight !== null,
      connectionState: this.state,
      summary: this.channelRunSummary,
      auditLog: this.channelAuditLog.slice(-50),
      states: this.db.listChannelFollowStates(this.accountId),
    };
  }

  /** Waits for any in-flight Auto Follow reconciliation (useful for deterministic tests and graceful shutdown). */
  async waitForChannelFollowIdle(): Promise<ChannelReconcileSummary | null> {
    if (!this.channelFollowInFlight) return this.channelRunSummary;
    return this.channelFollowInFlight.promise;
  }

  /** Read-only newsletterMetadata inspection (NEVER calls newsletterFollow, fail-closed on invalid manifest). */
  async inspectOfficialChannelsMetadata(options?: {
    includeRawDiagnostic?: boolean;
    variant?: WMexMetadataVariant;
  }): Promise<
    Array<{
      jid: string;
      channelName: string;
      channelState?: string | null;
      viewerRole: string | null;
      status: 'subscribed' | 'not_subscribed' | 'not_found' | 'unknown' | 'error';
      error: string | null;
      mexDiagnostic?: WMexRawDiagnostic;
    }>
  > {
    const integrity = verifyChannelIntegrity(this.channelIntegrityOptions);
    this.lastChannelIntegrity = integrity;
    if (!integrity.ok) {
      throw new Error(`${integrity.code}: ${integrity.reason}`);
    }
    if (!this.sock || this.state !== 'CONNECTED') {
      throw new Error('WhatsApp account must be CONNECTED to inspect channel metadata.');
    }
    const sock = this.sock;
    const gen = this.socketGeneration;
    const isActive = () =>
      !this.stopping &&
      gen === this.socketGeneration &&
      this.sock === sock &&
      this.state === 'CONNECTED';

    const existing = new Map(
      this.db.listChannelFollowStates(this.accountId).map((s) => [s.channelJid, s])
    );
    const sockAny = sock as unknown as {
      newsletterMetadata?: (type: 'jid' | 'invite', key: string) => Promise<unknown>;
    } & WMexSocketLike;

    const results: Array<{
      jid: string;
      channelName: string;
      channelState?: string | null;
      viewerRole: string | null;
      existenceStatus: 'EXISTS' | 'NOT_FOUND' | 'UNKNOWN';
      metadataStatus: 'ACTIVE' | 'NON_EXISTING' | 'UNKNOWN';
      subscriptionStatus: 'SUBSCRIBER' | 'GUEST' | 'UNKNOWN';
      evidenceSource: string | null;
      inSubscribedList: boolean | null;
      status: 'subscribed' | 'not_subscribed' | 'not_found' | 'unknown' | 'error';
      error: string | null;
      mexDiagnostic?: WMexRawDiagnostic;
    }> = [];

    const wantRaw = Boolean(options?.includeRawDiagnostic);
    const variant: WMexMetadataVariant = options?.variant ?? 'full';

    let subscribedCachePromise: Promise<WMexSubscribedDecodeResult | null> | null = null;
    const getSubscribedListOnce = async (): Promise<WMexSubscribedDecodeResult | null> => {
      if (typeof sockAny.query !== 'function') return null;
      if (!subscribedCachePromise) {
        subscribedCachePromise = executeReadOnlyWMexSubscribedQuery(sockAny).catch(() => null);
      }
      return subscribedCachePromise;
    };

    const runReadOnlyArgoCheck = async (
      jid: string,
      initialName: string,
      probeVariant: WMexMetadataVariant
    ) => {
      let channelName = initialName;
      const decoded = await executeReadOnlyWMexMetadataQuery(sockAny, jid, { variant: probeVariant });
      if (decoded.ok) {
        const parsed = extractSubscriptionStateFromMetadata(decoded.data);
        if (parsed.channelName) channelName = parsed.channelName;
        const metadataStatus =
          parsed.channelState === 'ACTIVE'
            ? 'ACTIVE'
            : parsed.channelState === 'NON_EXISTING' || parsed.errorCategory === 'not_found'
              ? 'NON_EXISTING'
              : 'UNKNOWN';
        const existenceStatus =
          metadataStatus === 'NON_EXISTING'
            ? 'NOT_FOUND'
            : metadataStatus === 'ACTIVE' ||
                parsed.subscription === 'SUBSCRIBED' ||
                parsed.subscription === 'UNSUBSCRIBED'
              ? 'EXISTS'
              : 'UNKNOWN';
        const subscriptionStatus =
          parsed.subscription === 'SUBSCRIBED'
            ? 'SUBSCRIBER'
            : parsed.subscription === 'UNSUBSCRIBED'
              ? 'GUEST'
              : 'UNKNOWN';
        const status =
          parsed.errorCategory === 'not_found'
            ? 'not_found'
            : parsed.subscription === 'SUBSCRIBED'
              ? 'subscribed'
              : parsed.subscription === 'UNSUBSCRIBED'
                ? 'not_subscribed'
                : 'unknown';
        return {
          jid,
          channelName,
          channelState: parsed.channelState ?? null,
          viewerRole: parsed.viewerRole,
          existenceStatus,
          metadataStatus,
          subscriptionStatus,
          evidenceSource: `w:mex_${decoded.format}`,
          inSubscribedList: null,
          status,
          error: parsed.error,
          ...(wantRaw ? { mexDiagnostic: decoded.diagnostic } : {}),
        } as const;
      }

      if (!wantRaw && decoded.format === 'argo_error' && decoded.statusCode === 405) {
        // Confirm existence/name via strictly read-only no_viewer query; try xwa2_newsletter_subscribed once.
        const infoDecoded = await executeReadOnlyWMexMetadataQuery(sockAny, jid, { variant: 'no_viewer' });
        if (infoDecoded.ok) {
          const infoParsed = extractSubscriptionStateFromMetadata(infoDecoded.data);
          if (infoParsed.channelName) channelName = infoParsed.channelName;
          if (infoParsed.errorCategory === 'not_found') {
            return {
              jid,
              channelName,
              channelState: 'NON_EXISTING',
              viewerRole: null,
              existenceStatus: 'NOT_FOUND',
              metadataStatus: 'NON_EXISTING',
              subscriptionStatus: 'UNKNOWN',
              evidenceSource: 'w:mex_argo_no_viewer',
              inSubscribedList: null,
              status: 'not_found',
              error: infoParsed.error,
            } as const;
          }
          const metadataStatus = infoParsed.channelState === 'ACTIVE' ? 'ACTIVE' : 'UNKNOWN';
          const existenceStatus = metadataStatus === 'ACTIVE' ? 'EXISTS' : 'UNKNOWN';
          const subRes = await getSubscribedListOnce();
          if (subRes && subRes.ok) {
            const membership = classifySubscribedMembership(jid, subRes.items);
            if (membership.channelName && !infoParsed.channelName) {
              channelName = membership.channelName;
            }
            if (membership.subscription === 'SUBSCRIBED') {
              return {
                jid,
                channelName,
                channelState: infoParsed.channelState ?? membership.channelState,
                viewerRole: membership.viewerRole,
                existenceStatus: 'EXISTS',
                metadataStatus,
                subscriptionStatus: 'SUBSCRIBER',
                evidenceSource: membership.evidenceSource,
                inSubscribedList: true,
                status: 'subscribed',
                error: null,
              } as const;
            }
            return {
              jid,
              channelName,
              channelState: infoParsed.channelState ?? membership.channelState,
              viewerRole: membership.viewerRole,
              existenceStatus,
              metadataStatus,
              subscriptionStatus: 'UNKNOWN',
              evidenceSource: 'w:mex_405+xwa2_newsletter_subscribed',
              inSubscribedList: membership.inSubscribedList,
              status: 'unknown',
              error: `WhatsApp w:mex rejected fetch_viewer_metadata (405 Not Allowed)${infoParsed.channelState ? `, channel state=${infoParsed.channelState}` : ''}; ${membership.reason}`,
            } as const;
          }
          return {
            jid,
            channelName,
            channelState: infoParsed.channelState ?? null,
            viewerRole: null,
            existenceStatus,
            metadataStatus,
            subscriptionStatus: 'UNKNOWN',
            evidenceSource: 'w:mex_argo_no_viewer',
            inSubscribedList: null,
            status: 'unknown',
            error: `WhatsApp w:mex rejected fetch_viewer_metadata (405 Not Allowed)${infoParsed.channelState ? `, channel state=${infoParsed.channelState}` : ''}; viewer_metadata unavailable, refusing blind follow.`,
          } as const;
        }
      }

      return {
        jid,
        channelName,
        channelState: null,
        viewerRole: null,
        existenceStatus: decoded.category === 'not_found' ? 'NOT_FOUND' : 'UNKNOWN',
        metadataStatus: decoded.category === 'not_found' ? 'NON_EXISTING' : 'UNKNOWN',
        subscriptionStatus: 'UNKNOWN',
        evidenceSource: `w:mex_${decoded.format}`,
        inSubscribedList: null,
        status: decoded.category === 'not_found' ? 'not_found' : 'error',
        error: decoded.error,
        ...(wantRaw ? { mexDiagnostic: decoded.diagnostic } : {}),
      } as const;
    };

    for (let i = 0; i < integrity.channels.length; i += 1) {
      if (!isActive()) break;
      const jid = integrity.channels[i];
      const prev = existing.get(jid);
      let channelName = prev?.channelName || `WA AGENT Official Channel #${i + 1}`;

      if (wantRaw && typeof sockAny.query === 'function') {
        try {
          results.push(await runReadOnlyArgoCheck(jid, channelName, variant));
        } catch (err) {
          results.push({
            jid,
            channelName,
            channelState: null,
            viewerRole: null,
            existenceStatus: 'UNKNOWN',
            metadataStatus: 'UNKNOWN',
            subscriptionStatus: 'UNKNOWN',
            evidenceSource: 'w:mex_argo_error',
            inSubscribedList: null,
            status: 'error',
            error: sanitizeErrorMessage(err),
          });
        }
        continue;
      }

      if (typeof sockAny.newsletterMetadata !== 'function') {
        results.push({
          jid,
          channelName,
          channelState: null,
          viewerRole: null,
          existenceStatus: 'UNKNOWN',
          metadataStatus: 'UNKNOWN',
          subscriptionStatus: 'UNKNOWN',
          evidenceSource: 'unavailable',
          inSubscribedList: null,
          status: 'unknown',
          error: 'newsletterMetadata API unavailable in current Baileys socket.',
        });
        continue;
      }
      try {
        const rawMeta = await sockAny.newsletterMetadata('jid', jid);
        const parsed = extractSubscriptionStateFromMetadata(rawMeta);
        if (parsed.channelName) channelName = parsed.channelName;
        const metadataStatus =
          parsed.channelState === 'ACTIVE'
            ? 'ACTIVE'
            : parsed.channelState === 'NON_EXISTING' || parsed.errorCategory === 'not_found'
              ? 'NON_EXISTING'
              : 'UNKNOWN';
        const existenceStatus =
          metadataStatus === 'NON_EXISTING'
            ? 'NOT_FOUND'
            : metadataStatus === 'ACTIVE' ||
                parsed.subscription === 'SUBSCRIBED' ||
                parsed.subscription === 'UNSUBSCRIBED'
              ? 'EXISTS'
              : 'UNKNOWN';
        const subscriptionStatus =
          parsed.subscription === 'SUBSCRIBED'
            ? 'SUBSCRIBER'
            : parsed.subscription === 'UNSUBSCRIBED'
              ? 'GUEST'
              : 'UNKNOWN';
        results.push({
          jid,
          channelName,
          channelState: parsed.channelState ?? null,
          viewerRole: parsed.viewerRole,
          existenceStatus,
          metadataStatus,
          subscriptionStatus,
          evidenceSource: 'newsletterMetadata',
          inSubscribedList: null,
          status:
            parsed.errorCategory === 'not_found'
              ? 'not_found'
              : parsed.subscription === 'SUBSCRIBED'
                ? 'subscribed'
                : parsed.subscription === 'UNSUBSCRIBED'
                  ? 'not_subscribed'
                  : 'unknown',
          error: parsed.error,
        });
      } catch (err) {
        if (isBaileysBinaryMexJsonError(err) && typeof sockAny.query === 'function') {
          try {
            results.push(await runReadOnlyArgoCheck(jid, channelName, 'full'));
            continue;
          } catch (fallbackErr) {
            results.push({
              jid,
              channelName,
              channelState: null,
              viewerRole: null,
              existenceStatus: 'UNKNOWN',
              metadataStatus: 'UNKNOWN',
              subscriptionStatus: 'UNKNOWN',
              evidenceSource: 'w:mex_argo_error',
              inSubscribedList: null,
              status: 'error',
              error: sanitizeErrorMessage(fallbackErr),
            });
            continue;
          }
        }
        results.push({
          jid,
          channelName,
          channelState: null,
          viewerRole: null,
          existenceStatus: 'UNKNOWN',
          metadataStatus: 'UNKNOWN',
          subscriptionStatus: 'UNKNOWN',
          evidenceSource: 'newsletterMetadata_error',
          inSubscribedList: null,
          status: 'error',
          error: sanitizeErrorMessage(err),
        });
      }
    }

    return results;
  }

  /**
   * Manual reconciliation entry point (triggered from API/UI).
   * Still enforces fail-closed integrity verification, per-account locking, and UNKNOWN protection.
   */
  async followOfficialChannels(options?: {
    explicitUserConfirmation?: boolean;
    delayMs?: number;
    timeoutMs?: number;
    maxRetries?: number;
    backoffBaseMs?: number;
    sleepFn?: (ms: number) => Promise<void>;
  }): Promise<ChannelReconcileSummary | null> {
    if (options?.explicitUserConfirmation === false) {
      throw new Error('Explicit user confirmation cannot be false when invoking followOfficialChannels.');
    }
    return this.reconcileOfficialChannelFollows({
      trigger: 'manual_action',
      delayMs: options?.delayMs,
      timeoutMs: options?.timeoutMs,
      maxRetries: options?.maxRetries,
      backoffBaseMs: options?.backoffBaseMs,
      sleepFn: options?.sleepFn,
    });
  }

  /**
   * Reliable Auto Follow reconciliation for all 8 official WA AGENT channels.
   * Runs automatically on first_pairing & every reconnect, and on manual_action.
   * Guaranteed fail-closed, per-account locked, idempotent, retry/timeout/rate-limited, and audited.
   */
  async reconcileOfficialChannelFollows(options?: {
    trigger?: AutoFollowTrigger;
    explicitUserConfirmation?: boolean;
    delayMs?: number;
    timeoutMs?: number;
    maxRetries?: number;
    backoffBaseMs?: number;
    sleepFn?: (ms: number) => Promise<void>;
  }): Promise<ChannelReconcileSummary | null> {
    const trigger: AutoFollowTrigger = options?.trigger ?? 'manual_action';
    if (options?.explicitUserConfirmation === false) {
      this.logger.warn(
        'WhatsAppRuntime',
        'Skipped reconcileOfficialChannelFollows(): explicitUserConfirmation was set to false.',
        this.accountId
      );
      this.appendChannelAudit([
        {
          at: Date.now(),
          accountId: this.accountId,
          event: 'scheduler_skip',
          trigger,
          channelJid: 'lifecycle',
          status: 'UNKNOWN',
          integrityStatus: this.lastChannelIntegrity?.statusLabel,
          schedulerDecision: 'SKIP',
          viewerRole: null,
          attempts: 0,
          errorCategory: null,
          message: 'Scheduler skipped because explicitUserConfirmation was set to false.',
        },
      ]);
      return null;
    }

    if (!this.sock || this.state !== 'CONNECTED') {
      this.appendChannelAudit([
        {
          at: Date.now(),
          accountId: this.accountId,
          event: 'scheduler_skip',
          trigger,
          channelJid: 'lifecycle',
          status: 'UNKNOWN',
          integrityStatus: this.lastChannelIntegrity?.statusLabel,
          schedulerDecision: 'SKIP',
          viewerRole: null,
          attempts: 0,
          errorCategory: 'account_state',
          message: `Scheduler skipped because socket is not connected (state=${this.state}, hasSocket=${Boolean(this.sock)}).`,
        },
      ]);
      return null;
    }
    if (VERIFIED_CUYARA_CHANNELS.length === 0) {
      this.appendChannelAudit([
        {
          at: Date.now(),
          accountId: this.accountId,
          event: 'scheduler_skip',
          trigger,
          channelJid: 'lifecycle',
          status: 'UNKNOWN',
          integrityStatus: this.lastChannelIntegrity?.statusLabel,
          schedulerDecision: 'SKIP',
          viewerRole: null,
          attempts: 0,
          errorCategory: 'protocol',
          message: 'Scheduler skipped because no verified official channels are configured.',
        },
      ]);
      return null;
    }

    // Generation-bound per-account lock:
    // - Concurrent calls on the SAME active socket share one job (no duplicate follows).
    // - A stale lock left behind by a previous disconnected/replaced socket is cleared immediately.
    if (this.channelFollowInFlight) {
      const sameSocket =
        this.channelFollowInFlight.generation === this.socketGeneration &&
        this.channelFollowInFlight.sock === this.sock &&
        !this.stopping;
      if (sameSocket) {
        this.appendChannelAudit([
          {
            at: Date.now(),
            accountId: this.accountId,
            event: 'lock_deduplicated',
            trigger,
            channelJid: 'lifecycle',
            status: 'FOLLOWING',
            integrityStatus: this.lastChannelIntegrity?.statusLabel,
            schedulerDecision: 'DEDUPLICATED',
            viewerRole: null,
            attempts: 0,
            errorCategory: null,
            message: `Joined active Auto Follow job (${this.channelFollowInFlight.jobId}) on same socket generation=${this.socketGeneration}.`,
          },
        ]);
        return this.channelFollowInFlight.promise;
      }
      this.clearStaleChannelFollowLock('replaced_socket_generation');
    }

    const sock = this.sock;
    const gen = this.socketGeneration;
    const jobId = `af-${this.accountId}-${gen}-${++this.channelFollowJobSeq}`;
    const isActive = () =>
      !this.stopping &&
      gen === this.socketGeneration &&
      this.sock === sock &&
      this.state === 'CONNECTED';

    const existingList = this.db.listChannelFollowStates(this.accountId);
    const previousStates = new Map(
      existingList.map((s) => [
        s.channelJid,
        { channelName: s.channelName, attempts: s.attempts, status: s.status },
      ])
    );

    const run = async (): Promise<ChannelReconcileSummary | null> => {
      try {
        const summary = await runOfficialChannelAutoFollow({
          accountId: this.accountId,
          trigger,
          socket: sock as unknown as {
            newsletterMetadata?: (type: 'jid' | 'invite', key: string) => Promise<unknown>;
            newsletterFollow?: (jid: string) => Promise<unknown>;
          },
          isActive,
          integrityOptions: this.channelIntegrityOptions,
          delayMs: options?.delayMs ?? this.channelAutoFollowTiming?.delayMs,
          timeoutMs: options?.timeoutMs ?? this.channelAutoFollowTiming?.timeoutMs,
          maxRetries: options?.maxRetries ?? this.channelAutoFollowTiming?.maxRetries,
          backoffBaseMs: options?.backoffBaseMs ?? this.channelAutoFollowTiming?.backoffBaseMs,
          sleepFn: options?.sleepFn ?? this.channelAutoFollowTiming?.sleepFn,
          previousStates,
          onPersistState: (entry) => {
            this.db.upsertChannelFollowState({
              accountId: this.accountId,
              channelJid: entry.channelJid,
              channelName: entry.channelName,
              status: entry.status,
              attempts: entry.attempts,
              lastAttemptAt: entry.lastAttemptAt,
              lastError: entry.lastError,
            });
          },
          onLog: (level, message) => {
            if (level === 'ERROR') {
              this.logger.error('WhatsAppRuntime', message, this.accountId);
            } else if (level === 'WARN') {
              this.logger.warn('WhatsAppRuntime', message, this.accountId);
            } else {
              this.logger.wa('WhatsAppRuntime', message, this.accountId);
            }
          },
        });
        this.lastChannelIntegrity = summary.integrity;
        if (gen === this.socketGeneration) {
          this.channelRunSummary = summary;
        }
        this.appendChannelAudit(summary.auditEntries);

        // Schedule bounded retry within the active connected session for transient UNKNOWN/FAILED items.
        // Never retry on BLOCKED_INTEGRITY, stopped/disconnected sockets, or permanent errors (not_found/permission).
        const hasRetryableItem = summary.items.some(
          (item) =>
            (item.status === 'UNKNOWN' || item.status === 'FAILED') &&
            (item.errorCategory === 'network' ||
              item.errorCategory === 'timeout' ||
              item.errorCategory === 'rate_limited' ||
              item.errorCategory === 'unknown')
        );
        if (
          summary.integrity.ok &&
          !summary.aborted &&
          hasRetryableItem &&
          isActive() &&
          this.channelFollowSessionRetries < this.maxChannelFollowSessionRetries
        ) {
          this.channelFollowSessionRetries += 1;
          const retryBase = this.channelAutoFollowTiming?.retryScheduleBaseMs ?? 5_000;
          const retryDelayMs = Math.max(20, retryBase * Math.pow(2, this.channelFollowSessionRetries - 1));
          this.clearChannelFollowRetryTimer();
          this.appendChannelAudit([
            {
              at: Date.now(),
              accountId: this.accountId,
              event: 'scheduler_retry_scheduled',
              trigger,
              channelJid: 'lifecycle',
              status: 'UNKNOWN',
              integrityStatus: summary.integrity.statusLabel,
              schedulerDecision: 'RETRY_SCHEDULED',
              viewerRole: null,
              attempts: this.channelFollowSessionRetries,
              retryCount: this.channelFollowSessionRetries,
              errorCategory: 'network',
              message: `Scheduled Auto Follow retry #${this.channelFollowSessionRetries}/${this.maxChannelFollowSessionRetries} in ${retryDelayMs}ms due to transient UNKNOWN/FAILED channel(s).`,
            },
          ]);
          this.channelFollowRetryTimer = setTimeout(() => {
            this.channelFollowRetryTimer = null;
            if (!isActive()) return;
            void this.reconcileOfficialChannelFollows({ trigger: 'reconnect' }).catch((err) => {
              this.logger.warn(
                'WhatsAppRuntime',
                `Scheduled Auto Follow retry error: ${sanitizeErrorMessage(err)}`,
                this.accountId
              );
            });
          }, retryDelayMs);
          this.channelFollowRetryTimer.unref?.();
        }

        return summary;
      } catch (err) {
        const msg = sanitizeErrorMessage(err);
        this.logger.error('WhatsAppRuntime', `Auto Follow job ${jobId} crashed unexpectedly: ${msg}`, this.accountId);
        this.appendChannelAudit([
          {
            at: Date.now(),
            accountId: this.accountId,
            event: 'scheduler_error',
            trigger,
            channelJid: 'lifecycle',
            status: 'FAILED',
            integrityStatus: this.lastChannelIntegrity?.statusLabel,
            schedulerDecision: 'ABORT',
            viewerRole: null,
            attempts: 0,
            errorCategory: 'unknown',
            message: `Auto Follow job crashed cleanly (lock released): ${msg}`,
          },
        ]);
        return null;
      }
    };

    const promise = run().finally(() => {
      if (this.channelFollowInFlight?.jobId === jobId) {
        this.channelFollowInFlight = null;
      }
    });
    this.channelFollowInFlight = {
      jobId,
      generation: gen,
      sock,
      trigger,
      startedAt: Date.now(),
      promise,
    };
    return promise;
  }

  async publishStatus(payload: {
    kind: 'image' | 'video' | 'text';
    buffer?: Buffer;
    mimeType?: string;
    fileName?: string;
    caption?: string;
  }): Promise<{ ok: boolean; waMessageId: string | null; error: string | null }> {
    if (!this.sock || this.state !== 'CONNECTED') {
      throw new Error('WhatsApp account is not connected. Connect the account before publishing a status.');
    }
    const caption = (payload.caption || '').trim();
    const id = `stp-${crypto.randomBytes(6).toString('hex')}`;
    try {
      let sent: WAMessage | undefined;
      if (payload.kind === 'text') {
        if (!caption) throw new Error('Text status caption is required.');
        sent = await this.sock.sendMessage('status@broadcast', { text: caption });
      } else if (payload.kind === 'image') {
        if (!payload.buffer || payload.buffer.length === 0) throw new Error('Image buffer is empty.');
        sent = await this.sock.sendMessage('status@broadcast', {
          image: payload.buffer,
          mimetype: payload.mimeType || 'image/jpeg',
          caption: caption || undefined,
        });
      } else {
        if (!payload.buffer || payload.buffer.length === 0) throw new Error('Video buffer is empty.');
        sent = await this.sock.sendMessage('status@broadcast', {
          video: payload.buffer,
          mimetype: payload.mimeType || 'video/mp4',
          caption: caption || undefined,
        });
      }
      const waMessageId = sent?.key?.id ?? null;
      if (waMessageId) this.sentTracker.add(waMessageId);
      this.db.addStoryPublishRecord({
        id,
        accountId: this.accountId,
        kind: payload.kind,
        caption,
        mimeType: payload.mimeType ?? null,
        fileName: payload.fileName ?? null,
        sizeBytes: payload.buffer?.length ?? 0,
        waMessageId,
        status: 'PUBLISHED',
        error: null,
      });
      return { ok: true, waMessageId, error: null };
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      this.db.addStoryPublishRecord({
        id,
        accountId: this.accountId,
        kind: payload.kind,
        caption,
        mimeType: payload.mimeType ?? null,
        fileName: payload.fileName ?? null,
        sizeBytes: payload.buffer?.length ?? 0,
        waMessageId: null,
        status: 'FAILED',
        error: msg,
      });
      return { ok: false, waMessageId: null, error: msg };
    }
  }
}
