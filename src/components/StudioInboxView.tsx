import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  Check,
  CheckCheck,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Inbox,
  Loader2,
  Lock,
  RotateCw,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type { ExperienceMode, Language } from '../core/designTokens';
import {
  vortexApi,
  type AccountWithRuntimeDto,
  type ConversationCountsDto,
  type ConversationSummaryDto,
  type StoredMessageDto,
  type StudioReadReceiptStatusDto,
} from '../core/apiClient';
import { GlassCard } from './LiquidGlass';
import { ContactAvatar } from './ContactAvatar';

const CHAT_PAGE_SIZE = 40;
const MSG_PAGE_SIZE = 50;
const MSG_INITIAL_WINDOW = 160;
const BOTTOM_THRESHOLD_PX = 96;
const LONG_MSG_CHAR_LIMIT = 800;
const LONG_MSG_LINE_LIMIT = 14;
const SAFE_URL_RE = /(https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"])/gi;

function formatMediaSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function classifyRenderableMedia(
  kind: StoredMessageDto['kind'],
  mimeType: string
): 'image' | 'video' | 'audio' | 'pdf' | 'document' {
  const mime = (mimeType || '').split(';')[0]?.trim().toLowerCase() ?? '';
  // Guard active web types so SVG/HTML never render inline as images
  if (mime === 'image/svg+xml' || mime === 'text/html' || mime === 'application/xhtml+xml') {
    return 'document';
  }
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/pdf') return 'pdf';
  if (kind === 'IMAGE' || kind === 'STICKER') return 'image';
  if (kind === 'VIDEO' || kind === 'GIF') return 'video';
  if (kind === 'AUDIO' || kind === 'VOICE_NOTE') return 'audio';
  return 'document';
}

const StoredMediaPreview: React.FC<{
  url: string;
  kind: StoredMessageDto['kind'];
  mimeType: string;
  sizeBytes: number;
  fileName: string;
  isId: boolean;
}> = ({ url, kind, mimeType, sizeBytes, fileName, isId }) => {
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const renderKind = classifyRenderableMedia(kind, mimeType);
  const streamUrl = attempt > 0 ? `${url}?retry=${attempt}` : url;
  const sizeLabel = formatMediaSize(sizeBytes);
  const metaParts = [mimeType.split(';')[0]?.trim(), sizeLabel].filter(Boolean).join(' · ');

  useEffect(() => {
    setFailed(false);
    setLoading(renderKind === 'image' || renderKind === 'video' || renderKind === 'audio');
  }, [streamUrl, renderKind]);

  const handleRetry = () => {
    setFailed(false);
    setAttempt((n) => n + 1);
  };

  if (failed) {
    return (
      <div className="rounded-xl bg-black/5 border border-current/15 px-3 py-2 text-xs space-y-1.5">
        <div className="flex items-center gap-1.5 font-medium">
          <FileText className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{fileName}</span>
        </div>
        <p className="text-[11px] opacity-75">
          {isId ? 'Gagal memuat pratinjau media.' : 'Failed to load media preview.'}
          {metaParts ? ` (${metaParts})` : ''}
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex items-center gap-1 text-[11px] font-semibold underline cursor-pointer"
          >
            <RotateCw className="h-3 w-3" />
            <span>{isId ? 'Coba lagi' : 'Retry'}</span>
          </button>
          <a
            href={url}
            download={fileName}
            className="inline-flex items-center gap-1 text-[11px] font-semibold underline"
          >
            <Download className="h-3 w-3" />
            <span>{isId ? 'Unduh' : 'Download'}</span>
          </a>
        </div>
      </div>
    );
  }

  if (renderKind === 'image') {
    return (
      <div className="space-y-1">
        {loading && (
          <span className="inline-flex items-center gap-1.5 text-[11px] opacity-65">
            <Loader2 className="h-3 w-3 animate-spin" />
            <span>{isId ? 'Memuat gambar…' : 'Loading image…'}</span>
          </span>
        )}
        <img
          src={streamUrl}
          alt={fileName}
          loading="lazy"
          onLoad={() => setLoading(false)}
          onError={() => {
            setLoading(false);
            setFailed(true);
          }}
          className={`max-h-72 rounded-xl object-contain bg-black/5 ${loading ? 'hidden' : 'block'}`}
        />
        {!loading && metaParts && (
          <div className="flex items-center justify-between gap-2 text-[10px] opacity-70">
            <span className="truncate">{metaParts}</span>
            <a href={url} download={fileName} className="inline-flex items-center gap-1 underline shrink-0">
              <Download className="h-2.5 w-2.5" />
              <span>{isId ? 'Simpan' : 'Save'}</span>
            </a>
          </div>
        )}
      </div>
    );
  }

  if (renderKind === 'video') {
    return (
      <div className="space-y-1">
        <video
          src={streamUrl}
          controls
          preload="metadata"
          playsInline
          onLoadedMetadata={() => setLoading(false)}
          onCanPlay={() => setLoading(false)}
          onError={() => {
            setLoading(false);
            setFailed(true);
          }}
          className="max-h-72 max-w-full rounded-xl bg-black/10"
        />
        <div className="flex items-center justify-between gap-2 text-[10px] opacity-75">
          <span className="truncate">
            {loading ? (isId ? 'Menyiapkan video… ' : 'Buffering video… ') : ''}
            {metaParts || fileName}
          </span>
          <a href={url} download={fileName} className="inline-flex items-center gap-1 underline shrink-0">
            <Download className="h-2.5 w-2.5" />
            <span>{isId ? 'Unduh' : 'Download'}</span>
          </a>
        </div>
      </div>
    );
  }

  if (renderKind === 'audio') {
    return (
      <div className="space-y-1 min-w-[220px]">
        <audio
          src={streamUrl}
          controls
          preload="metadata"
          onLoadedMetadata={() => setLoading(false)}
          onCanPlay={() => setLoading(false)}
          onError={() => {
            setLoading(false);
            setFailed(true);
          }}
          className="max-w-full h-9"
        />
        <div className="flex items-center justify-between gap-2 text-[10px] opacity-75">
          <span className="truncate">
            {kind === 'VOICE_NOTE' ? (isId ? 'Pesan suara · ' : 'Voice note · ') : ''}
            {metaParts || fileName}
          </span>
          <a href={url} download={fileName} className="inline-flex items-center gap-1 underline shrink-0">
            <Download className="h-2.5 w-2.5" />
            <span>{isId ? 'Unduh' : 'Download'}</span>
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl bg-black/5 border border-current/15 px-3 py-2 text-xs space-y-1">
      <div className="flex items-center gap-2 min-w-0">
        <FileText className="h-4 w-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-medium truncate">{fileName}</p>
          {metaParts && <p className="text-[10px] opacity-75 truncate">{metaParts}</p>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] font-semibold">
        {renderKind === 'pdf' && (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 underline"
          >
            <ExternalLink className="h-3 w-3" />
            <span>{isId ? 'Buka PDF' : 'Open PDF'}</span>
          </a>
        )}
        <a href={url} download={fileName} className="inline-flex items-center gap-1 underline">
          <Download className="h-3 w-3" />
          <span>{isId ? 'Unduh' : 'Download'}</span>
        </a>
      </div>
    </div>
  );
};

function renderSafeLinkedText(text: string): React.ReactNode[] {
  const parts = text.split(SAFE_URL_RE);
  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      try {
        const parsed = new URL(part);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          return (
            <a
              key={`${idx}-${part.slice(0, 12)}`}
              href={parsed.toString()}
              target="_blank"
              rel="noopener noreferrer"
              className="underline break-all opacity-95 hover:opacity-100"
            >
              {part}
            </a>
          );
        }
      } catch {
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      }
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

const MessageTextBlock: React.FC<{ text: string; isId: boolean }> = ({ text, isId }) => {
  const [expanded, setExpanded] = useState(false);
  const lines = text.split('\n');
  const codePoints = Array.from(text);
  const isLong = codePoints.length > LONG_MSG_CHAR_LIMIT || lines.length > LONG_MSG_LINE_LIMIT;
  const previewLines = lines.slice(0, LONG_MSG_LINE_LIMIT).join('\n');
  const previewCodePoints = Array.from(previewLines);
  const displayText =
    isLong && !expanded
      ? `${previewCodePoints.slice(0, LONG_MSG_CHAR_LIMIT).join('')}…`
      : text;

  return (
    <div className="space-y-1">
      <p className="whitespace-pre-wrap [overflow-wrap:anywhere] break-words leading-relaxed">
        {renderSafeLinkedText(displayText)}
      </p>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="text-[11px] font-semibold underline opacity-85 hover:opacity-100 cursor-pointer"
        >
          {expanded
            ? isId
              ? 'Ringkas pesan'
              : 'Show less'
            : isId
              ? `Baca selengkapnya (${codePoints.length.toLocaleString('id-ID')} karakter)`
              : `Read full message (${codePoints.length.toLocaleString('en-US')} chars)`}
        </button>
      )}
    </div>
  );
};

