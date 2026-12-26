import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, AlertTriangle, Download, EyeOff, Moon, RefreshCw, RotateCcw, Save, Sparkles, Sun, Upload, Users, X } from 'lucide-react';
import {
  APP_IDENTITY,
  type BotRuntimeConfig,
  type ExperienceMode,
  type Language,
  type MaterialYouSeedId,
  type ThemeMode,
} from '../core/designTokens';
import {
  vortexApi,
  type AccountConfigDto,
  type AccountWithRuntimeDto,
  type ContactListItemDto,
  type ViewOnceStatusResponseDto,
} from '../core/apiClient';
import {
  validateBackupPayload,
  type VortexBackupPayload,
} from '../utils/vortexCore';
import { GlassButton, GlassCard, GlassToggle } from './LiquidGlass';
import { MaterialYouPalettePicker } from './MaterialYouPalettePicker';
import { GlassDropdown } from './GlassDropdown';
import { AiProviderCenterView } from './AiProviderCenterView';
import { OwnerDestinationCard } from './OwnerDestinationCard';

export interface SettingsViewProps {
  language: Language;
  themeMode: ThemeMode;
  seed: MaterialYouSeedId;
  blurScale: number;
  experienceMode: ExperienceMode;
  config: BotRuntimeConfig;
  activeAccount: AccountWithRuntimeDto | null;
  onChangeLanguage: (lang: Language) => void;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onChangeSeed: (seed: MaterialYouSeedId) => void;
  onChangeBlurScale: (scale: number) => void;
  onChangeExperienceMode: (mode: ExperienceMode) => void;
  onUpdateConfig: (patch: Partial<BotRuntimeConfig>) => void;
  onRefreshAccounts: () => void;
  onExportBackup: () => void;
  onImportBackup: (payload: VortexBackupPayload) => void;
  onResetDefaults: () => void;
}

