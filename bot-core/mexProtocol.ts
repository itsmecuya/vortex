/**
 * Read-only WhatsApp w:mex Protocol Diagnostic & Argo Binary Compatibility Layer.
 *
 * Single source of truth shared across Linux terminal, Windows PowerShell/CMD,
 * Android Termux, localhost browser dashboard, and Android APK (JavetNodeRuntime).
 *
 * Protocol findings (verified live against WhatsApp servers):
 * - Baileys 7.3.1 `lib/Socket/mex.js:25` unconditionally calls `JSON.parse(child.content.toString())`
 *   and ignores `<result format="argo">`.
 * - WhatsApp responds to `QueryIds.METADATA` (`6563316087068696`) in Meta's Argo binary GraphQL
 *   wire format (`header = 0x04`, `OutOfBandFieldErrors`), using LEB128 ZigZag varints for block
 *   lengths, core structural labels, and string deduplication backreferences (`<= -4`).
 * - Sending `fetch_viewer_metadata: true` on `6563316087068696` returns an Argo GraphQL error
 *   (`405 Not Allowed`, `is_retryable: false`, `severity: CRITICAL`) on ACTIVE channels.
 * - Sending `fetch_viewer_metadata: false` returns full channel metadata (`ACTIVE`, name, etc.)
 *   with `viewer_metadata: ABSENT (-2)` — therefore subscription role remains strictly UNKNOWN.
 * - Deleted/missing channels return a 24-byte Argo response with `state.type = "NON_EXISTING"`.
 *
 * Guarantees:
 * - Strictly READ-ONLY: only allows `type="get"` with `NEWSLETTER_METADATA_QUERY_ID` (`6563316087068696`)
 *   and `NEWSLETTER_SUBSCRIBED_QUERY_ID` (`6388546374527196`).
 *   NEVER sends follow/join/unfollow/leave/create/delete/update mutations.
 * - Zero new dependencies (pure Node.js Buffer / stdlib).
 * - Never guesses binary status codes or viewer roles without full structural proof.
 * - Never logs or exposes session keys, credentials, or personal message content.
 */

export const MEX_XMLNS = 'w:mex';
export const S_WHATSAPP_NET_JID = 's.whatsapp.net';

/** Official Baileys 7.3.1 QueryIds.METADATA (MIT). */
export const NEWSLETTER_METADATA_QUERY_ID = '6563316087068696';
/** Official Baileys 7.3.1 XWAPaths.xwa2_newsletter_metadata (MIT). */
export const NEWSLETTER_METADATA_DATA_PATH = 'xwa2_newsletter';

/**
 * Upstream tulir/whatsmeow `newsletter.go` constant `querySubscribedNewsletters` (MPL-2.0).
 * Fetches the authenticated account's subscribed newsletters list (variables: `{}`).
 * Not yet included in Baileys 7.3.1 `QueryIds`. Read-only (`type="get"`).
 */
export const NEWSLETTER_SUBSCRIBED_QUERY_ID = '6388546374527196';
export const NEWSLETTER_SUBSCRIBED_DATA_PATH = 'xwa2_newsletter_subscribed';

/** Hardcoded read-only allowlist — mutations are structurally rejected. */
const READ_ONLY_MEX_QUERY_IDS = new Set<string>([
  NEWSLETTER_METADATA_QUERY_ID,
  NEWSLETTER_SUBSCRIBED_QUERY_ID,
]);

/** Argo header flag byte observed on live w:mex responses (bit 2 = OutOfBandFieldErrors). */
export const ARGO_HEADER_OOB_FIELD_ERRORS = 0x04;

export interface BinaryNodeLike {
  tag?: string;
  attrs?: Record<string, unknown>;
  content?: unknown;
}

export interface WMexSocketLike {
  query?: (node: {
    tag: string;
    attrs: Record<string, string>;
    content: Array<{ tag: string; attrs: Record<string, string>; content: Buffer }>;
  }) => Promise<unknown>;
  generateMessageTag?: () => string;
}

export interface WMexRawDiagnostic {
  iqTag: string | null;
  iqType: string | null;
  iqAttrs: Record<string, string>;
  childTags: string[];
  resultTag: string | null;
  resultAttrs: Record<string, string>;
  errorNode: { tag: string; attrs: Record<string, string>; textPreview: string | null } | null;
  contentKind: 'buffer' | 'uint8array' | 'string' | 'array' | 'object' | 'empty' | 'other';
  byteLength: number;
  hex: string;
  hexTruncated: boolean;
  base64: string;
  base64Truncated: boolean;
  asciiPreview: string;
  firstByteHex: string | null;
  secondByteHex: string | null;
  isUtf8JsonCandidate: boolean;
  isArgoFormat: boolean;
}

export type WMexErrorCategory =
  | 'protocol'
  | 'permission'
  | 'not_found'
  | 'rate_limited'
  | 'timeout'
  | 'network'
  | 'unknown';

export type WMexDecodeResult =
  | {
      ok: true;
      format: 'json' | 'argo';
      data: Record<string, unknown> | null;
      diagnostic: WMexRawDiagnostic;
    }
  | {
      ok: false;
      format: 'json_error' | 'argo_error' | 'iq_error' | 'binary_unverified' | 'empty' | 'malformed';
      category: WMexErrorCategory;
      error: string;
      statusCode: number | null;
      extensions?: Record<string, unknown>;
      diagnostic: WMexRawDiagnostic;
    };

export function toByteBuffer(content: unknown): Buffer | null {
  if (Buffer.isBuffer(content)) return content;
  if (content instanceof Uint8Array) {
    return Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  }
  if (typeof content === 'string') {
    return Buffer.from(content, 'utf8');
  }
  return null;
}

export function sanitizeHeaderAttrs(attrs: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs)) return out;
  const entries = Object.entries(attrs as Record<string, unknown>).slice(0, 16);
  for (const [k, v] of entries) {
    const key = String(k).slice(0, 48);
    if (!key) continue;
    out[key] = String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 128);
  }
  return out;
}

