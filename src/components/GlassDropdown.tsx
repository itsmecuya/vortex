import React from 'react';
import { ChevronDown } from 'lucide-react';

export interface DropdownOption<T extends string> {
  value: T;
  label: string;
}

interface GlassDropdownProps<T extends string> {
  id?: string;
  label?: string;
  value: T;
  options: Array<DropdownOption<T>>;
  onChange: (value: T) => void;
  className?: string;
}

export function GlassDropdown<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  className = '',
}: GlassDropdownProps<T>) {
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="block text-xs font-medium text-[var(--md-on-surface-variant)] mb-1">
          {label}
        </label>
      )}
      <div className="relative">
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value as T)}
          className="w-full appearance-none rounded-xl border border-[var(--lg-glass-border-strong)] bg-[var(--md-surface-container-low)] pl-3.5 pr-9 py-2 text-sm text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)] cursor-pointer"
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <ChevronDown className="h-4 w-4 text-[var(--md-on-surface-muted)] pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
      </div>
    </div>
  );
}
