export type ReadReceiptPolicy = 'never' | 'manual' | 'auto_commands' | 'auto_all';

export type DesiredRuntimeState = 'RUNNING' | 'STOPPED';

export type NetworkState = 'online' | 'offline' | 'wifi' | 'cellular' | 'unknown';

export type HostServiceState = 'running' | 'stopped' | 'server_process';

export type ConnectionState =
  | 'STOPPED'
  | 'INITIALIZING'
  | 'AWAITING_QR'
  | 'AWAITING_PAIRING_CODE'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'WAITING_FOR_NETWORK'
  | 'RECOVERING'
  | 'DISCONNECTED'
  | 'LOGGED_OUT'
  | 'AUTH_INVALID'
  | 'RECOVERY_REQUIRED'
  | 'CRASH_LOCKED';

export type DisconnectCategory =
  | 'logged_out'
  | 'auth_invalid'
  | 'connection_replaced'
  | 'restart_required'
  | 'transient'
  | 'unknown';

export type ViewOnceStatus =
  | 'MESSAGE_CACHED'
  | 'VIEW_ONCE_DETECTED'
  | 'PAYLOAD_AVAILABLE'
  | 'DOWNLOAD_IN_PROGRESS'
  | 'DOWNLOAD_SUCCESS'
  | 'DOWNLOAD_FAILED'
  | 'PAYLOAD_EXPIRED'
  | 'PAYLOAD_UNAVAILABLE';

export type ViewOnceDestinationMode = 'OWNER_DM' | 'SELF_CHAT' | 'CUSTOM_JID';
export type OwnerDestinationMode = ViewOnceDestinationMode;

export type ViewOnceDeliveryStatus =
  | 'NOT_ATTEMPTED'
  | 'PENDING'
  | 'SENT_CONFIRMED'
  | 'SEND_FAILED'
  | 'SKIPPED_DUPLICATE'
  | 'DESTINATION_UNRESOLVED';

export interface MediaSendResult {
  messageId: string | null;
  confirmed: boolean;
  targetJid: string;
  error?: string | null;
}

export type SessionHealth =
  | 'healthy'
  | 'unlinked'
  | 'degraded'
  | 'auth_invalid'
  | 'recovery_required';

export interface ReconnectHistoryEvent {
  at: number;
  code: number | null;
  category: DisconnectCategory;
  reason: string;
  action:
    | 'reconnect'
    | 'restart_immediate'
    | 'stop_logged_out'
    | 'stop_auth_invalid'
    | 'stop_replaced'
    | 'crash_locked'
    | 'crash_cooldown_reset'
    | 'network_offline'
    | 'network_recovered'
    | 'auto_resume'
    | 'explicit_stop';
  delayMs: number | null;
}

export type MessageKind =
  | 'TEXT'
  | 'IMAGE'
  | 'VIDEO'
  | 'GIF'
  | 'AUDIO'
  | 'VOICE_NOTE'
  | 'STICKER'
  | 'DOCUMENT'
  | 'LOCATION'
  | 'CONTACT'
  | 'SYSTEM';

export type LogLevel = 'DEBUG' | 'INFO' | 'WA' | 'CMD' | 'PLUGIN' | 'MEDIA' | 'AI' | 'SECURITY' | 'WARN' | 'ERROR';

export interface LogEntry {
  id: string;
  ts: number;
  time: string;
  level: LogLevel;
  accountId?: string;
  component: string;
  message: string;
}

export interface AutoForwardTarget {
  type: 'current_chat' | 'contact' | 'phone' | 'group';
  value: string;
  label: string;
  phone?: string;
}

export type ForwardingFeatureKey =
  | 'anti_delete'
  | 'anti_edit'
  | 'status_download'
  | 'auto_forward'
  | 'view_once';

export type ForwardingTargetMethod = 'self' | 'contact' | 'phone' | 'group';

export interface ForwardingTarget {
  type: ForwardingTargetMethod;
  value: string;
  label: string;
  phone?: string;
  participantCount?: number | null;
  verified?: boolean;
}

