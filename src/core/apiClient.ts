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

export type SessionHealth =
  | 'healthy'
  | 'unlinked'
  | 'degraded'
  | 'auth_invalid'
  | 'recovery_required';

export interface ReconnectHistoryEventDto {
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

export interface AccountConfigDto {
  botName: string;
  ownerName: string;
  ownerNumber: string;
  ownerDestinationMode?: 'OWNER_DM' | 'SELF_CHAT' | 'CUSTOM_JID';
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
  viewOnceDestinationMode: 'OWNER_DM' | 'SELF_CHAT' | 'CUSTOM_JID';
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
  antiDeleteWhitelistEnabled?: boolean;
  antiDeleteBlacklistEnabled?: boolean;
  antiEditEnabled: boolean;
  antiEditWhitelistEnabled?: boolean;
  antiEditBlacklistEnabled?: boolean;
  autoReadStatus: boolean;
  autoLikeStatus: boolean;
  autoLikeEmoji?: string;
  autoLikeWhitelistEnabled?: boolean;
  autoLikeBlacklistEnabled?: boolean;
  autoDownloadStatus?: boolean;
  autoDownloadStatusPhoto?: boolean;
  autoDownloadStatusVideo?: boolean;
  autoDownloadStatusWhitelistEnabled?: boolean;
  autoDownloadStatusBlacklistEnabled?: boolean;
  autoForwardEnabled?: boolean;
  autoForwardDestinationJid?: string;
  autoForwardTargets?: Array<{
    type: 'current_chat' | 'contact' | 'phone' | 'group';
    value: string;
    label: string;
    phone?: string;
  }>;
  autoForwardMediaFilter?: string[];
  autoForwardTextFilter?: string;
  unlimitedMedia?: boolean;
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
  forwardingRouting?: Partial<Record<ForwardingFeatureKey, FeatureForwardingRuleDto>>;
}

export type ForwardingFeatureKey =
  | 'anti_delete'
  | 'anti_edit'
  | 'status_download'
  | 'auto_forward'
  | 'view_once';

export type ForwardingTargetMethod = 'self' | 'contact' | 'phone' | 'group';

export type ForwardingHistoryStatus =
  | 'SUCCESS'
  | 'PROCESSING'
  | 'FAILED'
  | 'BLOCKED_CONFIG'
  | 'SENT'
  | 'SKIPPED_DUPLICATE';

export interface ForwardingTargetDto {
  type: ForwardingTargetMethod;
  value: string;
  label: string;
  phone?: string;
  participantCount?: number | null;
  verified?: boolean;
}

export interface FeatureForwardingRuleDto {
  enabled: boolean;
  mode: 'primary' | 'custom';
  targets: ForwardingTargetDto[];
}

export interface ForwardingFeatureStatusDto {
  feature: ForwardingFeatureKey;
  enabled: boolean;
  mode: 'primary' | 'custom';
  targets: ForwardingTargetDto[];
  status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
  resolvedDestinations: Array<{
    jid: string;
    label: string;
    type: ForwardingTargetMethod;
    phone?: string;
  }>;
  blockedReason: string | null;
}

export interface ForwardingOverviewDto {
  accountId: string;
  connected: boolean;
  self: {
    jid: string | null;
    phone: string | null;
    name: string | null;
  };
  primary: {
    method: ForwardingTargetMethod;
    mode: 'OWNER_DM' | 'SELF_CHAT' | 'CUSTOM_JID';
    value: string;
    label: string;
    status: 'READY' | 'BLOCKED_CONFIG';
    error: string | null;
    normalizedPhone: string | null;
  };
  features: ForwardingFeatureStatusDto[];
  summary: {
    total: number;
    success: number;
    processing: number;
    failed: number;
    blockedConfig: number;
  };
  readReceiptPolicy: ReadReceiptPolicy;
}

export interface ForwardingGroupDirectoryItemDto {
  accountId: string;
  groupJid: string;
  displayName: string;
  messageCount: number;
  lastMessageAt: number;
  participantCount?: number | null;
  avatarUrl: string | null;
  avatarStatus: AvatarStatusDto;
}

export interface ForwardingGroupDirectoryDto {
  connected: boolean;
  source: 'live' | 'cache';
  groups: ForwardingGroupDirectoryItemDto[];
  total: number;
  error: string | null;
}

export interface PhoneVerifyResultDto {
  valid: boolean;
  normalizedPhone: string | null;
  jid: string | null;
  displayName: string | null;
  existsOnWhatsApp: boolean | null;
  source: 'live' | 'contacts' | 'format_only';
  error: string | null;
}

export interface ForwardingHistoryRecordDto {
  id: string;
  accountId: string;
  sourceChatId: string;
  sourceMessageId: string;
  senderJid: string;
  destinationJid: string;
  kind: string;
  status: ForwardingHistoryStatus;
  error: string | null;
  feature?: ForwardingFeatureKey | null;
  sourceType?: 'private' | 'group' | 'status' | null;
  destinationLabel?: string | null;
  waMessageId?: string | null;
  createdAt: number;
}

export interface AutomationRuleDto {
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

export interface AutomationLogDto {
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

export interface VaultItemDto {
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

export interface OwnerDestinationResolutionDto {
  jid: string | null;
  mode: 'OWNER_DM' | 'SELF_CHAT' | 'CUSTOM_JID';
  status: 'READY' | 'BLOCKED_CONFIG';
  reasonCode:
    | 'OK'
    | 'MISSING_OWNER_NUMBER'
    | 'PLACEHOLDER_OWNER_NUMBER'
    | 'INVALID_OWNER_NUMBER'
    | 'SELF_CHAT_NOT_CONNECTED'
    | 'INVALID_CUSTOM_JID'
    | 'CUSTOM_JID_PLACEHOLDER';
  error: string | null;
  normalizedPhone: string | null;
  warnings: string[];
}

export interface NotificationReadinessDto {
  ownerDestination: OwnerDestinationResolutionDto;
  modes: {
    OWNER_DM: OwnerDestinationResolutionDto;
    SELF_CHAT: OwnerDestinationResolutionDto;
    CUSTOM_JID: OwnerDestinationResolutionDto;
  };
  antiDelete: {
    enabled: boolean;
    mode: 'off' | 'private' | 'chat';
    status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
    destinationJid: string | null;
    reason: string | null;
  };
  antiEdit: {
    enabled: boolean;
    status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
    destinationJid: string | null;
    reason: string | null;
  };
  startupNotification: {
    enabled: boolean;
    status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
    destinationJid: string | null;
    reason: string | null;
  };
  viewOnce: {
    enabled: boolean;
    status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
    destinationJid: string | null;
    reason: string | null;
  };
  autoDownloadStatus?: {
    enabled: boolean;
    status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
    destinationJid: string | null;
    reason: string | null;
  };
  autoForward?: {
    enabled: boolean;
    status: 'READY' | 'DISABLED' | 'BLOCKED_CONFIG';
    destinationJid: string | null;
    reason: string | null;
  };
}

export interface OwnerDestinationStatusDto {
  accountId: string;
  connected: boolean;
  connectedJid: string | null;
  config: {
    ownerNumber: string;
    ownerDestinationMode: 'OWNER_DM' | 'SELF_CHAT' | 'CUSTOM_JID';
    ownerCustomJid: string;
    viewOnceDestinationMode: 'OWNER_DM' | 'SELF_CHAT' | 'CUSTOM_JID';
    viewOnceCustomJid: string;
  };
  readiness: NotificationReadinessDto;
}

export interface OwnerDestinationTestResponseDto {
  sent: boolean;
  dryRun: boolean;
  requiresConfirmation: boolean;
  ackConfirmed: boolean;
  waMessageId: string | null;
  destination: OwnerDestinationResolutionDto;
  connected: boolean;
  error: string | null;
}

export interface ViewOnceStatusResponseDto {
  accountId: string;
  destination: {
    jid: string | null;
    mode: 'OWNER_DM' | 'SELF_CHAT' | 'CUSTOM_JID';
    status?: 'READY' | 'BLOCKED_CONFIG';
    error: string | null;
  };
  config: {
    autoSaveViewOnce: boolean;
    viewOnceAutoReaction: boolean;
    viewOnceReactionAnyEmoji: boolean;
    viewOnceAutoReply: boolean;
    viewOnceDestinationMode: 'OWNER_DM' | 'SELF_CHAT' | 'CUSTOM_JID';
    viewOnceCustomJid: string;
    saveEmojis: string[];
    readReceiptPolicy: ReadReceiptPolicy;
  };
  downloadStates: Array<{
    id: string;
    status: string;
    updatedAt: number;
    error: string | null;
    source: string | null;
  }>;
  deliveryStates: Array<{
    id: string;
    status: string;
    trigger: string;
    targetJid: string | null;
    messageId: string | null;
    error: string | null;
    updatedAt: number;
  }>;
}

export interface AccountRuntimeDto {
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
  reconnectHistory: ReconnectHistoryEventDto[];
}

export interface DependencyCheckItemDto {
  id: string;
  name: string;
  category: 'runtime' | 'media' | 'downloader' | 'library' | 'ai';
  required: boolean;
  status: 'ok' | 'missing' | 'optional_missing' | 'error';
  path: string | null;
  version: string | null;
  executable: boolean | null;
  notes: string;
  setupHint: string;
}

export interface PlatformCompatibilityRowDto {
  target: string;
  arch: string;
  verificationStatus: 'VERIFIED' | 'DOCUMENTED_UNVERIFIED';
  notes: string;
  setupCommands: string;
}

export interface DependencyHealthReportDto {
  checkedAt: string;
  host: {
    platform: string;
    arch: string;
    release: string;
    nodeVersion: string;
    totalMemoryMb: number;
    freeMemoryMb: number;
    cpuCount: number;
  };
  summary: {
    total: number;
    ok: number;
    missingRequired: number;
    missingOptional: number;
    errors: number;
    overallHealthy: boolean;
  };
  items: DependencyCheckItemDto[];
  platformMatrix: PlatformCompatibilityRowDto[];
}

export interface ReminderDto {
  id: string;
  accountId: string;
  chatId: string;
  senderJid: string;
  message: string;
  dueAt: number;
  createdAt: number;
  sent: boolean;
}

export interface GroupPolicyDto {
  accountId: string;
  groupJid: string;
  antilink: boolean;
  antispam: boolean;
  antitoxic: boolean;
  antifakePrefixes: string[];
  pdm: boolean;
  updatedAt: number;
}

export interface ConnectionTestResultDto {
  ok: boolean;
  state: ConnectionState;
  sessionHealth: SessionHealth;
  hasAuthState: boolean;
  liveWhatsAppConnected: boolean;
  latencyMs: number;
  detail: string;
  cacheStats: { viewOnceCount: number; msgCacheCount: number };
}

export interface AccountWithRuntimeDto {
  id: string;
  label: string;
  phoneNumber: string | null;
  enabled: boolean;
  hasAuthState: boolean;
  createdAt: number;
  updatedAt: number;
  config: AccountConfigDto;
  pluginStates: Record<string, boolean>;
  hasCustomGeminiKey: boolean;
  runtime: AccountRuntimeDto;
  mediaUsage: { count: number; totalBytes: number };
}

export interface SystemCapacityDto {
  totalMemoryMb: number;
  freeMemoryMb: number;
  cpuCount: number;
  platform: string;
  arch: string;
  nodeVersion: string;
  estimatedMaxAccounts: number;
  activeAccounts: number;
  totalAccounts: number;
  memoryPerAccountEstimateMb: number;
  note: string;
}

export interface StudioReadReceiptStatusDto {
  policy: ReadReceiptPolicy;
  studioNeverSendsReadReceipts: true;
  autoReadStatusEnabled: boolean;
  privacyNote: string;
}

export type AvatarStatusDto = 'available' | 'unavailable' | 'restricted' | 'unknown';

export interface ConversationCountsDto {
  all: number;
  private: number;
  group: number;
  unread: number;
  unreplied: number;
}

export interface ConversationSummaryDto {
  accountId: string;
  chatId: string;
  chatType: 'PRIVATE' | 'GROUP' | 'UNSAVED' | 'BROADCAST';
  displayName: string;
  phoneNumber?: string | null;
  contactName?: string | null;
  profileName?: string | null;
  isSavedContact?: boolean;
  avatarUrl?: string | null;
  avatarStatus?: AvatarStatusDto;
  displayLabel?: string;
  lastMessageText: string;
  lastMessageKind: string;
  lastMessageFromMe: boolean;
  lastMessageAt: number;
  lastIncomingAt?: number | null;
  lastOutgoingReplyAt?: number | null;
  isUnreplied?: boolean;
  messageCount: number;
  unreadInInboxCount: number;
  pendingReceiptCount: number;
}

export interface StoredMediaDto {
  id: string;
  accountId: string;
  messageId: string;
  kind: string;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  localPath: string | null;
  available: boolean;
  createdAt: number;
}

export interface StoredMessageDto {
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
  kind: string;
  text: string;
  caption: string | null;
  quoted: {
    waMessageId: string;
    senderJid: string;
    senderName: string;
    text: string;
    kind: string;
  } | null;
  media: StoredMediaDto | null;
  isViewOnce: boolean;
  isDeleted: boolean;
  editedFromText: string | null;
  timestampMs: number;
  receivedAt: number;
  persistedAt: number;
  viewedInInboxAt: number | null;
  receiptSentAt: number | null;
  participantJid: string | null;
}

export interface ContactListItemDto {
  accountId: string;
  jid: string;
  lid: string | null;
  phoneNumber: string | null;
  name: string | null;
  notify: string | null;
  verifiedName: string | null;
  isSaved: boolean;
  updatedAt: number;
  displayLabel?: string;
  avatarUrl?: string | null;
  avatarStatus?: AvatarStatusDto;
  lastMessageAt?: number | null;
}

export interface GroupListItemDto {
  accountId: string;
  groupJid: string;
  displayName: string;
  messageCount: number;
  lastMessageAt: number;
  avatarUrl: string | null;
  avatarStatus: AvatarStatusDto;
}

export type MediaLibraryCategoryDto =
  | 'all'
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'private'
  | 'group'
  | 'status';

export interface MediaLibraryItemDto {
  id: string;
  source: 'message' | 'status';
  accountId: string;
  messageId: string | null;
  chatId: string | null;
  chatType: 'PRIVATE' | 'GROUP' | 'UNSAVED' | 'BROADCAST' | 'STATUS';
  sourceLabel: string;
  senderLabel: string;
  kind: string;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  available: boolean;
  caption: string | null;
  createdAt: number;
}

export interface MediaLibraryCountsDto {
  all: number;
  image: number;
  video: number;
  audio: number;
  document: number;
  private: number;
  group: number;
  status: number;
}

export interface RealPluginSummaryDto {
  id: string;
  name: string;
  description: string;
  category: string;
  enabled: boolean;
  requires: string[];
  missingDeps: string[];
  sha256?: string;
  commands: Array<{
    name: string;
    aliases: string[];
    description: string;
    usage: string;
    permission: string;
  }>;
}

export interface RealLogEntryDto {
  id: string;
  ts: number;
  time: string;
  level: string;
  accountId?: string;
  component: string;
  message: string;
}

export type ParityStatusDto = 'PASS' | 'PARTIAL' | 'BLOCKED' | 'NOT_RUN';

export interface ParityInventoryItemDto {
  id: number;
  name: string;
  kind: 'command' | 'passive' | 'governance';
  category: string;
  upstreamSource: string;
  pluginId: string;
  handler: string;
  mappingType: 'exact' | 'alias' | 'runtime' | 'governance';
  mappedToCommand: string | null;
  dependencies: string[];
  actualDeps: Record<string, boolean>;
  needsLiveWhatsApp: boolean;
  registered: boolean;
  logicTested: boolean;
  logicStatus: ParityStatusDto;
  testId: string | null;
  assertionResult: string;
  previewTested: boolean;
  previewStatus: ParityStatusDto;
  liveWaStatus: ParityStatusDto;
  notes: string;
}

export interface ParitySummaryCountsDto {
  total: number;
  registered: number;
  logicTested: number;
  logicPassed: number;
  logicPartial: number;
  logicBlocked: number;
  previewTested: number;
  previewPassed: number;
  liveWaTested: number;
  notRun: number;
  pass: number;
  partial: number;
  blocked: number;
}

export interface ParityReconciliationDto {
  upstreamPrimaryCommands: number;
  passiveRuntimeFeatures: number;
  totalInventoryItems: number;
  registeredPlugins: number;
  uniqueRegisteredCommands: number;
  exactPrimaryMatches: number;
  aliasMappedUpstream: Array<{ upstream: string; mappedTo: string }>;
  extraVortexCommands: Array<{ command: string; pluginId: string }>;
  conflicts: string[];
}

export interface ParityInventoryResponseDto {
  total: number;
  evidenceGeneratedAt: string | null;
  previewGeneratedAt: string | null;
  summary: ParitySummaryCountsDto;
  reconciliation: ParityReconciliationDto;
  items: ParityInventoryItemDto[];
  pluginCount: number;
  uniqueCommandCount: number;
  binaries: {
    ffmpeg: boolean;
    ffprobe: boolean;
    magick: boolean;
    ytDlp: boolean;
    geminiAvailable: boolean;
  };
  binaryPaths: {
    ffmpeg: string | null;
    ffprobe: string | null;
    magick: string | null;
    ytDlp: string | null;
  };
  whatsappIdentityNote: string;
}

export interface PreviewCommandResponseDto {
  mode: 'preview_local_runtime';
  liveWhatsAppConnected: false;
  accountId: string;
  handled: boolean;
  kind: 'command' | 'message_hook';
  command: string | null;
  pluginId: string | null;
  replies: string[];
  reactions: string[];
  media: Array<{
    kind: 'image' | 'video' | 'audio' | 'sticker' | 'document';
    mimeType: string;
    sizeBytes: number;
    fileName?: string;
    caption?: string;
    ptt?: boolean;
    dataUrl: string | null;
    truncated: boolean;
  }>;
  configUpdated: boolean;
  durationMs: number;
  error?: string;
}

export function getApiHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    'X-Requested-With': 'wa-agent',
    ...(extra ?? {}),
  };
}

export async function fetchApiBlob(url: string, init?: RequestInit): Promise<Blob> {
  const headers = getApiHeaders(init?.headers as Record<string, string> | undefined);
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return res.blob();
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = getApiHeaders({
    ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    ...(init?.headers as Record<string, string> | undefined),
  });
  const res = await fetch(url, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export const vortexApi = {
  health: () =>
    requestJson<{
      ok: boolean;
      appName: string;
      version: string;
      accessMode: 'local-only' | 'preview-proxy';
    }>('/api/health'),

  systemStatus: () =>
    requestJson<{
      capacity: SystemCapacityDto;
      capabilities: { ffmpeg: boolean; ffprobe: boolean; magick: boolean; ytDlp: boolean; geminiAvailable: boolean };
      db: { accounts: number; conversations: number; messages: number; mediaItems: number; sizeBytes: number };
      pluginCount: number;
      commandCount: number;
      androidProjectPresent: boolean;
      workflowPresent: boolean;
    }>('/api/system/status'),

  dependencyHealth: (refresh = false) =>
    requestJson<DependencyHealthReportDto>(`/api/system/dependencies${refresh ? '?refresh=1' : ''}`),

  listAccounts: () =>
    requestJson<{ capacity: SystemCapacityDto; accounts: AccountWithRuntimeDto[] }>('/api/accounts'),

  createAccount: (label: string, config?: Partial<AccountConfigDto>) =>
    requestJson<{ account: AccountWithRuntimeDto; runtime: AccountRuntimeDto }>('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({ label, config }),
    }),

  updateAccount: (
    accountId: string,
    patch: { label?: string; enabled?: boolean; config?: Partial<AccountConfigDto> }
  ) =>
    requestJson<{ account: AccountWithRuntimeDto; readReceiptStatus: StudioReadReceiptStatusDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    ),

  deleteAccount: (accountId: string) =>
    requestJson<{ ok: boolean }>(`/api/accounts/${encodeURIComponent(accountId)}`, {
      method: 'DELETE',
    }),

  startAccount: async (accountId: string, resetCrashLock = false) => {
    const res = await requestJson<{ runtime: AccountRuntimeDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/start`,
      { method: 'POST', body: JSON.stringify({ resetCrashLock }) }
    );
    try {
      (window as unknown as { WaAgentNative?: { setDesiredRunning?: (v: boolean) => void } })
        .WaAgentNative?.setDesiredRunning?.(true);
    } catch {
      // ignore outside Android WebView
    }
    return res;
  },

  runtimeHealth: () =>
    requestJson<{
      networkState: NetworkState;
      serviceState: HostServiceState;
      autoResumeEnabled: boolean;
      connectedCount: number;
      runningDesiredCount: number;
    }>('/api/system/runtime-health'),

  setNetworkState: (state: NetworkState) =>
    requestJson<{ networkState: NetworkState; affectedAccounts: number }>('/api/system/network-state', {
      method: 'POST',
      body: JSON.stringify({ state }),
    }),

  stopAccount: (accountId: string) =>
    requestJson<{ runtime: AccountRuntimeDto }>(`/api/accounts/${encodeURIComponent(accountId)}/stop`, {
      method: 'POST',
    }),

  restartAccount: (accountId: string) =>
    requestJson<{ runtime: AccountRuntimeDto }>(`/api/accounts/${encodeURIComponent(accountId)}/restart`, {
      method: 'POST',
    }),

  reconnectAccount: (accountId: string, force = false) =>
    requestJson<{ runtime: AccountRuntimeDto }>(`/api/accounts/${encodeURIComponent(accountId)}/reconnect`, {
      method: 'POST',
      body: JSON.stringify({ force }),
    }),

  testConnection: (accountId: string) =>
    requestJson<ConnectionTestResultDto>(`/api/accounts/${encodeURIComponent(accountId)}/test-connection`, {
      method: 'POST',
    }),

  logoutAccount: (accountId: string) =>
    requestJson<{ runtime: AccountRuntimeDto }>(`/api/accounts/${encodeURIComponent(accountId)}/logout`, {
      method: 'POST',
    }),

  requestPairingCode: (accountId: string, phoneNumber: string) =>
    requestJson<{ pairingCode: string; runtime: AccountRuntimeDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/pairing-code`,
      { method: 'POST', body: JSON.stringify({ phoneNumber }) }
    ),

  setReadReceiptPolicy: (
    accountId: string,
    policy: ReadReceiptPolicy,
    privacySync?: 'default' | 'all' | 'none'
  ) =>
    requestJson<{ account: AccountWithRuntimeDto; readReceiptStatus: StudioReadReceiptStatusDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/read-receipt-policy`,
      { method: 'PUT', body: JSON.stringify({ policy, privacySync }) }
    ),

  setAccountGeminiKey: (accountId: string, apiKey: string | null) =>
    requestJson<{ ok: boolean; hasCustomGeminiKey: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}/gemini-key`,
      { method: 'PUT', body: JSON.stringify({ apiKey }) }
    ),

  listPlugins: (accountId: string) =>
    requestJson<{ plugins: RealPluginSummaryDto[] }>(
      `/api/accounts/${encodeURIComponent(accountId)}/plugins`
    ),

  setPluginEnabled: (accountId: string, pluginId: string, enabled: boolean) =>
    requestJson<{ ok: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}/plugins/${encodeURIComponent(pluginId)}`,
      { method: 'PUT', body: JSON.stringify({ enabled }) }
    ),

  listReminders: (accountId: string) =>
    requestJson<{ reminders: ReminderDto[] }>(`/api/accounts/${encodeURIComponent(accountId)}/reminders`),

  createReminder: (accountId: string, payload: { chatId: string; message: string; dueAt: number }) =>
    requestJson<{ reminder: ReminderDto }>(`/api/accounts/${encodeURIComponent(accountId)}/reminders`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteReminder: (accountId: string, reminderId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}/reminders/${encodeURIComponent(reminderId)}`,
      { method: 'DELETE' }
    ),

  listGroupPolicies: (accountId: string) =>
    requestJson<{ policies: GroupPolicyDto[] }>(`/api/accounts/${encodeURIComponent(accountId)}/group-policies`),

  updateGroupPolicy: (
    accountId: string,
    groupJid: string,
    patch: Partial<Pick<GroupPolicyDto, 'antilink' | 'antispam' | 'antitoxic' | 'antifakePrefixes' | 'pdm'>>
  ) =>
    requestJson<{ policy: GroupPolicyDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/group-policies/${encodeURIComponent(groupJid)}`,
      { method: 'PUT', body: JSON.stringify(patch) }
    ),

  listChats: (
    accountId: string,
    opts?: {
      search?: string;
      filter?: 'ALL' | 'PRIVATE' | 'GROUP' | 'UNREAD' | 'UNREPLIED';
      sort?: 'recent' | 'unread' | 'unreplied' | 'priority' | 'name';
      limit?: number;
      offset?: number;
    }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.search) qs.set('search', opts.search);
    if (opts?.filter) qs.set('filter', opts.filter);
    if (opts?.sort) qs.set('sort', opts.sort);
    if (opts?.limit) qs.set('limit', String(opts.limit));
    if (opts?.offset) qs.set('offset', String(opts.offset));
    return requestJson<{
      accountId: string;
      total: number;
      counts: ConversationCountsDto;
      items: ConversationSummaryDto[];
      readReceiptStatus: StudioReadReceiptStatusDto;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/chats?${qs.toString()}`);
  },

  getDiagnostics: (accountId: string) =>
    requestJson<{
      accountId: string;
      conversations: { total: number; lidChats: number; lidResolved: number; lidUnresolved: number; groups: number };
      contacts: { total: number; saved: number; unsaved: number; emptyLidStubs: number };
      messages: { total: number; automated: number; system: number };
      avatars: { total: number; available: number; unavailable: number; restricted: number };
      media: { total: number; availableLocal: number; totalBytes: number; statusesDownloaded: number };
      automations: { rules: number; forwardLogs: number; recoveredMessages: number; accessRules: number };
      storage: { dbSizeBytes: number; authFiles: number; avatarDiskCount: number; avatarDiskBytes: number };
      runtime: {
        state: string;
        sessionHealth: string;
        hasAuthState: boolean;
        readReceiptPolicy: string;
        connectedAt: number | null;
        totalReconnects: number;
      };
      ai: {
        available: boolean;
        provider: 'gemini' | 'none';
        reason: string;
        capabilities: Record<string, boolean>;
        requiresExplicitSendApproval: boolean;
      };
    }>(`/api/accounts/${encodeURIComponent(accountId)}/diagnostics`),

  getUpdateStatus: () =>
    requestJson<{
      app: {
        currentVersion: string;
        currentVersionCode: number;
        latestVersion: string | null;
        updateAvailable: boolean;
        status: 'unconfigured' | 'up_to_date' | 'update_available' | 'check_failed';
        source: string | null;
        notes: string | null;
      };
      plugins: {
        bundledCount: number;
        commandCount: number;
        updateAvailable: boolean;
        status: 'bundled_local' | 'unconfigured';
        notes: string;
      };
      autoDownloadEnabled: false;
      autoInstallEnabled: false;
      checkedAt: number;
    }>('/api/system/updates'),

  getAiStatus: (accountId: string) =>
    requestJson<{
      available: boolean;
      provider: 'gemini' | 'none';
      reason: string;
      capabilities: Record<string, boolean>;
      requiresExplicitSendApproval: boolean;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/ai-status`),

  dryRunAutoForward: (
    accountId: string,
    payload: {
      sourceChatId?: string;
      kind?: 'TEXT' | 'IMAGE' | 'VIDEO' | 'AUDIO' | 'DOCUMENT' | 'STICKER' | 'GIF' | 'VOICE_NOTE';
      text?: string;
      targets?: Array<{ type: 'current_chat' | 'contact' | 'phone' | 'group'; value: string; label: string; phone?: string }>;
      textFilter?: string;
    }
  ) =>
    requestJson<{
      simulated: boolean;
      sentRealMessage: boolean;
      enabled: boolean;
      sourceChatId: string;
      skippedCurrentChatCount: number;
      evaluations: Array<{ destinationJid: string | null; forward: boolean; reason: string }>;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/auto-forward/dry-run`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAvatar: (accountId: string, jid: string, refresh = false) =>
    requestJson<{ url: string | null; status: AvatarStatusDto; cached: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}/avatar?jid=${encodeURIComponent(jid)}${refresh ? '&refresh=1' : ''}`
    ),

  listGroups: (accountId: string, opts?: { search?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (opts?.search) qs.set('search', opts.search);
    if (opts?.limit) qs.set('limit', String(opts.limit));
    if (opts?.offset) qs.set('offset', String(opts.offset));
    return requestJson<{ items: GroupListItemDto[]; total: number }>(
      `/api/accounts/${encodeURIComponent(accountId)}/groups?${qs.toString()}`
    );
  },

  listMediaLibrary: (
    accountId: string,
    opts?: { category?: MediaLibraryCategoryDto; search?: string; limit?: number; offset?: number }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.category) qs.set('category', opts.category);
    if (opts?.search) qs.set('search', opts.search);
    if (opts?.limit) qs.set('limit', String(opts.limit));
    if (opts?.offset) qs.set('offset', String(opts.offset));
    return requestJson<{ items: MediaLibraryItemDto[]; total: number; counts: MediaLibraryCountsDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/media?${qs.toString()}`
    );
  },

