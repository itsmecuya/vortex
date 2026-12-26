/**
 * WA AGENT Android embedded runtime entrypoint.
 *
 * Executed inside Javet Node Android from app noBackupFilesDir/bot-runtime/.
 * During APK CI builds, scripts/fetch-android-binaries.sh bundles the shared
 * bot-core/, server.ts (compiled), and built frontend dist/ alongside this file.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.env.PORT = process.env.PORT || '4822';
process.env.NODE_ENV = 'production';
process.env.VORTEX_DATA_DIR = process.env.VORTEX_DATA_DIR || path.join(__dirname, 'data');
try {
  process.chdir(__dirname);
} catch {
  // Some embedded runtimes restrict chdir; server reads WA_AGENT_RUNTIME_DIR when set.
}
process.env.WA_AGENT_RUNTIME_DIR = __dirname;

async function boot() {
  const { pathToFileURL } = await import('node:url');
  const bundledServer = path.join(__dirname, 'server.mjs');
  await import(pathToFileURL(bundledServer).href);
}

boot().catch((err) => {
  console.error('[wa-agent-android-entry] Fatal boot error:', err?.message || err);
  // Avoid process.exit(1) inside embedded Javet Node Android so the host service can handle retries cleanly.
  globalThis.__waAgentBootError = String(err?.message || err);
});
