import React, { useState } from 'react';
import { Play, Terminal, Upload, X } from 'lucide-react';
import type { Language } from '../core/designTokens';
import { vortexApi, type AccountWithRuntimeDto, type PreviewCommandResponseDto } from '../core/apiClient';
import { GlassButton, GlassCard } from './LiquidGlass';

export interface CommandCenterViewProps {
  language: Language;
  accounts: AccountWithRuntimeDto[];
  selectedAccountId: string | null;
  onSelectAccount: (id: string) => void;
}

const QUICK_COMMANDS = ['.ping', '.menu', '.yts lofi chill', '.lyrics bohemian rhapsody', '.calc 25 * 4', '.qr https://example.com', '.status', '.info'];

export function CommandCenterView({
  language,
  accounts,
  selectedAccountId,
  onSelectAccount,
}: CommandCenterViewProps) {
  const isId = language === 'id';
  const [commandText, setCommandText] = useState('.ping');
  const [isGroup, setIsGroup] = useState(true);
  const [isOwner, setIsOwner] = useState(true);
  const [isSudo, setIsSudo] = useState(true);
  const [isGroupAdmin, setIsGroupAdmin] = useState(true);
  const [quotedText, setQuotedText] = useState('');
  const [sampleMedia, setSampleMedia] = useState<{
    base64: string;
    mimeType: string;
    name: string;
    kind: 'IMAGE' | 'VIDEO' | 'AUDIO' | 'STICKER' | 'DOCUMENT';
  } | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<PreviewCommandResponseDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<Array<{ cmd: string; handled: boolean; pluginId: string | null; durationMs: number; at: string }>>([]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4.5 * 1024 * 1024) {
      setError(isId ? 'Ukuran sample media maksimal 4.5 MB di Command Center.' : 'Sample media limit is 4.5 MB in Command Center.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const mime = file.type || 'application/octet-stream';
      const kind = mime.startsWith('image/webp')
        ? 'STICKER'
        : mime.startsWith('image/')
          ? 'IMAGE'
          : mime.startsWith('video/')
            ? 'VIDEO'
            : mime.startsWith('audio/')
              ? 'AUDIO'
              : 'DOCUMENT';
      setSampleMedia({ base64: dataUrl, mimeType: mime, name: file.name, kind });
      setError(null);
    };
    reader.readAsDataURL(file);
  };

  const handleExecute = async (overrideCmd?: string) => {
    const text = (overrideCmd ?? commandText).trim();
    if (!text) return;
    setRunning(true);
    setError(null);
    try {
      const res = await vortexApi.runPreviewCommand({
        commandText: text,
        accountId: selectedAccountId ?? undefined,
        isGroup,
        isOwner,
        isSudo,
        isGroupAdmin,
        quotedText: quotedText.trim() || undefined,
        sampleMediaBase64: sampleMedia?.base64,
        sampleMediaMimeType: sampleMedia?.mimeType,
        sampleMediaKind: sampleMedia?.kind,
        sampleTarget: 'quoted',
      });
      setResult(res);
      setHistory((prev) => [
        {
          cmd: text,
          handled: res.handled,
          pluginId: res.pluginId,
          durationMs: res.durationMs,
          at: new Date().toLocaleTimeString(),
        },
        ...prev.slice(0, 14),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Command execution failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <GlassCard elevated className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[var(--md-on-surface)] flex items-center gap-2">
              <Terminal className="h-5 w-5 text-[var(--md-primary)]" />
              {isId ? 'Command Center (Runtime Lokal)' : 'Command Center (Local Runtime)'}
            </h2>
            <p className="text-xs text-[var(--md-on-surface-muted)] mt-0.5">
              {isId
                ? 'Menjalankan handler plugin asli melalui /api/preview/command. Aksi khusus socket WhatsApp aktif akan menampilkan pemberitahuan jujur.'
                : 'Dispatches real plugin handlers via /api/preview/command. Actions requiring a live WhatsApp socket report honestly.'}
            </p>
          </div>
          {accounts.length > 0 && (
            <select
              value={selectedAccountId ?? accounts[0].id}
              onChange={(e) => onSelectAccount(e.target.value)}
              className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] text-sm text-[var(--md-on-surface)]"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({a.config.prefix})
                </option>
              ))}
            </select>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleExecute();
          }}
          className="flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            value={commandText}
            onChange={(e) => setCommandText(e.target.value)}
            placeholder={isId ? 'Ketik perintah, mis. .ping atau .yts judul lagu' : 'Enter command, e.g. .ping or .yts song title'}
            className="flex-1 h-10 px-4 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--lg-glass-border-strong)] font-mono text-sm text-[var(--md-on-surface)]"
          />
          <GlassButton
            type="submit"
            variant="primary"
            icon={<Play className="h-4 w-4" />}
            disabled={running || !commandText.trim()}
          >
            {running ? (isId ? 'Menjalankan…' : 'Running…') : isId ? 'Jalankan' : 'Run'}
          </GlassButton>
        </form>

        <div className="flex flex-wrap gap-1.5">
          {QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => {
                setCommandText(cmd);
                void handleExecute(cmd);
              }}
              className="px-2.5 py-1 rounded-lg border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] hover:bg-[var(--md-secondary-container)] text-xs font-mono text-[var(--md-on-surface-variant)] cursor-pointer transition-colors"
            >
              {cmd}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-[var(--md-outline-variant)]">
          <div className="space-y-2">
            <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">{isId ? 'Konteks & Izin' : 'Context & Permissions'}</p>
            <div className="flex flex-wrap gap-3 text-xs text-[var(--md-on-surface)]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={isGroup} onChange={(e) => setIsGroup(e.target.checked)} />
                Group
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={isOwner} onChange={(e) => setIsOwner(e.target.checked)} />
                Owner
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={isSudo} onChange={(e) => setIsSudo(e.target.checked)} />
                Sudo
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={isGroupAdmin} onChange={(e) => setIsGroupAdmin(e.target.checked)} />
                Group Admin
              </label>
            </div>
            <input
              type="text"
              value={quotedText}
              onChange={(e) => setQuotedText(e.target.value)}
              placeholder={isId ? 'Teks pesan quoted opsional (mis. untuk .tr, .calc)' : 'Optional quoted message text'}
              className="w-full h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)]"
            />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-[var(--md-on-surface-muted)]">
              {isId ? 'Lampiran Media Sample (untuk .s, .s+a, .toimg, .probe)' : 'Sample Media Attachment (for .s, .s+a, .toimg, .probe)'}
            </p>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] hover:bg-[var(--md-surface-container)] text-xs font-medium text-[var(--md-on-surface)] cursor-pointer">
                <Upload className="h-3.5 w-3.5" />
                {isId ? 'Pilih File' : 'Choose File'}
                <input type="file" onChange={handleFileChange} className="sr-only" />
              </label>
              {sampleMedia && (
                <div className="flex items-center gap-1.5 text-xs font-mono text-[var(--md-on-surface-variant)] truncate">
                  <span className="truncate max-w-[200px]">{sampleMedia.name}</span>
                  <button
                    type="button"
                    aria-label="Clear file"
                    onClick={() => setSampleMedia(null)}
                    className="p-1 rounded hover:bg-[var(--md-secondary-container)] cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </GlassCard>

      {error && (
        <GlassCard compact className="border-[#E11D48]/35 text-xs text-[var(--lg-error-text)]">
          {error}
        </GlassCard>
      )}

      {result && (
        <GlassCard className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--md-outline-variant)] text-xs font-mono">
            <span className="text-[var(--md-on-surface)] font-semibold">
              {result.command ?? 'hook'} · {result.pluginId ?? 'none'} · {result.durationMs}ms
            </span>
            <span className={result.error ? 'text-[var(--lg-warning-text)]' : 'text-[var(--lg-success-text)]'}>
              {result.handled ? (isId ? 'ditangani' : 'handled') : isId ? 'tidak ditangani' : 'unhandled'}
            </span>
          </div>

          {result.error && (
            <p className="text-xs rounded-xl px-3.5 py-2.5 border border-[var(--lg-warning)]/35 bg-[var(--lg-warning)]/10 text-[var(--lg-warning-text)]">
              {result.error}
            </p>
          )}

          {result.reactions.length > 0 && (
            <p className="text-xs text-[var(--md-on-surface-muted)]">
              {isId ? 'Reaksi:' : 'Reactions:'} {result.reactions.join(' ')}
            </p>
          )}

          {result.replies.length > 0 && (
            <div className="space-y-2">
              {result.replies.map((reply, idx) => (
                <pre
                  key={idx}
                  className="p-3.5 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs font-mono whitespace-pre-wrap break-words text-[var(--md-on-surface)]"
                >
                  {reply}
                </pre>
              ))}
            </div>
          )}

          {result.media.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {result.media.map((m, idx) => (
                <div
                  key={idx}
                  className="rounded-xl p-3 border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] space-y-2"
                >
                  <p className="text-[11px] font-mono text-[var(--md-on-surface-muted)]">
                    {m.kind} · {m.mimeType} · {Math.round(m.sizeBytes / 1024)} KB
                  </p>
                  {m.dataUrl && (m.kind === 'image' || m.kind === 'sticker') && (
                    <img src={m.dataUrl} alt={m.fileName ?? m.kind} className="max-h-56 rounded-lg object-contain bg-black/5" />
                  )}
                  {m.dataUrl && m.kind === 'audio' && <audio controls src={m.dataUrl} className="w-full" />}
                  {m.dataUrl && m.kind === 'video' && <video controls src={m.dataUrl} className="max-h-56 rounded-lg w-full" />}
                  {m.caption && <p className="text-xs text-[var(--md-on-surface-variant)]">{m.caption}</p>}
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {history.length > 0 && (
        <GlassCard className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--md-on-surface)]">{isId ? 'Riwayat Eksekusi' : 'Execution History'}</h3>
          <div className="divide-y divide-[var(--md-outline-variant)] text-xs font-mono">
            {history.map((h, i) => (
              <div key={`${h.cmd}-${i}`} className="py-2 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setCommandText(h.cmd);
                    void handleExecute(h.cmd);
                  }}
                  className="text-left text-[var(--md-primary)] hover:underline truncate cursor-pointer"
                >
                  {h.cmd}
                </button>
                <span className="text-[var(--md-on-surface-muted)] whitespace-nowrap shrink-0 tabular-nums">
                  {h.pluginId ?? '—'} · {h.durationMs}ms · {h.at}
                </span>
              </div>
            ))}
          </div>
        </GlassCard>
      )}
    </div>
  );
}
