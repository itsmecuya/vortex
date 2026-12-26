/**
 * Reliable Auto Follow & Baileys Newsletter Protocol Adapter.
 *
 * Guarantees:
 * - Fail-closed cryptographic manifest verification BEFORE every check/follow.
 * - Safe parsing of Baileys newsletter responses (never assumes binary/Buffer is JSON).
 * - Distinguishes confirmed NOT subscribed (GUEST / NON_SUBSCRIBER) from UNKNOWN.
 *   Never treats UNKNOWN as UNFOLLOWED and never blindly follows when status fails.
 * - Supports First Pairing & Reconnect automatic reconciliation with per-account lock
 *   (anti-duplicate concurrent jobs), exponential backoff retry, timeout, and rate limiting.
 * - Honest audit logs and exact status tracking per channel:
 *   FOLLOWED | ALREADY_FOLLOWED | UNFOLLOWED | FOLLOWING | FAILED | UNKNOWN | BLOCKED_INTEGRITY
 */
import { sanitizeErrorMessage } from './logger.ts';
import {
  classifySubscribedMembership,
  executeReadOnlyWMexMetadataQuery,
  executeReadOnlyWMexSubscribedQuery,
  isBaileysBinaryMexJsonError,
  type WMexSocketLike,
  type WMexSubscribedDecodeResult,
} from './mexProtocol.ts';
import {
  verifyChannelIntegrity,
  type ChannelIntegrityResult,
  type ChannelStatusLabel,
  type VerifyChannelIntegrityOptions,
} from '../src/security/channelIntegrity.ts';

export type ChannelFollowStatus =
  | 'FOLLOWED'
  | 'ALREADY_FOLLOWED'
  | 'UNFOLLOWED'
  | 'FOLLOWING'
  | 'FAILED'
  | 'UNKNOWN'
  | 'NOT_FOUND'
  | 'BLOCKED_INTEGRITY';

export type ChannelExistenceStatus = 'EXISTS' | 'NOT_FOUND' | 'UNKNOWN';
export type ChannelMetadataStatus = 'ACTIVE' | 'NON_EXISTING' | 'UNKNOWN';
export type ChannelSubscriptionStatus = 'SUBSCRIBER' | 'GUEST' | 'UNKNOWN';

export type NewsletterErrorCategory =
  | 'network'
  | 'timeout'
  | 'protocol'
  | 'permission'
  | 'not_found'
  | 'rate_limited'
  | 'account_state'
  | 'unknown';

export type AutoFollowTrigger = 'first_pairing' | 'reconnect' | 'manual_action';

export interface BaileysNewsletterSocketLike {
  newsletterMetadata?: (type: 'jid' | 'invite', key: string) => Promise<unknown>;
  newsletterFollow?: (jid: string) => Promise<unknown>;
  query?: WMexSocketLike['query'];
  generateMessageTag?: WMexSocketLike['generateMessageTag'];
}

export type SchedulerDecision =
  | 'RUN'
  | 'SKIP'
  | 'ABORT'
  | 'BLOCKED'
  | 'DEFERRED'
  | 'RETRY_SCHEDULED'
  | 'DEDUPLICATED'
  | 'RESET';

export interface ChannelAuditEntry {
  at: number;
  accountId: string;
  trigger: AutoFollowTrigger;
  channelJid: string;
  status: ChannelFollowStatus;
  viewerRole: string | null;
  attempts: number;
  errorCategory: NewsletterErrorCategory | null;
  message: string;
  event?: string;
  integrityStatus?: ChannelStatusLabel;
  schedulerDecision?: SchedulerDecision;
  retryCount?: number;
  timeoutMs?: number;
  durationMs?: number;
}

export interface ChannelRunItemState {
  channelJid: string;
  channelName: string;
  status: ChannelFollowStatus;
  viewerRole: string | null;
  existenceStatus?: ChannelExistenceStatus;
  metadataStatus?: ChannelMetadataStatus;
  subscriptionStatus?: ChannelSubscriptionStatus;
  evidenceSource?: string | null;
  inSubscribedList?: boolean | null;
  attempts: number;
  retryCount: number;
  lastCheckedAt: number | null;
  lastFollowAt: number | null;
  lastResult: ChannelFollowStatus | null;
  lastError: string | null;
  errorCategory: NewsletterErrorCategory | null;
}

export interface ChannelReconcileSummary {
  accountId: string;
  trigger: AutoFollowTrigger;
  integrity: ChannelIntegrityResult;
  startedAt: number;
  finishedAt: number;
  aborted: boolean;
  counts: Record<ChannelFollowStatus, number>;
  items: ChannelRunItemState[];
  auditEntries: ChannelAuditEntry[];
}

