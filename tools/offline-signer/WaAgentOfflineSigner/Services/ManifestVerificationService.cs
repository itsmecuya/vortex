using System.IO;
using System.Text;
using Org.BouncyCastle.Crypto.Parameters;
using Org.BouncyCastle.Crypto.Signers;
using Org.BouncyCastle.Security;
using WaAgentOfflineSigner.Models;

namespace WaAgentOfflineSigner.Services;

/// <summary>
/// Fail-closed verifier cross-checking canonical 8-channel manifest, SHA-256 digest,
/// RFC 8410 Ed25519 SPKI public key, and 64-byte signature.
/// </summary>
public static class ManifestVerificationService
{
    public static FullVerificationResult VerifyAll(
        string manifestPath,
        string? signaturePathOrMarker,
        string? publicKeySpkiBase64,
        string? expectedSha256Hex = null
    )
    {
        var now = DateTimeOffset.UtcNow;
        var manifest = CanonicalManifestService.ValidateAndCanonicalizeFile(manifestPath);
        if (!manifest.Ok)
        {
            return new FullVerificationResult(
                Ok: false,
                StatusLabel: VerificationStatusLabels.Invalid,
                Reason: manifest.Reason,
                ManifestValid: false,
                Sha256Match: false,
                ChannelCountExactEight: false,
                CanonicalOrderMatch: false,
                PublicKeyValid: false,
                SignatureValid: false,
                ManifestSha256Hex: null,
                ExpectedSha256Hex: expectedSha256Hex,
                PublicKeyFingerprintSha256: null,
                Channels: [],
                CheckedAtUtc: now
            );
        }

        string expected = string.IsNullOrWhiteSpace(expectedSha256Hex)
            ? manifest.Sha256Hex
            : expectedSha256Hex.Trim().ToLowerInvariant();
        bool shaMatch = string.Equals(manifest.Sha256Hex, expected, StringComparison.OrdinalIgnoreCase);

        string sigRaw = string.Empty;
        if (!string.IsNullOrWhiteSpace(signaturePathOrMarker))
        {
            if (File.Exists(signaturePathOrMarker))
            {
                PathSecurityGuard.EnsureNoReparsePoints(signaturePathOrMarker);
                sigRaw = File.ReadAllText(signaturePathOrMarker, Encoding.UTF8).Trim();
            }
            else
            {
                sigRaw = signaturePathOrMarker.Trim();
            }
        }

        bool sigIsUnsigned = string.IsNullOrWhiteSpace(sigRaw) || sigRaw == VerificationStatusLabels.UnsignedMarker;
        string pubClean = (publicKeySpkiBase64 ?? string.Empty).Trim();
        bool pubMissing = string.IsNullOrEmpty(pubClean);

        if (!shaMatch)
        {
            return new FullVerificationResult(
                Ok: false,
                StatusLabel: VerificationStatusLabels.Invalid,
                Reason: $"SHA-256 mismatch (actual={manifest.Sha256Hex}, expected={expected}).",
                ManifestValid: true,
                Sha256Match: false,
                ChannelCountExactEight: true,
                CanonicalOrderMatch: manifest.IsInputAlreadyCanonicalOrdered,
                PublicKeyValid: false,
                SignatureValid: false,
                ManifestSha256Hex: manifest.Sha256Hex,
                ExpectedSha256Hex: expected,
                PublicKeyFingerprintSha256: null,
                Channels: manifest.SortedChannels,
                CheckedAtUtc: now
            );
        }

        if (pubMissing && sigIsUnsigned)
        {
            return new FullVerificationResult(
                Ok: true,
                StatusLabel: VerificationStatusLabels.Sha256Only,
                Reason: "Manifest kanonis & SHA-256 valid. Tanda tangan Ed25519 belum diprovisikan.",
                ManifestValid: true,
                Sha256Match: true,
                ChannelCountExactEight: true,
                CanonicalOrderMatch: manifest.IsInputAlreadyCanonicalOrdered,
                PublicKeyValid: false,
                SignatureValid: false,
                ManifestSha256Hex: manifest.Sha256Hex,
                ExpectedSha256Hex: expected,
                PublicKeyFingerprintSha256: null,
                Channels: manifest.SortedChannels,
                CheckedAtUtc: now
            );
        }

        if (pubMissing || sigIsUnsigned)
        {
            return new FullVerificationResult(
                Ok: false,
                StatusLabel: VerificationStatusLabels.Invalid,
                Reason: "Status provisioning Ed25519 tidak seimbang antara public key dan file signature.",
                ManifestValid: true,
                Sha256Match: true,
                ChannelCountExactEight: true,
                CanonicalOrderMatch: manifest.IsInputAlreadyCanonicalOrdered,
                PublicKeyValid: !pubMissing,
                SignatureValid: false,
                ManifestSha256Hex: manifest.Sha256Hex,
                ExpectedSha256Hex: expected,
                PublicKeyFingerprintSha256: null,
                Channels: manifest.SortedChannels,
                CheckedAtUtc: now
            );
        }

        try
        {
            byte[] spkiDer = Ed25519KeyVaultService.ValidateRfc8410SpkiBase64(pubClean);
            string fpHex = CanonicalManifestService.ComputeSha256Hex(spkiDer);
            byte[] sigBytes = Convert.FromBase64String(sigRaw);
            if (sigBytes.Length != 64)
            {
                return new FullVerificationResult(
                    Ok: false,
                    StatusLabel: VerificationStatusLabels.Invalid,
                    Reason: $"Signature Ed25519 harus 64 byte (ditemukan {sigBytes.Length} byte).",
                    ManifestValid: true,
                    Sha256Match: true,
                    ChannelCountExactEight: true,
                    CanonicalOrderMatch: manifest.IsInputAlreadyCanonicalOrdered,
                    PublicKeyValid: true,
                    SignatureValid: false,
                    ManifestSha256Hex: manifest.Sha256Hex,
                    ExpectedSha256Hex: expected,
                    PublicKeyFingerprintSha256: fpHex,
                    Channels: manifest.SortedChannels,
                    CheckedAtUtc: now
                );
            }

            var pubKey = (Ed25519PublicKeyParameters)PublicKeyFactory.CreateKey(spkiDer);
            var verifier = new Ed25519Signer();
            verifier.Init(forSigning: false, pubKey);
            verifier.BlockUpdate(manifest.CanonicalBytes, 0, manifest.CanonicalBytes.Length);
            bool valid = verifier.VerifySignature(sigBytes);

            return new FullVerificationResult(
                Ok: valid,
                StatusLabel: valid ? VerificationStatusLabels.Valid : VerificationStatusLabels.Invalid,
                Reason: valid
                    ? "CHANNEL_INTEGRITY_VALID: SHA-256 dan tanda tangan digital Ed25519 cocok."
                    : "Verifikasi tanda tangan digital Ed25519 GAGAL.",
                ManifestValid: true,
                Sha256Match: true,
                ChannelCountExactEight: true,
                CanonicalOrderMatch: manifest.IsInputAlreadyCanonicalOrdered,
                PublicKeyValid: true,
                SignatureValid: valid,
                ManifestSha256Hex: manifest.Sha256Hex,
                ExpectedSha256Hex: expected,
                PublicKeyFingerprintSha256: fpHex,
                Channels: manifest.SortedChannels,
                CheckedAtUtc: now
            );
        }
        catch (Exception ex)
        {
            return new FullVerificationResult(
                Ok: false,
                StatusLabel: VerificationStatusLabels.Invalid,
                Reason: $"Gagal memverifikasi Ed25519: {ex.Message}",
                ManifestValid: true,
                Sha256Match: true,
                ChannelCountExactEight: true,
                CanonicalOrderMatch: manifest.IsInputAlreadyCanonicalOrdered,
                PublicKeyValid: false,
                SignatureValid: false,
                ManifestSha256Hex: manifest.Sha256Hex,
                ExpectedSha256Hex: expected,
                PublicKeyFingerprintSha256: null,
                Channels: manifest.SortedChannels,
                CheckedAtUtc: now
            );
        }
    }
}