export type FeatureForwardingMode = 'primary' | 'custom';

export interface FeatureForwardingRule {
  enabled: boolean;
  mode: FeatureForwardingMode;
  targets: ForwardingTarget[];
}

export type ForwardingRoutingMap = Record<ForwardingFeatureKey, FeatureForwardingRule>;

export type ForwardingHistoryStatus = 'SUCCESS' | 'PROCESSING' | 'FAILED' | 'BLOCKED_CONFIG';

export const FORWARDING_FEATURE_KEYS: ForwardingFeatureKey[] = [
  'anti_delete',
  'anti_edit',
  'status_download',
  'auto_forward',
  'view_once',
];

export const DEFAULT_FORWARDING_ROUTING: ForwardingRoutingMap = {
  anti_delete: { enabled: true, mode: 'primary', targets: [] },
  anti_edit: { enabled: true, mode: 'primary', targets: [] },
  status_download: { enabled: true, mode: 'primary', targets: [] },
  auto_forward: { enabled: true, mode: 'primary', targets: [] },
  view_once: { enabled: true, mode: 'primary', targets: [] },
};

export interface AccountConfig {
  botName: string;
  ownerName: string;
  ownerNumber: string;
  ownerDestinationMode?: OwnerDestinationMode;
  ownerCustomJid?: string;
  prefix: string;
  mode: 'private' | 'public';
  aiName: string;
  aiGroupMode: 'off' | 'private' | 'group';
  stickerPack: string;
  stickerAuthor: string;
  autoSaveViewOnce: boolean;
  viewOnceAutoReaction: boolean;
  viewOnceReactionAnyEmoji: boolean;
  viewOnceAutoReply: boolean;
  viewOnceDestinationMode: ViewOnceDestinationMode;
  viewOnceCustomJid: string;
  afkEnabled: boolean;
  afkMessage: string;
  afkCooldownSeconds: number;
  businessHoursEnabled: boolean;
  businessHoursStart: string;
  businessHoursEnd: string;
  businessHoursDays: number[];
  businessHoursAwayMessage: string;
  antiDeleteMode: 'off' | 'private' | 'chat';
  antiDeleteWhitelistEnabled: boolean;
  antiDeleteBlacklistEnabled: boolean;
  antiEditEnabled: boolean;
  antiEditWhitelistEnabled: boolean;
  antiEditBlacklistEnabled: boolean;
  autoReadStatus: boolean;
  autoLikeStatus: boolean;
  autoLikeEmoji: string;
  autoLikeWhitelistEnabled: boolean;
  autoLikeBlacklistEnabled: boolean;
  autoDownloadStatus: boolean;
  autoDownloadStatusPhoto: boolean;
  autoDownloadStatusVideo: boolean;
  autoDownloadStatusWhitelistEnabled: boolean;
  autoDownloadStatusBlacklistEnabled: boolean;
  autoForwardEnabled: boolean;
  autoForwardDestinationJid: string;
  autoForwardTargets?: AutoForwardTarget[];
  autoForwardMediaFilter: MessageKind[];
  autoForwardTextFilter: string;
  forwardingRouting?: Partial<ForwardingRoutingMap>;
  unlimitedMedia: boolean;
  antiCallEnabled: boolean;
  autoSyncContacts?: boolean;
  reactionCommands: boolean;
  readReceiptPolicy: ReadReceiptPolicy;
  readReceiptsPrivacySync: 'default' | 'all' | 'none';
  maxMb: number;
  maxSongMinutes: number;
  ttsLang: string;
  timezone: string;
  warnLimit: number;
  sudoNumbers: string[];
  blockedCommands: string[];
  startupMessage: boolean;
  updateNotify?: boolean;
  saveEmojis: string[];
  maxMediaCacheMb: number;
}

