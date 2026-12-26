namespace WaAgentOfflineSigner.Models;

public static class VerificationStatusLabels
{
    public const string Valid = "CHANNEL_INTEGRITY_VALID";
    public const string Sha256Only = "CHANNEL_INTEGRITY_SHA256_ONLY";
    public const string Invalid = "CHANNEL_INTEGRITY_INVALID";
    public const string UnsignedMarker = "UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY";
}

public sealed record ManifestValidationResult(
    bool Ok,
    string Reason,
    byte[] CanonicalBytes,
    string CanonicalJson,
    string Sha256Hex,
    IReadOnlyList<string> SortedChannels,
    bool IsInputAlreadyCanonicalOrdered
);

public sealed record KeypairVaultInfo(
    string VaultDirectory,
    string VaultFilePath,
    string PublicKeyFilePath,
    string FingerprintFilePath,
    string PublicKeySpkiBase64,
    string PublicKeyFingerprintSha256,
    DateTimeOffset CreatedAtUtc
);

public sealed record SignManifestResult(
    bool Ok,
    string Reason,
    string SignatureFilePath,
    string DigestFilePath,
    string SignatureBase64,
    string ManifestSha256Hex,
    string PublicKeyFingerprintSha256,
    DateTimeOffset SignedAtUtc
);

public sealed record FullVerificationResult(
    bool Ok,
    string StatusLabel,
    string Reason,
    bool ManifestValid,
    bool Sha256Match,
    bool ChannelCountExactEight,
    bool CanonicalOrderMatch,
    bool PublicKeyValid,
    bool SignatureValid,
    string? ManifestSha256Hex,
    string? ExpectedSha256Hex,
    string? PublicKeyFingerprintSha256,
    IReadOnlyList<string> Channels,
    DateTimeOffset CheckedAtUtc
);

public sealed record ProvisioningExportResult(
    bool Ok,
    string Reason,
    string ExportDirectory,
    IReadOnlyList<string> ExportedFiles,
    string ManifestSha256Hex,
    string PublicKeyFingerprintSha256
);
