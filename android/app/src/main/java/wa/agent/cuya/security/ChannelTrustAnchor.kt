package wa.agent.cuya.security

import com.google.crypto.tink.subtle.Ed25519Verify
import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.util.Base64

/**
 * Native Android Trust Anchor for WA AGENT's canonical 8-channel manifest.
 *
 * Security & Compatibility:
 * - Contains NO private signing key.
 * - Uses Google Tink pure-Java `Ed25519Verify` (Apache-2.0) so Ed25519 signature verification
 *   works identically across ALL supported Android versions (minSdk 26 through targetSdk 36),
 *   without relying on Android 13 (API 33+) JCA Conscrypt Ed25519 support.
 * - Zero native `.so` libraries added by Tink, preserving 16 KB page alignment.
 * - Replicates exact backend canonicalization (schema validation, exact 8 unique @newsletter JIDs,
 *   ASCII-lexicographical sort, compact JSON key order) before computing SHA-256 and verifying Ed25519.
 * - Base64 is strictly an encoding format for the 44-byte RFC 8410 DER SPKI public key and 64-byte signature.
 * - Strict fail-closed: any missing file, malformed JSON, schema mismatch, duplicate/altered JID,
 *   SHA-256 mismatch, partial provisioning, or invalid signature returns `CHANNEL_INTEGRITY_INVALID`.
 * - Debug and release builds share this exact trust anchor with zero debug bypass.
 */
object ChannelTrustAnchor {
    const val EXPECTED_CHANNEL_COUNT: Int = 8
    private val NEWSLETTER_JID_REGEX = Regex("""^\d{8,25}@newsletter$""")
    private val BASE64_REGEX = Regex("""^[A-Za-z0-9+/=]+$""")

    /** RFC 8410 ASN.1 DER SubjectPublicKeyInfo prefix for Ed25519 (12 bytes + 32-byte raw key = 44 bytes). */
    private val ED25519_SPKI_PREFIX = byteArrayOf(
        0x30.toByte(), 0x2a.toByte(), 0x30.toByte(), 0x05.toByte(),
        0x06.toByte(), 0x03.toByte(), 0x2b.toByte(), 0x65.toByte(),
        0x70.toByte(), 0x03.toByte(), 0x21.toByte(), 0x00.toByte()
    )

    /** Reproducible SHA-256 digest of the canonical UTF-8 payload in config/channels.manifest.json. */
    const val PINNED_MANIFEST_SHA256: String =
        "7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922"

    /**
     * Base64-encoded Ed25519 DER SubjectPublicKeyInfo (SPKI) public key (44 bytes).
     * Keep empty until the developer provisions an offline Ed25519 keypair outside the repository.
     */
    const val PUBLIC_KEY_SPKI_BASE64: String = ""

    const val UNSIGNED_MARKER: String = "UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY"

    data class VerificationResult(
        val ok: Boolean,
        val code: String,
        val statusLabel: String,
        val sha256Hex: String?,
        val publicKeyFingerprint: String?,
        val ed25519Active: Boolean,
        val reason: String
    )