  listMessages: (accountId: string, chatId: string, markViewed = true, limit = 60, offset = 0) =>
    requestJson<{
      accountId: string;
      chatId: string;
      total: number;
      items: StoredMessageDto[];
      markedViewedCount: number;
      readReceiptStatus: StudioReadReceiptStatusDto;
    }>(
      `/api/accounts/${encodeURIComponent(accountId)}/chats/${encodeURIComponent(chatId)}/messages?markViewed=${markViewed}&limit=${limit}&offset=${offset}`
    ),

  sendMessage: (accountId: string, chatId: string, text: string) =>
    requestJson<{ message: StoredMessageDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/chats/${encodeURIComponent(chatId)}/send`,
      { method: 'POST', body: JSON.stringify({ text }) }
    ),

  markReadOnWhatsApp: (accountId: string, chatId: string, messageIds?: string[]) =>
    requestJson<{ sentCount: number; keysCount: number }>(
      `/api/accounts/${encodeURIComponent(accountId)}/chats/${encodeURIComponent(chatId)}/mark-read`,
      { method: 'POST', body: JSON.stringify({ messageIds }) }
    ),

  deleteChat: (accountId: string, chatId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}/chats/${encodeURIComponent(chatId)}`,
      { method: 'DELETE' }
    ),

  listLogs: (opts?: { accountId?: string; level?: string; search?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (opts?.accountId) qs.set('accountId', opts.accountId);
    if (opts?.level && opts.level !== 'ALL') qs.set('level', opts.level);
    if (opts?.search) qs.set('search', opts.search);
    if (opts?.limit) qs.set('limit', String(opts.limit));
    return requestJson<{ logs: RealLogEntryDto[] }>(`/api/logs?${qs.toString()}`);
  },

  clearLogs: (accountId?: string) => {
    const qs = accountId ? `?accountId=${encodeURIComponent(accountId)}` : '';
    return requestJson<{ ok: boolean }>(`/api/logs${qs}`, { method: 'DELETE' });
  },

  parityInventory: () => requestJson<ParityInventoryResponseDto>('/api/parity/inventory'),

  runPreviewCommand: (payload: {
    commandText: string;
    accountId?: string;
    isGroup?: boolean;
    isOwner?: boolean;
    isSudo?: boolean;
    isGroupAdmin?: boolean;
    sampleMediaBase64?: string;
    sampleMediaMimeType?: string;
    sampleMediaKind?: 'IMAGE' | 'VIDEO' | 'GIF' | 'AUDIO' | 'VOICE_NOTE' | 'STICKER' | 'DOCUMENT';
    sampleTarget?: 'current' | 'quoted';
    quotedText?: string;
  }) =>
    requestJson<PreviewCommandResponseDto>('/api/preview/command', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getViewOnceStatus: (accountId: string) =>
    requestJson<ViewOnceStatusResponseDto>(`/api/accounts/${encodeURIComponent(accountId)}/view-once-status`),

  getOwnerDestination: (accountId: string) =>
    requestJson<OwnerDestinationStatusDto>(`/api/accounts/${encodeURIComponent(accountId)}/owner-destination`),

  validateOwnerDestination: (
    accountId: string,
    payload: { mode?: 'OWNER_DM' | 'SELF_CHAT' | 'CUSTOM_JID'; ownerNumber?: string; customJid?: string }
  ) =>
    requestJson<{
      accountId: string;
      dryRun: boolean;
      resolution: OwnerDestinationResolutionDto;
      readiness: NotificationReadinessDto;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/owner-destination/validate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveOwnerDestination: (
    accountId: string,
    payload: { mode: 'OWNER_DM' | 'SELF_CHAT' | 'CUSTOM_JID'; ownerNumber?: string; customJid?: string; syncViewOnce?: boolean }
  ) =>
    requestJson<{
      account: { id: string; label: string; config: AccountConfigDto };
      resolution: OwnerDestinationResolutionDto;
      readiness: NotificationReadinessDto;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/owner-destination`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  clearOwnerDestination: (accountId: string) =>
    requestJson<{ ok: boolean; account: { id: string; label: string; config: AccountConfigDto }; readiness: NotificationReadinessDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/owner-destination`,
      { method: 'DELETE' }
    ),

  testOwnerDestination: (accountId: string, confirmSend = false) =>
    requestJson<OwnerDestinationTestResponseDto>(
      `/api/accounts/${encodeURIComponent(accountId)}/owner-destination/test`,
      {
        method: 'POST',
        body: JSON.stringify({ confirmSend }),
      }
    ),

  listAutomations: (accountId: string) =>
    requestJson<{ rules: AutomationRuleDto[] }>(`/api/accounts/${encodeURIComponent(accountId)}/automations`),

  createAutomation: (
    accountId: string,
    payload: Omit<AutomationRuleDto, 'id' | 'accountId' | 'createdAt' | 'updatedAt'>
  ) =>
    requestJson<{ rule: AutomationRuleDto }>(`/api/accounts/${encodeURIComponent(accountId)}/automations`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAutomation: (
    accountId: string,
    ruleId: string,
    patch: Partial<Omit<AutomationRuleDto, 'id' | 'accountId' | 'createdAt' | 'updatedAt'>>
  ) =>
    requestJson<{ rule: AutomationRuleDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/automations/${encodeURIComponent(ruleId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    ),

  deleteAutomation: (accountId: string, ruleId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}/automations/${encodeURIComponent(ruleId)}`,
      { method: 'DELETE' }
    ),

  listAutomationLogs: (accountId: string, limit = 100) =>
    requestJson<{ logs: AutomationLogDto[] }>(
      `/api/accounts/${encodeURIComponent(accountId)}/automation-logs?limit=${limit}`
    ),

  listVaultItems: (accountId: string, opts?: { category?: string; search?: string }) => {
    const qs = new URLSearchParams();
    if (opts?.category && opts.category !== 'all') qs.set('category', opts.category);
    if (opts?.search) qs.set('search', opts.search);
    return requestJson<{ items: VaultItemDto[] }>(
      `/api/accounts/${encodeURIComponent(accountId)}/vault?${qs.toString()}`
    );
  },

  saveVaultItem: (
    accountId: string,
    payload: {
      id?: string;
      category: VaultItemDto['category'];
      title: string;
      content: string;
      tags?: string[];
      sourceChatId?: string | null;
    }
  ) =>
    requestJson<{ item: VaultItemDto }>(`/api/accounts/${encodeURIComponent(accountId)}/vault`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteVaultItem: (accountId: string, itemId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}/vault/${encodeURIComponent(itemId)}`,
      { method: 'DELETE' }
    ),

  exportVault: (accountId: string) =>
    requestJson<{ appName: string; packageId: string; schemaVersion: number; exportedAt: string; accountId: string; items: VaultItemDto[] }>(
      `/api/accounts/${encodeURIComponent(accountId)}/vault/export`
    ),

  importVault: (accountId: string, items: Array<Partial<VaultItemDto> & { title: string; category: VaultItemDto['category'] }>) =>
    requestJson<{ ok: boolean; imported: number }>(
      `/api/accounts/${encodeURIComponent(accountId)}/vault/import`,
      { method: 'POST', body: JSON.stringify({ items }) }
    ),

  // --- WA AGENT v1.0.0 Extended Operational Endpoints ---

  getSyncStatus: (accountId: string) =>
    requestJson<{
      sync: {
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
      };
    }>(`/api/accounts/${encodeURIComponent(accountId)}/sync-status`),

  listContacts: (
    accountId: string,
    opts?: { search?: string; savedOnly?: boolean; filter?: 'all' | 'saved' | 'unsaved' | 'recent'; limit?: number; offset?: number }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.search) qs.set('search', opts.search);
    if (opts?.savedOnly) qs.set('savedOnly', 'true');
    if (opts?.filter) qs.set('filter', opts.filter);
    if (opts?.limit) qs.set('limit', String(opts.limit));
    if (opts?.offset) qs.set('offset', String(opts.offset));
    return requestJson<{
      contacts: ContactListItemDto[];
      items: ContactListItemDto[];
      total: number;
      totalCount: number;
      counts: { all: number; saved: number; unsaved: number; recent: number };
    }>(`/api/accounts/${encodeURIComponent(accountId)}/contacts?${qs.toString()}`);
  },

  listAccessRules: (accountId: string, opts?: { feature?: string; listType?: string }) => {
    const qs = new URLSearchParams();
    if (opts?.feature && opts.feature !== 'all') qs.set('feature', opts.feature);
    if (opts?.listType && opts.listType !== 'all') qs.set('listType', opts.listType);
    return requestJson<{
      rules: Array<{
        id: string;
        accountId: string;
        feature: string;
        listType: 'whitelist' | 'blacklist';
        target: string;
        label: string;
        createdAt: number;
      }>;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/access-rules?${qs.toString()}`);
  },

  addAccessRule: (
    accountId: string,
    payload: { feature: string; listType: 'whitelist' | 'blacklist'; target: string; label?: string }
  ) =>
    requestJson<{
      rule: {
        id: string;
        accountId: string;
        feature: string;
        listType: 'whitelist' | 'blacklist';
        target: string;
        label: string;
        createdAt: number;
      };
    }>(`/api/accounts/${encodeURIComponent(accountId)}/access-rules`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteAccessRule: (accountId: string, ruleId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}/access-rules/${encodeURIComponent(ruleId)}`,
      { method: 'DELETE' }
    ),

  exportAccessRules: (accountId: string) =>
    requestJson<{
      appName: string;
      packageId: string;
      exportedAt: string;
      accountId: string;
      rules: Array<{ feature: string; listType: 'whitelist' | 'blacklist'; target: string; label: string }>;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/access-rules/export`),

  importAccessRules: (
    accountId: string,
    rules: Array<{ feature: string; listType: 'whitelist' | 'blacklist'; target: string; label?: string }>
  ) =>
    requestJson<{ ok: boolean; imported: number }>(
      `/api/accounts/${encodeURIComponent(accountId)}/access-rules/import`,
      { method: 'POST', body: JSON.stringify({ rules }) }
    ),

  listStatusItems: (accountId: string, limit = 100) =>
    requestJson<{
      items: Array<{
        id: string;
        statusId: string;
        posterJid: string;
        posterName: string;
        kind: string;
        mimeType: string | null;
        fileName: string | null;
        sizeBytes: number;
        caption: string | null;
        liked: boolean;
        likedEmoji: string | null;
        downloaded: boolean;
        createdAt: number;
      }>;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/status-items?limit=${limit}`),

  listAutoForwardLogs: (accountId: string, limit = 100) =>
    requestJson<{
      logs: Array<{
        id: string;
        sourceChatId: string;
        sourceMessageId: string;
        senderJid: string;
        destinationJid: string;
        kind: string;
        status: string;
        error: string | null;
        createdAt: number;
      }>;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/auto-forward-logs?limit=${limit}`),

  getForwardingOverview: (accountId: string) =>
    requestJson<ForwardingOverviewDto>(`/api/accounts/${encodeURIComponent(accountId)}/forwarding`),

  saveForwardingPrimary: (
    accountId: string,
    body: { method: ForwardingTargetMethod; value?: string; label?: string; phone?: string }
  ) =>
    requestJson<ForwardingOverviewDto>(`/api/accounts/${encodeURIComponent(accountId)}/forwarding/primary`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  saveForwardingFeatureRule: (
    accountId: string,
    feature: ForwardingFeatureKey,
    body: FeatureForwardingRuleDto
  ) =>
    requestJson<ForwardingOverviewDto>(
      `/api/accounts/${encodeURIComponent(accountId)}/forwarding/features/${encodeURIComponent(feature)}`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      }
    ),

  listForwardingGroups: (accountId: string, opts?: { search?: string; refresh?: boolean }) => {
    const qs = new URLSearchParams();
    if (opts?.search) qs.set('search', opts.search);
    if (opts?.refresh) qs.set('refresh', '1');
    const q = qs.toString();
    return requestJson<ForwardingGroupDirectoryDto>(
      `/api/accounts/${encodeURIComponent(accountId)}/forwarding/groups${q ? `?${q}` : ''}`
    );
  },

  verifyForwardingPhone: (accountId: string, phone: string) =>
    requestJson<PhoneVerifyResultDto>(`/api/accounts/${encodeURIComponent(accountId)}/forwarding/verify-phone`, {
      method: 'POST',
      body: JSON.stringify({ phone }),
    }),

  listForwardingHistory: (
    accountId: string,
    opts?: { feature?: ForwardingFeatureKey | ''; status?: ForwardingHistoryStatus | ''; limit?: number }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.feature) qs.set('feature', opts.feature);
    if (opts?.status) qs.set('status', opts.status);
    if (opts?.limit) qs.set('limit', String(opts.limit));
    const q = qs.toString();
    return requestJson<{ logs: ForwardingHistoryRecordDto[] }>(
      `/api/accounts/${encodeURIComponent(accountId)}/forwarding/history${q ? `?${q}` : ''}`
    );
  },

  listRecoveredMessages: (accountId: string, limit = 100) =>
    requestJson<{
      items: Array<{
        id: string;
        chatId: string;
        waMessageId: string;
        senderName: string;
        senderJid: string;
        kind: string;
        text: string;
        caption: string | null;
        isDeleted: boolean;
        editedFromText: string | null;
        timestampMs: number;
        recoveryType: 'deleted_copy' | 'edited_diff';
      }>;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/recovered-messages?limit=${limit}`),

  listMediaFilters: (accountId: string) =>
    requestJson<{
      rules: Array<{
        id: string;
        accountId: string;
        scope: 'account' | 'contact' | 'chat';
        targetJid: string;
        action: 'allow' | 'block';
        mediaKinds: string[];
        mimePrefixes: string[];
        extensions: string[];
        enabled: boolean;
        createdAt: number;
      }>;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/media-filters`),

  saveMediaFilter: (
    accountId: string,
    payload: {
      scope: 'account' | 'contact' | 'chat';
      targetJid?: string;
      action: 'allow' | 'block';
      mediaKinds: string[];
      mimePrefixes?: string[];
      extensions?: string[];
      enabled?: boolean;
    }
  ) =>
    requestJson<{ rule: { id: string } }>(
      `/api/accounts/${encodeURIComponent(accountId)}/media-filters`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  deleteMediaFilter: (accountId: string, ruleId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}/media-filters/${encodeURIComponent(ruleId)}`,
      { method: 'DELETE' }
    ),

  getAccountChannels: (accountId: string) =>
    requestJson<{
      policy: {
        lockedEnabled: boolean;
        uiToggleAllowed: boolean;
        automaticOnConnect?: boolean;
        explicitConfirmationRequired?: boolean;
        expectedChannelCount: number;
        verifiedChannelCount: number;
        sourceStatus: string;
        sourceNote: string;
        manualUnfollowCaveat: string;
        reconcileTriggers?: string[];
        manifestChangeAudit?: Array<{
          event: 'SERVER_CONFIRMED_NON_EXISTING';
          removedChannelJid: string;
          reason: string;
          recordedAt: string;
          previousCount: number;
          newCount: number;
          approvedByUser: boolean;
          manifestUpdated: boolean;
        }>;
      };
      integrity?: {
        ok: boolean;
        code: 'OK' | 'CHANNEL_INTEGRITY_INVALID';
        statusLabel: 'CHANNEL_INTEGRITY_VALID' | 'CHANNEL_INTEGRITY_SHA256_ONLY' | 'CHANNEL_INTEGRITY_INVALID';
        reason: string;
        failedPath: string | null;
        sha256: string | null;
        expectedSha256: string;
        sha256Match: boolean;
        signatureStatus: 'VERIFIED' | 'NOT_PROVISIONED' | 'INVALID';
        publicKeyFingerprint: string | null;
        ed25519Active: boolean;
        sha256Active: boolean;
        protectionLevel: 'ED25519_AND_SHA256_VERIFIED' | 'SHA256_PINNED_AWAITING_ED25519' | 'INVALID';
        channelCount: number;
        channels: string[];
        checkedAt: number;
        manifestPath: string;
        signaturePath: string;
      };
      inFlight?: boolean;
      connectionState?: string;
      summary?: {
        trigger: string;
        startedAt: number;
        finishedAt: number;
        aborted: boolean;
        counts: Record<string, number>;
        items: Array<{
          channelJid: string;
          channelName: string;
          status:
            | 'FOLLOWED'
            | 'ALREADY_FOLLOWED'
            | 'UNFOLLOWED'
            | 'FOLLOWING'
            | 'FAILED'
            | 'UNKNOWN'
            | 'NOT_FOUND'
            | 'BLOCKED_INTEGRITY';
          viewerRole: string | null;
          existenceStatus?: 'EXISTS' | 'NOT_FOUND' | 'UNKNOWN';
          metadataStatus?: 'ACTIVE' | 'NON_EXISTING' | 'UNKNOWN';
          subscriptionStatus?: 'SUBSCRIBER' | 'GUEST' | 'UNKNOWN';
          evidenceSource?: string | null;
          inSubscribedList?: boolean | null;
          attempts: number;
          retryCount: number;
          lastCheckedAt: number | null;
          lastFollowAt: number | null;
          lastResult: string | null;
          lastError: string | null;
          errorCategory: string | null;
        }>;
      } | null;
      auditLog?: Array<{
        at: number;
        trigger: string;
        channelJid: string;
        status: string;
        viewerRole: string | null;
        attempts: number;
        errorCategory: string | null;
        message: string;
      }>;
      channels: Array<{ id: string; name: string; jid: string; source: string }>;
      states: Array<{
        channelJid: string;
        channelName: string;
        status: string;
        attempts: number;
        lastAttemptAt: number | null;
        lastError: string | null;
      }>;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/channels`),

  inspectAccountChannels: (accountId: string) =>
    requestJson<{
      accountId: string;
      metadata: Array<{
        jid: string;
        channelName: string;
        channelState?: string | null;
        viewerRole: string | null;
        existenceStatus?: 'EXISTS' | 'NOT_FOUND' | 'UNKNOWN';
        metadataStatus?: 'ACTIVE' | 'NON_EXISTING' | 'UNKNOWN';
        subscriptionStatus?: 'SUBSCRIBER' | 'GUEST' | 'UNKNOWN';
        evidenceSource?: string | null;
        inSubscribedList?: boolean | null;
        status: 'subscribed' | 'not_subscribed' | 'not_found' | 'unknown' | 'error';
        error: string | null;
      }>;
      states: Array<{
        channelJid: string;
        channelName: string;
        status: string;
        attempts: number;
        lastAttemptAt: number | null;
        lastError: string | null;
      }>;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/channels/inspect`, {
      method: 'POST',
    }),

  reconcileAccountChannels: (accountId: string) =>
    requestJson<{
      accountId: string;
      summary: {
        trigger: string;
        startedAt: number;
        finishedAt: number;
        aborted: boolean;
        counts: Record<string, number>;
      } | null;
      states: Array<{
        channelJid: string;
        channelName: string;
        status: string;
        attempts: number;
        lastAttemptAt: number | null;
        lastError: string | null;
      }>;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/channels/follow`, {
      method: 'POST',
      body: JSON.stringify({ confirm: true }),
    }),

  listStories: (accountId: string) =>
    requestJson<{
      history: Array<{
        id: string;
        kind: 'image' | 'video' | 'text';
        caption: string;
        fileName: string | null;
        sizeBytes: number;
        waMessageId: string | null;
        status: 'PUBLISHED' | 'FAILED';
        error: string | null;
        createdAt: number;
      }>;
      note: string;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/stories`),

  publishStory: (
    accountId: string,
    payload: {
      kind: 'image' | 'video' | 'text';
      caption?: string;
      mimeType?: string;
      fileName?: string;
      mediaBase64?: string;
    }
  ) =>
    requestJson<{ ok: boolean; waMessageId: string | null; error: string | null }>(
      `/api/accounts/${encodeURIComponent(accountId)}/stories`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  // --- AI Provider Center (never stores plaintext keys in browser) ---

  getAiOverview: (accountId: string) =>
    requestJson<AiOverviewDto>(`/api/accounts/${encodeURIComponent(accountId)}/ai/overview`),

  saveAiProvider: (
    accountId: string,
    payload: {
      id?: string;
      catalogId: string;
      displayName?: string;
      baseUrl?: string;
      authHeader?: string;
      defaultModel?: string;
      customModels?: string[];
      apiKey?: string | null;
      enabled?: boolean;
      priority?: number;
      tierOverride?: 'free' | 'paid' | 'trial' | 'local' | 'unknown' | null;
      allowLocal?: boolean;
    }
  ) =>
    requestJson<{ provider: AiProviderDto }>(`/api/accounts/${encodeURIComponent(accountId)}/ai/providers`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAiProvider: (
    accountId: string,
    providerId: string,
    payload: {
      catalogId?: string;
      displayName?: string;
      baseUrl?: string;
      authHeader?: string;
      defaultModel?: string;
      customModels?: string[];
      apiKey?: string | null;
      enabled?: boolean;
      priority?: number;
      tierOverride?: 'free' | 'paid' | 'trial' | 'local' | 'unknown' | null;
      allowLocal?: boolean;
    }
  ) =>
    requestJson<{ provider: AiProviderDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/providers/${encodeURIComponent(providerId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  deleteAiProvider: (accountId: string, providerId: string) =>
    requestJson<{ ok: boolean; deleted: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/providers/${encodeURIComponent(providerId)}`,
      { method: 'DELETE' }
    ),

  testAiProvider: (accountId: string, providerId: string, model?: string) =>
    requestJson<AiProviderTestResultDto>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/providers/${encodeURIComponent(providerId)}/test`,
      { method: 'POST', body: JSON.stringify(model ? { model } : {}) }
    ),

  updateAiSettings: (accountId: string, patch: Partial<AiAccountSettingsDto>) =>
    requestJson<{ settings: AiAccountSettingsDto }>(`/api/accounts/${encodeURIComponent(accountId)}/ai/settings`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  generateAiDraft: (
    accountId: string,
    payload: {
      feature: string;
      prompt: string;
      systemInstruction?: string;
      providerId?: string;
      modelId?: string;
      isPrivateChat?: boolean;
      consentGranted?: boolean;
    }
  ) =>
    requestJson<AiGenerateResultDto>(`/api/accounts/${encodeURIComponent(accountId)}/ai/generate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resetAiFeatureRoute: (accountId: string, featureKey: string) =>
    requestJson<{ ok: boolean; settings: AiAccountSettingsDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/features/${encodeURIComponent(featureKey)}`,
      { method: 'DELETE' }
    ),

  getAiPermissions: (accountId: string) =>
    requestJson<AiPermissionStateDto>(`/api/accounts/${encodeURIComponent(accountId)}/ai/permissions`),

  createAiPermissionRequest: (
    accountId: string,
    payload: {
      senderJid: string;
      senderDigits?: string;
      chatId?: string;
      requestText: string;
      scope: 'ai_chat' | 'ai_media' | 'ai_tools';
    }
  ) =>
    requestJson<{ request: AiPermissionRequestDto; state: AiPermissionStateDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/permissions/requests`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  decideAiPermissionRequest: (
    accountId: string,
    reqId: string,
    decision: 'approved' | 'denied' | 'revoked'
  ) =>
    requestJson<{ request: AiPermissionRequestDto; allowList: string[]; denyList: string[]; state: AiPermissionStateDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/permissions/requests/${encodeURIComponent(reqId)}/decide`,
      { method: 'POST', body: JSON.stringify({ decision }) }
    ),

  removeAiPermissionRule: (accountId: string, target: string) =>
    requestJson<{ allowList: string[]; denyList: string[]; removed: boolean; state: AiPermissionStateDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/permissions/rules/${encodeURIComponent(target)}`,
      { method: 'DELETE' }
    ),

  deleteAiPermissionRequest: (accountId: string, reqId: string) =>
    requestJson<{ ok: boolean; deleted: boolean; state: AiPermissionStateDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/permissions/requests/${encodeURIComponent(reqId)}`,
      { method: 'DELETE' }
    ),

  getAiCapabilityMatrix: (accountId: string) =>
    requestJson<{ accountId: string; matrix: AiCapabilityMatrixRowDto[]; note: string }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/capability-matrix`
    ),

  generateAiImage: (
    accountId: string,
    payload: {
      prompt: string;
      aspectRatio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
      size?: '1K' | '2K';
      providerId?: string;
      modelId?: string;
      consentGranted?: boolean;
      allowPaidOverride?: boolean;
      saveToLibrary?: boolean;
    }
  ) =>
    requestJson<AiImageResultDto>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/images/generate`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  editAiImage: (
    accountId: string,
    payload: {
      prompt: string;
      sourceImageBase64: string;
      sourceMimeType: 'image/png' | 'image/jpeg' | 'image/webp';
      aspectRatio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
      size?: '1K' | '2K';
      providerId?: string;
      modelId?: string;
      consentGranted?: boolean;
      allowPaidOverride?: boolean;
      saveToLibrary?: boolean;
    }
  ) =>
    requestJson<AiImageResultDto>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/images/edit`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  generateAiDocument: (
    accountId: string,
    payload: {
      format: 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'csv' | 'md' | 'txt';
      title: string;
      subtitle?: string;
      author?: string;
      body?: string;
      sections?: Array<{ heading: string; paragraphs: string[]; bullets?: string[] }>;
      table?: { sheetName?: string; headers: string[]; rows: Array<Array<string | number | boolean | null>> };
      slides?: Array<{ title: string; bullets: string[] }>;
      saveToLibrary?: boolean;
    }
  ) =>
    requestJson<AiGeneratedDocResultDto>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/documents/generate`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  runAiSpecialized: (
    accountId: string,
    capability: 'vision' | 'audio_transcription' | 'tts' | 'document' | 'embedding' | 'rerank',
    payload: Record<string, unknown>
  ) =>
    requestJson<Record<string, unknown>>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/specialized/${encodeURIComponent(capability)}`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  listAiMedia: (
    accountId: string,
    opts?: { kind?: 'all' | AiMediaKindDto; search?: string; limit?: number; offset?: number }
  ) => {
    const q = new URLSearchParams();
    if (opts?.kind) q.set('kind', opts.kind);
    if (opts?.search) q.set('search', opts.search);
    if (typeof opts?.limit === 'number') q.set('limit', String(opts.limit));
    if (typeof opts?.offset === 'number') q.set('offset', String(opts.offset));
    return requestJson<{
      items: AiMediaItemDto[];
      total: number;
      counts: Record<'all' | AiMediaKindDto, number>;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/ai-media?${q.toString()}`);
  },

  renameAiMedia: (accountId: string, itemId: string, fileName: string) =>
    requestJson<{ item: AiMediaItemDto }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai-media/${encodeURIComponent(itemId)}`,
      { method: 'PATCH', body: JSON.stringify({ fileName }) }
    ),

  deleteAiMedia: (accountId: string, itemId: string) =>
    requestJson<{ deleted: boolean; itemId: string }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai-media/${encodeURIComponent(itemId)}`,
      { method: 'DELETE' }
    ),

  listPluginManifests: (accountId: string) =>
    requestJson<{ apiVersion: string; manifests: PluginManifestDto[] }>(
      `/api/accounts/${encodeURIComponent(accountId)}/plugins/manifests`
    ),

  // --- Multi API Key Credential Manager ---
  listAiCredentials: (accountId: string, providerId?: string) =>
    requestJson<{ credentials: Array<Record<string, unknown>> }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/credentials${providerId ? `?providerId=${encodeURIComponent(providerId)}` : ''}`
    ),

  addAiCredential: (
    accountId: string,
    payload: { providerId: string; label: string; secret: string; priority?: number; enabled?: boolean }
  ) =>
    requestJson<{ credential: Record<string, unknown> }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/credentials`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateAiCredential: (
    accountId: string,
    credId: string,
    payload: { label?: string; secret?: string; enabled?: boolean; priority?: number; clearCooldown?: boolean }
  ) =>
    requestJson<{ credential: Record<string, unknown> }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/credentials/${encodeURIComponent(credId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  deleteAiCredential: (accountId: string, credId: string) =>
    requestJson<{ deleted: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/credentials/${encodeURIComponent(credId)}`,
      { method: 'DELETE' }
    ),

  // --- Multi-Agent & Orchestrator ---
  listAiAgents: (accountId: string) =>
    requestJson<{ agents: Array<Record<string, unknown>> }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/agents`
    ),

  saveAiAgent: (accountId: string, payload: Record<string, unknown>) =>
    requestJson<{ agent: Record<string, unknown> }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/agents`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  runOrchestrator: (
    accountId: string,
    payload: {
      prompt: string;
      mode: 'SIMPLE' | 'SMART' | 'EXPERT' | 'CONSENSUS';
      consentGranted: boolean;
      useCache?: boolean;
      maxTaskTokens?: number;
    }
  ) =>
    requestJson<Record<string, unknown>>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/orchestrate`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  listOrchestrationRuns: (accountId: string) =>
    requestJson<{ runs: Array<Record<string, unknown>> }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/orchestrate/runs`
    ),

  // --- Token Optimizer ---
  getOptimizerAnalytics: (accountId: string) =>
    requestJson<{
      cachedEntries: number;
      totalCacheHits: number;
      estimatedTokensSavedByCache: number;
      totalRuns: number;
      avgTokensPerRun: number;
      cacheHitRate: number;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/ai/optimizer/analytics`),

  clearOptimizerCache: (accountId: string) =>
    requestJson<{ cleared: number }>(
      `/api/accounts/${encodeURIComponent(accountId)}/ai/optimizer/cache/clear`,
      { method: 'POST' }
    ),

  // --- MCP Ecosystem ---
  getMcpConnectors: (accountId: string) =>
    requestJson<{ connectors: Array<Record<string, unknown>> }>(
      `/api/accounts/${encodeURIComponent(accountId)}/mcp/connectors`
    ),

  listMcpServers: (accountId: string) =>
    requestJson<{ servers: Array<Record<string, unknown>> }>(
      `/api/accounts/${encodeURIComponent(accountId)}/mcp/servers`
    ),

  addMcpServer: (accountId: string, payload: Record<string, unknown>) =>
    requestJson<{ server: Record<string, unknown> }>(
      `/api/accounts/${encodeURIComponent(accountId)}/mcp/servers`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  approveMcpServer: (accountId: string, srvId: string, approved: boolean) =>
    requestJson<{ server: Record<string, unknown> }>(
      `/api/accounts/${encodeURIComponent(accountId)}/mcp/servers/${encodeURIComponent(srvId)}/approve`,
      { method: 'POST', body: JSON.stringify({ approved }) }
    ),

  setMcpServerEnabled: (accountId: string, srvId: string, enabled: boolean) =>
    requestJson<{ server: Record<string, unknown> }>(
      `/api/accounts/${encodeURIComponent(accountId)}/mcp/servers/${encodeURIComponent(srvId)}/enabled`,
      { method: 'POST', body: JSON.stringify({ enabled }) }
    ),

  connectMcpServer: (accountId: string, srvId: string) =>
    requestJson<Record<string, unknown>>(
      `/api/accounts/${encodeURIComponent(accountId)}/mcp/servers/${encodeURIComponent(srvId)}/connect`,
      { method: 'POST' }
    ),

  deleteMcpServer: (accountId: string, srvId: string) =>
    requestJson<{ deleted: boolean }>(
      `/api/accounts/${encodeURIComponent(accountId)}/mcp/servers/${encodeURIComponent(srvId)}`,
      { method: 'DELETE' }
    ),

  listMcpTools: (accountId: string) =>
    requestJson<{ tools: Array<Record<string, unknown>> }>(
      `/api/accounts/${encodeURIComponent(accountId)}/mcp/tools`
    ),

  listMcpLogs: (accountId: string) =>
    requestJson<{ logs: Array<Record<string, unknown>> }>(
      `/api/accounts/${encodeURIComponent(accountId)}/mcp/logs`
    ),
};

export type AiConnectionStatusDto =
  | 'NOT_CONFIGURED'
  | 'CONFIGURED'
  | 'VALIDATING'
  | 'CONNECTED'
  | 'RATE_LIMITED'
  | 'QUOTA_EXHAUSTED'
  | 'INVALID_KEY'
  | 'UNAVAILABLE'
  | 'DISABLED'
  | 'ERROR';

export interface AiCatalogModelDto {
  id: string;
  label: string;
  tier: 'free' | 'paid' | 'trial' | 'local' | 'unknown';
  capabilities: string[];
  contextWindow: number | null;
  inputPricePer1mUsd: number | null;
  outputPricePer1mUsd: number | null;
  latencyClass: string;
  qualityRank: number;
  notes?: string;
}

export interface AiCatalogProviderDto {
  id: string;
  name: string;
  category: 'general' | 'aggregator' | 'serverless' | 'local' | 'custom';
  adapter: 'gemini' | 'openai_compat' | 'cohere' | 'cloudflare_ai' | 'ollama';
  websiteUrl: string;
  docsUrl: string;
  apiKeyGuideUrl: string;
  defaultBaseUrl: string;
  authType: string;
  defaultAuthHeader: string;
  requiresApiKey: boolean;
  requiresAccountId?: boolean;
  freeTierStatus: 'free_tier' | 'trial_credit' | 'paid_only' | 'local_free' | 'unknown';
  paidTierStatus: string;
  rateLimitNote: string;
  pricingNote: string;
  lastVerifiedDate: string;
  integrationStatus: string;
  summaryId: string;
  summaryEn: string;
  keyHintId: string;
  keyHintEn: string;
  models: AiCatalogModelDto[];
  isLocalOnly?: boolean;
}

export interface AiFeatureDefDto {
  key: string;
  labelId: string;
  labelEn: string;
  descriptionId: string;
  descriptionEn: string;
  requiredCapability: string;
  preferLatency: boolean;
  defaultEnabled: boolean;
  draftOnly: true;
}

export interface AiProviderDto {
  id: string;
  accountId: string;
  catalogId: string;
  displayName: string;
  adapter: string;
  baseUrl: string;
  authHeader: string;
  defaultModel: string;
  customModels: string[];
  hasApiKey: boolean;
  keyMasked: string | null;
  enabled: boolean;
  priority: number;
  tierOverride: 'free' | 'paid' | 'trial' | 'local' | 'unknown' | null;
  allowLocal: boolean;
  status: AiConnectionStatusDto;
  lastTestedAt: number | null;
  lastError: string | null;
  lastLatencyMs: number | null;
  consecutiveFailures: number;
  circuitOpenUntil: number | null;
  rateLimitRemaining: string | null;
  rateLimitResetAt: string | null;
}

export interface AiAccountSettingsDto {
  routingMode: 'FREE_ONLY' | 'FREE_FIRST' | 'BALANCED' | 'BEST_QUALITY' | 'LOWEST_LATENCY' | 'LOWEST_COST' | 'MANUAL';
  allowPaidProvider: boolean;
  autoPaidFallback: boolean;
  requireUserApprovalForPaid: boolean;
  defaultProviderId: string | null;
  dailyRequestLimit: number;
  monthlySpendingLimitUsd: number;
  emergencyDisableAi: boolean;
  sharedApiKeyEnabled: boolean;
  mode: 'PERSONAL' | 'SAFE_SHARING';
  privacyExcludePrivateChats: boolean;
  privacyRedactPii: boolean;
  privacyRequireConsent: boolean;
  featureRoutes: Record<
    string,
    {
      enabled: boolean;
      providerId?: string;
      modelId?: string;
      fallbackProviderId?: string;
      fallbackModelId?: string;
      dailyLimit?: number;
      monthlySpendLimitUsd?: number;
      priority?: number;
    }
  >;
}

export interface AiCompatibleModelOptionDto {
  providerId: string;
  providerName: string;
  adapter: string;
  modelId: string;
  modelLabel: string;
  tier: 'free' | 'paid' | 'trial' | 'local' | 'unknown';
  capabilities: string[];
  enabled: boolean;
  configured: boolean;
}

export interface AiPermissionRequestDto {
  id: string;
  accountId: string;
  senderJid: string;
  senderDigits: string;
  chatId: string;
  requestText: string;
  scope: 'ai_chat' | 'ai_media' | 'ai_tools';
  status: 'pending' | 'approved' | 'denied' | 'revoked';
  decidedBy: string | null;
  decidedAt: number | null;
  expiresAt: number | null;
  createdAt: number;
}

export interface AiPermissionStateDto {
  allowList: string[];
  denyList: string[];
  requests: AiPermissionRequestDto[];
  boundaryNote: string;
}

export interface AiUsageSummaryDto {
  dailyRequests: number;
  monthlyRequests: number;
  totalRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  tokensEstimatedAny: boolean;
  monthlyEstimatedCostUsd: number;
  costHasUnknownEntries: boolean;
  failedRequests: number;
  rateLimitEvents: number;
  byProvider: Array<{ providerId: string; requests: number; inputTokens: number; outputTokens: number; failures: number }>;
}

export interface AiUsageLogDto {
  id: string;
  providerId: string;
  model: string;
  feature: string;
  status: string;
  inputTokens: number | null;
  outputTokens: number | null;
  tokensEstimated: boolean;
  estimatedCostUsd: number | null;
  latencyMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: number;
}

export interface AiAuditLogDto {
  id: string;
  action: string;
  providerId: string | null;
  detail: string;
  createdAt: number;
}

export interface AiOverviewDto {
  accountId: string;
  status: AiConnectionStatusDto;
  connectedCount: number;
  configuredCount: number;
  envGeminiPresent: boolean;
  envGeminiScopeNote: string;
  providers: AiProviderDto[];
  settings: AiAccountSettingsDto;
  catalog: AiCatalogProviderDto[];
  features: AiFeatureDefDto[];
  compatibleModelsByFeature?: Record<string, AiCompatibleModelOptionDto[]>;
  specializedAdaptersReady?: boolean;
  usageSummary: AiUsageSummaryDto;
  recentErrors: AiUsageLogDto[];
  auditLogs: AiAuditLogDto[];
  sharingNotice: string;
}

export interface AiProviderTestResultDto {
  ok: boolean;
  providerId: string;
  model: string;
  status: AiConnectionStatusDto;
  latencyMs: number;
  httpStatus?: number;
  rateLimitRemaining?: string | null;
  rateLimitResetAt?: string | null;
  sampleReply?: string;
  error?: string;
  checkedAt: number;
}

export interface AiGenerateResultDto {
  ok: boolean;
  text: string | null;
  providerId: string | null;
  model: string | null;
  tier: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  tokensEstimated: boolean;
  estimatedCostUsd: number | null;
  attemptedProviders: Array<{ providerId: string; model: string; status: string; error?: string }>;
  error?: string;
  code?: string;
  draftOnly: true;
}

export type AiMediaKindDto = 'image' | 'audio' | 'video' | 'document';

export interface AiMediaItemDto {
  id: string;
  accountId: string;
  kind: AiMediaKindDto;
  fileName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  source: 'ai_image_gen' | 'ai_image_edit' | 'ai_tts' | 'ai_doc_gen' | 'ai_upload';
  providerId: string | null;
  model: string | null;
  promptSummary: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface AiCapabilityMatrixRowDto {
  providerId: string;
  text: string;
  imageInput: string;
  imageGeneration: string;
  imageEditing: string;
  audioInput: string;
  stt: string;
  tts: string;
  documentAnalysis: string;
  documentGeneration: string;
  embedding: string;
  rerank: string;
  streaming: string;
  notes: string;
}

export interface AiImageResultDto {
  ok: boolean;
  capability: 'image_generation' | 'image_editing';
  providerId: string | null;
  model: string | null;
  tier: string;
  mimeType: string | null;
  imageBase64: string | null;
  mediaItem: AiMediaItemDto | null;
  latencyMs: number;
  error?: string;
  code?: string;
  verificationStatus: string;
  draftOnly: true;
  requiresExplicitSendApproval: true;
}

export interface AiGeneratedDocResultDto {
  ok: boolean;
  format: 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'csv' | 'md' | 'txt';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  validated: boolean;
  validationDetail: string;
  mediaItem: AiMediaItemDto | null;
  draftOnly: true;
  requiresExplicitSendApproval: true;
}

export interface PluginManifestDto {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  requiredDependencies: string[];
  optionalDependencies: string[];
  permissions: string[];
  capabilities: string[];
  supportedRuntime: string[];
  minWaAgentVersion: string;
  integritySha256: string;
  enabled: boolean;
  missingDependencies: string[];
  health: 'healthy' | 'degraded' | 'error';
  invocationCount: number;
  errorCount: number;
  lastError: string | null;
}
