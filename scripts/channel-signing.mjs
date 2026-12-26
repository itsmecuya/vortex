#!/usr/bin/env node
/**
 * Offline Ed25519 + SHA-256 Signing & Anchor Verification Tool for config/channels.manifest.json.
 *
 * Security invariants:
 * - Never embeds a private key.
 * - Never prints or logs private key material.
 * - Refuses to generate or read a private key INSIDE the repository working tree (symlink/realpath checked).
 * - Refuses to overwrite an existing private key file without explicit --force.
 * - Uses Node.js built-in node:crypto (Ed25519 + SHA-256).
 *
 * Usage:
 *   node scripts/channel-signing.mjs digest
 *   node scripts/channel-signing.mjs check-anchors
 *   node scripts/channel-signing.mjs keygen --out-dir /secure/offline/path [--force]
 *   node scripts/channel-signing.mjs fingerprint (--public-key <B64_SPKI> | --public-key-file <PATH>)
 *   node scripts/channel-signing.mjs sign --private-key /secure/offline/path/wa-agent-channel-ed25519.private.pem
 *   node scripts/channel-signing.mjs verify [--public-key <B64_SPKI> | --public-key-file <PATH>] [--require-signature]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = fs.realpathSync(path.resolve(__dirname, '..'));
const MANIFEST_PATH = path.join(REPO_ROOT, 'config', 'channels.manifest.json');
const DIGEST_PATH = path.join(REPO_ROOT, 'config', 'channels.manifest.sha256');
const SIGNATURE_PATH = path.join(REPO_ROOT, 'config', 'channels.manifest.sig');
const BACKEND_ANCHOR_PATH = path.join(REPO_ROOT, 'src', 'security', 'channelPublicKey.ts');
const ANDROID_ANCHOR_PATH = path.join(
  REPO_ROOT,
  'android',
  'app',
  'src',
  'main',
  'java',
  'wa',
  'agent',
  'cuya',
  'security',
  'ChannelTrustAnchor.kt'
);
const UNSIGNED_MARKER = 'UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY';
const NEWSLETTER_RE = /^\d{8,25}@newsletter$/;

function readArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return null;
  return process.argv[idx + 1];
}

function hasFlag(flag) {
  return process.argv.includes(flag);
}

/** Resolves nearest existing ancestor via realpathSync to prevent symlink escapes into the repo. */
function resolveRealPathSafe(targetPath) {
  const abs = path.resolve(targetPath);
  const parts = [];
  let cursor = abs;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    parts.unshift(path.basename(cursor));
    cursor = parent;
  }
  const realBase = fs.existsSync(cursor) ? fs.realpathSync(cursor) : cursor;
  return path.join(realBase, ...parts);
}

function isInsideRepo(targetPath) {
  const resolved = resolveRealPathSafe(targetPath);
  return resolved === REPO_ROOT || resolved.startsWith(REPO_ROOT + path.sep);
}

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function computePublicKeyFingerprint(spkiB64) {
  const clean = String(spkiB64 || '').trim();
  if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) {
    throw new Error('Ed25519 public key must be valid Base64 SPKI DER.');
  }
  const der = Buffer.from(clean, 'base64');
  if (der.length !== 44 || !der.subarray(0, 12).equals(ED25519_SPKI_PREFIX)) {
    throw new Error('Ed25519 SPKI public key must be exact 44-byte RFC 8410 DER.');
  }
  const keyObj = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
  if (keyObj.asymmetricKeyType !== 'ed25519') {
    throw new Error(`Expected Ed25519 public key (got ${keyObj.asymmetricKeyType ?? 'unknown'}).`);
  }
  return crypto.createHash('sha256').update(der).digest('hex');
}

