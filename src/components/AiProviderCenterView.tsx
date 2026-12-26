import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  ShieldOff,
  Sparkles,
  Star,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { Language } from '../core/designTokens';
import {
  vortexApi,
  type AiAccountSettingsDto,
  type AiCatalogProviderDto,
  type AiConnectionStatusDto,
  type AiOverviewDto,
  type AiProviderDto,
} from '../core/apiClient';
import { GlassButton, GlassCard, GlassToggle, StatusPill } from './LiquidGlass';

export interface AiProviderCenterViewProps {
  language: Language;
  accountId: string | null;
  accountLabel?: string;
  onRefreshAccounts?: () => void;
}

type CenterTab = 'providers' | 'routing' | 'features' | 'usage' | 'tools';
type CatalogFilter = 'all' | 'free_tier' | 'trial_credit' | 'local_free' | 'custom';

function statusTone(status: AiConnectionStatusDto): 'success' | 'warning' | 'error' | 'info' | 'neutral' {
  switch (status) {
    case 'CONNECTED':
      return 'success';
    case 'VALIDATING':
    case 'CONFIGURED':
      return 'info';
    case 'RATE_LIMITED':
    case 'QUOTA_EXHAUSTED':
      return 'warning';
    case 'INVALID_KEY':
    case 'ERROR':
    case 'UNAVAILABLE':
      return 'error';
    case 'DISABLED':
    case 'NOT_CONFIGURED':
    default:
      return 'neutral';
  }
}

function freeTierLabel(status: AiCatalogProviderDto['freeTierStatus'], isId: boolean): { text: string; tone: 'success' | 'warning' | 'neutral' } {
  switch (status) {
    case 'free_tier':
      return { text: isId ? 'Free Tier' : 'Free Tier', tone: 'success' };
    case 'local_free':
      return { text: isId ? 'Lokal Gratis' : 'Local Free', tone: 'success' };
    case 'trial_credit':
      return { text: isId ? 'Trial Kredit (Terbatas)' : 'Trial Credit (Capped)', tone: 'warning' };
    case 'paid_only':
      return { text: isId ? 'Berbayar' : 'Paid Only', tone: 'neutral' };
    default:
      return { text: 'UNKNOWN', tone: 'neutral' };
  }
}

