import React, { useEffect, useState } from 'react';
import { Plus, Shield, Users } from 'lucide-react';
import type { Language } from '../core/designTokens';
import { vortexApi, type AccountWithRuntimeDto, type GroupPolicyDto } from '../core/apiClient';
import { GlassButton, GlassCard, GlassToggle } from './LiquidGlass';

export interface GroupManagementViewProps {
  language: Language;
  accounts: AccountWithRuntimeDto[];
  selectedAccountId: string | null;
  onSelectAccount: (id: string) => void;
}

export function GroupManagementView({
  language,
  accounts,
  selectedAccountId,
  onSelectAccount,
}: GroupManagementViewProps) {
  const isId = language === 'id';
  const account = accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null;
  const [policies, setPolicies] = useState<GroupPolicyDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newGroupJid, setNewGroupJid] = useState('');
  const [newPrefixes, setNewPrefixes] = useState('');

  const loadPolicies = async (accountId: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await vortexApi.listGroupPolicies(accountId);
      setPolicies(res.policies);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading group policies.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (account) void loadPolicies(account.id);
  }, [account?.id]);

  const handleAddGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account || !newGroupJid.trim()) return;
    setError(null);
    try {
      const prefixes = newPrefixes
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await vortexApi.updateGroupPolicy(account.id, newGroupJid.trim(), {
        antilink: true,
        antispam: false,
        antitoxic: false,
        pdm: false,
        antifakePrefixes: prefixes,
      });
      setNewGroupJid('');
      setNewPrefixes('');
      await loadPolicies(account.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed saving group policy.');
    }
  };

  const handlePatch = async (
    groupJid: string,
    patch: Partial<Pick<GroupPolicyDto, 'antilink' | 'antispam' | 'antitoxic' | 'pdm'>>
  ) => {
    if (!account) return;
    try {
      const res = await vortexApi.updateGroupPolicy(account.id, groupJid, patch);
      setPolicies((prev) => prev.map((p) => (p.groupJid === groupJid ? res.policy : p)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed updating group policy.');
    }
  };

  if (!account) {
    return (
      <GlassCard className="py-12 text-center space-y-2">
        <Users className="h-8 w-8 mx-auto text-[var(--md-on-surface-muted)]" />
        <p className="text-sm text-[var(--md-on-surface-muted)]">
          {isId ? 'Tambahkan akun WhatsApp terlebih dahulu untuk mengatur kebijakan grup.' : 'Add a WhatsApp account first to configure group policies.'}
        </p>
      </GlassCard>
    );
  }

  return (
    <div className="space-y-6">
      <GlassCard elevated className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[var(--md-on-surface)] flex items-center gap-2">
              <Users className="h-5 w-5 text-[var(--md-primary)]" />
              {isId ? 'Manajemen Grup & Kebijakan SQLite' : 'Group Management & SQLite Policies'}
            </h2>
            <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
              {isId
                ? 'Aturan antilink, antispam, antitoxic, PDM, dan antifake disimpan langsung ke SQLite per akun. Aksi peserta (kick/promote/invite) membutuhkan socket WhatsApp aktif.'
                : 'Antilink, antispam, antitoxic, PDM, and antifake rules persist in SQLite per account. Participant actions (kick/promote/invite) require an active WhatsApp socket.'}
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
        </div>

        <form onSubmit={(e) => void handleAddGroup(e)} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-2 border-t border-[var(--md-outline-variant)]">
          <input
            type="text"
            value={newGroupJid}
            onChange={(e) => setNewGroupJid(e.target.value)}
            placeholder="120363000000000000@g.us"
            className="md:col-span-6 h-10 px-3.5 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-sm font-mono text-[var(--md-on-surface)]"
          />
          <input
            type="text"
            value={newPrefixes}
            onChange={(e) => setNewPrefixes(e.target.value)}
            placeholder={isId ? 'Prefix antifake (mis. 91,44)' : 'Antifake prefixes (e.g. 91,44)'}
            className="md:col-span-4 h-10 px-3.5 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-sm font-mono text-[var(--md-on-surface)]"
          />
          <GlassButton type="submit" variant="primary" className="md:col-span-2" icon={<Plus className="h-4 w-4" />}>
            {isId ? 'Simpan' : 'Add'}
          </GlassButton>
        </form>
      </GlassCard>

      {error && (
        <GlassCard compact className="border-[#E11D48]/35 text-xs text-[var(--lg-error-text)]">
          {error}
        </GlassCard>
      )}

      {loading ? (
        <GlassCard compact className="text-xs text-[var(--md-on-surface-muted)]">
          {isId ? 'Memuat kebijakan grup…' : 'Loading group policies…'}
        </GlassCard>
      ) : policies.length === 0 ? (
        <GlassCard className="py-10 text-center space-y-2">
          <Shield className="h-7 w-7 mx-auto text-[var(--md-on-surface-muted)]" />
          <p className="text-sm text-[var(--md-on-surface-muted)]">
            {isId
              ? 'Belum ada kebijakan grup terdaftar untuk akun ini. Tambahkan JID grup di atas atau gunakan perintah .antilink / .antispam di WhatsApp.'
              : 'No group policies configured for this account yet. Add a group JID above or use .antilink / .antispam in WhatsApp.'}
          </p>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {policies.map((policy) => (
            <GlassCard key={policy.groupJid} className="space-y-2">
              <div className="pb-2 border-b border-[var(--md-outline-variant)]">
                <p className="text-sm font-mono font-semibold text-[var(--md-on-surface)] break-all">{policy.groupJid}</p>
                <p className="text-[11px] text-[var(--md-on-surface-muted)] mt-0.5">
                  {policy.antifakePrefixes.length > 0
                    ? `Antifake: ${policy.antifakePrefixes.join(', ')}`
                    : isId
                      ? 'Antifake: nonaktif'
                      : 'Antifake: none'}
                </p>
              </div>
              <GlassToggle
                id={`gp-al-${policy.groupJid}`}
                label="Anti-Link"
                checked={policy.antilink}
                onChange={(v) => void handlePatch(policy.groupJid, { antilink: v })}
              />
              <GlassToggle
                id={`gp-as-${policy.groupJid}`}
                label="Anti-Spam"
                checked={policy.antispam}
                onChange={(v) => void handlePatch(policy.groupJid, { antispam: v })}
              />
              <GlassToggle
                id={`gp-at-${policy.groupJid}`}
                label="Anti-Toxic"
                checked={policy.antitoxic}
                onChange={(v) => void handlePatch(policy.groupJid, { antitoxic: v })}
              />
              <GlassToggle
                id={`gp-pdm-${policy.groupJid}`}
                label={isId ? 'PDM (Promote/Demote Monitor)' : 'PDM (Promote/Demote Monitor)'}
                checked={policy.pdm}
                onChange={(v) => void handlePatch(policy.groupJid, { pdm: v })}
              />
            </GlassCard>
          ))}
        </div>
      )}
    </div>
  );
}
