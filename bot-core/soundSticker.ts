import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  generateWAMessageContent,
  generateWAMessageFromContent,
  prepareWAMessageMedia,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import { ensureWritableTempDir, runMediaCommand } from './mediaExecEngine.ts';

async function execFileAsync(
  command: string,
  args: string[],
  opts?: { timeout?: number }
): Promise<{ stdout: string; stderr: string }> {
  const res = await runMediaCommand(command, args, { timeoutMs: opts?.timeout });
  return { stdout: res.stdout, stderr: res.stderr };
}

/**
 * WhatsApp protobuf wire numbers for Sound Stickers (animated WebP + attached Opus audio).
 * Field 134 wraps a FutureProofMessage (field 1) whose stickerMessage (field 26) carries
 * an embedded audioMessage (field 26) plus contextInfo.mediaDomainInfo (field 17 -> 74).
 */
export const SOUND_STICKER_FIELD = 134;
export const FUTURE_PROOF_MESSAGE_FIELD = 1;
export const STICKER_FIELD = 26;
export const STICKER_AUDIO_FIELD = 26;
export const STICKER_PREMIUM_FIELD = 24;
export const CONTEXT_INFO_FIELD = 17;
export const MEDIA_DOMAIN_INFO_FIELD = 74;
export const MEDIA_KEY_DOMAIN_E2EE_CHAT = 1;
export const MAX_SOUND_SECONDS = 8;
const WAVEFORM_BARS = 32;

const NON_CONTENT_KEYS = new Set(['messageContextInfo', 'senderKeyDistributionMessage']);

export function readVarint(buf: Uint8Array, startPos: number): [number, number] {
  let value = 0;
  let mult = 1;
  let pos = startPos;
  for (let i = 0; i < 10; i++) {
    if (pos >= buf.length) throw new RangeError('varint truncated');
    const byte = buf[pos++];
    value += (byte & 0x7f) * mult;
    if (byte < 0x80) return [value, pos];
    mult *= 128;
  }
  throw new RangeError('varint too long');
}

export function findProtobufField(buf: Uint8Array, targetField: number): Uint8Array | null {
  let pos = 0;
  while (pos < buf.length) {
    let tag: number;
    [tag, pos] = readVarint(buf, pos);
    const fieldNum = Math.floor(tag / 8);
    const wireType = tag & 7;
    if (wireType === 0) {
      [, pos] = readVarint(buf, pos);
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 5) {
      pos += 4;
    } else if (wireType === 2) {
      let len: number;
      [len, pos] = readVarint(buf, pos);
      if (pos + len > buf.length) throw new RangeError('protobuf length-delimited field truncated');
      if (fieldNum === targetField) {
        return buf.subarray(pos, pos + len);
      }
      pos += len;
    } else {
      return null;
    }
  }
  return null;
}

function isEmptyDecodedMessage(msg: Record<string, unknown>): boolean {
  for (const k of Object.keys(msg)) {
    if (!NON_CONTENT_KEYS.has(k) && msg[k] != null) return false;
  }
  return true;
}

function hasFieldValue(obj: Record<string, unknown> | null | undefined, key: string): boolean {
  return Boolean(obj && obj[key] != null && Object.prototype.hasOwnProperty.call(obj, key));
}

let installed = false;

interface ProtoWriter {
  uint32: (val: number) => ProtoWriter;
  int32: (val: number) => ProtoWriter;
  bytes: (val: Uint8Array) => ProtoWriter;
  fork: () => ProtoWriter;
  ldelim: () => ProtoWriter;
}

interface ProtoMessageClass {
  prototype: Record<string, unknown>;
  decode: (reader: unknown, length?: number) => Record<string, unknown>;
  encode: (message: Record<string, unknown>, writer?: ProtoWriter) => ProtoWriter;
  StickerMessage: {
    prototype: Record<string, unknown>;
    encode: (message: Record<string, unknown>, writer?: ProtoWriter) => ProtoWriter;
  };
  AudioMessage: {
    decode: (reader: unknown, length?: number) => Record<string, unknown>;
    encode: (message: Record<string, unknown>, writer?: ProtoWriter) => ProtoWriter;
  };
  FutureProofMessage: {
    encode: (message: Record<string, unknown>, writer?: ProtoWriter) => ProtoWriter;
  };
}