export function buildSafeAsciiPreview(buf: Buffer, maxLen = 512): string {
  const slice = buf.subarray(0, Math.max(0, maxLen));
  let out = '';
  for (let i = 0; i < slice.length; i += 1) {
    const b = slice[i];
    out += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
  }
  return out;
}

export function buildHexPreview(buf: Buffer, maxBytes = 2048): { hex: string; truncated: boolean } {
  const truncated = buf.length > maxBytes;
  const slice = buf.subarray(0, maxBytes);
  const parts: string[] = [];
  for (let i = 0; i < slice.length; i += 1) {
    parts.push(slice[i].toString(16).padStart(2, '0'));
  }
  return { hex: parts.join(' '), truncated };
}

function getChildByTag(node: BinaryNodeLike | null | undefined, tag: string): BinaryNodeLike | null {
  if (!node || !Array.isArray(node.content)) return null;
  for (const item of node.content) {
    if (item && typeof item === 'object' && (item as BinaryNodeLike).tag === tag) {
      return item as BinaryNodeLike;
    }
  }
  return null;
}

export function inspectBinaryNodeForMex(rawNode: unknown): WMexRawDiagnostic {
  const node = rawNode && typeof rawNode === 'object' ? (rawNode as BinaryNodeLike) : null;
  const iqAttrs = sanitizeHeaderAttrs(node?.attrs);
  const childTags: string[] = Array.isArray(node?.content)
    ? node.content
        .map((c) => (c && typeof c === 'object' ? String((c as BinaryNodeLike).tag ?? '') : ''))
        .filter(Boolean)
        .slice(0, 16)
    : [];

  const resultNode = getChildByTag(node, 'result');
  const resultAttrs = sanitizeHeaderAttrs(resultNode?.attrs);
  const errorNodeRaw = getChildByTag(node, 'error');
  const errorBuf = errorNodeRaw ? toByteBuffer(errorNodeRaw.content) : null;
  const errorNode = errorNodeRaw
    ? {
        tag: String(errorNodeRaw.tag ?? 'error'),
        attrs: sanitizeHeaderAttrs(errorNodeRaw.attrs),
        textPreview: errorBuf && errorBuf.length > 0 ? buildSafeAsciiPreview(errorBuf, 160) : null,
      }
    : null;

  const targetContent = resultNode ? resultNode.content : node?.content;
  let contentKind: WMexRawDiagnostic['contentKind'] = 'empty';
  if (Buffer.isBuffer(targetContent)) contentKind = 'buffer';
  else if (targetContent instanceof Uint8Array) contentKind = 'uint8array';
  else if (typeof targetContent === 'string') contentKind = 'string';
  else if (Array.isArray(targetContent)) contentKind = 'array';
  else if (targetContent && typeof targetContent === 'object') contentKind = 'object';

  const buf = resultNode ? toByteBuffer(resultNode.content) : toByteBuffer(targetContent);
  const byteLength = buf ? buf.length : 0;
  const { hex, truncated: hexTruncated } = buf ? buildHexPreview(buf, 2048) : { hex: '', truncated: false };
  const base64Truncated = byteLength > 2048;
  const base64 = buf ? buf.subarray(0, 2048).toString('base64') : '';
  const asciiPreview = buf ? buildSafeAsciiPreview(buf, 512) : '';
  const firstByteHex = buf && buf.length >= 1 ? `0x${buf[0].toString(16).padStart(2, '0')}` : null;
  const secondByteHex = buf && buf.length >= 2 ? `0x${buf[1].toString(16).padStart(2, '0')}` : null;

  let isUtf8JsonCandidate = false;
  if (buf && buf.length > 0) {
    const firstNonWs = buf.find((b) => b !== 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d);
    isUtf8JsonCandidate = firstNonWs === 0x7b /* { */ || firstNonWs === 0x5b /* [ */;
  }
  const isArgoFormat = String(resultAttrs.format ?? '').toLowerCase() === 'argo';

  return {
    iqTag: node?.tag ? String(node.tag) : null,
    iqType: iqAttrs.type ?? null,
    iqAttrs,
    childTags,
    resultTag: resultNode?.tag ? String(resultNode.tag) : null,
    resultAttrs,
    errorNode,
    contentKind,
    byteLength,
    hex,
    hexTruncated,
    base64,
    base64Truncated,
    asciiPreview,
    firstByteHex,
    secondByteHex,
    isUtf8JsonCandidate,
    isArgoFormat,
  };
}

function classifyGraphQlErrorMessage(msg: string, errorCode: number | null): WMexErrorCategory {
  const lower = msg.toLowerCase();
  if (
    errorCode === 404 ||
    lower.includes('not found') ||
    lower.includes('does not exist') ||
    lower.includes('non_existing') ||
    lower.includes('non_existent')
  ) {
    return 'not_found';
  }
  if (
    errorCode === 401 ||
    errorCode === 403 ||
    errorCode === 405 ||
    lower.includes('forbidden') ||
    lower.includes('unauthorized') ||
    lower.includes('not allowed') ||
    lower.includes('permission')
  ) {
    return 'permission';
  }
  if (errorCode === 429 || lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'rate_limited';
  }
  if (errorCode === 408 || errorCode === 504 || lower.includes('timeout')) {
    return 'timeout';
  }
  return 'protocol';
}

/* -------------------------------------------------------------------------- */
/* Meta Argo binary GraphQL wire-format decoder (strict, zero-guess, stdlib)  */
/* -------------------------------------------------------------------------- */

function readUnsignedVarint(buf: Buffer, startPos: number): { value: bigint; nextPos: number } | null {
  let result = 0n;
  let shift = 0n;
  let pos = startPos;
  while (pos < buf.length && shift <= 63n) {
    const byte = buf[pos];
    pos += 1;
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, nextPos: pos };
    }
    shift += 7n;
  }
  return null;
}

