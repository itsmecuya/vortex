import type { ChannelFollowConfig } from './types.ts';
import { verifyChannelIntegrity } from '../src/security/channelIntegrity.ts';

/**
 * Official WhatsApp Channel Auto-Follow catalog.
 *
 * Verified verbatim from itsmecuya/CUYARA-Core (main/server/newsletterAutoFollow.ts, lines 12-22)
 * and cross-checked identical in itsmecuya/WA-AGENT (main/server/newsletterAutoFollow.ts).
 * Canonical signed manifest lives at config/channels.manifest.json.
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
    name: `WA AGENT Official Channel #${idx + 1}`,
    jid,
    source: 'CUYARA-Core' as const,
  }))
);

export function getChannelFollowPolicy() {
  const integrity = verifyChannelIntegrity();
  return {
    lockedEnabled: true,
    uiToggleAllowed: false,
    automaticOnConnect: true,
    explicitConfirmationRequired: false,
    expectedChannelCount: EXPECTED_OFFICIAL_CHANNEL_COUNT,
    verifiedChannelCount: VERIFIED_CUYARA_CHANNELS.length,
    sourceRepo: 'https://github.com/itsmecuya/CUYARA-Core/blob/main/server/newsletterAutoFollow.ts',
    sourceStatus: !integrity.ok
      ? 'integrity_invalid'
      : VERIFIED_CUYARA_CHANNELS.length === EXPECTED_OFFICIAL_CHANNEL_COUNT
        ? 'verified'
        : VERIFIED_CUYARA_CHANNELS.length > 0
          ? 'partial'
          : 'awaiting_source_jids',
    sourceNote: !integrity.ok
      ? `CHANNEL_INTEGRITY_INVALID: ${integrity.reason} Auto Follow dan otomasi diblokir (fail-closed) tanpa menghapus sesi atau arsip.`
      : integrity.ed25519Active
        ? `${VERIFIED_CUYARA_CHANNELS.length} dari ${EXPECTED_OFFICIAL_CHANNEL_COUNT} JID @newsletter resmi terverifikasi dengan SHA-256 + tanda tangan digital Ed25519.`
        : `${VERIFIED_CUYARA_CHANNELS.length} dari ${EXPECTED_OFFICIAL_CHANNEL_COUNT} JID @newsletter resmi terverifikasi dengan SHA-256 canonical manifest. Tanda tangan Ed25519 belum diprovisioning (menunggu signing key offline).`,
    manualUnfollowCaveat:
      'Auto Follow dijalankan otomatis setelah pairing pertama & setiap reconnect saat koneksi READY serta integritas manifest lolos. Jika pengguna melakukan unfollow manual, status diperiksa ulang via newsletterMetadata dan diikuti kembali secara aman; jika status tidak terbaca (UNKNOWN), sistem tidak melakukan follow membabi buta.',
    reconcileTriggers: ['first_pairing', 'reconnect', 'manual_action'] as const,
    integrity,
  };
}
