import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { VortexPlugin } from '../types.ts';
import type { VortexDatabase } from '../database.ts';
import { normalizeDigits } from '../commandParser.ts';
import { validateExternalHttpUrl } from '../security.ts';
import { withDecryptedCookiesFile } from './cookiesHelper.ts';
import { classifyYtDlpError } from './ytdlpHelper.ts';
import { runYtDlpWithFallback } from '../musicEngine.ts';

async function fetchJsonSafe<T>(url: string, timeoutMs = 10_000): Promise<T> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'User-Agent': 'WA-AGENT/1.0.0', Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Upstream service returned HTTP ${res.status}.`);
  }
  return (await res.json()) as T;
}

const FANCY_MAPS: Record<string, string> = {
  bold: '𝐚𝐛𝐜𝐝𝐞𝐟𝐠𝐡𝐢𝐣𝐤𝐥𝐦𝐧𝐨𝐩𝐪𝐫𝐬𝐭𝐮𝐯𝐰𝐱𝐲𝐳𝐀𝐁𝐂𝐃𝐄𝐅𝐆𝐇𝐈𝐉𝐊𝐋𝐌𝐍𝐎𝐏𝐐𝐑𝐒𝐓𝐔𝐕𝐖𝐗𝐘𝐙',
  italic: '𝑎𝑏𝑐𝑑𝑒𝑓𝑔ℎ𝑖𝑗𝑘𝑙𝑚𝑛𝑜𝑝𝑞𝑟𝑠𝑡𝑢𝑣𝑤𝑥𝑦𝑧𝐴𝐵𝐶𝐷𝐸𝐹𝐺𝐻𝐼𝐽𝐾𝐿𝑀𝑁𝑂𝑃𝑄𝑅𝑆𝑇𝑈𝑉𝑊𝑋𝑌𝑍',
  mono: '𝚊𝚋𝚌𝚍𝚎𝚏𝚐𝚑𝚒𝚓𝚔𝚕𝚖𝚗𝚘𝚙𝚚𝚛𝚜𝚝𝚞𝚟𝚠𝚡𝚢𝚣𝙰𝙱𝙲𝙳𝙴𝙵𝙶𝙷𝙸𝙹𝙺𝙻𝙼𝙽𝙾𝙿𝚀𝚁𝚂𝚃𝚄𝚅𝚆𝚇𝚈𝚉',
  script: '𝒶𝒷𝒸𝒹𝑒𝒻𝑔𝒽𝒾𝒿𝓀𝓁𝓂𝓃𝑜𝓅𝓆𝓇𝓈𝓉𝓊𝓋𝓌𝓍𝓎𝓏𝒜𝐵𝒞𝒟𝐸𝐹𝒢𝐻𝐼𝒥𝒦𝐿𝑀𝒩𝒪𝒫𝒬𝑅𝒮𝒯𝒰𝒱𝒲𝒳𝒴𝒵',
};

function transformFancy(input: string, style: string): string {
  const target = FANCY_MAPS[style] ?? FANCY_MAPS.bold;
  const chars = Array.from(target);
  return Array.from(input)
    .map((ch) => {
      const code = ch.charCodeAt(0);
      if (code >= 97 && code <= 122) return chars[code - 97] ?? ch;
      if (code >= 65 && code <= 90) return chars[code - 65 + 26] ?? ch;
      return ch;
    })
    .join('');
}

export function createToolsExpandedPlugins(db: VortexDatabase): VortexPlugin[] {
  let lastImageGenAt = 0;

  const pingAndMeta: VortexPlugin = {
    id: 'general-extra',
    name: 'Diagnostics & Session Info',
    description: 'Standalone latency check and redacted session diagnostics.',
    category: 'General',
    enabledByDefault: true,
    commands: [
      {
        name: 'ping',
        description: 'Measure command handler latency in milliseconds.',
        category: 'General',
        permission: 'all',
        handler: async (ctx) => {
          const started = performance.now();
          await ctx.reply(`Pong! Runtime latency: ${Math.max(0.1, performance.now() - started).toFixed(2)} ms`);
        },
      },
      {
        name: 'jid',
        description: 'Display current chat JID and sender JID.',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const quotedLine = ctx.quoted ? `\nQuoted sender: ${ctx.quoted.senderJid}` : '';
          await ctx.reply(`Chat JID: ${ctx.chatId}\nYour JID: ${ctx.senderJid}${quotedLine}`);
        },
      },
      {
        name: 'exportsession',
        aliases: ['getsession'],
        description: 'Security-redacted session export notice (credentials are never dumped into chats).',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          await ctx.reply(
            'For security, raw WhatsApp authentication credentials are never echoed into chat messages or logs. Manage isolated sessions locally in data/accounts/<id>/auth/.'
          );
        },
      },
      {
        name: 'update',
        aliases: ['upgrade'],
        description: 'Check latest upstream release metadata from GitHub.',
        usage: '.update check',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          const data = await fetchJsonSafe<{ tag_name?: string; html_url?: string; published_at?: string }>(
            'https://api.github.com/repos/itsmecuya/vortex/releases/latest'
          ).catch(() => null);
          if (!data?.tag_name) {
            await ctx.reply('No GitHub release tag published yet. Update safely via git pull && npm install && npm run build.');
            return;
          }
          await ctx.reply(`Latest release: ${data.tag_name}\nPublished: ${data.published_at ?? 'unknown'}\n${data.html_url ?? ''}`);
        },
      },
    ],
  };

  const adminExtra: VortexPlugin = {
    id: 'admin-extra',
    name: 'Admin & Preferences',
    description: 'Command reactions, cookies notice, menu banner preference, and AI access lists.',
    category: 'Admin',
    enabledByDefault: true,
    commands: [
      {
        name: 'reactions',
        aliases: ['cmdreactions'],
        description: 'Toggle automatic status reactions on commands.',
        usage: '.reactions on | off',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          const arg = (ctx.args[0] || '').toLowerCase();
          if (arg !== 'on' && arg !== 'off') {
            await ctx.reply(`Command reactions: ${ctx.config.reactionCommands ? 'ON' : 'OFF'}`);
            return;
          }
          ctx.updateConfig({ reactionCommands: arg === 'on' });
          await ctx.reply(`Command reactions ${arg === 'on' ? 'enabled' : 'disabled'}.`);
        },
      },
      {
        name: 'setcookies',
        aliases: ['cookies'],
        description: 'Store optional yt-dlp cookies path status (encrypted server-side only).',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          const val = ctx.rawArgs.trim() || ctx.quoted?.text?.trim() || '';
          if (!val) {
            await ctx.reply(`Usage: ${ctx.prefix}setcookies <Netscape cookies text> (stored locally, never logged).`);
            return;
          }
          db.setKv(`cookies:${ctx.accountId}`, db.vault.encrypt(val));
          await ctx.reply('Encrypted downloader cookies saved locally for this account.');
        },
      },
      {
        name: 'delcookies',
        description: 'Remove saved downloader cookies for this account.',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          db.setKv(`cookies:${ctx.accountId}`, '');
          await ctx.reply('Cleared saved downloader cookies.');
        },
      },
      {
        name: 'setmenu',
        aliases: ['menuimg'],
        description: 'Configure custom menu header text or image URL reference.',
        usage: '.setmenu <https://... or default>',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          const val = ctx.rawArgs.trim();
          if (!val || val.toLowerCase() === 'default') {
            db.setKv(`menu_img:${ctx.accountId}`, '');
            await ctx.reply('Menu image reset to default.');
            return;
          }
          const check = validateExternalHttpUrl(val);
          if (!check.ok) {
            await ctx.reply(check.error);
            return;
          }
          db.setKv(`menu_img:${ctx.accountId}`, check.url.toString());
          await ctx.reply('Custom menu image URL saved.');
        },
      },
    ],
  };

  const aiAdmin: VortexPlugin = {
    id: 'ai-admin',
    name: 'AI Access Controls',
    description: 'Manage optional AI group mode and allowed/denied chat list.',
    category: 'AI',
    enabledByDefault: true,
    commands: [
      {
        name: 'aichat',
        description: 'Configure optional AI group access mode (off | private | group).',
        usage: '.aichat off | private | group',
        category: 'AI',
        permission: 'owner',
        handler: async (ctx) => {
          const arg = (ctx.args[0] || '').toLowerCase();
          if (arg !== 'off' && arg !== 'private' && arg !== 'group') {
            await ctx.reply(`AI group mode: ${ctx.config.aiGroupMode}\nUsage: ${ctx.prefix}aichat off | private | group`);
            return;
          }
          ctx.updateConfig({ aiGroupMode: arg });
          await ctx.reply(`AI group mode updated to "${arg}".`);
        },
      },
      {
        name: 'allow',
        aliases: ['permit', 'approve'],
        description: 'Allow a user/chat ID in the AI permission list.',
        category: 'AI',
        permission: 'owner',
        handler: async (ctx) => {
          const readList = (key: string): string[] => {
            try {
              const parsed = JSON.parse(db.getKv(key) || '[]');
              return Array.isArray(parsed) ? parsed.map((x) => String(x).trim()).filter(Boolean) : [];
            } catch {
              return [];
            }
          };
          const target = ctx.rawArgs.trim() || ctx.quoted?.senderJid || ctx.chatId;
          const list = new Set<string>(readList(`ai_allow:${ctx.accountId}`));
          const deny = readList(`ai_deny:${ctx.accountId}`).filter((x) => x !== target);
          list.add(target);
          db.setKv(`ai_allow:${ctx.accountId}`, JSON.stringify(Array.from(list)));
          db.setKv(`ai_deny:${ctx.accountId}`, JSON.stringify(deny));
          await ctx.reply(`Allowed ${target} for AI commands.`);
        },
      },
      {
        name: 'deny',
        aliases: ['decline'],
        description: 'Block a user/chat ID from AI commands.',
        category: 'AI',
        permission: 'owner',
        handler: async (ctx) => {
          const readList = (key: string): string[] => {
            try {
              const parsed = JSON.parse(db.getKv(key) || '[]');
              return Array.isArray(parsed) ? parsed.map((x) => String(x).trim()).filter(Boolean) : [];
            } catch {
              return [];
            }
          };
          const target = ctx.rawArgs.trim() || ctx.quoted?.senderJid || ctx.chatId;
          const deny = new Set<string>(readList(`ai_deny:${ctx.accountId}`));
          const allow = readList(`ai_allow:${ctx.accountId}`).filter((x) => x !== target);
          deny.add(target);
          db.setKv(`ai_deny:${ctx.accountId}`, JSON.stringify(Array.from(deny)));
          db.setKv(`ai_allow:${ctx.accountId}`, JSON.stringify(allow));
          await ctx.reply(`Denied ${target} from AI commands.`);
        },
      },
      {
        name: 'revoke',
        description: 'Remove a user/chat ID from the AI allowlist.',
        category: 'AI',
        permission: 'owner',
        handler: async (ctx) => {
          const target = ctx.rawArgs.trim() || ctx.quoted?.senderJid || ctx.chatId;
          let existing: string[] = [];
          try {
            const parsed = JSON.parse(db.getKv(`ai_allow:${ctx.accountId}`) || '[]');
            existing = Array.isArray(parsed) ? parsed.map((x) => String(x).trim()).filter(Boolean) : [];
          } catch {
            existing = [];
          }
          const list = existing.filter((x) => x !== target);
          db.setKv(`ai_allow:${ctx.accountId}`, JSON.stringify(list));
          await ctx.reply(`Revoked AI allowlist entry for ${target}.`);
        },
      },
      {
        name: 'aiperms',
        description: 'Display current AI permission lists.',
        category: 'AI',
        permission: 'owner',
        handler: async (ctx) => {
          const safeRead = (key: string): string[] => {
            try {
              const parsed = JSON.parse(db.getKv(key) || '[]');
              return Array.isArray(parsed) ? parsed.map((x) => String(x).trim()).filter(Boolean) : [];
            } catch {
              return [];
            }
          };
          const allow = safeRead(`ai_allow:${ctx.accountId}`);
          const deny = safeRead(`ai_deny:${ctx.accountId}`);
          await ctx.reply(
            `AI group mode: ${ctx.config.aiGroupMode}\nAllowed (${allow.length}): ${allow.join(', ') || 'none'}\nDenied (${deny.length}): ${deny.join(', ') || 'none'}`
          );
        },
      },
    ],
  };

  const viewOnceExtra: VortexPlugin = {
    id: 'viewonce-extra',
    name: 'DM Save & Status Archive',
    description: 'Save quoted messages to owner DM, manage save emojis, and inspect cached statuses.',
    category: 'Privacy',
    enabledByDefault: true,
    commands: [
      {
        name: 'save',
        aliases: ['keep', 'dmsave'],
        description: 'Forward quoted text or media to owner DM.',
        category: 'Privacy',
        permission: 'sudo',
        handler: async (ctx) => {
          let target: string | null = null;
          let destMode = 'OWNER_DM';
          if (ctx.resolveViewOnceDestination) {
            const dest = ctx.resolveViewOnceDestination();
            destMode = dest.mode;
            if (!dest.jid) {
              await ctx.reply(
                `[DESTINATION_UNRESOLVED] ${dest.error ?? 'Tujuan pengiriman View Once belum dikonfigurasi.'}`
              );
              return;
            }
            target = dest.jid;
          } else {
            target = ctx.getOwnerJid()?.replace(/:\d+/, '') ?? null;
          }
          if (!target) {
            await ctx.reply(
              '[DESTINATION_UNRESOLVED] Owner JID not configured (belum dikonfigurasi). Atur Owner Number di Pengaturan atau pilih SELF_CHAT / CUSTOM_JID.'
            );
            return;
          }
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
                  caption: resolved.caption ?? (ctx.quoted?.text || 'Saved message'),
                  fileName: resolved.fileName ?? undefined,
                  ptt: resolved.ptt,
                  toJid: target,
                });
                if (!sent?.confirmed || !sent.messageId) {
                  await ctx.reply(
                    `[DELIVERY_FAILED] Media ${resolved.type} gagal dikonfirmasi WhatsApp ke ${destMode} (${target}). ${sent?.error ?? ''}`
                  );
                  return;
                }
                await ctx.reply(`Saved media copy to ${destMode} (id: ${sent.messageId.slice(0, 10)}).`);
                return;
              }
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
                      `[DELIVERY_FAILED] Relay copy ${resolved.type} gagal dikonfirmasi WhatsApp ke ${destMode} (${target}). ${relayed?.error ?? ''}`
                    );
                    return;
                  }
                  await ctx.reply(`Saved media copy to ${destMode} (id: ${relayed.messageId.slice(0, 10)}).`);
                  return;
                } catch (relayErr) {
                  const statusLabel = resolved.status ? ` [${resolved.status}]` : '';
                  const reason = relayErr instanceof Error ? relayErr.message : 'relay copy failed';
                  await ctx.reply(`Cannot save that ${resolved.type}${statusLabel}: ${reason} No media was saved.`);
                  return;
                }
              }
              if (resolved.status === 'PAYLOAD_EXPIRED' || resolved.status === 'DOWNLOAD_FAILED' || resolved.status === 'PAYLOAD_UNAVAILABLE') {
                const detail = resolved.statusError ?? 'Media bytes could not be recovered.';
                await ctx.reply(`Cannot save that ${resolved.type} [${resolved.status}]: ${detail} No media was saved.`);
                return;
              }
            }
          }
          let media = null;
          try {
            media = await ctx.downloadMedia('quoted');
          } catch (err) {
            await ctx.reply(`Cannot download quoted media for ${ctx.prefix}save: ${err instanceof Error ? err.message : 'Download failed.'} No media was saved.`);
            return;
          }
          if (media) {
            const sendKind =
              media.kind === 'VIDEO'
                ? 'video'
                : media.kind === 'AUDIO' || media.kind === 'VOICE_NOTE'
                  ? 'audio'
                  : media.kind === 'STICKER'
                    ? 'sticker'
                    : media.kind === 'DOCUMENT'
                      ? 'document'
                      : 'image';
            const sent = await ctx.sendMedia({
              kind: sendKind,
              buffer: media.buffer,
              mimeType: media.mimeType,
              caption: ctx.quoted?.text || 'Saved message',
              toJid: target,
            });
            if (!sent?.confirmed || !sent.messageId) {
              await ctx.reply(
                `[DELIVERY_FAILED] Media gagal dikonfirmasi WhatsApp ke ${destMode} (${target}). ${sent?.error ?? ''}`
              );
              return;
            }
            await ctx.reply(`Saved media copy to ${destMode} (id: ${sent.messageId.slice(0, 10)}).`);
            return;
          }
          if (ctx.quoted?.text) {
            await ctx.reply(`Saved note: ${ctx.quoted.text}`);
            return;
          }
          await ctx.reply(`Reply to a message or media with ${ctx.prefix}save.`);
        },
      },
      {
        name: 'reactsave',
        aliases: ['emojisave'],
        description: 'Toggle reaction-based media saving.',
        usage: '.reactsave on | off',
        category: 'Privacy',
        permission: 'owner',
        handler: async (ctx) => {
          const arg = (ctx.args[0] || '').toLowerCase();
          if (arg !== 'on' && arg !== 'off') {
            const cur = db.getKv(`reactsave:${ctx.accountId}`) !== 'off';
            await ctx.reply(`Reaction save is ${cur ? 'ON' : 'OFF'}. Emojis: ${ctx.config.saveEmojis.join(' ')}`);
            return;
          }
          db.setKv(`reactsave:${ctx.accountId}`, arg);
          await ctx.reply(`Reaction save turned ${arg.toUpperCase()}.`);
        },
      },
      {
        name: 'setreact',
        description: 'Configure emojis that trigger media save.',
        usage: '.setreact 💾 🔥',
        category: 'Privacy',
        permission: 'owner',
        handler: async (ctx) => {
          const emojis = ctx.args.filter((a) => a.trim().length > 0).slice(0, 8);
          if (emojis.length === 0) {
            await ctx.reply(`Usage: ${ctx.prefix}setreact <emoji1> [emoji2 ...]`);
            return;
          }
          ctx.updateConfig({ saveEmojis: emojis });
          await ctx.reply(`Save emojis updated: ${emojis.join(' ')}`);
        },
      },
      {
        name: 'savestatus',
        aliases: ['getstatus'],
        description: 'List cached WhatsApp status updates from contacts.',
        category: 'Privacy',
        permission: 'owner',
        handler: async (ctx) => {
          const cached = ctx.accountOps?.listCachedStatuses?.() ?? [];
          if (cached.length === 0) {
            await ctx.reply('No status updates cached yet. Statuses are captured while connected to WhatsApp.');
            return;
          }
          await ctx.reply(
            cached.map((s) => `• ${s.name} (${s.count} update(s))`).join('\n')
          );
        },
      },
    ],
  };

  const accountAndAfk: VortexPlugin = {
    id: 'profile-afk',
    name: 'Profile, Block & AFK',
    description: 'Profile lookup/updates, block controls, and SQLite-persisted AFK auto-replies.',
    category: 'Tools',
    enabledByDefault: true,
    onMessage: async (ctx) => {
      if (ctx.isFromMe) return false;
      const afkRaw = db.getKv(`afk:${ctx.accountId}:${ctx.senderJid}`);
      if (afkRaw) {
        db.setKv(`afk:${ctx.accountId}:${ctx.senderJid}`, '');
        await ctx.reply(`Welcome back, ${ctx.senderName}! Your AFK status has been cleared.`);
      }
      return false;
    },
    commands: [
      {
        name: 'afk',
        description: 'Mark yourself AFK with an optional reason.',
        usage: '.afk [reason]',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const reason = ctx.rawArgs.trim() || 'Away from keyboard';
          db.setKv(`afk:${ctx.accountId}:${ctx.senderJid}`, JSON.stringify({ reason, since: Date.now() }));
          await ctx.reply(`${ctx.senderName} is now AFK: ${reason}`);
        },
      },
      {
        name: 'getpp',
        aliases: ['pp'],
        description: 'Fetch a contact profile picture URL.',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const target = ctx.quoted?.senderJid || (normalizeDigits(ctx.rawArgs) ? `${normalizeDigits(ctx.rawArgs)}@s.whatsapp.net` : ctx.senderJid);
          if (!ctx.accountOps?.getProfilePicture) {
            await ctx.reply('Profile picture lookup requires a live connected WhatsApp socket.');
            return;
          }
          const url = await ctx.accountOps.getProfilePicture(target);
          await ctx.reply(url ?? 'No visible profile picture for this user.');
        },
      },
      {
        name: 'setpp',
        description: 'Update bot profile picture from a quoted image.',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          if (!ctx.accountOps?.updateProfilePicture) {
            await ctx.reply('Updating profile picture requires a live connected WhatsApp socket.');
            return;
          }
          let media = null;
          try {
            media = (await ctx.downloadMedia('current')) ?? (await ctx.downloadMedia('quoted'));
          } catch (err) {
            await ctx.reply(`Cannot download image for ${ctx.prefix}setpp: ${err instanceof Error ? err.message : 'Download failed.'}`);
            return;
          }
          if (!media || media.kind !== 'IMAGE') {
            await ctx.reply(`Reply to an image with ${ctx.prefix}setpp.`);
            return;
          }
          await ctx.accountOps.updateProfilePicture(ctx.senderJid, media.buffer);
          await ctx.reply('Bot profile picture updated.');
        },
      },
      {
        name: 'setbio',
        description: 'Update WhatsApp account About/bio text.',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          if (!ctx.rawArgs.trim()) {
            await ctx.reply(`Usage: ${ctx.prefix}setbio <text>`);
            return;
          }
          if (!ctx.accountOps?.updateProfileStatus) {
            await ctx.reply('Updating bio requires a live connected WhatsApp socket.');
            return;
          }
          await ctx.accountOps.updateProfileStatus(ctx.rawArgs.trim().slice(0, 139));
          await ctx.reply('Account bio updated.');
        },
      },
      {
        name: 'block',
        description: 'Block a WhatsApp user.',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          const digits = normalizeDigits(ctx.rawArgs);
          const target = ctx.quoted?.senderJid || (digits ? `${digits}@s.whatsapp.net` : '');
          if (!target) {
            await ctx.reply(`Usage: ${ctx.prefix}block <number or reply>`);
            return;
          }
          if (!ctx.accountOps?.updateBlockStatus) {
            await ctx.reply('Blocking users requires a live connected WhatsApp socket.');
            return;
          }
          await ctx.accountOps.updateBlockStatus(target, 'block');
          await ctx.reply(`Blocked ${target}.`);
        },
      },
      {
        name: 'unblock',
        description: 'Unblock a WhatsApp user.',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          const digits = normalizeDigits(ctx.rawArgs);
          const target = ctx.quoted?.senderJid || (digits ? `${digits}@s.whatsapp.net` : '');
          if (!target) {
            await ctx.reply(`Usage: ${ctx.prefix}unblock <number or reply>`);
            return;
          }
          if (!ctx.accountOps?.updateBlockStatus) {
            await ctx.reply('Unblocking users requires a live connected WhatsApp socket.');
            return;
          }
          await ctx.accountOps.updateBlockStatus(target, 'unblock');
          await ctx.reply(`Unblocked ${target}.`);
        },
      },
    ],
  };

  const webTools: VortexPlugin = {
    id: 'web-tools',
    name: 'Search, Web & Media Extras',
    description: 'Weather, Wikipedia, dictionary, translate, URL shortener, GitHub, crypto, Spotify lookup, image gen, and utilities.',
    category: 'Search',
    enabledByDefault: true,
    commands: [
      {
        name: 'spotify',
        aliases: ['sp'],
        description: 'Resolve a Spotify track URL via oEmbed and download matching audio using yt-search + yt-dlp.',
        usage: '.spotify <https://open.spotify.com/track/...>',
        category: 'Download',
        permission: 'all',
        requires: ['yt-dlp', 'ffmpeg'],
        handler: async (ctx) => {
          const check = validateExternalHttpUrl(ctx.rawArgs.trim());
          if (!check.ok || !check.url.hostname.includes('spotify.com')) {
            await ctx.reply(`Usage: ${ctx.prefix}spotify <Spotify track link>`);
            return;
          }
          const meta = await fetchJsonSafe<{ title?: string; author_name?: string }>(
            `https://open.spotify.com/oembed?url=${encodeURIComponent(check.url.toString())}`
          );
          const query = [meta.title, meta.author_name].filter(Boolean).join(' - ').trim();
          if (!query) {
            await ctx.reply('Could not extract track metadata from Spotify link.');
            return;
          }
          if (!ctx.capabilities.ytDlp) {
            await ctx.reply(`Track found: *${query}*. Install yt-dlp to download audio.`);
            return;
          }
          const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-agent-sp-'));
          try {
            try {
              await withDecryptedCookiesFile(db, ctx.accountId, async (cookiesPath) => {
                await runYtDlpWithFallback(
                  ctx.capabilities,
                  [
                    '-x',
                    '--audio-format',
                    'mp3',
                    ...(ctx.config.unlimitedMedia !== false ? [] : ['--max-filesize', `${ctx.config.maxMb}M`]),
                    '-o',
                    path.join(outDir, 'track.%(ext)s'),
                    `ytsearch1:${query}`,
                  ],
                  cookiesPath,
                  { rungTimeoutMs: 180_000 }
                );
              });
            } catch (err) {
              const classified = classifyYtDlpError(err, { prefix: ctx.prefix, query });
              await ctx.reply(`[${classified.category}] ${classified.userMessage}`);
              return;
            }
            const file = fs.readdirSync(outDir).find((f) => !f.endsWith('.part') && !f.endsWith('.ytdl'));
            if (!file) throw new Error('No audio file generated.');
            await ctx.sendMedia({
              kind: 'audio',
              buffer: fs.readFileSync(path.join(outDir, file)),
              mimeType: 'audio/mpeg',
              fileName: `${query}.mp3`,
            });
          } finally {
            fs.rmSync(outDir, { recursive: true, force: true });
          }
        },
      },
      {
        name: 'image',
        aliases: ['img', 'genimg'],
        description: 'Generate an AI image via Pollinations.ai (no API key required, rate-limited).',
        usage: '.image <prompt>',
        category: 'Media',
        permission: 'all',
        handler: async (ctx) => {
          const prompt = ctx.rawArgs.trim();
          if (!prompt) {
            await ctx.reply(`Usage: ${ctx.prefix}image <description>`);
            return;
          }
          const waitMs = 30_000 - (Date.now() - lastImageGenAt);
          if (waitMs > 0) {
            await ctx.reply(`Please wait ${Math.ceil(waitMs / 1000)}s before generating another image.`);
            return;
          }
          lastImageGenAt = Date.now();
          const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.slice(0, 300))}?width=768&height=768&nologo=true`;
          const res = await fetch(url, { signal: AbortSignal.timeout(25_000) });
          if (!res.ok) throw new Error(`Image service returned HTTP ${res.status}.`);
          const buf = Buffer.from(await res.arrayBuffer());
          await ctx.sendMedia({ kind: 'image', buffer: buf, mimeType: 'image/jpeg', caption: prompt.slice(0, 120) });
        },
      },
      {
        name: 'weather',
        description: 'Get live weather forecast via wttr.in.',
        usage: '.weather <city>',
        category: 'Search',
        permission: 'all',
        handler: async (ctx) => {
          if (!ctx.rawArgs.trim()) {
            await ctx.reply(`Usage: ${ctx.prefix}weather <city>`);
            return;
          }
          const res = await fetch(
            `https://wttr.in/${encodeURIComponent(ctx.rawArgs.trim())}?format=%l:+%c+%t+(feels+%f),+%h+humidity,+%w`,
            { signal: AbortSignal.timeout(10_000) }
          );
          if (!res.ok) throw new Error(`Weather API returned HTTP ${res.status}.`);
          await ctx.reply((await res.text()).trim());
        },
      },
      {
        name: 'wiki',
        aliases: ['wikipedia'],
        description: 'Fetch a concise Wikipedia summary.',
        usage: '.wiki <topic>',
        category: 'Search',
        permission: 'all',
        handler: async (ctx) => {
          if (!ctx.rawArgs.trim()) {
            await ctx.reply(`Usage: ${ctx.prefix}wiki <topic>`);
            return;
          }
          const data = await fetchJsonSafe<{ title?: string; extract?: string; content_urls?: { desktop?: { page?: string } } }>(
            `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(ctx.rawArgs.trim().replace(/\s+/g, '_'))}`
          );
          await ctx.reply(`*${data.title ?? ctx.rawArgs}*\n${(data.extract ?? 'No summary found.').slice(0, 1000)}\n${data.content_urls?.desktop?.page ?? ''}`);
        },
      },
      {
        name: 'define',
        aliases: ['dict', 'meaning'],
        description: 'Look up English dictionary definitions.',
        usage: '.define <word>',
        category: 'Search',
        permission: 'all',
        handler: async (ctx) => {
          const word = ctx.args[0]?.trim();
          if (!word) {
            await ctx.reply(`Usage: ${ctx.prefix}define <word>`);
            return;
          }
          const list = await fetchJsonSafe<Array<{ word?: string; meanings?: Array<{ partOfSpeech?: string; definitions?: Array<{ definition?: string }> }> }>>(
            `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`
          );
          const entry = list[0];
          const lines = (entry?.meanings ?? []).slice(0, 3).map(
            (m) => `• *${m.partOfSpeech}*: ${m.definitions?.[0]?.definition ?? ''}`
          );
          await ctx.reply(`*${entry?.word ?? word}*\n${lines.join('\n') || 'No definition found.'}`);
        },
      },
      {
        name: 'translate',
        aliases: ['tr', 'trt'],
        description: 'Translate text using MyMemory API.',
        usage: '.translate <lang> <text>',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const lang = (ctx.args[0] || 'en').toLowerCase();
          const body = ctx.args.slice(1).join(' ').trim() || ctx.quoted?.text || '';
          if (!body) {
            await ctx.reply(`Usage: ${ctx.prefix}translate <target-lang> <text>`);
            return;
          }
          const data = await fetchJsonSafe<{ responseData?: { translatedText?: string } }>(
            `https://api.mymemory.translated.net/get?q=${encodeURIComponent(body.slice(0, 450))}&langpair=autodetect|${encodeURIComponent(lang)}`
          );
          await ctx.reply(data.responseData?.translatedText || 'Translation unavailable.');
        },
      },
      {
        name: 'short',
        aliases: ['shorten', 'tinyurl'],
        description: 'Shorten an HTTP(S) URL via TinyURL.',
        usage: '.short <https://...>',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const check = validateExternalHttpUrl(ctx.rawArgs.trim());
          if (!check.ok) {
            await ctx.reply(check.error);
            return;
          }
          const res = await fetch(
            `https://tinyurl.com/api-create.php?url=${encodeURIComponent(check.url.toString())}`,
            { signal: AbortSignal.timeout(10_000) }
          );
          if (!res.ok) throw new Error(`Shortener returned HTTP ${res.status}.`);
          await ctx.reply((await res.text()).trim());
        },
      },
      {
        name: 'ss',
        aliases: ['screenshot'],
        description: 'Capture a public webpage screenshot via image.thum.io.',
        usage: '.ss <https://...>',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const check = validateExternalHttpUrl(ctx.rawArgs.trim());
          if (!check.ok) {
            await ctx.reply(check.error);
            return;
          }
          const shotUrl = `https://image.thum.io/get/width/1280/crop/800/${check.url.toString()}`;
          const res = await fetch(shotUrl, { signal: AbortSignal.timeout(20_000) });
          if (!res.ok) throw new Error(`Screenshot service returned HTTP ${res.status}.`);
          await ctx.sendMedia({
            kind: 'image',
            buffer: Buffer.from(await res.arrayBuffer()),
            mimeType: 'image/png',
            caption: check.url.hostname,
          });
        },
      },
      {
        name: 'github',
        aliases: ['gh'],
        description: 'Look up a GitHub repository or user profile.',
        usage: '.github <owner/repo or username>',
        category: 'Search',
        permission: 'all',
        handler: async (ctx) => {
          const target = ctx.rawArgs.trim();
          if (!target) {
            await ctx.reply(`Usage: ${ctx.prefix}github <user or owner/repo>`);
            return;
          }
          if (target.includes('/')) {
            const [owner, repo] = target.split('/').map((s) => s.trim());
            const r = await fetchJsonSafe<{ full_name?: string; description?: string; stargazers_count?: number; forks_count?: number; html_url?: string }>(
              `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
            );
            await ctx.reply(`*${r.full_name}*\n${r.description ?? ''}\nStars: ${r.stargazers_count ?? 0} | Forks: ${r.forks_count ?? 0}\n${r.html_url ?? ''}`);
            return;
          }
          const u = await fetchJsonSafe<{ login?: string; name?: string; public_repos?: number; followers?: number; html_url?: string }>(
            `https://api.github.com/users/${encodeURIComponent(target)}`
          );
          await ctx.reply(`*${u.login}* (${u.name ?? ''})\nRepos: ${u.public_repos ?? 0} | Followers: ${u.followers ?? 0}\n${u.html_url ?? ''}`);
        },
      },
      {
        name: 'price',
        aliases: ['crypto'],
        description: 'Fetch live cryptocurrency price in USD via CoinGecko.',
        usage: '.price <bitcoin|ethereum|solana>',
        category: 'Search',
        permission: 'all',
        handler: async (ctx) => {
          const coin = (ctx.args[0] || 'bitcoin').toLowerCase().trim();
          const data = await fetchJsonSafe<Record<string, { usd?: number; usd_24h_change?: number }>>(
            `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(coin)}&vs_currencies=usd&include_24hr_change=true`
          );
          const item = data[coin];
          if (!item?.usd) {
            await ctx.reply(`Coin "${coin}" not found on CoinGecko.`);
            return;
          }
          const change = (item.usd_24h_change ?? 0).toFixed(2);
          await ctx.reply(`*${coin.toUpperCase()}*: $${item.usd.toLocaleString('en-US')} (${change}% 24h)`);
        },
      },
      {
        name: 'quote',
        description: 'Fetch a random inspirational quote.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          const data = await fetchJsonSafe<{ quote?: string; author?: string }>('https://dummyjson.com/quotes/random');
          await ctx.reply(`"${data.quote ?? ''}"\n— ${data.author ?? 'Unknown'}`);
        },
      },
      {
        name: 'joke',
        description: 'Fetch a clean random joke.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          const j = await fetchJsonSafe<{ setup?: string; punchline?: string }>('https://official-joke-api.appspot.com/random_joke');
          await ctx.reply(`${j.setup ?? ''}\n\n${j.punchline ?? ''}`);
        },
      },
      {
        name: 'fact',
        description: 'Fetch a random fun fact.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          const f = await fetchJsonSafe<{ text?: string }>('https://uselessfacts.jsph.pl/api/v2/facts/random');
          await ctx.reply(f.text ?? 'No fact returned.');
        },
      },
      {
        name: 'dice',
        aliases: ['roll'],
        description: 'Roll a die (default 6 sides).',
        usage: '.dice [sides]',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          const sides = Math.max(2, Math.min(1000, Number(ctx.args[0]) || 6));
          const roll = crypto.randomInt(1, sides + 1);
          await ctx.reply(`Rolled d${sides}: *${roll}*`);
        },
      },
      {
        name: 'flip',
        aliases: ['coin'],
        description: 'Flip a fair coin.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          await ctx.reply(`Coin flip: *${crypto.randomInt(0, 2) === 0 ? 'HEADS' : 'TAILS'}*`);
        },
      },
      {
        name: 'pick',
        aliases: ['choose'],
        description: 'Randomly choose between comma or pipe-separated options.',
        usage: '.pick pizza | ramen | tacos',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const options = ctx.rawArgs
            .split(/[|,]/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (options.length < 2) {
            await ctx.reply(`Usage: ${ctx.prefix}pick option1 | option2 | ...`);
            return;
          }
          await ctx.reply(`Picked: *${options[crypto.randomInt(0, options.length)]}*`);
        },
      },
      {
        name: 'password',
        aliases: ['pass'],
        description: 'Generate a cryptographically random password.',
        usage: '.password [length 8-64]',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const len = Math.max(8, Math.min(64, Number(ctx.args[0]) || 16));
          const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*-_=+';
          let pw = '';
          for (let i = 0; i < len; i++) {
            pw += alphabet[crypto.randomInt(0, alphabet.length)];
          }
          await ctx.reply(pw);
        },
      },
      {
        name: 'fancy',
        aliases: ['font'],
        description: 'Style text using Unicode fonts (bold | italic | mono | script).',
        usage: '.fancy bold Hello World',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const style = (ctx.args[0] || '').toLowerCase();
          const hasStyle = style in FANCY_MAPS;
          const body = hasStyle ? ctx.args.slice(1).join(' ') : ctx.rawArgs;
          if (!body.trim()) {
            await ctx.reply(`Usage: ${ctx.prefix}fancy <bold|italic|mono|script> <text>`);
            return;
          }
          await ctx.reply(transformFancy(body.trim(), hasStyle ? style : 'bold'));
        },
      },
    ],
  };

  return [pingAndMeta, adminExtra, aiAdmin, viewOnceExtra, accountAndAfk, webTools];
}
