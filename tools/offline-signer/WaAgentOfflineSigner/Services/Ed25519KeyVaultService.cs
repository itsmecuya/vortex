using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Org.BouncyCastle.Crypto.Generators;
using Org.BouncyCastle.Crypto.Parameters;
using Org.BouncyCastle.Crypto.Signers;
using Org.BouncyCastle.Pkcs;
using Org.BouncyCastle.Security;
using Org.BouncyCastle.X509;
using WaAgentOfflineSigner.Models;

namespace WaAgentOfflineSigner.Services;

/// <summary>
/// Manages local offline Ed25519 key generation, Windows DPAPI CurrentUser encryption,
/// strict NTFS ACLs, offline signing, and safe public-only export.
/// NEVER stores plaintext private keys on disk and NEVER writes inside a repository.
/// </summary>
public static class Ed25519KeyVaultService
{
    public const string VaultFileName = "wa-agent-channel-ed25519.vault.dpapi";
    public const string PublicKeyFileName = "wa-agent-channel-ed25519.public.spki.b64";
    public const string FingerprintFileName = "wa-agent-channel-ed25519.fingerprint.sha256";

    private static readonly byte[] EntropyBytes = Encoding.UTF8.GetBytes("WA-AGENT-ED25519-VAULT-V1");
    private static readonly byte[] Rfc8410SpkiPrefix = Convert.FromHexString("302a300506032b6570032100");

    private sealed record VaultMetadataEnvelope(
        int SchemaVersion,
        string Algorithm,
        string PublicKeySpkiBase64,
        string PublicKeyFingerprintSha256,
        string ProtectedPrivateKeyPkcs8Base64,
        DateTimeOffset CreatedAtUtc
    );

    public static KeypairVaultInfo GenerateAndSaveVault(string rawVaultDirectory, bool allowOverwrite = false)
    {
        if (!OperatingSystem.IsWindows())
        {
            throw new PlatformNotSupportedException("Windows DPAPI CurrentUser hanya tersedia pada Windows.");
        }

        string safeDir = PathSecurityGuard.ValidateSafeOfflineVaultDirectory(rawVaultDirectory);
        string vaultPath = PathSecurityGuard.ResolveSafeChildPath(safeDir, VaultFileName);
        string pubPath = PathSecurityGuard.ResolveSafeChildPath(safeDir, PublicKeyFileName);
        string fpPath = PathSecurityGuard.ResolveSafeChildPath(safeDir, FingerprintFileName);

        if (File.Exists(vaultPath) && !allowOverwrite)
        {
            throw new InvalidOperationException(
                $"Vault sudah ada di {vaultPath}. Aktifkan konfirmasi overwrite bila memang ingin membuat ulang kunci."
            );
        }

        var generator = new Ed25519KeyPairGenerator();
        generator.Init(new Ed25519KeyGenerationParameters(new SecureRandom()));
        var keyPair = generator.GenerateKeyPair();

        var privParams = (Ed25519PrivateKeyParameters)keyPair.Private;
        var pubParams = (Ed25519PublicKeyParameters)keyPair.Public;

        byte[] pkcs8Der = PrivateKeyInfoFactory.CreatePrivateKeyInfo(privParams).GetDerEncoded();
        byte[] spkiDer = SubjectPublicKeyInfoFactory.CreateSubjectPublicKeyInfo(pubParams).GetDerEncoded();

        try
        {
            ValidateRfc8410SpkiBytes(spkiDer);
            byte[] protectedBytes = ProtectedData.Protect(pkcs8Der, EntropyBytes, DataProtectionScope.CurrentUser);

            string pubB64 = Convert.ToBase64String(spkiDer);
            string fpHex = CanonicalManifestService.ComputeSha256Hex(spkiDer);
            var createdAt = DateTimeOffset.UtcNow;

            var envelope = new VaultMetadataEnvelope(
                SchemaVersion: 1,
                Algorithm: "Ed25519",
                PublicKeySpkiBase64: pubB64,
                PublicKeyFingerprintSha256: fpHex,
                ProtectedPrivateKeyPkcs8Base64: Convert.ToBase64String(protectedBytes),
                CreatedAtUtc: createdAt
            );

            byte[] vaultJsonBytes = Encoding.UTF8.GetBytes(
                JsonSerializer.Serialize(envelope, new JsonSerializerOptions { WriteIndented = true })
            );

            PathSecurityGuard.WriteRestrictedBytes(vaultPath, vaultJsonBytes, allowOverwrite);
            PathSecurityGuard.WriteRestrictedBytes(pubPath, Encoding.UTF8.GetBytes(pubB64 + "\n"), allowOverwrite: true);
            PathSecurityGuard.WriteRestrictedBytes(
                fpPath,
                Encoding.UTF8.GetBytes($"{fpHex}  {PublicKeyFileName}\n"),
                allowOverwrite: true
            );

            return new KeypairVaultInfo(safeDir, vaultPath, pubPath, fpPath, pubB64, fpHex, createdAt);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(pkcs8Der);
        }
    }

