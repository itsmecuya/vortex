import React from 'react';
import { Check, Moon, Sun } from 'lucide-react';
import {
  MATERIAL_YOU_SEEDS,
  type Language,
  type MaterialYouSeedId,
  type ThemeMode,
} from '../core/designTokens';

interface MaterialYouPalettePickerProps {
  language: Language;
  seed: MaterialYouSeedId;
  onChangeSeed: (seed: MaterialYouSeedId) => void;
  themeMode?: ThemeMode;
  onChangeThemeMode?: (mode: ThemeMode) => void;
  compact?: boolean;
}

export const MaterialYouPalettePicker: React.FC<MaterialYouPalettePickerProps> = ({
  language,
  seed,
  onChangeSeed,
  themeMode,
  onChangeThemeMode,
  compact = false,
}) => {
  const isId = language === 'id';
  return (
    <div className="space-y-3">
      {themeMode && onChangeThemeMode && (
        <div className="grid grid-cols-2 gap-2.5">
          {(['light', 'dark'] as const).map((mode) => {
            const active = themeMode === mode;
            const isLight = mode === 'light';
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onChangeThemeMode(mode)}
                aria-pressed={active}
                className={`flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 border transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--md-primary)] bg-[var(--md-secondary-container)]'
                    : 'border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] hover:bg-[var(--md-surface-container)]'
                }`}
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--md-on-surface)] whitespace-nowrap">
                  {isLight ? (
                    <Sun className="h-4 w-4 text-[var(--md-primary)] shrink-0" />
                  ) : (
                    <Moon className="h-4 w-4 text-[var(--md-primary)] shrink-0" />
                  )}
                  {isLight
                    ? isId
                      ? 'Light (Porcelain)'
                      : 'Light (Porcelain)'
                    : isId
                      ? 'Dark (Obsidian)'
                      : 'Dark (Obsidian)'}
                </span>
                {active && <Check className="h-4 w-4 text-[var(--md-primary)] shrink-0" />}
              </button>
            );
          })}
        </div>
      )}

      <div className={`grid ${compact ? 'grid-cols-2 sm:grid-cols-3 gap-2' : 'grid-cols-2 sm:grid-cols-5 gap-3'}`}>
        {MATERIAL_YOU_SEEDS.map((opt) => {
          const active = opt.id === seed;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChangeSeed(opt.id)}
              aria-pressed={active}
              className={`text-left rounded-2xl ${compact ? 'p-2.5' : 'p-3'} border transition-colors cursor-pointer ${
                active
                  ? 'border-[var(--md-primary)] bg-[var(--md-secondary-container)]'
                  : 'border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] hover:bg-[var(--md-surface-container)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center -space-x-1.5">
                  <span
                    className="h-5 w-5 rounded-full border border-white/70"
                    style={{ backgroundColor: opt.swatchHex }}
                  />
                  <span
                    className="h-4 w-4 rounded-full border border-white/70"
                    style={{ backgroundColor: opt.secondaryHex }}
                  />
                </div>
                {active && <Check className="h-4 w-4 text-[var(--md-primary)] shrink-0" />}
              </div>
              <p className="text-xs font-semibold text-[var(--md-on-surface)]">
                {isId ? opt.labelId : opt.labelEn}
              </p>
              {!compact && (
                <p className="mt-0.5 text-[11px] leading-snug text-[var(--md-on-surface-muted)] line-clamp-2">
                  {isId ? opt.descriptionId : opt.descriptionEn}
                </p>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
