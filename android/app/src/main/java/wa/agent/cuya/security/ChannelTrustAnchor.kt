package wa.agent.cuya.security

import java.nio.charset.StandardCharsets
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

/**
 * Native Android Trust Anchor for WA AGENT's canonical 9-channel manifest.
 *
 * Security notes:
 * - Contains NO private signing key.
 * - Base64 is strictly an encoding format for the Ed25519 SPKI public key and signature.
 * - SHA-256 verifies exact canonical UTF-8 payload integrity.
 * - Ed25519 verifies asymmetric signature authenticity once an offline keypair is provisioned.
 * - Source-level pinning must be paired with Android APK Release Signing for stronger tamper resistance.
 */
object ChannelTrustAnchor {
    const val EXPECTED_CHANNEL_COUNT: Int = 9

    /** Reproducible SHA-256 digest of the canonical UTF-8 payload in config/channels.manifest.json. */
    const val PINNED_MANIFEST_SHA256: String =
        "f5ca897ce567217b1a2d073d6b71ff2b8b79a8c0d39f7862a76a410dec36aef0"

    /**
     * Base64-encoded Ed25519 DER SubjectPublicKeyInfo (SPKI) public key.
     * Keep empty until the developer provisions an offline Ed25519 keypair outside the repository.
     */
    const val PUBLIC_KEY_SPKI_BASE64: String = ""

    const val UNSIGNED_MARKER: String = "UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY"

    data class VerificationResult(
        val ok: Boolean,
        val code: String,
        val sha256Hex: String?,
        val ed25519Active: Boolean,
        val reason: String
    )

    fun computeSha256Hex(canonicalUtf8: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(canonicalUtf8)
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) {
            sb.append(String.format("%02x", b))
        }
        return sb.toString()
    }

    fun verifyCanonicalManifest(
        canonicalManifestJson: String,
        signatureBase64: String,
        requireSignature: Boolean = false
    ): VerificationResult {
        val canonicalBytes = canonicalManifestJson.toByteArray(StandardCharsets.UTF_8)
        val actualSha = computeSha256Hex(canonicalBytes)
        if (!actualSha.equals(PINNED_MANIFEST_SHA256, ignoreCase = true)) {
            return VerificationResult(
                ok = false,
                code = "CHANNEL_INTEGRITY_INVALID",
                sha256Hex = actualSha,
                ed25519Active = false,
                reason = "Canonical channel manifest SHA-256 digest mismatch."
            )
        }

        val cleanSig = signatureBase64.trim()
        val sigIsUnsigned = cleanSig.isEmpty() || cleanSig == UNSIGNED_MARKER
        val pubB64 = PUBLIC_KEY_SPKI_BASE64.trim()

        if (pubB64.isEmpty() && sigIsUnsigned) {
            return if (requireSignature) {
                VerificationResult(
                    ok = false,
                    code = "CHANNEL_INTEGRITY_INVALID",
                    sha256Hex = actualSha,
                    ed25519Active = false,
                    reason = "Ed25519 public key and signature are not yet provisioned."
                )
            } else {
                VerificationResult(
                    ok = true,
                    code = "OK",
                    sha256Hex = actualSha,
                    ed25519Active = false,
                    reason = "SHA-256 verified against trust anchor; Ed25519 awaiting trusted offline provisioning."
                )
            }
        }

        if (pubB64.isEmpty() || sigIsUnsigned) {
            return VerificationResult(
                ok = false,
                code = "CHANNEL_INTEGRITY_INVALID",
                sha256Hex = actualSha,
                ed25519Active = false,
                reason = "Mismatched Ed25519 provisioning state between public key and signature."
            )
        }

        return try {
            val keyBytes = Base64.getDecoder().decode(pubB64)
            val sigBytes = Base64.getDecoder().decode(cleanSig)
            if (sigBytes.size != 64) {
                return VerificationResult(
                    ok = false,
                    code = "CHANNEL_INTEGRITY_INVALID",
                    sha256Hex = actualSha,
                    ed25519Active = false,
                    reason = "Ed25519 signature must decode to 64 bytes."
                )
            }
            val pubKey = KeyFactory.getInstance("Ed25519").generatePublic(X509EncodedKeySpec(keyBytes))
            val verifier = Signature.getInstance("Ed25519")
            verifier.initVerify(pubKey)
            verifier.update(canonicalBytes)
            val valid = verifier.verify(sigBytes)
            if (valid) {
                VerificationResult(
                    ok = true,
                    code = "OK",
                    sha256Hex = actualSha,
                    ed25519Active = true,
                    reason = "SHA-256 and Ed25519 signature verified."
                )
            } else {
                VerificationResult(
                    ok = false,
                    code = "CHANNEL_INTEGRITY_INVALID",
                    sha256Hex = actualSha,
                    ed25519Active = false,
                    reason = "Ed25519 signature verification failed."
                )
            }
        } catch (ex: Exception) {
            VerificationResult(
                ok = false,
                code = "CHANNEL_INTEGRITY_INVALID",
                sha256Hex = actualSha,
                ed25519Active = false,
                reason = "Ed25519 verification error: ${ex.message ?: ex::class.java.simpleName}"
            )
        }
    }
}
