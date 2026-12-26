using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using WaAgentOfflineSigner.Models;

namespace WaAgentOfflineSigner.Services;

/// <summary>
/// Implements identical canonicalization and SHA-256 hashing as
/// src/security/channelIntegrity.ts, scripts/channel-signing.mjs, and Android ChannelTrustAnchor.kt.
/// </summary>
public static partial class CanonicalManifestService
{
    public const int ExpectedChannelCount = 8;
    public const string ExpectedProduct = "WA AGENT";
    public const string ExpectedPackageId = "wa.agent.cuya";
    public const string ExpectedAlgorithm = "Ed25519";
    public const string ExpectedDigestAlgorithm = "SHA-256";
    public const string RemovedNonExistingId = "120363413806503179@newsletter";

    [GeneratedRegex(@"^\d{8,25}@newsletter$")]
    private static partial Regex NewsletterJidRegex();

    public static ManifestValidationResult ValidateAndCanonicalizeFile(string manifestPath)
    {
        try
        {
            string full = PathSecurityGuard.NormalizeFullPath(manifestPath);
            PathSecurityGuard.EnsureNoReparsePoints(full);
            if (!File.Exists(full))
            {
                return Fail($"File manifest tidak ditemukan: {full}");
            }
            string rawJson = File.ReadAllText(full, Encoding.UTF8);
            return ValidateAndCanonicalizeJson(rawJson);
        }
        catch (Exception ex)
        {
            return Fail($"Gagal membaca manifest: {ex.Message}");
        }
    }

    public static ManifestValidationResult ValidateAndCanonicalizeJson(string rawJson)
    {
        if (string.IsNullOrWhiteSpace(rawJson))
        {
            return Fail("Isi manifest kosong.");
        }

        try
        {
            using var doc = JsonDocument.Parse(rawJson);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                return Fail("Root JSON manifest harus berupa object.");
            }

            if (!root.TryGetProperty("schemaVersion", out var sv) || sv.ValueKind != JsonValueKind.Number || sv.GetInt32() != 1)
                return Fail("schemaVersion manifest harus bernilai 1.");
            if (!root.TryGetProperty("product", out var prod) || prod.GetString() != ExpectedProduct)
                return Fail($"product manifest harus '{ExpectedProduct}'.");
            if (!root.TryGetProperty("packageId", out var pkg) || pkg.GetString() != ExpectedPackageId)
                return Fail($"packageId manifest harus '{ExpectedPackageId}'.");
            if (!root.TryGetProperty("algorithm", out var alg) || alg.GetString() != ExpectedAlgorithm)
                return Fail($"algorithm manifest harus '{ExpectedAlgorithm}'.");
            if (!root.TryGetProperty("digestAlgorithm", out var dalg) || dalg.GetString() != ExpectedDigestAlgorithm)
                return Fail($"digestAlgorithm manifest harus '{ExpectedDigestAlgorithm}'.");
            if (!root.TryGetProperty("channels", out var channelsEl) || channelsEl.ValueKind != JsonValueKind.Array)
                return Fail("Field 'channels' pada manifest harus berupa array.");

            var seen = new HashSet<string>(StringComparer.Ordinal);
            var rawChannels = new List<string>();
            foreach (var item in channelsEl.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.String)
                    return Fail("Setiap entri channel harus berupa string.");
                string value = item.GetString() ?? string.Empty;
                string trimmed = value.Trim();
                if (!string.Equals(value, trimmed, StringComparison.Ordinal))
                    return Fail($"Entri channel mengandung spasi ambigu: '{value}'.");
                if (!NewsletterJidRegex().IsMatch(trimmed))
                    return Fail($"Format JID newsletter tidak valid: '{trimmed}'.");
                if (string.Equals(trimmed, RemovedNonExistingId, StringComparison.Ordinal))
                    return Fail($"ID yang telah dihapus (SERVER_CONFIRMED_NON_EXISTING) tidak boleh aktif: '{trimmed}'.");
                if (!seen.Add(trimmed))
                    return Fail($"Duplikasi channel JID terdeteksi: '{trimmed}'.");
                rawChannels.Add(trimmed);
            }

            if (rawChannels.Count != ExpectedChannelCount)
            {
                return Fail($"Jumlah channel wajib tepat {ExpectedChannelCount} (ditemukan {rawChannels.Count}).");
            }

            var sorted = new List<string>(rawChannels);
            sorted.Sort(StringComparer.Ordinal);
            bool alreadyOrdered = rawChannels.SequenceEqual(sorted, StringComparer.Ordinal);

            // Deterministic compact JSON with keys strictly in ASCII alphabetical order, zero whitespace
            var sb = new StringBuilder(512);
            sb.Append("{\"algorithm\":\"Ed25519\",\"channels\":[");
            for (int i = 0; i < sorted.Count; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append('"').Append(sorted[i]).Append('"');
            }
            sb.Append("],\"digestAlgorithm\":\"SHA-256\",\"packageId\":\"wa.agent.cuya\",\"product\":\"WA AGENT\",\"schemaVersion\":1}");

            string canonicalJson = sb.ToString();
            byte[] canonicalBytes = Encoding.UTF8.GetBytes(canonicalJson);
            string sha256Hex = ComputeSha256Hex(canonicalBytes);

            return new ManifestValidationResult(
                Ok: true,
                Reason: alreadyOrdered
                    ? $"Manifest valid ({ExpectedChannelCount} channel, urutan sudah kanonis)."
                    : $"Manifest valid ({ExpectedChannelCount} channel); disortir ulang ke urutan kanonis ASCII.",
                CanonicalBytes: canonicalBytes,
                CanonicalJson: canonicalJson,
                Sha256Hex: sha256Hex,
                SortedChannels: sorted,
                IsInputAlreadyCanonicalOrdered: alreadyOrdered
            );
        }
        catch (JsonException ex)
        {
            return Fail($"JSON manifest tidak valid: {ex.Message}");
        }
        catch (Exception ex)
        {
            return Fail($"Validasi manifest gagal: {ex.Message}");
        }
    }

    public static string ComputeSha256Hex(byte[] data)
    {
        byte[] hash = SHA256.HashData(data);
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    private static ManifestValidationResult Fail(string reason) =>
        new(
            Ok: false,
            Reason: reason,
            CanonicalBytes: [],
            CanonicalJson: string.Empty,
            Sha256Hex: string.Empty,
            SortedChannels: [],
            IsInputAlreadyCanonicalOrdered: false
        );
}