/**
 * Installs idempotent protobuf encode/decode support for field-134 sound stickers
 * onto Baileys' `proto` namespace before any WhatsApp socket is created.
 */
export function installSoundStickerSupport(
  protoNs: { Message?: ProtoMessageClass } | null | undefined,
  logger?: { warn?: (msg: string) => void }
): boolean {
  if (installed) return true;
  const Message = protoNs?.Message;
  if (!Message || typeof Message.decode !== 'function' || typeof Message.encode !== 'function') {
    return false;
  }
  installed = true;

  const originalDecode = Message.decode.bind(Message);
  Message.decode = function decodeSoundStickerAware(reader: unknown, length?: number) {
    let raw: Uint8Array | undefined;
    if (reader instanceof Uint8Array) {
      raw = reader;
    } else if (reader && typeof reader === 'object' && 'buf' in reader) {
      const r = reader as { buf: Uint8Array; pos: number; len: number };
      const end = length === undefined ? r.len : r.pos + length;
      raw = r.buf.subarray(r.pos, end);
    }

    const decoded = originalDecode(reader, length);
    if (!raw || !isEmptyDecodedMessage(decoded)) return decoded;

    try {
      const wrapper = findProtobufField(raw, SOUND_STICKER_FIELD);
      if (!wrapper) return decoded;
      const innerBytes = findProtobufField(wrapper, FUTURE_PROOF_MESSAGE_FIELD);
      if (!innerBytes) return decoded;
      const inner = originalDecode(innerBytes);
      if (inner.stickerMessage && typeof inner.stickerMessage === 'object') {
        const stickerBytes = findProtobufField(innerBytes, STICKER_FIELD);
        const audioBytes = stickerBytes ? findProtobufField(stickerBytes, STICKER_AUDIO_FIELD) : null;
        if (audioBytes) {
          (inner.stickerMessage as Record<string, unknown>).audioMessage = Message.AudioMessage.decode(audioBytes);
        }
      }
      for (const k of Object.keys(inner)) {
        if (inner[k] != null && decoded[k] == null) {
          decoded[k] = inner[k];
        }
      }
    } catch (err) {
      logger?.warn?.(
        `[soundSticker] failed decoding field 134: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    return decoded;
  };

  if (!('audioMessage' in Message.StickerMessage.prototype)) {
    const originalStickerEncode = Message.StickerMessage.encode.bind(Message.StickerMessage);
    Message.StickerMessage.encode = function encodeStickerWithAudio(
      m: Record<string, unknown>,
      writer?: ProtoWriter
    ) {
      const w = originalStickerEncode(m, writer);
      if (hasFieldValue(m, 'premium')) {
        w.uint32(STICKER_PREMIUM_FIELD * 8 + 0).int32(Number(m.premium));
      }
      if (hasFieldValue(m, 'audioMessage')) {
        const audio = m.audioMessage as Record<string, unknown>;
        const sub = w.uint32(STICKER_AUDIO_FIELD * 8 + 2).fork();
        Message.AudioMessage.encode(audio, sub);
        if (audio.mediaKey && !hasFieldValue(audio, 'contextInfo')) {
          sub
            .uint32(CONTEXT_INFO_FIELD * 8 + 2)
            .fork()
            .uint32(MEDIA_DOMAIN_INFO_FIELD * 8 + 2)
            .fork()
            .uint32(1 * 8 + 0)
            .int32(MEDIA_KEY_DOMAIN_E2EE_CHAT)
            .uint32(2 * 8 + 2)
            .bytes(audio.mediaKey as Uint8Array)
            .ldelim()
            .ldelim();
        }
        sub.ldelim();
      }
      return w;
    };
  }

  if (!('audioStickerMessage' in Message.prototype)) {
    const originalMessageEncode = Message.encode.bind(Message);
    Message.encode = function encodeMessageWithSoundSticker(
      m: Record<string, unknown>,
      writer?: ProtoWriter
    ) {
      const w = originalMessageEncode(m, writer);
      if (hasFieldValue(m, 'audioStickerMessage')) {
        const field = w.uint32(SOUND_STICKER_FIELD * 8 + 2);
        const value = m.audioStickerMessage;
        if (value instanceof Uint8Array) {
          field.bytes(value);
        } else {
          Message.FutureProofMessage.encode(value as Record<string, unknown>, field.fork()).ldelim();
        }
      }
      return w;
    };
  }

  return true;
}

export function isSoundStickerSupportInstalled(): boolean {
  return installed;
}

export function isAnimatedWebp(buf: Buffer): boolean {
  return (
    Buffer.isBuffer(buf) &&
    buf.length > 16 &&
    buf.toString('ascii', 8, 12) === 'WEBP' &&
    buf.indexOf('ANIM', 12, 'ascii') !== -1
  );
}

/**
 * Computes exact Opus-in-Ogg duration from the last OggS granule position and OpusHead pre-skip.
 */
export function oggOpusDuration(buf: Buffer): number | null {
  try {
    const last = buf.lastIndexOf('OggS');
    const head = buf.indexOf('OpusHead');
    if (last < 0 || head < 0 || last + 14 > buf.length || head + 12 > buf.length) return null;
    const granule = Number(buf.readBigUInt64LE(last + 6));
    const preSkip = buf.readUInt16LE(head + 10);
    return Math.max(0, granule - preSkip) / 48000;
  } catch {
    return null;
  }
}

export interface ExtractedSoundStickerAudio {
  audio: Buffer;
  seconds: number;
  waveform: Buffer | null;
}

/**
 * Generates a 32-bar loudness waveform (0..99) from an Ogg Opus file via FFmpeg s16le PCM.
 */
function resolveSoundStickerTempDir(accountId?: string): string {
  const safeAccount = (accountId || 'shared').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  return ensureWritableTempDir(path.join('wa-agent-media', safeAccount));
}

export async function computeAudioWaveform(
  ffmpegPath: string,
  oggPath: string,
  accountId?: string
): Promise<Buffer | null> {
  const tempRoot = resolveSoundStickerTempDir(accountId);
  const pcmPath = path.join(tempRoot, `wa-wf-${crypto.randomBytes(6).toString('hex')}.pcm`);
  try {
    await execFileAsync(
      ffmpegPath,
      ['-y', '-i', oggPath, '-f', 's16le', '-ac', '1', '-ar', '8000', pcmPath],
      { timeout: 30_000 }
    );
    const pcm = fs.readFileSync(pcmPath);
    const sampleCount = pcm.length >> 1;
    if (!sampleCount) return null;
    const perBar = Math.max(1, Math.floor(sampleCount / WAVEFORM_BARS));
    const peaks = new Array<number>(WAVEFORM_BARS).fill(0);
    for (let b = 0; b < WAVEFORM_BARS; b++) {
      const end = Math.min(sampleCount, (b + 1) * perBar);
      for (let i = b * perBar; i < end; i++) {
        const amp = Math.abs(pcm.readInt16LE(i * 2));
        if (amp > peaks[b]) peaks[b] = amp;
      }
    }
    const maxPeak = Math.max(...peaks) || 1;
    return Buffer.from(peaks.map((p) => Math.round((p / maxPeak) * 99)));
  } catch {
    return null;
  } finally {
    fs.promises.unlink(pcmPath).catch(() => undefined);
  }
}

/**
 * Extracts mono 48kHz Opus audio from a video buffer for embedding inside a sound sticker.
 * Returns null cleanly when the video has no usable audio stream.
 */
export async function extractSoundStickerAudio(
  ffmpegPath: string,
  input: Buffer,
  inputExt: string,
  maxSeconds = MAX_SOUND_SECONDS,
  accountId?: string
): Promise<ExtractedSoundStickerAudio | null> {
  const id = crypto.randomBytes(6).toString('hex');
  const safeExt = (inputExt || 'mp4').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'mp4';
  const tempRoot = resolveSoundStickerTempDir(accountId);
  const inFile = path.join(tempRoot, `wa-ss-in-${id}.${safeExt}`);
  const outFile = path.join(tempRoot, `wa-ss-out-${id}.ogg`);
  const duration = Math.max(1, Math.min(maxSeconds || MAX_SOUND_SECONDS, MAX_SOUND_SECONDS));
  fs.writeFileSync(inFile, input);
  try {
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-i',
        inFile,
        '-vn',
        '-map',
        '0:a:0',
        '-af',
        'aresample=48000:async=1:first_pts=0',
        '-t',
        String(duration),
        '-c:a',
        'libopus',
        '-b:a',
        '48k',
        '-ac',
        '1',
        '-ar',
        '48000',
        '-application',
        'audio',
        '-map_metadata',
        '-1',
        outFile,
      ],
      { timeout: 60_000 }
    );
    const audio = fs.readFileSync(outFile);
    const isOgg = audio.length > 4 && audio.subarray(0, 4).toString('ascii') === 'OggS';
    const realSeconds = isOgg ? oggOpusDuration(audio) : null;
    if (!isOgg || audio.length <= 1024 || (realSeconds !== null && realSeconds < 0.3)) {
      return null;
    }
    const waveform = await computeAudioWaveform(ffmpegPath, outFile, accountId);
    return {
      audio,
      seconds: Math.max(1, Math.round(realSeconds ?? duration)),
      waveform,
    };
  } catch (err) {
    const e = err as { message?: string; stderr?: string };
    const detail = `${e?.message ?? ''} ${e?.stderr ?? ''}`;
    if (/stream map|matches no streams|does not contain any stream/i.test(detail)) {
      return null;
    }
    throw err;
  } finally {
    fs.promises.unlink(inFile).catch(() => undefined);
    fs.promises.unlink(outFile).catch(() => undefined);
  }
}

/**
 * Uploads both the animated WebP sticker and Opus audio via Baileys, attaches
 * audioMessage onto stickerMessage, wraps it in field 134 (`audioStickerMessage`),
 * and delivers a single native WhatsApp sound sticker via `relayMessage`.
 */
export async function sendSoundSticker(
  sock: WASocket,
  jid: string,
  payload: {
    sticker: Buffer;
    audio: Buffer;
    seconds?: number;
    waveform?: Buffer | null;
  },
  options: { quoted?: WAMessage; onMessageId?: (id: string) => void } = {}
): Promise<WAMessage> {
  const upload = sock.waUploadToServer;
  const [stickerContent, preparedAudio] = await Promise.all([
    generateWAMessageContent({ sticker: payload.sticker }, { upload }),
    prepareWAMessageMedia(
      { audio: payload.audio, mimetype: 'audio/ogg; codecs=opus' },
      { upload }
    ),
  ]);

  const audioMessage = preparedAudio.audioMessage as Record<string, unknown>;
  if (payload.seconds) audioMessage.seconds = Math.round(payload.seconds);
  if (payload.waveform) audioMessage.waveform = payload.waveform;

  const built = generateWAMessageFromContent(jid, stickerContent, {
    userJid: sock.user?.id ?? '',
    quoted: options.quoted,
  });

  const builtMsg = built.message as Record<string, unknown>;
  const stickerMessage = builtMsg.stickerMessage as Record<string, unknown>;
  const messageContextInfo = builtMsg.messageContextInfo;

  stickerMessage.audioMessage = audioMessage;
  stickerMessage.isAnimated = isAnimatedWebp(payload.sticker);
  stickerMessage.stickerSentTs = Date.now();
  stickerMessage.isAvatar = false;
  stickerMessage.isAiSticker = false;
  stickerMessage.isLottie = false;
  stickerMessage.premium = 0;

  const content = Object.create({ stickerMessage }) as Record<string, unknown>;
  content.audioStickerMessage = { message: { stickerMessage } };
  if (messageContextInfo) {
    content.messageContextInfo = messageContextInfo;
  }

  if (!built.key?.id) {
    throw new Error('WhatsApp relay did not generate a message acknowledgement ID for sound sticker.');
  }
  options.onMessageId?.(built.key.id);
  const relayResult = await sock.relayMessage(jid, content as never, { messageId: built.key.id });
  if (typeof relayResult === 'string' && !relayResult.trim()) {
    throw new Error('Sound sticker relay was not acknowledged by WhatsApp.');
  }
  built.message = { stickerMessage } as WAMessage['message'];
  return built;
}