function loadCanonicalManifest() {
  const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  if (
    parsed.schemaVersion !== 1 ||
    parsed.product !== 'WA AGENT' ||
    parsed.packageId !== 'wa.agent.cuya' ||
    parsed.algorithm !== 'Ed25519' ||
    parsed.digestAlgorithm !== 'SHA-256' ||
    !Array.isArray(parsed.channels)
  ) {
    throw new Error('Invalid manifest header fields.');
  }
  const seen = new Set();
  for (const ch of parsed.channels) {
    if (typeof ch !== 'string' || !NEWSLETTER_RE.test(ch.trim()) || ch !== ch.trim()) {
      throw new Error(`Invalid newsletter JID: ${String(ch)}`);
    }
    if (seen.has(ch)) throw new Error(`Duplicate newsletter JID: ${ch}`);
    seen.add(ch);
  }
  if (parsed.channels.length !== 8) {
    throw new Error(`Manifest must contain exactly 8 channels (got ${parsed.channels.length}).`);
  }
  const sorted = [...parsed.channels].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const canonical = JSON.stringify({
    algorithm: 'Ed25519',
    channels: sorted,
    digestAlgorithm: 'SHA-256',
    packageId: 'wa.agent.cuya',
    product: 'WA AGENT',
    schemaVersion: 1,
  });
  const bytes = Buffer.from(canonical, 'utf8');
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  return { canonical, bytes, sha256, channels: sorted };
}

function readPublicKeyArg() {
  const pubInline = readArgValue('--public-key');
  const pubFile = readArgValue('--public-key-file');
  if (pubFile) return fs.readFileSync(path.resolve(pubFile), 'utf8').trim();
  if (pubInline) return pubInline.trim();
  return null;
}

function extractTrustAnchors() {
  const backendSrc = fs.readFileSync(BACKEND_ANCHOR_PATH, 'utf8');
  const androidSrc = fs.readFileSync(ANDROID_ANCHOR_PATH, 'utf8');

  const bSha = backendSrc.match(/PINNED_MANIFEST_SHA256\s*=\s*'([0-9a-fA-F]{64})'/)?.[1]?.toLowerCase() ?? null;
  const bPubNull = /CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64\s*:\s*string\s*\|\s*null\s*=\s*null/.test(backendSrc);
  const bPubVal = backendSrc.match(/CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64\s*:\s*string\s*\|\s*null\s*=\s*'([^']+)'/)?.[1] ?? null;

  const aSha = androidSrc.match(/PINNED_MANIFEST_SHA256\s*:\s*String\s*=\s*"([0-9a-fA-F]{64})"/)?.[1]?.toLowerCase() ?? null;
  const aPubVal = androidSrc.match(/PUBLIC_KEY_SPKI_BASE64\s*:\s*String\s*=\s*"([^"]*)"/)?.[1] ?? null;

  return {
    backendSha256: bSha,
    backendPublicKey: bPubNull ? '' : bPubVal ?? '',
    androidSha256: aSha,
    androidPublicKey: (aPubVal ?? '').trim(),
  };
}

const cmd = process.argv[2] || '';