function zigzagDecode(n: bigint): bigint {
  return (n & 1n) !== 0n ? -((n >> 1n) + 1n) : n >> 1n;
}

function readZigZagInt(buf: Buffer, startPos: number): { value: number; nextPos: number } | null {
  const raw = readUnsignedVarint(buf, startPos);
  if (!raw) return null;
  const decoded = zigzagDecode(raw.value);
  if (decoded < BigInt(Number.MIN_SAFE_INTEGER) || decoded > BigInt(Number.MAX_SAFE_INTEGER)) {
    return null;
  }
  return { value: Number(decoded), nextPos: raw.nextPos };
}

/** Splits an Argo payload into `[headerByte, blocks[]]` requiring exact EOF consumption. */
export function parseArgoEnvelope(buf: Buffer): { ok: true; header: number; blocks: Buffer[] } | { ok: false; reason: string } {
  if (buf.length < 2) {
    return { ok: false, reason: 'Argo payload truncated (fewer than 2 bytes).' };
  }
  const header = buf[0];
  if (header !== ARGO_HEADER_OOB_FIELD_ERRORS) {
    return {
      ok: false,
      reason: `Unsupported Argo header byte 0x${header.toString(16).padStart(2, '0')}; refusing unverified decode.`,
    };
  }
  const blocks: Buffer[] = [];
  let pos = 1;
  while (pos < buf.length) {
    const lenRes = readZigZagInt(buf, pos);
    if (!lenRes) {
      return { ok: false, reason: `Malformed or truncated Argo block length varint at offset ${pos}.` };
    }
    const len = lenRes.value;
    if (len < 0 || lenRes.nextPos + len > buf.length) {
      return { ok: false, reason: `Invalid Argo block length ${len} at offset ${pos} (total=${buf.length}).` };
    }
    blocks.push(buf.subarray(lenRes.nextPos, lenRes.nextPos + len));
    pos = lenRes.nextPos + len;
  }
  if (pos !== buf.length || blocks.length < 2) {
    return { ok: false, reason: 'Argo payload ended without valid block+core structure.' };
  }
  return { ok: true, header, blocks };
}

class ArgoStringBlockCursor {
  private offset = 0;
  private readonly dict: string[] = [];
  constructor(private readonly buf: Buffer) {}

  readLabel(label: number): { ok: true; value: string | null; absent?: boolean } | { ok: false; reason: string } {
    if (label === -1) return { ok: true, value: null };
    if (label === -2) return { ok: true, value: null, absent: true };
    if (label === -3) return { ok: false, reason: 'Argo field contains inline ERROR marker (-3).' };
    if (label <= -4) {
      const idx = -(label + 4);
      if (idx < 0 || idx >= this.dict.length) {
        return { ok: false, reason: `Argo string backreference ${label} out of range (dict=${this.dict.length}).` };
      }
      return { ok: true, value: this.dict[idx] };
    }
    if (this.offset + label > this.buf.length) {
      return {
        ok: false,
        reason: `Argo string block overflow (need ${label} bytes at ${this.offset}, block=${this.buf.length}).`,
      };
    }
    const text = this.buf.subarray(this.offset, this.offset + label).toString('utf8');
    this.offset += label;
    this.dict.push(text);
    return { ok: true, value: text };
  }

  isExhausted(): boolean {
    return this.offset === this.buf.length;
  }
}

function readAllCoreLabels(core: Buffer): number[] | null {
  const labels: number[] = [];
  let pos = 0;
  while (pos < core.length) {
    const res = readZigZagInt(core, pos);
    if (!res) return null;
    labels.push(res.value);
    pos = res.nextPos;
  }
  return pos === core.length ? labels : null;
}

function readAllVarints(block: Buffer): number[] | null {
  const out: number[] = [];
  let pos = 0;
  while (pos < block.length) {
    const res = readZigZagInt(block, pos);
    if (!res) return null;
    out.push(res.value);
    pos = res.nextPos;
  }
  return pos === block.length ? out : null;
}

/**
 * Decodes a verified WhatsApp Argo binary `w:mex` payload.
 * Supports:
 * 1) Error envelope (3 blocks: [strings, ints, core]) -> `argo_error`
 * 2) NON_EXISTING newsletter state (2 blocks: [state, core]) -> `argo` data with `state.type="NON_EXISTING"`
 * 3) Newsletter metadata without viewer_metadata (7 blocks: [ids, state, strings, picEnums, verifEnum, reactEnum, core])
 *    -> `argo` data with `viewer_metadata: null` (NEVER fabricates viewer role!)
 *
 * Anything outside these strictly proven, exact-EOF shapes returns `binary_unverified` / `malformed`.
 */
