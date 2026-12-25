import React, { useMemo, useState } from 'react';
import { Download, Search, Trash2 } from 'lucide-react';
import type { Language } from '../core/designTokens';
import { GlassButton, GlassCard } from './LiquidGlass';

export type LogLevel = 'INFO' | 'WA' | 'AI' | 'FFMPEG' | 'WARN' | 'ERROR';

export interface LogEntry {
  id: string;
  time: string;
  level: LogLevel;
  message: string;
}

export interface LogsViewProps {
  language: Language;
  logs: LogEntry[];
  onClearLogs: () => void;
}

const LEVELS: Array<'ALL' | LogLevel> = ['ALL', 'INFO', 'WA', 'AI', 'FFMPEG', 'WARN', 'ERROR'];

function levelColorClass(level: LogLevel): string {
  switch (level) {
    case 'WA':
      return 'text-[#6EE7B7]';
    case 'AI':
      return 'text-[#C4B5FD]';
    case 'FFMPEG':
      return 'text-[#7DD3FC]';
    case 'WARN':
      return 'text-[#FCD34D]';
    case 'ERROR':
      return 'text-[#FDA4AF]';
    default:
      return 'text-[#CBD5E1]';
  }
}

export function LogsView({ language, logs, onClearLogs }: LogsViewProps) {
  const isId = language === 'id';
  const [filter, setFilter] = useState<'ALL' | LogLevel>('ALL');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (filter !== 'ALL' && entry.level !== filter) return false;
      if (q && !entry.message.toLowerCase().includes(q) && !entry.level.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [filter, logs, query]);

  const handleExport = () => {
    const text = logs.map((l) => `[${l.time}] [${l.level}] ${l.message}`).join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'vortex-core-runtime.log';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-[var(--md-on-surface)]">
            {isId ? 'Log & Konsol Runtime' : 'Runtime Logs & Console'}
          </h2>
          <p className="mt-1 text-sm text-[var(--md-on-surface-variant)]">
            {isId
              ? 'Pantau peristiwa Node.js 22, socket Baileys 7.0.2, permintaan AI Riri, dan pipeline FFmpeg secara real time.'
              : 'Track live Node.js 22, Baileys 7.0.2 socket, Riri AI, and FFmpeg pipeline events.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <GlassButton
            size="sm"
            icon={<Download className="h-3.5 w-3.5" />}
            onClick={handleExport}
            disabled={logs.length === 0}
          >
            {isId ? 'Ekspor .log' : 'Export .log'}
          </GlassButton>
          <GlassButton
            size="sm"
            variant="danger"
            icon={<Trash2 className="h-3.5 w-3.5" />}
            onClick={onClearLogs}
            disabled={logs.length === 0}
          >
            {isId ? 'Bersihkan' : 'Clear'}
          </GlassButton>
        </div>
      </div>

      <GlassCard compact className="space-y-3">
        <div className="relative">
          <Search
            className="h-4 w-4 text-[var(--md-on-surface-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="log-search" className="sr-only">
            {isId ? 'Cari log runtime' : 'Search runtime logs'}
          </label>
          <input
            id="log-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isId ? 'Saring teks log…' : 'Filter log messages…'}
            className="w-full rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] pl-10 pr-4 py-2 text-sm text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {LEVELS.map((lvl) => (
            <button
              key={lvl}
              type="button"
              onClick={() => setFilter(lvl)}
              className={`px-3 py-1.5 text-xs font-mono font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === lvl
                  ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                  : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)] hover:bg-[var(--md-secondary-container)]'
              }`}
            >
              {lvl}
            </button>
          ))}
        </div>
      </GlassCard>

      <div className="rounded-[22px] bg-[#101118] text-[#E6E9F4] border border-white/10 p-4 sm:p-5 font-mono text-xs min-h-[340px] max-h-[540px] overflow-y-auto space-y-2">
        {filtered.length === 0 ? (
          <p className="text-white/55 py-8 text-center">
            {isId ? 'Belum ada entri log yang sesuai.' : 'No matching log entries.'}
          </p>
        ) : (
          filtered.map((entry) => (
            <div key={entry.id} className="flex items-start gap-3 leading-relaxed border-b border-white/5 pb-1.5 last:border-b-0">
              <span className="text-white/45 tabular-nums shrink-0">{entry.time}</span>
              <span className={`font-semibold w-14 shrink-0 ${levelColorClass(entry.level)}`}>
                {entry.level}
              </span>
              <span className="text-white/90 break-words min-w-0">{entry.message}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
