export type MaterialYouSeedId =
  | 'lavender'
  | 'ocean'
  | 'sage'
  | 'peach'
  | 'monochrome';

export interface MaterialYouSeedOption {
  id: MaterialYouSeedId;
  labelId: string;
  labelEn: string;
  swatchHex: string;
  secondaryHex: string;
  descriptionId: string;
  descriptionEn: string;
}

export const MATERIAL_YOU_SEEDS: MaterialYouSeedOption[] = [
  {
    id: 'lavender',
    labelId: 'Iris Glass',
    labelEn: 'Iris Glass',
    swatchHex: '#5B3FD9',
    secondaryHex: '#917AFF',
    descriptionId: 'Ungu iris lembut khas Liquid Glass',
    descriptionEn: 'Signature soft iris Liquid Glass palette',
  },
  {
    id: 'ocean',
    labelId: 'Samudra',
    labelEn: 'Ocean',
    swatchHex: '#0F6CBD',
    secondaryHex: '#4BA3E3',
    descriptionId: 'Biru tenang berkejernihan tinggi',
    descriptionEn: 'Calm high-clarity oceanic slate blue',
  },
  {
    id: 'sage',
    labelId: 'Sage',
    labelEn: 'Sage',
    swatchHex: '#1A7A5E',
    secondaryHex: '#4FB896',
    descriptionId: 'Hijau zamrud lembut & natural',
    descriptionEn: 'Balanced botanical emerald neutral',
  },
  {
    id: 'peach',
    labelId: 'Persik',
    labelEn: 'Peach',
    swatchHex: '#C2593F',
    secondaryHex: '#EE8B6D',
    descriptionId: 'Koral hangat bernuansa porcelain',
    descriptionEn: 'Warm porcelain coral tone',
  },
  {
    id: 'monochrome',
    labelId: 'Monokrom',
    labelEn: 'Monochrome',
    swatchHex: '#2C2F3A',
    secondaryHex: '#7A8094',
    descriptionId: 'Grafit presisi tanpa saturasi berlebih',
    descriptionEn: 'Crisp precision graphite neutral',
  },
];

export type Language = 'id' | 'en';
export type ThemeMode = 'light' | 'dark';

export type NavRoute =
  | 'dashboard'
  | 'accounts'
  | 'pairing'
  | 'connections'
  | 'inbox'
  | 'commands'
  | 'plugins'
  | 'parity'
  | 'groups'
  | 'moderation'
  | 'media'
  | 'scheduler'
  | 'ai'
  | 'logs'
  | 'dependencies'
  | 'android'
  | 'settings';

export interface BotRuntimeConfig {
  botName: string;
  ownerName: string;
  ownerNumber: string;
  prefix: string;
  mode: 'private' | 'public';
  usePairingCode: boolean;
  stickerPack: string;
  stickerAuthor: string;
  autoSaveViewOnce: boolean;
  antiDeleteMode: 'off' | 'private' | 'chat';
  antiEditEnabled: boolean;
  autoLikeStatus: boolean;
  autoReadStatus: boolean;
  antiCallEnabled: boolean;
  reactionCommands: boolean;
  maxMb: number;
  maxSongMinutes: number;
  ttsLang: string;
  timezone: string;
  warnLimit: number;
  aiName: string;
  aiGroupMode: 'private' | 'group' | 'off';
  startupMessage: boolean;
  updateNotify: boolean;
  sudoNumbers: string[];
  saveEmojis: string[];
}

export const DEFAULT_BOT_CONFIG: BotRuntimeConfig = {
  botName: 'Vortex',
  ownerName: 'Owner',
  ownerNumber: '6281234567890',
  prefix: '.',
  mode: 'private',
  usePairingCode: true,
  stickerPack: 'Vortex Core',
  stickerAuthor: 'Vortex Android',
  autoSaveViewOnce: true,
  antiDeleteMode: 'private',
  antiEditEnabled: true,
  autoLikeStatus: false,
  autoReadStatus: true,
  antiCallEnabled: true,
  reactionCommands: true,
  maxMb: 60,
  maxSongMinutes: 20,
  ttsLang: 'id',
  timezone: 'Asia/Jakarta',
  warnLimit: 3,
  aiName: 'Riri',
  aiGroupMode: 'private',
  startupMessage: true,
  updateNotify: true,
  sudoNumbers: ['6281234567890'],
  saveEmojis: ['💾', '🔥', '😍'],
};

export interface StickerCommandBinding {
  id: string;
  stickerHash: string;
  label: string;
  command: string;
  createdAt: string;
}

export const DEFAULT_STICKER_BINDS: StickerCommandBinding[] = [
  {
    id: 'sb-1',
    stickerHash: 'sha256:9f2c8b...a10e',
    label: 'Save View-Once Sticker',
    command: 'vv me',
    createdAt: '2026-12-24',
  },
  {
    id: 'sb-2',
    stickerHash: 'sha256:4d19e7...c8b2',
    label: 'Quick Sticker Convert',
    command: 's crop',
    createdAt: '2026-12-24',
  },
];

export const GENERATED_ASSETS = {
  heroBanner: '/src/assets/images/vortex_hero_banner_1798199820387.jpg',
  appIcon: '/src/assets/images/vortex_app_icon_1798199821687.jpg',
  runtimeDiagram: '/src/assets/images/vortex_runtime_diagram_1798199821549.jpg',
} as const;