export function AiProviderCenterView({
  language,
  accountId,
  accountLabel,
  onRefreshAccounts,
}: AiProviderCenterViewProps) {
  const isId = language === 'id';
  const [tab, setTab] = useState<CenterTab>('providers');
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('all');
  const [overview, setOverview] = useState<AiOverviewDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  // Add / Edit / Replace Key Modal state (plaintext key cleared immediately on save/close)
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);
  const [formCatalogId, setFormCatalogId] = useState('gemini');
  const [formDisplayName, setFormDisplayName] = useState('');
  const [formBaseUrl, setFormBaseUrl] = useState('');
  const [formAuthHeader, setFormAuthHeader] = useState('Authorization');
  const [formModel, setFormModel] = useState('');
  const [formApiKey, setFormApiKey] = useState('');
  const [formAllowLocal, setFormAllowLocal] = useState(false);
  const [formPriority, setFormPriority] = useState(50);
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Draft-only AI Tools workbench state
  const [toolFeature, setToolFeature] = useState('smart_reply');
  const [toolPrompt, setToolPrompt] = useState('');
  const [toolConsent, setToolConsent] = useState(false);
  const [toolPrivateChat, setToolPrivateChat] = useState(false);
  const [toolRunning, setToolRunning] = useState(false);
  const [toolResult, setToolResult] = useState<{
    ok: boolean;
    text?: string | null;
    error?: string;
    meta?: string;
  } | null>(null);

  const loadOverview = useCallback(async () => {
    if (!accountId) {
      setOverview(null);
      return;
    }
    setLoading(true);
    try {
      const data = await vortexApi.getAiOverview(accountId);
      setOverview(data);
    } catch (err) {
      setNotice({
        ok: false,
        msg: err instanceof Error ? err.message : isId ? 'Gagal memuat status AI.' : 'Failed to load AI overview.',
      });
    } finally {
      setLoading(false);
    }
  }, [accountId, isId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const selectedCatalog = useMemo(
    () => overview?.catalog.find((c) => c.id === formCatalogId) ?? overview?.catalog[0] ?? null,
    [overview, formCatalogId]
  );

  const openAddModal = (catalogId = 'gemini') => {
    const cat = overview?.catalog.find((c) => c.id === catalogId);
    setEditingProviderId(null);
    setFormCatalogId(catalogId);
    setFormDisplayName(cat?.name ?? '');
    setFormBaseUrl(cat?.defaultBaseUrl ?? '');
    setFormAuthHeader(cat?.defaultAuthHeader ?? 'Authorization');
    setFormModel(cat?.models[0]?.id ?? '');
    setFormApiKey('');
    setFormAllowLocal(Boolean(cat?.isLocalOnly));
    setFormPriority(cat?.freeTierStatus === 'free_tier' ? 10 : cat?.freeTierStatus === 'local_free' ? 20 : 50);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (p: AiProviderDto) => {
    setEditingProviderId(p.id);
    setFormCatalogId(p.catalogId);
    setFormDisplayName(p.displayName);
    setFormBaseUrl(p.baseUrl);
    setFormAuthHeader(p.authHeader);
    setFormModel(p.defaultModel);
    setFormApiKey(''); // Never prefill secrets
    setFormAllowLocal(p.allowLocal);
    setFormPriority(p.priority);
    setFormError(null);
    setModalOpen(true);
  };

  const closeModal = () => {
    setFormApiKey('');
    setFormError(null);
    setModalOpen(false);
  };

  const handleSelectCatalogInModal = (catalogId: string) => {
    const cat = overview?.catalog.find((c) => c.id === catalogId);
    setFormCatalogId(catalogId);
    if (!editingProviderId && cat) {
      setFormDisplayName(cat.name);
      setFormBaseUrl(cat.defaultBaseUrl);
      setFormAuthHeader(cat.defaultAuthHeader);
      setFormModel(cat.models[0]?.id ?? '');
      setFormAllowLocal(Boolean(cat.isLocalOnly));
    }
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId) return;
    setFormSaving(true);
    setFormError(null);
    try {
      const payload = {
        catalogId: formCatalogId,
        displayName: formDisplayName.trim() || undefined,
        baseUrl: formBaseUrl.trim(),
        authHeader: formAuthHeader.trim() || undefined,
        defaultModel: formModel.trim(),
        ...(formApiKey.trim() ? { apiKey: formApiKey.trim() } : {}),
        allowLocal: formAllowLocal,
        priority: formPriority,
        enabled: true,
      };
      if (editingProviderId) {
        await vortexApi.updateAiProvider(accountId, editingProviderId, payload);
      } else {
        await vortexApi.saveAiProvider(accountId, payload);
      }
      setFormApiKey('');
      setModalOpen(false);
      setNotice({
        ok: true,
        msg: isId
          ? 'Provider tersimpan & terenkripsi di server. Jalankan Test Connection untuk memverifikasi koneksi.'
          : 'Provider saved and encrypted on the server. Run Test Connection to verify connectivity.',
      });
      await loadOverview();
      onRefreshAccounts?.();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : isId ? 'Gagal menyimpan provider.' : 'Failed to save provider.');
    } finally {
      setFormSaving(false);
    }
  };

  const handleTest = async (p: AiProviderDto) => {
    if (!accountId) return;
    setTestingId(p.id);
    setNotice(null);
    try {
      const res = await vortexApi.testAiProvider(accountId, p.id);
      setNotice({
        ok: res.ok,
        msg: res.ok
          ? `${p.displayName} → CONNECTED (${res.latencyMs}ms, model: ${res.model})`
          : `${p.displayName} → ${res.status}: ${res.error ?? 'Test failed.'}`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        msg: err instanceof Error ? err.message : 'Test connection failed.',
      });
    } finally {
      setTestingId(null);
      await loadOverview();
    }
  };

  const handleToggleEnabled = async (p: AiProviderDto) => {
    if (!accountId) return;
    try {
      await vortexApi.updateAiProvider(accountId, p.id, { enabled: !p.enabled });
      await loadOverview();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Update failed.' });
    }
  };

  const handlePriorityStep = async (p: AiProviderDto, delta: number) => {
    if (!accountId) return;
    try {
      await vortexApi.updateAiProvider(accountId, p.id, { priority: Math.max(1, p.priority + delta) });
      await loadOverview();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Priority update failed.' });
    }
  };

  const handleDelete = async (p: AiProviderDto) => {
    if (!accountId) return;
    try {
      await vortexApi.deleteAiProvider(accountId, p.id);
      setNotice({
        ok: true,
        msg: isId
          ? `Provider "${p.displayName}" dihapus dan kunci terenkripsi dibersihkan.`
          : `Provider "${p.displayName}" removed and encrypted key wiped.`,
      });
      await loadOverview();
      onRefreshAccounts?.();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Delete failed.' });
    }
  };

  const handleRemoveKeyOnly = async () => {
    if (!accountId || !editingProviderId) return;
    setFormSaving(true);
    setFormError(null);
    try {
      await vortexApi.updateAiProvider(accountId, editingProviderId, { apiKey: null });
      setFormApiKey('');
      setModalOpen(false);
      setNotice({
        ok: true,
        msg: isId
          ? 'API key tersimpan berhasil dihapus dari server.'
          : 'Saved API key removed from the server.',
      });
      await loadOverview();
      onRefreshAccounts?.();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : isId ? 'Gagal menghapus kunci.' : 'Failed to remove key.');
    } finally {
      setFormSaving(false);
    }
  };

  const handlePatchSettings = async (patch: Partial<AiAccountSettingsDto>) => {
    if (!accountId) return;
    setNotice(null);
    try {
      await vortexApi.updateAiSettings(accountId, patch);
      await loadOverview();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Failed to update AI settings.' });
    }
  };

  const handleResetFeature = async (featureKey: string) => {
    if (!accountId) return;
    setNotice(null);
    try {
      await vortexApi.resetAiFeatureRoute(accountId, featureKey);
      setNotice({
        ok: true,
        msg: isId
          ? `Rute fitur "${featureKey}" direset ke bawaan (API key tetap aman).`
          : `Feature "${featureKey}" route reset to default (saved API keys preserved).`,
      });
      await loadOverview();
    } catch (err) {
      setNotice({ ok: false, msg: err instanceof Error ? err.message : 'Failed to reset feature route.' });
    }
  };

  const handleRunTool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId || !toolPrompt.trim()) return;
    setToolRunning(true);
    setToolResult(null);
    try {
      const res = await vortexApi.generateAiDraft(accountId, {
        feature: toolFeature,
        prompt: toolPrompt.trim(),
        isPrivateChat: toolPrivateChat,
        consentGranted: toolConsent,
      });
      setToolResult({
        ok: res.ok,
        text: res.text,
        error: res.error,
        meta: res.ok
          ? `${res.providerId} · ${res.model} · ${res.tier} · ${res.latencyMs}ms${res.tokensEstimated ? ' · est. tokens' : ''}`
          : res.code,
      });
      await loadOverview();
    } catch (err) {
      setToolResult({
        ok: false,
        error: err instanceof Error ? err.message : 'AI request failed.',
      });
    } finally {
      setToolRunning(false);
    }
  };

  const filteredCatalog = useMemo(() => {
    const items = overview?.catalog ?? [];
    if (catalogFilter === 'all') return items;
    if (catalogFilter === 'custom') return items.filter((c) => c.category === 'custom');
    return items.filter((c) => c.freeTierStatus === catalogFilter);
  }, [overview, catalogFilter]);

  if (!accountId) {
    return (
      <GlassCard>
        <p className="text-sm text-[var(--md-on-surface-muted)]">
          {isId
            ? 'Pilih atau buat akun WhatsApp terlebih dahulu untuk mengelola AI Provider Center secara terisolasi per akun.'
            : 'Select or create a WhatsApp account first to manage the isolated AI Provider Center.'}
        </p>
      </GlassCard>
    );
  }

  const settings = overview?.settings;

  return (
    <div className="space-y-5">
      {/* Header & Honest Status Banner */}
      <GlassCard className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-5 w-5 text-[var(--md-primary)]" aria-hidden="true" />
              <h3 className="text-lg font-bold text-[var(--md-on-surface)]">
                {isId ? 'AI Provider Center' : 'AI Provider Center'}
              </h3>
              {overview && (
                <StatusPill tone={statusTone(overview.status)}>
                  {overview.status}
                </StatusPill>
              )}
              {settings && (
                <StatusPill tone={settings.allowPaidProvider ? 'warning' : 'success'}>
                  {settings.routingMode}
                </StatusPill>
              )}
            </div>
            <p className="text-xs text-[var(--md-on-surface-variant)] leading-relaxed">
              {isId
                ? `Kelola kunci AI terenkripsi (BYOK) untuk akun "${accountLabel ?? accountId}". Free-Only aktif secara default — provider berbayar tidak pernah dipanggil otomatis.`
                : `Manage encrypted BYOK AI credentials for "${accountLabel ?? accountId}". Free-Only is enabled by default — paid providers are never invoked automatically.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <GlassButton
              size="sm"
              variant="ghost"
              icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
              onClick={() => void loadOverview()}
              disabled={loading}
            >
              {isId ? 'Segarkan' : 'Refresh'}
            </GlassButton>
            <GlassButton
              size="sm"
              variant="primary"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => openAddModal('gemini')}
              disabled={!overview}
            >
              {overview && overview.providers.length === 0
                ? isId
                  ? 'Add Your First AI Provider'
                  : 'Add Your First AI Provider'
                : isId
                  ? 'Tambah Provider'
                  : 'Add Provider'}
            </GlassButton>
          </div>
        </div>

        {/* Sub-navigation */}
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[var(--md-outline-variant)]">
          {(
            [
              { id: 'providers', icon: KeyRound, labelId: 'Provider & Katalog', labelEn: 'Providers & Catalog' },
              { id: 'routing', icon: Shield, labelId: 'Routing', labelEn: 'Routing' },
              { id: 'features', icon: Lock, labelId: 'Privasi & Fitur', labelEn: 'Privacy & Features' },
              { id: 'usage', icon: Activity, labelId: 'Penggunaan & Audit', labelEn: 'Usage & Audit' },
              { id: 'tools', icon: Wrench, labelId: 'Uji Draf AI', labelEn: 'AI Draft Tools' },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl cursor-pointer transition-colors ${
                  active
                    ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                    : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)] border border-[var(--md-outline-variant)] hover:text-[var(--md-on-surface)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {isId ? item.labelId : item.labelEn}
              </button>
            );
          })}
        </div>

        {notice && (
          <div
            role={notice.ok ? 'status' : 'alert'}
            className={`rounded-xl px-3.5 py-2.5 text-xs font-medium border flex items-start gap-2 ${
              notice.ok
                ? 'bg-[color-mix(in_srgb,var(--lg-success)_10%,transparent)] text-[var(--lg-success-text)] border-[color-mix(in_srgb,var(--lg-success)_30%,transparent)]'
                : 'bg-[color-mix(in_srgb,var(--lg-error)_10%,transparent)] text-[var(--lg-error-text)] border-[color-mix(in_srgb,var(--lg-error)_30%,transparent)]'
            }`}
          >
            {notice.ok ? <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" /> : <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />}
            <span>{notice.msg}</span>
          </div>
        )}
      </GlassCard>

      {/* Emergency Disabled Banner */}
      {settings?.emergencyDisableAi && (
        <GlassCard compact className="border-[#E11D48]/35 bg-[#E11D48]/8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--lg-error-text)]">
              <ShieldOff className="h-4 w-4 shrink-0" />
              <span>
                {isId
                  ? 'Emergency Disable AI aktif — seluruh panggilan AI diblokir. Fitur inti WhatsApp tetap berjalan.'
                  : 'Emergency Disable AI is active — all AI calls are blocked. Core WhatsApp features remain unaffected.'}
              </span>
            </div>
            <GlassButton size="sm" onClick={() => void handlePatchSettings({ emergencyDisableAi: false })}>
              {isId ? 'Aktifkan Kembali' : 'Re-enable AI'}
            </GlassButton>
          </div>
        </GlassCard>
      )}

      {/* TAB 1: PROVIDERS & CATALOG */}
      {tab === 'providers' && overview && (
        <div className="space-y-5">
          {/* Configured Providers */}
          <GlassCard className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-base font-semibold text-[var(--md-on-surface)]">
                {isId ? 'Provider Terkonfigurasi' : 'Configured Providers'} ({overview.providers.length})
              </h4>
              <span className="text-[11px] font-mono text-[var(--md-on-surface-muted)]">
                {overview.envGeminiScopeNote}
              </span>
            </div>

            {overview.providers.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] p-6 text-center space-y-3">
                <KeyRound className="h-8 w-8 mx-auto text-[var(--md-primary)]" />
                <div className="space-y-1 max-w-lg mx-auto">
                  <h5 className="text-sm font-semibold text-[var(--md-on-surface)]">
                    {isId ? 'Belum Ada Provider AI yang Terhubung' : 'No AI Provider Configured Yet'}
                  </h5>
                  <p className="text-xs text-[var(--md-on-surface-variant)] leading-relaxed">
                    {isId
                      ? 'Anda dapat mulai dengan provider yang menyediakan akses gratis tanpa kartu kredit (seperti Google Gemini, Groq, OpenRouter :free, atau Ollama lokal). Kunci Anda disimpan terenkripsi AES-256-GCM di server dan tidak pernah dikirim ke browser.'
                      : 'Start with a provider that offers free access without a payment card (such as Google Gemini, Groq, OpenRouter :free, or local Ollama). Keys are encrypted with AES-256-GCM on the server and never exposed to the browser.'}
                  </p>
                </div>
                <GlassButton
                  variant="primary"
                  icon={<Plus className="h-4 w-4" />}
                  onClick={() => openAddModal('gemini')}
                >
                  Add Your First AI Provider
                </GlassButton>
              </div>
            ) : (
              <div className="space-y-3">
                {overview.providers.map((p) => {
                  const isDefault = settings?.defaultProviderId === p.id;
                  return (
                    <div
                      key={p.id}
                      className="rounded-2xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[var(--md-on-surface)]">{p.displayName}</span>
                            <StatusPill tone={statusTone(p.enabled ? p.status : 'DISABLED')}>
                              {p.enabled ? p.status : 'DISABLED'}
                            </StatusPill>
                            {isDefault && (
                              <StatusPill tone="info">
                                <Star className="h-3 w-3" /> Default
                              </StatusPill>
                            )}
                            <span className="text-[11px] font-mono text-[var(--md-on-surface-muted)]">
                              P{p.priority} · {p.adapter}
                            </span>
                          </div>
                          <p className="text-xs font-mono text-[var(--md-on-surface-variant)] truncate">
                            {p.defaultModel} · {p.keyMasked ? `Key: ${p.keyMasked}` : p.allowLocal ? (isId ? 'Endpoint Lokal' : 'Local Endpoint') : isId ? 'Tanpa Kunci' : 'No Key'}
                          </p>
                          <p className="text-[11px] text-[var(--md-on-surface-muted)] truncate">
                            {p.baseUrl}
                            {p.lastLatencyMs !== null ? ` · ${p.lastLatencyMs}ms` : ''}
                            {p.rateLimitRemaining ? ` · RL rem: ${p.rateLimitRemaining}` : ''}
                          </p>
                          {p.lastError && (
                            <p className="text-[11px] text-[var(--lg-error-text)] break-words">
                              {p.lastError}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <GlassButton
                            size="sm"
                            variant="primary"
                            disabled={testingId === p.id || !p.enabled}
                            onClick={() => void handleTest(p)}
                          >
                            {testingId === p.id ? (isId ? 'Menguji…' : 'Testing…') : isId ? 'Test' : 'Test'}
                          </GlassButton>
                          <GlassButton size="sm" variant="secondary" onClick={() => openEditModal(p)}>
                            {isId ? 'Ubah / Ganti Kunci' : 'Edit / Key'}
                          </GlassButton>
                          {!isDefault && (
                            <GlassButton
                              size="sm"
                              variant="ghost"
                              title={isId ? 'Jadikan Default' : 'Set Default'}
                              onClick={() => void handlePatchSettings({ defaultProviderId: p.id })}
                            >
                              <Star className="h-3.5 w-3.5" />
                            </GlassButton>
                          )}
                          <GlassButton
                            size="sm"
                            variant="ghost"
                            aria-label={isId ? 'Naikkan prioritas' : 'Raise priority'}
                            onClick={() => void handlePriorityStep(p, -5)}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </GlassButton>
                          <GlassButton
                            size="sm"
                            variant="ghost"
                            aria-label={isId ? 'Turunkan prioritas' : 'Lower priority'}
                            onClick={() => void handlePriorityStep(p, 5)}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </GlassButton>
                          <GlassButton
                            size="sm"
                            variant="ghost"
                            onClick={() => void handleToggleEnabled(p)}
                          >
                            {p.enabled ? (isId ? 'Nonaktifkan' : 'Disable') : isId ? 'Aktifkan' : 'Enable'}
                          </GlassButton>
                          <GlassButton
                            size="sm"
                            variant="danger"
                            aria-label={isId ? 'Hapus provider' : 'Remove provider'}
                            onClick={() => void handleDelete(p)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </GlassButton>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </GlassCard>

          {/* Provider Catalog */}
          <GlassCard className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-base font-semibold text-[var(--md-on-surface)]">
                  {isId ? 'Katalog Provider AI' : 'AI Provider Catalog'}
                </h4>
                <p className="text-xs text-[var(--md-on-surface-muted)]">
                  {isId
                    ? 'Harga & batas kuota yang tidak pasti ditandai jujur sebagai UNKNOWN. Kredit trial dipisahkan dari Free Tier.'
                    : 'Unverified pricing and quotas are explicitly marked UNKNOWN. Trial credits are separated from ongoing Free Tiers.'}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ['all', isId ? 'Semua' : 'All'],
                    ['free_tier', 'Free Tier'],
                    ['trial_credit', 'Trial'],
                    ['local_free', isId ? 'Lokal' : 'Local'],
                    ['custom', 'Custom'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setCatalogFilter(id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg cursor-pointer ${
                      catalogFilter === id
                        ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                        : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)] border border-[var(--md-outline-variant)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredCatalog.map((cat) => {
                const tier = freeTierLabel(cat.freeTierStatus, isId);
                return (
                  <div
                    key={cat.id}
                    className="rounded-2xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[var(--md-on-surface)]">{cat.name}</span>
                        <StatusPill tone={tier.tone}>{tier.text}</StatusPill>
                      </div>
                      <p className="text-xs text-[var(--md-on-surface-variant)] leading-relaxed">
                        {isId ? cat.summaryId : cat.summaryEn}
                      </p>
                      <p className="text-[11px] text-[var(--md-on-surface-muted)]">
                        {cat.models.length > 0
                          ? `${cat.models.length} model · ${Array.from(new Set(cat.models.flatMap((m) => m.capabilities))).slice(0, 5).join(', ')}`
                          : isId
                            ? 'Model kustom sesuai endpoint Anda'
                            : 'Custom model IDs defined by your endpoint'}
                      </p>
                      <p className="text-[11px] text-[var(--md-on-surface-muted)]">
                        {cat.pricingNote}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--md-outline-variant)]">
                      <div className="flex items-center gap-3 text-[11px]">
                        <a
                          href={cat.apiKeyGuideUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[var(--md-primary)] hover:underline"
                        >
                          {isId ? 'Ambil Key' : 'Get Key'}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                        <a
                          href={cat.docsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[var(--md-on-surface-variant)] hover:underline"
                        >
                          Docs
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                      <GlassButton size="sm" onClick={() => openAddModal(cat.id)}>
                        {isId ? 'Hubungkan' : 'Connect'}
                      </GlassButton>
                    </div>
                  </div>
                );
              })}
            </div>
          </GlassCard>
        </div>
      )}

      {/* TAB 2: ROUTING */}
      {tab === 'routing' && overview && settings && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <GlassCard className="space-y-4">
              <h4 className="text-base font-semibold text-[var(--md-on-surface)]">
                {isId ? 'Free-First Intelligence Router' : 'Free-First Intelligence Router'}
              </h4>
              <div>
                <label htmlFor="ai-routing-mode" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                  {isId ? 'Mode Routing' : 'Routing Mode'}
                </label>
                <select
                  id="ai-routing-mode"
                  value={settings.routingMode}
                  onChange={(e) => void handlePatchSettings({ routingMode: e.target.value as AiAccountSettingsDto['routingMode'] })}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                >
                  <option value="FREE_ONLY">Free Only (Default)</option>
                  <option value="FREE_FIRST">Free First</option>
                  <option value="BALANCED">Balanced</option>
                  <option value="BEST_QUALITY">Best Quality</option>
                  <option value="LOWEST_LATENCY">Lowest Latency</option>
                  <option value="LOWEST_COST">Lowest Cost</option>
                  <option value="MANUAL">Manual Provider Selection</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ai-daily-limit" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                    {isId ? 'Batas Request / Hari' : 'Daily Request Limit'}
                  </label>
                  <input
                    id="ai-daily-limit"
                    type="number"
                    min={1}
                    max={100000}
                    value={settings.dailyRequestLimit}
                    onChange={(e) => void handlePatchSettings({ dailyRequestLimit: Number(e.target.value) || 100 })}
                    className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
                  />
                </div>
                <div>
                  <label htmlFor="ai-spend-limit" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                    {isId ? 'Batas Biaya / Bulan (USD)' : 'Monthly Spend Cap (USD)'}
                  </label>
                  <input
                    id="ai-spend-limit"
                    type="number"
                    min={0}
                    step={0.5}
                    value={settings.monthlySpendingLimitUsd}
                    onChange={(e) => void handlePatchSettings({ monthlySpendingLimitUsd: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
                  />
                </div>
              </div>
              <GlassToggle
                id="tgl-ai-allow-paid"
                label={isId ? 'Izinkan Provider Berbayar' : 'Allow Paid Providers'}
                description={isId ? 'Default OFF — biarkan nonaktif untuk mengunci penggunaan gratis saja.' : 'Default OFF — keep disabled to strictly lock free/local usage only.'}
                checked={settings.allowPaidProvider}
                onChange={(v) => void handlePatchSettings({ allowPaidProvider: v })}
              />
              {settings.allowPaidProvider && settings.routingMode === 'FREE_ONLY' && (
                <p className="text-[11px] text-[var(--lg-warning-text)] rounded-xl bg-[color-mix(in_srgb,var(--lg-warning)_10%,transparent)] border border-[color-mix(in_srgb,var(--lg-warning)_30%,transparent)] px-3 py-2">
                  {isId
                    ? 'Mode Routing masih FREE_ONLY — provider berbayar tetap diblokir sampai Anda mengganti mode routing.'
                    : 'Routing Mode is still FREE_ONLY — paid providers remain blocked until you switch Routing Mode.'}
                </p>
              )}
              <GlassToggle
                id="tgl-ai-require-paid-approval"
                label={isId ? 'Wajib Persetujuan untuk Provider Berbayar' : 'Require Approval for Paid Providers'}
                description={isId ? 'Default ON — blokir pemanggilan berbayar tanpa persetujuan eksplisit per permintaan.' : 'Default ON — blocks paid calls without explicit per-request approval.'}
                checked={settings.requireUserApprovalForPaid}
                onChange={(v) => void handlePatchSettings({ requireUserApprovalForPaid: v })}
              />
              <GlassToggle
                id="tgl-ai-paid-fallback"
                label={isId ? 'Fallback Otomatis ke Berbayar' : 'Auto Paid Fallback'}
                description={isId ? 'Default OFF — WA AGENT tidak pernah diam-diam berpindah ke model berbayar.' : 'Default OFF — never silently falls back to paid models.'}
                checked={settings.autoPaidFallback}
                onChange={(v) => void handlePatchSettings({ autoPaidFallback: v })}
              />
              <GlassToggle
                id="tgl-ai-emergency"
                label={isId ? 'Emergency Disable AI' : 'Emergency Disable AI'}
                description={isId ? 'Hentikan semua request AI seketika tanpa mengganggu bot WhatsApp.' : 'Immediately block all AI requests without affecting WhatsApp core.'}
                checked={settings.emergencyDisableAi}
                onChange={(v) => void handlePatchSettings({ emergencyDisableAi: v })}
              />
            </GlassCard>

            <GlassCard className="space-y-4">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-[var(--md-primary)]" />
                <h4 className="text-base font-semibold text-[var(--md-on-surface)]">
                  {isId ? 'Status Adapter Kapabilitas Khusus' : 'Specialized Capability Adapter Status'}
                </h4>
              </div>
              <p className="text-xs text-[var(--md-on-surface-muted)] leading-relaxed">
                {isId
                  ? 'Enam adapter khusus telah tersedia di server dengan validasi MIME/ukuran dan batas biaya Free-Only. Pengujian live eksternal menunggu API key asli.'
                  : 'All six specialized adapters are implemented server-side with MIME/size caps and Free-Only guardrails. Live external tests require real API keys.'}
              </p>
              <div className="space-y-2 text-xs">
                {[
                  { cap: 'vision', label: 'Vision (media_understanding)', providers: 'Gemini, OpenRouter Qwen VL :free' },
                  { cap: 'audio_transcription', label: 'Audio STT (audio_transcription)', providers: 'Gemini 3.5 Transcribe, Groq Whisper' },
                  { cap: 'tts', label: 'Text-to-Speech (tts)', providers: 'Gemini 3.8 Flash Lite TTS' },
                  { cap: 'document', label: 'Document Analysis (document)', providers: 'Gemini Interactions' },
                  { cap: 'embedding', label: 'Semantic Search (embedding)', providers: 'Gemini, Cohere v2, Cloudflare BGE-M3, OpenAI-compat' },
                  { cap: 'rerank', label: 'Reranking (rerank)', providers: 'Cohere v2 Rerank' },
                ].map((item) => (
                  <div key={item.cap} className="rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[var(--md-on-surface)]">{item.label}</p>
                      <p className="text-[11px] text-[var(--md-on-surface-muted)]">{item.providers}</p>
                    </div>
                    <StatusPill tone="info">Adapter Ready · Mock Tested</StatusPill>
                  </div>
                ))}
              </div>
            </GlassCard>
          </div>
        </div>
      )}

      {/* TAB 3: PRIVACY & PER-FEATURE MODEL ROUTING */}
      {tab === 'features' && overview && settings && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-1 gap-5">
            <GlassCard className="space-y-4">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-[var(--md-primary)]" />
                <h4 className="text-base font-semibold text-[var(--md-on-surface)]">
                  {isId ? 'Privasi, Personal & Safe Sharing Mode' : 'Privacy, Personal & Safe Sharing Mode'}
                </h4>
              </div>
              <div className="inline-flex w-full p-1 rounded-xl bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)]">
                {(['PERSONAL', 'SAFE_SHARING'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => void handlePatchSettings({ mode: m })}
                    className={`flex-1 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                      settings.mode === m
                        ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                        : 'text-[var(--md-on-surface-variant)]'
                    }`}
                  >
                    {m === 'PERSONAL' ? 'Personal Mode' : 'Safe Sharing Mode'}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-[var(--md-on-surface-muted)] rounded-xl bg-[var(--md-surface-container-low)] p-3 border border-[var(--md-outline-variant)] leading-relaxed">
                {overview.sharingNotice}
              </p>
              <GlassToggle
                id="tgl-ai-shared-key"
                label={isId ? 'Bagikan Server API Key ke Akun Lain' : 'Share Server API Key'}
                description={isId ? 'Default OFF — API key Owner tidak boleh otomatis dipakai akun/pengguna lain.' : 'Default OFF — owner keys are never shared automatically.'}
                checked={settings.sharedApiKeyEnabled}
                onChange={(v) => void handlePatchSettings({ sharedApiKeyEnabled: v })}
              />
              <GlassToggle
                id="tgl-ai-exclude-private"
                label={isId ? 'Kecualikan Chat Pribadi' : 'Exclude Private Chats'}
                description={isId ? 'Default ON — blokir isi chat pribadi dari request AI otomatis.' : 'Default ON — prevents private chats from being sent to AI.'}
                checked={settings.privacyExcludePrivateChats}
                onChange={(v) => void handlePatchSettings({ privacyExcludePrivateChats: v })}
              />
              <GlassToggle
                id="tgl-ai-redact-pii"
                label={isId ? 'Samarkan Email / Nomor HP / ID' : 'Redact Emails / Phones / IDs'}
                description={isId ? 'Default ON — minimalisasi data sebelum dikirim ke provider eksternal.' : 'Default ON — minimizes PII before calling external providers.'}
                checked={settings.privacyRedactPii}
                onChange={(v) => void handlePatchSettings({ privacyRedactPii: v })}
              />
              <GlassToggle
                id="tgl-ai-consent"
                label={isId ? 'Wajib Persetujuan Per Permintaan' : 'Require Per-Request Consent'}
                description={isId ? 'Default ON — fitur draf AI memerlukan centang izin pengguna.' : 'Default ON — draft AI tools require explicit user confirmation.'}
                checked={settings.privacyRequireConsent}
                onChange={(v) => void handlePatchSettings({ privacyRequireConsent: v })}
              />
            </GlassCard>
          </div>

          {/* Feature-to-Model Routing Matrix */}
          <GlassCard className="space-y-3">
            <div>
              <h4 className="text-base font-semibold text-[var(--md-on-surface)]">
                {isId ? 'Pemetaan Fitur ke Model (Draft-Only)' : 'Feature-to-Model Routing (Draft-Only)'}
              </h4>
              <p className="text-xs text-[var(--md-on-surface-muted)]">
                {isId
                  ? 'Semua fitur AI hanya membuat draf/rekomendasi dan tidak pernah mengirim pesan WhatsApp atau mengubah setelan otomatis.'
                  : 'All AI features produce drafts/recommendations only and never auto-send WhatsApp messages or apply changes.'}
              </p>
            </div>
            <div className="divide-y divide-[var(--md-outline-variant)]">
              {overview.features.map((f) => {
                const routeCfg = settings.featureRoutes[f.key] ?? { enabled: f.defaultEnabled };
                const compatOptions = overview.compatibleModelsByFeature?.[f.key] ?? [];
                const primaryCompatModels = compatOptions.filter((m) =>
                  routeCfg.providerId ? m.providerId === routeCfg.providerId : false
                );
                const isSpecialized = ['vision', 'audio_transcription', 'tts', 'document', 'embedding', 'rerank'].includes(f.requiredCapability);
                return (
                  <div key={f.key} className="py-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-[var(--md-on-surface)]">
                            {isId ? f.labelId : f.labelEn}
                          </span>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[var(--md-surface-container)] text-[var(--md-on-surface-muted)] border border-[var(--md-outline-variant)]">
                            {f.requiredCapability}
                          </span>
                          {isSpecialized && (
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[color-mix(in_srgb,var(--md-primary)_12%,transparent)] text-[var(--md-primary)] border border-[color-mix(in_srgb,var(--md-primary)_30%,transparent)]">
                              {isId ? 'Adapter Siap (Belum Live Test)' : 'Adapter Ready (Not Live Tested)'}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[var(--md-on-surface-muted)]">
                          {isId ? f.descriptionId : f.descriptionEn}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <GlassButton
                          size="sm"
                          variant="ghost"
                          title={isId ? 'Reset rute fitur (kunci API tetap aman)' : 'Reset feature route (keeps API keys)'}
                          onClick={() => void handleResetFeature(f.key)}
                        >
                          {isId ? 'Reset' : 'Reset'}
                        </GlassButton>
                        <GlassButton
                          size="sm"
                          variant={routeCfg.enabled ? 'primary' : 'secondary'}
                          onClick={() =>
                            void handlePatchSettings({
                              featureRoutes: {
                                ...settings.featureRoutes,
                                [f.key]: { ...routeCfg, enabled: !routeCfg.enabled },
                              },
                            })
                          }
                        >
                          {routeCfg.enabled ? 'ON' : 'OFF'}
                        </GlassButton>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      <select
                        aria-label={`Provider for ${f.key}`}
                        value={routeCfg.providerId ?? ''}
                        onChange={(e) => {
                          const nextProv = e.target.value || undefined;
                          const firstModel = nextProv
                            ? compatOptions.find((m) => m.providerId === nextProv)?.modelId
                            : undefined;
                          void handlePatchSettings({
                            featureRoutes: {
                              ...settings.featureRoutes,
                              [f.key]: {
                                ...routeCfg,
                                providerId: nextProv,
                                modelId: firstModel,
                              },
                            },
                          });
                        }}
                        className="rounded-lg border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] px-2.5 py-1.5 text-xs text-[var(--md-on-surface)]"
                      >
                        <option value="">{isId ? 'Utama: Auto (Free-First)' : 'Primary: Auto (Free-First)'}</option>
                        {Array.from(new Map(compatOptions.map((c) => [c.providerId, c.providerName])).entries()).map(
                          ([pid, pname]) => (
                            <option key={pid} value={pid}>
                              {pname}
                            </option>
                          )
                        )}
                      </select>

                      <select
                        aria-label={`Model for ${f.key}`}
                        disabled={!routeCfg.providerId || primaryCompatModels.length === 0}
                        value={routeCfg.modelId ?? ''}
                        onChange={(e) => {
                          const nextModel = e.target.value || undefined;
                          void handlePatchSettings({
                            featureRoutes: {
                              ...settings.featureRoutes,
                              [f.key]: { ...routeCfg, modelId: nextModel },
                            },
                          });
                        }}
                        className="rounded-lg border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] px-2.5 py-1.5 text-xs font-mono text-[var(--md-on-surface)] disabled:opacity-50"
                      >
                        <option value="">{isId ? 'Model: Default kompatibel' : 'Model: Compatible default'}</option>
                        {primaryCompatModels.map((m) => (
                          <option key={m.modelId} value={m.modelId}>
                            {m.modelLabel} ({m.tier})
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label={`Fallback provider for ${f.key}`}
                        value={routeCfg.fallbackProviderId ?? ''}
                        onChange={(e) => {
                          const nextFb = e.target.value || undefined;
                          const fbModel = nextFb
                            ? compatOptions.find((m) => m.providerId === nextFb)?.modelId
                            : undefined;
                          void handlePatchSettings({
                            featureRoutes: {
                              ...settings.featureRoutes,
                              [f.key]: {
                                ...routeCfg,
                                fallbackProviderId: nextFb,
                                fallbackModelId: fbModel,
                              },
                            },
                          });
                        }}
                        className="rounded-lg border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] px-2.5 py-1.5 text-xs text-[var(--md-on-surface)]"
                      >
                        <option value="">{isId ? 'Fallback: Tidak diatur' : 'Fallback: None'}</option>
                        {Array.from(new Map(compatOptions.map((c) => [c.providerId, c.providerName])).entries())
                          .filter(([pid]) => pid !== routeCfg.providerId)
                          .map(([pid, pname]) => (
                            <option key={pid} value={pid}>
                              {pname}
                            </option>
                          ))}
                      </select>

                      <input
                        aria-label={`Daily limit for ${f.key}`}
                        type="number"
                        min={1}
                        max={10000}
                        placeholder={isId ? 'Batas/hari (global)' : 'Daily cap (global)'}
                        value={routeCfg.dailyLimit ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          const nextLim = raw ? Math.max(1, Math.min(10000, Number(raw))) : undefined;
                          void handlePatchSettings({
                            featureRoutes: {
                              ...settings.featureRoutes,
                              [f.key]: { ...routeCfg, dailyLimit: nextLim },
                            },
                          });
                        }}
                        className="rounded-lg border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] px-2.5 py-1.5 text-xs font-mono text-[var(--md-on-surface)]"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </GlassCard>
        </div>
      )}

      {/* TAB 3: USAGE & AUDIT */}
      {tab === 'usage' && overview && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                label: isId ? 'Request (24j / 30h)' : 'Requests (24h / 30d)',
                value: `${overview.usageSummary.dailyRequests} / ${overview.usageSummary.monthlyRequests}`,
                sub: `${isId ? 'Batas harian' : 'Daily cap'}: ${overview.settings.dailyRequestLimit}`,
              },
              {
                label: isId ? 'Token Input / Output' : 'Input / Output Tokens',
                value: `${overview.usageSummary.totalInputTokens} / ${overview.usageSummary.totalOutputTokens}`,
                sub: overview.usageSummary.tokensEstimatedAny ? 'ESTIMATED' : 'EXACT',
              },
              {
                label: isId ? 'Estimasi Biaya (30h)' : 'Est. Cost (30d)',
                value: overview.usageSummary.costHasUnknownEntries
                  ? 'UNKNOWN'
                  : `$${overview.usageSummary.monthlyEstimatedCostUsd.toFixed(4)}`,
                sub: overview.usageSummary.costHasUnknownEntries
                  ? isId
                    ? 'Sebagian model tanpa tarif terverifikasi'
                    : 'Includes models with UNKNOWN pricing'
                  : 'USD',
              },
              {
                label: isId ? 'Gagal / Rate Limit' : 'Failures / Rate Limits',
                value: `${overview.usageSummary.failedRequests} / ${overview.usageSummary.rateLimitEvents}`,
                sub: isId ? 'Tercatat otomatis' : 'Tracked automatically',
              },
            ].map((stat) => (
              <GlassCard key={stat.label} compact>
                <p className="text-[11px] text-[var(--md-on-surface-muted)]">{stat.label}</p>
                <p className="mt-1 text-lg font-bold font-mono tabular-nums text-[var(--md-on-surface)]">{stat.value}</p>
                <p className="text-[10px] text-[var(--md-on-surface-muted)]">{stat.sub}</p>
              </GlassCard>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <GlassCard className="space-y-3">
              <h4 className="text-sm font-semibold text-[var(--md-on-surface)]">
                {isId ? 'Riwayat Error Terbaru' : 'Recent Error History'}
              </h4>
              {overview.recentErrors.length === 0 ? (
                <p className="text-xs text-[var(--md-on-surface-muted)]">
                  {isId ? 'Belum ada error AI yang tercatat.' : 'No AI errors recorded yet.'}
                </p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {overview.recentErrors.map((err) => (
                    <div key={err.id} className="rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] p-2.5 text-xs">
                      <p className="font-mono font-semibold text-[var(--lg-error-text)]">
                        {err.providerId} · {err.errorCode ?? err.status} · {err.feature}
                      </p>
                      <p className="text-[var(--md-on-surface-variant)] break-words">{err.errorMessage}</p>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>

            <GlassCard className="space-y-3">
              <h4 className="text-sm font-semibold text-[var(--md-on-surface)]">
                {isId ? 'Audit Keamanan & Akses Kunci' : 'Security & Key Access Audit'}
              </h4>
              {overview.auditLogs.length === 0 ? (
                <p className="text-xs text-[var(--md-on-surface-muted)]">
                  {isId ? 'Belum ada aktivitas audit.' : 'No audit events yet.'}
                </p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {overview.auditLogs.map((a) => (
                    <div key={a.id} className="rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] p-2.5 text-xs">
                      <p className="font-mono font-semibold text-[var(--md-on-surface)]">
                        {a.action} {a.providerId ? `· ${a.providerId}` : ''}
                      </p>
                      <p className="text-[var(--md-on-surface-muted)] break-words">{a.detail}</p>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          </div>
        </div>
      )}

      {/* TAB 4: DRAFT-ONLY AI TOOLS WORKBENCH */}
      {tab === 'tools' && overview && (
        <GlassCard className="space-y-4">
          <div>
            <h4 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Ruang Kerja Draf AI (Draft-Only)' : 'AI Draft Workbench (Draft-Only)'}
            </h4>
            <p className="text-xs text-[var(--md-on-surface-muted)]">
              {isId
                ? 'Uji ringkasan, terjemahan, draf balasan, pembuat aturan otomasi, atau diagnosis error. Hasil tidak pernah dikirim ke WhatsApp otomatis.'
                : 'Test summarization, translation, reply drafts, automation rule suggestions, or error diagnosis. Outputs are never auto-sent to WhatsApp.'}
            </p>
          </div>
          <form onSubmit={handleRunTool} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="ai-tool-feature" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                  {isId ? 'Fitur AI' : 'AI Feature'}
                </label>
                <select
                  id="ai-tool-feature"
                  value={toolFeature}
                  onChange={(e) => setToolFeature(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                >
                  {overview.features.map((f) => (
                    <option key={f.key} value={f.key}>
                      {isId ? f.labelId : f.labelEn}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col justify-end gap-1.5 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--md-on-surface)]">
                  <input
                    type="checkbox"
                    checked={toolConsent}
                    onChange={(e) => setToolConsent(e.target.checked)}
                    className="accent-[var(--md-primary)]"
                  />
                  <span>
                    {isId ? 'Saya setuju mengirim teks ini ke provider AI yang dipilih.' : 'I consent to sending this text to the selected AI provider.'}
                  </span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--md-on-surface-muted)]">
                  <input
                    type="checkbox"
                    checked={toolPrivateChat}
                    onChange={(e) => setToolPrivateChat(e.target.checked)}
                    className="accent-[var(--md-primary)]"
                  />
                  <span>
                    {isId ? 'Tandai berasal dari chat pribadi (hormati kebijakan pengecualian)' : 'Mark as private chat content (respect exclusion policy)'}
                  </span>
                </label>
              </div>
            </div>
            <textarea
              rows={4}
              value={toolPrompt}
              onChange={(e) => setToolPrompt(e.target.value)}
              placeholder={
                isId
                  ? 'Tempel teks pesan, draf, log redacted, atau deskripsi aturan otomasi yang ingin dibuat...'
                  : 'Paste message text, draft, redacted log, or automation goal...'
              }
              className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3.5 py-2.5 text-sm text-[var(--md-on-surface)]"
            />
            <div className="flex justify-end">
              <GlassButton type="submit" variant="primary" disabled={toolRunning || !toolPrompt.trim()}>
                {toolRunning ? (isId ? 'Memproses…' : 'Running…') : isId ? 'Buat Draf' : 'Generate Draft'}
              </GlassButton>
            </div>
          </form>

          {toolResult && (
            <div
              className={`rounded-2xl border p-4 text-sm space-y-2 ${
                toolResult.ok
                  ? 'bg-[var(--md-surface-container-low)] border-[var(--md-outline-variant)] text-[var(--md-on-surface)]'
                  : 'bg-[color-mix(in_srgb,var(--lg-error)_10%,transparent)] border-[color-mix(in_srgb,var(--lg-error)_30%,transparent)] text-[var(--lg-error-text)]'
              }`}
            >
              {toolResult.meta && (
                <p className="text-[11px] font-mono text-[var(--md-on-surface-muted)]">{toolResult.meta}</p>
              )}
              <p className="whitespace-pre-wrap">{toolResult.ok ? toolResult.text : toolResult.error}</p>
            </div>
          )}
        </GlassCard>
      )}

      {/* ADD / EDIT / CUSTOM PROVIDER MODAL */}
      {modalOpen && overview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isId ? 'Konfigurasi Provider AI' : 'Configure AI Provider'}
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-[24px] lg-surface-elevated border border-[var(--lg-glass-border-strong)] p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-base font-bold text-[var(--md-on-surface)]">
                {editingProviderId
                  ? isId
                    ? 'Ubah Provider / Ganti API Key'
                    : 'Edit Provider / Replace API Key'
                  : isId
                    ? 'Hubungkan Provider AI'
                    : 'Connect AI Provider'}
              </h4>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close"
                className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:text-[var(--md-on-surface)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProvider} className="space-y-3">
              <div>
                <label htmlFor="modal-cat" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                  Provider
                </label>
                <select
                  id="modal-cat"
                  value={formCatalogId}
                  disabled={Boolean(editingProviderId)}
                  onChange={(e) => handleSelectCatalogInModal(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                >
                  {overview.catalog.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.freeTierStatus})
                    </option>
                  ))}
                </select>
              </div>

              {selectedCatalog && (
                <div className="rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] p-3 text-xs space-y-1">
                  <p className="text-[var(--md-on-surface-variant)]">
                    {isId ? selectedCatalog.keyHintId : selectedCatalog.keyHintEn}
                  </p>
                  <a
                    href={selectedCatalog.apiKeyGuideUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[var(--md-primary)] font-semibold hover:underline"
                  >
                    {isId ? 'Buka Halaman Resmi API Key' : 'Open Official API Key Page'}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              )}

              <div>
                <label htmlFor="modal-name" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                  {isId ? 'Nama Tampilan' : 'Display Name'}
                </label>
                <input
                  id="modal-name"
                  type="text"
                  value={formDisplayName}
                  onChange={(e) => setFormDisplayName(e.target.value)}
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm text-[var(--md-on-surface)]"
                />
              </div>

              <div>
                <label htmlFor="modal-url" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                  Base URL
                </label>
                <input
                  id="modal-url"
                  type="url"
                  required
                  value={formBaseUrl}
                  onChange={(e) => setFormBaseUrl(e.target.value)}
                  placeholder={
                    formCatalogId === 'cloudflare_ai'
                      ? 'https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/ai'
                      : 'https://api.example.com/v1'
                  }
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
                />
              </div>

              <div>
                <label htmlFor="modal-model" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                  Model ID
                </label>
                <input
                  id="modal-model"
                  type="text"
                  required
                  list="ai-model-suggestions"
                  value={formModel}
                  onChange={(e) => setFormModel(e.target.value)}
                  placeholder="gemini-helium / llama-3.3-70b-versatile"
                  className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
                />
                <datalist id="ai-model-suggestions">
                  {selectedCatalog?.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} ({m.tier})
                    </option>
                  ))}
                </datalist>
              </div>

              {selectedCatalog?.requiresApiKey !== false && (
                <div>
                  <label htmlFor="modal-key" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                    {editingProviderId
                      ? isId
                        ? 'API Key Baru (kosongkan untuk mempertahankan kunci lama)'
                        : 'New API Key (leave empty to keep existing key)'
                      : 'API Key'}
                  </label>
                  <input
                    id="modal-key"
                    type="password"
                    autoComplete="off"
                    value={formApiKey}
                    onChange={(e) => setFormApiKey(e.target.value)}
                    placeholder={editingProviderId ? '••••••••' : 'Paste API key (encrypted on server)'}
                    className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
                  />
                </div>
              )}

              {(formCatalogId === 'custom_openai' || selectedCatalog?.authType === 'custom_header') && (
                <div>
                  <label htmlFor="modal-header" className="block text-xs text-[var(--md-on-surface-variant)] mb-1">
                    Auth Header
                  </label>
                  <select
                    id="modal-header"
                    value={formAuthHeader}
                    onChange={(e) => setFormAuthHeader(e.target.value)}
                    className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 py-2 text-sm font-mono text-[var(--md-on-surface)]"
                  >
                    <option value="Authorization">Authorization (Bearer)</option>
                    <option value="x-api-key">x-api-key</option>
                    <option value="api-key">api-key</option>
                    <option value="x-goog-api-key">x-goog-api-key</option>
                    <option value="x-auth-token">x-auth-token</option>
                  </select>
                </div>
              )}

              {selectedCatalog?.isLocalOnly && (
                <GlassToggle
                  id="tgl-modal-local"
                  label={isId ? 'Izinkan Endpoint Lokal (Loopback Saja)' : 'Allow Local Endpoint (Loopback Only)'}
                  description={isId ? 'Hanya mengizinkan localhost / 127.0.0.1 / [::1].' : 'Strictly restricts connection to localhost / 127.0.0.1 / [::1].'}
                  checked={formAllowLocal}
                  onChange={setFormAllowLocal}
                />
              )}

              {formError && (
                <p role="alert" className="text-xs font-medium text-[var(--lg-error-text)]">
                  {formError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <div>
                  {editingProviderId &&
                    overview.providers.find((p) => p.id === editingProviderId)?.hasApiKey && (
                      <GlassButton
                        variant="danger"
                        size="sm"
                        disabled={formSaving}
                        onClick={() => void handleRemoveKeyOnly()}
                      >
                        {isId ? 'Hapus Kunci Tersimpan' : 'Remove Saved Key'}
                      </GlassButton>
                    )}
                </div>
                <div className="flex items-center gap-2">
                  <GlassButton variant="secondary" onClick={closeModal}>
                    {isId ? 'Batal' : 'Cancel'}
                  </GlassButton>
                  <GlassButton type="submit" variant="primary" disabled={formSaving}>
                    {formSaving ? (isId ? 'Menyimpan…' : 'Saving…') : isId ? 'Simpan Terenkripsi' : 'Save Encrypted'}
                  </GlassButton>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