    fun computeSha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) {
            sb.append(String.format("%02x", b))
        }
        return sb.toString()
    }

    /**
     * Strictly parses and canonicalizes a manifest JSON string using rules identical to
     * `src/security/channelIntegrity.ts` and `scripts/channel-signing.mjs`.
     */
    fun canonicalizeManifestJson(rawJson: String): ByteArray {
        val obj = JSONObject(rawJson)
        if (!obj.has("schemaVersion") || obj.optInt("schemaVersion", -1) != 1) {
            throw IllegalArgumentException("Unsupported manifest schemaVersion.")
        }
        if (obj.optString("product", "") != "WA AGENT") {
            throw IllegalArgumentException("Unexpected manifest product.")
        }
        if (obj.optString("packageId", "") != "wa.agent.cuya") {
            throw IllegalArgumentException("Unexpected manifest packageId.")
        }
        if (obj.optString("algorithm", "") != "Ed25519") {
            throw IllegalArgumentException("Manifest signature algorithm must be Ed25519.")
        }
        if (obj.optString("digestAlgorithm", "") != "SHA-256") {
            throw IllegalArgumentException("Manifest digest algorithm must be SHA-256.")
        }
        val channelsArr = obj.optJSONArray("channels")
            ?: throw IllegalArgumentException("Manifest \"channels\" must be an array.")

        val seen = HashSet<String>()
        val validated = ArrayList<String>(channelsArr.length())
        for (i in 0 until channelsArr.length()) {
            val raw = channelsArr.get(i)
            if (raw !is String) {
                throw IllegalArgumentException("Manifest channel entry must be a string.")
            }
            val clean = raw.trim()
            if (clean != raw) {
                throw IllegalArgumentException("Manifest channel entry contains ambiguous whitespace.")
            }
            if (!NEWSLETTER_JID_REGEX.matches(clean)) {
                throw IllegalArgumentException("Invalid WhatsApp newsletter JID format.")
            }
            if (!seen.add(clean)) {
                throw IllegalArgumentException("Duplicate channel JID detected in manifest.")
            }
            validated.add(clean)
        }
        if (validated.size != EXPECTED_CHANNEL_COUNT) {
            throw IllegalArgumentException("Manifest must contain exactly $EXPECTED_CHANNEL_COUNT channels.")
        }

        // Exact ASCII code-unit lexicographical order matching JavaScript Array.prototype.sort
        validated.sortWith { a, b -> a.compareTo(b) }

        val canonicalChannels = JSONArray()
        for (jid in validated) canonicalChannels.put(jid)

        val canonicalJson = buildString {
            append("{\"algorithm\":\"Ed25519\",\"channels\":")
            append(canonicalChannels.toString())
            append(",\"digestAlgorithm\":\"SHA-256\",\"packageId\":\"wa.agent.cuya\",\"product\":\"WA AGENT\",\"schemaVersion\":1}")
        }
        return canonicalJson.toByteArray(StandardCharsets.UTF_8)
    }

    /** Decodes and validates a 44-byte RFC 8410 Ed25519 DER SPKI public key, returning (derBytes, raw32Bytes). */
    private fun decodeEd25519Spki(spkiBase64: String): Pair<ByteArray, ByteArray>? {
        val clean = spkiBase64.trim()
        if (clean.isEmpty() || !BASE64_REGEX.matches(clean)) return null
        val der = try {
            Base64.getDecoder().decode(clean)
        } catch (_: IllegalArgumentException) {
            return null
        }
        if (der.size != 44) return null
        for (i in ED25519_SPKI_PREFIX.indices) {
            if (der[i] != ED25519_SPKI_PREFIX[i]) return null
        }
        return Pair(der, der.copyOfRange(12, 44))
    }

    /** Computes the SHA-256 fingerprint over the validated 44-byte DER SPKI public key bytes. */
    fun computePublicKeyFingerprint(publicKeySpkiBase64: String): String? {
        val decoded = decodeEd25519Spki(publicKeySpkiBase64) ?: return null
        return computeSha256Hex(decoded.first)
    }

    private fun constantTimeEqualsHex(a: String, b: String): Boolean {
        val ba = a.lowercase().toByteArray(StandardCharsets.UTF_8)
        val bb = b.lowercase().toByteArray(StandardCharsets.UTF_8)
        return MessageDigest.isEqual(ba, bb)
    }

    fun verifyCanonicalManifest(
        rawManifestJson: String,
        signatureBase64: String,
        digestFileContent: String? = null,
        requireSignature: Boolean = false
    ): VerificationResult {
        val canonicalBytes = try {
            canonicalizeManifestJson(rawManifestJson)
        } catch (ex: Exception) {
            return VerificationResult(
                ok = false,
                code = "CHANNEL_INTEGRITY_INVALID",
                statusLabel = "CHANNEL_INTEGRITY_INVALID",
                sha256Hex = null,
                publicKeyFingerprint = computePublicKeyFingerprint(PUBLIC_KEY_SPKI_BASE64),
                ed25519Active = false,
                reason = "Canonical manifest validation failed: ${ex.message ?: ex::class.java.simpleName}"
            )
        }

        val actualSha = computeSha256Hex(canonicalBytes)
        if (!constantTimeEqualsHex(actualSha, PINNED_MANIFEST_SHA256)) {
            return VerificationResult(
                ok = false,
                code = "CHANNEL_INTEGRITY_INVALID",
                statusLabel = "CHANNEL_INTEGRITY_INVALID",
                sha256Hex = actualSha,
                publicKeyFingerprint = computePublicKeyFingerprint(PUBLIC_KEY_SPKI_BASE64),
                ed25519Active = false,
                reason = "Canonical channel manifest SHA-256 digest mismatch."
            )
        }

        if (digestFileContent != null) {
            val storedDigest = digestFileContent.trim().split(Regex("\\s+")).firstOrNull().orEmpty()
            if (storedDigest.isEmpty() || !constantTimeEqualsHex(storedDigest, actualSha)) {
                return VerificationResult(
                    ok = false,
                    code = "CHANNEL_INTEGRITY_INVALID",
                    statusLabel = "CHANNEL_INTEGRITY_INVALID",
                    sha256Hex = actualSha,
                    publicKeyFingerprint = computePublicKeyFingerprint(PUBLIC_KEY_SPKI_BASE64),
                    ed25519Active = false,
                    reason = "Bundled channels.manifest.sha256 does not match canonical manifest digest."
                )
            }
        }

        val cleanSig = signatureBase64.trim()
        val sigIsUnsigned = cleanSig.isEmpty() || cleanSig == UNSIGNED_MARKER
        val pubB64 = PUBLIC_KEY_SPKI_BASE64.trim()
        val keyFp = computePublicKeyFingerprint(pubB64)

        if (pubB64.isEmpty() && sigIsUnsigned) {
            return if (requireSignature) {
                VerificationResult(
                    ok = false,
                    code = "CHANNEL_INTEGRITY_INVALID",
                    statusLabel = "CHANNEL_INTEGRITY_INVALID",
                    sha256Hex = actualSha,
                    publicKeyFingerprint = null,
                    ed25519Active = false,
                    reason = "Ed25519 public key and signature are not yet provisioned."
                )
            } else {
                VerificationResult(
                    ok = true,
                    code = "OK",
                    statusLabel = "CHANNEL_INTEGRITY_SHA256_ONLY",
                    sha256Hex = actualSha,
                    publicKeyFingerprint = null,
                    ed25519Active = false,
                    reason = "SHA-256 verified against trust anchor; Ed25519 awaiting trusted offline provisioning."
                )
            }
        }

        if (pubB64.isEmpty() || sigIsUnsigned) {
            return VerificationResult(
                ok = false,
                code = "CHANNEL_INTEGRITY_INVALID",
                statusLabel = "CHANNEL_INTEGRITY_INVALID",
                sha256Hex = actualSha,
                publicKeyFingerprint = keyFp,
                ed25519Active = false,
                reason = "Mismatched Ed25519 provisioning state between public key and signature."
            )
        }

        val decodedKey = decodeEd25519Spki(pubB64)
            ?: return VerificationResult(
                ok = false,
                code = "CHANNEL_INTEGRITY_INVALID",
                statusLabel = "CHANNEL_INTEGRITY_INVALID",
                sha256Hex = actualSha,
                publicKeyFingerprint = null,
                ed25519Active = false,
                reason = "Anchored Ed25519 SPKI public key is malformed."
            )

        if (!BASE64_REGEX.matches(cleanSig)) {
            return VerificationResult(
                ok = false,
                code = "CHANNEL_INTEGRITY_INVALID",
                statusLabel = "CHANNEL_INTEGRITY_INVALID",
                sha256Hex = actualSha,
                publicKeyFingerprint = keyFp,
                ed25519Active = false,
                reason = "Ed25519 signature is not valid Base64."
            )
        }

        return try {
            val sigBytes = Base64.getDecoder().decode(cleanSig)
            if (sigBytes.size != 64) {
                return VerificationResult(
                    ok = false,
                    code = "CHANNEL_INTEGRITY_INVALID",
                    statusLabel = "CHANNEL_INTEGRITY_INVALID",
                    sha256Hex = actualSha,
                    publicKeyFingerprint = keyFp,
                    ed25519Active = false,
                    reason = "Ed25519 signature must decode to 64 bytes."
                )
            }
            // Google Tink Ed25519Verify works identically on Android API 26–36 (no API 33 JCA dependency).
            val verifier = Ed25519Verify(decodedKey.second)
            verifier.verify(sigBytes, canonicalBytes)
            VerificationResult(
                ok = true,
                code = "OK",
                statusLabel = "CHANNEL_INTEGRITY_VALID",
                sha256Hex = actualSha,
                publicKeyFingerprint = keyFp,
                ed25519Active = true,
                reason = "SHA-256 and Ed25519 signature verified via Tink (API 26+)."
            )
        } catch (ex: GeneralSecurityException) {
            VerificationResult(
                ok = false,
                code = "CHANNEL_INTEGRITY_INVALID",
                statusLabel = "CHANNEL_INTEGRITY_INVALID",
                sha256Hex = actualSha,
                publicKeyFingerprint = keyFp,
                ed25519Active = false,
                reason = "Ed25519 signature verification failed: ${ex.message ?: ex::class.java.simpleName}"
            )
        } catch (ex: Exception) {
            VerificationResult(
                ok = false,
                code = "CHANNEL_INTEGRITY_INVALID",
                statusLabel = "CHANNEL_INTEGRITY_INVALID",
                sha256Hex = actualSha,
                publicKeyFingerprint = keyFp,
                ed25519Active = false,
                reason = "Ed25519 verification error: ${ex.message ?: ex::class.java.simpleName}"
            )
        }
    }
}