if (cmd === 'digest') {
  const { sha256 } = loadCanonicalManifest();
  console.log(`SHA-256: ${sha256}`);
  if (fs.existsSync(DIGEST_PATH)) {
    const stored = fs.readFileSync(DIGEST_PATH, 'utf8').trim().split(/\s+/)[0];
    console.log(stored === sha256 ? 'Digest file MATCHES canonical manifest.' : `MISMATCH (stored: ${stored})`);
    if (stored !== sha256) process.exit(1);
  }
} else if (cmd === 'fingerprint') {
  const pubB64 = readPublicKeyArg();
  if (!pubB64) {
    console.error('Error: pass --public-key <BASE64_SPKI> or --public-key-file <PATH>.');
    process.exit(1);
  }
  const fp = computePublicKeyFingerprint(pubB64);
  console.log(`SPKI SHA-256 Fingerprint: ${fp}`);
} else if (cmd === 'check-anchors') {
  const { bytes, sha256 } = loadCanonicalManifest();
  const digestStored = fs.existsSync(DIGEST_PATH)
    ? fs.readFileSync(DIGEST_PATH, 'utf8').trim().split(/\s+/)[0].toLowerCase()
    : '';
  const sigStored = fs.existsSync(SIGNATURE_PATH)
    ? fs.readFileSync(SIGNATURE_PATH, 'utf8').trim()
    : '';
  const anchors = extractTrustAnchors();
  const errors = [];

  if (digestStored !== sha256) errors.push(`config/channels.manifest.sha256 mismatch (got ${digestStored || 'missing'})`);
  if (anchors.backendSha256 !== sha256) errors.push(`src/security/channelPublicKey.ts SHA-256 mismatch`);
  if (anchors.androidSha256 !== sha256) errors.push(`ChannelTrustAnchor.kt SHA-256 mismatch`);
  if (anchors.backendPublicKey !== anchors.androidPublicKey) {
    errors.push('Backend and Android Ed25519 public key trust anchors do NOT match.');
  }

  const sigIsUnsigned = !sigStored || sigStored === UNSIGNED_MARKER;
  const pubPresent = Boolean(anchors.backendPublicKey);
  let fingerprint = null;
  let ed25519Status = 'NOT_PROVISIONED';

  if (pubPresent && sigIsUnsigned) {
    errors.push('Public key anchor is provisioned, but config/channels.manifest.sig is unsigned.');
  } else if (!pubPresent && !sigIsUnsigned) {
    errors.push('Signature file is populated, but public key anchors are empty.');
  } else if (pubPresent && !sigIsUnsigned) {
    try {
      fingerprint = computePublicKeyFingerprint(anchors.backendPublicKey);
      const keyObj = crypto.createPublicKey({
        key: Buffer.from(anchors.backendPublicKey, 'base64'),
        format: 'der',
        type: 'spki',
      });
      const sigBytes = Buffer.from(sigStored, 'base64');
      if (sigBytes.length !== 64 || !crypto.verify(null, bytes, keyObj, sigBytes)) {
        errors.push('Ed25519 signature verification FAILED against anchored public key.');
        ed25519Status = 'INVALID';
      } else {
        ed25519Status = 'VERIFIED';
      }
    } catch (err) {
      errors.push(`Ed25519 anchor validation error: ${err instanceof Error ? err.message : String(err)}`);
      ed25519Status = 'INVALID';
    }
  }

  const report = {
    ok: errors.length === 0,
    statusLabel:
      errors.length > 0
        ? 'CHANNEL_INTEGRITY_INVALID'
        : ed25519Status === 'VERIFIED'
          ? 'CHANNEL_INTEGRITY_VALID'
          : 'CHANNEL_INTEGRITY_SHA256_ONLY',
    manifestSha256: sha256,
    sha256Match: digestStored === sha256 && anchors.backendSha256 === sha256 && anchors.androidSha256 === sha256,
    ed25519Status,
    publicKeyFingerprint: fingerprint,
    anchorsMatch: anchors.backendSha256 === anchors.androidSha256 && anchors.backendPublicKey === anchors.androidPublicKey,
    errors,
  };
  console.log(JSON.stringify(report, null, 2));
  if (errors.length > 0) process.exit(1);
} else if (cmd === 'keygen') {
  const outDir = readArgValue('--out-dir');
  if (!outDir) {
    console.error('Error: --out-dir <path-outside-repository> is required.');
    process.exit(1);
  }
  if (isInsideRepo(outDir)) {
    console.error('Refusing to generate Ed25519 private signing key inside the repository tree.');
    process.exit(1);
  }
  const resolvedOut = path.resolve(outDir);
  const privPath = path.join(resolvedOut, 'wa-agent-channel-ed25519.private.pem');
  const pubPath = path.join(resolvedOut, 'wa-agent-channel-ed25519.public.spki.b64');
  const fpPath = path.join(resolvedOut, 'wa-agent-channel-ed25519.fingerprint.sha256');
  if (fs.existsSync(privPath) && !hasFlag('--force')) {
    console.error(`Refusing to overwrite existing private key: ${privPath} (pass --force to replace).`);
    process.exit(1);
  }
  fs.mkdirSync(resolvedOut, { recursive: true, mode: 0o700 });
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const privPem = privateKey.export({ format: 'pem', type: 'pkcs8' });
  const pubDer = publicKey.export({ format: 'der', type: 'spki' });
  const pubSpkiB64 = Buffer.from(pubDer).toString('base64');
  const fp = crypto.createHash('sha256').update(pubDer).digest('hex');
  fs.writeFileSync(privPath, privPem, { mode: 0o600 });
  fs.writeFileSync(pubPath, `${pubSpkiB64}\n`, { mode: 0o644 });
  fs.writeFileSync(fpPath, `${fp}  wa-agent-channel-ed25519.public.spki.b64\n`, { mode: 0o644 });
  console.log(`Private key saved OUTSIDE repo: ${privPath} (mode 0600 — keep offline!)`);
  console.log(`Public key (SPKI Base64) saved: ${pubPath}`);
  console.log(`Public key SPKI SHA-256 fingerprint: ${fp}`);
  console.log('Embed ONLY the public key Base64 value in:');
  console.log('  - src/security/channelPublicKey.ts');
  console.log('  - android/app/src/main/java/wa/agent/cuya/security/ChannelTrustAnchor.kt');
} else if (cmd === 'sign') {
  const privPath = readArgValue('--private-key');
  if (!privPath) {
    console.error('Error: --private-key <path-outside-repository> is required.');
    process.exit(1);
  }
  if (isInsideRepo(privPath)) {
    console.error('Refusing to read private signing key located inside the repository tree.');
    process.exit(1);
  }
  const { bytes, sha256 } = loadCanonicalManifest();
  const privPem = fs.readFileSync(path.resolve(privPath), 'utf8');
  const privKey = crypto.createPrivateKey({ key: privPem, format: 'pem', type: 'pkcs8' });
  if (privKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Provided private key is not Ed25519.');
  }
  const pubDer = crypto.createPublicKey(privKey).export({ format: 'der', type: 'spki' });
  const fp = crypto.createHash('sha256').update(pubDer).digest('hex');
  const sigB64 = crypto.sign(null, bytes, privKey).toString('base64');
  fs.writeFileSync(DIGEST_PATH, `${sha256}  channels.manifest.json\n`, 'utf8');
  fs.writeFileSync(SIGNATURE_PATH, `${sigB64}\n`, 'utf8');
  console.log(`Signed canonical manifest (SHA-256: ${sha256}).`);
  console.log(`Signing public key SPKI SHA-256 fingerprint: ${fp}`);
  console.log(`Updated: ${DIGEST_PATH}`);
  console.log(`Updated: ${SIGNATURE_PATH}`);
  console.log('Next: run `node scripts/channel-signing.mjs check-anchors` after updating both public key anchors.');
} else if (cmd === 'verify') {
  const { bytes, sha256 } = loadCanonicalManifest();
  const pubArg = readPublicKeyArg();
  const requireSig = hasFlag('--require-signature');
  if (!pubArg) {
    if (requireSig) {
      console.error('CHANNEL_INTEGRITY_INVALID: --public-key or --public-key-file required with --require-signature.');
      process.exit(1);
    }
    console.log(`Canonical manifest valid. SHA-256: ${sha256}`);
    console.log('Pass --public-key <SPKI_BASE64> or --public-key-file <PATH> to verify Ed25519 signature.');
    process.exit(0);
  }
  const fp = computePublicKeyFingerprint(pubArg);
  const sigB64 = fs.readFileSync(SIGNATURE_PATH, 'utf8').trim();
  if (!sigB64 || sigB64 === UNSIGNED_MARKER) {
    console.error('CHANNEL_INTEGRITY_INVALID: config/channels.manifest.sig is unsigned.');
    process.exit(1);
  }
  const sigBytes = Buffer.from(sigB64, 'base64');
  if (sigBytes.length !== 64) {
    console.error(`CHANNEL_INTEGRITY_INVALID: signature must decode to 64 bytes (got ${sigBytes.length}).`);
    process.exit(1);
  }
  const keyObj = crypto.createPublicKey({ key: Buffer.from(pubArg, 'base64'), format: 'der', type: 'spki' });
  const ok = crypto.verify(null, bytes, keyObj, sigBytes);
  console.log(
    ok
      ? `CHANNEL_INTEGRITY_VALID (SHA-256: ${sha256}, Key FP: ${fp})`
      : 'CHANNEL_INTEGRITY_INVALID: signature mismatch.'
  );
  if (!ok) process.exit(1);
} else {
  console.log('Usage: node scripts/channel-signing.mjs <digest|check-anchors|fingerprint|keygen|sign|verify> [options]');
  process.exit(1);
}