export interface RunChannelAutoFollowOptions {
  accountId: string;
  trigger: AutoFollowTrigger;
  socket: BaileysNewsletterSocketLike | null;
  isActive: () => boolean;
  integrityOptions?: VerifyChannelIntegrityOptions;
  /** Inter-channel rate-limit delay in milliseconds (default: 1500ms). */
  delayMs?: number;
  /** Per-RPC timeout in milliseconds (default: 15000ms). */
  timeoutMs?: number;
  /** Maximum retries for transient errors (default: 2). */
  maxRetries?: number;
  /** Base exponential backoff delay in milliseconds (default: 500ms). */
  backoffBaseMs?: number;
  /** Optional hook to persist legacy-compatible DB row state. */
  onPersistState?: (entry: {
    channelJid: string;
    channelName: string;
    status: 'followed' | 'pending' | 'failed' | 'unverified_source';
    attempts: number;
    lastAttemptAt: number;
    lastError: string | null;
  }) => void;
  /** Optional hook to load previous channel names/attempt counts. */
  previousStates?: Map<string, { channelName?: string; attempts?: number; status?: string }>;
  /** Optional sleep override for fast deterministic unit tests. */
  sleepFn?: (ms: number) => Promise<void>;
  /** Optional logger callback. */
  onLog?: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
}

