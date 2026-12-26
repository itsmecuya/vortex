#!/usr/bin/env node
/**
 * Validates a built Android APK archive for required structure, ABI layout,
 * embedded bot-runtime assets, and absence of accidental secrets.
 *
 * Usage:
 *   node scripts/validate-apk.mjs path/to/app-debug.apk
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const SECRET_REGEXES = [
  { name: 'Google API key', re: /AIza[0-9A-Za-z_-]{20,}/g },
  { name: 'OpenAI/generic sk- key', re: /sk-[A-Za-z0-9_-]{16,}/g },
  { name: 'GitHub PAT', re: /ghp_[A-Za-z0-9]{20,}/g },
  { name: 'GitHub fine-grained PAT', re: /github_pat_[A-Za-z0-9_]{20,}/g },
  { name: 'Legacy WA AGENT session token', re: /VORTEX:~[A-Za-z0-9+/=_-]{16,}/g },
  { name: 'Embedded private key', re: /-----BEGIN (?:OPENSSH |EC |RSA |ENCRYPTED |)PRIVATE KEY-----/g },
];

/**
 * Narrow, hash-pinned false-positive allowance for upstream WhatsApp Web binary
 * token dictionary (protococktail -> @whiskeysockets/baileys).
 * Verified at doubleByteTokens[2][62] between "ptt_oot_playback" and "w":
 * removing it corrupts WhatsApp Web wire-codec token indices.
 * All other matches—even inside these same two files—still FAIL the scan.
 */
const PINNED_UPSTREAM_PROTOCOL_TOKENS = new Map([
  [
    'assets/bot-runtime/node_modules/protococktail/data/binary.js',
    new Set(['7ab242f431236c83b2aeabba8d1ea0bb79619191ea1abacb68fdad4cf6a2c99f']),
  ],
  [
    'assets/bot-runtime/node_modules/protococktail/data/binary.json',
    new Set(['7ab242f431236c83b2aeabba8d1ea0bb79619191ea1abacb68fdad4cf6a2c99f']),
  ],
]);

