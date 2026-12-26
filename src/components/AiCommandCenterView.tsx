import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  Check,
  KeyRound,
  Layers,
  Network,
  Play,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Zap,
} from 'lucide-react';
import type { Language } from '../core/designTokens';
import { vortexApi } from '../core/apiClient';
import { GlassButton, GlassCard } from './LiquidGlass';

type CommandTab =
  | 'keys'
  | 'agents'
  | 'orchestrator'
  | 'mcp'
  | 'tools'
  | 'optimizer'
  | 'history';

export interface AiCommandCenterViewProps {
  language: Language;
  accountId?: string | null;
  onLog: (level: 'AI' | 'ERROR' | 'INFO', message: string) => void;
}

const PROVIDER_IDS = [
  'gemini',
  'groq',
  'openrouter',
  'mistral',
  'cohere',
  'sambanova',
  'nvidia_nim',
  'cerebras',
  'huggingface',
  'cloudflare_ai',
  'ollama',
  'local_openai',
  'custom_openai',
];

export function AiCommandCenterView({
  language,
  accountId,
  onLog,
}: AiCommandCenterViewProps) {
  const isId = language === 'id';
  const [tab, setTab] = useState<CommandTab>('keys');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Multi API Keys
  const [credentials, setCredentials] = useState<Array<Record<string, unknown>>>([]);
  const [credProvider, setCredProvider] = useState('gemini');
  const [credLabel, setCredLabel] = useState('');
  const [credSecret, setCredSecret] = useState('');
  const [credPriority, setCredPriority] = useState(10);

  // Agents & Orchestrator
  const [agents, setAgents] = useState<Array<Record<string, unknown>>>([]);
  const [orchPrompt, setOrchPrompt] = useState('');
  const [orchMode, setOrchMode] = useState<'SIMPLE' | 'SMART' | 'EXPERT' | 'CONSENSUS'>('SMART');
  const [orchConsent, setOrchConsent] = useState(false);
  const [orchResult, setOrchResult] = useState<Record<string, unknown> | null>(null);
  const [runs, setRuns] = useState<Array<Record<string, unknown>>>([]);

  // Optimizer
  const [analytics, setAnalytics] = useState<{
    cachedEntries: number;
    totalCacheHits: number;
    estimatedTokensSavedByCache: number;
    totalRuns: number;
    avgTokensPerRun: number;
    cacheHitRate: number;
  } | null>(null);

  // MCP
  const [connectors, setConnectors] = useState<Array<Record<string, unknown>>>([]);
  const [servers, setServers] = useState<Array<Record<string, unknown>>>([]);
  const [tools, setTools] = useState<Array<Record<string, unknown>>>([]);
  const [mcpName, setMcpName] = useState('');
  const [mcpTransport, setMcpTransport] = useState<'streamable_http' | 'stdio'>('streamable_http');
  const [mcpEndpoint, setMcpEndpoint] = useState('');

  const refreshAll = async (targetAccountId: string) => {
    setError(null);
    try {
      const [c, a, r, opt, con, srv, tl] = await Promise.all([
        vortexApi.listAiCredentials(targetAccountId),
        vortexApi.listAiAgents(targetAccountId),
        vortexApi.listOrchestrationRuns(targetAccountId),
        vortexApi.getOptimizerAnalytics(targetAccountId),
        vortexApi.getMcpConnectors(targetAccountId),
        vortexApi.listMcpServers(targetAccountId),
        vortexApi.listMcpTools(targetAccountId),
      ]);
      setCredentials(c.credentials);
      setAgents(a.agents);
      setRuns(r.runs);
      setAnalytics(opt);
      setConnectors(con.connectors);
      setServers(srv.servers);
      setTools(tl.tools);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AI Command Center data.');
    }
  };

  useEffect(() => {
    if (!accountId) return;
    void refreshAll(accountId);
  }, [accountId]);

  if (!accountId) {
    return (
      <GlassCard className="py-10 text-center text-sm text-[var(--md-on-surface-variant)]">
        {isId ? 'Pilih akun terlebih dahulu untuk membuka AI Command Center.' : 'Select an account to open AI Command Center.'}
      </GlassCard>
    );
  }

  const tabs: Array<{ id: CommandTab; label: string; icon: React.ReactNode }> = [
    { id: 'keys', label: isId ? 'Multi API Keys' : 'Multi API Keys', icon: <KeyRound className="h-3.5 w-3.5" /> },
    { id: 'agents', label: isId ? 'Agent Builder' : 'Agent Builder', icon: <Bot className="h-3.5 w-3.5" /> },
    { id: 'orchestrator', label: 'Orchestrator', icon: <Layers className="h-3.5 w-3.5" /> },
    { id: 'mcp', label: 'MCP Servers', icon: <Network className="h-3.5 w-3.5" /> },
    { id: 'tools', label: 'MCP Tools', icon: <Shield className="h-3.5 w-3.5" /> },
    { id: 'optimizer', label: 'Token Optimizer', icon: <Zap className="h-3.5 w-3.5" /> },
    { id: 'history', label: isId ? 'Riwayat Run' : 'History', icon: <Activity className="h-3.5 w-3.5" /> },
  ];

  const handleAddCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!credLabel.trim() || !credSecret.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await vortexApi.addAiCredential(accountId, {
        providerId: credProvider,
        label: credLabel.trim(),
        secret: credSecret.trim(),
        priority: credPriority,
      });
      setCredLabel('');
      setCredSecret('');
      onLog('AI', `Saved encrypted credential for ${credProvider}`);
      await refreshAll(accountId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save credential.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunOrchestrator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orchPrompt.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await vortexApi.runOrchestrator(accountId, {
        prompt: orchPrompt.trim(),
        mode: orchMode,
        consentGranted: orchConsent,
      });
      setOrchResult(res);
      onLog('AI', `Orchestrator (${orchMode}) finished: ${String(res.status ?? 'ok')}`);
      await refreshAll(accountId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Orchestration failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcpName.trim() || !mcpEndpoint.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await vortexApi.addMcpServer(accountId, {
        name: mcpName.trim(),
        transport: mcpTransport,
        endpointOrCmd: mcpEndpoint.trim(),
      });
      setMcpName('');
      setMcpEndpoint('');
      onLog('INFO', `Registered MCP server "${mcpName.trim()}" (pending explicit approval)`);
      await refreshAll(accountId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register MCP server.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)]">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                tab === t.id
                  ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                  : 'text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
        <GlassButton size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={() => void refreshAll(accountId)}>
          {isId ? 'Muat Ulang' : 'Refresh'}
        </GlassButton>
      </div>

      {error && (
        <div className="rounded-xl border border-[#E11D48]/30 bg-[#E11D48]/10 px-4 py-2.5 text-xs text-[var(--lg-error-text)]">
          {error}
        </div>
      )}

      {tab === 'keys' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <GlassCard className="lg:col-span-5 space-y-3">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Tambah Credential Terenkripsi' : 'Add Encrypted Credential'}
            </h3>
            <p className="text-xs text-[var(--md-on-surface-variant)]">
              {isId
                ? 'Simpan banyak API key terpisah per provider (AES-256-GCM server-side). Multi-key tidak menggabungkan kuota atau melewati batas billing provider.'
                : 'Store unlimited separate API keys per provider (AES-256-GCM server-side). Multiple keys do not merge provider quotas or bypass billing restrictions.'}
            </p>
            <form onSubmit={handleAddCredential} className="space-y-3">
              <select
                value={credProvider}
                onChange={(e) => setCredProvider(e.target.value)}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
              >
                {PROVIDER_IDS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
              <input
                type="text"
                value={credLabel}
                onChange={(e) => setCredLabel(e.target.value)}
                placeholder={isId ? 'Label (mis. Gemini Personal A)' : 'Label (e.g. Gemini Personal A)'}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
              />
              <input
                type="password"
                value={credSecret}
                onChange={(e) => setCredSecret(e.target.value)}
                placeholder={isId ? 'Secret API key (tidak pernah ditampilkan lagi)' : 'Secret API key (masked after saving)'}
                className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
              />
              <div className="flex items-center gap-2">
                <label className="text-xs text-[var(--md-on-surface-variant)] shrink-0">Priority</label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={credPriority}
                  onChange={(e) => setCredPriority(Number(e.target.value) || 10)}
                  className="w-24 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-1.5 text-sm font-mono tabular-nums text-[var(--md-on-surface)]"
                />
                <GlassButton type="submit" disabled={busy} icon={<Plus className="h-4 w-4" />}>
                  {isId ? 'Simpan' : 'Save'}
                </GlassButton>
              </div>
            </form>
          </GlassCard>

          <GlassCard className="lg:col-span-7 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
                {isId ? 'Daftar Credential' : 'Stored Credentials'} ({credentials.length})
              </h3>
            </div>
            {credentials.length === 0 ? (
              <p className="text-xs text-[var(--md-on-surface-muted)] py-6 text-center">
                {isId ? 'Belum ada credential multi-key tambahan. Key lama di Provider Center tetap kompatibel.' : 'No multi-key entries yet. Existing Provider Center keys remain backward-compatible.'}
              </p>
            ) : (
              <div className="divide-y divide-[var(--md-outline-variant)]">
                {credentials.map((c) => {
                  const id = String(c.id);
                  const enabled = Boolean(c.enabled);
                  return (
                    <div key={id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[var(--md-on-surface)] truncate">
                          {String(c.label)} · <span className="font-mono text-xs text-[var(--md-primary)]">{String(c.providerId)}</span>
                        </p>
                        <p className="text-xs font-mono text-[var(--md-on-surface-muted)] tabular-nums">
                          {String(c.keyMasked)} · p:{String(c.priority)} · {String(c.healthStatus)} · req:{String(c.requestCount)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <GlassButton
                          size="sm"
                          onClick={async () => {
                            await vortexApi.updateAiCredential(accountId, id, { enabled: !enabled });
                            await refreshAll(accountId);
                          }}
                        >
                          {enabled ? 'Disable' : 'Enable'}
                        </GlassButton>
                        <button
                          type="button"
                          aria-label="Delete credential"
                          onClick={async () => {
                            await vortexApi.deleteAiCredential(accountId, id);
                            await refreshAll(accountId);
                          }}
                          className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:text-[var(--lg-error-text)] hover:bg-[#E11D48]/10 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {tab === 'agents' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {agents.map((a) => (
            <GlassCard key={String(a.id)} compact className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[11px] font-mono uppercase text-[var(--md-primary)]">{String(a.role)}</p>
                  <h4 className="text-sm font-semibold text-[var(--md-on-surface)]">{String(a.name)}</h4>
                </div>
                <span className="text-xs font-mono text-[var(--md-on-surface-muted)] tabular-nums">
                  {String(a.tokenBudget)} tok
                </span>
              </div>
              <p className="text-xs text-[var(--md-on-surface-variant)] leading-relaxed">{String(a.description)}</p>
              <p className="text-[11px] font-mono text-[var(--md-on-surface-muted)]">
                ctx:{String(a.contextBudget)} · timeout:{Math.round(Number(a.timeoutMs) / 1000)}s
              </p>
            </GlassCard>
          ))}
        </div>
      )}

      {tab === 'orchestrator' && (
        <GlassCard className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[var(--md-on-surface)]">Multi-Agent Orchestrator</h3>
              <p className="text-xs text-[var(--md-on-surface-variant)]">
                {isId
                  ? 'Mode default hemat token (FREE_ONLY, draft-only, tidak pernah auto-send ke WhatsApp).'
                  : 'Token-saving default (FREE_ONLY, draft-only, never auto-sends to WhatsApp).'}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(['SIMPLE', 'SMART', 'EXPERT', 'CONSENSUS'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setOrchMode(m)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0 ${
                    orchMode === m
                      ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                      : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleRunOrchestrator} className="space-y-3">
            <textarea
              rows={3}
              value={orchPrompt}
              onChange={(e) => setOrchPrompt(e.target.value)}
              placeholder={isId ? 'Masukkan pertanyaan atau tugas kompleks untuk diuji…' : 'Enter a task or complex question to orchestrate…'}
              className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-[var(--md-on-surface-variant)] cursor-pointer">
                <input type="checkbox" checked={orchConsent} onChange={(e) => setOrchConsent(e.target.checked)} />
                {isId ? 'Saya mengizinkan pengiriman prompt ke provider AI terpilih.' : 'I consent to sending this prompt to the selected AI provider.'}
              </label>
              <GlassButton type="submit" disabled={busy} icon={<Play className="h-3.5 w-3.5" />}>
                {busy ? 'Running…' : `Run (${orchMode})`}
              </GlassButton>
            </div>
          </form>

          {orchResult && (
            <div className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-4 space-y-2 text-xs">
              <p className="font-mono text-[var(--md-primary)] tabular-nums">
                status={String(orchResult.status)} · complexity={String(orchResult.complexity)} · cacheHit={String(orchResult.cacheHit)} · tokens≈{String(orchResult.totalTokensEst)} · saved≈{String(orchResult.savedTokensEst)}
              </p>
              {orchResult.error ? (
                <p className="text-[var(--lg-error-text)]">{String(orchResult.error)}</p>
              ) : (
                <pre className="whitespace-pre-wrap font-sans text-sm text-[var(--md-on-surface)]">{String(orchResult.finalResponse)}</pre>
              )}
            </div>
          )}
        </GlassCard>
      )}

      {tab === 'mcp' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <GlassCard className="lg:col-span-5 space-y-3">
              <h3 className="text-base font-semibold text-[var(--md-on-surface)]">Register MCP Server</h3>
              <form onSubmit={handleAddMcp} className="space-y-3">
                <input
                  type="text"
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                  placeholder="Server name"
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                />
                <select
                  value={mcpTransport}
                  onChange={(e) => setMcpTransport(e.target.value as 'streamable_http' | 'stdio')}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                >
                  <option value="streamable_http">Streamable HTTP (HTTPS, SSRF-guarded)</option>
                  <option value="stdio">stdio (restricted in Preview/Android)</option>
                </select>
                <input
                  type="text"
                  value={mcpEndpoint}
                  onChange={(e) => setMcpEndpoint(e.target.value)}
                  placeholder="https://mcp.example.com/rpc"
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
                />
                <GlassButton type="submit" disabled={busy} icon={<Plus className="h-4 w-4" />}>
                  Register (Pending Approval)
                </GlassButton>
              </form>
            </GlassCard>

            <GlassCard className="lg:col-span-7 space-y-3">
              <h3 className="text-base font-semibold text-[var(--md-on-surface)]">Registered Servers ({servers.length})</h3>
              {servers.length === 0 ? (
                <p className="text-xs text-[var(--md-on-surface-muted)] py-6 text-center">
                  No MCP servers registered yet. Prepared connectors below are manifests only until connected.
                </p>
              ) : (
                <div className="divide-y divide-[var(--md-outline-variant)]">
                  {servers.map((s) => {
                    const id = String(s.id);
                    const approved = Boolean(s.approved);
                    return (
                      <div key={id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[var(--md-on-surface)]">{String(s.name)}</p>
                          <p className="text-xs font-mono text-[var(--md-on-surface-muted)] truncate">
                            {String(s.transport)} · {String(s.status)} · {String(s.endpointOrCmd)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {!approved && (
                            <GlassButton
                              size="sm"
                              icon={<Check className="h-3.5 w-3.5" />}
                              onClick={async () => {
                                await vortexApi.approveMcpServer(accountId, id, true);
                                await refreshAll(accountId);
                              }}
                            >
                              Approve
                            </GlassButton>
                          )}
                          <GlassButton
                            size="sm"
                            disabled={!approved}
                            onClick={async () => {
                              try {
                                await vortexApi.connectMcpServer(accountId, id);
                                await refreshAll(accountId);
                              } catch (err) {
                                setError(err instanceof Error ? err.message : 'Connect failed.');
                              }
                            }}
                          >
                            Connect
                          </GlassButton>
                          <button
                            type="button"
                            aria-label="Delete MCP server"
                            onClick={async () => {
                              await vortexApi.deleteMcpServer(accountId, id);
                              await refreshAll(accountId);
                            }}
                            className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:text-[var(--lg-error-text)] cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </GlassCard>
          </div>

          <GlassCard className="space-y-3">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">Prepared Connectors (manifest_ready — not live connected)</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {connectors.map((c) => (
                <div key={String(c.id)} className="rounded-xl border border-[var(--md-outline-variant)] p-3 space-y-1">
                  <p className="text-sm font-semibold text-[var(--md-on-surface)]">{String(c.name)}</p>
                  <p className="text-[11px] font-mono text-[var(--md-on-surface-muted)]">
                    {String(c.transport)} · risk:{String(c.riskLevel)} · {String(c.status)}
                  </p>
                  <p className="text-xs text-[var(--md-on-surface-variant)]">{String(c.description)}</p>
                </div>
              ))}
            </div>
          </GlassCard>
        </div>
      )}

      {tab === 'tools' && (
        <GlassCard className="space-y-3">
          <h3 className="text-base font-semibold text-[var(--md-on-surface)]">Discovered MCP Tools ({tools.length})</h3>
          {tools.length === 0 ? (
            <p className="text-xs text-[var(--md-on-surface-muted)] py-6 text-center">
              Connect an approved Streamable HTTP MCP server to discover live tools.
            </p>
          ) : (
            <div className="divide-y divide-[var(--md-outline-variant)]">
              {tools.map((t, idx) => (
                <div key={`${String(t.serverId)}:${String(t.name)}:${idx}`} className="py-2.5 text-xs">
                  <p className="font-mono font-semibold text-[var(--md-primary)]">{String(t.name)}</p>
                  <p className="text-[var(--md-on-surface-variant)]">{String(t.description)}</p>
                  <p className="font-mono text-[var(--md-on-surface-muted)]">
                    server={String(t.serverName)} · perm={String(t.requiredPermission)} · risk={String(t.riskLevel)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {tab === 'optimizer' && (
        <GlassCard className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">Token & Cost Optimizer</h3>
            <GlassButton
              size="sm"
              onClick={async () => {
                await vortexApi.clearOptimizerCache(accountId);
                await refreshAll(accountId);
              }}
            >
              Clear Cache
            </GlassButton>
          </div>
          {analytics && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: 'Cached Entries', val: analytics.cachedEntries },
                { label: 'Cache Hits', val: analytics.totalCacheHits },
                { label: 'Tokens Saved', val: analytics.estimatedTokensSavedByCache },
                { label: 'Avg Tokens / Run', val: analytics.avgTokensPerRun },
              ].map((m) => (
                <div key={m.label} className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-3">
                  <p className="text-[11px] text-[var(--md-on-surface-muted)]">{m.label}</p>
                  <p className="mt-1 text-xl font-bold font-mono tabular-nums text-[var(--md-on-surface)]">{m.val}</p>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {tab === 'history' && (
        <GlassCard className="space-y-3">
          <h3 className="text-base font-semibold text-[var(--md-on-surface)]">Orchestration Execution History ({runs.length})</h3>
          {runs.length === 0 ? (
            <p className="text-xs text-[var(--md-on-surface-muted)] py-6 text-center">No orchestration runs yet.</p>
          ) : (
            <div className="divide-y divide-[var(--md-outline-variant)]">
              {runs.map((r) => (
                <div key={String(r.id)} className="py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--md-on-surface)] truncate">{String(r.promptSummary)}</p>
                    <p className="font-mono text-[var(--md-on-surface-muted)] tabular-nums">
                      {String(r.mode)} · {String(r.taskClass)} · {String(r.status)} · {String(r.totalTokensEst)} tok · {String(r.latencyMs)}ms
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}
    </div>
  );
}