    public static KeypairVaultInfo LoadVaultMetadata(string rawVaultDirectory)
    {
        string safeDir = PathSecurityGuard.ValidateSafeOfflineVaultDirectory(rawVaultDirectory);
        string vaultPath = PathSecurityGuard.ResolveSafeChildPath(safeDir, VaultFileName);
        string pubPath = PathSecurityGuard.ResolveSafeChildPath(safeDir, PublicKeyFileName);
        string fpPath = PathSecurityGuard.ResolveSafeChildPath(safeDir, FingerprintFileName);

        if (!File.Exists(vaultPath))
        {
            throw new FileNotFoundException($"File vault DPAPI tidak ditemukan: {vaultPath}");
        }

        var envelope = ReadEnvelope(vaultPath);
        return new KeypairVaultInfo(
            safeDir,
            vaultPath,
            pubPath,
            fpPath,
            envelope.PublicKeySpkiBase64,
            envelope.PublicKeyFingerprintSha256,
            envelope.CreatedAtUtc
        );
    }

    public static SignManifestResult SignManifestOffline(
        string rawVaultDirectory,
        string manifestPath,
        string outputExportDirectory
    )
    {
        if (!OperatingSystem.IsWindows())
        {
            throw new PlatformNotSupportedException("Windows DPAPI CurrentUser hanya tersedia pada Windows.");
        }

        var validation = CanonicalManifestService.ValidateAndCanonicalizeFile(manifestPath);
        if (!validation.Ok)
        {
            return new SignManifestResult(false, validation.Reason, "", "", "", "", "", DateTimeOffset.UtcNow);
        }

        string safeVaultDir = PathSecurityGuard.ValidateSafeOfflineVaultDirectory(rawVaultDirectory);
        string vaultPath = PathSecurityGuard.ResolveSafeChildPath(safeVaultDir, VaultFileName);
        if (!File.Exists(vaultPath))
        {
            return new SignManifestResult(false, $"Vault tidak ditemukan: {vaultPath}", "", "", "", "", "", DateTimeOffset.UtcNow);
        }

        var envelope = ReadEnvelope(vaultPath);
        byte[] protectedBytes = Convert.FromBase64String(envelope.ProtectedPrivateKeyPkcs8Base64);
        byte[] pkcs8Der = ProtectedData.Unprotect(protectedBytes, EntropyBytes, DataProtectionScope.CurrentUser);

        try
        {
            var privParams = (Ed25519PrivateKeyParameters)PrivateKeyFactory.CreateKey(pkcs8Der);
            var signer = new Ed25519Signer();
            signer.Init(forSigning: true, privParams);
            signer.BlockUpdate(validation.CanonicalBytes, 0, validation.CanonicalBytes.Length);
            byte[] sigBytes = signer.GenerateSignature();
            if (sigBytes.Length != 64)
            {
                throw new CryptographicException($"Signature Ed25519 tidak valid (panjang={sigBytes.Length}, seharusnya 64 byte).");
            }

            string sigB64 = Convert.ToBase64String(sigBytes);
            string safeOutDir = PathSecurityGuard.NormalizeFullPath(outputExportDirectory);
            PathSecurityGuard.EnsureNoReparsePoints(safeOutDir);
            string vaultPrefix = safeVaultDir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)
                + Path.DirectorySeparatorChar;
            string outPrefix = safeOutDir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)
                + Path.DirectorySeparatorChar;
            if (outPrefix.StartsWith(vaultPrefix, StringComparison.OrdinalIgnoreCase))
            {
                return new SignManifestResult(
                    false,
                    "Folder ekspor public-only harus terpisah dari folder vault DPAPI agar file vault tidak ikut terbagikan.",
                    "", "", "", "", "", DateTimeOffset.UtcNow
                );
            }
            Directory.CreateDirectory(safeOutDir);

            string sigPath = PathSecurityGuard.ResolveSafeChildPath(safeOutDir, "channels.manifest.sig");
            string shaPath = PathSecurityGuard.ResolveSafeChildPath(safeOutDir, "channels.manifest.sha256");

            PathSecurityGuard.WriteRestrictedBytes(sigPath, Encoding.UTF8.GetBytes(sigB64 + "\n"), allowOverwrite: true);
            PathSecurityGuard.WriteRestrictedBytes(
                shaPath,
                Encoding.UTF8.GetBytes($"{validation.Sha256Hex}  channels.manifest.json\n"),
                allowOverwrite: true
            );

