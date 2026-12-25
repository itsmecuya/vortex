import React, { useMemo, useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import type {
  BotRuntimeConfig,
  Language,
  StickerCommandBinding,
} from '../core/designTokens';
import type { RealPluginSummaryDto } from '../core/apiClient';
import {
  PLUGIN_CATEGORIES,
  VORTEX_PLUGINS,
  type PluginCategory,
} from '../core/vortexCatalog';
import { filterVortexPlugins, normalizePhoneNumber } from '../utils/vortexCore';
import { GlassButton, GlassCard } from './LiquidGlass';

export interface PluginsViewProps {
  language: Language;
  config: BotRuntimeConfig;
  enabledPlugins: Record<string, boolean>;
  stickerBinds: StickerCommandBinding[];
  realPlugins?: RealPluginSummaryDto[];
  onTogglePlugin: (pluginId: string) => void;
  onUpdateConfig: (patch: Partial<BotRuntimeConfig>) => void;
  onAddStickerBind: (label: string, command: string) => void;
  onRemoveStickerBind: (id: string) => void;
}

export function PluginsView({
  language,
  config,
  enabledPlugins,
  stickerBinds,
  realPlugins = [],
  onTogglePlugin,
  onUpdateConfig,
  onAddStickerBind,
  onRemoveStickerBind,
}: PluginsViewProps) {
  const isId = language === 'id';
  const [category, setCategory] = useState<'All' | PluginCategory>('All');
  const [query, setQuery] = useState('');
  const [sudoInput, setSudoInput] = useState('');
  const [bindLabel, setBindLabel] = useState('');
  const [bindCmd, setBindCmd] = useState('');

  const filtered = useMemo(
    () => filterVortexPlugins(VORTEX_PLUGINS, category, query),
    [category, query]
  );

  const handleAddSudo = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = normalizePhoneNumber(sudoInput);
    if (digits.length < 9 || config.sudoNumbers.includes(digits)) return;
    onUpdateConfig({ sudoNumbers: [...config.sudoNumbers, digits] });
    setSudoInput('');
  };

  const handleAddBind = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bindLabel.trim() || !bindCmd.trim()) return;
    onAddStickerBind(bindLabel.trim(), bindCmd.trim());
    setBindLabel('');
    setBindCmd('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--md-on-surface)]">
            {isId ? 'Plugin & Perintah WA AGENT' : 'WA AGENT Plugins & Commands'}
          </h2>
          <p className="mt-1 text-sm text-[var(--md-on-surface-variant)]">
            {isId
              ? 'Daftar modul plugin dengan isolasi error, verifikasi integritas SHA-256, kontrol mode, sudo, dan .setcmd.'
              : 'Error-isolated plugin modules with SHA-256 integrity digests, mode, sudo, and .setcmd controls.'}
          </p>
        </div>

        {/* Mode Segmented Toggle */}
        <div
          className="inline-flex items-center p-1 rounded-xl bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)]"
          role="group"
          aria-label={isId ? 'Mode akses bot' : 'Bot access mode'}
        >
          {(['private', 'public'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onUpdateConfig({ mode: m })}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                config.mode === m
                  ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                  : 'text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
              }`}
            >
              {m === 'private' ? (isId ? 'Privat (Owner)' : 'Private (Owner)') : (isId ? 'Publik' : 'Public')}
            </button>
          ))}
        </div>
      </div>

      {/* Search + Category Filter Bar */}
      <GlassCard compact className="space-y-3">
        <div className="relative">
          <Search
            className="h-4 w-4 text-[var(--md-on-surface-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="plugin-search-input" className="sr-only">
            {isId ? 'Cari plugin atau perintah WA AGENT' : 'Search WA AGENT plugins or commands'}
          </label>
          <input
            id="plugin-search-input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isId ? 'Cari plugin atau perintah (mis. .play, sticker, antidelete)…' : 'Search plugins or commands (e.g. .play, sticker, antidelete)…'
            }
            className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] pl-10 pr-4 py-2 text-sm text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {PLUGIN_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                category === cat
                  ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                  : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)] hover:bg-[var(--md-secondary-container)] hover:text-[var(--md-on-surface)]'
              }`}
            >
              {cat === 'All' ? (isId ? 'Semua' : 'All') : cat}
            </button>
          ))}
        </div>
      </GlassCard>

      {/* Plugin List */}
      {filtered.length === 0 ? (
        <GlassCard className="text-center py-10">
          <p className="text-sm font-medium text-[var(--md-on-surface)]">
            {isId ? 'Tidak ada plugin yang cocok dengan pencarian Anda.' : 'No plugins match your search.'}
          </p>
          <GlassButton size="sm" className="mt-3" onClick={() => { setQuery(''); setCategory('All'); }}>
            {isId ? 'Reset Filter' : 'Reset Filter'}
          </GlassButton>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((plugin) => {
            const isOn = enabledPlugins[plugin.id] ?? plugin.enabledByDefault;
            return (
              <GlassCard key={plugin.id} compact className="flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-[var(--md-on-surface-muted)]">
                        {plugin.category} · {plugin.permission} · {plugin.file}
                      </p>
                      <h3 className="mt-1 text-base font-semibold text-[var(--md-on-surface)]">
                        {isId ? plugin.titleId : plugin.titleEn}
                      </h3>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isOn}
                      aria-label={`${isId ? 'Aktifkan' : 'Toggle'} ${isId ? plugin.titleId : plugin.titleEn}`}
                      onClick={() => onTogglePlugin(plugin.id)}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)] ${
                        isOn
                          ? 'bg-[var(--md-primary)] border-transparent'
                          : 'bg-[var(--md-surface-container-high)] border-[var(--lg-glass-border-strong)]'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-150 ${
                          isOn ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  <p className="mt-2 text-xs text-[var(--md-on-surface-variant)] leading-relaxed">
                    {isId ? plugin.summaryId : plugin.summaryEn}
                  </p>

                  <div className="mt-3 pt-3 border-t border-[var(--md-outline-variant)] space-y-1.5">
                    {plugin.commands.slice(0, 4).map((cmd) => (
                      <div
                        key={cmd.name}
                        className="flex items-baseline justify-between gap-2 text-xs"
                      >
                        <code className="font-mono font-medium text-[var(--md-primary)] shrink-0">
                          {config.prefix}
                          {cmd.name}
                        </code>
                        <span className="text-[var(--md-on-surface-muted)] truncate text-right">
                          {isId ? cmd.descId : cmd.descEn}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <p className="text-[11px] font-mono text-[var(--md-on-surface-muted)]">
                  {isId ? 'Dependensi:' : 'Requires:'} {plugin.requires.join(' · ')}
                  {(() => {
                    const live = realPlugins.find((rp) => rp.id === plugin.id);
                    return live?.sha256 ? ` · sha256:${live.sha256}` : '';
                  })()}
                </p>
              </GlassCard>
            );
          })}
        </div>
      )}

      {/* Sudo Users & Sticker Command Bindings */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard>
          <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Daftar Pengguna Sudo (.addsudo)' : 'Sudo Users (.addsudo)'}
          </h3>
          <form onSubmit={handleAddSudo} className="mt-3 flex gap-2">
            <label htmlFor="sudo-number-input" className="sr-only">
              {isId ? 'Nomor telepon sudo' : 'Sudo phone number'}
            </label>
            <input
              id="sudo-number-input"
              type="tel"
              value={sudoInput}
              onChange={(e) => setSudoInput(e.target.value)}
              placeholder="6289876543210"
              className="flex-1 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
            />
            <GlassButton type="submit" icon={<Plus className="h-4 w-4" />}>
              {isId ? 'Tambah' : 'Add'}
            </GlassButton>
          </form>

          <div className="mt-3 divide-y divide-[var(--md-outline-variant)]">
            {config.sudoNumbers.map((num) => (
              <div key={num} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                <span className="font-mono text-[var(--md-on-surface)]">+{num}</span>
                <button
                  type="button"
                  aria-label={`Remove sudo ${num}`}
                  onClick={() =>
                    onUpdateConfig({ sudoNumbers: config.sudoNumbers.filter((n) => n !== num) })
                  }
                  className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:text-[var(--lg-error-text)] hover:bg-[#E11D48]/10 transition-colors cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </GlassCard>

        <GlassCard>
          <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Ikatan Perintah Stiker (.setcmd)' : 'Sticker Command Bindings (.setcmd)'}
          </h3>
          <form onSubmit={handleAddBind} className="mt-3 grid grid-cols-1 sm:grid-cols-5 gap-2">
            <input
              type="text"
              value={bindLabel}
              onChange={(e) => setBindLabel(e.target.value)}
              placeholder={isId ? 'Label stiker' : 'Sticker label'}
              className="sm:col-span-2 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
            />
            <input
              type="text"
              value={bindCmd}
              onChange={(e) => setBindCmd(e.target.value)}
              placeholder="vv me"
              className="sm:col-span-2 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
            />
            <GlassButton type="submit" icon={<Plus className="h-4 w-4" />}>
              {isId ? 'Ikat' : 'Bind'}
            </GlassButton>
          </form>

          <div className="mt-3 divide-y divide-[var(--md-outline-variant)]">
            {stickerBinds.map((bind) => (
              <div key={bind.id} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-[var(--md-on-surface)] truncate">{bind.label}</p>
                  <p className="text-xs font-mono text-[var(--md-on-surface-muted)]">
                    {config.prefix}
                    {bind.command} · {bind.stickerHash}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Remove binding ${bind.label}`}
                  onClick={() => onRemoveStickerBind(bind.id)}
                  className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:text-[var(--lg-error-text)] hover:bg-[#E11D48]/10 transition-colors cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