interface StudioInboxViewProps {
  language: Language;
  experienceMode?: ExperienceMode;
  accounts: AccountWithRuntimeDto[];
  selectedAccountId: string | null;
  onSelectAccount: (accountId: string) => void;
  liveMessageTick: number;
  initialChatId?: string | null;
  onConsumeInitialChat?: () => void;
}

type InboxFilter = 'ALL' | 'UNREPLIED' | 'UNREAD' | 'PRIVATE' | 'GROUP';
type InboxSort = 'recent' | 'unread' | 'unreplied' | 'priority' | 'name';

function formatClock(ts: number): string {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function formatDayLabel(ts: number, isId: boolean): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  if (sameDay(d, now)) return isId ? 'Hari ini' : 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, yesterday)) return isId ? 'Kemarin' : 'Yesterday';
  return d.toLocaleDateString(isId ? 'id-ID' : 'en-US', {
    day: 'numeric',
    month: 'short',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

function formatListTime(ts: number, isId: boolean): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return formatClock(ts);
  }
  return formatDayLabel(ts, isId);
}

function getChatTitle(chat: ConversationSummaryDto): string {
  if (chat.displayLabel && chat.displayLabel.trim()) return chat.displayLabel;
  if (chat.displayName && !chat.displayName.includes('@')) return chat.displayName;
  if (chat.phoneNumber) return chat.phoneNumber;
  return chat.chatType === 'GROUP' ? 'Grup WhatsApp' : 'Kontak WhatsApp';
}

function getChatSubtitle(chat: ConversationSummaryDto, isId: boolean): string | null {
  if (chat.chatType === 'GROUP') return isId ? 'Grup WhatsApp' : 'WhatsApp Group';
  if (chat.isSavedContact) return null;
  if (!chat.profileName) return isId ? 'Belum disimpan' : 'Unsaved';
  return isId ? 'Belum disimpan · Profil WA' : 'Unsaved · WA Profile';
}