            return new SignManifestResult(
                Ok: true,
                Reason: "Manifest berhasil ditandatangani secara offline dengan Ed25519 (private key tetap terenkripsi DPAPI).",
                SignatureFilePath: sigPath,
                DigestFilePath: shaPath,
                SignatureBase64: sigB64,
                ManifestSha256Hex: validation.Sha256Hex,
                PublicKeyFingerprintSha256: envelope.PublicKeyFingerprintSha256,
                SignedAtUtc: DateTimeOffset.UtcNow
            );
        }
        finally
        {
            CryptographicOperations.ZeroMemory(pkcs8Der);
        }
    }

    public static ProvisioningExportResult ExportPublicProvisioningBundle(
        string rawVaultDirectory,
        string manifestPath,
        string outputExportDirectory,
        SignManifestResult signResult,
        FullVerificationResult verification
    )
    {
        if (!signResult.Ok || !verification.Ok)
        {
            return new ProvisioningExportResult(
                false,
                "Tidak dapat mengekspor paket provisioning sebelum signature dan verifikasi valid.",
                outputExportDirectory,
                [],
                signResult.ManifestSha256Hex,
                signResult.PublicKeyFingerprintSha256
            );
        }

        var vault = LoadVaultMetadata(rawVaultDirectory);
        string safeOutDir = PathSecurityGuard.NormalizeFullPath(outputExportDirectory);
        PathSecurityGuard.EnsureNoReparsePoints(safeOutDir);
        Directory.CreateDirectory(safeOutDir);

        string pubOut = PathSecurityGuard.ResolveSafeChildPath(safeOutDir, PublicKeyFileName);
        string fpOut = PathSecurityGuard.ResolveSafeChildPath(safeOutDir, FingerprintFileName);
        string reportOut = PathSecurityGuard.ResolveSafeChildPath(safeOutDir, "verification-report.json");

        PathSecurityGuard.WriteRestrictedBytes(pubOut, Encoding.UTF8.GetBytes(vault.PublicKeySpkiBase64 + "\n"), allowOverwrite: true);
        PathSecurityGuard.WriteRestrictedBytes(
            fpOut,
            Encoding.UTF8.GetBytes($"{vault.PublicKeyFingerprintSha256}  {PublicKeyFileName}\n"),
            allowOverwrite: true
        );

        var reportJson = JsonSerializer.Serialize(new
        {
            product = CanonicalManifestService.ExpectedProduct,
            packageId = CanonicalManifestService.ExpectedPackageId,
            manifestPath = Path.GetFileName(manifestPath),
            statusLabel = verification.StatusLabel,
            channelCount = verification.Channels.Count,
            channels = verification.Channels,
            manifestSha256 = verification.ManifestSha256Hex,
            publicKeyFingerprintSha256 = vault.PublicKeyFingerprintSha256,
            signatureValid = verification.SignatureValid,
            checkedAtUtc = verification.CheckedAtUtc,
            note = "Public-only export. Private key NEVER leaves DPAPI vault."
        }, new JsonSerializerOptions { WriteIndented = true });

        PathSecurityGuard.WriteRestrictedBytes(reportOut, Encoding.UTF8.GetBytes(reportJson + "\n"), allowOverwrite: true);

        return new ProvisioningExportResult(
            Ok: true,
            Reason: "Paket public-only berhasil diekspor (TANPA private key).",
            ExportDirectory: safeOutDir,
            ExportedFiles: [signResult.SignatureFilePath, signResult.DigestFilePath, pubOut, fpOut, reportOut],
            ManifestSha256Hex: signResult.ManifestSha256Hex,
            PublicKeyFingerprintSha256: vault.PublicKeyFingerprintSha256
        );
    }

    public static byte[] ValidateRfc8410SpkiBase64(string base64Spki)
    {
        string clean = (base64Spki ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(clean))
            throw new FormatException("Public key SPKI Base64 kosong.");
        byte[] der = Convert.FromBase64String(clean);
        ValidateRfc8410SpkiBytes(der);
        return der;
    }

    public static void ValidateRfc8410SpkiBytes(byte[] der)
    {
        if (der.Length != 44)
            throw new FormatException($"SPKI Ed25519 harus 44 byte DER RFC 8410 (ditemukan {der.Length} byte).");
        for (int i = 0; i < Rfc8410SpkiPrefix.Length; i++)
        {
            if (der[i] != Rfc8410SpkiPrefix[i])
                throw new FormatException("Header ASN.1 DER SPKI bukan Ed25519 RFC 8410.");
        }
    }

    private static VaultMetadataEnvelope ReadEnvelope(string vaultPath)
    {
        PathSecurityGuard.EnsureNoReparsePoints(vaultPath);
        string json = File.ReadAllText(vaultPath, Encoding.UTF8);
        var env = JsonSerializer.Deserialize<VaultMetadataEnvelope>(json)
            ?? throw new InvalidDataException("Format file vault DPAPI tidak valid.");
        if (env.SchemaVersion != 1 || env.Algorithm != "Ed25519")
            throw new InvalidDataException("Skema/algoritma vault DPAPI tidak didukung.");
        byte[] spkiDer = ValidateRfc8410SpkiBase64(env.PublicKeySpkiBase64);
        string actualFp = CanonicalManifestService.ComputeSha256Hex(spkiDer);
        if (!string.Equals(actualFp, env.PublicKeyFingerprintSha256, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Fingerprint public key di dalam vault tidak cocok.");
        return env;
    }
}
