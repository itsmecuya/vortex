/**
 * Separate Channel Manifest Trust Anchor (backend verifier).
 *
 * IMPORTANT:
 * - Contains NO private signing key.
 * - Base64 is strictly an encoding format for the Ed25519 SPKI public key, NOT encryption or signing.
 * - SHA-256 provides deterministic digest verification of the canonical 9-channel manifest.
 * - Ed25519 provides asymmetric digital signature verification once an offline keypair is generated
 *   via `node scripts/channel-signing.mjs keygen --out-dir <DIR_OUTSIDE_REPO>` and provisioned here.
 */

/** Expected canonical manifest count — must remain exactly 9 verified @newsletter JIDs. */
export const EXPECTED_MANIFEST_CHANNEL_COUNT = 9;

/** Reproducible SHA-256 hex digest of the canonical UTF-8 payload in config/channels.manifest.json. */
export const PINNED_MANIFEST_SHA256 =
  'f5ca897ce567217b1a2d073d6b71ff2b8b79a8c0d39f7862a76a410dec36aef0';

/**
 * Base64-encoded Ed25519 SubjectPublicKeyInfo (DER SPKI) public key.
 * Remains `null` until the developer provisions an offline Ed25519 keypair outside this repository
 * and signs `config/channels.manifest.json` -> `config/channels.manifest.sig`.
 */
export const CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64: string | null = null;

/** Explicit marker stored in config/channels.manifest.sig before offline signing is provisioned. */
export const UNSIGNED_SIGNATURE_MARKER = 'UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY';
