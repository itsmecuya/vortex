import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Plus, RefreshCw, ShieldCheck, Trash2, Workflow } from 'lucide-react';
import {
  vortexApi,
  type AccountWithRuntimeDto,
  type AutomationLogDto,
  type AutomationRuleDto,
} from '../core/apiClient';
import type { ExperienceMode, Language } from '../core/designTokens';
import { GlassButton, GlassCard, GlassToggle } from './LiquidGlass';
import { GlassDropdown } from './GlassDropdown';
import { ConfirmActionModal } from './ConfirmActionModal';

interface AutomationStudioViewProps {
  language: Language;
  experienceMode: ExperienceMode;
  activeAccount: AccountWithRuntimeDto | null;
  onRefreshAccounts: () => void;
}

const WEEKDAYS = [
  { id: 1, labelId: 'Sen', labelEn: 'Mon' },
  { id: 2, labelId: 'Sel', labelEn: 'Tue' },
  { id: 3, labelId: 'Rab', labelEn: 'Wed' },
  { id: 4, labelId: 'Kam', labelEn: 'Thu' },
  { id: 5, labelId: 'Jum', labelEn: 'Fri' },
  { id: 6, labelId: 'Sab', labelEn: 'Sat' },
  { id: 0, labelId: 'Min', labelEn: 'Sun' },
];

