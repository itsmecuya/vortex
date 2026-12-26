#!/usr/bin/env node
/**
 * Deterministically stages ONLY the production runtime npm packages required by
 * the bundled Android server.mjs (--external packages) into <out>/node_modules.
 *
 * Guarantees:
 * - Single source of truth for esbuild --external flags (via --print-externals).
 * - Excludes dev-only packages (vite, esbuild, typescript, tailwind, @types/*).
 * - Walks exact runtime dependency closure (dependencies + present optionalDependencies),
 *   preserving nested version overrides at their original relative paths.
 * - Rejects any unexpected native binary (*.node / *.so) to keep ARM64 APK clean.
 * - Strips source maps, type declarations, and test directories while preserving LICENSE/NOTICE.
 * - Writes runtime-deps-manifest.json with sizes, package count, and version conflicts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

/** Built-in or dev-only modules kept external during esbuild bundling, NOT copied to Android. */
export const NON_STAGED_EXTERNALS = ['node:sqlite', 'vite'];

/** Production npm packages imported by server.ts / bot-core/ and kept external in server.mjs. */
export const ANDROID_RUNTIME_EXTERNALS = [
  '@whiskeysockets/baileys',
  'pino',
  'qrcode',
  'yt-search',
  'node-webpmux',
  'jszip',
  'express',
  'dotenv',
  '@google/genai',
  'zod',
  'pdf-lib',
  'docx',
];

const SKIP_DIR_NAMES = new Set(['node_modules', 'test', 'tests', '__tests__', 'coverage', '.github', 'example', 'examples']);
const SKIP_FILE_RE = /(\.map|\.d\.ts|\.d\.mts|\.d\.cts|\.tsbuildinfo)$/i;
const NATIVE_EXT_RE = /\.(node|so|dylib|dll|exe)$/i;

function resolvePkgDir(name, fromDir) {
  let cur = fromDir;
  while (true) {
    const candidate = path.join(cur, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) {
      return candidate;
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

function copyFilteredDir(srcDir, destDir, stats) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP_DIR_NAMES.has(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyFilteredDir(srcPath, destPath, stats);
    } else if (entry.isFile()) {
      if (NATIVE_EXT_RE.test(entry.name)) {
        throw new Error(`Refusing to stage native binary into pure-JS Android runtime closure: ${srcPath}`);
      }
      if (SKIP_FILE_RE.test(entry.name)) continue;
      fs.copyFileSync(srcPath, destPath);
      const size = fs.statSync(srcPath).size;
      stats.bytes += size;
      stats.files += 1;
    }
  }
}

export function stageAndroidRuntimeDeps(outDir, rootDir = ROOT_DIR) {
  const rootNm = path.join(rootDir, 'node_modules');
  const resolvedOut = path.resolve(outDir);
  const targetNm = path.join(resolvedOut, 'node_modules');

  if (!fs.existsSync(rootNm)) {
    throw new Error(`Missing node_modules at ${rootNm}. Run npm install first.`);
  }

  const visitedReal = new Set();
  const toStage = []; // { relNmPath, realDir, name, version }
  const missingRequired = [];
  const versionsByName = new Map();

  function walk(pkgName, fromDir, required) {
    const resolved = resolvePkgDir(pkgName, fromDir);
    if (!resolved) {
      if (required) {
        missingRequired.push(`${pkgName} (required from ${path.relative(rootDir, fromDir) || '.'})`);
      }
      return;
    }
    const realDir = fs.realpathSync(resolved);
    if (visitedReal.has(realDir)) return;
    visitedReal.add(realDir);

    const relNmPath = path.relative(rootNm, resolved);
    if (relNmPath.startsWith('..') || path.isAbsolute(relNmPath)) {
      throw new Error(`Resolved package escapes workspace node_modules: ${resolved}`);
    }

    const pkg = JSON.parse(fs.readFileSync(path.join(realDir, 'package.json'), 'utf8'));
    const name = pkg.name || pkgName;
    const version = String(pkg.version || 'unknown');
    toStage.push({ relNmPath, realDir, name, version });

    const set = versionsByName.get(name) || new Set();
    set.add(version);
    versionsByName.set(name, set);

    for (const dep of Object.keys(pkg.dependencies || {})) {
      walk(dep, realDir, true);
    }
    for (const dep of Object.keys(pkg.optionalDependencies || {})) {
      walk(dep, realDir, false);
    }
  }

  for (const rootPkg of ANDROID_RUNTIME_EXTERNALS) {
    walk(rootPkg, rootDir, true);
  }

  if (missingRequired.length > 0) {
    throw new Error(`Missing required runtime dependencies:\n- ${missingRequired.join('\n- ')}`);
  }

  fs.rmSync(targetNm, { recursive: true, force: true });
  fs.mkdirSync(targetNm, { recursive: true });

  const stats = { bytes: 0, files: 0 };
  for (const item of toStage) {
    const destDir = path.resolve(targetNm, item.relNmPath);
    if (!destDir.startsWith(targetNm + path.sep)) {
      throw new Error(`Path traversal blocked while staging ${item.relNmPath}`);
    }
    copyFilteredDir(item.realDir, destDir, stats);
  }

  // Post-stage verification: every root external package exists in staged node_modules
  for (const rootPkg of ANDROID_RUNTIME_EXTERNALS) {
    const pkgJson = path.join(targetNm, rootPkg, 'package.json');
    if (!fs.existsSync(pkgJson)) {
      throw new Error(`Post-stage check failed: missing ${pkgJson}`);
    }
  }

  const versionConflicts = [];
  for (const [name, vers] of versionsByName.entries()) {
    if (vers.size > 1) {
      versionConflicts.push({ name, versions: [...vers].sort() });
    }
  }
  versionConflicts.sort((a, b) => a.name.localeCompare(b.name));

  const manifest = {
    generatedAt: new Date().toISOString(),
    roots: ANDROID_RUNTIME_EXTERNALS,
    nonStagedExternals: NON_STAGED_EXTERNALS,
    packageCount: toStage.length,
    fileCount: stats.files,
    totalBytes: stats.bytes,
    totalMb: Number((stats.bytes / (1024 * 1024)).toFixed(2)),
    nativeBinariesFound: 0,
    versionConflicts,
  };

  fs.writeFileSync(path.join(resolvedOut, 'runtime-deps-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  if (args.includes('--print-externals')) {
    const all = [...NON_STAGED_EXTERNALS, ...ANDROID_RUNTIME_EXTERNALS];
    console.log(all.map((p) => `--external:${p}`).join('\n'));
    process.exit(0);
  }
  const outIdx = args.indexOf('--out');
  const outDir =
    outIdx >= 0 && args[outIdx + 1]
      ? args[outIdx + 1]
      : path.join(ROOT_DIR, 'android/app/src/main/assets/bot-runtime');
  const manifest = stageAndroidRuntimeDeps(outDir);
  console.log(JSON.stringify(manifest, null, 2));
}
