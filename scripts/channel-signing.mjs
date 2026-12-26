#!/usr/bin/env node
/**
 * Offline Ed25519 + SHA-256 Signing Tool for config/channels.manifest.json.
 *
 * Security invariants:
 * - Never embeds a private key.
 * - Never prints or logs private key material.
 * - Refuses to generate a private key INSIDE the repository working tree.
 * - Uses Node.js built-in node:crypto (Ed25519 + SHA-256).
 *
 * Usage:
 *   node scripts/channel-signing.mjs digest
 *   node scripts/channel-signing.mjs keygen --out-dir /secure/offline/path
 *   node scripts/channel-signing.mjs sign --private-key /secure/offline/path/wa-agent-channel-ed25519.private.pem
 *   node scripts/channel-signing.mjs verify [--public-key <BASE64_SPKI>]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(REPO_ROOT, 'config', 'channels.manifest.json');
const DIGEST_PATH = path.join(REPO_ROOT, 'config', 'channels.manifest.sha256');
const SIGNATURE_PATH = path.join(REPO_ROOT, 'config', 'channels.manifest.sig');
const NEWSLETTER_RE = /^\d{8,25}@newsletter$/;

function readArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return null;
  return process.argv[idx + 1];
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
  if (parsed.channels.length !== 9) {
    throw new Error(`Manifest must contain exactly 9 channels (got ${parsed.channels.length}).`);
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
  return { canonical, bytes, sha256 };
}

function isInsideRepo(targetPath) {
  const resolved = path.resolve(targetPath);
  return resolved === REPO_ROOT || resolved.startsWith(REPO_ROOT + path.sep);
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
  fs.mkdirSync(resolvedOut, { recursive: true });
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const privPath = path.join(resolvedOut, 'wa-agent-channel-ed25519.private.pem');
  const pubPath = path.join(resolvedOut, 'wa-agent-channel-ed25519.public.spki.b64');
  const privPem = privateKey.export({ format: 'pem', type: 'pkcs8' });
  const pubSpkiB64 = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  fs.writeFileSync(privPath, privPem, { mode: 0o600 });
  fs.writeFileSync(pubPath, `${pubSpkiB64}\n`, { mode: 0o644 });
  console.log(`Private key saved OUTSIDE repo: ${privPath} (mode 0600 — keep offline!)`);
  console.log(`Public key (SPKI Base64) saved: ${pubPath}`);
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
  const sigB64 = crypto.sign(null, bytes, privKey).toString('base64');
  fs.writeFileSync(DIGEST_PATH, `${sha256}  channels.manifest.json\n`, 'utf8');
  fs.writeFileSync(SIGNATURE_PATH, `${sigB64}\n`, 'utf8');
  console.log(`Signed canonical manifest (SHA-256: ${sha256}).`);
  console.log(`Updated: ${DIGEST_PATH}`);
  console.log(`Updated: ${SIGNATURE_PATH}`);
} else if (cmd === 'verify') {
  const { bytes, sha256 } = loadCanonicalManifest();
  const pubArg = readArgValue('--public-key');
  if (!pubArg) {
    console.log(`Canonical manifest valid. SHA-256: ${sha256}`);
    console.log('Pass --public-key <SPKI_BASE64> to verify Ed25519 signature.');
    process.exit(0);
  }
  const sigB64 = fs.readFileSync(SIGNATURE_PATH, 'utf8').trim();
  const keyObj = crypto.createPublicKey({ key: Buffer.from(pubArg.trim(), 'base64'), format: 'der', type: 'spki' });
  const ok = crypto.verify(null, bytes, keyObj, Buffer.from(sigB64, 'base64'));
  console.log(ok ? `VERIFIED (SHA-256: ${sha256})` : 'CHANNEL_INTEGRITY_INVALID: signature mismatch.');
  if (!ok) process.exit(1);
} else {
  console.log('Usage: node scripts/channel-signing.mjs <digest|keygen|sign|verify> [options]');
  process.exit(1);
}
