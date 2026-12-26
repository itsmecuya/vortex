#!/usr/bin/env node
/**
 * Validates a built Android APK archive for required structure, ABI layout,
 * embedded bot-runtime assets, and absence of accidental secrets.
 *
 * Usage:
 *   node scripts/validate-apk.mjs path/to/app-debug.apk
 */
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const SECRET_REGEXES = [
  { name: 'Google API key', re: /AIza[0-9A-Za-z_-]{20,}/ },
  { name: 'OpenAI/generic sk- key', re: /sk-[A-Za-z0-9_-]{16,}/ },
  { name: 'GitHub PAT', re: /ghp_[A-Za-z0-9]{20,}/ },
  { name: 'GitHub fine-grained PAT', re: /github_pat_[A-Za-z0-9_]{20,}/ },
  { name: 'Legacy WA AGENT session token', re: /VORTEX:~[A-Za-z0-9+/=_-]{16,}/ },
];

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

  // Scan text/config assets for accidental secrets
  for (const name of names) {
    if (!/\.(json|js|mjs|ts|txt|xml|properties|env)$/i.test(name)) continue;
    const entry = zip.files[name];
    if (entry.dir) continue;
    const text = await entry.async('string');
    for (const { name: label, re } of SECRET_REGEXES) {
      if (re.test(text)) {
        errors.push(`Potential leaked secret (${label}) detected inside ${name}`);
      }
    }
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
