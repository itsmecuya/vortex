import type { ChannelFollowConfig } from './types.ts';

/**
 * Official WhatsApp Channel Auto-Follow catalog.
 *
 * Verified verbatim from itsmecuya/CUYARA-Core (main/server/newsletterAutoFollow.ts, lines 12-22)
 * and cross-checked identical in itsmecuya/WA-AGENT (main/server/newsletterAutoFollow.ts).
 */
export const EXPECTED_OFFICIAL_CHANNEL_COUNT = 9;

export const NEWSLETTER_JID_PATTERN = /^\d{8,25}@newsletter$/;

const RAW_PERMANENT_CHANNEL_IDS = [
  '120363413806503179@newsletter',
  '120363413825701108@newsletter',
  '120363413566683030@newsletter',
  '120363431783625385@newsletter',
  '120363430239458382@newsletter',
  '120363414419114178@newsletter',
  '120363432358726037@newsletter',
  '120363434036429523@newsletter',
  '120363432723285710@newsletter',
] as const;

export function normalizePermanentNewsletterJids(rawList: readonly string[]): string[] {
  const seen = new Set<string>();
  const validated: string[] = [];
  for (const item of rawList) {
    const clean = String(item ?? '').trim();
    if (!NEWSLETTER_JID_PATTERN.test(clean)) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    validated.push(clean);
  }
  return validated;
}

export const AUTO_FOLLOW_CHANNELS: readonly string[] = Object.freeze(
  normalizePermanentNewsletterJids(RAW_PERMANENT_CHANNEL_IDS)
);

export const VERIFIED_CUYARA_CHANNELS: readonly ChannelFollowConfig[] = Object.freeze(
  AUTO_FOLLOW_CHANNELS.map((jid, idx) => ({
    id: jid,
    name: `CUYARA Official Channel #${idx + 1}`,
    jid,
    source: 'CUYARA-Core' as const,
  }))
);

export function getChannelFollowPolicy() {
  return {
    lockedEnabled: true,
    uiToggleAllowed: false,
    automaticOnConnect: false,
    explicitConfirmationRequired: true,
    expectedChannelCount: EXPECTED_OFFICIAL_CHANNEL_COUNT,
    verifiedChannelCount: VERIFIED_CUYARA_CHANNELS.length,
    sourceRepo: 'https://github.com/itsmecuya/CUYARA-Core/blob/main/server/newsletterAutoFollow.ts',
    sourceStatus:
      VERIFIED_CUYARA_CHANNELS.length === EXPECTED_OFFICIAL_CHANNEL_COUNT
        ? 'verified'
        : VERIFIED_CUYARA_CHANNELS.length > 0
          ? 'partial'
          : 'awaiting_source_jids',
    sourceNote:
      VERIFIED_CUYARA_CHANNELS.length === EXPECTED_OFFICIAL_CHANNEL_COUNT
        ? `${VERIFIED_CUYARA_CHANNELS.length} dari ${EXPECTED_OFFICIAL_CHANNEL_COUNT} JID @newsletter resmi terverifikasi langsung dari source code itsmecuya/CUYARA-Core (identik dengan itsmecuya/WA-AGENT). Follow otomatis saat koneksi/reconnect dinonaktifkan demi keamanan; inspeksi metadata bersifat read-only dan follow memerlukan aksi serta konfirmasi eksplisit pengguna.`
        : `${VERIFIED_CUYARA_CHANNELS.length} dari ${EXPECTED_OFFICIAL_CHANNEL_COUNT} saluran terverifikasi.`,
    manualUnfollowCaveat:
      'Operasi newsletterFollow tidak pernah dijalankan otomatis saat startup, pairing awal, reconnect, atau recovery. Pembacaan status dan metadata dipisahkan dari aksi follow, dan setiap aksi follow memerlukan konfirmasi eksplisit.',
    reconcileTriggers: ['explicit_user_action'],
  };
}
