import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Loader2,
  Paperclip,
  Play,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { Language } from '../core/designTokens';
import {
  vortexApi,
  type ParityInventoryResponseDto,
  type ParityStatusDto,
  type PreviewCommandResponseDto,
} from '../core/apiClient';
import { GlassButton, GlassCard } from './LiquidGlass';

export interface FeatureParityViewProps {
  language: Language;
  onLog?: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
}

interface RunnerHistoryItem {
  id: string;
  input: string;
  ts: string;
  result: PreviewCommandResponseDto;
}

const QUICK_COMMANDS = [
  '.ping',
  '.menu',
  '.calc (12+8)*3',
  '.qr https://github.com/itsmecuya/wa-agent',
  '.fancy bold WA AGENT',
  '.dice 20',
  '.bal',
  '.daily',
  '.wordle',
  '.yts lofi hip hop',
  '.dl http://127.0.0.1/test',
  '.vv',
  '.s+a',
  '.kick 628123',
];

function statusStyle(status: ParityStatusDto): string {
  switch (status) {
    case 'PASS':
      return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25';
    case 'PARTIAL':
      return 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25';
    case 'BLOCKED':
      return 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25';
    default:
      return 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-muted)] border-[var(--md-outline-variant)]';
  }
}

export function FeatureParityView({ language, onLog }: FeatureParityViewProps) {
  const isId = language === 'id';
  const [inventory, setInventory] = useState<ParityInventoryResponseDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ParityStatusDto>('ALL');

  // Preview command runner state
  const [commandText, setCommandText] = useState('.ping');
  const [isGroup, setIsGroup] = useState(true);
  const [isOwner, setIsOwner] = useState(true);
  const [isGroupAdmin, setIsGroupAdmin] = useState(true);
  const [running, setRunning] = useState(false);
  const [history, setHistory] = useState<RunnerHistoryItem[]>([]);
  const [sampleMedia, setSampleMedia] = useState<{
    name: string;
    mimeType: string;
    kind: 'IMAGE' | 'VIDEO' | 'GIF' | 'AUDIO' | 'VOICE_NOTE' | 'STICKER' | 'DOCUMENT';
    base64: string;
  } | null>(null);
  const [sampleTarget, setSampleTarget] = useState<'quoted' | 'current'>('quoted');
  const [quotedText, setQuotedText] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const loadInventory = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await vortexApi.parityInventory();
      setInventory(data);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed loading parity inventory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInventory();
  }, [loadInventory]);

  const categories = useMemo(() => {
    if (!inventory) return ['ALL'];
    const set = new Set<string>();
    for (const item of inventory.items) set.add(item.category);
    return ['ALL', ...Array.from(set).sort()];
  }, [inventory]);

  const filteredItems = useMemo(() => {
    if (!inventory) return [];
    const q = search.trim().toLowerCase();
    return inventory.items.filter((item) => {
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (statusFilter !== 'ALL' && item.logicStatus !== statusFilter) return false;
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.category.toLowerCase().includes(q) &&
        !item.upstreamSource.toLowerCase().includes(q) &&
        !item.handler.toLowerCase().includes(q) &&
        !(item.testId ?? '').toLowerCase().includes(q) &&
        !item.assertionResult.toLowerCase().includes(q) &&
        !item.notes.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [categoryFilter, inventory, search, statusFilter]);

  const handleAttachSample = (file: File | null) => {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      onLog?.('WARN', 'Preview sample media must be <= 4 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      let kind: 'IMAGE' | 'VIDEO' | 'GIF' | 'AUDIO' | 'VOICE_NOTE' | 'STICKER' | 'DOCUMENT' = 'DOCUMENT';
      if (file.type === 'image/webp') kind = 'STICKER';
      else if (file.type === 'image/gif') kind = 'GIF';
      else if (file.type.startsWith('image/')) kind = 'IMAGE';
      else if (file.type.startsWith('video/')) kind = 'VIDEO';
      else if (file.type.startsWith('audio/')) kind = 'AUDIO';
      setSampleMedia({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        kind,
        base64: res,
      });
    };
    reader.readAsDataURL(file);
  };

  const runCommand = async (rawCmd?: string) => {
    const cmd = (rawCmd ?? commandText).trim();
    if (!cmd || running) return;
    setCommandText(cmd);
    setRunning(true);
    try {
      const result = await vortexApi.runPreviewCommand({
        commandText: cmd,
        isGroup,
        isOwner,
        isSudo: isOwner,
        isGroupAdmin,
        ...(sampleMedia
          ? {
              sampleMediaBase64: sampleMedia.base64,
              sampleMediaMimeType: sampleMedia.mimeType,
              sampleMediaKind: sampleMedia.kind,
              sampleTarget,
            }
          : {}),
        ...(quotedText.trim() ? { quotedText: quotedText.trim() } : {}),
      });
      const entry: RunnerHistoryItem = {
        id: `run-${Date.now()}`,
        input: cmd,
        ts: new Date().toLocaleTimeString('en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        result,
      };
      setHistory((prev) => [entry, ...prev.slice(0, 19)]);
      if (result.error) {
        onLog?.('WARN', `Preview ${cmd}: ${result.error}`);
      } else {
        onLog?.('INFO', `Preview ${cmd} executed in ${result.durationMs}ms.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Preview execution failed.';
      onLog?.('ERROR', msg);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--md-on-surface)]">
            {isId ? 'Paritas 166 Fitur & Preview Runner' : '166-Feature Parity & Preview Runner'}
          </h2>
          <p className="mt-1 text-sm text-[var(--md-on-surface-variant)] max-w-3xl">
            {isId
              ? 'Inventaris 153 perintah utama + 13 fitur pasif/runtime dari bot referensi. Preview Runner mengeksekusi handler TypeScript asli langsung ke PluginEngine, MediaEngine, dan SQLite lokal tanpa mensimulasikan koneksi WhatsApp.'
              : 'Inventory of 153 primary commands + 13 passive/runtime features mapped to the reference bot. Preview Runner executes real TypeScript handlers against PluginEngine, MediaEngine, and local SQLite without faking a WhatsApp socket.'}
          </p>
        </div>

        <GlassButton
          size="sm"
          icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
          onClick={() => void loadInventory()}
          disabled={loading}
        >
          {isId ? 'Muat Ulang' : 'Refresh'}
        </GlassButton>
      </div>

      {/* Summary Metrics (strictly separated) */}
      {inventory && (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <GlassCard compact>
            <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--md-on-surface-muted)]">
              {isId ? 'Terdaftar' : 'Registered'}
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-on-surface)]">
              {inventory.summary.registered}
              <span className="text-xs font-normal text-[var(--md-on-surface-muted)]">/{inventory.total}</span>
            </p>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">
              {inventory.pluginCount} {isId ? 'plugin' : 'plugins'} · {inventory.uniqueCommandCount} cmd
            </p>
          </GlassCard>
          <GlassCard compact>
            <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--md-primary)]">
              {isId ? 'Diuji (Logic)' : 'Logic Tested'}
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-on-surface)]">
              {inventory.summary.logicTested}
            </p>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">
              {inventory.summary.notRun} NOT_RUN
            </p>
          </GlassCard>
          <GlassCard compact>
            <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
              {isId ? 'Logic Lolos' : 'Logic Passed'}
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-on-surface)]">
              {inventory.summary.logicPassed}
            </p>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">
              {isId ? 'Dengan bukti assertion' : 'With assertion proof'}
            </p>
          </GlassCard>
          <GlassCard compact>
            <p className="text-[11px] font-medium uppercase tracking-wide text-amber-600 dark:text-amber-400">
              Partial / Blocked
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-on-surface)]">
              {inventory.summary.logicPartial}
              <span className="text-base font-medium text-rose-600 dark:text-rose-400">
                {' '}/ {inventory.summary.logicBlocked}
              </span>
            </p>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">
              {isId ? 'Key opsional / redaksi' : 'Optional key / redacted'}
            </p>
          </GlassCard>
          <GlassCard compact>
            <p className="text-[11px] font-medium uppercase tracking-wide text-sky-600 dark:text-sky-400">
              Preview Tested
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-on-surface)]">
              {inventory.summary.previewTested}
            </p>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">
              {inventory.summary.previewPassed} PASS via HTTP
            </p>
          </GlassCard>
          <GlassCard compact>
            <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--md-on-surface-muted)]">
              Live WA Tested
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-on-surface)]">
              {inventory.summary.liveWaTested}
            </p>
            <p className="text-[11px] text-[var(--md-on-surface-muted)]">
              {isId ? 'Belum dipair' : 'Unpaired (NOT_RUN)'}
            </p>
          </GlassCard>
        </div>
      )}

      {/* Mathematical Reconciliation & Evidence Timestamps */}
      {inventory?.reconciliation && (
        <GlassCard compact className="space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Rekonsiliasi Inventaris (153 + 13 = 166 vs 164 Perintah Terdaftar)' : 'Inventory Reconciliation (153 + 13 = 166 vs 164 Registered Commands)'}
            </span>
            <span className="font-mono text-[11px] text-[var(--md-on-surface-muted)]">
              {inventory.reconciliation.conflicts.length === 0
                ? '0 conflicts'
                : `${inventory.reconciliation.conflicts.length} conflicts`}
            </span>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1.5 font-mono text-[11px] text-[var(--md-on-surface-variant)]">
            <span>
              upstream: {inventory.reconciliation.upstreamPrimaryCommands} ({inventory.reconciliation.exactPrimaryMatches} exact + {inventory.reconciliation.aliasMappedUpstream.length} alias)
            </span>
            <span>passive/gov: {inventory.reconciliation.passiveRuntimeFeatures}</span>
            <span>
              registered: {inventory.reconciliation.uniqueRegisteredCommands} / {inventory.reconciliation.registeredPlugins} plugins (+{inventory.reconciliation.extraVortexCommands.length} WA AGENT-added)
            </span>
          </div>
          <p className="text-[11px] text-[var(--md-on-surface-muted)]">
            {isId ? 'Alias upstream:' : 'Alias-mapped upstream:'}{' '}
            {inventory.reconciliation.aliasMappedUpstream.map((a) => `.${a.upstream}→.${a.mappedTo}`).join(', ')}
            {inventory.evidenceGeneratedAt
              ? ` · Evidence: ${new Date(inventory.evidenceGeneratedAt).toLocaleString()}`
              : ' · Evidence: missing'}
            {inventory.previewGeneratedAt
              ? ` · Preview: ${new Date(inventory.previewGeneratedAt).toLocaleString()}`
              : ' · Preview: not run'}
          </p>
        </GlassCard>
      )}

      {/* Runtime Dependency Strip */}
      {inventory && (
        <GlassCard compact className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
            {(
              [
                ['FFmpeg', inventory.binaries.ffmpeg, inventory.binaryPaths.ffmpeg],
                ['FFprobe', inventory.binaries.ffprobe, inventory.binaryPaths.ffprobe],
                ['ImageMagick', inventory.binaries.magick, inventory.binaryPaths.magick],
                ['yt-dlp', inventory.binaries.ytDlp, inventory.binaryPaths.ytDlp],
                ['Gemini (Optional)', inventory.binaries.geminiAvailable, inventory.binaries.geminiAvailable ? 'configured' : 'unset'],
              ] as const
            ).map(([label, ok, detail]) => (
              <div key={label} className="inline-flex items-center gap-1.5" title={detail ?? 'missing'}>
                {ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                )}
                <span className="font-semibold text-[var(--md-on-surface)]">{label}</span>
                <span className="font-mono text-[11px] text-[var(--md-on-surface-muted)]">
                  {ok ? 'ready' : 'missing'}
                </span>
              </div>
            ))}
          </div>
          <p className="text-xs text-[var(--md-on-surface-muted)] leading-relaxed">
            {inventory.whatsappIdentityNote}
          </p>
        </GlassCard>
      )}

      {/* Real Preview Command Runner */}
      <GlassCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[var(--md-primary)]" />
            <h3 className="text-base font-bold text-[var(--md-on-surface)]">
              {isId ? 'Preview Command Runner (Runtime Lokal Nyata)' : 'Preview Command Runner (Real Local Runtime)'}
            </h3>
          </div>
          <span className="text-[11px] font-mono text-[var(--md-on-surface-muted)]">
            mode: preview_local_runtime · WA: disconnected
          </span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runCommand();
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <label htmlFor="preview-cmd-input" className="sr-only">
            {isId ? 'Perintah WA AGENT' : 'WA AGENT command'}
          </label>
          <input
            id="preview-cmd-input"
            type="text"
            value={commandText}
            onChange={(e) => setCommandText(e.target.value)}
            placeholder=".calc (12+8)*3"
            className="flex-1 h-10 px-3.5 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] font-mono text-sm text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*,audio/*"
            className="hidden"
            onChange={(e) => handleAttachSample(e.target.files?.[0] ?? null)}
          />
          <GlassButton
            type="button"
            size="sm"
            icon={<Paperclip className="h-3.5 w-3.5" />}
            onClick={() => fileRef.current?.click()}
          >
            {sampleMedia ? sampleMedia.name.slice(0, 14) : isId ? 'Media Uji' : 'Sample Media'}
          </GlassButton>
          {sampleMedia && (
            <button
              type="button"
              onClick={() => setSampleMedia(null)}
              aria-label="Remove sample media"
              className="h-10 px-2.5 rounded-xl text-[var(--md-on-surface-muted)] hover:bg-[var(--md-surface-container-low)] cursor-pointer"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
          <GlassButton
            type="submit"
            variant="primary"
            size="sm"
            disabled={running}
            icon={running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          >
            {isId ? 'Jalankan' : 'Run'}
          </GlassButton>
        </form>

        <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--md-on-surface-variant)]">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={isGroup} onChange={(e) => setIsGroup(e.target.checked)} />
            <span>isGroup</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={isOwner} onChange={(e) => setIsOwner(e.target.checked)} />
            <span>isOwner / isSudo</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={isGroupAdmin} onChange={(e) => setIsGroupAdmin(e.target.checked)} />
            <span>isGroupAdmin</span>
          </label>
          <select
            aria-label="Sample media target"
            value={sampleTarget}
            onChange={(e) => setSampleTarget(e.target.value as 'quoted' | 'current')}
            className="h-7 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-2 text-[11px] font-mono text-[var(--md-on-surface)]"
          >
            <option value="quoted">target: quoted</option>
            <option value="current">target: current</option>
          </select>
          {sampleMedia && (
            <select
              aria-label="Sample media kind"
              value={sampleMedia.kind}
              onChange={(e) =>
                setSampleMedia((prev) =>
                  prev
                    ? {
                        ...prev,
                        kind: e.target.value as typeof prev.kind,
                      }
                    : null
                )
              }
              className="h-7 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-2 text-[11px] font-mono text-[var(--md-on-surface)]"
            >
              <option value="IMAGE">kind: IMAGE</option>
              <option value="VIDEO">kind: VIDEO</option>
              <option value="GIF">kind: GIF</option>
              <option value="AUDIO">kind: AUDIO</option>
              <option value="VOICE_NOTE">kind: VOICE_NOTE</option>
              <option value="STICKER">kind: STICKER</option>
              <option value="DOCUMENT">kind: DOCUMENT</option>
            </select>
          )}
          <input
            type="text"
            value={quotedText}
            onChange={(e) => setQuotedText(e.target.value)}
            placeholder={isId ? 'quotedText (uji balas teks)…' : 'quotedText (test text reply)…'}
            className="h-7 px-2.5 rounded-lg border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] text-[11px] font-mono text-[var(--md-on-surface)] min-w-[180px]"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {QUICK_COMMANDS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => void runCommand(q)}
              className="px-2.5 py-1 rounded-lg bg-[var(--md-surface-container-low)] hover:bg-[var(--md-secondary-container)] border border-[var(--md-outline-variant)] font-mono text-[11px] text-[var(--md-on-surface)] transition-colors cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>

        {history.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-[var(--md-outline-variant)]">
            {history.slice(0, 6).map((item) => (
              <div
                key={item.id}
                className="rounded-xl bg-[#101118] text-[#E6E9F4] border border-white/10 p-3.5 space-y-2 text-xs font-mono"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-white/60">
                  <span>
                    <strong className="text-[#93C5FD]">&gt; {item.input}</strong>
                    {item.result.pluginId ? ` · plugin: ${item.result.pluginId}` : ''}
                  </span>
                  <span>
                    {item.ts} · {item.result.durationMs}ms ·{' '}
                    <span className={item.result.error ? 'text-[#FCD34D]' : 'text-[#6EE7B7]'}>
                      {item.result.handled ? (item.result.error ? 'ERROR/GUARD' : 'OK') : 'UNHANDLED'}
                    </span>
                  </span>
                </div>

                {item.result.replies.map((reply, idx) => (
                  <pre key={idx} className="whitespace-pre-wrap break-words text-white/90 font-mono leading-relaxed">
                    {reply}
                  </pre>
                ))}

                {item.result.media.map((m, idx) => (
                  <div key={idx} className="pt-1 space-y-1.5">
                    <p className="text-[#7DD3FC]">
                      [media:{m.kind}] {m.mimeType} · {(m.sizeBytes / 1024).toFixed(1)} KB
                      {m.fileName ? ` · ${m.fileName}` : ''}
                      {m.truncated ? ' (preview omitted >2MB)' : ''}
                    </p>
                    {m.dataUrl && (m.kind === 'image' || m.kind === 'sticker') && (
                      <img
                        src={m.dataUrl}
                        alt={m.caption ?? m.kind}
                        className="max-h-48 rounded-lg border border-white/15 bg-white/5"
                      />
                    )}
                    {m.dataUrl && m.kind === 'audio' && (
                      <audio controls src={m.dataUrl} className="w-full max-w-md h-9" />
                    )}
                    {m.dataUrl && m.kind === 'video' && (
                      <video controls src={m.dataUrl} className="max-h-56 rounded-lg border border-white/15" />
                    )}
                  </div>
                ))}

                {item.result.error && (
                  <p className="text-[#FDA4AF]">{item.result.error}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      {/* 166-Item Matrix Table */}
      <GlassCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ClipboardList className="h-4 w-4 text-[var(--md-primary)]" />
            <h3 className="text-base font-bold text-[var(--md-on-surface)]">
              {isId ? 'Matriks Inventaris Fitur (166)' : 'Feature Inventory Matrix (166)'}
            </h3>
          </div>
          <span className="text-xs font-mono text-[var(--md-on-surface-muted)]">
            {filteredItems.length} / {inventory?.total ?? 0}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="relative sm:col-span-1">
            <Search
              className="h-4 w-4 text-[var(--md-on-surface-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isId ? 'Cari perintah / catatan…' : 'Search command / notes…'}
              className="w-full h-9 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] pl-9 pr-3 text-xs text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
            />
          </div>

          <select
            aria-label="Filter category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="h-9 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 text-xs text-[var(--md-on-surface)]"
          >
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat === 'ALL' ? (isId ? 'Semua Kategori' : 'All Categories') : cat}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ParityStatusDto)}
            className="h-9 rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] px-3 text-xs text-[var(--md-on-surface)]"
          >
            <option value="ALL">{isId ? 'Semua Status' : 'All Statuses'}</option>
            <option value="PASS">PASS</option>
            <option value="PARTIAL">PARTIAL</option>
            <option value="BLOCKED">BLOCKED</option>
            <option value="NOT_RUN">NOT_RUN</option>
          </select>
        </div>

        {loadError && (
          <div className="flex items-center gap-2 text-sm text-rose-600 dark:text-rose-400">
            <XCircle className="h-4 w-4 shrink-0" />
            <span>{loadError}</span>
          </div>
        )}

        <div className="overflow-x-auto border border-[var(--md-outline-variant)] rounded-2xl">
          <table className="w-full text-left border-collapse text-xs min-w-[960px]">
            <thead>
              <tr className="bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-muted)] border-b border-[var(--md-outline-variant)]">
                <th className="py-2.5 px-3 font-semibold w-11">#</th>
                <th className="py-2.5 px-3 font-semibold">{isId ? 'Fitur / Command' : 'Feature / Command'}</th>
                <th className="py-2.5 px-3 font-semibold">Handler</th>
                <th className="py-2.5 px-3 font-semibold">Test ID</th>
                <th className="py-2.5 px-3 font-semibold">Logic</th>
                <th className="py-2.5 px-3 font-semibold">Preview</th>
                <th className="py-2.5 px-3 font-semibold">Live WA</th>
                <th className="py-2.5 px-3 font-semibold">{isId ? 'Bukti Assertion & Catatan' : 'Assertion Evidence & Notes'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--md-outline-variant)]">
              {filteredItems.map((item) => (
                <tr key={item.id} className="hover:bg-[var(--md-surface-container-low)]/60 align-top">
                  <td className="py-2 px-3 font-mono text-[var(--md-on-surface-muted)] tabular-nums">
                    {item.id}
                  </td>
                  <td className="py-2 px-3">
                    {item.name.startsWith('.') ? (
                      <button
                        type="button"
                        onClick={() => setCommandText(item.name)}
                        className="font-mono font-semibold text-[var(--md-on-surface)] text-left hover:text-[var(--md-primary)] hover:underline cursor-pointer"
                        title={isId ? 'Muat ke Preview Runner' : 'Load into Preview Runner'}
                      >
                        {item.name}
                      </button>
                    ) : (
                      <span className="font-sans font-medium text-[var(--md-on-surface)]">{item.name}</span>
                    )}
                    <div className="text-[10px] font-mono text-[var(--md-on-surface-muted)] mt-0.5">
                      {item.category} · {item.upstreamSource}
                    </div>
                  </td>
                  <td className="py-2 px-3 font-mono text-[11px] text-[var(--md-on-surface-variant)] max-w-[180px] break-words">
                    {item.handler}
                  </td>
                  <td className="py-2 px-3 font-mono text-[11px] text-[var(--md-on-surface-muted)] whitespace-nowrap">
                    {item.testId ?? '—'}
                  </td>
                  <td className="py-2 px-3">
                    <span className={`inline-block px-2 py-0.5 rounded-md border font-mono text-[10px] font-semibold ${statusStyle(item.logicStatus)}`}>
                      {item.logicStatus}
                    </span>
                  </td>
                  <td className="py-2 px-3">
                    <span className={`inline-block px-2 py-0.5 rounded-md border font-mono text-[10px] font-semibold ${statusStyle(item.previewStatus)}`}>
                      {item.previewStatus}
                    </span>
                  </td>
                  <td className="py-2 px-3">
                    <span className={`inline-block px-2 py-0.5 rounded-md border font-mono text-[10px] font-semibold ${statusStyle(item.liveWaStatus)}`}>
                      {item.liveWaStatus}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-[var(--md-on-surface-variant)] max-w-md space-y-0.5">
                    <p className="text-[var(--md-on-surface)] leading-snug">{item.assertionResult}</p>
                    <p className="text-[11px] text-[var(--md-on-surface-muted)] leading-snug">{item.notes}</p>
                  </td>
                </tr>
              ))}
              {!loading && filteredItems.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[var(--md-on-surface-muted)]">
                    {isId ? 'Tidak ada fitur yang cocok dengan filter.' : 'No features match the current filter.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </GlassCard>
    </div>
  );
}
