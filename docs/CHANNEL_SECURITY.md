# WA AGENT — Official Channel Cryptographic Security Architecture

This document defines the real file locations, cryptographic algorithm roles, verification flow, provisioning status, and update procedures protecting the **8 official WhatsApp channels** in **WA AGENT** (`wa.agent.cuya`).

## 1. Exact File Inventory

| Component | Actual Path | Purpose |
| --- | --- | --- |
| Canonical Channel Manifest | `config/channels.manifest.json` | Canonical UTF-8 JSON containing the 8 sorted `@newsletter` JIDs and metadata (`schemaVersion`, `product`, `packageId`, `algorithm`, `digestAlgorithm`). |
| SHA-256 Digest File | `config/channels.manifest.sha256` | Reproducible hexadecimal SHA-256 digest of the canonical manifest bytes (`7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922`). |
| Digital Signature File | `config/channels.manifest.sig` | Base64-encoded 64-byte **Ed25519** digital signature over the canonical manifest bytes (currently placeholder `UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY` until offline key provisioning is completed). |
| Backend Public Key & Pin Anchor | `src/security/channelPublicKey.ts` | Independent trust anchor storing `PINNED_MANIFEST_SHA256`, `EXPECTED_MANIFEST_CHANNEL_COUNT = 8`, and `CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64` (currently `null` until offline key generation). |
| Android Native Trust Anchor | `android/app/src/main/java/wa/agent/cuya/security/ChannelTrustAnchor.kt` | Mirrors the pinned SHA-256 digest and Ed25519 SPKI public key (`PUBLIC_KEY_SPKI_BASE64`, currently `""`) for native Kotlin verification via `SHA-256` and `Ed25519`. |
| Runtime Integrity Verifier | `src/security/channelIntegrity.ts` | Fail-closed verifier enforcing schema validation, exact 8 unique `@newsletter` JIDs, canonical UTF-8 serialization, constant-time SHA-256 matching, and Ed25519 verification via `crypto.verify(null, ...)`. |
| Offline Signing CLI Tool | `scripts/channel-signing.mjs` | Operator utility supporting `digest`, `keygen --out-dir`, `sign --private-key`, and `verify --public-key`. Refuses to create or read private keys inside the repository tree. |
| Channel Catalog & Policy | `bot-core/channelsConfig.ts` | Exposes the 8 verified `@newsletter` JIDs, transparent `MANIFEST_CHANGE_AUDIT` removal entry (`SERVER_CONFIRMED_NON_EXISTING`), and live policy metadata including `verifyChannelIntegrity()`. |
| Read-Only w:mex & Argo Adapter | `bot-core/mexProtocol.ts` | Strictly read-only `w:mex` adapter decoding Meta Argo binary metadata responses (`6563316087068696` / `xwa2_newsletter`) and providing verified `xwa2_newsletter_subscribed` (`6388546374527196`, from `tulir/whatsmeow/newsletter.go`) fallback when `fetch_viewer_metadata: true` returns `405 Not Allowed`. |
| Auto Follow & Protocol Adapter | `bot-core/channelAutoFollow.ts` | Isolated Baileys `newsletterMetadata` / `newsletterFollow` adapter enforcing fail-closed integrity verification, safe non-JSON/binary parsing, `UNKNOWN` protection, retry/backoff, timeouts, rate limiting, and audit logging across 4 separated status dimensions (`EXISTENCE`, `METADATA`, `SUBSCRIPTION`, `INTEGRITY`). |
| Private Signing Key | **External offline storage only** | Must **never** exist in the repository, APK, database, frontend bundle, environment variables of the app, or logs. |

## 2. Roles of Each Cryptographic Primitive

- **SHA-256 (Cryptographic Hash / Digest):**
  Computes a fixed 256-bit fingerprint over the canonical UTF-8 bytes of `config/channels.manifest.json`. Detects accidental corruption or unauthorized modification when compared against `PINNED_MANIFEST_SHA256`. A hash alone does **not** prove authorship if an attacker can replace both the manifest and the pin inside source code.
- **Ed25519 (Asymmetric Digital Signature):**
  Proves authenticity and integrity using an asymmetric key pair. Only the holder of the **offline private key** can produce a valid 64-byte signature over the canonical manifest bytes; anyone holding the embedded **public key** (`src/security/channelPublicKey.ts` and `ChannelTrustAnchor.kt`) can verify it.
- **Base64 (Encoding Only):**
  Used solely to serialize binary DER SPKI public keys and raw 64-byte Ed25519 signatures as printable ASCII text. Base64 provides **zero** secrecy, hashing, or cryptographic security.
- **Public Key vs Private Key:**
  - The **public key** is safe to commit inside `src/security/channelPublicKey.ts` and `ChannelTrustAnchor.kt` because it can only verify signatures.
  - The **private key** signs manifest updates offline and must remain strictly outside the repository, CI logs, APK, and database.

## 3. Verification & Auto Follow Flow

