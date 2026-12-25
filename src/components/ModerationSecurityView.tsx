import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { Language } from '../core/designTokens';
import { vortexApi, type AccountConfigDto, type AccountWithRuntimeDto, type ReadReceiptPolicy } from '../core/apiClient';
import { GlassButton, GlassCard, GlassToggle } from './LiquidGlass';

export interface ModerationSecurityViewProps {
  language: Language;
  accounts: AccountWithRuntimeDto[];
  selectedAccountId: string | null;
  onSelectAccount: (id: string) => void;
  onRefresh: () => Promise<void>;
}

export function ModerationSecurityView({
  language,
  accounts,
  selectedAccountId,
  onSelectAccount,
  onRefresh,
}: ModerationSecurityViewProps) {
  const isId = language === 'id';
  const account = accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null;
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [sudoDraft, setSudoDraft] = useState('');
  const [blockedDraft, setBlockedDraft] = useState('');

  if (!account) {
    return (
      <GlassCard className="py-12 text-center space-y-2">
        <ShieldCheck className="h-8 w-8 mx-auto text-[var(--md-on-surface-muted)]" />
        <p className="text-sm text-[var(--md-on-surface-muted)]">
          {isId ? 'Tambahkan akun untuk mengelola moderasi dan keamanan.' : 'Add an account to manage moderation and security policies.'}
        </p>
      </GlassCard>
    );
  }

  const cfg = account.config;

  const patchConfig = async (patch: Partial<AccountConfigDto>, msg?: string) => {
    setSaving(true);
    setFeedback(null);
    try {
      await vortexApi.updateAccount(account.id, { config: patch });
      await onRefresh();
      setFeedback(msg ?? (isId ? 'Konfigurasi keamanan disimpan.' : 'Security settings saved.'));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed saving settings.');
    } finally {
      setSaving(false);
    }
  };

  const patchReceiptPolicy = async (policy: ReadReceiptPolicy) => {
    setSaving(true);
    setFeedback(null);
    try {
      await vortexApi.setReadReceiptPolicy(account.id, policy);
      await onRefresh();
      setFeedback(isId ? `Kebijakan read receipt diperbarui ke "${policy}".` : `Read receipt policy updated to "${policy}".`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed updating read receipt policy.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <GlassCard elevated className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[var(--md-on-surface)] flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[var(--md-primary)]" />
            {isId ? 'Moderasi, Privasi & Keamanan' : 'Moderation, Privacy & Security'}
          </h2>
          <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
            {isId
              ? 'Studio Inbox tidak pernah mengirim centang biru saat membuka chat. Default kebijakan read receipt selalu "never".'
              : 'Studio Inbox never sends blue-tick read receipts when opening chats. Default read receipt policy is always "never".'}
          </p>
        </div>
        <select
          value={account.id}
          onChange={(e) => {
            setFeedback(null);
            onSelectAccount(e.target.value);
          }}
          className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-sm text-[var(--md-on-surface)]"
        >
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </GlassCard>

      {feedback && (
        <p className="text-xs font-medium rounded-xl px-3.5 py-2.5 border border-[var(--lg-success)]/35 bg-[var(--lg-success)]/10 text-[var(--lg-success-text)]">
          {feedback}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard className="space-y-2">
          <h3 className="text-sm font-semibold text-[var(--md-on-surface)] pb-2 border-b border-[var(--md-outline-variant)]">
            {isId ? 'Perlindungan Pesan & Panggilan' : 'Message & Call Protection'}
          </h3>
          <div className="py-3 border-b border-[var(--md-outline-variant)] flex items-center justify-between gap-4">
            <label htmlFor="mod-antidelete" className="text-sm font-medium text-[var(--md-on-surface)]">
              Anti-Delete Mode
            </label>
            <select
              id="mod-antidelete"
              disabled={saving}
              value={cfg.antiDeleteMode}
              onChange={(e) => void patchConfig({ antiDeleteMode: e.target.value as AccountConfigDto['antiDeleteMode'] })}
              className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-xs text-[var(--md-on-surface)]"
            >
              <option value="off">off</option>
              <option value="private">private</option>
              <option value="chat">chat</option>
            </select>
          </div>
          <GlassToggle
            id="mod-antiedit"
            label="Anti-Edit Message"
            description={isId ? 'Mencatat revisi sebelum/sesudah saat pesan diubah.' : 'Logs before/after text when a message is edited.'}
            checked={cfg.antiEditEnabled}
            onChange={(v) => void patchConfig({ antiEditEnabled: v })}
          />
          <GlassToggle
            id="mod-anticall"
            label="Anti-Call Guard"
            description={isId ? 'Menolak panggilan masuk otomatis saat akun aktif.' : 'Automatically rejects incoming WhatsApp calls.'}
            checked={cfg.antiCallEnabled}
            onChange={(v) => void patchConfig({ antiCallEnabled: v })}
          />
          <GlassToggle
            id="mod-vo"
            label={isId ? 'Auto-Save View-Once' : 'Auto-Save View-Once'}
            description={isId ? 'Pre-download media view-once saat pesan tiba agar .vv tetap berfungsi.' : 'Pre-downloads view-once media on arrival so .vv stays reliable.'}
            checked={cfg.autoSaveViewOnce}
            onChange={(v) => void patchConfig({ autoSaveViewOnce: v })}
          />
          <div className="pt-3 flex items-center justify-between gap-4">
            <label htmlFor="mod-receipt" className="text-sm font-medium text-[var(--md-on-surface)]">
              Read Receipt Policy
            </label>
            <select
              id="mod-receipt"
              disabled={saving}
              value={cfg.readReceiptPolicy}
              onChange={(e) => void patchReceiptPolicy(e.target.value as ReadReceiptPolicy)}
              className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-xs font-mono text-[var(--md-on-surface)]"
            >
              <option value="never">never (default)</option>
              <option value="manual">manual</option>
              <option value="auto_commands">auto_commands</option>
              <option value="auto_all">auto_all</option>
            </select>
          </div>
        </GlassCard>

        <GlassCard className="space-y-4">
          <h3 className="text-sm font-semibold text-[var(--md-on-surface)] pb-2 border-b border-[var(--md-outline-variant)]">
            {isId ? 'Akses Sudo, Blokir Command & Guard' : 'Sudo Access, Command Blocks & Guards'}
          </h3>

          <div className="space-y-2">
            <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
              {isId ? 'Batas Peringatan (Warn Limit)' : 'Warn Limit'}
            </p>
            <input
              type="number"
              min={1}
              max={20}
              value={cfg.warnLimit}
              onChange={(e) => {
                const n = Math.max(1, Math.min(20, Number(e.target.value) || 3));
                void patchConfig({ warnLimit: n });
              }}
              className="w-28 h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-sm font-mono tabular-nums text-[var(--md-on-surface)]"
            />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
              Sudo Numbers ({cfg.sudoNumbers.length})
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={sudoDraft}
                onChange={(e) => setSudoDraft(e.target.value)}
                placeholder="628123456789"
                className="flex-1 h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-xs font-mono text-[var(--md-on-surface)]"
              />
              <GlassButton
                size="sm"
                onClick={() => {
                  const digits = sudoDraft.replace(/[^\d]/g, '');
                  if (!digits) return;
                  const next = Array.from(new Set([...cfg.sudoNumbers, digits]));
                  setSudoDraft('');
                  void patchConfig({ sudoNumbers: next });
                }}
              >
                {isId ? 'Tambah' : 'Add'}
              </GlassButton>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {cfg.sudoNumbers.map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => void patchConfig({ sudoNumbers: cfg.sudoNumbers.filter((x) => x !== num) })}
                  className="px-2 py-0.5 rounded-lg border border-[var(--md-outline-variant)] text-[11px] font-mono text-[var(--md-on-surface-variant)] hover:text-[var(--lg-error-text)] cursor-pointer"
                >
                  {num} ×
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
              Blocked Commands ({cfg.blockedCommands.length})
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={blockedDraft}
                onChange={(e) => setBlockedDraft(e.target.value)}
                placeholder="game"
                className="flex-1 h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-xs font-mono text-[var(--md-on-surface)]"
              />
              <GlassButton
                size="sm"
                onClick={() => {
                  const clean = blockedDraft.trim().toLowerCase().replace(/^[.!/]/, '');
                  if (!clean) return;
                  const next = Array.from(new Set([...cfg.blockedCommands, clean]));
                  setBlockedDraft('');
                  void patchConfig({ blockedCommands: next });
                }}
              >
                {isId ? 'Blokir' : 'Block'}
              </GlassButton>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {cfg.blockedCommands.map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  onClick={() => void patchConfig({ blockedCommands: cfg.blockedCommands.filter((x) => x !== cmd) })}
                  className="px-2 py-0.5 rounded-lg border border-[var(--md-outline-variant)] text-[11px] font-mono text-[var(--md-on-surface-variant)] hover:text-[var(--lg-error-text)] cursor-pointer"
                >
                  {cmd} ×
                </button>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface-muted)] space-y-1">
            <p>• {isId ? 'Redaksi rahasia otomatis di seluruh log (token, mediaKey, cookie, API key).' : 'Automatic secret redaction across logs (tokens, mediaKey, cookies, API keys).'}</p>
            <p>• {isId ? 'Validasi SSRF menolak host lokal/privat pada downloader & URL fetch.' : 'SSRF validation blocks private/local hosts in downloaders & URL fetches.'}</p>
            <p>• {isId ? 'Semua eksekusi FFmpeg/FFprobe/yt-dlp menggunakan execFile tanpa shell.' : 'All FFmpeg/FFprobe/yt-dlp calls use execFile without shell interpolation.'}</p>
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
