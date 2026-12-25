import React, { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, RefreshCw, TriangleAlert, XCircle } from 'lucide-react';
import type { Language } from '../core/designTokens';
import { vortexApi, type DependencyHealthReportDto } from '../core/apiClient';
import { GlassButton, GlassCard } from './LiquidGlass';

export interface DependencyHealthViewProps {
  language: Language;
  report: DependencyHealthReportDto | null;
  onReportChange: (next: DependencyHealthReportDto) => void;
}

export function DependencyHealthView({ language, report, onReportChange }: DependencyHealthViewProps) {
  const isId = language === 'id';
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (refresh: boolean) => {
    setLoading(true);
    setError(null);
    try {
      const next = await vortexApi.dependencyHealth(refresh);
      onReportChange(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed checking dependencies.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!report) void load(false);
  }, []);

  return (
    <div className="space-y-6">
      <GlassCard elevated className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-[var(--md-on-surface)] flex items-center gap-2">
            <Cpu className="h-5 w-5 text-[var(--md-primary)]" />
            {isId ? 'Kesehatan Runtime & Dependensi' : 'Runtime & Dependency Health'}
          </h2>
          <p className="text-xs text-[var(--md-on-surface-muted)] font-mono">
            {report
              ? `${report.host.platform}/${report.host.arch} · Node ${report.host.nodeVersion} · RAM ${report.host.freeMemoryMb}/${report.host.totalMemoryMb} MB · ${report.host.cpuCount} core`
              : isId
                ? 'Menjalankan probe sistem lokal…'
                : 'Running local system probes…'}
          </p>
        </div>
        <GlassButton
          size="sm"
          icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
          disabled={loading}
          onClick={() => void load(true)}
        >
          {loading ? (isId ? 'Memeriksa…' : 'Probing…') : isId ? 'Periksa Ulang' : 'Re-check'}
        </GlassButton>
      </GlassCard>

      {error && (
        <GlassCard compact className="border-[#E11D48]/35 text-xs text-[var(--lg-error-text)]">
          {error}
        </GlassCard>
      )}

      {report && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <GlassCard compact>
              <p className="text-xs text-[var(--md-on-surface-muted)]">{isId ? 'Siap (OK)' : 'Ready (OK)'}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--lg-success-text)]">{report.summary.ok}</p>
            </GlassCard>
            <GlassCard compact>
              <p className="text-xs text-[var(--md-on-surface-muted)]">{isId ? 'Wajib Kurang' : 'Missing Required'}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--lg-error-text)]">{report.summary.missingRequired}</p>
            </GlassCard>
            <GlassCard compact>
              <p className="text-xs text-[var(--md-on-surface-muted)]">{isId ? 'Opsional Kurang' : 'Optional Missing'}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--lg-warning-text)]">{report.summary.missingOptional}</p>
            </GlassCard>
            <GlassCard compact>
              <p className="text-xs text-[var(--md-on-surface-muted)]">{isId ? 'Error Eksekusi' : 'Probe Errors'}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-on-surface)]">{report.summary.errors}</p>
            </GlassCard>
          </div>

          <GlassCard className="space-y-3">
            <h3 className="text-sm font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Detail Binary, Runtime & Library' : 'Binary, Runtime & Library Details'}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[var(--md-outline-variant)] text-left text-[var(--md-on-surface-muted)]">
                    <th className="py-2 pr-3 font-medium">{isId ? 'Komponen' : 'Component'}</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 font-medium">{isId ? 'Versi' : 'Version'}</th>
                    <th className="py-2 pr-3 font-medium">{isId ? 'Path & Catatan' : 'Path & Notes'}</th>
                    <th className="py-2 text-right font-medium">{isId ? 'Izin' : 'Exec'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--md-outline-variant)]">
                  {report.items.map((item) => (
                    <tr key={item.id}>
                      <td className="py-3 pr-3 align-top whitespace-nowrap">
                        <p className="font-semibold text-[var(--md-on-surface)]">{item.name}</p>
                        <p className="text-[11px] text-[var(--md-on-surface-muted)]">
                          {item.category} · {item.required ? (isId ? 'wajib' : 'required') : (isId ? 'opsional' : 'optional')}
                        </p>
                      </td>
                      <td className="py-3 pr-3 align-top whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          {item.status === 'ok' ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--lg-success)]" />
                          ) : item.status === 'optional_missing' ? (
                            <TriangleAlert className="h-3.5 w-3.5 text-[var(--lg-warning)]" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5 text-[var(--lg-error-text)]" />
                          )}
                          <span className="font-mono">{item.status}</span>
                        </span>
                      </td>
                      <td className="py-3 pr-3 align-top font-mono text-[var(--md-on-surface-variant)] max-w-[200px] break-words">
                        {item.version ?? '—'}
                      </td>
                      <td className="py-3 pr-3 align-top text-[var(--md-on-surface-variant)] space-y-1 max-w-[360px]">
                        <p className="font-mono text-[11px] text-[var(--md-on-surface-muted)] break-all">{item.path ?? '—'}</p>
                        <p className="leading-relaxed">{item.notes}</p>
                        {item.status !== 'ok' && (
                          <p className="text-[11px] font-mono text-[var(--md-primary)]">{item.setupHint}</p>
                        )}
                      </td>
                      <td className="py-3 align-top text-right font-mono text-[var(--md-on-surface-muted)]">
                        {item.executable === null ? '—' : item.executable ? '+x' : 'no'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>

          <GlassCard className="space-y-3">
            <h3 className="text-sm font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Matriks Kompatibilitas Multi-Platform' : 'Multi-Platform Compatibility Matrix'}
            </h3>
            <div className="divide-y divide-[var(--md-outline-variant)]">
              {report.platformMatrix.map((row) => (
                <div key={row.target} className="py-3 flex flex-col md:flex-row md:items-start md:justify-between gap-2 text-xs">
                  <div className="space-y-1">
                    <p className="font-semibold text-[var(--md-on-surface)]">
                      {row.target} <span className="font-mono font-normal text-[var(--md-on-surface-muted)]">({row.arch})</span>
                    </p>
                    <p className="text-[var(--md-on-surface-variant)] leading-relaxed">{row.notes}</p>
                    <p className="font-mono text-[11px] text-[var(--md-on-surface-muted)]">{row.setupCommands}</p>
                  </div>
                  <span
                    className={`font-mono font-semibold whitespace-nowrap shrink-0 ${
                      row.verificationStatus === 'VERIFIED' ? 'text-[var(--lg-success-text)]' : 'text-[var(--lg-warning-text)]'
                    }`}
                  >
                    {row.verificationStatus}
                  </span>
                </div>
              ))}
            </div>
          </GlassCard>
        </>
      )}
    </div>
  );
}
