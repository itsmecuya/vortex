import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCheck,
  Database,
  Eye,
  FileText,
  Inbox,
  Lock,
  Search,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type { Language } from '../core/designTokens';
import {
  fetchAuthorizedBlob,
  vortexApi,
  type AccountWithRuntimeDto,
  type ConversationSummaryDto,
  type StoredMessageDto,
  type StudioReadReceiptStatusDto,
} from '../core/apiClient';
import { GlassCard } from './LiquidGlass';

const AuthorizedMedia: React.FC<{
  url: string;
  kind: StoredMessageDto['kind'];
  fileName: string;
}> = ({ url, kind, fileName }) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let created: string | null = null;
    setObjectUrl(null);
    setFailed(false);
    fetchAuthorizedBlob(url)
      .then((blob) => {
        if (!active) return;
        created = URL.createObjectURL(blob);
        setObjectUrl(created);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [url]);

  if (failed) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs opacity-75">
        <FileText className="h-3.5 w-3.5" />
        <span>{fileName}</span>
      </span>
    );
  }
  if (!objectUrl) {
    return <span className="text-[11px] opacity-60">Loading media…</span>;
  }
  if (kind === 'IMAGE' || kind === 'STICKER') {
    return <img src={objectUrl} alt={fileName} className="max-h-60 rounded-xl object-contain" />;
  }
  if (kind === 'VIDEO' || kind === 'GIF') {
    return <video src={objectUrl} controls className="max-h-60 rounded-xl" />;
  }
  if (kind === 'AUDIO' || kind === 'VOICE_NOTE') {
    return <audio src={objectUrl} controls className="max-w-full" />;
  }
  return (
    <a href={objectUrl} download={fileName} className="inline-flex items-center gap-1.5 text-xs underline">
      <FileText className="h-3.5 w-3.5" />
      <span>{fileName}</span>
    </a>
  );
};

interface StudioInboxViewProps {
  language: Language;
  accounts: AccountWithRuntimeDto[];
  selectedAccountId: string | null;
  onSelectAccount: (accountId: string) => void;
  liveMessageTick: number;
}

