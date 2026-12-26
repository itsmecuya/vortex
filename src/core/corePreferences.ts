import {
  DEFAULT_BOT_CONFIG,
  DEFAULT_STICKER_BINDS,
  type BotRuntimeConfig,
  type ExperienceMode,
  type Language,
  type MaterialYouSeedId,
  type StickerCommandBinding,
  type ThemeMode,
} from './designTokens';
import { VORTEX_PLUGINS } from './vortexCatalog';

export const WA_AGENT_PREFS_KEY = 'wa_agent_prefs_v1';
const LEGACY_PREFS_KEY = 'vortex_core_prefs_v2';

export interface WaAgentPreferences {
  language: Language;
  themeMode: ThemeMode;
  seed: MaterialYouSeedId;
  blurScale: number;
  experienceMode: ExperienceMode;
  sidebarCollapsed: boolean;
  config: BotRuntimeConfig;
  enabledPlugins: Record<string, boolean>;
  stickerBinds: StickerCommandBinding[];
}

export function getDefaultPreferences(): WaAgentPreferences {
  const defaultPlugins: Record<string, boolean> = {};
  for (const p of VORTEX_PLUGINS) {
    defaultPlugins[p.id] = p.enabledByDefault;
  }
  return {
    language: 'id',
    themeMode: 'light', // Default Light Porcelain theme — WA AGENT
    seed: 'lavender',
    blurScale: 1,
    experienceMode: 'BEGINNER',
    sidebarCollapsed: false,
    config: DEFAULT_BOT_CONFIG,
    enabledPlugins: defaultPlugins,
    stickerBinds: DEFAULT_STICKER_BINDS,
  };
}

/**
 * Loads WA AGENT preferences with backward-compatible migration from legacy vortex_core_prefs_v2.
 */
export function loadWaAgentPreferences(): WaAgentPreferences {
  const fallback = getDefaultPreferences();
  if (typeof window === 'undefined') return fallback;
  try {
    const raw =
      window.localStorage.getItem(WA_AGENT_PREFS_KEY) ??
      window.localStorage.getItem(LEGACY_PREFS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<WaAgentPreferences>;
    return {
      ...fallback,
      ...parsed,
      themeMode: parsed.themeMode === 'dark' ? 'dark' : 'light',
      experienceMode: parsed.experienceMode === 'TECHNICAL' ? 'TECHNICAL' : 'BEGINNER',
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
      config: { ...DEFAULT_BOT_CONFIG, ...(parsed.config ?? {}) },
      enabledPlugins: { ...fallback.enabledPlugins, ...(parsed.enabledPlugins ?? {}) },
      stickerBinds: Array.isArray(parsed.stickerBinds) ? parsed.stickerBinds : DEFAULT_STICKER_BINDS,
    };
  } catch {
    return fallback;
  }
}

export function saveWaAgentPreferences(prefs: WaAgentPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WA_AGENT_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota/storage errors in restricted contexts
  }
}
