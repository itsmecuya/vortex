/**
 * Honest Update Notification Service — strictly read-only, zero auto-download or install.
 *
 * Separates App Updates (WA AGENT v1.0.0) from Plugin Catalog updates.
 * Never fabricates an available update without a verified official manifest response.
 */

export interface UpdateCheckResult {
  app: {
    currentVersion: string;
    currentVersionCode: number;
    latestVersion: string | null;
    updateAvailable: boolean;
    status: 'unconfigured' | 'up_to_date' | 'update_available' | 'check_failed';
    source: string | null;
    notes: string | null;
  };
  plugins: {
    bundledCount: number;
    commandCount: number;
    updateAvailable: boolean;
    status: 'bundled_local' | 'unconfigured';
    notes: string;
  };
  autoDownloadEnabled: false;
  autoInstallEnabled: false;
  checkedAt: number;
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export async function checkOfficialUpdates(params: {
  currentVersion: string;
  currentVersionCode: number;
  pluginCount: number;
  commandCount: number;
  manifestUrl?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<UpdateCheckResult> {
  const checkedAt = Date.now();
  const basePlugins: UpdateCheckResult['plugins'] = {
    bundledCount: params.pluginCount,
    commandCount: params.commandCount,
    updateAvailable: false,
    status: 'bundled_local',
    notes: 'Seluruh plugin terbundel lokal bersama rilis WA AGENT; tidak ada unduhan plugin otomatis.',
  };

  const url = params.manifestUrl?.trim() || '';
  if (!url) {
    return {
      app: {
        currentVersion: params.currentVersion,
        currentVersionCode: params.currentVersionCode,
        latestVersion: null,
        updateAvailable: false,
        status: 'unconfigured',
        source: null,
        notes: 'Sumber manifest rilis resmi (WA_AGENT_UPDATE_MANIFEST_URL) belum dikonfigurasi. Tidak ada klaim pembaruan yang dibuat.',
      },
      plugins: basePlugins,
      autoDownloadEnabled: false,
      autoInstallEnabled: false,
      checkedAt,
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
    if (parsedUrl.protocol !== 'https:') throw new Error('HTTPS required');
  } catch {
    return {
      app: {
        currentVersion: params.currentVersion,
        currentVersionCode: params.currentVersionCode,
        latestVersion: null,
        updateAvailable: false,
        status: 'check_failed',
        source: null,
        notes: 'URL manifest pembaruan resmi tidak valid (wajib HTTPS).',
      },
      plugins: basePlugins,
      autoDownloadEnabled: false,
      autoInstallEnabled: false,
      checkedAt,
    };
  }

  const fetchFn = params.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const res = await fetchFn(parsedUrl.toString(), { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = (await res.json()) as { version?: string; notes?: string };
    const latest = typeof json.version === 'string' && /^\d+\.\d+\.\d+/.test(json.version.replace(/^v/i, ''))
      ? json.version.replace(/^v/i, '')
      : null;
    if (!latest) {
      throw new Error('Manifest missing valid semver version');
    }
    const newer = compareSemver(latest, params.currentVersion) > 0;
    return {
      app: {
        currentVersion: params.currentVersion,
        currentVersionCode: params.currentVersionCode,
        latestVersion: latest,
        updateAvailable: newer,
        status: newer ? 'update_available' : 'up_to_date',
        source: parsedUrl.origin,
        notes: newer
          ? (typeof json.notes === 'string' ? json.notes.slice(0, 300) : 'Pembaruan resmi tersedia.')
          : 'Anda menggunakan versi terbaru yang terverifikasi.',
      },
      plugins: basePlugins,
      autoDownloadEnabled: false,
      autoInstallEnabled: false,
      checkedAt,
    };
  } catch {
    return {
      app: {
        currentVersion: params.currentVersion,
        currentVersionCode: params.currentVersionCode,
        latestVersion: null,
        updateAvailable: false,
        status: 'check_failed',
        source: parsedUrl.origin,
        notes: 'Tidak dapat menghubungi sumber rilis resmi saat ini.',
      },
      plugins: basePlugins,
      autoDownloadEnabled: false,
      autoInstallEnabled: false,
      checkedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}
