import crypto from 'node:crypto';
import type { VortexPlugin } from '../types.ts';
import type { VortexDatabase } from '../database.ts';

function parseDurationMs(token: string): number | null {
  const m = token.trim().match(/^(\d+)(s|m|h|d)$/i);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const mult =
    unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
  const ms = n * mult;
  if (ms < 5_000 || ms > 7 * 86_400_000) return null;
  return ms;
}

const TRIVIA_BANK = [
  { q: 'Which HTTP status code means "Too Many Requests"?', a: '429' },
  { q: 'What is the capital city of Japan?', a: 'tokyo' },
  { q: 'Which port does HTTPS use by default?', a: '443' },
  { q: 'What language is primarily used for modern Android apps?', a: 'kotlin' },
];

const SCRAMBLE_WORDS = ['android', 'whatsapp', 'sticker', 'terminal', 'database', 'security'];

const SHOP_ITEMS = [
  { id: 'phone', name: 'Phone', price: 2000 },
  { id: 'laptop', name: 'Laptop', price: 8000 },
  { id: 'shield', name: 'Shield', price: 1500 },
];

export function createUtilityPlugins(db: VortexDatabase): VortexPlugin[] {
  const activeGames = new Map<string, { type: 'trivia' | 'scramble'; answer: string; hint: string }>();

  const antiDelete: VortexPlugin = {
    id: 'antidelete',
    name: 'Anti-Delete Recovery',
    description: 'Configure deleted-message capture mode (off | private | chat).',
    category: 'Privacy',
    enabledByDefault: true,
    commands: [
      {
        name: 'antidelete',
        aliases: ['antidel'],
        description: 'Set anti-delete recovery destination.',
        usage: '.antidelete off | private | chat',
        category: 'Privacy',
        permission: 'owner',
        handler: async (ctx) => {
          const arg = (ctx.args[0] || '').toLowerCase();
          if (arg !== 'off' && arg !== 'private' && arg !== 'chat') {
            await ctx.reply(`Anti-delete mode: ${ctx.config.antiDeleteMode}\nUsage: ${ctx.prefix}antidelete off | private | chat`);
            return;
          }
          ctx.updateConfig({ antiDeleteMode: arg });
          await ctx.reply(`Anti-delete mode updated to "${arg}".`);
        },
      },
    ],
  };

  const antiEdit: VortexPlugin = {
    id: 'antiedit',
    name: 'Anti-Edit Tracker',
    description: 'Capture original text before messages are edited.',
    category: 'Privacy',
    enabledByDefault: true,
    commands: [
      {
        name: 'antiedit',
        description: 'Enable or disable edited-message logging.',
        usage: '.antiedit on | off',
        category: 'Privacy',
        permission: 'owner',
        handler: async (ctx) => {
          const arg = (ctx.args[0] || '').toLowerCase();
          if (arg !== 'on' && arg !== 'off') {
            await ctx.reply(`Anti-edit is ${ctx.config.antiEditEnabled ? 'ON' : 'OFF'}.`);
            return;
          }
          ctx.updateConfig({ antiEditEnabled: arg === 'on' });
          await ctx.reply(`Anti-edit ${arg === 'on' ? 'enabled' : 'disabled'}.`);
        },
      },
    ],
  };

  const viewOnce: VortexPlugin = {
    id: 'viewonce',
    name: 'View-Once Saver',
    description: 'Recover view-once media via persistent vocache, msgcache original, or relay copy fallback.',
    category: 'Privacy',
    enabledByDefault: true,
    commands: [
      {
        name: 'vv',
        aliases: ['viewonce', 'reveal', 'retrieve'],
        description: 'Reveal a quoted view-once message (add "me" to send privately to owner DM).',
        usage: '.vv [me]',
        category: 'Privacy',
        permission: 'sudo',
        handler: async (ctx) => {
          const toOwner = ctx.args[0]?.toLowerCase() === 'me';
          let target = ctx.chatId;
          if (toOwner) {
            if (ctx.resolveViewOnceDestination) {
              const dest = ctx.resolveViewOnceDestination();
              if (!dest.jid) {
                await ctx.reply(
                  `[DESTINATION_UNRESOLVED] ${dest.error ?? 'Tujuan pengiriman View Once belum dikonfigurasi.'}`
                );
                return;
              }
              target = dest.jid;
            } else {
              const ownerJid = ctx.getOwnerJid()?.replace(/:\d+/, '') ?? null;
              if (!ownerJid) {
                await ctx.reply(
                  '[DESTINATION_UNRESOLVED] Nomor Owner belum dikonfigurasi. Atur Owner Number atau pilih SELF_CHAT / CUSTOM_JID.'
                );
                return;
              }
              target = ownerJid;
            }
          }

          // Preferred upstream-parity path: vocache -> msgcache original -> stripped quote -> relayMessage fallback
          if (ctx.resolveViewOnceMedia) {
            const resolved = await ctx.resolveViewOnceMedia(ctx.quoted?.waMessageId);
            if (resolved) {
              if (resolved.buffer && resolved.buffer.length > 0) {
                const sendKind =
                  resolved.type === 'video'
                    ? 'video'
                    : resolved.type === 'audio'
                      ? 'audio'
                      : resolved.type === 'document'
                        ? 'document'
                        : resolved.type === 'sticker'
                          ? 'sticker'
                          : 'image';
                const sent = await ctx.sendMedia({
                  kind: sendKind,
                  buffer: resolved.buffer,
                  mimeType: resolved.mimeType,
                  caption: resolved.caption ?? undefined,
                  fileName: resolved.fileName ?? undefined,
                  ptt: resolved.ptt,
                  toJid: target,
                });
                if (!sent?.confirmed || !sent.messageId) {
                  await ctx.reply(
                    `[DELIVERY_FAILED] Media ${resolved.type} gagal dikonfirmasi WhatsApp ke tujuan (${target}). ${sent?.error ?? 'Tidak ada message ID balasan dari server.'}`
                  );
                  return;
                }
                if (toOwner && target !== ctx.chatId) {
                  await ctx.reply(`Saved to your DM (id: ${sent.messageId.slice(0, 10)}).`);
                }
                return;
              }

              // Fallback: server-side relay copy without viewOnce flag (only when payload metadata is actually valid/available)
              if (
                resolved.status !== 'PAYLOAD_UNAVAILABLE' &&
                resolved.rawMediaNode &&
                resolved.mediaKeyField &&
                ctx.relayMediaCopy
              ) {
                try {
                  const relayed = await ctx.relayMediaCopy(target, resolved.mediaKeyField, resolved.rawMediaNode);
                  if (!relayed?.confirmed || !relayed.messageId) {
                    await ctx.reply(
                      `[DELIVERY_FAILED] Relay copy ${resolved.type} gagal dikonfirmasi WhatsApp ke tujuan (${target}). ${relayed?.error ?? ''}`
                    );
                    return;
                  }
                  if (toOwner && target !== ctx.chatId) {
                    await ctx.reply(`Saved to your DM (id: ${relayed.messageId.slice(0, 10)}).`);
                  }
                  return;
                } catch (relayErr) {
                  const reason = relayErr instanceof Error ? relayErr.message : 'relay copy failed';
                  await ctx.reply(
                    `Could not save that ${resolved.type}: ${reason} (WhatsApp may have already deleted the file, view-once media expires quickly)`
                  );
                  return;
                }
              }

              const statusLabel = resolved.status ? ` [${resolved.status}]` : '';
              const detail = resolved.statusError
                ? resolved.statusError
                : 'no cached bytes or downloadable media key available (the bot must be online and linked when the view-once arrives).';
              await ctx.reply(`Could not save that ${resolved.type}${statusLabel}: ${detail}`);
              return;
            }
          }

          let downloaded: { buffer: Buffer; mimeType: string; kind: string } | null = null;
          try {
            downloaded = await ctx.downloadMedia('quoted');
          } catch (err) {
            const reason = err instanceof Error ? err.message : 'Unable to download quoted media.';
            await ctx.reply(
              `Cannot retrieve view-once media: ${reason} No media was saved.`
            );
            return;
          }

          if (!downloaded) {
            if (ctx.quoted) {
              await ctx.reply(
                `The quoted message (${ctx.quoted.kind}) does not contain downloadable view-once media. Reply to a view-once photo, video, or voice note with ${ctx.prefix}vv.`
              );
              return;
            }
            await ctx.reply(
              `Reply to a view-once photo, video, or voice note with ${ctx.prefix}vv.`
            );
            return;
          }

          if (!downloaded.buffer || downloaded.buffer.length === 0) {
            await ctx.reply('Cannot save view-once media: downloaded media buffer is empty.');
            return;
          }

          if (!['IMAGE', 'VIDEO', 'GIF', 'AUDIO', 'VOICE_NOTE', 'DOCUMENT', 'STICKER'].includes(downloaded.kind)) {
            await ctx.reply(
              `Unsupported view-once media type (${downloaded.kind}). ${ctx.prefix}vv supports photos, videos, GIFs, audio, voice notes, stickers, and documents.`
            );
            return;
          }

          const sendKind =
            downloaded.kind === 'VIDEO' || downloaded.kind === 'GIF'
              ? 'video'
              : downloaded.kind === 'AUDIO' || downloaded.kind === 'VOICE_NOTE'
                ? 'audio'
                : downloaded.kind === 'DOCUMENT'
                  ? 'document'
                  : downloaded.kind === 'STICKER'
                    ? 'sticker'
                    : 'image';
          const sent = await ctx.sendMedia({
            kind: sendKind,
            buffer: downloaded.buffer,
            mimeType: downloaded.mimeType,
            ptt: downloaded.kind === 'VOICE_NOTE',
            toJid: target,
          });
          if (!sent?.confirmed || !sent.messageId) {
            await ctx.reply(
              `[DELIVERY_FAILED] Media gagal dikonfirmasi WhatsApp ke tujuan (${target}). ${sent?.error ?? ''}`
            );
            return;
          }
          if (toOwner && target !== ctx.chatId) {
            await ctx.reply(`Saved to your DM (id: ${sent.messageId.slice(0, 10)}).`);
          }
        },
      },
    ],
  };

  const stickerCmd: VortexPlugin = {
    id: 'stickercmd',
    name: 'Sticker Command Bindings',
    description: 'Bind SHA-256 sticker hashes to bot commands (persisted in SQLite).',
    category: 'Sticker',
    enabledByDefault: true,
    commands: [
      {
        name: 'setcmd',
        aliases: ['scmd'],
        description: 'Bind a replied sticker to execute a command.',
        usage: 'Reply to sticker with .setcmd <command>',
        category: 'Sticker',
        permission: 'sudo',
        handler: async (ctx) => {
          if (!ctx.rawArgs) {
            await ctx.reply(`Reply to a sticker with ${ctx.prefix}setcmd <command>.`);
            return;
          }
          let downloaded = null;
          try {
            downloaded = await ctx.downloadMedia('quoted');
          } catch (err) {
            await ctx.reply(`Cannot download sticker for ${ctx.prefix}setcmd: ${err instanceof Error ? err.message : 'Download failed.'}`);
            return;
          }
          if (!downloaded || downloaded.kind !== 'STICKER') {
            await ctx.reply(`Reply to a sticker to bind "${ctx.rawArgs}".`);
            return;
          }
          const hash = crypto.createHash('sha256').update(downloaded.buffer).digest('hex');
          db.upsertStickerBinding({
            id: `sb-${Date.now()}`,
            accountId: ctx.accountId,
            stickerSha256: hash,
            label: `Sticker → ${ctx.rawArgs}`,
            command: ctx.rawArgs.trim(),
          });
          await ctx.reply(`Bound sticker (${hash.slice(0, 10)}...) to command "${ctx.rawArgs.trim()}".`);
        },
      },
      {
        name: 'listcmd',
        aliases: ['lcmd'],
        description: 'List all sticker-to-command bindings for this account.',
        category: 'Sticker',
        permission: 'sudo',
        handler: async (ctx) => {
          const list = db.listStickerBindings(ctx.accountId);
          if (list.length === 0) {
            await ctx.reply('No sticker commands bound yet.');
            return;
          }
          await ctx.reply(
            list.map((b, i) => `${i + 1}. ${b.command} (${b.stickerSha256.slice(0, 10)}...)`).join('\n')
          );
        },
      },
      {
        name: 'delcmd',
        aliases: ['dcmd'],
        description: 'Remove a sticker binding by hash prefix.',
        category: 'Sticker',
        permission: 'sudo',
        handler: async (ctx) => {
          const list = db.listStickerBindings(ctx.accountId);
          const match = list.find((b) => b.stickerSha256.startsWith(ctx.rawArgs.trim()));
          if (!match) {
            await ctx.reply('No matching sticker binding found.');
            return;
          }
          db.deleteStickerBinding(ctx.accountId, match.id);
          await ctx.reply(`Removed sticker binding for "${match.command}".`);
        },
      },
    ],
  };

  const remind: VortexPlugin = {
    id: 'remind',
    name: 'Persistent Reminders',
    description: 'Schedule SQLite-persisted reminders that survive restarts.',
    category: 'Tools',
    enabledByDefault: true,
    commands: [
      {
        name: 'remind',
        aliases: ['reminder'],
        description: 'Set a reminder (5s to 7d).',
        usage: '.remind 10m Take a break',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const durStr = ctx.args[0] || '';
          const message = ctx.args.slice(1).join(' ').trim();
          const ms = parseDurationMs(durStr);
          if (!ms || !message) {
            await ctx.reply(`Usage: ${ctx.prefix}remind <5s|10m|2h|1d> <message>`);
            return;
          }
          const dueAt = Date.now() + ms;
          db.addReminder({
            id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            accountId: ctx.accountId,
            chatId: ctx.chatId,
            senderJid: ctx.senderJid,
            message,
            dueAt,
            createdAt: Date.now(),
          });
          await ctx.reply(`Reminder scheduled for ${new Date(dueAt).toLocaleString()}: "${message}"`);
        },
      },
      {
        name: 'reminders',
        description: 'List pending reminders in this chat.',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const list = db.listPendingReminders(ctx.accountId, ctx.chatId);
          if (list.length === 0) {
            await ctx.reply('No pending reminders in this chat.');
            return;
          }
          await ctx.reply(
            list
              .map((r, i) => `${i + 1}. ${new Date(r.dueAt).toLocaleString()} — ${r.message}`)
              .join('\n')
          );
        },
      },
    ],
  };

  const games: VortexPlugin = {
    id: 'games',
    name: 'Mini Games',
    description: 'Stateful per-chat Trivia and Word Scramble games.',
    category: 'Games',
    enabledByDefault: true,
    onMessage: async (ctx) => {
      if (ctx.isFromMe) return false;
      const key = `${ctx.accountId}:${ctx.chatId}`;
      const game = activeGames.get(key);
      if (!game) return false;
      if (ctx.text.trim().toLowerCase() === game.answer.toLowerCase()) {
        activeGames.delete(key);
        db.updateWallet(ctx.accountId, ctx.senderJid, {
          name: ctx.senderName,
          wallet: db.getWallet(ctx.accountId, ctx.senderJid, ctx.senderName).wallet + 150,
        });
        await ctx.reply(`Correct, ${ctx.senderName}! Answer: *${game.answer}* (+150 coins)`);
        return true;
      }
      return false;
    },
    commands: [
      {
        name: 'trivia',
        description: 'Start a quick trivia question in this chat.',
        category: 'Games',
        permission: 'all',
        handler: async (ctx) => {
          const item = TRIVIA_BANK[Math.floor(Math.random() * TRIVIA_BANK.length)];
          activeGames.set(`${ctx.accountId}:${ctx.chatId}`, {
            type: 'trivia',
            answer: item.a,
            hint: item.q,
          });
          await ctx.reply(`*Trivia:* ${item.q}\nReply with the answer!`);
        },
      },
      {
        name: 'scramble',
        description: 'Start a word scramble challenge.',
        category: 'Games',
        permission: 'all',
        handler: async (ctx) => {
          const word = SCRAMBLE_WORDS[Math.floor(Math.random() * SCRAMBLE_WORDS.length)];
          const shuffled = word
            .split('')
            .sort(() => Math.random() - 0.5)
            .join('');
          activeGames.set(`${ctx.accountId}:${ctx.chatId}`, {
            type: 'scramble',
            answer: word,
            hint: shuffled,
          });
          await ctx.reply(`*Unscramble:* ${shuffled.toUpperCase()}`);
        },
      },
    ],
  };

  const economy: VortexPlugin = {
    id: 'economy',
    name: 'Economy & Leaderboard',
    description: 'SQLite-persisted virtual coin wallets, daily claims, shop, and leaderboard.',
    category: 'Economy',
    enabledByDefault: true,
    commands: [
      {
        name: 'bal',
        aliases: ['balance', 'wallet'],
        description: 'Check your wallet and bank balance.',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          const w = db.getWallet(ctx.accountId, ctx.senderJid, ctx.senderName);
          await ctx.reply(`*${w.name}*\nWallet: ${w.wallet}\nBank: ${w.bank}\nItems: ${w.inventory.join(', ') || 'none'}`);
        },
      },
      {
        name: 'daily',
        description: 'Claim your daily coin reward.',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          const w = db.getWallet(ctx.accountId, ctx.senderJid, ctx.senderName);
          const now = Date.now();
          if (now - w.lastDailyAt < 24 * 3600_000) {
            await ctx.reply('You already claimed your daily reward today.');
            return;
          }
          const reward = 500 + w.streak * 50;
          db.updateWallet(ctx.accountId, ctx.senderJid, {
            name: ctx.senderName,
            wallet: w.wallet + reward,
            streak: w.streak + 1,
            lastDailyAt: now,
          });
          await ctx.reply(`Daily reward claimed: +${reward} coins (streak ${w.streak + 1}).`);
        },
      },
      {
        name: 'shop',
        description: 'View virtual items available to buy.',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          await ctx.reply(SHOP_ITEMS.map((i) => `• ${i.id} — ${i.name} (${i.price} coins)`).join('\n'));
        },
      },
      {
        name: 'buy',
        description: 'Purchase a virtual item from the shop.',
        usage: '.buy <itemId>',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          const id = (ctx.args[0] || '').toLowerCase();
          const item = SHOP_ITEMS.find((i) => i.id === id);
          if (!item) {
            await ctx.reply(`Item not found. Run ${ctx.prefix}shop.`);
            return;
          }
          const w = db.getWallet(ctx.accountId, ctx.senderJid, ctx.senderName);
          if (w.wallet < item.price) {
            await ctx.reply(`Insufficient balance (need ${item.price}, have ${w.wallet}).`);
            return;
          }
          db.updateWallet(ctx.accountId, ctx.senderJid, {
            wallet: w.wallet - item.price,
            inventory: [...w.inventory, item.id],
          });
          await ctx.reply(`Purchased ${item.name} for ${item.price} coins.`);
        },
      },
      {
        name: 'lb',
        aliases: ['leaderboard', 'top'],
        description: 'Show top balances for this account.',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          const top = db.getLeaderboard(ctx.accountId, 10);
          if (top.length === 0) {
            await ctx.reply('No wallets yet.');
            return;
          }
          await ctx.reply(top.map((r, i) => `${i + 1}. ${r.name} — ${r.total}`).join('\n'));
        },
      },
    ],
  };

  return [antiDelete, antiEdit, viewOnce, stickerCmd, remind, games, economy];
}