function mergeDedupeMessages(older: StoredMessageDto[], current: StoredMessageDto[]): StoredMessageDto[] {
  const byKey = new Map<string, StoredMessageDto>();
  for (const m of [...older, ...current]) {
    byKey.set(m.id, m);
  }
  return Array.from(byKey.values()).sort((a, b) => a.timestampMs - b.timestampMs);
}

export function StudioInboxView({
  language,
  experienceMode = 'BEGINNER',
  accounts,
  selectedAccountId,
  onSelectAccount,
  liveMessageTick,
  initialChatId = null,
  onConsumeInitialChat,
}: StudioInboxViewProps) {
  const isId = language === 'id';
  const [filter, setFilter] = useState<InboxFilter>('ALL');
  const [sortBy, setSortBy] = useState<InboxSort>('recent');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [chats, setChats] = useState<ConversationSummaryDto[]>([]);
  const [chatsTotal, setChatsTotal] = useState(0);
  const [counts, setCounts] = useState<ConversationCountsDto>({
    all: 0,
    private: 0,
    group: 0,
    unread: 0,
    unreplied: 0,
  });
  const [loadingChats, setLoadingChats] = useState(false);
  const [loadingMoreChats, setLoadingMoreChats] = useState(false);

  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [activeChatSnapshot, setActiveChatSnapshot] = useState<ConversationSummaryDto | null>(null);
  const [messages, setMessages] = useState<StoredMessageDto[]>([]);
  const [messagesTotal, setMessagesTotal] = useState(0);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [msgRenderLimit, setMsgRenderLimit] = useState(MSG_INITIAL_WINDOW);

  const [receiptStatus, setReceiptStatus] = useState<StudioReadReceiptStatusDto | null>(null);
  const [composer, setComposer] = useState('');
  const [sending, setSending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const [newIncomingWhileUp, setNewIncomingWhileUp] = useState(0);

  const scrollBoxRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const pendingScrollActionRef = useRef<
    | { type: 'bottom' }
    | { type: 'preserve'; prevScrollHeight: number; prevScrollTop: number }
    | null
  >(null);
  const prevLastMsgIdRef = useRef<string | null>(null);
  const prevActiveChatRef = useRef<string | null>(null);
  const activeAccount = accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null;
  const isConnected = activeAccount?.runtime.state === 'CONNECTED';

  // Debounce search query (300ms)
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  // Honor initialChatId navigation (e.g., from Contacts Grid)
  useEffect(() => {
    if (initialChatId && activeAccount) {
      setActiveChatId(initialChatId);
      setConfirmDelete(false);
      onConsumeInitialChat?.();
    }
  }, [initialChatId, activeAccount, onConsumeInitialChat]);

  const loadChats = useCallback(
    async (opts?: { append?: boolean; currentLen?: number }) => {
      if (!activeAccount) {
        setChats([]);
        setChatsTotal(0);
        setCounts({ all: 0, private: 0, group: 0, unread: 0, unreplied: 0 });
        return;
      }
      const append = Boolean(opts?.append);
      const offset = append ? opts?.currentLen ?? 0 : 0;
      if (append) setLoadingMoreChats(true);
      else setLoadingChats(true);
      try {
        const res = await vortexApi.listChats(activeAccount.id, {
          filter,
          sort: sortBy,
          search: debouncedSearch || undefined,
          limit: CHAT_PAGE_SIZE,
          offset,
        });
        setChats((prev) => {
          if (!append) return res.items;
          const byId = new Map<string, ConversationSummaryDto>();
          for (const c of [...prev, ...res.items]) byId.set(c.chatId, c);
          return Array.from(byId.values());
        });
        setChatsTotal(res.total);
        if (res.counts) setCounts(res.counts);
        setReceiptStatus(res.readReceiptStatus);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : isId ? 'Gagal memuat daftar percakapan.' : 'Failed loading conversations.');
      } finally {
        setLoadingChats(false);
        setLoadingMoreChats(false);
      }
    },
    [activeAccount, debouncedSearch, filter, isId, sortBy]
  );

  // Load chats when filter/search/account changes or live event arrives
  useEffect(() => {
    void loadChats({ append: false });
  }, [loadChats, liveMessageTick]);

  // Keep active chat snapshot updated even if filter hides it momentarily
  useEffect(() => {
    if (!activeChatId) {
      setActiveChatSnapshot(null);
      return;
    }
    const found = chats.find((c) => c.chatId === activeChatId);
    if (found) setActiveChatSnapshot(found);
  }, [activeChatId, chats]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = scrollBoxRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    isNearBottomRef.current = true;
    setShowJumpBottom(false);
    setNewIncomingWhileUp(0);
  }, []);

  const loadLatestMessages = useCallback(
    async (chatId: string, isInitialOpen: boolean) => {
      if (!activeAccount) return;
      if (isInitialOpen) {
        setLoadingMessages(true);
        setNewIncomingWhileUp(0);
        setShowJumpBottom(false);
      }
      try {
        // markViewed=true only updates local viewed_in_inbox_at — NEVER sends WhatsApp read receipts
        const res = await vortexApi.listMessages(activeAccount.id, chatId, true, MSG_PAGE_SIZE, 0);
        setReceiptStatus(res.readReceiptStatus);
        setMessagesTotal(res.total);

        if (isInitialOpen) {
          pendingScrollActionRef.current = { type: 'bottom' };
          setMessages(res.items);
          prevLastMsgIdRef.current = res.items[res.items.length - 1]?.id ?? null;
        } else {
          setMessages((prev) => {
            const merged = mergeDedupeMessages(prev, res.items);
            const nextLast = merged[merged.length - 1]?.id ?? null;
            const prevLast = prevLastMsgIdRef.current;
            if (nextLast && nextLast !== prevLast) {
              prevLastMsgIdRef.current = nextLast;
              if (isNearBottomRef.current) {
                pendingScrollActionRef.current = { type: 'bottom' };
              } else {
                const newCount = res.items.filter(
                  (m) => !prev.some((p) => p.id === m.id) && !m.fromMe
                ).length;
                if (newCount > 0) {
                  setNewIncomingWhileUp((c) => c + newCount);
                }
                setShowJumpBottom(true);
              }
            }
            return merged;
          });
        }
        if (res.markedViewedCount > 0) {
          void loadChats({ append: false });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : isId ? 'Gagal memuat pesan.' : 'Failed loading messages.');
      } finally {
        if (isInitialOpen) setLoadingMessages(false);
      }
    },
    [activeAccount, isId, loadChats]
  );

  // Open or switch chat -> ALWAYS start at newest message
  useEffect(() => {
    if (!activeAccount || !activeChatId) {
      setMessages([]);
      setMessagesTotal(0);
      prevActiveChatRef.current = null;
      prevLastMsgIdRef.current = null;
      return;
    }
    const switched = prevActiveChatRef.current !== activeChatId;
    if (switched) {
      setMsgRenderLimit(MSG_INITIAL_WINDOW);
    }
    prevActiveChatRef.current = activeChatId;
    void loadLatestMessages(activeChatId, switched);
  }, [activeAccount, activeChatId, liveMessageTick, loadLatestMessages]);

  const loadOlderMessages = useCallback(async () => {
    if (!activeAccount || !activeChatId || loadingOlder) return;
    if (messages.length >= messagesTotal) return;
    const el = scrollBoxRef.current;
    if (!el) return;
    setLoadingOlder(true);
    const prevScrollHeight = el.scrollHeight;
    const prevScrollTop = el.scrollTop;
    try {
      const res = await vortexApi.listMessages(
        activeAccount.id,
        activeChatId,
        false,
        MSG_PAGE_SIZE,
        messages.length
      );
      setMessagesTotal(res.total);
      if (res.items.length > 0) {
        pendingScrollActionRef.current = {
          type: 'preserve',
          prevScrollHeight,
          prevScrollTop,
        };
        setMessages((prev) => mergeDedupeMessages(res.items, prev));
        setMsgRenderLimit((limit) => limit + res.items.length);
      }
    } catch {
      // ignore transient pagination error
    } finally {
      setLoadingOlder(false);
    }
  }, [activeAccount, activeChatId, loadingOlder, messages.length, messagesTotal]);

  // Apply scroll actions synchronously after DOM updates
  useLayoutEffect(() => {
    const action = pendingScrollActionRef.current;
    const el = scrollBoxRef.current;
    if (!action || !el) return;
    pendingScrollActionRef.current = null;

    if (action.type === 'bottom') {
      el.scrollTop = el.scrollHeight;
      isNearBottomRef.current = true;
      setShowJumpBottom(false);
      setNewIncomingWhileUp(0);
    } else if (action.type === 'preserve') {
      const delta = el.scrollHeight - action.prevScrollHeight;
      el.scrollTop = action.prevScrollTop + Math.max(0, delta);
    }
  }, [messages, msgRenderLimit]);

  const handleScroll = () => {
    const el = scrollBoxRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distFromBottom <= BOTTOM_THRESHOLD_PX;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) {
      setShowJumpBottom(false);
      setNewIncomingWhileUp(0);
    } else if (distFromBottom > 240) {
      setShowJumpBottom(true);
    }

    // Trigger older message load when near the top
    if (el.scrollTop < 72 && messages.length < messagesTotal && !loadingOlder && !loadingMessages) {
      void loadOlderMessages();
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAccount || !activeChatId || !composer.trim() || sending) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const res = await vortexApi.sendMessage(activeAccount.id, activeChatId, composer.trim());
      setComposer('');
      pendingScrollActionRef.current = { type: 'bottom' };
      setMessages((prev) => mergeDedupeMessages(prev, [res.message]));
      prevLastMsgIdRef.current = res.message.id;
      void loadChats({ append: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : isId ? 'Gagal mengirim pesan.' : 'Send failed.');
    } finally {
      setSending(false);
    }
  };

  const handleDeleteChat = async () => {
    if (!activeAccount || !activeChatId) return;
    try {
      await vortexApi.deleteChat(activeAccount.id, activeChatId);
      setConfirmDelete(false);
      setActiveChatId(null);
      setActiveChatSnapshot(null);
      setMessages([]);
      await loadChats({ append: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : isId ? 'Gagal menghapus riwayat.' : 'Delete failed.');
    }
  };

  if (!activeAccount) {
    return (
      <GlassCard className="p-10 text-center space-y-2">
        <Inbox className="h-8 w-8 mx-auto text-[var(--md-on-surface-muted)]" />
        <p className="text-base font-semibold text-[var(--md-on-surface)]">
          {isId ? 'Studio Inbox belum memiliki akun WhatsApp' : 'No WhatsApp accounts in Studio Inbox'}
        </p>
        <p className="text-sm text-[var(--md-on-surface-muted)] max-w-md mx-auto">
          {isId
            ? 'Tambahkan dan tautkan akun WhatsApp di menu Multi-Akun atau Pairing & Sesi. Tidak ada percakapan contoh atau data palsu yang ditampilkan.'
            : 'Add and pair a WhatsApp account in Multi-Account or Pairing first. No mock or sample chats are displayed.'}
        </p>
      </GlassCard>
    );
  }

  const activeChat = activeChatSnapshot;
  const filterTabs: Array<{ id: InboxFilter; label: string; count: number }> = [
    { id: 'ALL', label: isId ? 'Semua' : 'All', count: counts.all },
    { id: 'UNREPLIED', label: isId ? 'Belum Dibalas' : 'Unreplied', count: counts.unreplied },
    { id: 'UNREAD', label: isId ? 'Belum Dibaca' : 'Unread', count: counts.unread },
    { id: 'PRIVATE', label: isId ? 'Pribadi' : 'Private', count: counts.private },
    { id: 'GROUP', label: isId ? 'Grup' : 'Groups', count: counts.group },
  ];

  const hasOlderMessages = messages.length < messagesTotal;

  return (
    <div className="space-y-4">
      {/* Privacy & Account Strip */}
      <GlassCard className="px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-xs text-[var(--md-on-surface-variant)]">
          <Lock className="h-4 w-4 text-[var(--lg-success-text)] shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Kebijakan Tanda Terima Baca:' : 'Read Receipt Policy:'}{' '}
              <span className="font-mono uppercase">{receiptStatus?.policy ?? activeAccount.config.readReceiptPolicy}</span>
            </span>
            <span className="block text-[11px] text-[var(--md-on-surface-muted)]">
              {isId
                ? 'Membuka chat di Studio Inbox hanya mengubah status lokal dan tidak mengirim centang biru ke WhatsApp. Status "Belum Dibalas" terpisah dari status baca.'
                : 'Opening a chat here only updates local state and never sends blue ticks. "Unreplied" is tracked separately from read status.'}
            </span>
          </div>
        </div>

        <select
          value={activeAccount.id}
          onChange={(e) => {
            onSelectAccount(e.target.value);
            setActiveChatId(null);
            setActiveChatSnapshot(null);
            setMessages([]);
          }}
          aria-label={isId ? 'Pilih akun WhatsApp' : 'Select WhatsApp account'}
          className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs font-medium text-[var(--md-on-surface)]"
        >
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label} · {a.runtime.state}
            </option>
          ))}
        </select>
      </GlassCard>

      {error && (
        <div className="px-4 py-2.5 rounded-xl bg-[color-mix(in_srgb,var(--lg-error)_10%,transparent)] border border-[color-mix(in_srgb,var(--lg-error)_24%,transparent)] text-xs text-[var(--lg-error-text)] flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={() => setError(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {notice && (
        <div className="px-4 py-2.5 rounded-xl bg-[color-mix(in_srgb,var(--lg-success)_10%,transparent)] border border-[color-mix(in_srgb,var(--lg-success)_24%,transparent)] text-xs text-[var(--lg-success-text)]">
          {notice}
        </div>
      )}

      {/* Split Pane WhatsApp Web-style Inbox */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:h-[calc(100vh-230px)] lg:min-h-[540px]">
        {/* Left Conversation List */}
        <GlassCard
          className={`lg:col-span-4 flex flex-col overflow-hidden min-h-0 ${
            activeChat ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="p-3 border-b border-[var(--md-outline-variant)] space-y-2.5 shrink-0">
            <div className="relative">
              <Search className="h-4 w-4 text-[var(--md-on-surface-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={isId ? 'Cari nama, nomor, grup, atau isi pesan…' : 'Search name, number, group, or message…'}
                className="w-full h-9 pl-9 pr-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--md-on-surface-muted)]">
                {isId ? 'Urutkan:' : 'Sort:'}
              </span>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as InboxSort)}
                aria-label={isId ? 'Urutkan percakapan' : 'Sort conversations'}
                className="h-7 px-2 rounded-lg bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-[11px] font-medium text-[var(--md-on-surface)]"
              >
                <option value="recent">{isId ? 'Aktivitas terbaru' : 'Latest activity'}</option>
                <option value="priority">{isId ? 'Prioritas (Belum dibaca & dibalas)' : 'Priority'}</option>
                <option value="unreplied">{isId ? 'Belum dibalas dulu' : 'Unreplied first'}</option>
                <option value="unread">{isId ? 'Belum dibaca dulu' : 'Unread first'}</option>
                <option value="name">{isId ? 'Nama kontak (A–Z)' : 'Contact name (A–Z)'}</option>
              </select>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {filterTabs.map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                        : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className={`tabular-nums text-[10px] ${active ? 'opacity-90' : 'text-[var(--md-on-surface-muted)]'}`}>
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto min-h-[280px] divide-y divide-[var(--md-outline-variant)]">
            {loadingChats && chats.length === 0 ? (
              <div className="p-8 text-center text-xs text-[var(--md-on-surface-muted)] flex items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{isId ? 'Memuat percakapan…' : 'Loading conversations…'}</span>
              </div>
            ) : chats.length === 0 ? (
              <div className="p-8 text-center text-xs text-[var(--md-on-surface-muted)] space-y-1">
                <p className="font-medium text-[var(--md-on-surface)]">
                  {debouncedSearch
                    ? isId
                      ? 'Tidak ada hasil yang cocok'
                      : 'No matching conversations'
                    : filter === 'UNREPLIED'
                      ? isId
                        ? 'Semua pesan sudah dibalas'
                        : 'No unreplied conversations'
                      : isId
                        ? 'Belum ada percakapan tersimpan'
                        : 'No saved conversations yet'}
                </p>
                <p>
                  {isId
                    ? 'Pesan nyata yang disinkronkan dari WhatsApp akan muncul otomatis di sini.'
                    : 'Real messages synced from WhatsApp will appear here automatically.'}
                </p>
              </div>
            ) : (
              <>
                {chats.map((chat) => {
                  const selected = chat.chatId === activeChatId;
                  const title = getChatTitle(chat);
                  const subtitle = getChatSubtitle(chat, isId);
                  return (
                    <button
                      key={chat.chatId}
                      type="button"
                      onClick={() => {
                        setActiveChatId(chat.chatId);
                        setActiveChatSnapshot(chat);
                        setConfirmDelete(false);
                      }}
                      className={`w-full text-left px-3.5 py-3 flex items-start gap-3 transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[var(--md-secondary-container)]'
                          : 'hover:bg-[var(--md-surface-container-low)]'
                      }`}
                    >
                      <ContactAvatar
                        accountId={activeAccount.id}
                        jid={chat.chatId}
                        label={title}
                        isGroup={chat.chatType === 'GROUP'}
                        initialUrl={chat.avatarUrl ?? null}
                        initialStatus={chat.avatarStatus ?? 'unknown'}
                        size="md"
                        fetchIfConnected={isConnected}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-semibold text-[var(--md-on-surface)] truncate">
                            {title}
                          </span>
                          <span className="text-[10px] font-mono tabular-nums text-[var(--md-on-surface-muted)] shrink-0">
                            {formatListTime(chat.lastMessageAt, isId)}
                          </span>
                        </div>

                        {subtitle && (
                          <p className="text-[10px] text-[var(--md-on-surface-muted)] truncate mt-0.5">
                            {subtitle}
                          </p>
                        )}

                        <p className="text-xs text-[var(--md-on-surface-variant)] truncate mt-0.5">
                          {chat.lastMessageFromMe ? (isId ? 'Anda: ' : 'You: ') : ''}
                          {chat.lastMessageText || `[${chat.lastMessageKind}]`}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[10px]">
                          {chat.isUnreplied && (
                            <span className="font-semibold text-[var(--lg-warning-text)]">
                              {isId ? 'Belum dibalas' : 'Unreplied'}
                            </span>
                          )}
                          {chat.unreadInInboxCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-[var(--md-primary)] text-[var(--md-on-primary)] font-semibold tabular-nums">
                              {chat.unreadInInboxCount}
                            </span>
                          )}
                          {chat.isUnreplied && chat.unreadInInboxCount === 0 && (
                            <span className="text-[var(--md-on-surface-muted)]">
                              {isId ? 'Sudah dibuka' : 'Opened'}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
                {chats.length < chatsTotal && (
                  <div className="p-3 text-center">
                    <button
                      type="button"
                      disabled={loadingMoreChats}
                      onClick={() => void loadChats({ append: true, currentLen: chats.length })}
                      className="h-8 px-4 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs font-medium text-[var(--md-on-surface)] hover:bg-[var(--md-secondary-container)] cursor-pointer disabled:opacity-50"
                    >
                      {loadingMoreChats
                        ? isId
                          ? 'Memuat…'
                          : 'Loading…'
                        : isId
                          ? `Muat lainnya (${chatsTotal - chats.length})`
                          : `Load more (${chatsTotal - chats.length})`}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </GlassCard>

        {/* Right Conversation Room */}
        <GlassCard
          className={`lg:col-span-8 flex flex-col overflow-hidden min-h-0 relative ${
            !activeChat ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {!activeChat ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-2">
              <Database className="h-7 w-7 text-[var(--md-on-surface-muted)] opacity-60" />
              <p className="text-sm font-medium text-[var(--md-on-surface)]">
                {isId ? 'Pilih percakapan untuk mulai membaca' : 'Select a conversation to start reading'}
              </p>
              <p className="text-xs text-[var(--md-on-surface-muted)] max-w-sm">
                {isId
                  ? 'Saat ruang chat dibuka, tampilan otomatis langsung ke pesan terbaru dan pesan lama dimuat saat Anda menggulir ke atas.'
                  : 'Opening a chat jumps straight to the newest messages and lazily loads older history when you scroll up.'}
              </p>
            </div>
          ) : (
            <>
              {/* Chat Header */}
              <div className="px-4 py-3 border-b border-[var(--md-outline-variant)] flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveChatId(null);
                      setActiveChatSnapshot(null);
                    }}
                    aria-label={isId ? 'Kembali ke daftar chat' : 'Back to chat list'}
                    className="lg:hidden h-8 w-8 inline-flex items-center justify-center rounded-xl text-[var(--md-on-surface-variant)] hover:bg-[var(--md-surface-container-low)] cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                  <ContactAvatar
                    accountId={activeAccount.id}
                    jid={activeChat.chatId}
                    label={getChatTitle(activeChat)}
                    isGroup={activeChat.chatType === 'GROUP'}
                    initialUrl={activeChat.avatarUrl ?? null}
                    initialStatus={activeChat.avatarStatus ?? 'unknown'}
                    size="md"
                    fetchIfConnected={isConnected}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[var(--md-on-surface)] truncate">
                      {getChatTitle(activeChat)}
                    </p>
                    <p className="text-[11px] text-[var(--md-on-surface-muted)] truncate tabular-nums">
                      {activeChat.chatType === 'GROUP'
                        ? isId
                          ? `Grup · ${messagesTotal} pesan tersimpan`
                          : `Group · ${messagesTotal} saved messages`
                        : activeChat.isSavedContact
                          ? isId
                            ? `Kontak tersimpan · ${messagesTotal} pesan`
                            : `Saved contact · ${messagesTotal} messages`
                          : activeChat.profileName
                            ? isId
                              ? `Belum disimpan · Profil WhatsApp`
                              : `Unsaved · WhatsApp Profile`
                            : isId
                              ? 'Belum disimpan'
                              : 'Unsaved'}
                      {activeChat.isUnreplied ? (isId ? ' · Belum dibalas' : ' · Unreplied') : ''}
                    </p>
                    {experienceMode === 'TECHNICAL' && (
                      <p className="text-[10px] font-mono text-[var(--md-on-surface-muted)] truncate opacity-75">
                        {activeChat.chatId}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    title={
                      isId
                        ? 'Terkunci — WA AGENT mengunci kebijakan tanda terima baca ke NEVER'
                        : 'Locked — WA AGENT strictly locks readReceiptPolicy to NEVER'
                    }
                    className="h-8 px-3 rounded-xl bg-[var(--md-secondary-container)] text-[var(--md-primary)] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap select-none"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{isId ? 'Read Receipt: NEVER' : 'Receipts: NEVER'}</span>
                  </span>

                  {confirmDelete ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleDeleteChat}
                        className="h-8 px-2.5 rounded-xl bg-[var(--lg-error)] text-white text-xs font-semibold cursor-pointer"
                      >
                        {isId ? 'Hapus' : 'Delete'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="h-8 px-2 rounded-xl border border-[var(--md-outline-variant)] text-xs cursor-pointer"
                      >
                        {isId ? 'Batal' : 'Cancel'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="h-8 w-8 inline-flex items-center justify-center rounded-xl border border-[var(--md-outline-variant)] text-[var(--lg-error-text)] hover:bg-[color-mix(in_srgb,var(--lg-error)_8%,transparent)] cursor-pointer"
                      aria-label={isId ? 'Hapus riwayat chat lokal' : 'Delete local chat history'}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Chronological Message Stream (Old top -> New bottom) */}
              <div
                ref={scrollBoxRef}
                onScroll={handleScroll}
                className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5 min-h-[320px] max-h-[60vh] lg:max-h-none"
              >
                {hasOlderMessages && (
                  <div className="text-center pb-2">
                    <button
                      type="button"
                      disabled={loadingOlder}
                      onClick={() => void loadOlderMessages()}
                      className="h-7 px-3 rounded-lg bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-[11px] font-medium text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {loadingOlder && <Loader2 className="h-3 w-3 animate-spin" />}
                      <span>
                        {loadingOlder
                          ? isId
                            ? 'Memuat pesan lama…'
                            : 'Loading older messages…'
                          : isId
                            ? `Muat pesan sebelumnya (${messagesTotal - messages.length})`
                            : `Load older messages (${messagesTotal - messages.length})`}
                      </span>
                    </button>
                  </div>
                )}

                {loadingMessages && messages.length === 0 ? (
                  <div className="py-16 text-center text-xs text-[var(--md-on-surface-muted)] flex items-center justify-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>{isId ? 'Memuat pesan terbaru…' : 'Loading latest messages…'}</span>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="py-16 text-center text-xs text-[var(--md-on-surface-muted)]">
                    {isId ? 'Belum ada pesan pada percakapan ini.' : 'No messages in this conversation yet.'}
                  </div>
                ) : (() => {
                  const hiddenLoadedCount = Math.max(0, messages.length - msgRenderLimit);
                  const visibleMessages =
                    hiddenLoadedCount > 0 ? messages.slice(hiddenLoadedCount) : messages;
                  return (
                    <>
                      {hiddenLoadedCount > 0 && (
                        <div className="text-center pb-2">
                          <button
                            type="button"
                            onClick={() => {
                              const el = scrollBoxRef.current;
                              if (el) {
                                pendingScrollActionRef.current = {
                                  type: 'preserve',
                                  prevScrollHeight: el.scrollHeight,
                                  prevScrollTop: el.scrollTop,
                                };
                              }
                              setMsgRenderLimit((prev) => prev + MSG_INITIAL_WINDOW);
                            }}
                            className="h-7 px-3 rounded-lg bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-[11px] font-medium text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)] inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <span>
                              {isId
                                ? `Tampilkan pesan yang dimuat sebelumnya (+${hiddenLoadedCount})`
                                : `Show earlier loaded messages (+${hiddenLoadedCount})`}
                            </span>
                          </button>
                        </div>
                      )}
                      {visibleMessages.map((m, idx) => {
                        const prev = idx > 0 ? visibleMessages[idx - 1] : null;
                        const dayLabel = formatDayLabel(m.timestampMs, isId);
                        const showDay = !prev || formatDayLabel(prev.timestampMs, isId) !== dayLabel;
                    const senderLabel =
                      m.senderDisplayLabel ||
                      (m.fromMe ? (isId ? 'Anda' : 'You') : m.senderName && !m.senderName.includes('@') ? m.senderName : m.senderPhone || (isId ? 'Kontak WhatsApp' : 'WhatsApp Contact'));

                    return (
                      <React.Fragment key={m.id}>
                        {showDay && (
                          <div className="flex justify-center py-1">
                            <span className="text-[10px] font-medium text-[var(--md-on-surface-muted)] bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] rounded-lg px-2.5 py-0.5">
                              {dayLabel}
                            </span>
                          </div>
                        )}
                        <div className={`flex flex-col ${m.fromMe ? 'items-end' : 'items-start'}`}>
                          <div
                            className={`max-w-[85%] sm:max-w-[78%] rounded-2xl px-3.5 py-2.5 text-sm space-y-1.5 ${
                              m.fromMe
                                ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                                : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface)] border border-[var(--md-outline-variant)]'
                            }`}
                          >
                            {m.isGroup && !m.fromMe && (
                              <p className="text-[11px] font-semibold text-[var(--md-primary)]">
                                {senderLabel}
                                {m.senderIsSaved === false && !m.senderProfileName && (
                                  <span className="ml-1.5 text-[10px] font-normal text-[var(--md-on-surface-muted)]">
                                    ({isId ? 'Belum disimpan' : 'Unsaved'})
                                  </span>
                                )}
                              </p>
                            )}

                            {m.quoted && (
                              <div className="border-l-2 border-current/40 pl-2 py-0.5 text-[11px] opacity-85">
                                <span className="font-semibold block truncate">{m.quoted.senderName}</span>
                                <span className="line-clamp-2">{m.quoted.text || `[${m.quoted.kind}]`}</span>
                              </div>
                            )}

                            {m.media && m.media.available && (
                              <StoredMediaPreview
                                url={`/api/accounts/${encodeURIComponent(activeAccount.id)}/media/${encodeURIComponent(m.media.id)}`}
                                kind={m.kind}
                                mimeType={m.media.mimeType}
                                sizeBytes={m.media.sizeBytes}
                                fileName={m.media.fileName}
                                isId={isId}
                              />
                            )}

                            {m.media && !m.media.available && (
                              <div className="rounded-xl bg-black/5 border border-current/15 px-3 py-2 text-[11px] opacity-80 flex items-center gap-2">
                                <FileText className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">
                                  {m.media.fileName} · {isId ? 'Berkas media tidak tersedia di penyimpanan lokal' : 'Media file unavailable in local storage'}
                                </span>
                              </div>
                            )}

                            {m.text && <MessageTextBlock text={m.text} isId={isId} />}

                            {m.editedFromText && (
                              <p className="text-[10px] opacity-75 italic">
                                {isId ? 'Diedit dari: ' : 'Edited from: '}
                                {m.editedFromText}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] opacity-75 pt-0.5 tabular-nums">
                              <span>{formatClock(m.timestampMs)}</span>
                              {m.isAutomated && (
                                <span className="font-medium">
                                  {isId ? 'Otomatis' : 'Automated'}
                                </span>
                              )}
                              {m.isViewOnce && <span className="font-semibold">{isId ? 'Sekali Lihat' : 'View-Once'}</span>}
                              {m.isDeleted && (
                                <span
                                  className={`font-semibold ${
                                    m.fromMe ? 'opacity-95 underline' : 'text-[var(--lg-error-text)]'
                                  }`}
                                >
                                  {isId ? 'Dihapus pengirim' : 'Deleted'}
                                </span>
                              )}
                              {!m.fromMe && (
                                <>
                                  <span title={isId ? 'Tersimpan lokal' : 'Saved locally'} className="inline-flex items-center gap-0.5">
                                    <Database className="h-2.5 w-2.5" />
                                    {isId ? 'lokal' : 'saved'}
                                  </span>
                                  {m.viewedInInboxAt && (
                                    <span title={isId ? 'Dilihat di Studio Inbox' : 'Viewed in Studio Inbox'} className="inline-flex items-center gap-0.5">
                                      <Eye className="h-2.5 w-2.5" />
                                      {isId ? 'dibuka' : 'opened'}
                                    </span>
                                  )}
                                  {m.receiptSentAt ? (
                                    <span
                                      title={isId ? 'Tanda terima baca terkirim ke WhatsApp' : 'Read receipt sent to WhatsApp'}
                                      className="inline-flex items-center gap-0.5 text-[var(--md-primary)]"
                                    >
                                      <CheckCheck className="h-3 w-3" />
                                      {isId ? 'WA terbaca' : 'WA read'}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-0.5 opacity-70">
                                      <Check className="h-2.5 w-2.5" />
                                      {isId ? 'belum centang biru' : 'no receipt'}
                                    </span>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })}
                    </>
                  );
                })()}
              </div>

              {/* Floating New Message / Back to Latest Button */}
              {showJumpBottom && (
                <button
                  type="button"
                  onClick={() => scrollToBottom('smooth')}
                  className="absolute bottom-[74px] right-5 h-9 px-3 rounded-full bg-[var(--md-primary)] text-[var(--md-on-primary)] text-xs font-semibold shadow-md inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                  <span>
                    {newIncomingWhileUp > 0
                      ? isId
                        ? `${newIncomingWhileUp} pesan baru`
                        : `${newIncomingWhileUp} new`
                      : isId
                        ? 'Ke pesan terbaru'
                        : 'Latest'}
                  </span>
                </button>
              )}

              {/* Composer */}
              <form onSubmit={handleSend} className="p-3 border-t border-[var(--md-outline-variant)] flex gap-2 shrink-0">
                <input
                  type="text"
                  value={composer}
                  onChange={(e) => setComposer(e.target.value)}
                  disabled={!isConnected}
                  placeholder={
                    isConnected
                      ? isId
                        ? 'Tulis balasan WhatsApp…'
                        : 'Write a WhatsApp reply…'
                      : isId
                        ? 'Hubungkan akun di Pairing & Sesi untuk membalas'
                        : 'Connect account in Pairing to reply'
                  }
                  className="flex-1 h-10 px-4 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-sm text-[var(--md-on-surface)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-primary)]"
                />
                <button
                  type="submit"
                  disabled={sending || !composer.trim() || !isConnected}
                  className="h-10 px-4 rounded-xl bg-[var(--md-primary)] text-[var(--md-on-primary)] text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <Send className="h-4 w-4" />
                  <span>{isId ? 'Kirim' : 'Send'}</span>
                </button>
              </form>
            </>
          )}
        </GlassCard>
      </div>
    </div>
  );
}