export const DEFAULT_ACCOUNT_CONFIG: AccountConfig = {
  botName: 'WA AGENT',
  ownerName: 'Owner',
  ownerNumber: '',
  ownerDestinationMode: 'SELF_CHAT',
  ownerCustomJid: '',
  prefix: '.',
  mode: 'private',
  aiName: 'Riri',
  aiGroupMode: 'private',
  stickerPack: 'WA AGENT',
  stickerAuthor: '@ITSME.CUYA - SURYA ALFARIZKY',
  autoSaveViewOnce: true,
  viewOnceAutoReaction: true,
  viewOnceReactionAnyEmoji: true,
  viewOnceAutoReply: true,
  viewOnceDestinationMode: 'SELF_CHAT',
  viewOnceCustomJid: '',
  afkEnabled: false,
  afkMessage: 'Saat ini sedang tidak aktif (AFK). Pesan Anda akan dibalas segera.',
  afkCooldownSeconds: 60,
  businessHoursEnabled: false,
  businessHoursStart: '09:00',
  businessHoursEnd: '17:00',
  businessHoursDays: [1, 2, 3, 4, 5],
  businessHoursAwayMessage: 'Halo, saat ini di luar jam operasional (09:00–17:00 WIB). Kami akan membalas pada jam kerja berikutnya.',
  antiDeleteMode: 'private',
  antiDeleteWhitelistEnabled: false,
  antiDeleteBlacklistEnabled: false,
  antiEditEnabled: true,
  antiEditWhitelistEnabled: false,
  antiEditBlacklistEnabled: false,
  autoReadStatus: false,
  autoLikeStatus: false,
  autoLikeEmoji: '❤️',
  autoLikeWhitelistEnabled: false,
  autoLikeBlacklistEnabled: false,
  autoDownloadStatus: true,
  autoDownloadStatusPhoto: true,
  autoDownloadStatusVideo: true,
  autoDownloadStatusWhitelistEnabled: false,
  autoDownloadStatusBlacklistEnabled: false,
  autoForwardEnabled: true,
  autoForwardDestinationJid: '',
  autoForwardTargets: [],
  autoForwardMediaFilter: [],
  autoForwardTextFilter: '',
  forwardingRouting: {
    anti_delete: { enabled: true, mode: 'primary', targets: [] },
    anti_edit: { enabled: true, mode: 'primary', targets: [] },
    status_download: { enabled: true, mode: 'primary', targets: [] },
    auto_forward: { enabled: true, mode: 'primary', targets: [] },
    view_once: { enabled: true, mode: 'primary', targets: [] },
  },
  unlimitedMedia: true,
  antiCallEnabled: false,
  autoSyncContacts: true,
  reactionCommands: true,
  readReceiptPolicy: 'never',
  readReceiptsPrivacySync: 'default',
  maxMb: 60,
  maxSongMinutes: 20,
  ttsLang: 'id',
  timezone: 'Asia/Jakarta',
  warnLimit: 3,
  sudoNumbers: [],
  blockedCommands: [],
  startupMessage: true,
  updateNotify: true,
  saveEmojis: ['💾'],
  maxMediaCacheMb: 250,
};

export interface AutomationRule {
  id: string;
  accountId: string;
  name: string;
  enabled: boolean;
  scope: 'all' | 'private' | 'group';
  matchType: 'contains' | 'equals' | 'starts_with' | 'regex';
  keyword: string;
  senderFilter: string;
  timeStart: string;
  timeEnd: string;
  responseText: string;
  elseResponseText: string;
  cooldownSeconds: number;
  createdAt: number;
  updatedAt: number;
}

export interface AutomationLog {
  id: string;
  accountId: string;
  ruleId: string;
  ruleName: string;
  chatId: string;
  senderJid: string;
  branch: 'IF' | 'ELSE' | 'SKIPPED_LOOP' | 'SKIPPED_COOLDOWN';
  status: 'SENT' | 'FAILED' | 'SKIPPED';
  detail: string;
  createdAt: number;
}