export const AutomationStudioView: React.FC<AutomationStudioViewProps> = ({
  language,
  experienceMode,
  activeAccount,
  onRefreshAccounts,
}) => {
  const isId = language === 'id';
  const accountId = activeAccount?.id ?? null;

  const [rules, setRules] = useState<AutomationRuleDto[]>([]);
  const [logs, setLogs] = useState<AutomationLogDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AutomationRuleDto | null>(null);

  // Rule builder form state
  const [name, setName] = useState('');
  const [scope, setScope] = useState<AutomationRuleDto['scope']>('all');
  const [matchType, setMatchType] = useState<AutomationRuleDto['matchType']>('contains');
  const [keyword, setKeyword] = useState('');
  const [senderFilter, setSenderFilter] = useState('');
  const [timeStart, setTimeStart] = useState('');
  const [timeEnd, setTimeEnd] = useState('');
  const [responseText, setResponseText] = useState('');
  const [elseResponseText, setElseResponseText] = useState('');
  const [cooldownSeconds, setCooldownSeconds] = useState(30);

  // AFK & Business Hours state
  const [afkEnabled, setAfkEnabled] = useState(false);
  const [afkMessage, setAfkMessage] = useState('');
  const [afkCooldown, setAfkCooldown] = useState(60);
  const [bhEnabled, setBhEnabled] = useState(false);
  const [bhStart, setBhStart] = useState('09:00');
  const [bhEnd, setBhEnd] = useState('17:00');
  const [bhDays, setBhDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [bhAwayMessage, setBhAwayMessage] = useState('');

  const loadData = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    try {
      const [rulesRes, logsRes] = await Promise.all([
        vortexApi.listAutomations(accountId),
        vortexApi.listAutomationLogs(accountId, 50),
      ]);
      setRules(rulesRes.rules);
      setLogs(logsRes.logs);
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal memuat otomasi.' });
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!activeAccount) return;
    const c = activeAccount.config;
    setAfkEnabled(Boolean(c.afkEnabled));
    setAfkMessage(c.afkMessage ?? '');
    setAfkCooldown(Number(c.afkCooldownSeconds ?? 60));
    setBhEnabled(Boolean(c.businessHoursEnabled));
    setBhStart(c.businessHoursStart ?? '09:00');
    setBhEnd(c.businessHoursEnd ?? '17:00');
    setBhDays(Array.isArray(c.businessHoursDays) ? c.businessHoursDays : [1, 2, 3, 4, 5]);
    setBhAwayMessage(c.businessHoursAwayMessage ?? '');
  }, [activeAccount]);

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId || !name.trim() || (!responseText.trim() && !elseResponseText.trim())) {
      setNotice({
        ok: false,
        msg: isId
          ? 'Nama aturan dan minimal satu teks respons (IF atau ELSE) wajib diisi.'
          : 'Rule name and at least one response (IF or ELSE) are required.',
      });
      return;
    }
    try {
      await vortexApi.createAutomation(accountId, {
        name: name.trim(),
        enabled: true,
        scope,
        matchType,
        keyword: keyword.trim(),
        senderFilter: senderFilter.trim(),
        timeStart: timeStart.trim(),
        timeEnd: timeEnd.trim(),
        responseText: responseText.trim(),
        elseResponseText: elseResponseText.trim(),
        cooldownSeconds: Math.max(0, Number(cooldownSeconds) || 0),
      });
      setName('');
      setKeyword('');
      setSenderFilter('');
      setTimeStart('');
      setTimeEnd('');
      setResponseText('');
      setElseResponseText('');
      setNotice({ ok: true, msg: isId ? 'Aturan otomasi berhasil disimpan.' : 'Automation rule saved.' });
      await loadData();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal menyimpan aturan.' });
    }
  };

  const handleToggleRule = async (rule: AutomationRuleDto) => {
    if (!accountId) return;
    try {
      await vortexApi.updateAutomation(accountId, rule.id, { enabled: !rule.enabled });
      await loadData();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal memperbarui aturan.' });
    }
  };

  const handleDeleteRule = async () => {
    if (!accountId || !deleteTarget) return;
    try {
      await vortexApi.deleteAutomation(accountId, deleteTarget.id);
      setDeleteTarget(null);
      setNotice({ ok: true, msg: isId ? 'Aturan dihapus.' : 'Rule deleted.' });
      await loadData();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal menghapus aturan.' });
    }
  };

  const handleSaveAfkAndHours = async () => {
    if (!accountId) return;
    try {
      await vortexApi.updateAccount(accountId, {
        config: {
          afkEnabled,
          afkMessage: afkMessage.trim(),
          afkCooldownSeconds: Math.max(10, Number(afkCooldown) || 60),
          businessHoursEnabled: bhEnabled,
          businessHoursStart: bhStart,
          businessHoursEnd: bhEnd,
          businessHoursDays: bhDays,
          businessHoursAwayMessage: bhAwayMessage.trim(),
        },
      });
      onRefreshAccounts();
      setNotice({
        ok: true,
        msg: isId ? 'Pengaturan AFK & Jam Operasional (WIB) tersimpan.' : 'AFK & Business Hours saved.',
      });
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.' });
    }
  };

  const toggleDay = (dayId: number) => {
    setBhDays((prev) => (prev.includes(dayId) ? prev.filter((d) => d !== dayId) : [...prev, dayId]));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--md-on-surface)]">
            {isId ? 'Automation Studio & AFK' : 'Automation Studio & AFK'}
          </h2>
          <p className="mt-1 text-sm text-[var(--md-on-surface-variant)]">
            {isId
              ? 'Aturan balasan otomatis IF/ELSE dengan perlindungan anti-loop, cooldown, serta jadwal AFK & Jam Kerja (Asia/Jakarta).'
              : 'IF/ELSE auto-response rules with anti-loop protection, cooldowns, and Asia/Jakarta AFK & Business Hours.'}
          </p>
        </div>
        <GlassButton
          variant="ghost"
          size="sm"
          icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
          onClick={() => void loadData()}
          disabled={!accountId || loading}
        >
          {isId ? 'Muat Ulang' : 'Refresh'}
        </GlassButton>
      </div>

      {!accountId && (
        <GlassCard>
          <p className="text-sm text-[var(--md-on-surface-variant)]">
            {isId ? 'Pilih atau buat akun WhatsApp terlebih dahulu.' : 'Select or create a WhatsApp account first.'}
          </p>
        </GlassCard>
      )}

      {notice && (
        <div
          className={`rounded-xl px-4 py-2.5 text-sm border ${
            notice.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-[var(--lg-success-text)]'
              : 'border-rose-500/30 bg-rose-500/10 text-[var(--lg-error-text)]'
          }`}
        >
          {notice.msg}
        </div>
      )}

      {/* AFK & Business Hours */}
      {accountId && (
        <GlassCard className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Clock className="h-4.5 w-4.5 text-[var(--md-primary)]" />
              <div>
                <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
                  {isId ? 'AFK & Jam Operasional (Asia/Jakarta)' : 'AFK & Business Hours (Asia/Jakarta)'}
                </h3>
                <p className="text-xs text-[var(--md-on-surface-muted)]">
                  {isId
                    ? 'Hanya membalas chat pribadi di luar jam kerja atau saat AFK aktif, dengan jeda anti-spam.'
                    : 'Replies to private chats during AFK or outside business hours with anti-spam cooldown.'}
                </p>
              </div>
            </div>
            <GlassButton size="sm" onClick={() => void handleSaveAfkAndHours()}>
              {isId ? 'Simpan Jadwal' : 'Save Schedule'}
            </GlassButton>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-[var(--md-outline-variant)]">
            <div className="space-y-3">
              <GlassToggle
                id="tgl-afk-enabled"
                label={isId ? 'Aktifkan Mode AFK' : 'Enable AFK Mode'}
                description={isId ? 'Balas otomatis pesan masuk pribadi saat sedang tidak aktif.' : 'Auto-reply to incoming private messages while away.'}
                checked={afkEnabled}
                onChange={setAfkEnabled}
              />
              <div>
                <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                  {isId ? 'Pesan AFK' : 'AFK Message'}
                </label>
                <textarea
                  rows={2}
                  value={afkMessage}
                  onChange={(e) => setAfkMessage(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                />
              </div>
              <div className="max-w-xs">
                <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                  {isId ? 'Cooldown Anti-Spam (detik)' : 'Anti-Spam Cooldown (seconds)'}
                </label>
                <input
                  type="number"
                  min={10}
                  max={3600}
                  value={afkCooldown}
                  onChange={(e) => setAfkCooldown(Number(e.target.value))}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)] tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-3">
              <GlassToggle
                id="tgl-bh-enabled"
                label={isId ? 'Aktifkan Jam Operasional (WIB)' : 'Enable Business Hours (WIB)'}
                description={isId ? 'Balas otomatis di luar rentang hari dan jam kerja.' : 'Auto-reply outside configured days and hours.'}
                checked={bhEnabled}
                onChange={setBhEnabled}
              />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                    {isId ? 'Mulai (HH:mm)' : 'Start (HH:mm)'}
                  </label>
                  <input
                    type="time"
                    value={bhStart}
                    onChange={(e) => setBhStart(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                    {isId ? 'Selesai (HH:mm)' : 'End (HH:mm)'}
                  </label>
                  <input
                    type="time"
                    value={bhEnd}
                    onChange={(e) => setBhEnd(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)] tabular-nums"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map((d) => {
                  const active = bhDays.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => toggleDay(d.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer ${
                        active
                          ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)] border-transparent'
                          : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)] border-[var(--md-outline-variant)]'
                      }`}
                    >
                      {isId ? d.labelId : d.labelEn}
                    </button>
                  );
                })}
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                  {isId ? 'Pesan di Luar Jam Kerja' : 'Away Message'}
                </label>
                <textarea
                  rows={2}
                  value={bhAwayMessage}
                  onChange={(e) => setBhAwayMessage(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                />
              </div>
            </div>
          </div>
        </GlassCard>
      )}

      {/* IF / ELSE Rule Builder */}
      {accountId && (
        <GlassCard className="space-y-4">
          <div className="flex items-center gap-2.5">
            <Workflow className="h-4.5 w-4.5 text-[var(--md-primary)]" />
            <div>
              <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
                {isId ? 'Buat Aturan IF / ELSE Baru' : 'New IF / ELSE Rule'}
              </h3>
              <p className="text-xs text-[var(--md-on-surface-muted)] flex items-center gap-1.5 mt-0.5">
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--lg-success)]" />
                {isId ? 'Anti-loop aktif: bot mengabaikan pesan sendiri & perintah.' : 'Anti-loop active: skips own & command messages.'}
              </p>
            </div>
          </div>

          <form onSubmit={handleCreateRule} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                {isId ? 'Nama Aturan' : 'Rule Name'}
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isId ? 'Contoh: Info Layanan' : 'e.g. Support Greeting'}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
              />
            </div>

            <GlassDropdown
              label={isId ? 'Cakupan Chat' : 'Scope'}
              value={scope}
              onChange={setScope}
              options={[
                { value: 'all', label: isId ? 'Semua Chat' : 'All Chats' },
                { value: 'private', label: isId ? 'Pribadi Saja' : 'Private Only' },
                { value: 'group', label: isId ? 'Grup Saja' : 'Group Only' },
              ]}
            />

            <GlassDropdown
              label={isId ? 'Metode Pencocokan' : 'Match Type'}
              value={matchType}
              onChange={setMatchType}
              options={[
                { value: 'contains', label: isId ? 'Mengandung Kata' : 'Contains' },
                { value: 'equals', label: isId ? 'Persis Sama' : 'Equals' },
                { value: 'starts_with', label: isId ? 'Diawali Dengan' : 'Starts With' },
                { value: 'regex', label: 'Regex' },
              ]}
            />

            <div>
              <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                {isId ? 'Kata Kunci (IF)' : 'Keyword (IF)'}
              </label>
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder={isId ? 'halo | info | harga' : 'hello | info'}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                {isId ? 'Filter Nomor Pengirim (opsional)' : 'Sender Filter (optional)'}
              </label>
              <input
                type="text"
                value={senderFilter}
                onChange={(e) => setSenderFilter(e.target.value)}
                placeholder="62812...,62813..."
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)] font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                {isId ? 'Cooldown per Chat (detik)' : 'Cooldown per Chat (sec)'}
              </label>
              <input
                type="number"
                min={0}
                max={86400}
                value={cooldownSeconds}
                onChange={(e) => setCooldownSeconds(Number(e.target.value))}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)] tabular-nums"
              />
            </div>

            {experienceMode === 'TECHNICAL' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                    {isId ? 'Jam Aktif Mulai (WIB)' : 'Active Start (WIB)'}
                  </label>
                  <input
                    type="time"
                    value={timeStart}
                    onChange={(e) => setTimeStart(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                    {isId ? 'Jam Aktif Selesai (WIB)' : 'Active End (WIB)'}
                  </label>
                  <input
                    type="time"
                    value={timeEnd}
                    onChange={(e) => setTimeEnd(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)] tabular-nums"
                  />
                </div>
              </>
            )}

            <div className="md:col-span-2 lg:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                  {isId ? 'Balasan jika Cocok (IF)' : 'Reply if Matched (IF)'}
                </label>
                <textarea
                  rows={2}
                  value={responseText}
                  onChange={(e) => setResponseText(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
                  {isId ? 'Balasan Alternatif (ELSE, opsional)' : 'Fallback Reply (ELSE, optional)'}
                </label>
                <textarea
                  rows={2}
                  value={elseResponseText}
                  onChange={(e) => setElseResponseText(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                />
              </div>
            </div>

            <div className="md:col-span-2 lg:col-span-3 flex justify-end">
              <GlassButton type="submit" size="sm" icon={<Plus className="h-3.5 w-3.5" />}>
                {isId ? 'Tambah Aturan' : 'Add Rule'}
              </GlassButton>
            </div>
          </form>
        </GlassCard>
      )}

      {/* Active Rules List */}
      {accountId && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <GlassCard className="space-y-3">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? `Daftar Aturan (${rules.length})` : `Rules (${rules.length})`}
            </h3>
            {rules.length === 0 ? (
              <p className="text-sm text-[var(--md-on-surface-muted)] py-4">
                {isId ? 'Belum ada aturan otomasi untuk akun ini.' : 'No automation rules configured yet.'}
              </p>
            ) : (
              <div className="space-y-2.5">
                {rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-3.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-semibold text-[var(--md-on-surface)] truncate">
                        {rule.name}
                      </p>
                      <p className="text-xs text-[var(--md-on-surface-muted)] font-mono">
                        {rule.scope} · {rule.matchType} &quot;{rule.keyword || '*'}&quot; · cd {rule.cooldownSeconds}s
                      </p>
                      {rule.responseText && (
                        <p className="text-xs text-[var(--md-on-surface-variant)] line-clamp-2">
                          IF: {rule.responseText}
                        </p>
                      )}
                      {rule.elseResponseText && (
                        <p className="text-xs text-[var(--md-on-surface-muted)] line-clamp-1">
                          ELSE: {rule.elseResponseText}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleRule(rule)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-lg cursor-pointer ${
                          rule.enabled
                            ? 'bg-emerald-500/12 text-[var(--lg-success-text)]'
                            : 'bg-[var(--md-surface-container)] text-[var(--md-on-surface-muted)]'
                        }`}
                      >
                        {rule.enabled ? (isId ? 'Aktif' : 'On') : (isId ? 'Nonaktif' : 'Off')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(rule)}
                        className="p-1.5 rounded-lg text-[var(--lg-error-text)] hover:bg-rose-500/10 cursor-pointer"
                        aria-label={isId ? 'Hapus aturan' : 'Delete rule'}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>

          <GlassCard className="space-y-3">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? `Log Eksekusi (${logs.length})` : `Execution Logs (${logs.length})`}
            </h3>
            {logs.length === 0 ? (
              <p className="text-sm text-[var(--md-on-surface-muted)] py-4">
                {isId ? 'Belum ada aktivitas eksekusi aturan.' : 'No rule executions logged yet.'}
              </p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {logs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--md-on-surface)] truncate">
                        {log.ruleName} ({log.branch})
                      </span>
                      <span className="tabular-nums text-[var(--md-on-surface-muted)] shrink-0">
                        {new Date(log.createdAt).toLocaleTimeString('id-ID')}
                      </span>
                    </div>
                    <p className="text-[var(--md-on-surface-variant)] mt-0.5 truncate">
                      {log.status} · {log.detail}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        title={isId ? 'Hapus aturan otomasi?' : 'Delete automation rule?'}
        description={
          deleteTarget
            ? isId
              ? `Aturan "${deleteTarget.name}" akan dihapus permanen dari database lokal.`
              : `Rule "${deleteTarget.name}" will be permanently removed.`
            : ''
        }
        confirmLabel={isId ? 'Hapus' : 'Delete'}
        cancelLabel={isId ? 'Batal' : 'Cancel'}
        destructive
        onConfirm={() => void handleDeleteRule()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
