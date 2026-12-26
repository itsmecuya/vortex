import React, { useEffect, useState } from 'react';
import { Bot, Check, Plus, RefreshCw, Send, ShieldAlert, Sparkles, Trash2, X } from 'lucide-react';
import type { BotRuntimeConfig, Language, StickerCommandBinding } from '../core/designTokens';
import { VORTEX_PLUGINS } from '../core/vortexCatalog';
import { simulateVortexCommand } from '../utils/vortexCore';
import { vortexApi, type AiPermissionStateDto } from '../core/apiClient';
import { GlassButton, GlassCard } from './LiquidGlass';
import { AiProviderCenterView } from './AiProviderCenterView';
import { AiStudioView } from './AiStudioView';
import { AiCommandCenterView } from './AiCommandCenterView';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  timestamp: string;
}

export interface AiSandboxViewProps {
  language: Language;
  config: BotRuntimeConfig;
  enabledPlugins: Record<string, boolean>;
  stickerBinds: StickerCommandBinding[];
  accountId?: string | null;
  accountLabel?: string;
  onRefreshAccounts?: () => void;
  onLog: (level: 'AI' | 'ERROR' | 'INFO', message: string) => void;
}

export function AiSandboxView({
  language,
  config,
  enabledPlugins,
  stickerBinds,
  accountId = null,
  accountLabel,
  onRefreshAccounts,
  onLog,
}: AiSandboxViewProps) {
  const isId = language === 'id';
  const [viewMode, setViewMode] = useState<'providers' | 'studio' | 'command' | 'sandbox'>('providers');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [aiReady, setAiReady] = useState<boolean>(false);
  const [aiStatusLabel, setAiStatusLabel] = useState<string>('NOT_CONFIGURED');
  const buildWelcomeMessage = (): ChatMessage => ({
    id: `welcome-${Date.now()}`,
    role: 'assistant',
    text: isId
      ? `Halo, saya ${config.aiName} dari ${config.botName} Core. Coba ketik perintah seperti "${config.prefix}menu", "${config.prefix}alive", "${config.prefix}s+a", "${config.prefix}vv me", atau "${config.prefix}antidelete".`
      : `Hi, I am ${config.aiName} inside ${config.botName} Core. Try testing commands like "${config.prefix}menu", "${config.prefix}alive", "${config.prefix}s+a", "${config.prefix}vv me", or "${config.prefix}antidelete".`,
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });
  const [messages, setMessages] = useState<ChatMessage[]>(() => [buildWelcomeMessage()]);
  const [permState, setPermState] = useState<AiPermissionStateDto | null>(null);
  const [permLoading, setPermLoading] = useState(false);
  const [permError, setPermError] = useState<string | null>(null);
  const [newSender, setNewSender] = useState('');
  const [newReqText, setNewReqText] = useState('');
  const [newScope, setNewScope] = useState<'ai_chat' | 'ai_media' | 'ai_tools'>('ai_chat');
  const [showAddForm, setShowAddForm] = useState(false);

  const loadPermissions = async (targetAccountId: string) => {
    setPermLoading(true);
    setPermError(null);
    try {
      const data = await vortexApi.getAiPermissions(targetAccountId);
      setPermState(data);
    } catch (err) {
      setPermError(err instanceof Error ? err.message : isId ? 'Gagal memuat gerbang izin.' : 'Failed to load permission gate.');
    } finally {
      setPermLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    if (!accountId) {
      setAiReady(false);
      setAiStatusLabel('NOT_CONFIGURED');
      setPermState(null);
      return;
    }
    void vortexApi
      .getAiOverview(accountId)
      .then((overview) => {
        if (!active) return;
        setAiStatusLabel(overview.status);
        setAiReady(
          overview.status !== 'DISABLED' &&
            (overview.connectedCount > 0 ||
              overview.configuredCount > 0 ||
              (overview.envGeminiPresent && overview.settings.mode === 'PERSONAL'))
        );
      })
      .catch(() => {
        if (!active) return;
        setAiReady(false);
        setAiStatusLabel('NOT_CONFIGURED');
      });
    void loadPermissions(accountId);
    return () => {
      active = false;
    };
  }, [accountId, viewMode]);

  const quickCommands = [
    `${config.prefix}menu`,
    `${config.prefix}alive`,
    `${config.prefix}s+a`,
    `${config.prefix}vv me`,
    `${config.prefix}antidelete`,
    `${config.prefix}setcmd`,
  ];

  const sendMessage = async (textToSend?: string) => {
    const prompt = (textToSend ?? input).trim();
    if (!prompt || loading) return;

    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: prompt,
      timestamp: now,
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    onLog('AI', `Sent prompt to ${config.aiName}: ${prompt.slice(0, 80)}`);

    // When no AI provider is configured, run the local rule-based Vortex command simulator
    if (!aiReady) {
      const reply = simulateVortexCommand(prompt, {
        config,
        enabledPlugins,
        stickerBinds,
        plugins: VORTEX_PLUGINS,
        language,
      });
      setMessages((prev) => [
        ...prev,
        { id: `sim-${Date.now()}`, role: 'assistant', text: reply, timestamp: now },
      ]);
      onLog('INFO', `Local command simulator handled "${prompt.slice(0, 48)}"`);
      return;
    }

    setLoading(true);
    try {
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: accountId ?? undefined,
          message: prompt,
          botName: config.botName,
          aiName: config.aiName,
          prefix: config.prefix,
          mode: config.mode,
          language,
          history: nextHistory
            .filter((m) => m.role === 'user' || m.role === 'assistant')
            .map((m) => ({ role: m.role, text: m.text })),
        }),
      });

      const data = (await response.json()) as { reply?: string; error?: string };
      if (!response.ok || !data.reply) {
        const errText = data.error || 'AI service returned an error.';
        setMessages((prev) => [
          ...prev,
          { id: `e-${Date.now()}`, role: 'error', text: errText, timestamp: now },
        ]);
        onLog('ERROR', errText);
        return;
      }

      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'assistant', text: data.reply!, timestamp: now },
      ]);
      onLog('AI', `${config.aiName} replied (${data.reply.length} chars)`);
    } catch (err) {
      const errText = err instanceof Error ? err.message : 'Network error calling /api/ai/chat';
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: 'error', text: errText, timestamp: now },
      ]);
      onLog('ERROR', errText);
    } finally {
      setLoading(false);
    }
  };

  const handlePermission = async (id: string, nextStatus: 'approved' | 'denied' | 'revoked') => {
    if (!accountId) return;
    setPermError(null);
    try {
      const res = await vortexApi.decideAiPermissionRequest(accountId, id, nextStatus);
      setPermState(res.state);
      onLog('AI', `Server owner gate ${nextStatus} request ${id}`);
    } catch (err) {
      setPermError(err instanceof Error ? err.message : 'Failed to update permission.');
    }
  };

  const handleRemoveRule = async (target: string) => {
    if (!accountId) return;
    setPermError(null);
    try {
      const res = await vortexApi.removeAiPermissionRule(accountId, target);
      setPermState(res.state);
      onLog('AI', `Removed AI access rule for ${target}`);
    } catch (err) {
      setPermError(err instanceof Error ? err.message : 'Failed to remove rule.');
    }
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId || !newSender.trim() || !newReqText.trim()) return;
    setPermError(null);
    try {
      const res = await vortexApi.createAiPermissionRequest(accountId, {
        senderJid: newSender.trim(),
        requestText: newReqText.trim(),
        scope: newScope,
      });
      setPermState(res.state);
      setNewSender('');
      setNewReqText('');
      setShowAddForm(false);
      onLog('INFO', `Recorded server permission request ${res.request.id} (${newScope})`);
    } catch (err) {
      setPermError(err instanceof Error ? err.message : 'Failed to create request.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--md-on-surface)]">
            {isId ? 'AI Command Center' : 'AI Command Center'}
          </h2>
          <p className="mt-1 text-sm text-[var(--md-on-surface-variant)]">
            {isId
              ? `Status saat ini: ${aiStatusLabel}. Hubungkan provider AI gratis atau BYOK terenkripsi, atau uji simulator perintah secara lokal.`
              : `Current status: ${aiStatusLabel}. Connect free or encrypted BYOK AI providers, or test commands in the local simulator.`}
          </p>
        </div>

        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[var(--md-surface-container)] border border-[var(--md-outline-variant)]">
          <button
            type="button"
            onClick={() => setViewMode('providers')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0 ${
              viewMode === 'providers'
                ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                : 'text-[var(--md-on-surface-variant)]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Providers
          </button>
          <button
            type="button"
            onClick={() => setViewMode('studio')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0 ${
              viewMode === 'studio'
                ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                : 'text-[var(--md-on-surface-variant)]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            AI Studio
          </button>
          <button
            type="button"
            onClick={() => setViewMode('command')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0 ${
              viewMode === 'command'
                ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                : 'text-[var(--md-on-surface-variant)]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Command Center
          </button>
          <button
            type="button"
            onClick={() => setViewMode('sandbox')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0 ${
              viewMode === 'sandbox'
                ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                : 'text-[var(--md-on-surface-variant)]'
            }`}
          >
            <Bot className="h-3.5 w-3.5" />
            {isId ? 'Chat & Simulator' : 'Chat & Simulator'}
          </button>
        </div>
      </div>

      {viewMode === 'providers' ? (
        <AiProviderCenterView
          language={language}
          accountId={accountId}
          accountLabel={accountLabel}
          onRefreshAccounts={onRefreshAccounts}
        />
      ) : viewMode === 'studio' ? (
        <AiStudioView
          language={language}
          accountId={accountId}
          onLog={onLog}
        />
      ) : viewMode === 'command' ? (
        <AiCommandCenterView
          language={language}
          accountId={accountId}
          onLog={onLog}
        />
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Chat Sandbox */}
        <GlassCard className="lg:col-span-8 flex flex-col min-h-[480px]">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--md-outline-variant)]">
            <div className="flex items-center gap-2 min-w-0">
              <Bot className="h-4 w-4 text-[var(--md-primary)] shrink-0" aria-hidden="true" />
              <span className="text-sm font-semibold text-[var(--md-on-surface)] truncate">
                {config.aiName} · {config.botName} ({config.mode})
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-mono text-[var(--md-on-surface-muted)]">
                {!aiReady
                  ? isId
                    ? 'Simulator Lokal'
                    : 'Local Simulator'
                  : aiStatusLabel}
              </span>
              <button
                type="button"
                onClick={() => setMessages([buildWelcomeMessage()])}
                title={isId ? 'Bersihkan percakapan' : 'Clear chat'}
                aria-label={isId ? 'Bersihkan percakapan' : 'Clear chat'}
                className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:text-[var(--md-on-surface)] hover:bg-[var(--md-secondary-container)] transition-colors cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto py-4 space-y-3 max-h-[380px] pr-1">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                    msg.role === 'user'
                      ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                      : msg.role === 'error'
                        ? 'bg-[#E11D48]/12 text-[var(--lg-error-text)] border border-[#E11D48]/30'
                        : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface)] border border-[var(--md-outline-variant)]'
                  }`}
                >
                  {msg.text}
                </div>
                <span className="mt-1 text-[11px] font-mono text-[var(--md-on-surface-muted)] tabular-nums">
                  {msg.role === 'user' ? (isId ? 'Anda' : 'You') : config.aiName} · {msg.timestamp}
                </span>
              </div>
            ))}
            {loading && (
              <div className="text-xs text-[var(--md-on-surface-muted)] px-1">
                {isId ? `${config.aiName} sedang mengetik…` : `${config.aiName} is thinking…`}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5 py-2 border-t border-[var(--md-outline-variant)]">
            {quickCommands.map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => sendMessage(cmd)}
                className="px-2.5 py-1 text-xs rounded-lg bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-[var(--md-on-surface-variant)] hover:bg-[var(--md-secondary-container)] hover:text-[var(--md-on-surface)] transition-colors cursor-pointer"
              >
                {cmd}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="mt-2 flex items-center gap-2"
          >
            <label htmlFor="riri-prompt-input" className="sr-only">
              {isId ? 'Pesan untuk Riri' : 'Message for Riri'}
            </label>
            <input
              id="riri-prompt-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                isId
                  ? `Tulis perintah (${config.prefix}menu) atau tanya ${config.aiName}…`
                  : `Type a command (${config.prefix}menu) or ask ${config.aiName}…`
              }
              className="flex-1 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3.5 py-2.5 text-sm text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
            />
            <GlassButton
              type="submit"
              variant="primary"
              disabled={loading || !input.trim()}
              icon={<Send className="h-4 w-4" />}
            >
              {isId ? 'Kirim' : 'Send'}
            </GlassButton>
          </form>
        </GlassCard>

        {/* Server-Side Owner Permission Gate (SQLite + ai_allow / ai_deny KV) */}
        <GlassCard className="lg:col-span-4 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--md-outline-variant)]">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-[var(--md-primary)]" aria-hidden="true" />
              <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
                {isId ? 'Gerbang Izin Pemilik' : 'Owner Permission Gate'}
              </h3>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => accountId && void loadPermissions(accountId)}
                title={isId ? 'Segarkan daftar izin' : 'Refresh permissions'}
                aria-label={isId ? 'Segarkan daftar izin' : 'Refresh permissions'}
                className="p-1.5 rounded-lg text-[var(--md-on-surface-muted)] hover:bg-[var(--md-secondary-container)] transition-colors cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${permLoading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setShowAddForm((v) => !v)}
                title={isId ? 'Catat permintaan izin baru' : 'Queue permission request'}
                aria-label={isId ? 'Catat permintaan izin baru' : 'Queue permission request'}
                className="p-1.5 rounded-lg text-[var(--md-primary)] hover:bg-[var(--md-secondary-container)] transition-colors cursor-pointer"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
          <p className="mt-2 text-xs text-[var(--md-on-surface-muted)] leading-relaxed">
            {isId
              ? 'Tersimpan di server (SQLite) & tersinkron ke daftar ai_allow/ai_deny perintah .ai. Persetujuan AI tidak pernah memberikan izin kirim WhatsApp atau akses sudo.'
              : 'Server-backed (SQLite) and synced with .ai allow/deny lists. AI approval never grants WhatsApp send or sudo privileges.'}
          </p>

          {permError && (
            <p role="alert" className="mt-2 text-xs text-[var(--lg-error-text)] rounded-lg bg-[#E11D48]/10 px-2.5 py-1.5">
              {permError}
            </p>
          )}

          {showAddForm && accountId && (
            <form onSubmit={handleCreateRequest} className="mt-3 p-2.5 rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] space-y-2">
              <input
                type="text"
                required
                value={newSender}
                onChange={(e) => setNewSender(e.target.value)}
                placeholder={isId ? 'Nomor / JID (mis. 628123456789)' : 'Phone / JID (e.g. 628123456789)'}
                className="w-full rounded-lg border border-[var(--md-outline-variant)] bg-transparent px-2.5 py-1.5 text-xs text-[var(--md-on-surface)]"
              />
              <input
                type="text"
                required
                value={newReqText}
                onChange={(e) => setNewReqText(e.target.value)}
                placeholder={isId ? `Perintah (mis. ${config.prefix}ai ringkas)` : `Request (e.g. ${config.prefix}ai summarize)`}
                className="w-full rounded-lg border border-[var(--md-outline-variant)] bg-transparent px-2.5 py-1.5 text-xs text-[var(--md-on-surface)]"
              />
              <div className="flex items-center gap-2">
                <select
                  aria-label="Permission scope"
                  value={newScope}
                  onChange={(e) => setNewScope(e.target.value as 'ai_chat' | 'ai_media' | 'ai_tools')}
                  className="flex-1 rounded-lg border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] px-2 py-1 text-xs text-[var(--md-on-surface)]"
                >
                  <option value="ai_chat">ai_chat</option>
                  <option value="ai_media">ai_media</option>
                  <option value="ai_tools">ai_tools</option>
                </select>
                <GlassButton type="submit" size="sm" variant="primary">
                  {isId ? 'Simpan' : 'Add'}
                </GlassButton>
              </div>
            </form>
          )}

          {permState && (permState.allowList.length > 0 || permState.denyList.length > 0) && (
            <div className="mt-3 space-y-1.5 text-[11px]">
              {permState.allowList.map((t) => (
                <div key={`a-${t}`} className="flex items-center justify-between gap-2 rounded-lg bg-[color-mix(in_srgb,var(--lg-success)_10%,transparent)] px-2.5 py-1">
                  <span className="font-mono text-[var(--lg-success-text)] truncate">ALLOW · {t}</span>
                  <button type="button" onClick={() => void handleRemoveRule(t)} className="text-[var(--md-on-surface-muted)] hover:text-[var(--lg-error-text)] cursor-pointer" aria-label={`Remove allow ${t}`}>
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
              {permState.denyList.map((t) => (
                <div key={`d-${t}`} className="flex items-center justify-between gap-2 rounded-lg bg-[color-mix(in_srgb,var(--lg-error)_10%,transparent)] px-2.5 py-1">
                  <span className="font-mono text-[var(--lg-error-text)] truncate">DENY · {t}</span>
                  <button type="button" onClick={() => void handleRemoveRule(t)} className="text-[var(--md-on-surface-muted)] hover:text-[var(--md-on-surface)] cursor-pointer" aria-label={`Remove deny ${t}`}>
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="mt-4 divide-y divide-[var(--md-outline-variant)] flex-1 overflow-y-auto max-h-[280px]">
            {!accountId ? (
              <p className="py-4 text-xs text-[var(--md-on-surface-muted)]">
                {isId ? 'Pilih akun WhatsApp untuk mengelola izin server.' : 'Select a WhatsApp account to manage server permissions.'}
              </p>
            ) : !permState || permState.requests.length === 0 ? (
              <p className="py-4 text-xs text-[var(--md-on-surface-muted)]">
                {isId ? 'Belum ada antrian permintaan izin. Klik + untuk menambahkan.' : 'No permission requests queued. Click + to add one.'}
              </p>
            ) : (
              permState.requests.map((req) => (
                <div key={req.id} className="py-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-medium text-[var(--md-on-surface)] truncate">
                      {req.senderDigits || req.senderJid} · {req.scope}
                    </span>
                    <span
                      className={`font-medium shrink-0 ${
                        req.status === 'approved'
                          ? 'text-[var(--lg-success-text)]'
                          : req.status === 'denied' || req.status === 'revoked'
                            ? 'text-[var(--lg-error-text)]'
                            : 'text-[var(--lg-warning-text)]'
                      }`}
                    >
                      {req.status === 'approved'
                        ? isId ? 'Diizinkan' : 'Approved'
                        : req.status === 'denied'
                          ? isId ? 'Ditolak' : 'Denied'
                          : req.status === 'revoked'
                            ? isId ? 'Dicabut' : 'Revoked'
                            : isId ? 'Menunggu' : 'Pending'}
                    </span>
                  </div>
                  <p className="text-xs font-mono text-[var(--md-on-surface-variant)] bg-[var(--md-surface-container-low)] rounded-lg px-2.5 py-1.5 break-words">
                    {req.requestText}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {req.status === 'pending' ? (
                      <>
                        <GlassButton
                          size="sm"
                          variant="primary"
                          icon={<Check className="h-3.5 w-3.5" />}
                          onClick={() => void handlePermission(req.id, 'approved')}
                        >
                          .allow
                        </GlassButton>
                        <GlassButton
                          size="sm"
                          variant="danger"
                          icon={<X className="h-3.5 w-3.5" />}
                          onClick={() => void handlePermission(req.id, 'denied')}
                        >
                          .deny
                        </GlassButton>
                      </>
                    ) : req.status === 'approved' ? (
                      <GlassButton
                        size="sm"
                        variant="danger"
                        icon={<X className="h-3.5 w-3.5" />}
                        onClick={() => void handlePermission(req.id, 'revoked')}
                      >
                        {isId ? 'Cabut Izin' : 'Revoke'}
                      </GlassButton>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>
        </GlassCard>
      </div>
      )}
    </div>
  );
}