export interface VaultItem {
  id: string;
  accountId: string;
  category: 'note' | 'message' | 'media_ref' | 'template' | 'contact';
  title: string;
  content: string;
  tags: string[];
  sourceChatId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface AccountRecord {
  id: string;
  label: string;
  phoneNumber: string | null;
  enabled: boolean;
  hasAuthState: boolean;
  desiredState: DesiredRuntimeState;
  lastConnectedAt: number | null;
  lastDisconnectReason: string | null;
  retryCount: number;
  recoveryHistory: ReconnectHistoryEvent[];
  createdAt: number;
  updatedAt: number;
  config: AccountConfig;
  pluginStates: Record<string, boolean>;
  hasCustomGeminiKey: boolean;
}

export interface AccountRuntimeSnapshot {
  accountId: string;
  label: string;
  phoneNumber: string | null;
  desiredState: DesiredRuntimeState;
  state: ConnectionState;
  sessionHealth: SessionHealth;
  networkState: NetworkState;
  serviceState: HostServiceState;
  connectedJid: string | null;
  qrDataUrl: string | null;
  qrRaw: string | null;
  pairingCode: string | null;
  lastError: string | null;
  lastDisconnectCode: number | null;
  lastDisconnectReason: string | null;
  lastDisconnectCategory: DisconnectCategory | null;
  reconnectAttempts: number;
  totalReconnects: number;
  nextReconnectAt: number | null;
  crashLoopLocked: boolean;
  crashCooldownUntil: number | null;
  startedAt: number | null;
  connectedAt: number | null;
  lastConnectedAt: number | null;
  uptimeSeconds: number;
  messagesReceived: number;
  messagesSent: number;
  commandsExecuted: number;
  receiptsSent: number;
  readReceiptPolicy: ReadReceiptPolicy;
  hasAuthState: boolean;
  hasCustomGeminiKey: boolean;
  browserIdentity: 'desktop-pairing' | 'android-viewonce';
  viewOnceCacheCount: number;
  msgCacheCount: number;
  reconnectHistory: ReconnectHistoryEvent[];
}

export interface QuotedRef {
  waMessageId: string;
  senderJid: string;
  senderName: string;
  text: string;
  kind: MessageKind;
}

export interface StoredMedia {
  id: string;
  accountId: string;
  messageId: string;
  kind: MessageKind;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  localPath: string | null;
  available: boolean;
  createdAt: number;
}

export type AvatarStatus = 'available' | 'unavailable' | 'restricted' | 'unknown';

export interface StoredMessage {
  id: string;
  accountId: string;
  chatId: string;
  waMessageId: string;
  senderJid: string;
  senderName: string;
  senderPhone?: string | null;
  senderContactName?: string | null;
  senderProfileName?: string | null;
  senderIsSaved?: boolean;
  senderDisplayLabel?: string;
  fromMe: boolean;
  isAutomated?: boolean;
  isGroup: boolean;
  kind: MessageKind;
  text: string;
  caption: string | null;
  quoted: QuotedRef | null;
  media: StoredMedia | null;
  isViewOnce: boolean;
  isDeleted: boolean;
  editedFromText: string | null;
  timestampMs: number;
  // Strictly separated receipt & delivery lifecycle timestamps
  receivedAt: number;
  persistedAt: number;
  viewedInInboxAt: number | null;
  receiptSentAt: number | null;
  participantJid: string | null;
}

export interface ConversationCounts {
  all: number;
  private: number;
  group: number;
  unread: number;
  unreplied: number;
}

export interface ConversationSummary {
  accountId: string;
  chatId: string;
  chatType: 'PRIVATE' | 'GROUP' | 'UNSAVED' | 'BROADCAST';
  displayName: string;
  phoneNumber?: string | null;
  contactName?: string | null;
  profileName?: string | null;
  isSavedContact?: boolean;
  avatarUrl?: string | null;
  avatarStatus?: AvatarStatus;
  displayLabel?: string;
  lastMessageText: string;
  lastMessageKind: MessageKind;
  lastMessageFromMe: boolean;
  lastMessageAt: number;
  lastIncomingAt?: number | null;
  lastOutgoingReplyAt?: number | null;
  isUnreplied?: boolean;
  messageCount: number;
  unreadInInboxCount: number;
  pendingReceiptCount: number;
}

export interface GroupListItem {
  accountId: string;
  groupJid: string;
  displayName: string;
  messageCount: number;
  lastMessageAt: number;
  participantCount?: number | null;
  avatarUrl: string | null;
  avatarStatus: AvatarStatus;
}

export interface ContactListItem extends ContactRecord {
  displayLabel: string;
  avatarUrl: string | null;
  avatarStatus: AvatarStatus;
  lastMessageAt: number | null;
}

export interface ContactListCounts {
  all: number;
  saved: number;
  unsaved: number;
  recent: number;
}

export type MediaLibraryCategory =
  | 'all'
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'private'
  | 'group'
  | 'status';

export interface MediaLibraryItem {
  id: string;
  source: 'message' | 'status';
  accountId: string;
  messageId: string | null;
  chatId: string | null;
  chatType: 'PRIVATE' | 'GROUP' | 'UNSAVED' | 'BROADCAST' | 'STATUS';
  sourceLabel: string;
  senderLabel: string;
  kind: MessageKind;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  available: boolean;
  caption: string | null;
  createdAt: number;
}

export interface MediaLibraryCounts {
  all: number;
  image: number;
  video: number;
  audio: number;
  document: number;
  private: number;
  group: number;
  status: number;
}

export interface StudioReadReceiptStatus {
  policy: ReadReceiptPolicy;
  studioNeverSendsReadReceipts: true;
  autoReadStatusEnabled: boolean;
  privacyNote: string;
}

export interface PluginCommandSpec {
  name: string;
  aliases?: string[];
  description: string;
  usage?: string;
  category:
    | 'General'
    | 'Admin'
    | 'Group'
    | 'Moderation'
    | 'Sticker'
    | 'Media'
    | 'Music'
    | 'Download'
    | 'Privacy'
    | 'Games'
    | 'Economy'
    | 'Fun'
    | 'Anime'
    | 'Sports'
    | 'Search'
    | 'Tools'
    | 'AI';
  permission: 'all' | 'group' | 'group_admin' | 'sudo' | 'owner';
  requires?: Array<'ffmpeg' | 'ffprobe' | 'magick' | 'yt-dlp' | 'gemini'>;
}

export interface BotPlatformCapabilities {
  ffmpeg: string | null;
  ffprobe: string | null;
  magick: string | null;
  ytDlp: string | null;
  geminiAvailable: boolean;
  jsRuntime?: { runtime: 'deno' | 'node' | 'bun' | 'quickjs'; path: string } | null;
}

export interface PluginCommandContext {
  accountId: string;
  config: AccountConfig;
  command: string;
  prefix: string;
  args: string[];
  rawArgs: string;
  text: string;
  chatId: string;
  senderJid: string;
  senderDigits: string;
  senderName: string;
  isGroup: boolean;
  isDeveloper?: boolean;
  isOwner: boolean;
  isSudo: boolean;
  isFromMe: boolean;
  isGroupAdmin: boolean;
  isBotGroupAdmin: boolean;
  messageId: string;
  quoted: {
    waMessageId: string;
    senderJid: string;
    text: string;
    kind: MessageKind;
    rawMessage?: unknown;
  } | null;
  rawMessage?: unknown;
  capabilities: BotPlatformCapabilities;
  geminiApiKey: string | null;
  aiGenerate?: (input: { prompt: string; systemInstruction: string; isPrivateChat: boolean }) => Promise<{
    ok: boolean;
    text: string | null;
    providerId?: string | null;
    model?: string | null;
    error?: string;
  }>;
  reply: (text: string) => Promise<void>;
  sendMedia: (payload: {
    kind: 'image' | 'video' | 'audio' | 'sticker' | 'document';
    buffer: Buffer;
    mimeType: string;
    caption?: string;
    fileName?: string;
    ptt?: boolean;
    toJid?: string;
  }) => Promise<MediaSendResult>;
  react: (emoji: string) => Promise<void>;
  downloadMedia: (target: 'current' | 'quoted') => Promise<{ buffer: Buffer; mimeType: string; kind: MessageKind } | null>;
  groupOps: {
    getMetadata: (jid: string) => Promise<{
      subject: string;
      participants: Array<{ id: string; admin: 'admin' | 'superadmin' | null }>;
    } | null>;
    updateParticipants: (jid: string, participants: string[], action: 'add' | 'remove' | 'promote' | 'demote') => Promise<void>;
    updateSetting: (jid: string, setting: 'announcement' | 'not_announcement') => Promise<void>;
    getInviteCode: (jid: string) => Promise<string | null>;
    revokeInviteCode?: (jid: string) => Promise<string | null>;
    updateSubject?: (jid: string, subject: string) => Promise<void>;
    updateDescription?: (jid: string, description: string) => Promise<void>;
    updatePicture?: (jid: string, image: Buffer) => Promise<void>;
    sendPoll?: (jid: string, name: string, values: string[], selectableCount?: number) => Promise<void>;
    deleteMessage: (jid: string, key: { id: string; remoteJid: string; participant?: string; fromMe?: boolean }) => Promise<void>;
  };
  accountOps?: {
    getProfilePicture?: (jid: string) => Promise<string | null>;
    updateProfilePicture?: (jid: string, image: Buffer) => Promise<void>;
    updateProfileStatus?: (status: string) => Promise<void>;
    updateBlockStatus?: (jid: string, action: 'block' | 'unblock') => Promise<void>;
    listCachedStatuses?: () => Array<{ jid: string; name: string; count: number; latestAt: number }>;
  };
  updateConfig: (patch: Partial<AccountConfig>) => AccountConfig;
  getOwnerJid: () => string | null;
  resolveViewOnceDestination?: () => {
    jid: string | null;
    mode: ViewOnceDestinationMode;
    status?: 'READY' | 'BLOCKED_CONFIG';
    error: string | null;
  };
  getUptimeSeconds: () => number;
  getPluginSummaries: () => Array<{ id: string; name: string; enabled: boolean; commands: string[] }>;
  resolveViewOnceMedia?: (stanzaId?: string) => Promise<{
    id: string;
    buffer: Buffer | null;
    type: 'image' | 'video' | 'audio' | 'document' | 'sticker';
    kind: MessageKind;
    mimeType: string;
    caption: string | null;
    fileName: string | null;
    ptt: boolean;
    source: 'vocache' | 'msgcache' | 'quoted';
    status?: ViewOnceStatus;
    statusError?: string | null;
    rawMediaNode?: Record<string, unknown>;
    mediaKeyField?: string;
  } | null>;
  relayMediaCopy?: (jid: string, mediaKeyField: string, rawMediaNode: Record<string, unknown>) => Promise<MediaSendResult>;
  sendSoundSticker?: (payload: {
    sticker: Buffer;
    audio: Buffer;
    seconds?: number;
    waveform?: Buffer | null;
    toJid?: string;
  }) => Promise<void>;
}

export interface VortexPlugin {
  id: string;
  name: string;
  description: string;
  category: PluginCommandSpec['category'];
  enabledByDefault: boolean;
  requires?: Array<'ffmpeg' | 'ffprobe' | 'magick' | 'yt-dlp' | 'gemini'>;
  commands: Array<
    PluginCommandSpec & {
      handler: (ctx: PluginCommandContext) => Promise<void>;
    }
  >;
  onMessage?: (ctx: {
    accountId: string;
    config: AccountConfig;
    chatId: string;
    senderJid: string;
    senderDigits: string;
    senderName: string;
    isGroup: boolean;
    isDeveloper?: boolean;
    isOwner: boolean;
    isSudo: boolean;
    isFromMe: boolean;
    messageId: string;
    text: string;
    kind: MessageKind;
    reply: (text: string) => Promise<void>;
    deleteMessage: () => Promise<void>;
  }) => Promise<boolean>;
}

export interface StickerBindingRecord {
  id: string;
  accountId: string;
  stickerSha256: string;
  label: string;
  command: string;
  createdAt: number;
}

export interface ReminderRecord {
  id: string;
  accountId: string;
  chatId: string;
  senderJid: string;
  message: string;
  dueAt: number;
  createdAt: number;
  sent: boolean;
}

export interface GroupPolicyRecord {
  accountId: string;
  groupJid: string;
  antilink: boolean;
  antispam: boolean;
  antitoxic: boolean;
  antifakePrefixes: string[];
  pdm: boolean;
  updatedAt: number;
}

export type AccessListFeature =
  | 'global'
  | 'auto_like'
  | 'auto_download'
  | 'anti_delete'
  | 'anti_edit'
  | 'auto_forward'
  | 'contact'
  | 'group'
  | 'automation';

export type AccessListType = 'whitelist' | 'blacklist';

export interface AccessListRuleRecord {
  id: string;
  accountId: string;
  feature: AccessListFeature;
  listType: AccessListType;
  target: string;
  label: string;
  createdAt: number;
}

export interface ContactRecord {
  accountId: string;
  jid: string;
  lid: string | null;
  phoneNumber: string | null;
  name: string | null;
  notify: string | null;
  verifiedName: string | null;
  isSaved: boolean;
  updatedAt: number;
}

export interface SyncStatusRecord {
  accountId: string;
  state: 'idle' | 'syncing' | 'complete' | 'partial' | 'unavailable';
  totalChats: number;
  totalContacts: number;
  totalGroups: number;
  oldMessagesRecovered: number;
  newMessages: number;
  totalMedia: number;
  lastSyncAt: number | null;
  lastError: string | null;
}

export interface StatusItemRecord {
  id: string;
  accountId: string;
  statusId: string;
  posterJid: string;
  posterName: string;
  kind: MessageKind;
  mimeType: string | null;
  fileName: string | null;
  localPath: string | null;
  sizeBytes: number;
  caption: string | null;
  liked: boolean;
  likedEmoji: string | null;
  downloaded: boolean;
  createdAt: number;
}

export interface AutoForwardLogRecord {
  id: string;
  accountId: string;
  sourceChatId: string;
  sourceMessageId: string;
  senderJid: string;
  destinationJid: string;
  kind: MessageKind;
  status: 'SENT' | 'FAILED' | 'SKIPPED_DUPLICATE' | 'SUCCESS' | 'PROCESSING' | 'BLOCKED_CONFIG';
  error: string | null;
  feature?: ForwardingFeatureKey;
  sourceType?: 'private' | 'group' | 'status';
  destinationLabel?: string | null;
  waMessageId?: string | null;
  createdAt: number;
}

export interface ChannelFollowConfig {
  id: string;
  name: string;
  jid: string;
  source: 'CUYARA-Core';
}

export interface ChannelFollowStateRecord {
  accountId: string;
  channelJid: string;
  channelName: string;
  status: 'followed' | 'pending' | 'failed' | 'unverified_source';
  attempts: number;
  lastAttemptAt: number | null;
  lastError: string | null;
}

export interface StoryPublishRecord {
  id: string;
  accountId: string;
  kind: 'image' | 'video' | 'text';
  caption: string;
  mimeType: string | null;
  fileName: string | null;
  sizeBytes: number;
  waMessageId: string | null;
  status: 'PUBLISHED' | 'FAILED';
  error: string | null;
  createdAt: number;
}

export interface MediaFilterRuleRecord {
  id: string;
  accountId: string;
  scope: 'account' | 'contact' | 'chat';
  targetJid: string;
  action: 'allow' | 'block';
  mediaKinds: string[];
  mimePrefixes: string[];
  extensions: string[];
  minSizeBytes: number | null;
  maxSizeBytes: number | null;
  minDurationSec: number | null;
  maxDurationSec: number | null;
  enabled: boolean;
  createdAt: number;
}