export function SettingsView({
  language,
  themeMode,
  seed,
  blurScale,
  experienceMode,
  config,
  activeAccount,
  onChangeLanguage,
  onChangeThemeMode,
  onChangeSeed,
  onChangeBlurScale,
  onChangeExperienceMode,
  onUpdateConfig,
  onRefreshAccounts,
  onExportBackup,
  onImportBackup,
  onResetDefaults,
}: SettingsViewProps) {
  const isId = language === 'id';
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [settingsTab, setSettingsTab] = useState<'general' | 'ai'>('general');
  const [backupStatus, setBackupStatus] = useState<{ ok: boolean; msg: string } | null>(null);

  // Backend-synced View Once Automation state
  const accountId = activeAccount?.id ?? null;
  const [voStatus, setVoStatus] = useState<ViewOnceStatusResponseDto | null>(null);
  const [voNotice, setVoNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [voLoading, setVoLoading] = useState(false);
  const [voAutoSave, setVoAutoSave] = useState(false);
  const [voAutoReaction, setVoAutoReaction] = useState(true);
  const [voAnyEmoji, setVoAnyEmoji] = useState(false);
  const [voAutoReply, setVoAutoReply] = useState(true);
  const [voDestMode, setVoDestMode] = useState<AccountConfigDto['viewOnceDestinationMode']>('OWNER_DM');
  const [voCustomJid, setVoCustomJid] = useState('');
  const [voOwnerNumber, setVoOwnerNumber] = useState('');
  const [voSaveEmojis, setVoSaveEmojis] = useState('💾');
  const [ownerPickerOpen, setOwnerPickerOpen] = useState(false);
  const [ownerSearch, setOwnerSearch] = useState('');
  const [ownerContacts, setOwnerContacts] = useState<ContactListItemDto[]>([]);
  const [diagnostics, setDiagnostics] = useState<Awaited<ReturnType<typeof vortexApi.getDiagnostics>> | null>(null);
  const [updateStatus, setUpdateStatus] = useState<Awaited<ReturnType<typeof vortexApi.getUpdateStatus>> | null>(null);

  const formatDiskBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const isPlaceholderOwner = (num: string): boolean => {
    const digits = num.replace(/\D+/g, '');
    return !digits || digits === '628000000000' || digits === '6281234567890' || digits === '628123456789';
  };

  useEffect(() => {
    if (!ownerPickerOpen || !accountId) return;
    let cancelled = false;
    const t = window.setTimeout(() => {
      void vortexApi
        .listContacts(accountId, { filter: 'saved', search: ownerSearch.trim() || undefined, limit: 25 })
        .then((res) => {
          if (!cancelled) setOwnerContacts((res.items ?? res.contacts ?? []).filter((c) => Boolean(c.phoneNumber)));
        })
        .catch(() => {
          if (!cancelled) setOwnerContacts([]);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [ownerPickerOpen, ownerSearch, accountId]);

  const refreshVoStatus = useCallback(async () => {
    if (!accountId) {
      setVoStatus(null);
      setDiagnostics(null);
      return;
    }
    setVoLoading(true);
    try {
      const [data, diag, upd] = await Promise.all([
        vortexApi.getViewOnceStatus(accountId),
        vortexApi.getDiagnostics(accountId).catch(() => null),
        vortexApi.getUpdateStatus().catch(() => null),
      ]);
      setVoStatus(data);
      setDiagnostics(diag);
      setUpdateStatus(upd);
    } catch {
      setVoStatus(null);
    } finally {
      setVoLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    if (!activeAccount) {
      setVoStatus(null);
      return;
    }
    const c = activeAccount.config;
    setVoAutoSave(Boolean(c.autoSaveViewOnce));
    setVoAutoReaction(Boolean(c.viewOnceAutoReaction));
    setVoAnyEmoji(Boolean(c.viewOnceReactionAnyEmoji));
    setVoAutoReply(Boolean(c.viewOnceAutoReply));
    setVoDestMode(c.viewOnceDestinationMode ?? c.ownerDestinationMode ?? 'OWNER_DM');
    setVoCustomJid(c.viewOnceCustomJid ?? '');
    setVoOwnerNumber(c.ownerNumber ?? '');
    setVoSaveEmojis((c.saveEmojis ?? ['💾']).join(' '));
    void refreshVoStatus();
  }, [activeAccount, refreshVoStatus]);

  const handleSaveViewOnceConfig = async () => {
    if (!accountId) return;
    setVoNotice(null);
    const parsedEmojis = voSaveEmojis
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      await vortexApi.updateAccount(accountId, {
        config: {
          autoSaveViewOnce: voAutoSave,
          viewOnceAutoReaction: voAutoReaction,
          viewOnceReactionAnyEmoji: voAnyEmoji,
          viewOnceAutoReply: voAutoReply,
          viewOnceDestinationMode: voDestMode,
          viewOnceCustomJid: voCustomJid.trim(),
          ownerNumber: voOwnerNumber.trim(),
          saveEmojis: parsedEmojis.length > 0 ? parsedEmojis : ['💾'],
        },
      });
      onRefreshAccounts();
      await refreshVoStatus();
      setVoNotice({
        ok: true,
        msg: isId
          ? 'Konfigurasi View Once Automation tersimpan ke runtime.'
          : 'View Once Automation settings saved to runtime.',
      });
    } catch (err) {
      setVoNotice({
        ok: false,
        msg: err instanceof Error ? err.message : isId ? 'Gagal menyimpan konfigurasi.' : 'Failed to save settings.',
      });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 512 * 1024) {
      setBackupStatus({
        ok: false,
        msg: isId ? 'Ukuran file cadangan terlalu besar (maks. 512 KB).' : 'Backup file is too large (max 512 KB).',
      });
      return;
    }
    try {
      const text = await file.text();
      const result = validateBackupPayload(text);
      if (!result.ok) {
        setBackupStatus({ ok: false, msg: result.error });
        return;
      }
      onImportBackup(result.data);
      setBackupStatus({
        ok: true,
        msg: isId
          ? `Cadangan "${file.name}" berhasil dipulihkan.`
          : `Backup "${file.name}" restored successfully.`,
      });
    } catch {
      setBackupStatus({
        ok: false,
        msg: isId ? 'Gagal membaca file JSON cadangan.' : 'Failed to read backup JSON file.',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--md-on-surface)]">
            {isId ? 'Setelan & Tema Material You' : 'Settings & Material You Theme'}
          </h2>
          <p className="mt-1 text-sm text-[var(--md-on-surface-variant)]">
            {isId
              ? `Sesuaikan palet Liquid Glass × Material You, mode pengalaman, View Once Automation, dan konfigurasi inti ${APP_IDENTITY.appName}.`
              : `Customize Liquid Glass × Material You palettes, experience mode, View Once Automation, and core ${APP_IDENTITY.appName} settings.`}
          </p>
        </div>

        <GlassButton
          variant="danger"
          size="sm"
          icon={<RotateCcw className="h-3.5 w-3.5" />}
          onClick={onResetDefaults}
        >
          {isId ? 'Reset Bawaan' : 'Reset Defaults'}
        </GlassButton>
      </div>

      {/* Settings Section Switcher: General & AI Intelligence */}
      <div className="flex flex-wrap items-center gap-2 p-1.5 rounded-2xl bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)] w-fit">
        <button
          type="button"
          onClick={() => setSettingsTab('general')}
          className={`px-3.5 py-2 text-xs font-semibold rounded-xl cursor-pointer transition-colors ${
            settingsTab === 'general'
              ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
              : 'text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
          }`}
        >
          {isId ? 'Setelan Umum & Tema' : 'General & Theme'}
        </button>
        <button
          type="button"
          onClick={() => setSettingsTab('ai')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl cursor-pointer transition-colors ${
            settingsTab === 'ai'
              ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
              : 'text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          {isId ? 'AI Intelligence → AI Provider Center' : 'AI Intelligence → AI Provider Center'}
        </button>
      </div>

      {settingsTab === 'ai' ? (
        <AiProviderCenterView
          language={language}
          accountId={accountId}
          accountLabel={activeAccount?.label}
          onRefreshAccounts={onRefreshAccounts}
        />
      ) : (
        <>
          {/* Quick access card to AI Provider Center */}
          <GlassCard compact className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Sparkles className="h-4.5 w-4.5 text-[var(--md-primary)] shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--md-on-surface)]">
                  {isId ? 'AI Intelligence · AI Provider Center' : 'AI Intelligence · AI Provider Center'}
                </p>
                <p className="text-xs text-[var(--md-on-surface-muted)]">
                  {isId
                    ? 'Kelola banyak provider AI gratis/BYOK (Gemini, Groq, OpenRouter, Mistral, Ollama, Custom), kunci terenkripsi, dan mode Free-Only.'
                    : 'Manage free/BYOK AI providers (Gemini, Groq, OpenRouter, Mistral, Ollama, Custom), encrypted keys, and Free-Only routing.'}
                </p>
              </div>
            </div>
            <GlassButton size="sm" variant="primary" onClick={() => setSettingsTab('ai')}>
              {isId ? 'Buka AI Provider Center' : 'Open AI Provider Center'}
            </GlassButton>
          </GlassCard>

          {/* Theme, Experience Mode & Material You Palette */}
          <GlassCard className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Tampilan, Mode & Palet Dinamis' : 'Appearance, Mode & Dynamic Palette'}
            </h3>
            <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
              {isId
                ? 'Default Terang Porcelain Liquid Glass × Material You (opsional Gelap Obsidian).'
                : 'Default Light Porcelain Liquid Glass × Material You (optional Obsidian Dark).'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex p-1 rounded-xl bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)]">
              <button
                type="button"
                onClick={() => onChangeThemeMode('light')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                  themeMode === 'light'
                    ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                    : 'text-[var(--md-on-surface-variant)]'
                }`}
              >
                <Sun className="h-3.5 w-3.5" />
                {isId ? 'Terang' : 'Light'}
              </button>
              <button
                type="button"
                onClick={() => onChangeThemeMode('dark')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                  themeMode === 'dark'
                    ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                    : 'text-[var(--md-on-surface-variant)]'
                }`}
              >
                <Moon className="h-3.5 w-3.5" />
                {isId ? 'Gelap' : 'Dark'}
              </button>
            </div>

            <div className="inline-flex p-1 rounded-xl bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)]">
              {(['BEGINNER', 'TECHNICAL'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChangeExperienceMode(m)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                    experienceMode === m
                      ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                      : 'text-[var(--md-on-surface-variant)]'
                  }`}
                >
                  {m === 'BEGINNER' ? (isId ? 'Pemula' : 'Beginner') : isId ? 'Teknis' : 'Technical'}
                </button>
              ))}
            </div>

            <div className="inline-flex p-1 rounded-xl bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)]">
              {(['id', 'en'] as const).map((lng) => (
                <button
                  key={lng}
                  type="button"
                  onClick={() => onChangeLanguage(lng)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer uppercase ${
                    language === lng
                      ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                      : 'text-[var(--md-on-surface-variant)]'
                  }`}
                >
                  {lng}
                </button>
              ))}
            </div>
          </div>
        </div>

        <MaterialYouPalettePicker
          language={language}
          seed={seed}
          onChangeSeed={onChangeSeed}
          themeMode={themeMode}
          onChangeThemeMode={onChangeThemeMode}
        />

        <div>
          <div className="flex justify-between text-xs mb-1">
            <label htmlFor="glass-blur-slider" className="text-[var(--md-on-surface-variant)]">
              {isId ? 'Intensitas Blur Liquid Glass' : 'Liquid Glass Blur Intensity'}
            </label>
            <span className="font-mono tabular-nums text-[var(--md-on-surface)]">
              {Math.round(blurScale * 100)}%
            </span>
          </div>
          <input
            id="glass-blur-slider"
            type="range"
            min={0.5}
            max={1.4}
            step={0.1}
            value={blurScale}
            onChange={(e) => onChangeBlurScale(Number(e.target.value))}
            className="w-full accent-[var(--md-primary)]"
          />
        </div>
      </GlassCard>

      {/* Shared Owner Destination Resolver (Anti-Delete, Anti-Edit, Startup, View Once) */}
      <OwnerDestinationCard
        accountId={accountId}
        language={language}
        onSaved={() => {
          onRefreshAccounts();
          void refreshVoStatus();
        }}
      />

      {/* View Once Automation (Real Backend-Synced) */}
      <GlassCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <EyeOff className="h-4.5 w-4.5 text-[var(--md-primary)]" />
            <div>
              <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
                {isId ? 'View Once Automation & Pengiriman' : 'View Once Automation & Delivery'}
              </h3>
              <p className="text-xs text-[var(--md-on-surface-muted)]">
                {isId
                  ? 'Mengatur tujuan eksplisit untuk .save, .vv me, pemicu reaksi emoji, serta pemicu balasan 1 karakter.'
                  : 'Explicit destination routing for .save, .vv me, reaction trigger, and single-character reply trigger.'}
              </p>
            </div>
          </div>
          {accountId && (
            <div className="flex items-center gap-2">
              <GlassButton
                size="sm"
                variant="ghost"
                icon={<RefreshCw className={`h-3.5 w-3.5 ${voLoading ? 'animate-spin' : ''}`} />}
                onClick={() => void refreshVoStatus()}
                disabled={voLoading}
              >
                {isId ? 'Cek Status' : 'Check Status'}
              </GlassButton>
              <GlassButton
                size="sm"
                icon={<Save className="h-3.5 w-3.5" />}
                onClick={() => void handleSaveViewOnceConfig()}
              >
                {isId ? 'Simpan View Once' : 'Save View Once'}
              </GlassButton>
            </div>
          )}
        </div>

        {!accountId ? (
          <p className="text-sm text-[var(--md-on-surface-muted)]">
            {isId
              ? 'Pilih atau buat akun WhatsApp untuk mengatur View Once Automation.'
              : 'Select or create a WhatsApp account to configure View Once Automation.'}
          </p>
        ) : (
          <div className="space-y-4 pt-2 border-t border-[var(--md-outline-variant)]">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-1">
                <GlassToggle
                  id="tgl-vo-autosave"
                  label={isId ? 'Auto-Save View Once' : 'Auto-Save View Once'}
                  description={isId ? 'Otomatis unduh dan teruskan media sekali lihat ke tujuan yang dipilih.' : 'Automatically download and forward view-once media to the resolved target.'}
                  checked={voAutoSave}
                  onChange={setVoAutoSave}
                />
                <GlassToggle
                  id="tgl-vo-reaction"
                  label={isId ? 'Pemicu Reaksi Emoji (View Once Saja)' : 'Emoji Reaction Trigger (View Once Only)'}
                  description={isId ? 'Bereaksi pada pesan View Once akan menyimpan & meneruskannya ke tujuan.' : 'Reacting to a genuine View Once message saves & forwards it.'}
                  checked={voAutoReaction}
                  onChange={setVoAutoReaction}
                />
                <GlassToggle
                  id="tgl-vo-any-emoji"
                  label={isId ? 'Terima Semua Emoji Reaksi' : 'Accept Any Reaction Emoji'}
                  description={isId ? 'Jika mati, hanya emoji pada daftar Save Emojis yang memicu penyimpanan.' : 'When off, only emojis in Save Emojis trigger saving.'}
                  checked={voAnyEmoji}
                  onChange={setVoAnyEmoji}
                />
                <GlassToggle
                  id="tgl-vo-reply"
                  label={isId ? 'Pemicu Balasan 1 Karakter (View Once Saja)' : 'Single-Char Reply Trigger (View Once Only)'}
                  description={isId ? 'Owner/Sudo cukup membalas pesan View Once dengan 1 karakter (mis. "." atau emoji).' : 'Owner/Sudo replies to a View Once message with 1 grapheme to trigger save.'}
                  checked={voAutoReply}
                  onChange={setVoAutoReply}
                />
              </div>

              <div className="space-y-3">
                <GlassDropdown
                  label={isId ? 'Mode Tujuan Pengiriman' : 'Destination Mode'}
                  value={voDestMode}
                  onChange={setVoDestMode}
                  options={[
                    { value: 'SELF_CHAT', label: isId ? 'Self-Chat (Akun Bot Sendiri)' : 'Self-Chat (Bot Account)' },
                    { value: 'OWNER_DM', label: isId ? 'DM Pemilik (Owner Number)' : 'Owner DM (Explicit Number)' },
                    { value: 'CUSTOM_JID', label: isId ? 'JID Kustom' : 'Custom JID' },
                  ]}
                />

                {voDestMode === 'OWNER_DM' && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="vo-owner-num" className="block text-xs text-[var(--md-on-surface-variant)]">
                        {isId ? 'Nomor Pemilik (Format Biasa / Internasional)' : 'Owner Number (Local or International)'}
                      </label>
                      <button
                        type="button"
                        onClick={() => setOwnerPickerOpen((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--md-primary)] hover:underline cursor-pointer"
                      >
                        <Users className="h-3 w-3" />
                        <span>{isId ? 'Pilih dari Kontak' : 'Pick Contact'}</span>
                      </button>
                    </div>
                    <input
                      id="vo-owner-num"
                      type="tel"
                      value={voOwnerNumber}
                      onChange={(e) => setVoOwnerNumber(e.target.value)}
                      placeholder="08xxxxxxxxxx / 628xxxxxxxxxx"
                      className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
                    />
                    {isPlaceholderOwner(voOwnerNumber) && (
                      <p className="flex items-start gap-1.5 text-[11px] text-[var(--lg-warning-text)]">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>
                          {isId
                            ? 'Nomor pemilik masih placeholder/kosong. Notifikasi privat (Anti-Delete/Edit/Startup) tidak akan dikirim ke nomor ini sampai Anda mengisi nomor pemilik yang sah.'
                            : 'Owner number is still a placeholder or empty. Private notifications will not be sent here until a valid owner number is saved.'}
                        </span>
                      </p>
                    )}
                    {ownerPickerOpen && (
                      <div className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-2.5 space-y-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="search"
                            value={ownerSearch}
                            onChange={(e) => setOwnerSearch(e.target.value)}
                            placeholder={isId ? 'Cari nama atau nomor kontak…' : 'Search contact name or number…'}
                            className="flex-1 h-8 px-2.5 rounded-lg border border-[var(--md-outline-variant)] bg-[var(--md-surface)] text-xs text-[var(--md-on-surface)]"
                          />
                          <button
                            type="button"
                            onClick={() => setOwnerPickerOpen(false)}
                            className="p-1 text-[var(--md-on-surface-muted)] hover:text-[var(--md-on-surface)] cursor-pointer"
                            aria-label={isId ? 'Tutup pemilih kontak' : 'Close contact picker'}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="max-h-40 overflow-y-auto divide-y divide-[var(--md-outline-variant)]">
                          {ownerContacts.length === 0 ? (
                            <p className="py-2 text-[11px] text-[var(--md-on-surface-muted)]">
                              {isId ? 'Tidak ada kontak tersimpan yang cocok.' : 'No matching saved contacts.'}
                            </p>
                          ) : (
                            ownerContacts.map((c) => (
                              <button
                                key={c.jid}
                                type="button"
                                onClick={() => {
                                  if (c.phoneNumber) {
                                    setVoOwnerNumber(c.phoneNumber);
                                    setOwnerPickerOpen(false);
                                  }
                                }}
                                className="w-full py-1.5 px-1.5 text-left hover:bg-[var(--md-surface-container)] rounded-lg cursor-pointer"
                              >
                                <p className="text-xs font-medium text-[var(--md-on-surface)] truncate">
                                  {c.displayLabel || c.name || c.phoneNumber}
                                </p>
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {voDestMode === 'CUSTOM_JID' && (
                  <div>
                    <label htmlFor="vo-custom-jid" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                      {isId ? 'JID Tujuan Kustom' : 'Custom Destination JID'}
                    </label>
                    <input
                      id="vo-custom-jid"
                      type="text"
                      value={voCustomJid}
                      onChange={(e) => setVoCustomJid(e.target.value)}
                      placeholder="628xxxxxxxxxx@s.whatsapp.net"
                      className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
                    />
                  </div>
                )}

                {!voAnyEmoji && (
                  <div>
                    <label htmlFor="vo-save-emojis" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                      {isId ? 'Daftar Save Emojis (pisahkan spasi)' : 'Save Emojis (space-separated)'}
                    </label>
                    <input
                      id="vo-save-emojis"
                      type="text"
                      value={voSaveEmojis}
                      onChange={(e) => setVoSaveEmojis(e.target.value)}
                      className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                    />
                  </div>
                )}

                {voStatus && (
                  <div className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-3 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-[var(--md-on-surface)]">
                        {isId ? 'Tujuan Terverifikasi:' : 'Resolved Destination:'}{' '}
                        <span className="font-mono text-[var(--md-primary)]">
                          {voStatus.destination.jid ?? (isId ? 'Belum siap' : 'Unresolved')}
                        </span>
                      </p>
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold font-mono border ${
                          voStatus.destination.status === 'BLOCKED_CONFIG' || !voStatus.destination.jid
                            ? 'bg-[color-mix(in_srgb,var(--lg-warning)_14%,transparent)] text-[var(--lg-warning-text)] border-[color-mix(in_srgb,var(--lg-warning)_32%,transparent)]'
                            : 'bg-[color-mix(in_srgb,var(--lg-success)_14%,transparent)] text-[var(--lg-success-text)] border-[color-mix(in_srgb,var(--lg-success)_32%,transparent)]'
                        }`}
                      >
                        {voStatus.destination.status === 'BLOCKED_CONFIG' || !voStatus.destination.jid
                          ? 'BLOCKED_CONFIG'
                          : 'READY'}
                      </span>
                    </div>
                    {voStatus.destination.error && (
                      <p className="text-[var(--lg-warning-text)]">{voStatus.destination.error}</p>
                    )}
                    <p className="text-[var(--md-on-surface-muted)] font-mono tabular-nums">
                      Mode: {voStatus.destination.mode} · Read Receipts: {voStatus.config.readReceiptPolicy} · Downloads: {voStatus.downloadStates.length} · Deliveries: {voStatus.deliveryStates.length}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {voNotice && (
              <p
                role={voNotice.ok ? 'status' : 'alert'}
                className={`text-xs font-medium ${
                  voNotice.ok ? 'text-[var(--lg-success-text)]' : 'text-[var(--lg-error-text)]'
                }`}
              >
                {voNotice.msg}
              </p>
            )}

            {experienceMode === 'TECHNICAL' && voStatus && voStatus.deliveryStates.length > 0 && (
              <div className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-3 space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--md-on-surface-muted)]">
                  {isId ? 'Riwayat Pengiriman View Once Terbaru' : 'Recent View Once Delivery States'}
                </p>
                <div className="space-y-1 max-h-40 overflow-y-auto">
                  {voStatus.deliveryStates.slice(0, 8).map((d) => (
                    <p key={`${d.id}-${d.updatedAt}`} className="text-[11px] font-mono text-[var(--md-on-surface-variant)] truncate">
                      {d.status} · {d.trigger} · {d.targetJid ?? '—'} · msgId={d.messageId ?? '—'}{d.error ? ` · err=${d.error}` : ''}
                    </p>
                  ))}
                </div>
              </div>
            )}
            {diagnostics && (
              <div className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--md-on-surface-muted)]">
                  <Activity className="h-3.5 w-3.5 text-[var(--md-primary)]" />
                  <span>{isId ? 'Diagnostik Sesi & Identitas (Data Aktual)' : 'Session & Identity Diagnostics (Live)'}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="rounded-lg bg-[var(--md-surface)] p-2 border border-[var(--md-outline-variant)]">
                    <p className="text-[10px] text-[var(--md-on-surface-muted)]">{isId ? 'LID Terpetakan' : 'LID Resolved'}</p>
                    <p className="font-semibold tabular-nums text-[var(--md-on-surface)]">
                      {diagnostics.conversations.lidResolved}/{diagnostics.conversations.lidChats}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[var(--md-surface)] p-2 border border-[var(--md-outline-variant)]">
                    <p className="text-[10px] text-[var(--md-on-surface-muted)]">{isId ? 'Kontak Tersimpan' : 'Saved Contacts'}</p>
                    <p className="font-semibold tabular-nums text-[var(--md-on-surface)]">
                      {diagnostics.contacts.saved}/{diagnostics.contacts.total}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[var(--md-surface)] p-2 border border-[var(--md-outline-variant)]">
                    <p className="text-[10px] text-[var(--md-on-surface-muted)]">{isId ? 'Cache Avatar Disk' : 'Avatar Disk Cache'}</p>
                    <p className="font-semibold tabular-nums text-[var(--md-on-surface)]">
                      {diagnostics.storage.avatarDiskCount} ({formatDiskBytes(diagnostics.storage.avatarDiskBytes)})
                    </p>
                    <p className="text-[10px] text-[var(--md-on-surface-muted)] tabular-nums">
                      {diagnostics.avatars.available}/{diagnostics.avatars.total} {isId ? 'tersedia' : 'available'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[var(--md-surface)] p-2 border border-[var(--md-outline-variant)]">
                    <p className="text-[10px] text-[var(--md-on-surface-muted)]">{isId ? 'Status AI Opsional' : 'Optional AI'}</p>
                    <p className={`font-semibold ${diagnostics.ai.available ? 'text-[var(--lg-success-text)]' : 'text-[var(--md-on-surface-muted)]'}`}>
                      {diagnostics.ai.available
                        ? isId
                          ? `Aktif (${diagnostics.ai.provider})`
                          : `Available (${diagnostics.ai.provider})`
                        : isId
                          ? 'Nonaktif (opsional)'
                          : 'Unavailable (optional)'}
                    </p>
                  </div>
                </div>
                {updateStatus && (
                  <div className="rounded-lg bg-[var(--md-surface)] p-2.5 border border-[var(--md-outline-variant)] text-[11px] flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-[var(--md-on-surface)]">
                        {isId ? 'Pembaruan Resmi:' : 'Official Updates:'}{' '}
                        <span className="font-mono">v{updateStatus.app.currentVersion}</span>
                        {' · '}
                        {updateStatus.app.status === 'update_available' && updateStatus.app.latestVersion
                          ? isId
                            ? `Tersedia v${updateStatus.app.latestVersion}`
                            : `Available v${updateStatus.app.latestVersion}`
                          : updateStatus.app.status === 'up_to_date'
                            ? isId
                              ? 'Terbaru'
                              : 'Up to date'
                            : updateStatus.app.status === 'check_failed'
                              ? isId
                                ? 'Pemeriksaan gagal'
                                : 'Check failed'
                              : isId
                                ? 'Sumber rilis belum dikonfigurasi'
                                : 'Release source unconfigured'}
                      </p>
                      <p className="text-[10px] text-[var(--md-on-surface-muted)]">
                        {isId
                          ? `Plugin terbundel lokal: ${updateStatus.plugins.bundledCount} plugin / ${updateStatus.plugins.commandCount} perintah (tanpa unduhan otomatis).`
                          : `Bundled local plugins: ${updateStatus.plugins.bundledCount} plugins / ${updateStatus.plugins.commandCount} commands (no auto-download).`}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </GlassCard>

      {/* Core Identity & Privacy Toggles */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard className="space-y-4">
          <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Identitas Bot & Runtime' : 'Bot Identity & Runtime'}
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="cfg-bot-name" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                {isId ? 'Nama Bot' : 'Bot Name'}
              </label>
              <input
                id="cfg-bot-name"
                type="text"
                value={config.botName}
                onChange={(e) => onUpdateConfig({ botName: e.target.value })}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
              />
            </div>
            <div>
              <label htmlFor="cfg-ai-name" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                {isId ? 'Nama Asisten AI' : 'AI Assistant Name'}
              </label>
              <input
                id="cfg-ai-name"
                type="text"
                value={config.aiName}
                onChange={(e) => onUpdateConfig({ aiName: e.target.value })}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
              />
            </div>
            <div>
              <label htmlFor="cfg-prefix" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                {isId ? 'Prefix Perintah' : 'Command Prefix'}
              </label>
              <select
                id="cfg-prefix"
                value={config.prefix}
                onChange={(e) => onUpdateConfig({ prefix: e.target.value })}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
              >
                <option value=".">.</option>
                <option value="!">!</option>
                <option value="#">#</option>
                <option value="/">/</option>
              </select>
            </div>
            <div>
              <label htmlFor="cfg-tz" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                {isId ? 'Zona Waktu' : 'Timezone'}
              </label>
              <input
                id="cfg-tz"
                type="text"
                value={config.timezone}
                onChange={(e) => onUpdateConfig({ timezone: e.target.value })}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
              />
            </div>
            <div>
              <label htmlFor="cfg-pack" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                Sticker Pack
              </label>
              <input
                id="cfg-pack"
                type="text"
                value={config.stickerPack}
                onChange={(e) => onUpdateConfig({ stickerPack: e.target.value })}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
              />
            </div>
            <div>
              <label htmlFor="cfg-author" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                Sticker Author
              </label>
              <input
                id="cfg-author"
                type="text"
                value={config.stickerAuthor}
                onChange={(e) => onUpdateConfig({ stickerAuthor: e.target.value })}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
              />
            </div>
            <div>
              <label htmlFor="cfg-owner-name" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                {isId ? 'Nama Pemilik' : 'Owner Name'}
              </label>
              <input
                id="cfg-owner-name"
                type="text"
                value={config.ownerName}
                onChange={(e) => onUpdateConfig({ ownerName: e.target.value })}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
              />
            </div>
            <div>
              <label htmlFor="cfg-tts-lang" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                {isId ? 'Bahasa TTS' : 'TTS Language'}
              </label>
              <select
                id="cfg-tts-lang"
                value={config.ttsLang}
                onChange={(e) => onUpdateConfig({ ttsLang: e.target.value })}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
              >
                <option value="id">id (Indonesian)</option>
                <option value="en">en (English)</option>
                <option value="ja">ja (Japanese)</option>
              </select>
            </div>
            <div>
              <label htmlFor="cfg-max-mb" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                {isId ? 'Batas Media (MB)' : 'Media Limit (MB)'}
              </label>
              <input
                id="cfg-max-mb"
                type="number"
                min={5}
                max={250}
                value={config.maxMb}
                onChange={(e) =>
                  onUpdateConfig({ maxMb: Math.max(5, Math.min(250, Number(e.target.value) || 60)) })
                }
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono tabular-nums text-[var(--md-on-surface)]"
              />
            </div>
            <div>
              <label htmlFor="cfg-warn-limit" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                {isId ? 'Batas Peringatan Grup' : 'Group Warn Limit'}
              </label>
              <input
                id="cfg-warn-limit"
                type="number"
                min={1}
                max={20}
                value={config.warnLimit}
                onChange={(e) =>
                  onUpdateConfig({ warnLimit: Math.max(1, Math.min(20, Number(e.target.value) || 3)) })
                }
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono tabular-nums text-[var(--md-on-surface)]"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--md-outline-variant)] grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <p className="text-xs font-medium text-[var(--md-on-surface-variant)] mb-1.5">
                {isId ? 'Mode Akses Bot' : 'Bot Access Mode'}
              </p>
              <div
                className="inline-flex w-full p-1 rounded-xl bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)]"
                role="group"
                aria-label={isId ? 'Mode akses bot' : 'Bot access mode'}
              >
                {(['private', 'public'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onUpdateConfig({ mode: m })}
                    className={`flex-1 px-2 py-1.5 text-xs font-medium rounded-lg capitalize transition-colors cursor-pointer ${
                      config.mode === m
                        ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                        : 'text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-[var(--md-on-surface-variant)] mb-1.5">
                {isId ? 'Mode Anti-Hapus Pesan' : 'Anti-Delete Mode'}
              </p>
              <div
                className="inline-flex w-full p-1 rounded-xl bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)]"
                role="group"
                aria-label={isId ? 'Mode anti-hapus pesan' : 'Anti-delete mode'}
              >
                {(['off', 'private', 'chat'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onUpdateConfig({ antiDeleteMode: m })}
                    className={`flex-1 px-2 py-1.5 text-xs font-medium rounded-lg capitalize transition-colors cursor-pointer ${
                      config.antiDeleteMode === m
                        ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                        : 'text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-[var(--md-on-surface-variant)] mb-1.5">
                {isId ? 'Mode AI di Grup' : 'AI Group Mode'}
              </p>
              <div
                className="inline-flex w-full p-1 rounded-xl bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)]"
                role="group"
                aria-label={isId ? 'Mode AI di grup' : 'AI group mode'}
              >
                {(['off', 'private', 'group'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onUpdateConfig({ aiGroupMode: m })}
                    className={`flex-1 px-2 py-1.5 text-xs font-medium rounded-lg capitalize transition-colors cursor-pointer ${
                      config.aiGroupMode === m
                        ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                        : 'text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </GlassCard>

        <GlassCard>
          <h3 className="text-base font-semibold text-[var(--md-on-surface)] mb-2">
            {isId ? 'Otomatisasi & Privasi' : 'Automation & Privacy'}
          </h3>
          <GlassToggle
            id="tgl-antiedit"
            label={isId ? 'Anti-Edit Pesan' : 'Anti-Edit Messages'}
            description={isId ? 'Kirim versi sebelum dan sesudah suntingan ke DM.' : 'Forward before/after snapshots of edited messages.'}
            checked={config.antiEditEnabled}
            onChange={(val) => onUpdateConfig({ antiEditEnabled: val })}
          />
          <GlassToggle
            id="tgl-autoread"
            label="Auto Read Status"
            description={isId ? 'Default nonaktif — terpisah dari tanda terima baca pesan.' : 'Default OFF — separate from chat read receipts.'}
            checked={config.autoReadStatus}
            onChange={(val) => onUpdateConfig({ autoReadStatus: val })}
          />
          <GlassToggle
            id="tgl-autolike"
            label="Auto Like Status"
            description={isId ? 'Default nonaktif.' : 'Default OFF.'}
            checked={config.autoLikeStatus}
            onChange={(val) => onUpdateConfig({ autoLikeStatus: val })}
          />
          <GlassToggle
            id="tgl-autodlstatus"
            label="Auto Download Status"
            description={isId ? 'Default aktif — menyimpan media status dan meneruskan ke WhatsApp pribadi Owner.' : 'Default ON — archives accessible status media and forwards to Owner WhatsApp.'}
            checked={config.autoDownloadStatus ?? true}
            onChange={(val) => onUpdateConfig({ autoDownloadStatus: val })}
          />
          <GlassToggle
            id="tgl-autoforward"
            label="Auto Forward Private Chat"
            description={isId ? 'Default aktif untuk akun baru — meneruskan chat pribadi masuk & media ke Owner.' : 'Default ON for new accounts — forwards incoming private messages & media to Owner.'}
            checked={config.autoForwardEnabled ?? true}
            onChange={(val) => onUpdateConfig({ autoForwardEnabled: val })}
          />
          <GlassToggle
            id="tgl-autosynccontacts"
            label={isId ? 'Auto Sinkron Kontak' : 'Auto Sync Contacts'}
            description={isId ? 'Default aktif — menyinkronkan nama & profil kontak dari WhatsApp.' : 'Default ON — syncs WhatsApp contact names & profiles.'}
            checked={config.autoSyncContacts ?? true}
            onChange={(val) => onUpdateConfig({ autoSyncContacts: val })}
          />
          <GlassToggle
            id="tgl-anticall"
            label={isId ? 'Tolak Panggilan Masuk (Anti Call)' : 'Reject Incoming Calls'}
            description={isId ? 'Default nonaktif.' : 'Default OFF.'}
            checked={config.antiCallEnabled}
            onChange={(val) => onUpdateConfig({ antiCallEnabled: val })}
          />
          <GlassToggle
            id="tgl-reactions"
            label={isId ? 'Reaksi Emoji pada Perintah' : 'Emoji Reactions on Commands'}
            checked={config.reactionCommands}
            onChange={(val) => onUpdateConfig({ reactionCommands: val })}
          />
          <GlassToggle
            id="tgl-startup"
            label={isId ? 'Notifikasi Saat Bot Dimulai' : 'Startup Notification'}
            description={isId ? 'Default aktif — mengirim pemberitahuan saat koneksi aktif.' : 'Default ON — notifies once when connected.'}
            checked={config.startupMessage}
            onChange={(val) => onUpdateConfig({ startupMessage: val })}
          />
          <GlassToggle
            id="tgl-updatenotify"
            label={isId ? 'Notifikasi Pembaruan Aplikasi' : 'Update Notifications'}
            description={isId ? 'Default aktif.' : 'Default ON.'}
            checked={config.updateNotify}
            onChange={(val) => onUpdateConfig({ updateNotify: val })}
          />
        </GlassCard>
      </div>

      {/* Backup & Restore JSON */}
      <GlassCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Cadangkan & Pulihkan Konfigurasi (JSON)' : 'Backup & Restore Config (JSON)'}
            </h3>
            <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
              {isId
                ? `Simpan atau muat ulang konfigurasi ${APP_IDENTITY.appName}, daftar sudo, plugin aktif, ikatan stiker, dan tema Material You.`
                : `Export or restore your full ${APP_IDENTITY.appName} config, sudo list, enabled plugins, sticker bindings, and Material You theme.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <GlassButton
              size="sm"
              variant="primary"
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={onExportBackup}
            >
              {isId ? 'Ekspor Backup JSON' : 'Export JSON Backup'}
            </GlassButton>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportFile}
              className="hidden"
              aria-label={isId ? 'Pilih file backup JSON' : 'Choose JSON backup file'}
            />
            <GlassButton
              size="sm"
              variant="secondary"
              icon={<Upload className="h-3.5 w-3.5" />}
              onClick={() => fileInputRef.current?.click()}
            >
              {isId ? 'Impor Backup JSON' : 'Import JSON Backup'}
            </GlassButton>
          </div>
        </div>

        {backupStatus && (
          <p
            role={backupStatus.ok ? 'status' : 'alert'}
            className={`text-xs font-medium ${
              backupStatus.ok ? 'text-[var(--lg-success-text)]' : 'text-[var(--lg-error-text)]'
            }`}
          >
            {backupStatus.msg}
          </p>
        )}
      </GlassCard>
        </>
      )}
    </div>
  );
}
