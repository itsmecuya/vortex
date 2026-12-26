/**
 * Cryptographic Channel Manifest Integrity Verifier (SHA-256 + Ed25519).
 *
 * Roles:
 * - SHA-256: deterministic digest of the canonical UTF-8 manifest bytes.
 * - Ed25519: asymmetric digital signature verified with a separately anchored public key.
 * - Base64: transport encoding ONLY (for DER SPKI public key and raw 64-byte signature).
 *
 * Fail-closed contract:
 * Any altered/added/removed/duplicated ID, malformed manifest, SHA-256 mismatch,
 * invalid Base64/Ed25519 signature, or mismatched public key returns:
 *   { ok: false, code: 'CHANNEL_INTEGRITY_INVALID', ... }
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64,
  EXPECTED_MANIFEST_CHANNEL_COUNT,
  PINNED_MANIFEST_SHA256,
  UNSIGNED_SIGNATURE_MARKER,
} from './channelPublicKey.ts';

export const NEWSLETTER_JID_RE = /^\d{8,25}@newsletter$/;

export interface ChannelManifestPayload {
  algorithm: 'Ed25519';
  channels: string[];
  digestAlgorithm: 'SHA-256';
  packageId: 'wa.agent.cuya';
  product: 'WA AGENT';
  schemaVersion: 1;
}

export type ChannelSignatureStatus = 'VERIFIED' | 'NOT_PROVISIONED' | 'INVALID';
export type ChannelProtectionLevel =
  | 'ED25519_AND_SHA256_VERIFIED'
  | 'SHA256_PINNED_AWAITING_ED25519'
  | 'INVALID';

export type ChannelStatusLabel =
  | 'CHANNEL_INTEGRITY_VALID'
  | 'CHANNEL_INTEGRITY_SHA256_ONLY'
  | 'CHANNEL_INTEGRITY_INVALID';

export interface ChannelIntegrityResult {
  ok: boolean;
  code: 'OK' | 'CHANNEL_INTEGRITY_INVALID';
  statusLabel: ChannelStatusLabel;
  reason: string;
  failedPath: string | null;
  sha256: string | null;
  expectedSha256: string;
  sha256Match: boolean;
  signatureStatus: ChannelSignatureStatus;
  publicKeyFingerprint: string | null;
  ed25519Active: boolean;
  sha256Active: boolean;
  protectionLevel: ChannelProtectionLevel;
  channelCount: number;
  channels: string[];
  checkedAt: number;
  manifestPath: string;
  signaturePath: string;
}

export interface VerifyChannelIntegrityOptions {
  manifestPath?: string;
  signaturePath?: string;
  expectedSha256?: string;
  publicKeySpkiBase64?: string | null;
  /** When true, fails closed if Ed25519 signature or public key is not yet provisioned. */
  requireSignature?: boolean;
  /** Optional raw manifest content override (used in unit tests). */
  rawManifestContent?: string;
  /** Optional raw signature content override (used in unit tests). */
  rawSignatureContent?: string;
}

