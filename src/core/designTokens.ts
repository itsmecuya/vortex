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
    descriptionId: 'Porcelain ungu iris lembut khas WA AGENT',
    descriptionEn: 'Signature soft iris Liquid Glass palette',
  },
  {
    id: 'ocean',
    labelId: 'Nordic Sky',
    labelEn: 'Nordic Sky',
    swatchHex: '#0F6CBD',
    secondaryHex: '#4BA3E3',
    descriptionId: 'Biru langit dingin berkejernihan tinggi',
    descriptionEn: 'Calm high-clarity Nordic sky blue',
  },
  {
    id: 'sage',
    labelId: 'Mineral Moss',
    labelEn: 'Mineral Moss',
    swatchHex: '#1A7A5E',
    secondaryHex: '#4FB896',
    descriptionId: 'Hijau lumut mineral yang tenang & seimbang',
    descriptionEn: 'Balanced botanical mineral moss tone',
  },
  {
    id: 'peach',
    labelId: 'Warm Pearl',
    labelEn: 'Warm Pearl',
    swatchHex: '#B84A30',
    secondaryHex: '#EE8B6D',
    descriptionId: 'Mutiara koral hangat bernuansa porcelain',
    descriptionEn: 'Warm pearl coral porcelain tone',
  },
  {
    id: 'monochrome',
    labelId: 'Studio Silver',
    labelEn: 'Studio Silver',
    swatchHex: '#252934',
    secondaryHex: '#7A8094',
    descriptionId: 'Perak grafit presisi tanpa saturasi berlebih',
    descriptionEn: 'Crisp studio silver neutral',
  },
];

export type Language = 'id' | 'en';
export type ThemeMode = 'light' | 'dark';
export type ExperienceMode = 'BEGINNER' | 'TECHNICAL';

export const APP_IDENTITY = {
  appName: 'WA AGENT',
  packageId: 'wa.agent.cuya',
  versionName: '1.0.0',
  versionCode: 1,
  developer: '@ITSME.CUYA - SURYA ALFARIZKY',
} as const;

export type NavRoute =
  | 'dashboard'
  | 'accounts'
  | 'pairing'
  | 'connections'
  | 'inbox'
  | 'automations'
  | 'forwarding'
  | 'protection'
  | 'vault'
  | 'commands'
  | 'plugins'
  | 'parity'
  | 'groups'
  | 'moderation'
  | 'contacts'
  | 'media_library'
  | 'media'
  | 'scheduler'
  | 'ai'
  | 'logs'
  | 'dependencies'
  | 'android'
  | 'settings'
  | 'about';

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
  autoDownloadStatus?: boolean;
  autoForwardEnabled?: boolean;
  autoSyncContacts?: boolean;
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
  botName: 'WA AGENT',
  ownerName: 'Owner',
  ownerNumber: '',
  prefix: '.',
  mode: 'private',
  usePairingCode: true,
  stickerPack: 'WA AGENT',
  stickerAuthor: '@ITSME.CUYA - SURYA ALFARIZKY',
  autoSaveViewOnce: true,
  antiDeleteMode: 'private',
  antiEditEnabled: true,
  autoLikeStatus: false,
  autoReadStatus: false,
  autoDownloadStatus: true,
  autoForwardEnabled: true,
  autoSyncContacts: true,
  antiCallEnabled: false,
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
  sudoNumbers: [],
  saveEmojis: ['💾'],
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
