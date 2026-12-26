import React from 'react';
import {
  Bot,
  Inbox,
  Moon,
  QrCode,
  ScrollText,
  Send,
  Settings,
  ShieldCheck,
  Sun,
  Vault,
  Workflow,
  X,
} from 'lucide-react';
import type { ExperienceMode, Language, MaterialYouSeedId, NavRoute, ThemeMode } from '../core/designTokens';
import { MaterialYouPalettePicker } from './MaterialYouPalettePicker';

interface MobileQuickActionsSheetProps {
  open: boolean;
  language: Language;
  themeMode: ThemeMode;
  seed: MaterialYouSeedId;
  experienceMode: ExperienceMode;
  connectionLabel: string;
  onClose: () => void;
  onNavigate: (route: NavRoute) => void;
  onToggleTheme: () => void;
  onChangeSeed: (seed: MaterialYouSeedId) => void;
  onChangeExperienceMode: (mode: ExperienceMode) => void;
}

export const MobileQuickActionsSheet: React.FC<MobileQuickActionsSheetProps> = ({
  open,
  language,
  themeMode,
  seed,
  experienceMode,
  connectionLabel,
  onClose,
  onNavigate,
  onToggleTheme,
  onChangeSeed,
  onChangeExperienceMode,
}) => {
  if (!open) return null;
  const isId = language === 'id';

  const quickRoutes: Array<{ route: NavRoute; label: string; icon: React.ReactNode; wide?: boolean }> = [
    { route: 'accounts', label: isId ? 'Bot & Akun' : 'Bots & Accounts', icon: <Bot className="h-4 w-4" /> },
    { route: 'pairing', label: isId ? 'Pairing QR' : 'Pair Device', icon: <QrCode className="h-4 w-4" /> },
    { route: 'inbox', label: 'Studio Inbox', icon: <Inbox className="h-4 w-4" /> },
    { route: 'automations', label: isId ? 'Otomasi' : 'Automations', icon: <Workflow className="h-4 w-4" /> },
    { route: 'vault', label: 'Vault', icon: <Vault className="h-4 w-4" /> },
    { route: 'logs', label: isId ? 'Log Runtime' : 'Runtime Logs', icon: <ScrollText className="h-4 w-4" /> },
    {
      route: 'forwarding',
      label: isId ? 'Pusat Penerusan' : 'Forwarding Center',
      icon: <Send className="h-4 w-4" />,
      wide: true,
    },
    {
      route: 'protection',
      label: isId ? 'Automation Center' : 'Automation Center',
      icon: <ShieldCheck className="h-4 w-4" />,
      wide: true,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 lg:hidden flex flex-col justify-end bg-black/35 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="lg-surface-elevated rounded-t-3xl p-5 space-y-5 max-h-[82vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Aksi Cepat WA AGENT' : 'WA AGENT Quick Actions'}
            </p>
            <p className="text-xs text-[var(--md-on-surface-muted)]">{connectionLabel}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-[var(--md-surface-container)] text-[var(--md-on-surface-variant)] cursor-pointer"
            aria-label={isId ? 'Tutup' : 'Close'}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          {quickRoutes.map((item) => (
            <button
              key={item.route}
              type="button"
              onClick={() => {
                onNavigate(item.route);
                onClose();
              }}
              className={`flex items-center justify-center rounded-2xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] p-3 text-xs font-medium text-[var(--md-on-surface)] hover:bg-[var(--md-secondary-container)] cursor-pointer ${
                item.wide ? 'col-span-3 flex-row gap-2 py-2.5' : 'flex-col gap-1.5'
              }`}
            >
              <span className="text-[var(--md-primary)]">{item.icon}</span>
              <span className="truncate max-w-full">{item.label}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleTheme}
            className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] px-3 py-2 text-xs font-medium text-[var(--md-on-surface)] cursor-pointer"
          >
            {themeMode === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
            {themeMode === 'light' ? (isId ? 'Mode Gelap' : 'Dark Mode') : (isId ? 'Mode Terang' : 'Light Mode')}
          </button>
          <button
            type="button"
            onClick={() => onChangeExperienceMode(experienceMode === 'BEGINNER' ? 'TECHNICAL' : 'BEGINNER')}
            className="flex-1 rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] px-3 py-2 text-xs font-medium text-[var(--md-on-surface)] cursor-pointer"
          >
            {experienceMode === 'BEGINNER'
              ? (isId ? 'Mode: Pemula' : 'Mode: Beginner')
              : (isId ? 'Mode: Teknis' : 'Mode: Technical')}
          </button>
          <button
            type="button"
            onClick={() => {
              onNavigate('settings');
              onClose();
            }}
            className="p-2 rounded-xl border border-[var(--md-outline-variant)] bg-[var(--md-surface-container-low)] text-[var(--md-on-surface)] cursor-pointer"
            aria-label={isId ? 'Setelan' : 'Settings'}
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>

        <div>
          <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--md-on-surface-muted)] mb-2">
            Material You
          </p>
          <MaterialYouPalettePicker
            language={language}
            seed={seed}
            onChangeSeed={onChangeSeed}
            compact
          />
        </div>
      </div>
    </div>
  );
};