```text
  config/channels.manifest.json
        │
        ▼ (canonical UTF-8 JSON, sorted keys, sorted 8 unique @newsletter JIDs)
  src/security/channelIntegrity.ts
        ├──► 1. Check schemaVersion, product, packageId, algorithm, exact 8 IDs
        ├──► 2. Recompute SHA-256 ──► compare timing-safe with src/security/channelPublicKey.ts
        └──► 3. Check config/channels.manifest.sig + Ed25519 public key
                  ├── Valid signature & key ──► ED25519_AND_SHA256_VERIFIED (ok: true)
                  ├── Both unprovisioned (strict off) ──► SHA256_PINNED_AWAITING_ED25519 (ok: true, ed25519Active: false)
                  └── Any mismatch / partial / tamper ──► CHANNEL_INTEGRITY_INVALID (ok: false)
                                                               │
                                                               ▼
                                          FAIL-CLOSED: Block runtime start(),
                                          startup notifications, inspect, follow,
                                          and Auto Follow. Preserve WA session,
                                          SQLite DB, media, and archives intact.

  When ok === true AND WhatsApp connection === READY (first_pairing or reconnect):
        │
        ▼ (per-account execution lock prevents duplicate concurrent runs)
  bot-core/channelAutoFollow.ts
        ├──► newsletterMetadata('jid', jid) with timeout + retry/backoff
        │       ├── On Baileys JSON.parse error on Argo binary:
        │       │       ├── w:mex metadata (6563316087068696, fetch_viewer_metadata: true)
        │       │       │       ├── 405 Not Allowed ─► no_viewer metadata + single cached
        │       │       │       │                      xwa2_newsletter_subscribed (6388546374527196)
        │       │       │       │       ├── Present in valid JSON list (no GUEST/NON_EXISTING) ─► SUBSCRIBED (ALREADY_FOLLOWED)
        │       │       │       │       ├── Absent from JSON list (inSubscribedList: false) ────► UNKNOWN (never guess GUEST!)
        │       │       │       │       └── Argo binary / 405 / malformed ────────────────────► UNKNOWN (never blindly follow!)
        │       │       │       └── NON_EXISTING ────► NOT_FOUND / FAILED (no blind follow)
        │       ├── SUBSCRIBER / ADMIN / OWNER ──► ALREADY_FOLLOWED (skip follow)
        │       ├── GUEST / NON_SUBSCRIBER ──────► newsletterFollow(jid)
        │       │       ├── OK & role not GUEST ─► FOLLOWED
        │       │       └── Error / GUEST role ──► FAILED
        │       ├── 404 / not-found ─────────────► NOT_FOUND / FAILED (no blind follow)
        │       └── Missing role / non-JSON / err► UNKNOWN (never blindly follow!)
        └──► Persist legacy-compatible state + rich status summary & audit log
```

### Separated Status Dimensions (Dashboard & Diagnostics)

- **EXISTENCE:** `EXISTS` | `NOT_FOUND` | `UNKNOWN`
- **METADATA:** `ACTIVE` | `NON_EXISTING` | `UNKNOWN`
- **SUBSCRIPTION:** `SUBSCRIBER` | `GUEST` | `UNKNOWN` (note: `ACTIVE` metadata never implies `GUEST`)
- **INTEGRITY:** `VALID` | `SHA256_ONLY` | `SIGNATURE_REQUIRED` | `INVALID`

## 4. Current Honest Provisioning Status

- **Canonical 8-channel manifest & SHA-256 pinning:** **Active** (`7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922`).
- **Manifest Removal Audit (`SERVER_CONFIRMED_NON_EXISTING`):**
  - Removed ID: `120363413806503179@newsletter` (previous count: `9` → new count: `8`).
  - Reason: WhatsApp `w:mex` Argo response confirmed `state.type="NON_EXISTING"` (24-byte payload). Removed from the active manifest with explicit user approval; no replacement added.
  - Transparency: Recorded in `MANIFEST_CHANGE_AUDIT` (`bot-core/channelsConfig.ts`). No account databases or historical audit logs were deleted.
- **Ed25519 offline signing key & signature:** **Not yet provisioned.**
  - `src/security/channelPublicKey.ts` has `CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64 = null`.
  - `android/app/src/main/java/wa/agent/cuya/security/ChannelTrustAnchor.kt` has `PUBLIC_KEY_SPKI_BASE64 = ""`.
  - `config/channels.manifest.sig` contains `UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY`.
  - No fake signature or private key has been fabricated or placed inside the repository.
  - Passing `{ requireSignature: true }` to `verifyChannelIntegrity()` fails closed until real offline provisioning is completed.
- **Live `xwa2_newsletter_subscribed` (`6388546374527196`) verification:** Not yet verified against a live paired WhatsApp session in this environment. If WhatsApp returns unverified Argo binary instead of JSON, the adapter returns `binary_unverified` and keeps `SUBSCRIPTION = UNKNOWN` without blindly following.

