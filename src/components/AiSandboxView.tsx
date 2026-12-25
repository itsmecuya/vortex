import React, { useState } from 'react';
import { Bot, Check, Send, ShieldAlert, X } from 'lucide-react';
import type { BotRuntimeConfig, Language } from '../core/designTokens';
import { GlassButton, GlassCard } from './LiquidGlass';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  timestamp: string;
}

interface PendingPermissionRequest {
  id: string;
  sender: string;
  request: string;
  status: 'pending' | 'approved' | 'denied';
}

export interface AiSandboxViewProps {
  language: Language;
  config: BotRuntimeConfig;
  onLog: (level: 'AI' | 'ERROR' | 'INFO', message: string) => void;
}

export function AiSandboxView({ language, config, onLog }: AiSandboxViewProps) {
  const isId = language === 'id';
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-1',
      role: 'assistant',
      text: isId
        ? `Halo, saya ${config.aiName} dari ${config.botName} Core. Coba ketik perintah seperti "${config.prefix}menu", "${config.prefix}s+a", "${config.prefix}vv", atau ajukan pertanyaan bebas untuk menguji alur balasan AI Vortex.`
        : `Hi, I am ${config.aiName} inside ${config.botName} Core. Try testing commands like "${config.prefix}menu", "${config.prefix}s+a", "${config.prefix}vv", or ask any question to test Vortex AI replies.`,
      timestamp: '00:00',
    },
  ]);

  const [permissions, setPermissions] = useState<PendingPermissionRequest[]>([
    {
      id: '#104',
      sender: '+62 857-9910-4421',
      request: `${config.prefix}play Calm Down Rema`,
      status: 'pending',
    },
    {
      id: '#105',
      sender: '+62 813-2209-8810',
      request: `${config.prefix}dl https://vt.tiktok.com/...`,
      status: 'pending',
    },
  ]);

  const quickCommands = [
    `${config.prefix}menu`,
    `${config.prefix}alive`,
    `${config.prefix}s+a`,
    `${config.prefix}vv me`,
    `${config.prefix}antidelete private`,
    isId ? 'Jelaskan alur Node.js 22 & Baileys 7.0.2 di Android 16' : 'Explain how Node.js 22 & Baileys 7.0.2 run on Android 16',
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
    setLoading(true);
    onLog('AI', `Sent prompt to ${config.aiName}: ${prompt.slice(0, 80)}`);

    try {
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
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

  const handlePermission = (id: string, nextStatus: 'approved' | 'denied') => {
    setPermissions((prev) =>
      prev.map((item) => (item.id === id ? { ...item, status: nextStatus } : item))
    );
    const cmd = nextStatus === 'approved' ? `${config.prefix}allow ${id}` : `${config.prefix}deny ${id}`;
    onLog('AI', `Executed owner gate ${cmd}`);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-bold text-[var(--md-on-surface)]">
          {isId ? `Asisten AI ${config.aiName} & Uji Perintah` : `${config.aiName} AI Assistant & Sandbox`}
        </h2>
        <p className="mt-1 text-sm text-[var(--md-on-surface-variant)]">
          {isId
            ? 'Uji langsung respons Riri (Gemini) serta kelola antrean persetujuan pemilik (.allow / .deny) khas Vortex.'
            : 'Test live Riri replies powered by Gemini and manage Vortex owner permission gates (.allow / .deny).'}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Chat Sandbox */}
        <GlassCard className="lg:col-span-8 flex flex-col min-h-[480px]">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--md-outline-variant)]">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-[var(--md-primary)]" aria-hidden="true" />
              <span className="text-sm font-semibold text-[var(--md-on-surface)]">
                {config.aiName} · {config.botName} ({config.mode})
              </span>
            </div>
            <span className="text-xs font-mono text-[var(--md-on-surface-muted)]">
              gemini-helium
            </span>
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

        {/* Owner Permission Gate (.allow / .deny) */}
        <GlassCard className="lg:col-span-4 flex flex-col">
          <div className="flex items-center gap-2 pb-3 border-b border-[var(--md-outline-variant)]">
            <ShieldAlert className="h-4 w-4 text-[var(--md-primary)]" aria-hidden="true" />
            <h3 className="text-base font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Gerbang Izin Pemilik' : 'Owner Permission Gate'}
            </h3>
          </div>
          <p className="mt-2 text-xs text-[var(--md-on-surface-muted)] leading-relaxed">
            {isId
              ? 'Sesuai fitur keamanan Vortex, permintaan AI dari pengguna non-sudo menunggu persetujuan pemilik.'
              : 'Following Vortex security design, AI requests from non-sudo users wait for owner approval.'}
          </p>

          <div className="mt-4 divide-y divide-[var(--md-outline-variant)] flex-1">
            {permissions.map((req) => (
              <div key={req.id} className="py-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-medium text-[var(--md-on-surface)]">
                    {req.id} · {req.sender}
                  </span>
                  <span
                    className={`font-medium ${
                      req.status === 'approved'
                        ? 'text-[var(--lg-success-text)]'
                        : req.status === 'denied'
                          ? 'text-[var(--lg-error-text)]'
                          : 'text-[var(--lg-warning-text)]'
                    }`}
                  >
                    {req.status === 'approved'
                      ? isId
                        ? 'Diizinkan'
                        : 'Approved'
                      : req.status === 'denied'
                        ? isId
                          ? 'Ditolak'
                          : 'Denied'
                        : isId
                          ? 'Menunggu'
                          : 'Pending'}
                  </span>
                </div>
                <p className="text-xs font-mono text-[var(--md-on-surface-variant)] bg-[var(--md-surface-container-low)] rounded-lg px-2.5 py-1.5">
                  {req.request}
                </p>
                {req.status === 'pending' && (
                  <div className="flex items-center gap-2 pt-1">
                    <GlassButton
                      size="sm"
                      variant="primary"
                      icon={<Check className="h-3.5 w-3.5" />}
                      onClick={() => handlePermission(req.id, 'approved')}
                    >
                      .allow
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      variant="danger"
                      icon={<X className="h-3.5 w-3.5" />}
                      onClick={() => handlePermission(req.id, 'denied')}
                    >
                      .deny
                    </GlassButton>
                  </div>
                )}
              </div>
            ))}
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