export function canonicalizeChannelManifest(rawInput: string | Record<string, unknown>): {
  ok: true;
  manifest: ChannelManifestPayload;
  canonicalJson: string;
  canonicalBytes: Buffer;
} | {
  ok: false;
  reason: string;
} {
  let obj: unknown;
  if (typeof rawInput === 'string') {
    try {
      obj = JSON.parse(rawInput);
    } catch (err) {
      return {
        ok: false,
        reason: `Manifest JSON is malformed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  } else {
    obj = rawInput;
  }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, reason: 'Manifest root must be a JSON object.' };
  }

  const record = obj as Record<string, unknown>;
  if (record.schemaVersion !== 1) {
    return { ok: false, reason: `Unsupported manifest schemaVersion: ${String(record.schemaVersion)}.` };
  }
  if (record.product !== 'WA AGENT') {
    return { ok: false, reason: `Unexpected manifest product: ${String(record.product)}.` };
  }
  if (record.packageId !== 'wa.agent.cuya') {
    return { ok: false, reason: `Unexpected manifest packageId: ${String(record.packageId)}.` };
  }
  if (record.algorithm !== 'Ed25519') {
    return { ok: false, reason: `Manifest signature algorithm must be Ed25519 (got ${String(record.algorithm)}).` };
  }
  if (record.digestAlgorithm !== 'SHA-256') {
    return { ok: false, reason: `Manifest digest algorithm must be SHA-256 (got ${String(record.digestAlgorithm)}).` };
  }
  if (!Array.isArray(record.channels)) {
    return { ok: false, reason: 'Manifest "channels" must be an array.' };
  }

  const seen = new Set<string>();
  const validated: string[] = [];
  for (const item of record.channels) {
    if (typeof item !== 'string') {
      return { ok: false, reason: 'Manifest channel entry must be a string.' };
    }
    const clean = item.trim();
    if (clean !== item) {
      return { ok: false, reason: `Manifest channel entry contains ambiguous whitespace: "${item}".` };
    }
    if (!NEWSLETTER_JID_RE.test(clean)) {
      return { ok: false, reason: `Invalid WhatsApp newsletter JID format: "${clean}".` };
    }
    if (seen.has(clean)) {
      return { ok: false, reason: `Duplicate channel JID detected in manifest: "${clean}".` };
    }
    seen.add(clean);
    validated.push(clean);
  }

  if (validated.length !== EXPECTED_MANIFEST_CHANNEL_COUNT) {
    return {
      ok: false,
      reason: `Manifest must contain exactly ${EXPECTED_MANIFEST_CHANNEL_COUNT} channels (got ${validated.length}).`,
    };
  }

  const sortedChannels = [...validated].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const manifest: ChannelManifestPayload = {
    algorithm: 'Ed25519',
    channels: sortedChannels,
    digestAlgorithm: 'SHA-256',
    packageId: 'wa.agent.cuya',
    product: 'WA AGENT',
    schemaVersion: 1,
  };

  // Keys strictly in ASCII alphabetical order, zero whitespace, deterministic UTF-8 bytes
  const canonicalJson = JSON.stringify({
    algorithm: manifest.algorithm,
    channels: manifest.channels,
    digestAlgorithm: manifest.digestAlgorithm,
    packageId: manifest.packageId,
    product: manifest.product,
    schemaVersion: manifest.schemaVersion,
  });

  return {
    ok: true,
    manifest,
    canonicalJson,
    canonicalBytes: Buffer.from(canonicalJson, 'utf8'),
  };
}

export function computeManifestSha256(canonicalBytes: Buffer): string {
  return crypto.createHash('sha256').update(canonicalBytes).digest('hex');
}

/** RFC 8410 ASN.1 DER SubjectPublicKeyInfo prefix for Ed25519 (12 bytes + 32-byte raw key = 44 bytes). */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** Computes the SHA-256 fingerprint over decoded 44-byte DER SPKI Ed25519 public key bytes. */
export function computePublicKeyFingerprint(publicKeySpkiBase64: string | null | undefined): string | null {
  const clean = String(publicKeySpkiBase64 ?? '').trim();
  if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) return null;
  try {
    const der = Buffer.from(clean, 'base64');
    if (der.length !== 44 || !der.subarray(0, 12).equals(ED25519_SPKI_PREFIX)) return null;
    const keyObj = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    if (keyObj.asymmetricKeyType !== 'ed25519') return null;
    return crypto.createHash('sha256').update(der).digest('hex');
  } catch {
    return null;
  }
}

export function verifyEd25519Signature(
  canonicalBytes: Buffer,
  signatureBase64: string,
  publicKeySpkiBase64: string
): { valid: boolean; reason?: string } {
  const cleanSig = signatureBase64.trim();
  const cleanKey = publicKeySpkiBase64.trim();
  if (!cleanSig || !/^[A-Za-z0-9+/=]+$/.test(cleanSig)) {
    return { valid: false, reason: 'Ed25519 signature is not valid Base64.' };
  }
  if (!cleanKey || !/^[A-Za-z0-9+/=]+$/.test(cleanKey)) {
    return { valid: false, reason: 'Ed25519 public key is not valid Base64.' };
  }

  let sigBytes: Buffer;
  let keyObj: crypto.KeyObject;
  try {
    sigBytes = Buffer.from(cleanSig, 'base64');
    if (sigBytes.length !== 64) {
      return { valid: false, reason: `Ed25519 signature must decode to 64 bytes (got ${sigBytes.length}).` };
    }
    const keyDer = Buffer.from(cleanKey, 'base64');
    if (keyDer.length !== 44 || !keyDer.subarray(0, 12).equals(ED25519_SPKI_PREFIX)) {
      return { valid: false, reason: 'Ed25519 SPKI public key must be exact 44-byte RFC 8410 DER.' };
    }
    keyObj = crypto.createPublicKey({ key: keyDer, format: 'der', type: 'spki' });
    if (keyObj.asymmetricKeyType !== 'ed25519') {
      return { valid: false, reason: `Expected Ed25519 public key (got ${keyObj.asymmetricKeyType ?? 'unknown'}).` };
    }
  } catch (err) {
    return {
      valid: false,
      reason: `Failed parsing Ed25519 public key or signature: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const valid = crypto.verify(null, canonicalBytes, keyObj, sigBytes);
  return valid
    ? { valid: true }
    : { valid: false, reason: 'Ed25519 digital signature verification failed.' };
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a.toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyChannelIntegrity(options?: VerifyChannelIntegrityOptions): ChannelIntegrityResult {
  const checkedAt = Date.now();
  const rootDir = process.env.WA_AGENT_RUNTIME_DIR?.trim() || process.cwd();
  const manifestPath = options?.manifestPath ?? path.join(rootDir, 'config', 'channels.manifest.json');
  const signaturePath = options?.signaturePath ?? path.join(rootDir, 'config', 'channels.manifest.sig');
  const expectedSha256 = (options?.expectedSha256 ?? PINNED_MANIFEST_SHA256).toLowerCase();
  const publicKeyB64 =
    options?.publicKeySpkiBase64 !== undefined
      ? options.publicKeySpkiBase64
      : CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64;
  const publicKeyFingerprint = computePublicKeyFingerprint(publicKeyB64);
  const requireSignature = options?.requireSignature === true;

  const fail = (
    reason: string,
    failedPath: string | null,
    extra?: Partial<Pick<ChannelIntegrityResult, 'sha256' | 'sha256Match' | 'signatureStatus' | 'channelCount'>>
  ): ChannelIntegrityResult => ({
    ok: false,
    code: 'CHANNEL_INTEGRITY_INVALID',
    statusLabel: 'CHANNEL_INTEGRITY_INVALID',
    reason,
    failedPath,
    sha256: extra?.sha256 ?? null,
    expectedSha256,
    sha256Match: extra?.sha256Match ?? false,
    signatureStatus: extra?.signatureStatus ?? 'INVALID',
    publicKeyFingerprint,
    ed25519Active: false,
    sha256Active: Boolean(extra?.sha256Match),
    protectionLevel: 'INVALID',
    channelCount: extra?.channelCount ?? 0,
    channels: [],
    checkedAt,
    manifestPath,
    signaturePath,
  });

  // 1. Read manifest
  let rawManifest = options?.rawManifestContent;
  if (rawManifest === undefined) {
    if (!fs.existsSync(manifestPath)) {
      return fail(`Channel manifest file not found: ${manifestPath}`, manifestPath);
    }
    try {
      rawManifest = fs.readFileSync(manifestPath, 'utf8');
    } catch (err) {
      return fail(
        `Unable to read channel manifest: ${err instanceof Error ? err.message : String(err)}`,
        manifestPath
      );
    }
  }

  // 2. Canonicalize & validate exact 8 unique @newsletter IDs
  const canon = canonicalizeChannelManifest(rawManifest);
  if (!canon.ok) {
    return fail(canon.reason, manifestPath);
  }

  // 3. Reproducible SHA-256 verification against independent trust anchor
  const actualSha256 = computeManifestSha256(canon.canonicalBytes);
  const sha256Match = timingSafeHexEqual(actualSha256, expectedSha256);
  if (!sha256Match) {
    return fail(
      `SHA-256 mismatch for canonical channel manifest (expected ${expectedSha256.slice(0, 12)}…, got ${actualSha256.slice(0, 12)}…).`,
      manifestPath,
      { sha256: actualSha256, sha256Match: false, channelCount: canon.manifest.channels.length }
    );
  }

  // 4. Read signature file
  let rawSig = options?.rawSignatureContent;
  if (rawSig === undefined) {
    if (!fs.existsSync(signaturePath)) {
      if (!requireSignature && !publicKeyB64) {
        return {
          ok: true,
          code: 'OK',
          statusLabel: 'CHANNEL_INTEGRITY_SHA256_ONLY',
          reason: 'Canonical manifest & SHA-256 verified against code anchor. Ed25519 signature not yet provisioned.',
          failedPath: null,
          sha256: actualSha256,
          expectedSha256,
          sha256Match: true,
          signatureStatus: 'NOT_PROVISIONED',
          publicKeyFingerprint: null,
          ed25519Active: false,
          sha256Active: true,
          protectionLevel: 'SHA256_PINNED_AWAITING_ED25519',
          channelCount: canon.manifest.channels.length,
          channels: canon.manifest.channels,
          checkedAt,
          manifestPath,
          signaturePath,
        };
      }
      return fail(`Channel manifest signature file not found: ${signaturePath}`, signaturePath, {
        sha256: actualSha256,
        sha256Match: true,
        signatureStatus: 'INVALID',
        channelCount: canon.manifest.channels.length,
      });
    }
    try {
      rawSig = fs.readFileSync(signaturePath, 'utf8');
    } catch (err) {
      return fail(
        `Unable to read channel manifest signature: ${err instanceof Error ? err.message : String(err)}`,
        signaturePath,
        { sha256: actualSha256, sha256Match: true, channelCount: canon.manifest.channels.length }
      );
    }
  }

  const trimmedSig = rawSig.trim();
  const sigIsPlaceholder = trimmedSig === UNSIGNED_SIGNATURE_MARKER || trimmedSig === '';

  // 5. Partial provisioning / missing key / placeholder checks (fail-closed)
  if (!publicKeyB64 && !sigIsPlaceholder) {
    return fail(
      'Ed25519 signature file is present, but the backend public key trust anchor is missing.',
      'src/security/channelPublicKey.ts',
      { sha256: actualSha256, sha256Match: true, signatureStatus: 'INVALID', channelCount: canon.manifest.channels.length }
    );
  }
  if (publicKeyB64 && sigIsPlaceholder) {
    return fail(
      'Ed25519 public key trust anchor is provisioned, but config/channels.manifest.sig is missing or unsigned.',
      signaturePath,
      { sha256: actualSha256, sha256Match: true, signatureStatus: 'INVALID', channelCount: canon.manifest.channels.length }
    );
  }
  if (!publicKeyB64 && sigIsPlaceholder) {
    if (requireSignature) {
      return fail(
        'Strict Ed25519 signature verification requested, but offline signing key & signature have not been provisioned.',
        signaturePath,
        { sha256: actualSha256, sha256Match: true, signatureStatus: 'NOT_PROVISIONED', channelCount: canon.manifest.channels.length }
      );
    }
    return {
      ok: true,
      code: 'OK',
      statusLabel: 'CHANNEL_INTEGRITY_SHA256_ONLY',
      reason: 'Canonical manifest & SHA-256 verified against code anchor. Ed25519 signature awaiting trusted offline provisioning.',
      failedPath: null,
      sha256: actualSha256,
      expectedSha256,
      sha256Match: true,
      signatureStatus: 'NOT_PROVISIONED',
      publicKeyFingerprint: null,
      ed25519Active: false,
      sha256Active: true,
      protectionLevel: 'SHA256_PINNED_AWAITING_ED25519',
      channelCount: canon.manifest.channels.length,
      channels: canon.manifest.channels,
      checkedAt,
      manifestPath,
      signaturePath,
    };
  }

  // 6. Full Ed25519 verification against independent trust anchor public key
  const sigCheck = verifyEd25519Signature(canon.canonicalBytes, trimmedSig, publicKeyB64!);
  if (!sigCheck.valid) {
    return fail(sigCheck.reason ?? 'Ed25519 signature verification failed.', signaturePath, {
      sha256: actualSha256,
      sha256Match: true,
      signatureStatus: 'INVALID',
      channelCount: canon.manifest.channels.length,
    });
  }

  return {
    ok: true,
    code: 'OK',
    statusLabel: 'CHANNEL_INTEGRITY_VALID',
    reason: 'Canonical manifest SHA-256 and Ed25519 digital signature verified.',
    failedPath: null,
    sha256: actualSha256,
    expectedSha256,
    sha256Match: true,
    signatureStatus: 'VERIFIED',
    publicKeyFingerprint,
    ed25519Active: true,
    sha256Active: true,
    protectionLevel: 'ED25519_AND_SHA256_VERIFIED',
    channelCount: canon.manifest.channels.length,
    channels: canon.manifest.channels,
    checkedAt,
    manifestPath,
    signaturePath,
  };
}