## 5. Offline Key Provisioning & Channel ID Update Procedure

Run these commands locally **outside** the repository tree for the private key directory (for example, `~/secure-wa-agent-keys` on your workstation):

1. **Generate an offline Ed25519 key pair** (refuses directories inside the repo):
   ```bash
   node scripts/channel-signing.mjs keygen --out-dir ~/secure-wa-agent-keys
   ```
2. **Anchor the public key** printed by step 1 into:
   - `src/security/channelPublicKey.ts` (`CHANNEL_MANIFEST_PUBLIC_KEY_SPKI_B64`)
   - `android/app/src/main/java/wa/agent/cuya/security/ChannelTrustAnchor.kt` (`PUBLIC_KEY_SPKI_BASE64`)
3. **When updating any of the 8 official channel IDs:**
   - Update `config/channels.manifest.json` (sorted canonical JSON with exact 8 `@newsletter` JIDs) and `bot-core/channelsConfig.ts`.
   - Recompute the SHA-256 digest:
     ```bash
     node scripts/channel-signing.mjs digest
     ```
   - Update `config/channels.manifest.sha256`, `PINNED_MANIFEST_SHA256` in `src/security/channelPublicKey.ts`, and `PINNED_MANIFEST_SHA256` in `ChannelTrustAnchor.kt`.
4. **Sign the canonical manifest offline:**
   ```bash
   node scripts/channel-signing.mjs sign --private-key ~/secure-wa-agent-keys/wa-agent-channel-ed25519.private.pem
   ```
5. **Verify the signature & cross-check backend + Android trust anchors:**
   ```bash
   node scripts/channel-signing.mjs verify --public-key-file ~/secure-wa-agent-keys/wa-agent-channel-ed25519.public.spki.b64 --require-signature
   node scripts/channel-signing.mjs check-anchors
   ```
   Confirm `statusLabel` reports `CHANNEL_INTEGRITY_VALID` and `anchorsMatch: true`.
6. Run `npm run lint`, `npm test`, and `npm run build` before building a signed release APK.

## 6. Trust Boundaries & Limitations

- Source-level SHA-256 and Ed25519 verification protect against corrupted manifests, tampered configuration files, accidental ID edits, and unauthorized replacements of `config/channels.manifest.json`.
- If an attacker obtains full write access to modify **both** the compiled application binary and its embedded public key anchor, source-level checks alone cannot defeat them. Release-grade tamper resistance requires **Android APK signing (v2/v3 keystore)** and trusted distribution channels in addition to Ed25519 manifest signing.
- On Android, `ChannelTrustAnchor.kt` uses **Google Tink** (`com.google.crypto.tink:tink-android:1.24.0`, Apache-2.0, pure Java, zero native `.so`) `Ed25519Verify`, providing full Ed25519 verification across **all supported Android versions (API 26–36)** with exact 44-byte RFC 8410 DER SPKI validation and identical canonical JSON serialization as the backend.
- `scripts/fetch-android-binaries.sh` runs `node scripts/channel-signing.mjs check-anchors` and stages `config/channels.manifest.{json,sha256,sig}` into `assets/bot-runtime/config/`.
- `scripts/validate-apk.mjs` verifies the presence **and cryptographic integrity** of all three bundled manifest files and rejects any accidentally bundled PEM private keys.
- Debug and release Android builds compile the exact same `ChannelTrustAnchor.kt` and bundle the exact same manifest assets with zero debug bypass.
- **Offline provisioning & terminal note:** Standard cross-platform offline Ed25519 signing requires running `scripts/channel-signing.mjs` locally (in a trusted terminal outside the repository or equivalent offline HSM/signing tool). There is no built-in non-terminal GUI inside AI Studio that can safely store or protect a private signing key without sending secrets into a cloud workspace, so offline key generation should remain strictly on your trusted local machine.

## 7. Safe LIVE Verification Procedure (Requires Explicit User Approval)

1. Complete offline Ed25519 provisioning so `check-anchors` reports `CHANNEL_INTEGRITY_VALID`.
2. Build and install the APK on a dedicated test Android device (do **not** reset existing WhatsApp sessions or databases).
3. Open **Automation Center → Official Channels** and verify `SHA-256` + `Ed25519 Key Fingerprint` display `CHANNEL_INTEGRITY_VALID`.
4. Confirm initial pairing triggers **one** automatic check across all 8 channels (skipping already-followed channels, following only confirmed `GUEST`/`NON_SUBSCRIBER` channels, leaving `UNKNOWN` untouched).
5. Manually unfollow **1** test channel in WhatsApp, trigger a reconnect (e.g., toggle airplane mode), and verify only that channel transitions back to `FOLLOWED` while the other 7 stay `ALREADY_FOLLOWED`.
6. Inspect the Recent Audit Log to verify zero duplicate follow executions and zero changes to `readReceiptPolicy: never`.

