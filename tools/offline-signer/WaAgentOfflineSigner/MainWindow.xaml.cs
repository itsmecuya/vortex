using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Media;
using Microsoft.Win32;
using WaAgentOfflineSigner.Models;
using WaAgentOfflineSigner.Services;

namespace WaAgentOfflineSigner;

public partial class MainWindow : Window
{
    private KeypairVaultInfo? _loadedVault;

    public MainWindow()
    {
        InitializeComponent();
        Log("WA AGENT Offline Security Signer siap. Private key tidak pernah ditampilkan, disalin, atau disimpan di dalam repository.");
        Log($"Standar manifest: tepat {CanonicalManifestService.ExpectedChannelCount} channel resmi (@newsletter), urutan kanonis ASCII, SHA-256 + Ed25519.");
    }

    private void BrowseVaultDir_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new OpenFolderDialog
        {
            Title = "Pilih folder offline untuk DPAPI Key Vault (DI LUAR repository)"
        };
        if (dialog.ShowDialog(this) == true)
        {
            VaultDirTextBox.Text = dialog.FolderName;
            Log($"Folder vault dipilih: {dialog.FolderName}");
        }
    }

    private void GenerateVault_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            string dir = VaultDirTextBox.Text.Trim();
            if (string.IsNullOrEmpty(dir))
            {
                ShowWarning("Pilih folder vault offline terlebih dahulu.");
                return;
            }

            bool overwrite = AllowOverwriteCheckBox.IsChecked == true;
            if (overwrite)
            {
                var confirm = MessageBox.Show(
                    this,
                    "Menimpa vault lama akan mengganti kunci Ed25519 sebelumnya.\nPastikan Anda sudah mencadangkan vault lama bila masih diperlukan.\n\nLanjutkan?",
                    "Konfirmasi Timpa Vault",
                    MessageBoxButton.YesNo,
                    MessageBoxImage.Warning
                );
                if (confirm != MessageBoxResult.Yes) return;
            }

            var info = Ed25519KeyVaultService.GenerateAndSaveVault(dir, allowOverwrite: overwrite);
            ApplyLoadedVault(info);
            Log($"Vault DPAPI Ed25519 baru berhasil dibuat di: {info.VaultDirectory}");
            Log($"Fingerprint public key: {info.PublicKeyFingerprintSha256}");
            AllowOverwriteCheckBox.IsChecked = false;
        }
        catch (Exception ex)
        {
            Log($"[ERROR] Gagal membuat vault: {ex.Message}");
            ShowError(ex.Message);
        }
    }

    private void LoadVault_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            string dir = VaultDirTextBox.Text.Trim();
            if (string.IsNullOrEmpty(dir))
            {
                ShowWarning("Pilih folder vault offline terlebih dahulu.");
                return;
            }

            var info = Ed25519KeyVaultService.LoadVaultMetadata(dir);
            ApplyLoadedVault(info);
            Log($"Vault berhasil dimuat (public metadata saja): {info.PublicKeyFingerprintSha256}");
        }
        catch (Exception ex)
        {
            Log($"[ERROR] Gagal memuat vault: {ex.Message}");
            ShowError(ex.Message);
        }
    }

    private void BrowseManifest_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new OpenFileDialog
        {
            Title = "Pilih config\\channels.manifest.json",
            Filter = "JSON Manifest (*.json)|*.json|Semua file (*.*)|*.*"
        };
        if (dialog.ShowDialog(this) != true) return;

        ManifestPathTextBox.Text = dialog.FileName;
        LoadAndValidateManifest(dialog.FileName);
    }

    private void BrowseExportDir_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new OpenFolderDialog
        {
            Title = "Pilih folder tujuan ekspor bundel PUBLIC-ONLY"
        };
        if (dialog.ShowDialog(this) == true)
        {
            ExportDirTextBox.Text = dialog.FolderName;
            Log($"Folder ekspor public-only dipilih: {dialog.FolderName}");
        }
    }

    private void BrowseSignature_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new OpenFileDialog
        {
            Title = "Pilih file signature channels.manifest.sig",
            Filter = "Signature (*.sig)|*.sig|Semua file (*.*)|*.*"
        };
        if (dialog.ShowDialog(this) == true)
        {
            SignatureFileTextBox.Text = dialog.FileName;
            Log($"File signature dipilih: {dialog.FileName}");
        }
    }

    private void SignAndExport_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            string vaultDir = VaultDirTextBox.Text.Trim();
            string manifestPath = ManifestPathTextBox.Text.Trim();
            string exportDir = ExportDirTextBox.Text.Trim();

            if (string.IsNullOrEmpty(vaultDir))
            {
                ShowWarning("Pilih dan muat/buat folder vault offline terlebih dahulu.");
                return;
            }
            if (string.IsNullOrEmpty(manifestPath) || !File.Exists(manifestPath))
            {
                ShowWarning("Pilih file channels.manifest.json yang valid terlebih dahulu.");
                return;
            }
            if (string.IsNullOrEmpty(exportDir))
            {
                ShowWarning("Pilih folder tujuan ekspor bundel public-only.");
                return;
            }

            string normalizedVaultDir = PathSecurityGuard.NormalizeFullPath(vaultDir);
            if (_loadedVault == null ||
                !string.Equals(_loadedVault.VaultDirectory, normalizedVaultDir, StringComparison.OrdinalIgnoreCase))
            {
                ApplyLoadedVault(Ed25519KeyVaultService.LoadVaultMetadata(vaultDir));
            }

            var signRes = Ed25519KeyVaultService.SignManifestOffline(vaultDir, manifestPath, exportDir);
            if (!signRes.Ok)
            {
                UpdateStatusBadge(VerificationStatusLabels.Invalid);
                Log($"[ERROR] Penandatanganan ditolak: {signRes.Reason}");
                ShowError(signRes.Reason);
                return;
            }

            SignaturePreviewTextBox.Text = signRes.SignatureBase64;
            SignatureFileTextBox.Text = signRes.SignatureFilePath;

            var verifyRes = ManifestVerificationService.VerifyAll(
                manifestPath,
                signRes.SignatureFilePath,
                _loadedVault!.PublicKeySpkiBase64,
                signRes.ManifestSha256Hex
            );
            RenderVerification(verifyRes);

            var exportRes = Ed25519KeyVaultService.ExportPublicProvisioningBundle(
                vaultDir,
                manifestPath,
                exportDir,
                signRes,
                verifyRes
            );

            if (!exportRes.Ok)
            {
                Log($"[ERROR] Ekspor bundel gagal: {exportRes.Reason}");
                ShowError(exportRes.Reason);
                return;
            }

            Log($"[OK] Signature dibuat dan diverifikasi: {verifyRes.StatusLabel}");
            Log($"[OK] {exportRes.ExportedFiles.Count} file public-only diekspor ke: {exportRes.ExportDirectory}");
            MessageBox.Show(
                this,
                $"Manifest 8 channel berhasil ditandatangani & diverifikasi ({verifyRes.StatusLabel}).\n\n" +
                $"Bundel public-only diekspor ke:\n{exportRes.ExportDirectory}\n\n" +
                "Private key tetap aman terenkripsi DPAPI di folder vault dan TIDAK ikut diekspor.",
                "Penandatanganan Berhasil",
                MessageBoxButton.OK,
                MessageBoxImage.Information
            );
        }
        catch (Exception ex)
        {
            UpdateStatusBadge(VerificationStatusLabels.Invalid);
            Log($"[ERROR] Sign & Export gagal: {ex.Message}");
            ShowError(ex.Message);
        }
    }

    private void VerifyAll_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            string manifestPath = ManifestPathTextBox.Text.Trim();
            if (string.IsNullOrEmpty(manifestPath) || !File.Exists(manifestPath))
            {
                ShowWarning("Pilih file channels.manifest.json terlebih dahulu.");
                return;
            }

            LoadAndValidateManifest(manifestPath);

            string? sigPath = string.IsNullOrWhiteSpace(SignatureFileTextBox.Text)
                ? null
                : SignatureFileTextBox.Text.Trim();
            string? pubKey = string.IsNullOrWhiteSpace(PublicKeyTextBox.Text)
                ? null
                : PublicKeyTextBox.Text.Trim();

            var res = ManifestVerificationService.VerifyAll(manifestPath, sigPath, pubKey);
            RenderVerification(res);
            Log($"Verifikasi selesai: {res.StatusLabel} — {res.Reason}");
        }
        catch (Exception ex)
        {
            UpdateStatusBadge(VerificationStatusLabels.Invalid);
            Log($"[ERROR] Verifikasi gagal: {ex.Message}");
            ShowError(ex.Message);
        }
    }

    private void CopyPublicKey_Click(object sender, RoutedEventArgs e) =>
        CopyPublicField(PublicKeyTextBox.Text, "Public key SPKI Base64");

    private void CopyFingerprint_Click(object sender, RoutedEventArgs e) =>
        CopyPublicField(FingerprintTextBox.Text, "Fingerprint SHA-256");

    private void CopyManifestSha_Click(object sender, RoutedEventArgs e) =>
        CopyPublicField(ManifestShaTextBox.Text, "Manifest SHA-256");

    private void LoadAndValidateManifest(string path)
    {
        var result = CanonicalManifestService.ValidateAndCanonicalizeFile(path);
        ChannelsListBox.Items.Clear();

        if (!result.Ok)
        {
            ManifestSummaryText.Text = $"GAGAL: {result.Reason}";
            ManifestShaTextBox.Text = string.Empty;
            UpdateStatusBadge(VerificationStatusLabels.Invalid);
            Log($"[ERROR] Manifest tidak valid: {result.Reason}");
            return;
        }

        for (int i = 0; i < result.SortedChannels.Count; i++)
        {
            ChannelsListBox.Items.Add($"{i + 1}. {result.SortedChannels[i]}");
        }

        ManifestSummaryText.Text = result.Reason;
        ManifestShaTextBox.Text = result.Sha256Hex;
        Log($"Manifest valid dimuat: {result.SortedChannels.Count} channel, SHA-256={result.Sha256Hex}");

        var quickVerify = ManifestVerificationService.VerifyAll(
            path,
            string.IsNullOrWhiteSpace(SignatureFileTextBox.Text) ? null : SignatureFileTextBox.Text.Trim(),
            string.IsNullOrWhiteSpace(PublicKeyTextBox.Text) ? null : PublicKeyTextBox.Text.Trim()
        );
        RenderVerification(quickVerify);
    }

    private void ApplyLoadedVault(KeypairVaultInfo info)
    {
        _loadedVault = info;
        PublicKeyTextBox.Text = info.PublicKeySpkiBase64;
        FingerprintTextBox.Text = info.PublicKeyFingerprintSha256;
    }

    private void RenderVerification(FullVerificationResult res)
    {
        UpdateStatusBadge(res.StatusLabel);
        var sb = new StringBuilder();
        sb.AppendLine($"Status             : {res.StatusLabel}");
        sb.AppendLine($"Manifest Valid     : {res.ManifestValid}");
        sb.AppendLine($"Exact 8 Channels   : {res.ChannelCountExactEight}");
        sb.AppendLine($"Canonical Order    : {res.CanonicalOrderMatch}");
        sb.AppendLine($"SHA-256 Match      : {res.Sha256Match}");
        sb.AppendLine($"Public Key Valid   : {res.PublicKeyValid}");
        sb.AppendLine($"Signature Valid    : {res.SignatureValid}");
        sb.AppendLine($"Manifest SHA-256   : {res.ManifestSha256Hex ?? "-"}");
        sb.AppendLine($"Key Fingerprint    : {res.PublicKeyFingerprintSha256 ?? "-"}");
        sb.AppendLine($"Keterangan         : {res.Reason}");
        VerificationDetailText.Text = sb.ToString().TrimEnd();
    }

    private void UpdateStatusBadge(string statusLabel)
    {
        StatusBadgeText.Text = statusLabel;
        if (statusLabel == VerificationStatusLabels.Valid)
        {
            StatusBadge.Background = (Brush)FindResource("SuccessBg");
            StatusBadgeText.Foreground = (Brush)FindResource("SuccessText");
        }
        else if (statusLabel == VerificationStatusLabels.Sha256Only)
        {
            StatusBadge.Background = (Brush)FindResource("WarningBg");
            StatusBadgeText.Foreground = (Brush)FindResource("WarningText");
        }
        else
        {
            StatusBadge.Background = (Brush)FindResource("ErrorBg");
            StatusBadgeText.Foreground = (Brush)FindResource("ErrorText");
        }
    }

    private void CopyPublicField(string value, string label)
    {
        string clean = (value ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(clean))
        {
            ShowWarning($"Belum ada {label} untuk disalin.");
            return;
        }
        Clipboard.SetText(clean);
        Log($"{label} disalin ke clipboard.");
    }

    private void Log(string message)
    {
        string line = $"[{DateTime.Now:HH:mm:ss}] {message}{Environment.NewLine}";
        LogTextBox.AppendText(line);
        LogTextBox.ScrollToEnd();
    }

    private void ShowWarning(string message) =>
        MessageBox.Show(this, message, "Perhatian", MessageBoxButton.OK, MessageBoxImage.Warning);

    private void ShowError(string message) =>
        MessageBox.Show(this, message, "Error", MessageBoxButton.OK, MessageBoxImage.Error);
}