export async function validateApkFile(apkPath) {
  const abs = path.resolve(apkPath);
  if (!fs.existsSync(abs)) {
    return { ok: false, errors: [`File not found: ${abs}`], warnings: [], stats: {} };
  }

  const buffer = fs.readFileSync(abs);
  const zip = await JSZip.loadAsync(buffer);
  const names = Object.keys(zip.files);

  const errors = [];
  const warnings = [];
  const allowedProtocolTokenHits = [];

  if (!names.includes('AndroidManifest.xml')) {
    errors.push('Missing AndroidManifest.xml');
  }
  if (!names.some((n) => /^classes\d*\.dex$/.test(n))) {
    errors.push('Missing classes.dex');
  }
  if (!names.some((n) => n.startsWith('lib/arm64-v8a/'))) {
    warnings.push('No native libraries found under lib/arm64-v8a/ (verify Javet/FFmpeg packaging).');
  }
  if (!names.some((n) => n.startsWith('assets/bot-runtime/'))) {
    errors.push('Missing assets/bot-runtime/ embedded WA AGENT runtime files');
  }
  const requiredIntegrityAssets = [
    'assets/bot-runtime/config/channels.manifest.json',
    'assets/bot-runtime/config/channels.manifest.sha256',
    'assets/bot-runtime/config/channels.manifest.sig',
  ];
  let hasAllIntegrityAssets = true;
  for (const reqAsset of requiredIntegrityAssets) {
    if (!names.includes(reqAsset)) {
      hasAllIntegrityAssets = false;
      errors.push(`Missing required integrity asset: ${reqAsset}`);
    }
  }

  // Cryptographically verify bundled channel manifest assets against backend trust anchor (zero TS loader needed)
  if (hasAllIntegrityAssets) {
    try {
      const anchorPath = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'src', 'security', 'channelPublicKey.ts');
      const anchorSrc = fs.readFileSync(anchorPath, 'utf8');
      const expectedSha = anchorSrc.match(/PINNED_MANIFEST_SHA256\s*=\s*'([0-9a-fA-F]{64})'/)?.[1]?.toLowerCase() ?? '';
      const pubB64 = anchorSrc.match(/CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64\s*:\s*string\s*\|\s*null\s*=\s*'([^']+)'/)?.[1]?.trim() ?? '';
      const manifestRaw = await zip.files['assets/bot-runtime/config/channels.manifest.json'].async('string');
      const digestRaw = await zip.files['assets/bot-runtime/config/channels.manifest.sha256'].async('string');
      const sigRaw = (await zip.files['assets/bot-runtime/config/channels.manifest.sig'].async('string')).trim();

      const parsed = JSON.parse(manifestRaw);
      if (
        parsed.schemaVersion !== 1 ||
        parsed.product !== 'WA AGENT' ||
        parsed.packageId !== 'wa.agent.cuya' ||
        parsed.algorithm !== 'Ed25519' ||
        parsed.digestAlgorithm !== 'SHA-256' ||
        !Array.isArray(parsed.channels) ||
        parsed.channels.length !== 9
      ) {
        errors.push('Bundled channel manifest failed schema/count validation.');
      } else {
        const sorted = [...parsed.channels].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        const canonicalBytes = Buffer.from(
          JSON.stringify({
            algorithm: 'Ed25519',
            channels: sorted,
            digestAlgorithm: 'SHA-256',
            packageId: 'wa.agent.cuya',
            product: 'WA AGENT',
            schemaVersion: 1,
          }),
          'utf8'
        );
        const actualSha = crypto.createHash('sha256').update(canonicalBytes).digest('hex');
        const storedDigest = digestRaw.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
        if (actualSha !== expectedSha) {
          errors.push(`Bundled channel manifest SHA-256 mismatch (expected ${expectedSha.slice(0, 12)}…, got ${actualSha.slice(0, 12)}…).`);
        }
        if (storedDigest !== actualSha) {
          errors.push('Bundled channels.manifest.sha256 does not match canonical manifest digest.');
        }
        const sigIsUnsigned = !sigRaw || sigRaw === 'UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY';
        if (pubB64 && sigIsUnsigned) {
          errors.push('Ed25519 public key is anchored, but bundled channels.manifest.sig is unsigned.');
        } else if (!pubB64 && !sigIsUnsigned) {
          errors.push('Bundled channels.manifest.sig is signed, but public key anchor is empty.');
        } else if (pubB64 && !sigIsUnsigned) {
          const der = Buffer.from(pubB64, 'base64');
          const sigBytes = Buffer.from(sigRaw, 'base64');
          const keyObj = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
          if (sigBytes.length !== 64 || !crypto.verify(null, canonicalBytes, keyObj, sigBytes)) {
            errors.push('Bundled Ed25519 channel manifest signature verification failed.');
          }
        }
      }
    } catch (err) {
      errors.push(`Bundled channel manifest integrity check failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Scan text/config assets for accidental secrets
  for (const name of names) {
    if (!/\.(json|js|mjs|ts|txt|xml|properties|env)$/i.test(name)) continue;
    const entry = zip.files[name];
    if (entry.dir) continue;
    const text = await entry.async('string');
    const pinnedSet = PINNED_UPSTREAM_PROTOCOL_TOKENS.get(name);
    for (const { name: label, re } of SECRET_REGEXES) {
      re.lastIndex = 0;
      let match;
      while ((match = re.exec(text)) !== null) {
        const digest = crypto.createHash('sha256').update(match[0]).digest('hex');
        if (pinnedSet && pinnedSet.has(digest)) {
          allowedProtocolTokenHits.push(`${name} (sha256:${digest.slice(0, 12)})`);
          continue;
        }
        errors.push(`Potential leaked secret (${label}) detected inside ${name}`);
        break;
      }
    }
  }

  if (allowedProtocolTokenHits.length > 0) {
    warnings.push(
      `Skipped pinned upstream WhatsApp Web binary dictionary token(s): ${allowedProtocolTokenHits.join(', ')}`
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      sizeBytes: buffer.length,
      entryCount: names.length,
      hasArm64Libs: names.some((n) => n.startsWith('lib/arm64-v8a/')),
      hasRuntimeAssets: names.some((n) => n.startsWith('assets/bot-runtime/')),
    },
  };
}

// Direct CLI execution
if (import.meta.url === `file://${process.argv[1]}`) {
  const target = process.argv[2];
  if (!target) {
    console.error('Usage: node scripts/validate-apk.mjs <path-to-apk>');
    process.exit(1);
  }
  const result = await validateApkFile(target);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
