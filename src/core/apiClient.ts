export type ReadReceiptPolicy = 'never' | 'manual' | 'auto_commands' | 'auto_all';

export type ConnectionState =
  | 'STOPPED'
  | 'INITIALIZING'
  | 'AWAITING_QR'
  | 'AWAITING_PAIRING_CODE'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'DISCONNECTED'
  | 'LOGGED_OUT'
  | 'CRASH_LOCKED';

export interface AccountConfigDto {
  botName: string;
  ownerName: string;
  ownerNumber: string;
  prefix: string;
  mode: 'private' | 'public';
  aiName: string;
  aiGroupMode: 'off' | 'private' | 'group';
  stickerPack: string;
  stickerAuthor: string;
  autoSaveViewOnce: boolean;
  antiDeleteMode: 'off' | 'private' | 'chat';
  antiEditEnabled: boolean;
  autoReadStatus: boolean;
  autoLikeStatus: boolean;
  antiCallEnabled: boolean;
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
  saveEmojis: string[];
  maxMediaCacheMb: number;
}

export interface AccountRuntimeDto {
  accountId: string;
  label: string;
  phoneNumber: string | null;
  state: ConnectionState;
  connectedJid: string | null;
  qrDataUrl: string | null;
  qrRaw: string | null;
  pairingCode: string | null;
  lastError: string | null;
  reconnectAttempts: number;
  crashLoopLocked: boolean;
  startedAt: number | null;
  connectedAt: number | null;
  uptimeSeconds: number;
  messagesReceived: number;
  messagesSent: number;
  commandsExecuted: number;
  receiptsSent: number;
  readReceiptPolicy: ReadReceiptPolicy;
  hasAuthState: boolean;
  hasCustomGeminiKey: boolean;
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

export interface ConversationSummaryDto {
  accountId: string;
  chatId: string;
  chatType: 'PRIVATE' | 'GROUP' | 'UNSAVED' | 'BROADCAST';
  displayName: string;
  lastMessageText: string;
  lastMessageKind: string;
  lastMessageFromMe: boolean;
  lastMessageAt: number;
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
  fromMe: boolean;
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

export interface RealPluginSummaryDto {
  id: string;
  name: string;
  description: string;
  category: string;
  enabled: boolean;
  requires: string[];
  missingDeps: string[];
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

// Held in memory only (never stored in localStorage)
let sessionApiToken = '';

export function setSessionApiToken(token: string): void {
  sessionApiToken = token.trim();
}

export function getSessionApiToken(): string {
  return sessionApiToken;
}

export function withApiTokenQuery(url: string): string {
  if (!sessionApiToken) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}token=${encodeURIComponent(sessionApiToken)}`;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (sessionApiToken) {
    headers.Authorization = `Bearer ${sessionApiToken}`;
  }
  const res = await fetch(url, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export const vortexApi = {
  health: () =>
    requestJson<{
      ok: boolean;
      service: string;
      node: string;
      authRequired: boolean;
      geminiConfigured: boolean;
      binaries: { ffmpeg: boolean; ffprobe: boolean; magick: boolean; ytDlp: boolean };
      db: { accounts: number; conversations: number; messages: number; mediaItems: number; sizeBytes: number };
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

  startAccount: (accountId: string, resetCrashLock = false) =>
    requestJson<{ runtime: AccountRuntimeDto }>(`/api/accounts/${encodeURIComponent(accountId)}/start`, {
      method: 'POST',
      body: JSON.stringify({ resetCrashLock }),
    }),

  stopAccount: (accountId: string) =>
    requestJson<{ runtime: AccountRuntimeDto }>(`/api/accounts/${encodeURIComponent(accountId)}/stop`, {
      method: 'POST',
    }),

  restartAccount: (accountId: string) =>
    requestJson<{ runtime: AccountRuntimeDto }>(`/api/accounts/${encodeURIComponent(accountId)}/restart`, {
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

  listChats: (
    accountId: string,
    opts?: { search?: string; filter?: 'ALL' | 'PRIVATE' | 'GROUP' | 'UNREAD'; limit?: number; offset?: number }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.search) qs.set('search', opts.search);
    if (opts?.filter) qs.set('filter', opts.filter);
    if (opts?.limit) qs.set('limit', String(opts.limit));
    if (opts?.offset) qs.set('offset', String(opts.offset));
    return requestJson<{
      accountId: string;
      total: number;
      items: ConversationSummaryDto[];
      readReceiptStatus: StudioReadReceiptStatusDto;
    }>(`/api/accounts/${encodeURIComponent(accountId)}/chats?${qs.toString()}`);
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
};