const SUBSCRIBED_ROLES = new Set(['SUBSCRIBER', 'ADMIN', 'OWNER']);
const UNSUBSCRIBED_ROLES = new Set(['GUEST', 'NON_SUBSCRIBER', 'NOT_SUBSCRIBED']);

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Timeout after ${timeoutMs}ms during ${label}`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function classifyNewsletterError(err: unknown): {
  category: NewsletterErrorCategory;
  retryable: boolean;
  message: string;
} {
  const message = sanitizeErrorMessage(err);
  const lower = message.toLowerCase();
  const statusCode = Number(
    (err as { output?: { statusCode?: number }; statusCode?: number; code?: number } | null)?.output?.statusCode ??
      (err as { statusCode?: number } | null)?.statusCode ??
      0
  );

  if (lower.includes('timeout') || lower.includes('timed out') || statusCode === 408 || statusCode === 504) {
    return { category: 'timeout', retryable: true, message };
  }
  if (
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('rate-limit') ||
    lower.includes('too many requests') ||
    statusCode === 429
  ) {
    return { category: 'rate_limited', retryable: true, message };
  }
  if (
    lower.includes('404') ||
    lower.includes('not found') ||
    lower.includes('not-found') ||
    lower.includes('item-not-found') ||
    lower.includes('does not exist') ||
    lower.includes('newsletter not exist') ||
    statusCode === 404
  ) {
    return { category: 'not_found', retryable: false, message };
  }
  if (
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('forbidden') ||
    lower.includes('unauthorized') ||
    lower.includes('permission') ||
    lower.includes('not allowed') ||
    statusCode === 401 ||
    statusCode === 403
  ) {
    return { category: 'permission', retryable: false, message };
  }
  if (
    lower.includes('econnreset') ||
    lower.includes('enotfound') ||
    lower.includes('eai_again') ||
    lower.includes('socket hang up') ||
    lower.includes('network') ||
    lower.includes('unavailable') ||
    statusCode === 502 ||
    statusCode === 503
  ) {
    return { category: 'network', retryable: true, message };
  }
  if (
    lower.includes('logged out') ||
    lower.includes('bad session') ||
    lower.includes('not connected') ||
    lower.includes('connection closed') ||
    lower.includes('socket closed') ||
    lower.includes('socket not open') ||
    statusCode === 428
  ) {
    return { category: 'account_state', retryable: false, message };
  }
  if (
    lower.includes('is not valid json') ||
    lower.includes('unexpected token') ||
    lower.includes('unexpected response') ||
    lower.includes('graphql') ||
    lower.includes('json') ||
    lower.includes('malformed') ||
    lower.includes('binary') ||
    lower.includes('protocol') ||
    statusCode === 400
  ) {
    let readable = message;
    if (lower.includes('is not valid json') && /[\u0000-\u001f]/.test(message)) {
      const cleanedSample = message.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
      const hint = /non_exis/i.test(cleanedSample)
        ? 'WhatsApp w:mex returned binary payload containing "NON_EXISTENT"'
        : /not\s*allo/i.test(cleanedSample)
          ? 'WhatsApp w:mex returned binary payload containing "Not Allowed"'
          : 'WhatsApp w:mex returned a non-JSON binary payload';
      readable = `${hint}; Baileys executeWMexQuery expected UTF-8 JSON (refusing blind follow).`;
    }
    return { category: 'protocol', retryable: false, message: readable };
  }
  return { category: 'unknown', retryable: false, message };
}

/**
 * Safely normalizes Baileys newsletter/w:mex responses without assuming binary payloads are JSON.
 */
export function parseNewsletterProtocolResponse(raw: unknown): {
  ok: true;
  data: Record<string, unknown> | null;
} | {
  ok: false;
  category: NewsletterErrorCategory;
  error: string;
} {
  if (raw === null || raw === undefined) {
    return { ok: true, data: null };
  }

  let value: unknown = raw;

  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    const buf = Buffer.from(value);
    if (buf.length === 0) {
      return { ok: false, category: 'protocol', error: 'Empty binary payload received from newsletter endpoint.' };
    }
    const text = buf.toString('utf8').trim();
    if (!text.startsWith('{') && !text.startsWith('[')) {
      return {
        ok: false,
        category: 'protocol',
        error: `Non-JSON binary response received (${buf.length} bytes). Refusing unsafe JSON assumption.`,
      };
    }
    try {
      value = JSON.parse(text);
    } catch {
      return { ok: false, category: 'protocol', error: 'Malformed JSON inside binary newsletter response.' };
    }
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return { ok: false, category: 'protocol', error: 'Empty string response from newsletter endpoint.' };
    }
    try {
      value = JSON.parse(trimmed);
    } catch {
      return { ok: false, category: 'protocol', error: 'Non-JSON string response from newsletter endpoint.' };
    }
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, category: 'protocol', error: 'Unexpected non-object newsletter response format.' };
  }

  const obj = value as Record<string, unknown>;

  // Binary IQ error node shape: { tag: 'iq', attrs: { type: 'error', ... }, content: [...] }
  if (obj.tag === 'iq' && obj.attrs && typeof obj.attrs === 'object') {
    const attrs = obj.attrs as Record<string, unknown>;
    if (attrs.type === 'error') {
      return { ok: false, category: 'protocol', error: 'WhatsApp IQ returned type=error for newsletter query.' };
    }
  }

  if (Array.isArray(obj.errors) && obj.errors.length > 0) {
    const first = obj.errors[0] as { message?: unknown; extensions?: { error_code?: unknown } } | undefined;
    const msg = String(first?.message || `GraphQL error ${first?.extensions?.error_code ?? ''}`).trim();
    const classified = classifyNewsletterError({
      message: msg,
      statusCode: Number(first?.extensions?.error_code ?? 0),
    });
    return { ok: false, category: classified.category, error: msg };
  }

  if (typeof obj.error === 'string' && obj.error.trim()) {
    const classified = classifyNewsletterError(obj.error);
    return { ok: false, category: classified.category, error: obj.error.trim() };
  }
  if (obj.error && typeof obj.error === 'object' && typeof (obj.error as { message?: unknown }).message === 'string') {
    const msg = String((obj.error as { message: string }).message).trim();
    const classified = classifyNewsletterError(msg);
    return { ok: false, category: classified.category, error: msg };
  }

  return { ok: true, data: obj };
}

export function extractSubscriptionStateFromMetadata(raw: unknown): {
  subscription: 'SUBSCRIBED' | 'UNSUBSCRIBED' | 'UNKNOWN';
  viewerRole: string | null;
  channelName: string | null;
  channelState?: string | null;
  error: string | null;
  errorCategory: NewsletterErrorCategory | null;
} {
  const parsed = parseNewsletterProtocolResponse(raw);
  if (!parsed.ok) {
    return {
      subscription: 'UNKNOWN',
      viewerRole: null,
      channelName: null,
      channelState: null,
      error: parsed.error,
      errorCategory: parsed.category,
    };
  }
  if (!parsed.data) {
    return {
      subscription: 'UNKNOWN',
      viewerRole: null,
      channelName: null,
      channelState: null,
      error: 'Metadata response was empty; subscription status is UNKNOWN.',
      errorCategory: 'protocol',
    };
  }

  // Unwrap Baileys nested `{ result: { id, thread_metadata, viewer_metadata } }` shape if present
  let payload: Record<string, unknown> = parsed.data;
  if (
    !('viewer_metadata' in payload) &&
    !('state' in payload) &&
    payload.result &&
    typeof payload.result === 'object' &&
    !Array.isArray(payload.result)
  ) {
    payload = payload.result as Record<string, unknown>;
  }

  const rawState = (payload.state as { type?: unknown } | null | undefined)?.type;
  const channelState = typeof rawState === 'string' && rawState.trim() ? rawState.trim().toUpperCase() : null;

  if (channelState === 'NON_EXISTING' && (payload.thread_metadata === null || payload.thread_metadata === undefined)) {
    return {
      subscription: 'UNKNOWN',
      viewerRole: null,
      channelName: null,
      channelState: 'NON_EXISTING',
      error: 'Channel state is NON_EXISTING on WhatsApp servers (confirmed via Argo w:mex).',
      errorCategory: 'not_found',
    };
  }

  const threadMeta = payload.thread_metadata as { name?: { text?: unknown } | string | null } | undefined;
  const fetchedName =
    typeof threadMeta?.name === 'string'
      ? threadMeta.name.trim()
      : typeof threadMeta?.name?.text === 'string'
        ? threadMeta.name.text.trim()
        : typeof payload.name === 'string'
          ? payload.name.trim()
          : null;
  const viewerMeta = payload.viewer_metadata as { role?: unknown } | null | undefined;
  const rawRole = typeof viewerMeta?.role === 'string' ? viewerMeta.role.trim().toUpperCase() : '';

  if (SUBSCRIBED_ROLES.has(rawRole)) {
    return {
      subscription: 'SUBSCRIBED',
      viewerRole: rawRole,
      channelName: fetchedName || null,
      channelState,
      error: null,
      errorCategory: null,
    };
  }
  if (UNSUBSCRIBED_ROLES.has(rawRole)) {
    return {
      subscription: 'UNSUBSCRIBED',
      viewerRole: rawRole,
      channelName: fetchedName || null,
      channelState,
      error: null,
      errorCategory: null,
    };
  }

  return {
    subscription: 'UNKNOWN',
    viewerRole: rawRole || null,
    channelName: fetchedName || null,
    channelState,
    error: rawRole
      ? `Unrecognized viewer_metadata.role "${rawRole}"; refusing to assume unfollowed.`
      : 'viewer_metadata.role missing from response; subscription status is UNKNOWN.',
    errorCategory: 'protocol',
  };
}

function emptyCounts(): Record<ChannelFollowStatus, number> {
  return {
    FOLLOWED: 0,
    ALREADY_FOLLOWED: 0,
    UNFOLLOWED: 0,
    FOLLOWING: 0,
    FAILED: 0,
    UNKNOWN: 0,
    NOT_FOUND: 0,
    BLOCKED_INTEGRITY: 0,
  };
}

function toLegacyDbStatus(status: ChannelFollowStatus): 'followed' | 'pending' | 'failed' {
  if (status === 'FOLLOWED' || status === 'ALREADY_FOLLOWED') return 'followed';
  if (status === 'FAILED' || status === 'BLOCKED_INTEGRITY') return 'failed';
  return 'pending';
}

export async function runOfficialChannelAutoFollow(
  opts: RunChannelAutoFollowOptions
): Promise<ChannelReconcileSummary> {
  const startedAt = Date.now();
  const sleep = opts.sleepFn ?? defaultSleep;
  const delayMs = Math.max(0, Math.floor(opts.delayMs ?? 1500));
  const timeoutMs = Math.max(100, Math.floor(opts.timeoutMs ?? 15_000));
  const maxRetries = Math.max(0, Math.min(5, Math.floor(opts.maxRetries ?? 2)));
  const backoffBaseMs = Math.max(10, Math.floor(opts.backoffBaseMs ?? 500));

  const integrity = verifyChannelIntegrity(opts.integrityOptions);
  const counts = emptyCounts();
  const items: ChannelRunItemState[] = [];
  const auditEntries: ChannelAuditEntry[] = [];

  // FAIL-CLOSED: Integrity must pass BEFORE any metadata inspection or follow operation!
  if (!integrity.ok) {
    const blockedMsg = sanitizeErrorMessage(`${integrity.code}: ${integrity.reason}`);
    opts.onLog?.('ERROR', `Auto Follow blocked for ${opts.accountId} (${blockedMsg})`);
    const prevKeys = opts.previousStates ? [...opts.previousStates.keys()] : [];
    const displayJids = prevKeys.length > 0 ? prevKeys : ['integrity-manifest'];
    for (const jid of displayJids) {
      const state: ChannelRunItemState = {
        channelJid: jid,
        channelName: opts.previousStates?.get(jid)?.channelName ?? jid,
        status: 'BLOCKED_INTEGRITY',
        viewerRole: null,
        existenceStatus: 'UNKNOWN',
        metadataStatus: 'UNKNOWN',
        subscriptionStatus: 'UNKNOWN',
        evidenceSource: 'manifest_integrity',
        inSubscribedList: null,
        attempts: opts.previousStates?.get(jid)?.attempts ?? 0,
        retryCount: 0,
        lastCheckedAt: startedAt,
        lastFollowAt: null,
        lastResult: 'BLOCKED_INTEGRITY',
        lastError: blockedMsg,
        errorCategory: 'protocol',
      };
      items.push(state);
      counts.BLOCKED_INTEGRITY += 1;
      auditEntries.push({
        at: startedAt,
        accountId: opts.accountId,
        event: 'integrity_blocked',
        trigger: opts.trigger,
        channelJid: jid,
        status: 'BLOCKED_INTEGRITY',
        integrityStatus: integrity.statusLabel,
        schedulerDecision: 'BLOCKED',
        viewerRole: null,
        attempts: state.attempts,
        retryCount: 0,
        timeoutMs,
        errorCategory: 'protocol',
        message: blockedMsg,
      });
    }
    return {
      accountId: opts.accountId,
      trigger: opts.trigger,
      integrity,
      startedAt,
      finishedAt: Date.now(),
      aborted: true,
      counts,
      items,
      auditEntries,
    };
  }

  auditEntries.push({
    at: startedAt,
    accountId: opts.accountId,
    event: 'scheduler_start',
    trigger: opts.trigger,
    channelJid: 'lifecycle',
    status: 'FOLLOWING',
    integrityStatus: integrity.statusLabel,
    schedulerDecision: 'RUN',
    viewerRole: null,
    attempts: 0,
    retryCount: 0,
    timeoutMs,
    errorCategory: null,
    message: `Auto Follow started (trigger=${opts.trigger}, integrity=${integrity.statusLabel}, channels=${integrity.channels.length}, maxRetries=${maxRetries}).`,
  });

  let aborted = false;
  let abortReason: string | null = null;
  let subscribedCachePromise: Promise<WMexSubscribedDecodeResult | null> | null = null;
  const getSubscribedListOnce = async (): Promise<WMexSubscribedDecodeResult | null> => {
    if (!opts.socket || typeof opts.socket.query !== 'function') return null;
    if (!subscribedCachePromise) {
      subscribedCachePromise = executeReadOnlyWMexSubscribedQuery(opts.socket, { timeoutMs }).catch((err): WMexSubscribedDecodeResult => {
        const rawCategory = classifyNewsletterError(err).category;
        return {
          ok: false,
          format: 'iq_error',
          category: rawCategory === 'account_state' ? 'unknown' : rawCategory,
          error: sanitizeErrorMessage(err),
          statusCode: null,
        diagnostic: {
          iqTag: null,
          iqType: 'error',
          iqAttrs: {},
          childTags: [],
          resultTag: null,
          resultAttrs: {},
          errorNode: null,
          contentKind: 'empty',
          byteLength: 0,
          hex: '',
          hexTruncated: false,
          base64: '',
          base64Truncated: false,
          asciiPreview: '',
          firstByteHex: null,
          secondByteHex: null,
          isUtf8JsonCandidate: false,
          isArgoFormat: false,
        },
        };
      });
    }
    return subscribedCachePromise;
  };
  const channels = integrity.channels;

  for (let i = 0; i < channels.length; i += 1) {
    if (!opts.socket || !opts.isActive()) {
      aborted = true;
      abortReason = !opts.socket ? 'socket_missing' : 'socket_inactive_or_replaced';
      break;
    }

    const jid = channels[i];
    const prev = opts.previousStates?.get(jid);
    let channelName = prev?.channelName || `WA AGENT Official Channel #${i + 1}`;
    let attempts = prev?.attempts ?? 0;
    let retryCount = 0;
    const checkedAt = Date.now();

    const record = (
      status: ChannelFollowStatus,
      viewerRole: string | null,
      lastFollowAt: number | null,
      lastError: string | null,
      errorCategory: NewsletterErrorCategory | null,
      logMessage: string,
      dims?: {
        existenceStatus?: ChannelExistenceStatus;
        metadataStatus?: ChannelMetadataStatus;
        subscriptionStatus?: ChannelSubscriptionStatus;
        evidenceSource?: string | null;
        inSubscribedList?: boolean | null;
      }
    ) => {
      counts[status] += 1;
      const item: ChannelRunItemState = {
        channelJid: jid,
        channelName,
        status,
        viewerRole,
        existenceStatus: dims?.existenceStatus ?? 'UNKNOWN',
        metadataStatus: dims?.metadataStatus ?? 'UNKNOWN',
        subscriptionStatus: dims?.subscriptionStatus ?? 'UNKNOWN',
        evidenceSource: dims?.evidenceSource ?? null,
        inSubscribedList: dims?.inSubscribedList ?? null,
        attempts,
        retryCount,
        lastCheckedAt: checkedAt,
        lastFollowAt,
        lastResult: status,
        lastError,
        errorCategory,
      };
      items.push(item);
      auditEntries.push({
        at: Date.now(),
        accountId: opts.accountId,
        event: status === 'FOLLOWED' ? 'channel_follow' : 'channel_check',
        trigger: opts.trigger,
        channelJid: jid,
        status,
        integrityStatus: integrity.statusLabel,
        schedulerDecision: 'RUN',
        viewerRole,
        attempts,
        retryCount,
        timeoutMs,
        errorCategory,
        message: sanitizeErrorMessage(logMessage),
      });
      opts.onPersistState?.({
        channelJid: jid,
        channelName,
        status: toLegacyDbStatus(status),
        attempts,
        lastAttemptAt: Date.now(),
        lastError,
      });
    };

    // Step 1: Read subscription status honestly via newsletterMetadata (NEVER assume NOT FOLLOWED!)
    if (typeof opts.socket.newsletterMetadata !== 'function') {
      record(
        'UNKNOWN',
        null,
        null,
        'newsletterMetadata API unavailable in current Baileys socket; refusing blind follow.',
        'protocol',
        'Metadata API unavailable — marked UNKNOWN, follow skipped.'
      );
      continue;
    }

    let metaState: (ReturnType<typeof extractSubscriptionStateFromMetadata> & {
      evidenceSource?: string | null;
      inSubscribedList?: boolean | null;
    }) | null = null;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (!opts.isActive()) {
        aborted = true;
        abortReason = 'socket_inactive_or_replaced';
        break;
      }
      try {
        const rawMeta = await withTimeout(
          opts.socket.newsletterMetadata('jid', jid),
          timeoutMs,
          `newsletterMetadata(${jid})`
        );
        metaState = {
          ...extractSubscriptionStateFromMetadata(rawMeta),
          evidenceSource: 'newsletterMetadata',
          inSubscribedList: null,
        };
        if (metaState.channelName) channelName = metaState.channelName;
        // Do not retry non-error UNKNOWN roles or permanent errors
        if (metaState.subscription !== 'UNKNOWN') break;
        if (metaState.errorCategory === 'not_found' || metaState.errorCategory === 'permission' || metaState.errorCategory === 'protocol') {
          break;
        }
        if (attempt < maxRetries && (metaState.errorCategory === 'network' || metaState.errorCategory === 'timeout' || metaState.errorCategory === 'rate_limited')) {
          retryCount += 1;
          await sleep(backoffBaseMs * Math.pow(2, attempt));
          continue;
        }
        break;
      } catch (err) {
        // Baileys 7.3.1 executeWMexQuery crashes when WhatsApp returns `<result format="argo">`.
        // Fall back to our strictly read-only Argo decoder via socket.query without ever guessing roles.
        if (isBaileysBinaryMexJsonError(err) && typeof opts.socket.query === 'function') {
          try {
            const fullDecoded = await executeReadOnlyWMexMetadataQuery(opts.socket, jid, {
              variant: 'full',
              timeoutMs,
            });
            if (fullDecoded.ok) {
              metaState = {
                ...extractSubscriptionStateFromMetadata(fullDecoded.data),
                evidenceSource: `w:mex_${fullDecoded.format}`,
                inSubscribedList: null,
              };
              if (metaState.channelName) channelName = metaState.channelName;
              break;
            }
            if (fullDecoded.format === 'argo_error' && fullDecoded.statusCode === 405) {
              // Confirm existence/name via strictly read-only no_viewer probe; keep subscription UNKNOWN unless subscribed list explicitly proves membership.
              let detectedName: string | null = null;
              let detectedState: string | null = null;
              let noViewerNotFound = false;
              try {
                const infoDecoded = await executeReadOnlyWMexMetadataQuery(opts.socket, jid, {
                  variant: 'no_viewer',
                  timeoutMs,
                });
                if (infoDecoded.ok) {
                  const infoState = extractSubscriptionStateFromMetadata(infoDecoded.data);
                  detectedName = infoState.channelName;
                  detectedState = infoState.channelState ?? null;
                  if (detectedName) channelName = detectedName;
                  noViewerNotFound = infoState.errorCategory === 'not_found';
                }
              } catch {
                // Keep permission error below if secondary read-only probe fails
              }
              if (noViewerNotFound) {
                metaState = {
                  subscription: 'UNKNOWN',
                  viewerRole: null,
                  channelName: null,
                  channelState: 'NON_EXISTING',
                  error: 'Channel state is NON_EXISTING on WhatsApp servers (confirmed via Argo w:mex).',
                  errorCategory: 'not_found',
                  evidenceSource: 'w:mex_argo_no_viewer',
                  inSubscribedList: null,
                };
              } else {
                // Try read-only xwa2_newsletter_subscribed (6388546374527196) once per run.
                const subRes = await getSubscribedListOnce();
                if (subRes && subRes.ok) {
                  const membership = classifySubscribedMembership(jid, subRes.items);
                  if (membership.channelName && !detectedName) {
                    detectedName = membership.channelName;
                    channelName = membership.channelName;
                  }
                  if (membership.subscription === 'SUBSCRIBED') {
                    metaState = {
                      subscription: 'SUBSCRIBED',
                      viewerRole: membership.viewerRole,
                      channelName: detectedName,
                      channelState: detectedState ?? membership.channelState,
                      error: null,
                      errorCategory: null,
                      evidenceSource: membership.evidenceSource,
                      inSubscribedList: true,
                    };
                  } else {
                    metaState = {
                      subscription: 'UNKNOWN',
                      viewerRole: membership.viewerRole,
                      channelName: detectedName,
                      channelState: detectedState ?? membership.channelState,
                      error: `WhatsApp w:mex rejected fetch_viewer_metadata (405 Not Allowed)${detectedState ? `, channel state=${detectedState}` : ''}; ${membership.reason}`,
                      errorCategory: 'permission',
                      evidenceSource: 'w:mex_405+xwa2_newsletter_subscribed',
                      inSubscribedList: membership.inSubscribedList,
                    };
                  }
                } else {
                  const subNote = subRes ? `; subscribed-list fallback unavailable (${subRes.format}: ${subRes.error})` : '';
                  metaState = {
                    subscription: 'UNKNOWN',
                    viewerRole: null,
                    channelName: detectedName,
                    channelState: detectedState,
                    error: `WhatsApp w:mex rejected fetch_viewer_metadata (405 Not Allowed)${detectedState ? `, channel state=${detectedState}` : ''}${subNote}; viewer_metadata unavailable, refusing blind follow.`,
                    errorCategory: 'permission',
                    evidenceSource: 'w:mex_argo_no_viewer',
                    inSubscribedList: null,
                  };
                }
              }
              break;
            }
            metaState = {
              subscription: 'UNKNOWN',
              viewerRole: null,
              channelName: null,
              channelState: null,
              error: fullDecoded.error,
              errorCategory: fullDecoded.category,
              evidenceSource: `w:mex_${fullDecoded.format}`,
              inSubscribedList: null,
            };
            break;
          } catch (fallbackErr) {
            const fbClassified = classifyNewsletterError(fallbackErr);
            metaState = {
              subscription: 'UNKNOWN',
              viewerRole: null,
              channelName: null,
              channelState: null,
              error: fbClassified.message,
              errorCategory: fbClassified.category,
              evidenceSource: 'w:mex_argo_error',
              inSubscribedList: null,
            };
            break;
          }
        }
        const classified = classifyNewsletterError(err);
        metaState = {
          subscription: 'UNKNOWN',
          viewerRole: null,
          channelName: null,
          channelState: null,
          error: classified.message,
          errorCategory: classified.category,
          evidenceSource: 'newsletterMetadata_error',
          inSubscribedList: null,
        };
        if (classified.retryable && attempt < maxRetries && opts.isActive()) {
          retryCount += 1;
          await sleep(backoffBaseMs * Math.pow(2, attempt));
          continue;
        }
        break;
      }
    }

    if (aborted) break;

    const derivedMetadataStatus: ChannelMetadataStatus =
      metaState?.channelState === 'ACTIVE'
        ? 'ACTIVE'
        : metaState?.channelState === 'NON_EXISTING' || metaState?.errorCategory === 'not_found'
          ? 'NON_EXISTING'
          : 'UNKNOWN';
    const derivedExistenceStatus: ChannelExistenceStatus =
      derivedMetadataStatus === 'NON_EXISTING'
        ? 'NOT_FOUND'
        : derivedMetadataStatus === 'ACTIVE' ||
            metaState?.subscription === 'SUBSCRIBED' ||
            metaState?.subscription === 'UNSUBSCRIBED'
          ? 'EXISTS'
          : 'UNKNOWN';

    if (!metaState || metaState.subscription === 'UNKNOWN') {
      // Permanent 404/not_found is FAILED (legacy compatible) with explicit existenceStatus=NOT_FOUND & metadataStatus=NON_EXISTING.
      // Never classify NON_EXISTING or UNKNOWN as GUEST, and never blindly follow!
      if (metaState?.errorCategory === 'not_found') {
        attempts += 1;
        record('FAILED', null, null, metaState.error, 'not_found', `Channel not found: ${metaState.error}`, {
          existenceStatus: 'NOT_FOUND',
          metadataStatus: 'NON_EXISTING',
          subscriptionStatus: 'UNKNOWN',
          evidenceSource: metaState.evidenceSource ?? 'w:mex',
          inSubscribedList: metaState.inSubscribedList ?? null,
        });
      } else {
        record(
          'UNKNOWN',
          metaState?.viewerRole ?? null,
          null,
          metaState?.error ?? 'Subscription state could not be verified.',
          metaState?.errorCategory ?? 'unknown',
          `Subscription check UNKNOWN — skipped follow (${metaState?.error ?? 'no role'}).`,
          {
            existenceStatus: derivedExistenceStatus,
            metadataStatus: derivedMetadataStatus,
            subscriptionStatus: 'UNKNOWN',
            evidenceSource: metaState?.evidenceSource ?? null,
            inSubscribedList: metaState?.inSubscribedList ?? null,
          }
        );
      }
      continue;
    }

    if (metaState.subscription === 'SUBSCRIBED') {
      record(
        'ALREADY_FOLLOWED',
        metaState.viewerRole,
        null,
        null,
        null,
        `Verified already subscribed (${metaState.viewerRole}); skipped follow.`,
        {
          existenceStatus: 'EXISTS',
          metadataStatus: derivedMetadataStatus,
          subscriptionStatus: 'SUBSCRIBER',
          evidenceSource: metaState.evidenceSource ?? 'newsletterMetadata',
          inSubscribedList: metaState.inSubscribedList ?? null,
        }
      );
      continue;
    }

    // Step 2: Confirmed UNSUBSCRIBED (e.g., GUEST) — perform follow with retry & timeout
    if (!opts.isActive()) {
      aborted = true;
      abortReason = 'socket_inactive_or_replaced';
      break;
    }
    if (typeof opts.socket.newsletterFollow !== 'function') {
      attempts += 1;
      record(
        'FAILED',
        metaState.viewerRole,
        null,
        'newsletterFollow API unavailable in current Baileys socket.',
        'protocol',
        'newsletterFollow API unavailable.'
      );
      continue;
    }

    let followOk = false;
    let lastFollowError: string | null = null;
    let lastFollowCategory: NewsletterErrorCategory | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (!opts.isActive()) {
        aborted = true;
        abortReason = 'socket_inactive_or_replaced';
        break;
      }
      attempts += 1;
      try {
        const rawFollow = await withTimeout(
          opts.socket.newsletterFollow(jid),
          timeoutMs,
          `newsletterFollow(${jid})`
        );
        const parsedFollow = parseNewsletterProtocolResponse(rawFollow);
        if (!parsedFollow.ok) {
          lastFollowError = parsedFollow.error;
          lastFollowCategory = parsedFollow.category;
          const retryable =
            parsedFollow.category === 'network' ||
            parsedFollow.category === 'timeout' ||
            parsedFollow.category === 'rate_limited';
          if (retryable && attempt < maxRetries && opts.isActive()) {
            retryCount += 1;
            await sleep(backoffBaseMs * Math.pow(2, attempt));
            continue;
          }
          break;
        }
        // If WhatsApp explicitly returned a viewer_metadata.role that is still GUEST/unsubscribed, do not fake success.
        const postRoleRaw = (parsedFollow.data?.viewer_metadata as { role?: unknown } | undefined)?.role;
        const postRole = typeof postRoleRaw === 'string' ? postRoleRaw.trim().toUpperCase() : '';
        if (postRole && UNSUBSCRIBED_ROLES.has(postRole)) {
          lastFollowError = `WhatsApp returned viewer_metadata.role="${postRole}" after follow request.`;
          lastFollowCategory = 'protocol';
          break;
        }
        followOk = true;
        lastFollowError = null;
        lastFollowCategory = null;
        break;
      } catch (err) {
        const classified = classifyNewsletterError(err);
        lastFollowError = classified.message;
        lastFollowCategory = classified.category;
        if (classified.retryable && attempt < maxRetries && opts.isActive()) {
          retryCount += 1;
          await sleep(backoffBaseMs * Math.pow(2, attempt));
          continue;
        }
        break;
      }
    }

    if (aborted) break;

    if (!followOk) {
      record(
        'FAILED',
        metaState.viewerRole,
        null,
        lastFollowError ?? 'Channel follow failed.',
        lastFollowCategory ?? 'unknown',
        `Follow failed (${lastFollowCategory ?? 'unknown'}): ${lastFollowError ?? 'unknown error'}`,
        {
          existenceStatus: lastFollowCategory === 'not_found' ? 'NOT_FOUND' : derivedExistenceStatus,
          metadataStatus: lastFollowCategory === 'not_found' ? 'NON_EXISTING' : derivedMetadataStatus,
          subscriptionStatus: lastFollowCategory === 'not_found' ? 'UNKNOWN' : 'GUEST',
          evidenceSource: metaState.evidenceSource ?? 'newsletterFollow',
          inSubscribedList: metaState.inSubscribedList ?? null,
        }
      );
    } else {
      record(
        'FOLLOWED',
        'SUBSCRIBER',
        Date.now(),
        null,
        null,
        `Channel followed via newsletterFollow (${opts.trigger}).`,
        {
          existenceStatus: 'EXISTS',
          metadataStatus: derivedMetadataStatus,
          subscriptionStatus: 'SUBSCRIBER',
          evidenceSource: 'newsletterFollow',
          inSubscribedList: true,
        }
      );
    }

    if (i < channels.length - 1 && delayMs > 0 && opts.isActive()) {
      await sleep(delayMs);
    }
  }

  const finishedAt = Date.now();
  const durationMs = Math.max(0, finishedAt - startedAt);
  if (aborted) {
    auditEntries.push({
      at: finishedAt,
      accountId: opts.accountId,
      event: 'channel_abort',
      trigger: opts.trigger,
      channelJid: 'lifecycle',
      status: 'UNKNOWN',
      integrityStatus: integrity.statusLabel,
      schedulerDecision: 'ABORT',
      viewerRole: null,
      attempts: 0,
      timeoutMs,
      durationMs,
      errorCategory: 'account_state',
      message: `Auto Follow aborted (${abortReason ?? 'socket_inactive_or_replaced'}) after ${items.length}/${channels.length} channels.`,
    });
  } else {
    auditEntries.push({
      at: finishedAt,
      accountId: opts.accountId,
      event: 'scheduler_complete',
      trigger: opts.trigger,
      channelJid: 'lifecycle',
      status:
        counts.BLOCKED_INTEGRITY > 0
          ? 'BLOCKED_INTEGRITY'
          : counts.FAILED > 0
            ? 'FAILED'
            : counts.UNKNOWN > 0
              ? 'UNKNOWN'
              : counts.FOLLOWED > 0
                ? 'FOLLOWED'
                : 'ALREADY_FOLLOWED',
      integrityStatus: integrity.statusLabel,
      schedulerDecision: 'RUN',
      viewerRole: null,
      attempts: 0,
      timeoutMs,
      durationMs,
      errorCategory: counts.FAILED > 0 ? 'unknown' : null,
      message: `Auto Follow completed (${opts.trigger}, integrity=${integrity.statusLabel}, duration=${durationMs}ms): FOLLOWED=${counts.FOLLOWED}, ALREADY_FOLLOWED=${counts.ALREADY_FOLLOWED}, UNKNOWN=${counts.UNKNOWN}, FAILED=${counts.FAILED}, BLOCKED=${counts.BLOCKED_INTEGRITY}.`,
    });
  }

  return {
    accountId: opts.accountId,
    trigger: opts.trigger,
    integrity,
    startedAt,
    finishedAt,
    aborted,
    counts,
    items,
    auditEntries,
  };
}