function formatClock(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

export function StudioInboxView({
  language,
  accounts,
  selectedAccountId,
  onSelectAccount,
  liveMessageTick,
}: StudioInboxViewProps) {
  const isId = language === 'id';
  const [filter, setFilter] = useState<'ALL' | 'PRIVATE' | 'GROUP' | 'UNREAD'>('ALL');
  const [search, setSearch] = useState('');
  const [chats, setChats] = useState<ConversationSummaryDto[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<StoredMessageDto[]>([]);
  const [receiptStatus, setReceiptStatus] = useState<StudioReadReceiptStatusDto | null>(null);
  const [composer, setComposer] = useState('');
  const [sending, setSending] = useState(false);
  const [markingRead, setMarkingRead] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeAccount = accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null;

  const loadChats = useCallback(async () => {
    if (!activeAccount) {
      setChats([]);
      return;
    }
    try {
      const res = await vortexApi.listChats(activeAccount.id, { filter, search, limit: 80 });
      setChats(res.items);
      setReceiptStatus(res.readReceiptStatus);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading conversations.');
    }
  }, [activeAccount, filter, search]);

  const loadMessages = useCallback(
    async (chatId: string) => {
      if (!activeAccount) return;
      try {
        // markViewed=true only updates local viewedInInboxAt — NEVER sends WhatsApp read receipts
        const res = await vortexApi.listMessages(activeAccount.id, chatId, true, 80, 0);
        setMessages(res.items);
        setReceiptStatus(res.readReceiptStatus);
        if (res.markedViewedCount > 0) {
          void loadChats();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed loading messages.');
      }
    },
    [activeAccount, loadChats]
  );

  useEffect(() => {
    void loadChats();
  }, [loadChats, liveMessageTick]);

  useEffect(() => {
    if (!activeAccount) {
      setActiveChatId(null);
      setMessages([]);
      return;
    }
    if (activeChatId) {
      void loadMessages(activeChatId);
    }
  }, [activeAccount, activeChatId, loadMessages, liveMessageTick]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAccount || !activeChatId || !composer.trim() || sending) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      await vortexApi.sendMessage(activeAccount.id, activeChatId, composer.trim());
      setComposer('');
      await loadMessages(activeChatId);
      await loadChats();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Send failed.');
    } finally {
      setSending(false);
    }
  };

  const handleMarkRead = async () => {
    if (!activeAccount || !activeChatId || markingRead) return;
    setMarkingRead(true);
    setError(null);
    setNotice(null);
    try {
      const res = await vortexApi.markReadOnWhatsApp(activeAccount.id, activeChatId);
      setNotice(
        res.sentCount > 0
          ? isId
            ? `${res.sentCount} read receipt dikirim ke WhatsApp.`
            : `Sent ${res.sentCount} read receipt(s) to WhatsApp.`
          : isId
            ? 'Tidak ada pesan menunggu read receipt.'
            : 'No messages pending read receipt.'
      );
      await loadMessages(activeChatId);
      await loadChats();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send read receipts.');
    } finally {
      setMarkingRead(false);
    }
  };

  const handleDeleteChat = async () => {
    if (!activeAccount || !activeChatId) return;
    try {
      await vortexApi.deleteChat(activeAccount.id, activeChatId);
      setConfirmDelete(false);
      setActiveChatId(null);
      setMessages([]);
      await loadChats();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  if (!activeAccount) {
    return (
      <GlassCard className="p-10 text-center space-y-2">
        <Inbox className="h-8 w-8 mx-auto text-[var(--md-on-surface-muted)]" />
        <p className="text-base font-semibold text-[var(--md-on-surface)]">
          {isId ? 'Studio Inbox belum memiliki akun aktif' : 'No accounts available for Studio Inbox'}
        </p>
        <p className="text-sm text-[var(--md-on-surface-muted)] max-w-md mx-auto">
          {isId
            ? 'Tambahkan dan tautkan akun WhatsApp terlebih dahulu di menu Akun. Tidak ada chat contoh atau dummy yang ditampilkan di mode produksi.'
            : 'Create and pair a WhatsApp account in Accounts first. No sample or mock chats are ever displayed in Studio Inbox.'}
        </p>
      </GlassCard>
    );
  }

  const activeChat = chats.find((c) => c.chatId === activeChatId) ?? null;

  return (
    <div className="space-y-4">
      {/* Privacy & Read-Receipt Governance Strip */}
      <GlassCard className="px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-xs text-[var(--md-on-surface-variant)]">
          <Lock className="h-4 w-4 text-[var(--lg-success-text)] shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-[var(--md-on-surface)]">
              {isId ? 'Read Receipt Governance:' : 'Read Receipt Governance:'}{' '}
              <span className="font-mono uppercase">{receiptStatus?.policy ?? activeAccount.config.readReceiptPolicy}</span>
            </span>
            <span className="block text-[11px] text-[var(--md-on-surface-muted)]">
              {receiptStatus?.privacyNote ??
                (isId
                  ? 'Membuka chat di Studio Inbox hanya mengubah status lokal (viewed_in_inbox_at), tidak pernah mengirim centang biru.'
                  : 'Opening a chat in Studio Inbox only updates local state and never sends WhatsApp read receipts.')}
            </span>
          </div>
        </div>

        <select
          value={activeAccount.id}
          onChange={(e) => {
            onSelectAccount(e.target.value);
            setActiveChatId(null);
            setMessages([]);
          }}
          className="h-9 px-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs font-medium text-[var(--md-on-surface)]"
        >
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label} ({a.runtime.state})
            </option>
          ))}
        </select>
      </GlassCard>

      {error && (
        <div className="px-4 py-2.5 rounded-xl bg-[color-mix(in_srgb,var(--lg-error)_10%,transparent)] border border-[color-mix(in_srgb,var(--lg-error)_24%,transparent)] text-xs text-[var(--lg-error-text)] flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="px-4 py-2.5 rounded-xl bg-[color-mix(in_srgb,var(--lg-success)_10%,transparent)] border border-[color-mix(in_srgb,var(--lg-success)_24%,transparent)] text-xs text-[var(--lg-success-text)]">
          {notice}
        </div>
      )}

      {/* Split Pane Real Inbox */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-0 lg:min-h-[540px]">
        {/* Left Conversation List */}
        <GlassCard className="lg:col-span-4 flex flex-col overflow-hidden">
          <div className="p-3 border-b border-[var(--md-outline-variant)] space-y-2.5">
            <div className="relative">
              <Search className="h-4 w-4 text-[var(--md-on-surface-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isId ? 'Cari percakapan…' : 'Search conversations…'}
                className="w-full h-9 pl-9 pr-3 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-xs text-[var(--md-on-surface)]"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(['ALL', 'PRIVATE', 'GROUP', 'UNREAD'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    filter === f
                      ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                      : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface-variant)]'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto max-h-[300px] lg:max-h-none divide-y divide-[var(--md-outline-variant)]">
            {chats.length === 0 ? (
              <div className="p-8 text-center text-xs text-[var(--md-on-surface-muted)]">
                {isId
                  ? 'Belum ada pesan masuk tersimpan di SQLite untuk akun ini.'
                  : 'No persisted WhatsApp messages for this account yet.'}
              </div>
            ) : (
              chats.map((chat) => {
                const selected = chat.chatId === activeChatId;
                return (
                  <button
                    key={chat.chatId}
                    type="button"
                    onClick={() => {
                      setActiveChatId(chat.chatId);
                      setConfirmDelete(false);
                    }}
                    className={`w-full text-left p-3.5 transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[var(--md-secondary-container)]'
                        : 'hover:bg-[var(--md-surface-container-low)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[var(--md-on-surface)] truncate">
                        {chat.displayName}
                      </span>
                      <span className="text-[10px] font-mono text-[var(--md-on-surface-muted)] shrink-0">
                        {formatClock(chat.lastMessageAt)}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--md-on-surface-muted)] truncate mt-0.5">
                      {chat.lastMessageFromMe ? 'You: ' : ''}
                      {chat.lastMessageText || `[${chat.lastMessageKind}]`}
                    </p>
                    <div className="flex items-center gap-2 mt-1.5 text-[10px] text-[var(--md-on-surface-muted)]">
                      <span>{chat.chatType}</span>
                      {chat.unreadInInboxCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-[var(--md-primary)] text-[var(--md-on-primary)] font-semibold">
                          {chat.unreadInInboxCount} new
                        </span>
                      )}
                      {chat.pendingReceiptCount > 0 && (
                        <span className="text-[var(--lg-warning-text)]">
                          {chat.pendingReceiptCount} unacked
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </GlassCard>

        {/* Right Conversation View */}
        <GlassCard className="lg:col-span-8 flex flex-col overflow-hidden">
          {!activeChat ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center text-sm text-[var(--md-on-surface-muted)]">
              <Database className="h-7 w-7 mb-2 opacity-60" />
              <p>
                {isId
                  ? 'Pilih percakapan di kiri untuk membaca riwayat lokal.'
                  : 'Select a conversation to view its persisted message history locally.'}
              </p>
            </div>
          ) : (
            <>
              <div className="px-4 py-3 border-b border-[var(--md-outline-variant)] flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--md-on-surface)] truncate">
                    {activeChat.displayName}
                  </p>
                  <p className="text-[11px] font-mono text-[var(--md-on-surface-muted)] truncate">
                    {activeChat.chatId}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={
                      markingRead ||
                      activeAccount.config.readReceiptPolicy === 'never' ||
                      activeAccount.runtime.state !== 'CONNECTED'
                    }
                    onClick={handleMarkRead}
                    title={
                      activeAccount.config.readReceiptPolicy === 'never'
                        ? isId
                          ? 'Policy read receipt akun ini adalah "never"'
                          : 'Account read receipt policy is "never"'
                        : isId
                          ? 'Kirim read receipt secara eksplisit ke WhatsApp'
                          : 'Explicitly send read receipts to WhatsApp'
                    }
                    className="h-8 px-3 rounded-xl bg-[var(--md-secondary-container)] text-[var(--md-primary)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    <span>{isId ? 'Mark Read on WA' : 'Mark Read on WA'}</span>
                  </button>

                  {confirmDelete ? (
                    <button
                      type="button"
                      onClick={handleDeleteChat}
                      className="h-8 px-3 rounded-xl bg-[var(--lg-error)] text-white text-xs font-semibold cursor-pointer"
                    >
                      {isId ? 'Hapus Lokal' : 'Confirm Delete'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="h-8 px-2.5 rounded-xl border border-[var(--md-outline-variant)] text-[var(--lg-error-text)] cursor-pointer"
                      aria-label={isId ? 'Hapus riwayat chat lokal' : 'Delete local chat history'}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3 max-h-[420px]">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${m.fromMe ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-sm space-y-1.5 ${
                        m.fromMe
                          ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                          : 'bg-[var(--md-surface-container-low)] text-[var(--md-on-surface)] border border-[var(--md-outline-variant)]'
                      }`}
                    >
                      {m.isGroup && !m.fromMe && (
                        <p className="text-[11px] font-semibold opacity-80">{m.senderName}</p>
                      )}

                      {m.quoted && (
                        <div className="border-l-2 border-current/40 pl-2 py-0.5 text-[11px] opacity-80">
                          <span className="font-semibold block">{m.quoted.senderName}</span>
                          <span className="line-clamp-2">{m.quoted.text}</span>
                        </div>
                      )}

                      {m.media && m.media.available && (
                        <AuthorizedMedia
                          url={`/api/accounts/${encodeURIComponent(activeAccount.id)}/media/${encodeURIComponent(m.media.id)}`}
                          kind={m.kind}
                          fileName={m.media.fileName}
                        />
                      )}

                      {m.text && <p className="whitespace-pre-wrap break-words">{m.text}</p>}

                      {m.editedFromText && (
                        <p className="text-[10px] opacity-75 italic">
                          edited (before: {m.editedFromText})
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 text-[10px] opacity-75 pt-0.5">
                        <span>{formatClock(m.timestampMs)}</span>
                        {m.isViewOnce && <span className="font-semibold">VIEW-ONCE</span>}
                        {m.isDeleted && (
                          <span
                            className={`font-semibold ${
                              m.fromMe
                                ? 'px-1.5 py-0.5 rounded bg-[var(--md-on-primary)]/15 text-[var(--md-on-primary)]'
                                : 'text-[var(--lg-error-text)]'
                            }`}
                          >
                            DELETED
                          </span>
                        )}
                        {!m.fromMe && (
                          <>
                            <span title={`Saved locally at ${formatClock(m.persistedAt)}`} className="inline-flex items-center gap-0.5">
                              <Database className="h-2.5 w-2.5" />
                              saved
                            </span>
                            {m.viewedInInboxAt && (
                              <span title={`Viewed locally at ${formatClock(m.viewedInInboxAt)}`} className="inline-flex items-center gap-0.5">
                                <Eye className="h-2.5 w-2.5" />
                                local
                              </span>
                            )}
                            {m.receiptSentAt ? (
                              <span title={`Receipt sent to WhatsApp at ${formatClock(m.receiptSentAt)}`} className="inline-flex items-center gap-0.5 text-[var(--md-primary)]">
                                <CheckCheck className="h-3 w-3" />
                                receipt sent
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 opacity-70">
                                <Check className="h-2.5 w-2.5" />
                                no receipt
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <form onSubmit={handleSend} className="p-3 border-t border-[var(--md-outline-variant)] flex gap-2">
                <input
                  type="text"
                  value={composer}
                  onChange={(e) => setComposer(e.target.value)}
                  disabled={activeAccount.runtime.state !== 'CONNECTED'}
                  placeholder={
                    activeAccount.runtime.state === 'CONNECTED'
                      ? isId
                        ? 'Tulis balasan WhatsApp…'
                        : 'Write a WhatsApp reply…'
                      : isId
                        ? 'Hubungkan akun di Pairing / QR untuk mengirim pesan'
                        : 'Connect account in Pair / QR to send messages'
                  }
                  className="flex-1 h-10 px-4 rounded-xl bg-[var(--md-surface-container-low)] border border-[var(--md-outline-variant)] text-sm text-[var(--md-on-surface)] disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={sending || !composer.trim() || activeAccount.runtime.state !== 'CONNECTED'}
                  className="h-10 px-4 rounded-xl bg-[var(--md-primary)] text-[var(--md-on-primary)] text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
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
