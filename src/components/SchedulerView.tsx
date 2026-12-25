import React, { useEffect, useState } from 'react';
import { CalendarClock, Plus, Trash2 } from 'lucide-react';
import type { Language } from '../core/designTokens';
import { vortexApi, type AccountWithRuntimeDto, type ReminderDto } from '../core/apiClient';
import { GlassButton, GlassCard, GlassToggle } from './LiquidGlass';

export interface SchedulerViewProps {
  language: Language;
  accounts: AccountWithRuntimeDto[];
  selectedAccountId: string | null;
  onSelectAccount: (id: string) => void;
  onRefresh: () => Promise<void>;
}

export function SchedulerView({
  language,
  accounts,
  selectedAccountId,
  onSelectAccount,
  onRefresh,
}: SchedulerViewProps) {
  const isId = language === 'id';
  const account = accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null;
  const [reminders, setReminders] = useState<ReminderDto[]>([]);
  const [chatId, setChatId] = useState('');
  const [message, setMessage] = useState('');
  const [delayMinutes, setDelayMinutes] = useState(30);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = async (accountId: string) => {
    try {
      const res = await vortexApi.listReminders(accountId);
      setReminders(res.reminders);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading reminders.');
    }
  };

  useEffect(() => {
    if (account) void load(account.id);
  }, [account?.id]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account || !chatId.trim() || !message.trim()) return;
    setError(null);
    setFeedback(null);
    try {
      await vortexApi.createReminder(account.id, {
        chatId: chatId.trim(),
        message: message.trim(),
        dueAt: Date.now() + Math.max(1, delayMinutes) * 60_000,
      });
      setMessage('');
      setFeedback(isId ? 'Reminder disimpan ke antrean SQLite.' : 'Reminder queued in SQLite.');
      await load(account.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed creating reminder.');
    }
  };

  const handleDelete = async (id: string) => {
    if (!account) return;
    try {
      await vortexApi.deleteReminder(account.id, id);
      setReminders((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed deleting reminder.');
    }
  };

  const patchAutomation = async (patch: Record<string, boolean>) => {
    if (!account) return;
    try {
      await vortexApi.updateAccount(account.id, { config: patch });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed updating automation setting.');
    }
  };

  if (!account) {
    return (
      <GlassCard className="py-12 text-center space-y-2">
        <CalendarClock className="h-8 w-8 mx-auto text-[var(--md-on-surface-muted)]" />
        <p className="text-sm text-[var(--md-on-surface-muted)]">
          {isId ? 'Tambahkan akun untuk mengelola jadwal & otomasi.' : 'Add an account to manage reminders and automation.'}
        </p>
      </GlassCard>
    );
  }

  return (
    <div className="space-y-6">
      <GlassCard elevated className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[var(--md-on-surface)] flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-[var(--md-primary)]" />
            {isId ? 'Penjadwalan & Otomasi' : 'Scheduler & Automation'}
          </h2>
          <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
            {isId
              ? 'Reminder disimpan persisten di SQLite dan dicek tiap 15 detik saat akun terhubung ke WhatsApp.'
              : 'Reminders persist in SQLite and are dispatched every 15 seconds while the account is connected to WhatsApp.'}
          </p>
        </div>
        <select
          value={account.id}
          onChange={(e) => onSelectAccount(e.target.value)}
          className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-sm text-[var(--md-on-surface)]"
        >
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </GlassCard>

      {error && <GlassCard compact className="border-[#E11D48]/35 text-xs text-[var(--lg-error-text)]">{error}</GlassCard>}
      {feedback && (
        <p className="text-xs rounded-xl px-3.5 py-2.5 border border-[var(--lg-success)]/35 bg-[var(--lg-success)]/10 text-[var(--lg-success-text)]">
          {feedback}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <GlassCard className="lg:col-span-7 space-y-4">
          <h3 className="text-sm font-semibold text-[var(--md-on-surface)]">
            {isId ? 'Antrean Reminder Tertunda' : 'Pending Reminder Queue'} ({reminders.length})
          </h3>

          <form onSubmit={(e) => void handleCreate(e)} className="space-y-2.5 pb-4 border-b border-[var(--md-outline-variant)]">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={chatId}
                onChange={(e) => setChatId(e.target.value)}
                placeholder="628123456789@s.whatsapp.net"
                className="sm:col-span-8 h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-xs font-mono text-[var(--md-on-surface)]"
              />
              <input
                type="number"
                min={1}
                max={43200}
                value={delayMinutes}
                onChange={(e) => setDelayMinutes(Math.max(1, Number(e.target.value) || 1))}
                aria-label="Delay minutes"
                className="sm:col-span-4 h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-xs font-mono tabular-nums text-[var(--md-on-surface)]"
              />
            </div>
            <div className="flex gap-2.5">
              <input
                type="text"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={isId ? 'Isi pengingat (dalam menit dari sekarang)' : 'Reminder text (minutes from now)'}
                className="flex-1 h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-xs text-[var(--md-on-surface)]"
              />
              <GlassButton type="submit" size="sm" variant="primary" icon={<Plus className="h-3.5 w-3.5" />}>
                {isId ? 'Tambah' : 'Queue'}
              </GlassButton>
            </div>
          </form>

          {reminders.length === 0 ? (
            <p className="text-xs text-[var(--md-on-surface-muted)] py-6 text-center">
              {isId ? 'Tidak ada reminder yang tertunda.' : 'No pending reminders.'}
            </p>
          ) : (
            <div className="divide-y divide-[var(--md-outline-variant)]">
              {reminders.map((rem) => (
                <div key={rem.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm text-[var(--md-on-surface)]">{rem.message}</p>
                    <p className="text-[11px] font-mono text-[var(--md-on-surface-muted)] truncate">
                      {rem.chatId} · {new Date(rem.dueAt).toLocaleString()}
                    </p>
                  </div>
                  <GlassButton
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() => void handleDelete(rem.id)}
                  >
                    {isId ? 'Hapus' : 'Delete'}
                  </GlassButton>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="lg:col-span-5 space-y-1">
          <h3 className="text-sm font-semibold text-[var(--md-on-surface)] pb-2 border-b border-[var(--md-outline-variant)]">
            {isId ? 'Otomasi Status & Reaksi' : 'Status & Reaction Automation'}
          </h3>
          <GlassToggle
            id="sch-autoread"
            label="Auto-Read Status"
            checked={account.config.autoReadStatus}
            onChange={(v) => void patchAutomation({ autoReadStatus: v })}
          />
          <GlassToggle
            id="sch-autolike"
            label="Auto-Like Status"
            checked={account.config.autoLikeStatus}
            onChange={(v) => void patchAutomation({ autoLikeStatus: v })}
          />
          <GlassToggle
            id="sch-reactcmd"
            label={isId ? 'Reaksi Perintah Otomatis' : 'Reaction Commands'}
            checked={account.config.reactionCommands}
            onChange={(v) => void patchAutomation({ reactionCommands: v })}
          />
          <GlassToggle
            id="sch-startup"
            label={isId ? 'Pesan Startup' : 'Startup Message'}
            checked={account.config.startupMessage}
            onChange={(v) => void patchAutomation({ startupMessage: v })}
          />
          <p className="pt-3 text-[11px] text-[var(--md-on-surface-muted)] font-mono">
            Save emojis: {account.config.saveEmojis.join(' ')}
          </p>
        </GlassCard>
      </div>
    </div>
  );
}