export function decodeArgoPayload(
  buf: Buffer,
  diagnostic: WMexRawDiagnostic,
  dataPath?: string
): WMexDecodeResult {
  const env = parseArgoEnvelope(buf);
  if (!env.ok) {
    return {
      ok: false,
      format: env.reason.startsWith('Unsupported Argo header') ? 'binary_unverified' : 'malformed',
      category: 'protocol',
      error: env.reason,
      statusCode: null,
      diagnostic,
    };
  }

  const { blocks } = env;
  const core = blocks[blocks.length - 1];
  const labels = readAllCoreLabels(core);
  if (!labels || labels.length === 0) {
    return {
      ok: false,
      format: 'malformed',
      category: 'protocol',
      error: 'Argo core block contains malformed ZigZag varints.',
      statusCode: null,
      diagnostic,
    };
  }

  // Layout A: Argo GraphQL Error Envelope (3 blocks: [strings, ints, core])
  // Verified live bytes (73B): core=[0, -1, 1, 11, -2, 1, 0, 2, 3, 10, 6, 12, 0, 8, 4, 8, -2]
  if (
    blocks.length === 3 &&
    labels.length >= 9 &&
    labels[0] === 0 &&
    labels[1] === -1 &&
    labels[2] >= 1
  ) {
    const strCur = new ArgoStringBlockCursor(blocks[0]);
    const ints = readAllVarints(blocks[1]);
    if (ints) {
      const msgRes = strCur.readLabel(labels[3]);
      if (msgRes.ok && msgRes.value) {
        const message = msgRes.value;
        let errorCode: number | null = null;
        const extensions: Record<string, unknown> = {};
        let intCursor = 0;
        // First int in live WhatsApp Argo error intBlock is 0 (flags/offset) or direct code.
        // Walk extension map entries strictly when labels match `[..., extCount, kLen, vTag, ...]`
        // Confirmed live shape for 1 error with extensions:
        // labels[4] = locations (-2 absent), labels[5] = pathLen (1), labels[6..7] = path,
        // labels[8] = extCount (3), then pairs `(keyLen, valueTypeOrLen...)`
        if (labels[4] === -2 && labels[5] === 1 && labels[8] >= 0) {
          let li = 9;
          const extCount = labels[8];
          let extOk = true;
          for (let e = 0; e < extCount && li + 1 < labels.length; e += 1) {
            const keyRes = strCur.readLabel(labels[li]);
            li += 1;
            if (!keyRes.ok || !keyRes.value) {
              extOk = false;
              break;
            }
            const key = keyRes.value;
            const typeTag = labels[li];
            li += 1;
            if (key === 'error_code' && typeTag === 6) {
              // Consume leading 0 boolean/marker if present so next non-zero is the numeric code
              while (intCursor < ints.length && ints[intCursor] === 0 && intCursor < ints.length - 1) {
                intCursor += 1;
              }
              if (intCursor < ints.length) {
                errorCode = ints[intCursor];
                extensions.error_code = errorCode;
                intCursor += 1;
              } else {
                extOk = false;
                break;
              }
            } else if (key === 'is_retryable') {
              extensions.is_retryable = typeTag !== 0;
            } else if (key === 'severity' && typeTag === 4 && li < labels.length) {
              const sevRes = strCur.readLabel(labels[li]);
              li += 1;
              if (!sevRes.ok || !sevRes.value) {
                extOk = false;
                break;
              }
              extensions.severity = sevRes.value;
            } else if (li < labels.length && labels[li] >= 0) {
              const valRes = strCur.readLabel(labels[li]);
              li += 1;
              if (!valRes.ok) {
                extOk = false;
                break;
              }
              extensions[key] = valRes.value;
            }
          }
          if (extOk && strCur.isExhausted() && intCursor === ints.length) {
            return {
              ok: false,
              format: 'argo_error',
              category: classifyGraphQlErrorMessage(message, errorCode),
              error: `GraphQL server error${errorCode ? ` (${errorCode})` : ''}: ${message}`,
              statusCode: errorCode,
              extensions,
              diagnostic,
            };
          }
        }
      }
    }
  }

  // Layout B: Confirmed NON_EXISTING newsletter state (2 blocks: [stateBlock, core])
  // Verified live bytes (24B): core=[0, 0, -1, 0, 12, -1, -2, -2, -2], state="NON_EXISTING"
  if (
    blocks.length === 2 &&
    labels.length === 9 &&
    labels[0] === 0 &&
    labels[1] === 0 &&
    labels[2] === -1 &&
    labels[3] === 0 &&
    labels[4] === blocks[0].length &&
    labels[5] === -1 &&
    (labels[6] === -1 || labels[6] === -2) &&
    labels[7] === -2 &&
    labels[8] === -2
  ) {
    const stateType = blocks[0].toString('utf8');
    if (stateType === 'NON_EXISTING') {
      const payload: Record<string, unknown> = {
        id: null,
        state: { type: 'NON_EXISTING' },
        thread_metadata: null,
        viewer_metadata: null,
      };
      return {
        ok: true,
        format: 'argo',
        data: dataPath && dataPath !== NEWSLETTER_METADATA_DATA_PATH ? null : payload,
        diagnostic,
      };
    }
  }

  // Layout C: Newsletter metadata without viewer_metadata (7 blocks, 33 core labels)
  // Verified live across all 8 ACTIVE official channels (exact EOF on every block).
  if (
    blocks.length === 7 &&
    labels.length === 33 &&
    labels[0] === 0 &&
    labels[1] === 0 &&
    labels[3] === 0 &&
    labels[5] === 0 &&
    labels[7] === 0 &&
    labels[11] === 0 &&
    labels[15] === 0 &&
    labels[19] === 0 &&
    labels[27] === 0 &&
    labels[28] === 0
  ) {
    const idCur = new ArgoStringBlockCursor(blocks[0]);
    const stateCur = new ArgoStringBlockCursor(blocks[1]);
    const strCur = new ArgoStringBlockCursor(blocks[2]);
    const picEnumCur = new ArgoStringBlockCursor(blocks[3]);
    const verifCur = new ArgoStringBlockCursor(blocks[4]);
    const reactCur = new ArgoStringBlockCursor(blocks[5]);

    const idRes = idCur.readLabel(labels[2]);
    const stateRes = stateCur.readLabel(labels[4]);
    const creationRes = strCur.readLabel(labels[6]);
    const nameIdRes = idCur.readLabel(labels[8]);
    const nameTextRes = strCur.readLabel(labels[9]);
    const nameUpdateRes = strCur.readLabel(labels[10]);
    const picIdRes = idCur.readLabel(labels[12]);
    const picTypeRes = picEnumCur.readLabel(labels[13]);
    const picPathRes = strCur.readLabel(labels[14]);
    const prevIdRes = idCur.readLabel(labels[16]);
    const prevTypeRes = picEnumCur.readLabel(labels[17]);
    const prevPathRes = strCur.readLabel(labels[18]);
    const descIdRes = idCur.readLabel(labels[20]);
    const descTextRes = strCur.readLabel(labels[21]);
    const descUpdateRes = strCur.readLabel(labels[22]);
    const inviteRes = strCur.readLabel(labels[23]);
    const handleRes = strCur.readLabel(labels[24]);
    const subsRes = strCur.readLabel(labels[25]);
    const verifRes = verifCur.readLabel(labels[26]);
    const reactRes = reactCur.readLabel(labels[29]);

    const viewerAbsentOrNull = labels[30] === -1 || labels[30] === -2;
    const allOk =
      idRes.ok &&
      stateRes.ok &&
      creationRes.ok &&
      nameIdRes.ok &&
      nameTextRes.ok &&
      nameUpdateRes.ok &&
      picIdRes.ok &&
      picTypeRes.ok &&
      picPathRes.ok &&
      prevIdRes.ok &&
      prevTypeRes.ok &&
      prevPathRes.ok &&
      descIdRes.ok &&
      descTextRes.ok &&
      descUpdateRes.ok &&
      inviteRes.ok &&
      handleRes.ok &&
      subsRes.ok &&
      verifRes.ok &&
      reactRes.ok &&
      viewerAbsentOrNull &&
      idCur.isExhausted() &&
      stateCur.isExhausted() &&
      strCur.isExhausted() &&
      picEnumCur.isExhausted() &&
      verifCur.isExhausted() &&
      reactCur.isExhausted();

    if (allOk) {
      const payload: Record<string, unknown> = {
        id: idRes.value,
        state: { type: stateRes.value },
        thread_metadata: {
          creation_time: creationRes.value,
          name: {
            id: nameIdRes.value,
            text: nameTextRes.value,
            update_time: nameUpdateRes.value,
          },
          picture: {
            id: picIdRes.value,
            type: picTypeRes.value,
            direct_path: picPathRes.value,
          },
          preview: {
            id: prevIdRes.value,
            type: prevTypeRes.value,
            direct_path: prevPathRes.value,
          },
          description: {
            id: descIdRes.value,
            text: descTextRes.value,
            update_time: descUpdateRes.value,
          },
          invite: inviteRes.value,
          handle: handleRes.value,
          subscribers_count: subsRes.value,
          verification: verifRes.value,
          settings: {
            reaction_codes: {
              value: reactRes.value,
            },
          },
        },
        // Strictly null/absent — NEVER fabricate viewer_metadata.role!
        viewer_metadata: null,
      };
      return {
        ok: true,
        format: 'argo',
        data: dataPath && dataPath !== NEWSLETTER_METADATA_DATA_PATH ? null : payload,
        diagnostic,
      };
    }
  }

  return {
    ok: false,
    format: 'binary_unverified',
    category: 'protocol',
    error: `Unrecognized Argo w:mex structure (${buf.length} bytes, header=0x${env.header.toString(16).padStart(2, '0')}, blocks=${blocks.length}, coreLabels=${labels.length}). Refusing unsafe decode.`,
    statusCode: null,
    diagnostic,
  };
}

