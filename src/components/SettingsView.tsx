import React, { useRef, useState } from 'react';
import { Check, Download, Moon, RotateCcw, Sun, Upload } from 'lucide-react';
import {
  MATERIAL_YOU_SEEDS,
  type BotRuntimeConfig,
  type Language,
  type MaterialYouSeedId,
  type ThemeMode,
} from '../core/designTokens';
import {
  validateBackupPayload,
  type VortexBackupPayload,
} from '../utils/vortexCore';
import { GlassButton, GlassCard, GlassToggle } from './LiquidGlass';

export interface SettingsViewProps {
  language: Language;
  themeMode: ThemeMode;
  seed: MaterialYouSeedId;
  blurScale: number;
  config: BotRuntimeConfig;
  onChangeLanguage: (lang: Language) => void;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onChangeSeed: (seed: MaterialYouSeedId) => void;
  onChangeBlurScale: (scale: number) => void;
  onUpdateConfig: (patch: Partial<BotRuntimeConfig>) => void;
  onExportBackup: () => void;
  onImportBackup: (payload: VortexBackupPayload) => void;
  onResetDefaults: () => void;
}

export function SettingsView({
  language,
  themeMode,
  seed,
  blurScale,
  config,
  onChangeLanguage,
  onChangeThemeMode,
  onChangeSeed,
  onChangeBlurScale,
  onUpdateConfig,
  onExportBackup,
  onImportBackup,
  onResetDefaults,
}: SettingsViewProps) {
  const isId = language === 'id';
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [backupStatus, setBackupStatus] = useState<{ ok: boolean; msg: string } | null>(null);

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
              ? 'Sesuaikan palet Liquid Glass × Material You ala CUYARA-Core serta konfigurasi inti Vortex.'
              : 'Customize CUYARA-Core inspired Liquid Glass × Material You palettes and core Vortex settings.'}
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

      {/* Theme & Material You Palette */}
      <GlassCard className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Tampilan & Palet Dinamis' : 'Appearance & Dynamic Palette'}
            </h3>
            <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
              {isId
                ? 'Porcelain Liquid Glass (Terang) atau Obsidian Liquid Glass (Gelap).'
                : 'Porcelain Liquid Glass (Light) or Obsidian Liquid Glass (Dark).'}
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

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {MATERIAL_YOU_SEEDS.map((opt) => {
            const active = opt.id === seed;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeSeed(opt.id)}
                className={`text-left rounded-2xl p-3 border transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--md-primary)] bg-[var(--md-secondary-container)]'
                    : 'border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] hover:bg-[var(--md-surface-container)]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className="h-7 w-7 rounded-full border border-white/40 shadow-sm"
                    style={{
                      background: `linear-gradient(135deg, ${opt.swatchHex}, ${opt.secondaryHex})`,
                    }}
                  />
                  {active && <Check className="h-4 w-4 text-[var(--md-primary)]" />}
                </div>
                <p className="mt-2.5 text-xs font-semibold text-[var(--md-on-surface)]">
                  {isId ? opt.labelId : opt.labelEn}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--md-on-surface-muted)] leading-snug">
                  {isId ? opt.descriptionId : opt.descriptionEn}
                </p>
              </button>
            );
          })}
        </div>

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

          <div className="pt-3 border-t border-[var(--md-outline-variant)] grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                {isId ? 'Mode AI Riri di Grup' : 'Riri AI Group Mode'}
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
            id="tgl-viewonce"
            label={isId ? 'Simpan View-Once Otomatis' : 'Auto Save View-Once'}
            description={isId ? 'Teruskan media sekali lihat ke DM pemilik secara otomatis.' : 'Automatically copy view-once media to owner DM.'}
            checked={config.autoSaveViewOnce}
            onChange={(val) => onUpdateConfig({ autoSaveViewOnce: val })}
          />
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
            checked={config.autoReadStatus}
            onChange={(val) => onUpdateConfig({ autoReadStatus: val })}
          />
          <GlassToggle
            id="tgl-autolike"
            label="Auto Like Status"
            checked={config.autoLikeStatus}
            onChange={(val) => onUpdateConfig({ autoLikeStatus: val })}
          />
          <GlassToggle
            id="tgl-anticall"
            label={isId ? 'Tolak Panggilan Masuk' : 'Reject Incoming Calls'}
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
            label={isId ? 'Pesan Notifikasi Start' : 'Startup Message'}
            checked={config.startupMessage}
            onChange={(val) => onUpdateConfig({ startupMessage: val })}
          />
          <GlassToggle
            id="tgl-updatenotify"
            label={isId ? 'Notifikasi Pembaruan' : 'Update Notifications'}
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
                ? 'Simpan atau muat ulang seluruh konfigurasi Vortex, daftar sudo, plugin aktif, ikatan stiker, dan tema Material You.'
                : 'Export or restore your full Vortex config, sudo list, enabled plugins, sticker bindings, and Material You theme.'}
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
    </div>
  );
}
