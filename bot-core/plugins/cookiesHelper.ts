import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { VortexDatabase } from '../database.ts';

/**
 * Temporarily decrypts saved Netscape cookies for an account into a mode-0600 file
 * strictly for a single yt-dlp invocation, and always removes the file afterward.
 */
export async function withDecryptedCookiesFile<T>(
  db: VortexDatabase | undefined,
  accountId: string,
  fn: (cookiesFilePath: string | null) => Promise<T>
): Promise<T> {
  if (!db) return fn(null);
  const encrypted = db.getKv(`cookies:${accountId}`);
  if (!encrypted) return fn(null);
  const decrypted = db.vault.decrypt(encrypted);
  if (!decrypted) return fn(null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-ck-'));
  const filePath = path.join(dir, 'cookies.txt');
  fs.writeFileSync(filePath, decrypted, { mode: 0o600 });
  try {
    return await fn(filePath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
