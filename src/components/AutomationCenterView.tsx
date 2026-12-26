import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Contact,
  Download,
  Filter,
  Heart,
  History,
  Lock,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Language } from '../core/designTokens';
import { vortexApi, type AccountWithRuntimeDto } from '../core/apiClient';
import { GlassButton, GlassCard, StatusPill } from './LiquidGlass';
import { ForwardDestinationDialog, type ForwardTargetEntry } from './ForwardDestinationDialog';

interface AutomationCenterViewProps {
  language: Language;
  accounts: AccountWithRuntimeDto[];
  selectedAccountId: string | null;
  onSelectAccount: (id: string) => void;
  onRefreshAccounts: () => Promise<void>;
}

type CenterTab =
  | 'status'
  | 'lists'
  | 'forward'
  | 'contacts'
  | 'recovered'
  | 'filters'
  | 'story'
  | 'channels';

export const AutomationCenterView: React.FC<AutomationCenterViewProps> = ({
  language,
  accounts,
  selectedAccountId,
  onSelectAccount,
  onRefreshAccounts,
}) => {
  const isId = language === 'id';
  const account = accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null;

  const [tab, setTab] = useState<CenterTab>('status');
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [statusItems, setStatusItems] = useState<Awaited<ReturnType<typeof vortexApi.listStatusItems>>['items']>([]);
  const [accessRules, setAccessRules] = useState<Awaited<ReturnType<typeof vortexApi.listAccessRules>>['rules']>([]);
  const [forwardLogs, setForwardLogs] = useState<Awaited<ReturnType<typeof vortexApi.listAutoForwardLogs>>['logs']>([]);
  const [contacts, setContacts] = useState<Awaited<ReturnType<typeof vortexApi.listContacts>>['contacts']>([]);
  const [syncInfo, setSyncInfo] = useState<Awaited<ReturnType<typeof vortexApi.getSyncStatus>>['sync'] | null>(null);
  const [recovered, setRecovered] = useState<Awaited<ReturnType<typeof vortexApi.listRecoveredMessages>>['items']>([]);
  const [mediaFilters, setMediaFilters] = useState<Awaited<ReturnType<typeof vortexApi.listMediaFilters>>['rules']>([]);
  const [channelsData, setChannelsData] = useState<Awaited<ReturnType<typeof vortexApi.getAccountChannels>> | null>(null);
  const [storyData, setStoryData] = useState<Awaited<ReturnType<typeof vortexApi.listStories>> | null>(null);
  const [ownerDestStatus, setOwnerDestStatus] = useState<Awaited<ReturnType<typeof vortexApi.getOwnerDestination>> | null>(null);

  // Forms
  const [ruleFeature, setRuleFeature] = useState('global');
  const [ruleType, setRuleType] = useState<'whitelist' | 'blacklist'>('whitelist');
  const [ruleTarget, setRuleTarget] = useState('');
  const [ruleLabel, setRuleLabel] = useState('');
  const [contactSearch, setContactSearch] = useState('');
  const [forwardTargets, setForwardTargets] = useState<ForwardTargetEntry[]>([]);
  const [forwardPickerOpen, setForwardPickerOpen] = useState(false);
  const [forwardTextFilter, setForwardTextFilter] = useState('');
  const [dryRunResult, setDryRunResult] = useState<Awaited<ReturnType<typeof vortexApi.dryRunAutoForward>> | null>(null);
  const [dryRunBusy, setDryRunBusy] = useState(false);
  const [storyKind, setStoryKind] = useState<'text' | 'image' | 'video'>('text');
  const [storyCaption, setStoryCaption] = useState('');
  const [storyFile, setStoryFile] = useState<File | null>(null);
  const [filterKinds, setFilterKinds] = useState('IMAGE,VIDEO');
  const [filterAction, setFilterAction] = useState<'allow' | 'block'>('allow');
  const [filterExt, setFilterExt] = useState('');
  const [channelBusy, setChannelBusy] = useState<'inspect' | 'reconcile' | null>(null);
  const [inspectResults, setInspectResults] = useState<
    Record<
      string,
      {
        channelName: string;
        channelState?: string | null;
        viewerRole: string | null;
        existenceStatus?: 'EXISTS' | 'NOT_FOUND' | 'UNKNOWN';
        metadataStatus?: 'ACTIVE' | 'NON_EXISTING' | 'UNKNOWN';
        subscriptionStatus?: 'SUBSCRIBER' | 'GUEST' | 'UNKNOWN';
        evidenceSource?: string | null;
        inSubscribedList?: boolean | null;
        status: 'subscribed' | 'not_subscribed' | 'not_found' | 'unknown' | 'error';
        error: string | null;
        inspectedAt: number;
      }
    >
  >({});

  useEffect(() => {
    if (account) {
      const savedTargets = account.config.autoForwardTargets;
      if (Array.isArray(savedTargets) && savedTargets.length > 0) {
        setForwardTargets(savedTargets);
      } else if (account.config.autoForwardDestinationJid) {
        const jid = account.config.autoForwardDestinationJid;
        setForwardTargets([
          {
            type: jid.endsWith('@g.us') ? 'group' : 'phone',
            value: jid,
            label: jid.includes('@') ? jid.split('@')[0] : jid,
          },
        ]);
      } else {
        setForwardTargets([]);
      }
      setForwardTextFilter(account.config.autoForwardTextFilter ?? '');
    }
  }, [account?.id]);

  const loadAll = useCallback(async () => {
    if (!account) return;
    setLoading(true);
    try {
      const [st, ar, fl, ct, sy, rc, mf, ch, sr, od] = await Promise.all([
        vortexApi.listStatusItems(account.id, 100),
        vortexApi.listAccessRules(account.id),
        vortexApi.listAutoForwardLogs(account.id, 100),
        vortexApi.listContacts(account.id, { search: contactSearch || undefined }),
        vortexApi.getSyncStatus(account.id),
        vortexApi.listRecoveredMessages(account.id, 100),
        vortexApi.listMediaFilters(account.id),
        vortexApi.getAccountChannels(account.id),
        vortexApi.listStories(account.id),
        vortexApi.getOwnerDestination(account.id).catch(() => null),
      ]);
      setStatusItems(st.items);
      setAccessRules(ar.rules);
      setOwnerDestStatus(od);
      setForwardLogs(fl.logs);
      setContacts(ct.contacts);
      setSyncInfo(sy.sync);
      setRecovered(rc.items);
      setMediaFilters(mf.rules);
      setChannelsData(ch);
      setStoryData(sr);
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Failed loading data.' });
    } finally {
      setLoading(false);
    }
  }, [account?.id, contactSearch]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const patchConfig = async (patch: Record<string, unknown>, okMsg: string) => {
    if (!account) return;
    setFeedback(null);
    try {
      await vortexApi.updateAccount(account.id, { config: patch });
      await onRefreshAccounts();
      setFeedback({ kind: 'ok', text: okMsg });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Save failed.' });
    }
  };

  if (!account) {
    return (
      <GlassCard>
        <p className="text-sm text-[var(--md-on-surface-variant)]">
          {isId
            ? 'Buat atau pilih akun WhatsApp terlebih dahulu untuk mengelola fitur otomasi dan perlindungan.'
            : 'Create or select a WhatsApp account first to configure automation and protection features.'}
        </p>
      </GlassCard>
    );
  }

  const tabs: Array<{ id: CenterTab; label: string; icon: React.ReactNode }> = [
    { id: 'status', label: isId ? 'Status (Like & Unduh)' : 'Status (Like & DL)', icon: <Heart className="h-3.5 w-3.5" /> },
    { id: 'lists', label: 'Whitelist / Blacklist', icon: <Shield className="h-3.5 w-3.5" /> },
    { id: 'forward', label: 'Auto Forward', icon: <Send className="h-3.5 w-3.5" /> },
    { id: 'contacts', label: isId ? 'Kontak & Sync' : 'Contacts & Sync', icon: <Contact className="h-3.5 w-3.5" /> },
    { id: 'recovered', label: 'Anti-Delete / Edit', icon: <History className="h-3.5 w-3.5" /> },
    { id: 'filters', label: isId ? 'Filter & Unlimited' : 'Filters & Unlimited', icon: <Filter className="h-3.5 w-3.5" /> },
    { id: 'story', label: 'Story HD', icon: <Upload className="h-3.5 w-3.5" /> },
    { id: 'channels', label: isId ? 'Saluran Resmi' : 'Official Channels', icon: <Radio className="h-3.5 w-3.5" /> },
  ];

  const handlePublishStory = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      let mediaBase64: string | undefined;
      if (storyKind !== 'text') {
        if (!storyFile) {
          setFeedback({ kind: 'err', text: isId ? 'Pilih file foto atau video.' : 'Choose an image or video file.' });
          return;
        }
        mediaBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Failed reading media file.'));
          reader.readAsDataURL(storyFile);
        });
      }
      const res = await vortexApi.publishStory(account.id, {
        kind: storyKind,
        caption: storyCaption,
        mimeType: storyFile?.type,
        fileName: storyFile?.name,
        mediaBase64,
      });
      if (res.ok) {
        setStoryCaption('');
        setStoryFile(null);
        setFeedback({ kind: 'ok', text: isId ? 'Status berhasil dipublikasikan.' : 'Status published successfully.' });
      } else {
        setFeedback({ kind: 'err', text: res.error || 'Publish failed.' });
      }
      await loadAll();
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Publish failed.' });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--md-on-surface)]">
            {isId ? 'Pusat Otomasi & Perlindungan' : 'Automation & Protection Center'}
          </h2>
          <p className="text-sm text-[var(--md-on-surface-variant)]">
            {isId
              ? 'Auto Like & Download Status, Whitelist/Blacklist, Auto Forward, Sinkronisasi Kontak, Anti-Delete/Edit, Media Filter, Story HD, dan Saluran Resmi.'
              : 'Auto Like & Download Status, Whitelist/Blacklist, Auto Forward, Contact Sync, Anti-Delete/Edit, Media Filters, HD Story, and Official Channels.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label={isId ? 'Pilih akun' : 'Select account'}
            value={account.id}
            onChange={(e) => onSelectAccount(e.target.value)}
            className="h-9 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 text-xs text-[var(--md-on-surface)]"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} ({a.id})
              </option>
            ))}
          </select>
          <GlassButton variant="secondary" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {isId ? 'Muat Ulang' : 'Refresh'}
          </GlassButton>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs font-medium border ${
            feedback.kind === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-[var(--lg-success-text)]'
              : 'bg-rose-500/10 border-rose-500/30 text-[var(--lg-error-text)]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              tab === t.id
                ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'status' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <GlassCard className="space-y-4">
            <h3 className="text-sm font-bold text-[var(--md-on-surface)]">Auto Like Status</h3>
            <label className="flex items-center justify-between text-xs text-[var(--md-on-surface)]">
              <span>{isId ? 'Aktifkan Auto Like (default OFF)' : 'Enable Auto Like (default OFF)'}</span>
              <input
                type="checkbox"
                checked={account.config.autoLikeStatus === true}
                onChange={(e) => void patchConfig({ autoLikeStatus: e.target.checked }, isId ? 'Auto Like diperbarui.' : 'Auto Like updated.')}
              />
            </label>
            <label className="block text-xs space-y-1">
              <span className="text-[var(--md-on-surface-muted)]">{isId ? 'Emoji Reaksi' : 'Reaction Emoji'}</span>
              <div className="flex gap-2">
                <input
                  type="text"
                  defaultValue={account.config.autoLikeEmoji || '❤️'}
                  onBlur={(e) =>
                    void patchConfig({ autoLikeEmoji: e.target.value.trim() || '❤️' }, 'Reaction emoji saved.')
                  }
                  className="w-24 h-9 px-3 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)]"
                />
                <StatusPill tone="success">Dedup ON</StatusPill>
              </div>
            </label>
            <label className="flex items-center justify-between text-xs">
              <span>{isId ? 'Gunakan Whitelist' : 'Enforce Whitelist'}</span>
              <input
                type="checkbox"
                checked={Boolean(account.config.autoLikeWhitelistEnabled)}
                onChange={(e) =>
                  void patchConfig({ autoLikeWhitelistEnabled: e.target.checked }, 'Auto Like whitelist updated.')
                }
              />
            </label>
            <label className="flex items-center justify-between text-xs">
              <span>{isId ? 'Gunakan Blacklist' : 'Enforce Blacklist'}</span>
              <input
                type="checkbox"
                checked={Boolean(account.config.autoLikeBlacklistEnabled)}
                onChange={(e) =>
                  void patchConfig({ autoLikeBlacklistEnabled: e.target.checked }, 'Auto Like blacklist updated.')
                }
              />
            </label>
          </GlassCard>

          <GlassCard className="space-y-4">
            <h3 className="text-sm font-bold text-[var(--md-on-surface)]">Auto Download Status</h3>
            {Boolean(account.config.autoDownloadStatus) &&
              ownerDestStatus?.readiness?.ownerDestination?.status === 'BLOCKED_CONFIG' && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                  <strong>OWNER_DESTINATION_NOT_CONFIGURED:</strong>{' '}
                  {ownerDestStatus.readiness.ownerDestination.error}
                </div>
              )}
            <label className="flex items-center justify-between text-xs">
              <span>{isId ? 'Unduh Status Otomatis' : 'Auto Download Status'}</span>
              <input
                type="checkbox"
                checked={Boolean(account.config.autoDownloadStatus)}
                onChange={(e) =>
                  void patchConfig({ autoDownloadStatus: e.target.checked }, 'Auto Download Status updated.')
                }
              />
            </label>
            <label className="flex items-center justify-between text-xs">
              <span>{isId ? 'Sertakan Foto' : 'Include Photos'}</span>
              <input
                type="checkbox"
                checked={account.config.autoDownloadStatusPhoto !== false}
                onChange={(e) =>
                  void patchConfig({ autoDownloadStatusPhoto: e.target.checked }, 'Photo filter updated.')
                }
              />
            </label>
            <label className="flex items-center justify-between text-xs">
              <span>{isId ? 'Sertakan Video' : 'Include Videos'}</span>
              <input
                type="checkbox"
                checked={account.config.autoDownloadStatusVideo !== false}
                onChange={(e) =>
                  void patchConfig({ autoDownloadStatusVideo: e.target.checked }, 'Video filter updated.')
                }
              />
            </label>
            <div className="flex gap-4 text-xs">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(account.config.autoDownloadStatusWhitelistEnabled)}
                  onChange={(e) =>
                    void patchConfig({ autoDownloadStatusWhitelistEnabled: e.target.checked }, 'DL whitelist updated.')
                  }
                />
                Whitelist
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(account.config.autoDownloadStatusBlacklistEnabled)}
                  onChange={(e) =>
                    void patchConfig({ autoDownloadStatusBlacklistEnabled: e.target.checked }, 'DL blacklist updated.')
                  }
                />
                Blacklist
              </label>
            </div>
          </GlassCard>

          <GlassCard className="lg:col-span-2 space-y-3">
            <h3 className="text-sm font-bold text-[var(--md-on-surface)]">
              {isId ? 'Riwayat Status Masuk' : 'Status Activity History'} ({statusItems.length})
            </h3>
            {statusItems.length === 0 ? (
              <p className="text-xs text-[var(--md-on-surface-muted)]">
                {isId ? 'Belum ada status yang tercatat.' : 'No statuses recorded yet.'}
              </p>
            ) : (
              <div className="divide-y divide-[var(--md-outline-variant)] max-h-80 overflow-y-auto">
                {statusItems.map((item) => (
                  <div key={item.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-semibold text-[var(--md-on-surface)]">{item.posterName}</span>{' '}
                      <span className="font-mono text-[11px] text-[var(--md-on-surface-muted)]">{item.kind}</span>
                      {item.caption && <p className="text-[var(--md-on-surface-variant)] truncate max-w-md">{item.caption}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      {item.liked && <StatusPill tone="success">{item.likedEmoji || '❤️'} Liked</StatusPill>}
                      {item.downloaded && <StatusPill tone="info">Saved</StatusPill>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {tab === 'lists' && (
        <div className="space-y-4">
          <GlassCard className="space-y-3">
            <h3 className="text-sm font-bold text-[var(--md-on-surface)]">
              {isId ? 'Aturan Presedensi Whitelist & Blacklist' : 'Whitelist & Blacklist Precedence'}
            </h3>
            <p className="text-xs text-[var(--md-on-surface-variant)]">
              {isId
                ? 'Keduanya OFF: semua diproses. Hanya Whitelist ON: hanya target whitelist. Hanya Blacklist ON: kecualikan target blacklist. Keduanya ON: Whitelist menentukan cakupan, Blacklist menjadi pengecualian akhir.'
                : 'Both OFF: all allowed. Whitelist ON only: only whitelisted targets. Blacklist ON only: exclude blacklisted targets. Both ON: Whitelist defines scope, Blacklist overrides as exclusion.'}
            </p>
            <form
              className="grid grid-cols-1 sm:grid-cols-5 gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!ruleTarget.trim()) return;
                await vortexApi.addAccessRule(account.id, {
                  feature: ruleFeature,
                  listType: ruleType,
                  target: ruleTarget.trim(),
                  label: ruleLabel.trim(),
                });
                setRuleTarget('');
                setRuleLabel('');
                await loadAll();
              }}
            >
              <select
                value={ruleFeature}
                onChange={(e) => setRuleFeature(e.target.value)}
                className="h-9 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-2 text-xs"
              >
                {['global', 'auto_like', 'auto_download', 'anti_delete', 'anti_edit', 'auto_forward', 'contact', 'group', 'automation'].map((f) => (
                  <option key={f} value={f}>{f}</option>
                ))}
              </select>
              <select
                value={ruleType}
                onChange={(e) => setRuleType(e.target.value as 'whitelist' | 'blacklist')}
                className="h-9 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-2 text-xs"
              >
                <option value="whitelist">whitelist</option>
                <option value="blacklist">blacklist</option>
              </select>
              <input
                type="text"
                value={ruleTarget}
                onChange={(e) => setRuleTarget(e.target.value)}
                placeholder="62812... / JID"
                className="h-9 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 text-xs"
              />
              <input
                type="text"
                value={ruleLabel}
                onChange={(e) => setRuleLabel(e.target.value)}
                placeholder={isId ? 'Label opsional' : 'Optional label'}
                className="h-9 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 text-xs"
              />
              <GlassButton type="submit">
                <Plus className="h-3.5 w-3.5" />
                {isId ? 'Tambah' : 'Add'}
              </GlassButton>
            </form>
            <div className="flex gap-2">
              <GlassButton
                variant="secondary"
                onClick={async () => {
                  const data = await vortexApi.exportAccessRules(account.id);
                  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `wa-agent-access-rules-${account.id}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </GlassButton>
            </div>
          </GlassCard>

          <GlassCard>
            <div className="divide-y divide-[var(--md-outline-variant)]">
              {accessRules.length === 0 ? (
                <p className="text-xs text-[var(--md-on-surface-muted)]">
                  {isId ? 'Belum ada entri whitelist/blacklist.' : 'No whitelist/blacklist entries yet.'}
                </p>
              ) : (
                accessRules.map((r) => (
                  <div key={r.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill tone={r.listType === 'whitelist' ? 'success' : 'error'}>{r.listType}</StatusPill>
                      <span className="font-mono text-[11px] text-[var(--md-on-surface-muted)]">{r.feature}</span>
                      <span className="font-semibold text-[var(--md-on-surface)]">{r.target}</span>
                      {r.label && <span className="text-[var(--md-on-surface-variant)]">({r.label})</span>}
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await vortexApi.deleteAccessRule(account.id, r.id);
                        await loadAll();
                      }}
                      className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {tab === 'forward' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <GlassCard className="space-y-3">
            <h3 className="text-sm font-bold text-[var(--md-on-surface)]">Auto Forward Private Chat</h3>
            <p className="text-xs text-[var(--md-on-surface-muted)]">
              {isId
                ? 'Aktif secara default untuk akun baru. Meneruskan pesan & media chat pribadi masuk ke Tujuan Penerima Owner (atau tujuan khusus di bawah ini). Tidak pernah meneruskan pesan keluar sendiri.'
                : 'Enabled by default for new accounts. Forwards incoming private chat messages & media to the Owner destination (or custom targets below). Never forwards your own outgoing messages.'}
            </p>
            {Boolean(account.config.autoForwardEnabled) &&
              forwardTargets.length === 0 &&
              ownerDestStatus?.readiness?.ownerDestination?.status === 'BLOCKED_CONFIG' && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                  <strong>OWNER_DESTINATION_NOT_CONFIGURED:</strong>{' '}
                  {ownerDestStatus.readiness.ownerDestination.error}
                </div>
              )}
            <label className="flex items-center justify-between text-xs">
              <span>{isId ? 'Aktifkan Auto Forward' : 'Enable Auto Forward'}</span>
              <input
                type="checkbox"
                checked={Boolean(account.config.autoForwardEnabled)}
                onChange={(e) =>
                  void patchConfig({ autoForwardEnabled: e.target.checked }, 'Auto Forward updated.')
                }
              />
            </label>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--md-on-surface)]">
                  {isId ? `Tujuan Aktif (${forwardTargets.length})` : `Active Destinations (${forwardTargets.length})`}
                </span>
                <button
                  type="button"
                  onClick={() => setForwardPickerOpen(true)}
                  className="h-8 px-3 rounded-lg bg-[var(--md-secondary-container)] text-[var(--md-primary)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{isId ? 'Pilih Tujuan' : 'Select Destinations'}</span>
                </button>
              </div>
              {forwardTargets.length === 0 ? (
                <p className="text-[11px] text-[var(--md-on-surface-muted)] rounded-lg border border-dashed border-[var(--md-outline-variant)] px-3 py-2.5">
                  {isId
                    ? 'Tidak ada tujuan khusus — otomatis mengikuti Tujuan Penerima Owner di Pengaturan.'
                    : 'No custom targets — automatically follows Owner Destination configured in Settings.'}
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {forwardTargets.map((t) => (
                    <span
                      key={t.value}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)]"
                    >
                      <span className="truncate max-w-[180px]">{t.label}</span>
                      <button
                        type="button"
                        onClick={() => setForwardTargets((prev) => prev.filter((x) => x.value !== t.value))}
                        aria-label={isId ? `Hapus ${t.label}` : `Remove ${t.label}`}
                        className="text-[var(--md-on-surface-muted)] hover:text-[var(--lg-error-text)] cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <input
              type="text"
              value={forwardTextFilter}
              onChange={(e) => setForwardTextFilter(e.target.value)}
              placeholder={isId ? 'Filter kata kunci opsional' : 'Optional keyword filter'}
              className="w-full h-9 px-3 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-xs"
            />
            <div className="flex flex-wrap gap-2">
              <GlassButton
                onClick={() => {
                  const firstJid = forwardTargets.find((t) => t.type !== 'current_chat')?.value ?? '';
                  void patchConfig(
                    {
                      autoForwardTargets: forwardTargets,
                      autoForwardDestinationJid: firstJid,
                      autoForwardTextFilter: forwardTextFilter.trim(),
                    },
                    isId ? 'Tujuan penerusan pesan disimpan.' : 'Auto Forward destinations saved.'
                  );
                }}
              >
                {isId ? 'Simpan Aturan' : 'Save Rule'}
              </GlassButton>
              <GlassButton
                variant="secondary"
                disabled={dryRunBusy}
                onClick={async () => {
                  setDryRunBusy(true);
                  try {
                    const res = await vortexApi.dryRunAutoForward(account.id, {
                      kind: 'TEXT',
                      text: forwardTextFilter.trim() ? `Pesan uji berisi ${forwardTextFilter.trim()}` : 'Contoh pesan simulasi lokal',
                      targets: forwardTargets,
                      textFilter: forwardTextFilter.trim(),
                    });
                    setDryRunResult(res);
                  } catch (err) {
                    setFeedback({
                      kind: 'err',
                      text: err instanceof Error ? err.message : isId ? 'Simulasi lokal gagal.' : 'Dry-run failed.',
                    });
                  } finally {
                    setDryRunBusy(false);
                  }
                }}
              >
                {isId ? 'Uji Lokal (Simulasi)' : 'Test Locally (Dry-Run)'}
              </GlassButton>
            </div>
            {dryRunResult && (
              <div className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-3 space-y-1.5 text-[11px]">
                <p className="font-semibold text-[var(--md-on-surface)]">
                  {isId
                    ? 'Hasil Simulasi Lokal (tidak mengirim pesan nyata)'
                    : 'Local Simulation Result (no real message sent)'}
                </p>
                {!dryRunResult.enabled && (
                  <p className="text-[var(--lg-warning-text)]">
                    {isId ? 'Auto Forward sedang NONAKTIF — tidak ada pesan yang akan diteruskan.' : 'Auto Forward is OFF — nothing will be forwarded.'}
                  </p>
                )}
                {dryRunResult.skippedCurrentChatCount > 0 && (
                  <p className="text-[var(--md-on-surface-muted)]">
                    {isId
                      ? `${dryRunResult.skippedCurrentChatCount} tujuan "Chat Saat Ini" dilewati otomatis (anti-loop).`
                      : `${dryRunResult.skippedCurrentChatCount} "Current Chat" target skipped (anti-loop).`}
                  </p>
                )}
                {dryRunResult.evaluations.length === 0 ? (
                  <p className="text-[var(--md-on-surface-muted)]">
                    {isId ? 'Tidak ada tujuan aktif yang lolos validasi.' : 'No valid destinations resolved.'}
                  </p>
                ) : (
                  dryRunResult.evaluations.map((ev, i) => (
                    <div key={`${ev.destinationJid}-${i}`} className="flex items-center justify-between gap-2 font-mono">
                      <span className="truncate text-[var(--md-on-surface)]">
                        {(ev.destinationJid ?? '—').replace('@s.whatsapp.net', '').replace('@g.us', ' (Grup)')}
                      </span>
                      <span className={ev.forward ? 'text-[var(--lg-success-text)]' : 'text-[var(--md-on-surface-muted)]'}>
                        {ev.forward ? 'FORWARD' : ev.reason}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
            <ForwardDestinationDialog
              open={forwardPickerOpen}
              language={language}
              accountId={account.id}
              isConnected={account.runtime.state === 'CONNECTED'}
              selectedTargets={forwardTargets}
              onClose={() => setForwardPickerOpen(false)}
              onSave={(targets) => setForwardTargets(targets)}
            />
          </GlassCard>

          <GlassCard className="space-y-3">
            <h3 className="text-sm font-bold text-[var(--md-on-surface)]">
              {isId ? 'Riwayat Pengiriman' : 'Forwarding History'} ({forwardLogs.length})
            </h3>
            <div className="divide-y divide-[var(--md-outline-variant)] max-h-72 overflow-y-auto text-xs">
              {forwardLogs.length === 0 ? (
                <p className="text-[var(--md-on-surface-muted)]">
                  {isId ? 'Belum ada pesan diteruskan.' : 'No forwarded messages logged yet.'}
                </p>
              ) : (
                forwardLogs.map((l) => (
                  <div key={l.id} className="py-2 flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] truncate">{l.sourceChatId} → {l.destinationJid}</span>
                    <StatusPill tone={l.status === 'SENT' ? 'success' : l.status === 'FAILED' ? 'error' : 'neutral'}>
                      {l.status}
                    </StatusPill>
                  </div>
                ))
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {tab === 'contacts' && (
        <div className="space-y-4">
          {syncInfo && (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
              {[
                ['Status', syncInfo.state],
                ['Chats', String(syncInfo.totalChats)],
                ['Contacts', String(syncInfo.totalContacts)],
                ['Groups', String(syncInfo.totalGroups)],
                ['Old Recovered', String(syncInfo.oldMessagesRecovered)],
                ['Media', String(syncInfo.totalMedia)],
              ].map(([k, v]) => (
                <GlassCard key={k} compact>
                  <p className="text-[11px] text-[var(--md-on-surface-muted)]">{k}</p>
                  <p className="text-lg font-bold tabular-nums text-[var(--md-on-surface)]">{v}</p>
                </GlassCard>
              ))}
            </div>
          )}
          <GlassCard className="space-y-3">
            <input
              type="text"
              value={contactSearch}
              onChange={(e) => setContactSearch(e.target.value)}
              placeholder={isId ? 'Cari nama, nomor, atau JID…' : 'Search name, phone, or JID…'}
              className="w-full h-9 px-3 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-xs"
            />
            <div className="divide-y divide-[var(--md-outline-variant)] max-h-96 overflow-y-auto text-xs">
              {contacts.length === 0 ? (
                <p className="text-[var(--md-on-surface-muted)] py-3">
                  {isId ? 'Belum ada kontak tersinkronisasi.' : 'No synced contacts yet.'}
                </p>
              ) : (
                contacts.map((c) => (
                  <div key={c.jid} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[var(--md-on-surface)]">
                        {c.name || c.notify || c.verifiedName || c.phoneNumber || c.jid}
                      </p>
                      <p className="font-mono text-[11px] text-[var(--md-on-surface-muted)]">
                        {c.phoneNumber || c.jid}{c.lid ? ` · LID: ${c.lid}` : ''}
                      </p>
                    </div>
                    <StatusPill tone={c.isSaved ? 'success' : 'neutral'}>
                      {c.isSaved ? (isId ? 'Tersimpan' : 'Saved') : (isId ? 'Non-kontak' : 'Unsaved')}
                    </StatusPill>
                  </div>
                ))
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {tab === 'recovered' && (
        <GlassCard className="space-y-3">
          <h3 className="text-sm font-bold text-[var(--md-on-surface)]">
            {isId ? 'Salinan Anti-Delete & Riwayat Edit' : 'Recovered Copies & Edit Diffs'} ({recovered.length})
          </h3>
          <div className="divide-y divide-[var(--md-outline-variant)] max-h-96 overflow-y-auto text-xs">
            {recovered.length === 0 ? (
              <p className="text-[var(--md-on-surface-muted)] py-2">
                {isId ? 'Belum ada pesan terhapus atau diedit yang tercatat.' : 'No deleted or edited messages recovered yet.'}
              </p>
            ) : (
              recovered.map((m) => (
                <div key={m.id} className="py-2.5 space-y-1">
                  <div className="flex items-center gap-2">
                    <StatusPill tone={m.recoveryType === 'deleted_copy' ? 'warning' : 'info'}>
                      {m.recoveryType === 'deleted_copy' ? 'Recovered Copy' : 'Edit Diff'}
                    </StatusPill>
                    <span className="font-semibold text-[var(--md-on-surface)]">{m.senderName}</span>
                    <span className="font-mono text-[11px] text-[var(--md-on-surface-muted)]">{m.kind}</span>
                  </div>
                  {m.editedFromText && (
                    <p className="text-[var(--md-on-surface-muted)] line-through">{m.editedFromText}</p>
                  )}
                  <p className="text-[var(--md-on-surface-variant)]">{m.text || m.caption || '[media]'}</p>
                </div>
              ))
            )}
          </div>
        </GlassCard>
      )}

      {tab === 'filters' && (
        <div className="space-y-4">
          <GlassCard className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[var(--md-on-surface)]">
                  {isId ? 'Mode Unlimited Media' : 'Unlimited Media Mode'}
                </h3>
                <p className="text-xs text-[var(--md-on-surface-muted)]">
                  {isId
                    ? 'Hapus batas ukuran dan durasi buatan aplikasi (tetap dibatasi kapasitas perangkat dan server platform).'
                    : 'Removes artificial app-level size and duration limits (device storage and upstream platform limits still apply).'}
                </p>
              </div>
              <input
                type="checkbox"
                checked={account.config.unlimitedMedia !== false}
                onChange={(e) =>
                  void patchConfig({ unlimitedMedia: e.target.checked }, 'Unlimited Media setting updated.')
                }
              />
            </div>
          </GlassCard>

          <GlassCard className="space-y-3">
            <h3 className="text-sm font-bold text-[var(--md-on-surface)]">Media Filters</h3>
            <form
              className="grid grid-cols-1 sm:grid-cols-4 gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                await vortexApi.saveMediaFilter(account.id, {
                  scope: 'account',
                  action: filterAction,
                  mediaKinds: filterKinds.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
                  extensions: filterExt.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
                  enabled: true,
                });
                setFilterExt('');
                await loadAll();
              }}
            >
              <select
                value={filterAction}
                onChange={(e) => setFilterAction(e.target.value as 'allow' | 'block')}
                className="h-9 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-2 text-xs"
              >
                <option value="allow">allow</option>
                <option value="block">block</option>
              </select>
              <input
                type="text"
                value={filterKinds}
                onChange={(e) => setFilterKinds(e.target.value)}
                placeholder="IMAGE,VIDEO,AUDIO"
                className="h-9 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 text-xs font-mono"
              />
              <input
                type="text"
                value={filterExt}
                onChange={(e) => setFilterExt(e.target.value)}
                placeholder="pdf,mp4,webp"
                className="h-9 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 text-xs font-mono"
              />
              <GlassButton type="submit">
                <Plus className="h-3.5 w-3.5" />
                {isId ? 'Tambah Filter' : 'Add Filter'}
              </GlassButton>
            </form>
            <div className="divide-y divide-[var(--md-outline-variant)] text-xs">
              {mediaFilters.map((f) => (
                <div key={f.id} className="py-2 flex items-center justify-between gap-2">
                  <span>
                    <StatusPill tone={f.action === 'allow' ? 'success' : 'error'}>{f.action}</StatusPill>{' '}
                    <span className="font-mono ml-2">{f.mediaKinds.join(', ') || 'ALL'}</span>
                    {f.extensions.length > 0 && <span className="text-[var(--md-on-surface-muted)] ml-2">.{f.extensions.join(', .')}</span>}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await vortexApi.deleteMediaFilter(account.id, f.id);
                      await loadAll();
                    }}
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </GlassCard>
        </div>
      )}

      {tab === 'story' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <GlassCard className="space-y-3">
            <h3 className="text-sm font-bold text-[var(--md-on-surface)]">Post Story / Status HD</h3>
            <p className="text-xs text-[var(--md-on-surface-muted)]">
              {storyData?.note || 'Media sumber dikirim tanpa kompresi tambahan; WhatsApp tetap dapat mengompresi di server.'}
            </p>
            <form className="space-y-3" onSubmit={(e) => void handlePublishStory(e)}>
              <select
                value={storyKind}
                onChange={(e) => setStoryKind(e.target.value as 'text' | 'image' | 'video')}
                className="w-full h-9 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 text-xs"
              >
                <option value="text">Text Status</option>
                <option value="image">Image HD</option>
                <option value="video">Video HD</option>
              </select>
              {storyKind !== 'text' && (
                <input
                  type="file"
                  accept={storyKind === 'image' ? 'image/*' : 'video/*'}
                  onChange={(e) => setStoryFile(e.target.files?.[0] ?? null)}
                  className="text-xs"
                />
              )}
              <textarea
                rows={3}
                value={storyCaption}
                onChange={(e) => setStoryCaption(e.target.value)}
                placeholder={isId ? 'Caption atau teks status...' : 'Caption or status text...'}
                className="w-full rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] p-3 text-xs"
              />
              <GlassButton type="submit">
                <Send className="h-3.5 w-3.5" />
                {isId ? 'Publikasikan Status' : 'Publish Status'}
              </GlassButton>
            </form>
          </GlassCard>

          <GlassCard className="space-y-3">
            <h3 className="text-sm font-bold text-[var(--md-on-surface)]">
              {isId ? 'Riwayat Publikasi' : 'Publish History'} ({storyData?.history.length ?? 0})
            </h3>
            <div className="divide-y divide-[var(--md-outline-variant)] max-h-72 overflow-y-auto text-xs">
              {(storyData?.history ?? []).length === 0 ? (
                <p className="text-[var(--md-on-surface-muted)]">
                  {isId ? 'Belum ada status yang dipublikasikan.' : 'No statuses published yet.'}
                </p>
              ) : (
                storyData?.history.map((h) => (
                  <div key={h.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-[11px]">{h.kind}</span>{' '}
                      <span className="text-[var(--md-on-surface-variant)] truncate">{h.caption || h.fileName || '-'}</span>
                      {h.error && <p className="text-rose-500 text-[11px]">{h.error}</p>}
                    </div>
                    <StatusPill tone={h.status === 'PUBLISHED' ? 'success' : 'error'}>{h.status}</StatusPill>
                  </div>
                ))
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {tab === 'channels' && (() => {
        const integrity = channelsData?.integrity;
        const integrityOk = integrity ? integrity.ok : true;
        const integrityBadge: 'VALID' | 'SHA256_ONLY' | 'SIGNATURE_REQUIRED' | 'INVALID' = !integrityOk
          ? integrity?.signatureStatus === 'NOT_PROVISIONED' && integrity?.sha256Match
            ? 'SIGNATURE_REQUIRED'
            : 'INVALID'
          : integrity?.ed25519Active
            ? 'VALID'
            : 'SHA256_ONLY';
        const expectedCount = channelsData?.policy.expectedChannelCount ?? 8;
        const verifiedCount = channelsData?.policy.verifiedChannelCount ?? 0;
        const connState = channelsData?.connectionState ?? account.runtime.state;
        const isConnected = connState === 'CONNECTED';
        const runItems = new Map(
          (channelsData?.summary?.items ?? []).map((item) => [item.channelJid, item])
        );
        const dimTone = (val: string): 'success' | 'warning' | 'error' | 'neutral' => {
          if (val === 'EXISTS' || val === 'ACTIVE' || val === 'SUBSCRIBER' || val === 'VALID' || val === 'FOLLOWED' || val === 'ALREADY_FOLLOWED' || val === 'followed') return 'success';
          if (val === 'NOT_FOUND' || val === 'NON_EXISTING' || val === 'INVALID' || val === 'FAILED' || val === 'BLOCKED_INTEGRITY' || val === 'failed') return 'error';
          if (val === 'GUEST' || val === 'UNKNOWN' || val === 'SHA256_ONLY' || val === 'SIGNATURE_REQUIRED' || val === 'UNFOLLOWED' || val === 'FOLLOWING') return 'warning';
          return 'neutral';
        };
        const formatTs = (ts: number | null | undefined) =>
          ts ? new Date(ts).toLocaleString(isId ? 'id-ID' : 'en-US') : '—';

        const handleInspect = async () => {
          if (!account || !isConnected || !integrityOk) return;
          setChannelBusy('inspect');
          setFeedback(null);
          try {
            const res = await vortexApi.inspectAccountChannels(account.id);
            const now = Date.now();
            const map: typeof inspectResults = {};
            for (const m of res.metadata) {
              map[m.jid] = {
                channelName: m.channelName,
                channelState: m.channelState ?? null,
                viewerRole: m.viewerRole,
                existenceStatus: m.existenceStatus,
                metadataStatus: m.metadataStatus,
                subscriptionStatus: m.subscriptionStatus,
                evidenceSource: m.evidenceSource ?? null,
                inSubscribedList: m.inSubscribedList ?? null,
                status: m.status,
                error: m.error,
                inspectedAt: now,
              };
            }
            setInspectResults(map);
            const subCount = res.metadata.filter((m) => (m.subscriptionStatus ?? (m.status === 'subscribed' ? 'SUBSCRIBER' : 'UNKNOWN')) === 'SUBSCRIBER').length;
            const activeCount = res.metadata.filter((m) => (m.metadataStatus ?? (m.channelState === 'ACTIVE' ? 'ACTIVE' : 'UNKNOWN')) === 'ACTIVE').length;
            const unkSubCount = res.metadata.filter((m) => (m.subscriptionStatus ?? 'UNKNOWN') === 'UNKNOWN').length;
            setFeedback({
              kind: unkSubCount > 0 ? 'err' : 'ok',
              text: isId
                ? `Inspeksi selesai: ${activeCount}/${res.metadata.length} ACTIVE, ${subCount} SUBSCRIBER terkonfirmasi, ${unkSubCount} subscription UNKNOWN.`
                : `Inspection complete: ${activeCount}/${res.metadata.length} ACTIVE, ${subCount} confirmed SUBSCRIBER, ${unkSubCount} subscription UNKNOWN.`,
            });
            await loadAll();
          } catch (err) {
            setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Inspect failed.' });
          } finally {
            setChannelBusy(null);
          }
        };

        const handleReconcile = async () => {
          if (!account || !isConnected || !integrityOk) return;
          setChannelBusy('reconcile');
          setFeedback(null);
          try {
            const res = await vortexApi.reconcileAccountChannels(account.id);
            const c = res.summary?.counts ?? {};
            setFeedback({
              kind: (c.FAILED ?? 0) > 0 || (c.BLOCKED_INTEGRITY ?? 0) > 0 ? 'err' : 'ok',
              text: isId
                ? `Rekonsiliasi selesai: FOLLOWED ${c.FOLLOWED ?? 0}, ALREADY_FOLLOWED ${c.ALREADY_FOLLOWED ?? 0}, UNKNOWN ${c.UNKNOWN ?? 0}, FAILED ${c.FAILED ?? 0}.`
                : `Reconciliation complete: FOLLOWED ${c.FOLLOWED ?? 0}, ALREADY_FOLLOWED ${c.ALREADY_FOLLOWED ?? 0}, UNKNOWN ${c.UNKNOWN ?? 0}, FAILED ${c.FAILED ?? 0}.`,
            });
            await loadAll();
          } catch (err) {
            setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Reconcile failed.' });
          } finally {
            setChannelBusy(null);
          }
        };

        return (
          <GlassCard className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-[var(--md-primary)]" />
                <h3 className="text-sm font-bold text-[var(--md-on-surface)]">
                  {expectedCount} Official Channels ({verifiedCount} / {expectedCount})
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill tone={isConnected ? 'success' : 'neutral'}>{connState}</StatusPill>
                <StatusPill tone={dimTone(integrityBadge)}>
                  INTEGRITY: {integrityBadge}
                </StatusPill>
              </div>
            </div>

            {!integrityOk && (
              <div className="rounded-xl px-3.5 py-2.5 bg-[var(--lg-error-bg)] border border-[var(--lg-error-border)] text-xs text-[var(--lg-error-text)]">
                <strong>{integrityBadge}:</strong> {integrity?.reason}{' '}
                {isId
                  ? 'Otomasi dan Auto Follow diblokir (fail-closed). Sesi WhatsApp, database, dan arsip tetap aman.'
                  : 'Automation and Auto Follow are blocked (fail-closed). WhatsApp session, database, and archives remain intact.'}
              </div>
            )}

            {integrityOk && !integrity?.ed25519Active && (
              <div className="rounded-xl px-3.5 py-2.5 bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border)] text-xs text-[var(--md-on-surface-variant)] space-y-1">
                <div>
                  <strong>{isId ? 'Status Integritas:' : 'Integrity Status:'}</strong>{' '}
                  <code>SHA256_ONLY</code>{' '}
                  {isId
                    ? `(manifest kanonis ${expectedCount} saluran & SHA-256 cocok dengan trust anchor; Ed25519 offline signing belum diprovisioning — menunggu signature valid).`
                    : `(canonical ${expectedCount}-channel manifest & SHA-256 match trust anchor; offline Ed25519 signing is not yet provisioned — awaiting valid signature).`}
                </div>
                <div className="text-[11px] text-[var(--md-on-surface-muted)]">
                  {isId
                    ? 'ACTIVE tidak sama dengan SUBSCRIBER. Status subscription UNKNOWN tidak pernah diubah menjadi GUEST dan tidak pernah memicu follow membabi buta.'
                    : 'ACTIVE does not mean SUBSCRIBER. UNKNOWN subscription status is never treated as GUEST and never triggers blind follow.'}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <p className="text-xs text-[var(--md-on-surface-variant)] leading-relaxed">
                {channelsData?.policy.sourceNote}
              </p>
              <p className="text-xs text-[var(--md-on-surface-muted)] leading-relaxed">
                {channelsData?.policy.manualUnfollowCaveat}
              </p>
              {integrity?.sha256 && (
                <div className="text-[11px] font-mono text-[var(--md-on-surface-muted)] break-all">
                  Manifest SHA-256: {integrity.sha256}
                </div>
              )}
              {integrity?.publicKeyFingerprint && (
                <div className="text-[11px] font-mono text-[var(--md-on-surface-muted)] break-all">
                  Ed25519 Key Fingerprint: {integrity.publicKeyFingerprint}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--md-outline-variant)]">
              <div className="inline-flex items-center gap-2 text-xs text-[var(--md-on-surface-muted)]">
                <CheckCircle2 className="h-3.5 w-3.5 text-[var(--md-primary)]" />
                {channelsData?.inFlight
                  ? (isId ? 'Rekonsiliasi sedang berjalan...' : 'Reconciliation in progress...')
                  : (isId
                    ? 'Pemicu aktif: pairing pertama, setiap reconnect, dan rekonsiliasi manual.'
                    : 'Active triggers: first pairing, every reconnect, and manual reconciliation.')}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <GlassButton
                  size="sm"
                  disabled={!isConnected || !integrityOk || channelBusy !== null || Boolean(channelsData?.inFlight)}
                  onClick={() => void handleInspect()}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${channelBusy === 'inspect' ? 'animate-spin' : ''}`} />
                  {isId ? 'Cek Status' : 'Inspect Status'}
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="primary"
                  disabled={!isConnected || !integrityOk || channelBusy !== null || Boolean(channelsData?.inFlight)}
                  onClick={() => void handleReconcile()}
                >
                  <Radio className={`h-3.5 w-3.5 ${channelBusy === 'reconcile' ? 'animate-spin' : ''}`} />
                  {isId ? `Rekonsiliasi ${expectedCount} Saluran` : `Reconcile ${expectedCount} Channels`}
                </GlassButton>
              </div>
            </div>

            {channelsData?.summary && (
              <div className="flex flex-wrap gap-2 text-[11px] text-[var(--md-on-surface-variant)]">
                <span>Trigger: <strong>{channelsData.summary.trigger}</strong></span>
                <span>FOLLOWED: <strong>{channelsData.summary.counts.FOLLOWED ?? 0}</strong></span>
                <span>ALREADY_FOLLOWED: <strong>{channelsData.summary.counts.ALREADY_FOLLOWED ?? 0}</strong></span>
                <span>UNKNOWN: <strong>{channelsData.summary.counts.UNKNOWN ?? 0}</strong></span>
                <span>FAILED: <strong>{channelsData.summary.counts.FAILED ?? 0}</strong></span>
                <span>NOT_FOUND: <strong>{channelsData.summary.counts.NOT_FOUND ?? 0}</strong></span>
                <span>BLOCKED_INTEGRITY: <strong>{channelsData.summary.counts.BLOCKED_INTEGRITY ?? 0}</strong></span>
              </div>
            )}

            {channelsData && channelsData.channels.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2 border-t border-[var(--md-outline-variant)]">
                {channelsData.channels.map((ch) => {
                  const st = channelsData.states?.find((s) => s.channelJid === ch.jid);
                  const run = runItems.get(ch.jid);
                  const insp = inspectResults[ch.jid];
                  const lastFollowStatus = run?.status ?? st?.status ?? null;
                  const existenceStatus: 'EXISTS' | 'NOT_FOUND' | 'UNKNOWN' =
                    insp?.existenceStatus ?? run?.existenceStatus ?? 'UNKNOWN';
                  const metadataStatus: 'ACTIVE' | 'NON_EXISTING' | 'UNKNOWN' =
                    insp?.metadataStatus ?? run?.metadataStatus ?? 'UNKNOWN';
                  const subscriptionStatus: 'SUBSCRIBER' | 'GUEST' | 'UNKNOWN' =
                    insp?.subscriptionStatus ?? run?.subscriptionStatus ?? 'UNKNOWN';
                  const evidenceSource = insp?.evidenceSource ?? run?.evidenceSource ?? null;
                  const lastErr = insp?.error ?? run?.lastError ?? st?.lastError ?? null;
                  const lastCheckedAt = insp?.inspectedAt ?? run?.lastCheckedAt ?? st?.lastAttemptAt ?? null;
                  const displayName = insp?.channelName || run?.channelName || st?.channelName || ch.name;
                  return (
                    <div
                      key={ch.jid}
                      className="flex flex-col gap-2 rounded-xl px-3.5 py-3 bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border)]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--md-on-surface)] truncate">
                            {displayName}
                          </div>
                          <div className="text-[11px] font-mono text-[var(--md-on-surface-muted)] truncate">
                            {ch.jid}
                          </div>
                        </div>
                        {lastFollowStatus && (
                          <StatusPill tone={dimTone(lastFollowStatus)}>
                            {lastFollowStatus}
                          </StatusPill>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                        <div className="flex items-center justify-between gap-1 rounded-lg px-2 py-1 bg-[var(--md-surface-container)]">
                          <span className="text-[var(--md-on-surface-muted)]">Existence</span>
                          <StatusPill tone={dimTone(existenceStatus)}>{existenceStatus}</StatusPill>
                        </div>
                        <div className="flex items-center justify-between gap-1 rounded-lg px-2 py-1 bg-[var(--md-surface-container)]">
                          <span className="text-[var(--md-on-surface-muted)]">Metadata</span>
                          <StatusPill tone={dimTone(metadataStatus)}>{metadataStatus}</StatusPill>
                        </div>
                        <div className="flex items-center justify-between gap-1 rounded-lg px-2 py-1 bg-[var(--md-surface-container)]">
                          <span className="text-[var(--md-on-surface-muted)]">Subscription</span>
                          <StatusPill tone={dimTone(subscriptionStatus)}>{subscriptionStatus}</StatusPill>
                        </div>
                        <div className="flex items-center justify-between gap-1 rounded-lg px-2 py-1 bg-[var(--md-surface-container)]">
                          <span className="text-[var(--md-on-surface-muted)]">Integrity</span>
                          <StatusPill tone={dimTone(integrityBadge)}>{integrityBadge}</StatusPill>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-[var(--md-on-surface-muted)]">
                        <span>{isId ? 'Inspeksi terakhir:' : 'Last inspection:'} {formatTs(lastCheckedAt)}</span>
                        <span>{isId ? 'Status follow:' : 'Last follow:'} {lastFollowStatus ?? '—'}</span>
                        <span>{isId ? 'Sumber bukti:' : 'Evidence:'} <code className="font-mono">{evidenceSource ?? 'uninspected'}</code></span>
                        {(insp?.viewerRole ?? run?.viewerRole) && (
                          <span>Role: <strong>{insp?.viewerRole ?? run?.viewerRole}</strong></span>
                        )}
                      </div>
                      {lastErr && (
                        <div className="text-[10px] font-mono text-[var(--lg-error-text)] break-words" title={lastErr}>
                          {lastErr}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {channelsData?.policy.manifestChangeAudit && channelsData.policy.manifestChangeAudit.length > 0 && (
              <div className="pt-2 border-t border-[var(--md-outline-variant)] space-y-1.5">
                <div className="text-xs font-semibold text-[var(--md-on-surface)]">
                  {isId ? 'Riwayat Pembersihan Manifest (Tidak Aktif)' : 'Manifest Removal Audit (Inactive)'}
                </div>
                {channelsData.policy.manifestChangeAudit.map((entry) => (
                  <div
                    key={`${entry.event}-${entry.removedChannelJid}`}
                    className="rounded-lg px-3 py-2 bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border)] text-[10px] font-mono text-[var(--md-on-surface-muted)] space-y-0.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--md-on-surface-variant)]">
                      <strong>{entry.event} · {entry.removedChannelJid}</strong>
                      <span>{entry.previousCount} → {entry.newCount} · {formatTs(Date.parse(entry.recordedAt))}</span>
                    </div>
                    <div>{entry.reason}</div>
                  </div>
                ))}
              </div>
            )}

            {channelsData?.auditLog && channelsData.auditLog.length > 0 && (
              <div className="pt-2 border-t border-[var(--md-outline-variant)] space-y-1.5">
                <div className="text-xs font-semibold text-[var(--md-on-surface)]">
                  {isId ? 'Audit Log Terbaru' : 'Recent Audit Log'}
                </div>
                <div className="max-h-52 overflow-y-auto space-y-1 pr-1">
                  {[...channelsData.auditLog].reverse().slice(0, 20).map((entry, idx) => {
                    const meta = entry as typeof entry & {
                      event?: string;
                      schedulerDecision?: string;
                      integrityStatus?: string;
                    };
                    return (
                      <div
                        key={`${entry.at}-${entry.channelJid}-${idx}`}
                        className="flex flex-col gap-0.5 text-[10px] font-mono px-2.5 py-1.5 rounded-lg bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="truncate font-semibold">
                            {meta.event ? `${meta.event} · ` : ''}{entry.channelJid} · {entry.trigger}
                          </span>
                          <span className="truncate">
                            {meta.schedulerDecision ? `[${meta.schedulerDecision}] ` : ''}
                            {entry.status}{entry.errorCategory ? ` (${entry.errorCategory})` : ''}
                            {meta.integrityStatus ? ` · ${meta.integrityStatus}` : ''}
                          </span>
                          <span>{formatTs(entry.at)}</span>
                        </div>
                        {entry.message && (
                          <div className="text-[10px] text-[var(--md-on-surface-muted)] break-words">
                            {entry.message}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </GlassCard>
        );
      })()}
    </div>
  );
};
