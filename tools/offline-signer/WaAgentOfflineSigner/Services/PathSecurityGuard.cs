using System.IO;
using System.Security.AccessControl;
using System.Security.Principal;

namespace WaAgentOfflineSigner.Services;

/// <summary>
/// Enforces offline path confinement, symlink/reparse-point blocking,
/// repository exclusion, overwrite guards, and owner-only Windows ACLs.
/// </summary>
public static class PathSecurityGuard
{
    private static readonly string[] RepositoryMarkers =
    [
        ".git",
        "package.json",
        Path.Combine("config", "channels.manifest.json"),
        Path.Combine("src", "security", "channelPublicKey.ts"),
        "WaAgentOfflineSigner.csproj"
    ];

    public static string NormalizeFullPath(string rawPath)
    {
        if (string.IsNullOrWhiteSpace(rawPath))
        {
            throw new ArgumentException("Lokasi path tidak boleh kosong.");
        }
        return Path.GetFullPath(rawPath.Trim());
    }

    /// <summary>
    /// Rejects any path containing symbolic links or NTFS reparse points along its hierarchy.
    /// </summary>
    public static void EnsureNoReparsePoints(string fullPath)
    {
        string normalized = NormalizeFullPath(fullPath);
        string? current = normalized;
        while (!string.IsNullOrEmpty(current))
        {
            if (File.Exists(current) || Directory.Exists(current))
            {
                var attrs = File.GetAttributes(current);
                if ((attrs & FileAttributes.ReparsePoint) != 0)
                {
                    throw new UnauthorizedAccessException(
                        $"Path mengandung symlink / junction / reparse point yang ditolak demi keamanan: {current}"
                    );
                }
            }
            string? parent = Path.GetDirectoryName(current);
            if (parent == current) break;
            current = parent;
        }
    }

    /// <summary>
    /// Returns true if the target path sits inside a Git repository or the WA AGENT project directory.
    /// </summary>
    public static bool IsInsideProjectOrRepository(string targetPath)
    {
        string full = NormalizeFullPath(targetPath);
        string? cursor = Directory.Exists(full) ? full : Path.GetDirectoryName(full);
        while (!string.IsNullOrEmpty(cursor))
        {
            foreach (string marker in RepositoryMarkers)
            {
                string candidate = Path.Combine(cursor, marker);
                if (File.Exists(candidate) || Directory.Exists(candidate))
                {
                    return true;
                }
            }
            string? parent = Path.GetDirectoryName(cursor);
            if (parent == cursor) break;
            cursor = parent;
        }
        return false;
    }

    /// <summary>
    /// Ensures a private key vault path is strictly outside any repository/project tree and free of symlinks.
    /// </summary>
    public static string ValidateSafeOfflineVaultDirectory(string rawDirectory)
    {
        string full = NormalizeFullPath(rawDirectory);
        EnsureNoReparsePoints(full);
        if (IsInsideProjectOrRepository(full))
        {
            throw new InvalidOperationException(
                "Ditolak: private key tidak boleh dibuat atau disimpan di dalam repository atau folder proyek."
            );
        }
        return full;
    }

    /// <summary>
    /// Ensures a child file resolves strictly inside baseDirectory (prevents path traversal).
    /// </summary>
    public static string ResolveSafeChildPath(string baseDirectory, string fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName) ||
            fileName.Contains(Path.DirectorySeparatorChar) ||
            fileName.Contains(Path.AltDirectorySeparatorChar) ||
            fileName.Contains(".."))
        {
            throw new InvalidOperationException($"Nama file tidak aman: {fileName}");
        }

        string baseFull = NormalizeFullPath(baseDirectory).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)
            + Path.DirectorySeparatorChar;
        string combined = NormalizeFullPath(Path.Combine(baseFull, fileName));
        if (!combined.StartsWith(baseFull, StringComparison.OrdinalIgnoreCase))
        {
            throw new UnauthorizedAccessException($"Path traversal diblokir: {fileName}");
        }
        EnsureNoReparsePoints(combined);
        return combined;
    }

    /// <summary>
    /// Writes bytes exclusively with FileShare.None and restricts file ACLs to the current Windows user.
    /// Never creates world-readable temp files containing secrets.
    /// </summary>
    public static void WriteRestrictedBytes(string filePath, byte[] data, bool allowOverwrite)
    {
        string full = NormalizeFullPath(filePath);
        EnsureNoReparsePoints(full);

        string? parentDir = Path.GetDirectoryName(full);
        if (!string.IsNullOrEmpty(parentDir) && !Directory.Exists(parentDir))
        {
            Directory.CreateDirectory(parentDir);
        }

        FileMode mode = allowOverwrite ? FileMode.Create : FileMode.CreateNew;
        using (var fs = new FileStream(full, mode, FileAccess.Write, FileShare.None))
        {
            fs.Write(data, 0, data.Length);
            fs.Flush(true);
        }

        ApplyCurrentUserOnlyAcl(full);
    }

    public static void ApplyCurrentUserOnlyAcl(string filePath)
    {
        if (!OperatingSystem.IsWindows()) return;
        try
        {
            var identity = WindowsIdentity.GetCurrent();
            if (identity.User == null) return;
            var fileInfo = new FileInfo(filePath);
            FileSecurity security = new();
            security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
            security.AddAccessRule(new FileSystemAccessRule(
                identity.User,
                FileSystemRights.FullControl,
                AccessControlType.Allow
            ));
            fileInfo.SetAccessControl(security);
        }
        catch
        {
            // Non-NTFS removable media may not support Windows ACLs; DPAPI CurrentUser still protects the ciphertext.
        }
    }
}
