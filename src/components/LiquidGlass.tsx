import React from 'react';

export interface GlassCardProps {
  children: React.ReactNode;
  className?: string;
  elevated?: boolean;
  subtle?: boolean;
  compact?: boolean;
  noPadding?: boolean;
  as?: 'section' | 'div' | 'article';
}

export function GlassCard({
  children,
  className = '',
  elevated = false,
  subtle = false,
  compact = false,
  noPadding = false,
  as: Tag = 'section',
}: GlassCardProps) {
  const surfaceClass = subtle
    ? 'lg-surface-subtle'
    : elevated
      ? 'lg-surface-elevated'
      : 'lg-surface';

  const padClass = noPadding ? 'p-0' : compact ? 'p-4' : 'p-5 sm:p-6';

  return (
    <Tag className={`rounded-[22px] ${surfaceClass} ${padClass} ${className}`}>
      {children}
    </Tag>
  );
}

export interface GlassButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  icon?: React.ReactNode;
}

export function GlassButton({
  variant = 'secondary',
  size = 'md',
  icon,
  children,
  className = '',
  type = 'button',
  ...rest
}: GlassButtonProps) {
  const variantCls =
    variant === 'primary'
      ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)] border border-transparent hover:brightness-105 shadow-sm'
      : variant === 'danger'
        ? 'bg-[#E11D48]/12 text-[var(--lg-error-text)] border border-[#E11D48]/30 hover:bg-[#E11D48]/20'
        : variant === 'ghost'
          ? 'bg-transparent text-[var(--md-on-surface-variant)] border border-transparent hover:bg-[var(--md-secondary-container)] hover:text-[var(--md-on-surface)]'
          : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface)] border border-[var(--lg-glass-border-strong)] hover:bg-[var(--md-surface-container)]';

  const sizeCls =
    size === 'sm'
      ? 'px-3 py-1.5 text-xs gap-1.5 rounded-xl'
      : size === 'lg'
        ? 'px-5 py-2.5 text-sm gap-2 rounded-2xl'
        : 'px-4 py-2 text-sm gap-2 rounded-xl';

  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center font-medium whitespace-nowrap shrink-0 transition-[transform,opacity,background-color,filter] duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-transparent disabled:opacity-50 disabled:pointer-events-none cursor-pointer ${variantCls} ${sizeCls} ${className}`}
      {...rest}
    >
      {icon && <span className="shrink-0" aria-hidden="true">{icon}</span>}
      {children}
    </button>
  );
}

export interface GlassToggleProps {
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

export function GlassToggle({ id, label, description, checked, onChange }: GlassToggleProps) {
  return (
    <div className="flex items-start justify-between gap-4 py-3 border-b border-[var(--md-outline-variant)] last:border-b-0">
      <div className="min-w-0">
        <label
          htmlFor={id}
          className="block text-sm font-medium text-[var(--md-on-surface)] cursor-pointer"
        >
          {label}
        </label>
        {description && (
          <p className="mt-0.5 text-xs text-[var(--md-on-surface-muted)] leading-relaxed">
            {description}
          </p>
        )}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)] ${
          checked
            ? 'bg-[var(--md-primary)] border-transparent'
            : 'bg-[var(--md-surface-container-high)] border-[var(--lg-glass-border-strong)]'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-150 ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

export interface StatusPillProps {
  tone?: 'success' | 'warning' | 'error' | 'info' | 'neutral';
  children: React.ReactNode;
  className?: string;
}

export function StatusPill({ tone = 'neutral', children, className = '' }: StatusPillProps) {
  const toneCls =
    tone === 'success'
      ? 'bg-[color-mix(in_srgb,var(--lg-success)_12%,transparent)] text-[var(--lg-success-text)] border-[color-mix(in_srgb,var(--lg-success)_28%,transparent)]'
      : tone === 'warning'
        ? 'bg-[color-mix(in_srgb,var(--lg-warning)_12%,transparent)] text-[var(--lg-warning-text)] border-[color-mix(in_srgb,var(--lg-warning)_28%,transparent)]'
        : tone === 'error'
          ? 'bg-[color-mix(in_srgb,var(--lg-error)_12%,transparent)] text-[var(--lg-error-text)] border-[color-mix(in_srgb,var(--lg-error)_28%,transparent)]'
          : tone === 'info'
            ? 'bg-[var(--md-secondary-container)] text-[var(--md-primary)] border-[var(--md-outline)]'
            : 'bg-[var(--md-surface-container)] text-[var(--md-on-surface-variant)] border-[var(--lg-glass-border-strong)]';

  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${toneCls} ${className}`}
    >
      {children}
    </span>
  );
}