/**
 * Decodes a raw w:mex BinaryNode safely (supports UTF-8 JSON and verified Meta Argo binary).
 * Never assumes unknown binary bytes are JSON or valid subscription metadata.
 */
export function decodeWMexResultNode(rawNode: unknown, dataPath?: string): WMexDecodeResult {
  const diagnostic = inspectBinaryNodeForMex(rawNode);

  if (diagnostic.iqType === 'error' || diagnostic.errorNode) {
    const codeNum = Number(diagnostic.errorNode?.attrs?.code ?? 0);
    const statusCode = Number.isFinite(codeNum) && codeNum > 0 ? codeNum : null;
    const text = diagnostic.errorNode?.attrs?.text || diagnostic.errorNode?.textPreview || 'IQ error';
    return {
      ok: false,
      format: 'iq_error',
      category: classifyGraphQlErrorMessage(text, statusCode),
      error: `w:mex IQ error${statusCode ? ` (${statusCode})` : ''}: ${text}`,
      statusCode,
      diagnostic,
    };
  }

  const node = rawNode && typeof rawNode === 'object' ? (rawNode as BinaryNodeLike) : null;
  const resultNode = getChildByTag(node, 'result');
  if (!resultNode) {
    return {
      ok: false,
      format: 'empty',
      category: 'protocol',
      error: 'w:mex IQ response did not contain a <result> child node.',
      statusCode: null,
      diagnostic,
    };
  }

  const buf = toByteBuffer(resultNode.content);
  if (!buf || buf.length === 0) {
    return {
      ok: false,
      format: 'empty',
      category: 'protocol',
      error: 'w:mex <result> node content was empty.',
      statusCode: null,
      diagnostic,
    };
  }

  if (diagnostic.isArgoFormat) {
    return decodeArgoPayload(buf, diagnostic, dataPath);
  }

  if (!diagnostic.isUtf8JsonCandidate) {
    return {
      ok: false,
      format: 'binary_unverified',
      category: 'protocol',
      error: `w:mex <result> returned non-JSON binary payload (${buf.length} bytes, format=${diagnostic.resultAttrs.format ?? 'none'}, first=${diagnostic.firstByteHex}, second=${diagnostic.secondByteHex}, ascii="${diagnostic.asciiPreview.slice(0, 80)}").`,
      statusCode: null,
      diagnostic,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(buf.toString('utf8'));
  } catch (err) {
    return {
      ok: false,
      format: 'malformed',
      category: 'protocol',
      error: `w:mex <result> failed JSON.parse: ${err instanceof Error ? err.message : String(err)}`,
      statusCode: null,
      diagnostic,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      format: 'malformed',
      category: 'protocol',
      error: 'w:mex JSON response was not a plain object.',
      statusCode: null,
      diagnostic,
    };
  }

  const obj = parsed as Record<string, unknown>;
  if (Array.isArray(obj.errors) && obj.errors.length > 0) {
    const first = obj.errors[0] as { message?: unknown; extensions?: { error_code?: unknown } } | undefined;
    const msg = obj.errors
      .map((e) => (e && typeof e === 'object' ? String((e as { message?: unknown }).message ?? 'Unknown error') : 'Unknown error'))
      .join(', ');
    const codeRaw = Number(first?.extensions?.error_code ?? 0);
    const statusCode = Number.isFinite(codeRaw) && codeRaw > 0 ? codeRaw : null;
    return {
      ok: false,
      format: 'json_error',
      category: classifyGraphQlErrorMessage(msg, statusCode),
      error: `GraphQL server error${statusCode ? ` (${statusCode})` : ''}: ${msg}`,
      statusCode,
      diagnostic,
    };
  }

  const dataRoot = obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : null;
  if (dataPath) {
    if (!dataRoot || !(dataPath in dataRoot)) {
      return {
        ok: false,
        format: 'malformed',
        category: 'protocol',
        error: `w:mex JSON response missing data.${dataPath}.`,
        statusCode: null,
        diagnostic,
      };
    }
    const target = dataRoot[dataPath];
    if (target === null || target === undefined) {
      return { ok: true, format: 'json', data: null, diagnostic };
    }
    if (typeof target === 'object' && !Array.isArray(target)) {
      return { ok: true, format: 'json', data: target as Record<string, unknown>, diagnostic };
    }
    return {
      ok: false,
      format: 'malformed',
      category: 'protocol',
      error: `w:mex JSON response data.${dataPath} was not an object.`,
      statusCode: null,
      diagnostic,
    };
  }

  return { ok: true, format: 'json', data: dataRoot ?? obj, diagnostic };
}

export type WMexMetadataVariant = 'full' | 'minimal' | 'no_full_image' | 'no_viewer';

export function buildNewsletterMetadataVariables(
  jid: string,
  variant: WMexMetadataVariant = 'full'
): Record<string, unknown> {
  if (variant === 'minimal') {
    return {
      input: {
        key: jid,
        type: 'JID',
      },
    };
  }
  if (variant === 'no_viewer') {
    return {
      fetch_creation_time: true,
      fetch_full_image: true,
      fetch_viewer_metadata: false,
      input: {
        key: jid,
        type: 'JID',
      },
    };
  }
  if (variant === 'no_full_image') {
    return {
      fetch_creation_time: false,
      fetch_full_image: false,
      fetch_viewer_metadata: true,
      input: {
        key: jid,
        type: 'JID',
      },
    };
  }
  return {
    fetch_creation_time: true,
    fetch_full_image: true,
    fetch_viewer_metadata: true,
    input: {
      key: jid,
      type: 'JID',
    },
  };
}

let fallbackTagCounter = 0;

/**
 * Sends a strictly read-only `w:mex` IQ `type="get"` for newsletter metadata
 * and returns the decoded result alongside the raw node diagnostic metadata.
 */
export async function executeReadOnlyWMexMetadataQuery(
  socket: WMexSocketLike,
  jid: string,
  options?: {
    queryId?: string;
    variant?: WMexMetadataVariant;
    queryAttrs?: Record<string, string>;
    iqAttrs?: Record<string, string>;
    timeoutMs?: number;
  }
): Promise<WMexDecodeResult> {
  if (typeof socket.query !== 'function') {
    throw new Error('Baileys socket.query API unavailable for read-only w:mex diagnostic.');
  }
  const queryId = options?.queryId ?? NEWSLETTER_METADATA_QUERY_ID;
  if (!READ_ONLY_MEX_QUERY_IDS.has(queryId)) {
    throw new Error(`Rejected non-allowlisted w:mex query_id "${queryId}" (read-only guard).`);
  }
  const msgTag =
    typeof socket.generateMessageTag === 'function'
      ? socket.generateMessageTag()
      : `mex-ro-${Date.now()}-${(fallbackTagCounter += 1)}`;
  const variables = buildNewsletterMetadataVariables(jid, options?.variant ?? 'full');

  const iqNode = {
    tag: 'iq',
    attrs: {
      ...(options?.iqAttrs ?? {}),
      id: msgTag,
      type: 'get',
      to: S_WHATSAPP_NET_JID,
      xmlns: MEX_XMLNS,
    },
    content: [
      {
        tag: 'query',
        attrs: {
          ...(options?.queryAttrs ?? {}),
          query_id: queryId,
        },
        content: Buffer.from(JSON.stringify({ variables }), 'utf-8'),
      },
    ],
  };

  const timeoutMs = Math.max(500, Math.floor(options?.timeoutMs ?? 15_000));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rawResult: unknown;
  try {
    rawResult = await Promise.race([
      socket.query(iqNode),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Timeout after ${timeoutMs}ms during read-only w:mex metadata query (${jid})`)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }

  return decodeWMexResultNode(rawResult, NEWSLETTER_METADATA_DATA_PATH);
}

export interface SubscribedNewsletterEntry {
  id: string;
  stateType: string | null;
  name: string | null;
  viewerRole: string | null;
}

export type WMexSubscribedDecodeResult =
  | {
      ok: true;
      format: 'json';
      items: SubscribedNewsletterEntry[];
      diagnostic: WMexRawDiagnostic;
    }
  | {
      ok: false;
      format: 'json_error' | 'argo_error' | 'iq_error' | 'binary_unverified' | 'empty' | 'malformed';
      category: WMexErrorCategory;
      error: string;
      statusCode: number | null;
      extensions?: Record<string, unknown>;
      diagnostic: WMexRawDiagnostic;
    };

/**
 * Strictly decodes a `xwa2_newsletter_subscribed` (`6388546374527196`) w:mex response.
 * Accepts ONLY verified UTF-8 JSON arrays containing objects with string `id` fields.
 * Refuses unverified Argo binary list layouts (`binary_unverified`) so no membership is guessed.
 */
export function decodeWMexSubscribedNode(rawNode: unknown): WMexSubscribedDecodeResult {
  const diagnostic = inspectBinaryNodeForMex(rawNode);

  if (diagnostic.iqType === 'error' || diagnostic.errorNode) {
    const codeNum = Number(diagnostic.errorNode?.attrs?.code ?? 0);
    const statusCode = Number.isFinite(codeNum) && codeNum > 0 ? codeNum : null;
    const text = diagnostic.errorNode?.attrs?.text || diagnostic.errorNode?.textPreview || 'IQ error';
    return {
      ok: false,
      format: 'iq_error',
      category: classifyGraphQlErrorMessage(text, statusCode),
      error: `w:mex IQ error${statusCode ? ` (${statusCode})` : ''}: ${text}`,
      statusCode,
      diagnostic,
    };
  }

  const node = rawNode && typeof rawNode === 'object' ? (rawNode as BinaryNodeLike) : null;
  const resultNode = getChildByTag(node, 'result');
  if (!resultNode) {
    return {
      ok: false,
      format: 'empty',
      category: 'protocol',
      error: 'w:mex subscribed query response did not contain a <result> child node.',
      statusCode: null,
      diagnostic,
    };
  }

  const buf = toByteBuffer(resultNode.content);
  if (!buf || buf.length === 0) {
    return {
      ok: false,
      format: 'empty',
      category: 'protocol',
      error: 'w:mex subscribed query <result> content was empty.',
      statusCode: null,
      diagnostic,
    };
  }

  if (diagnostic.isArgoFormat) {
    const env = parseArgoEnvelope(buf);
    if (env.ok) {
      const errorDecode = decodeArgoPayload(buf, diagnostic, NEWSLETTER_SUBSCRIBED_DATA_PATH);
      if (!errorDecode.ok && errorDecode.format === 'argo_error') {
        return errorDecode;
      }
    }
    return {
      ok: false,
      format: 'binary_unverified',
      category: 'protocol',
      error: `Unverified Argo binary layout for xwa2_newsletter_subscribed (${buf.length} bytes); refusing unsafe decode.`,
      statusCode: null,
      diagnostic,
    };
  }

  if (!diagnostic.isUtf8JsonCandidate) {
    return {
      ok: false,
      format: 'binary_unverified',
      category: 'protocol',
      error: `w:mex subscribed query returned non-JSON binary payload (${buf.length} bytes, format=${diagnostic.resultAttrs.format ?? 'none'}).`,
      statusCode: null,
      diagnostic,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(buf.toString('utf8'));
  } catch (err) {
    return {
      ok: false,
      format: 'malformed',
      category: 'protocol',
      error: `w:mex subscribed query failed JSON.parse: ${err instanceof Error ? err.message : String(err)}`,
      statusCode: null,
      diagnostic,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      format: 'malformed',
      category: 'protocol',
      error: 'w:mex subscribed JSON response was not a plain object.',
      statusCode: null,
      diagnostic,
    };
  }

  const obj = parsed as Record<string, unknown>;
  if (Array.isArray(obj.errors) && obj.errors.length > 0) {
    const first = obj.errors[0] as { message?: unknown; extensions?: { error_code?: unknown } } | undefined;
    const msg = obj.errors
      .map((e) => (e && typeof e === 'object' ? String((e as { message?: unknown }).message ?? 'Unknown error') : 'Unknown error'))
      .join(', ');
    const codeRaw = Number(first?.extensions?.error_code ?? 0);
    const statusCode = Number.isFinite(codeRaw) && codeRaw > 0 ? codeRaw : null;
    return {
      ok: false,
      format: 'json_error',
      category: classifyGraphQlErrorMessage(msg, statusCode),
      error: `GraphQL server error${statusCode ? ` (${statusCode})` : ''}: ${msg}`,
      statusCode,
      diagnostic,
    };
  }

  const dataRoot = obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : null;
  if (!dataRoot || !(NEWSLETTER_SUBSCRIBED_DATA_PATH in dataRoot)) {
    return {
      ok: false,
      format: 'malformed',
      category: 'protocol',
      error: `w:mex subscribed JSON missing data.${NEWSLETTER_SUBSCRIBED_DATA_PATH}.`,
      statusCode: null,
      diagnostic,
    };
  }

  const rawList = dataRoot[NEWSLETTER_SUBSCRIBED_DATA_PATH];
  if (!Array.isArray(rawList)) {
    return {
      ok: false,
      format: 'malformed',
      category: 'protocol',
      error: `w:mex data.${NEWSLETTER_SUBSCRIBED_DATA_PATH} was not an array.`,
      statusCode: null,
      diagnostic,
    };
  }

  const items: SubscribedNewsletterEntry[] = [];
  for (const rawItem of rawList) {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      return {
        ok: false,
        format: 'malformed',
        category: 'protocol',
        error: `w:mex data.${NEWSLETTER_SUBSCRIBED_DATA_PATH} contained a non-object entry.`,
        statusCode: null,
        diagnostic,
      };
    }
    const rec = rawItem as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!id) {
      return {
        ok: false,
        format: 'malformed',
        category: 'protocol',
        error: `w:mex data.${NEWSLETTER_SUBSCRIBED_DATA_PATH} entry missing valid string id.`,
        statusCode: null,
        diagnostic,
      };
    }
    const stateRaw = (rec.state as { type?: unknown } | null | undefined)?.type;
    const stateType = typeof stateRaw === 'string' && stateRaw.trim() ? stateRaw.trim().toUpperCase() : null;
    const threadMeta = rec.thread_metadata as { name?: { text?: unknown } | string | null } | undefined;
    const name =
      typeof threadMeta?.name === 'string'
        ? threadMeta.name.trim() || null
        : typeof threadMeta?.name?.text === 'string'
          ? threadMeta.name.text.trim() || null
          : null;
    const viewerRaw = (rec.viewer_metadata as { role?: unknown } | null | undefined)?.role;
    const viewerRole = typeof viewerRaw === 'string' && viewerRaw.trim() ? viewerRaw.trim().toUpperCase() : null;
    items.push({ id, stateType, name, viewerRole });
  }

  return { ok: true, format: 'json', items, diagnostic };
}

/**
 * Classifies one channel JID against a verified `xwa2_newsletter_subscribed` array.
 * - Explicit match with non-contradicting role -> `SUBSCRIBED` (`evidenceSource: 'xwa2_newsletter_subscribed'`).
 * - Contradictory explicit GUEST/NON_SUBSCRIBER role inside subscribed list -> `UNKNOWN`.
 * - Absent from list -> `UNKNOWN` (records `inSubscribedList: false`; never assumes GUEST for blind follow).
 */
export function classifySubscribedMembership(
  jid: string,
  items: readonly SubscribedNewsletterEntry[]
): {
  subscription: 'SUBSCRIBED' | 'UNKNOWN';
  inSubscribedList: boolean;
  viewerRole: string | null;
  channelName: string | null;
  channelState: string | null;
  evidenceSource: string;
  reason: string | null;
} {
  const cleanJid = jid.trim();
  const match = items.find((entry) => entry.id === cleanJid);
  if (!match) {
    return {
      subscription: 'UNKNOWN',
      inSubscribedList: false,
      viewerRole: null,
      channelName: null,
      channelState: null,
      evidenceSource: NEWSLETTER_SUBSCRIBED_DATA_PATH,
      reason: 'Channel JID not present in xwa2_newsletter_subscribed response; keeping UNKNOWN pending explicit viewer role proof (no blind follow).',
    };
  }
  if (match.stateType === 'NON_EXISTING') {
    return {
      subscription: 'UNKNOWN',
      inSubscribedList: true,
      viewerRole: match.viewerRole,
      channelName: match.name,
      channelState: 'NON_EXISTING',
      evidenceSource: NEWSLETTER_SUBSCRIBED_DATA_PATH,
      reason: 'Contradictory NON_EXISTING state inside subscribed list; keeping UNKNOWN.',
    };
  }
  if (match.viewerRole && ['GUEST', 'NON_SUBSCRIBER', 'NOT_SUBSCRIBED'].includes(match.viewerRole)) {
    return {
      subscription: 'UNKNOWN',
      inSubscribedList: true,
      viewerRole: match.viewerRole,
      channelName: match.name,
      channelState: match.stateType,
      evidenceSource: NEWSLETTER_SUBSCRIBED_DATA_PATH,
      reason: `Contradictory viewer_metadata.role="${match.viewerRole}" inside xwa2_newsletter_subscribed; keeping UNKNOWN.`,
    };
  }
  const roleAllowed = !match.viewerRole || ['SUBSCRIBER', 'ADMIN', 'OWNER'].includes(match.viewerRole);
  if (!roleAllowed) {
    return {
      subscription: 'UNKNOWN',
      inSubscribedList: true,
      viewerRole: match.viewerRole,
      channelName: match.name,
      channelState: match.stateType,
      evidenceSource: NEWSLETTER_SUBSCRIBED_DATA_PATH,
      reason: `Unrecognized viewer_metadata.role="${match.viewerRole}" inside xwa2_newsletter_subscribed; keeping UNKNOWN.`,
    };
  }
  return {
    subscription: 'SUBSCRIBED',
    inSubscribedList: true,
    viewerRole: match.viewerRole ?? 'SUBSCRIBER',
    channelName: match.name,
    channelState: match.stateType,
    evidenceSource: NEWSLETTER_SUBSCRIBED_DATA_PATH,
    reason: null,
  };
}

/**
 * Sends a strictly read-only `w:mex` IQ `type="get"` for `xwa2_newsletter_subscribed` (`6388546374527196`).
 * NEVER invokes follow/unfollow/join/leave mutations.
 */
export async function executeReadOnlyWMexSubscribedQuery(
  socket: WMexSocketLike,
  options?: {
    timeoutMs?: number;
  }
): Promise<WMexSubscribedDecodeResult> {
  if (typeof socket.query !== 'function') {
    throw new Error('Baileys socket.query API unavailable for read-only w:mex subscribed query.');
  }
  if (!READ_ONLY_MEX_QUERY_IDS.has(NEWSLETTER_SUBSCRIBED_QUERY_ID)) {
    throw new Error(`Rejected non-allowlisted w:mex query_id "${NEWSLETTER_SUBSCRIBED_QUERY_ID}" (read-only guard).`);
  }
  const msgTag =
    typeof socket.generateMessageTag === 'function'
      ? socket.generateMessageTag()
      : `mex-sub-ro-${Date.now()}-${(fallbackTagCounter += 1)}`;
  const iqNode = {
    tag: 'iq',
    attrs: {
      id: msgTag,
      type: 'get',
      to: S_WHATSAPP_NET_JID,
      xmlns: MEX_XMLNS,
    },
    content: [
      {
        tag: 'query',
        attrs: {
          query_id: NEWSLETTER_SUBSCRIBED_QUERY_ID,
        },
        content: Buffer.from(JSON.stringify({ variables: {} }), 'utf-8'),
      },
    ],
  };

  const timeoutMs = Math.max(500, Math.floor(options?.timeoutMs ?? 15_000));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rawResult: unknown;
  try {
    rawResult = await Promise.race([
      socket.query(iqNode),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Timeout after ${timeoutMs}ms during read-only w:mex subscribed query`)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }

  return decodeWMexSubscribedNode(rawResult);
}

/**
 * Detects the known Baileys 7.3.1 `executeWMexQuery` JSON.parse crash on binary Argo payloads.
 */
export function isBaileysBinaryMexJsonError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /is not valid json/i.test(msg) && /[\u0000-\u001f]/.test(msg);
}
