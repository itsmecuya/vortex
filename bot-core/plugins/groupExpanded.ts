import type { VortexPlugin } from '../types.ts';
import type { VortexDatabase } from '../database.ts';
import { normalizeDigits } from '../commandParser.ts';

interface VoteState {
  question: string;
  yes: Set<string>;
  no: Set<string>;
}

export function createGroupExpandedPlugins(db: VortexDatabase): VortexPlugin[] {
  const activeVotes = new Map<string, VoteState>();

  const groupExtra: VortexPlugin = {
    id: 'group-extra',
    name: 'Advanced Group Controls',
    description: 'Tempkick, mute/unmute aliases, hidetag, tagadmins, resetlink, subject/desc/icon, antiword, filters, polls, and voting.',
    category: 'Group',
    enabledByDefault: true,
    onMessage: async (ctx) => {
      if (!ctx.isGroup || ctx.isFromMe) return false;
      const lower = ctx.text.trim().toLowerCase();
      if (!lower) return false;

      // Per-group auto-response filters stored in SQLite kv_settings
      const filtersRaw = db.getKv(`filters:${ctx.accountId}:${ctx.chatId}`);
      if (filtersRaw) {
        const filters = JSON.parse(filtersRaw) as Record<string, string>;
        if (Object.prototype.hasOwnProperty.call(filters, lower)) {
          await ctx.reply(filters[lower]);
          return true;
        }
      }

      // Per-group antiword moderation list
      if (!ctx.isSudo) {
        const wordsRaw = db.getKv(`antiword:${ctx.accountId}:${ctx.chatId}`);
        if (wordsRaw) {
          const words = JSON.parse(wordsRaw) as string[];
          if (words.some((w) => w && lower.includes(w.toLowerCase()))) {
            await ctx.deleteMessage().catch(() => undefined);
            const warns = db.incrementWarn(ctx.accountId, ctx.chatId, ctx.senderJid);
            await ctx.reply(`Blocked word removed (+${ctx.senderDigits}). Warning ${warns}/${ctx.config.warnLimit}.`);
            return true;
          }
        }
      }

      return false;
    },
    commands: [
      {
        name: 'close',
        aliases: ['lock'],
        description: 'Restrict group chat to admins only.',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          await ctx.groupOps.updateSetting(ctx.chatId, 'announcement');
          await ctx.reply('Group closed (admins only).');
        },
      },
      {
        name: 'open',
        aliases: ['unlock'],
        description: 'Open group chat for all members.',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          await ctx.groupOps.updateSetting(ctx.chatId, 'not_announcement');
          await ctx.reply('Group opened for all members.');
        },
      },
      {
        name: 'tempkick',
        aliases: ['tkick'],
        description: 'Temporarily remove a member for N minutes and re-invite automatically.',
        usage: '.tempkick <minutes> <number or reply>',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          const parsedMin = Number(ctx.args[0]);
          const validMin = Number.isFinite(parsedMin) && parsedMin >= 1 && parsedMin <= 60;
          const minutes = validMin ? Math.floor(parsedMin) : 0;
          const digits = normalizeDigits(ctx.args.slice(1).join(''));
          const target = ctx.quoted?.senderJid || (digits.length >= 9 ? `${digits}@s.whatsapp.net` : '');
          if (!validMin || !target) {
            await ctx.reply(`Usage: ${ctx.prefix}tempkick <1-60 min> <number or reply>`);
            return;
          }
          await ctx.groupOps.updateParticipants(ctx.chatId, [target], 'remove');
          await ctx.reply(`Removed +${target.split('@')[0]} for ${minutes} min.`);
          setTimeout(() => {
            void ctx.groupOps.updateParticipants(ctx.chatId, [target], 'add').catch(() => undefined);
          }, minutes * 60_000).unref?.();
        },
      },
      {
        name: 'kickall',
        aliases: ['removeall'],
        description: 'Remove all non-admin participants (requires explicit CONFIRM argument).',
        usage: '.kickall CONFIRM',
        category: 'Group',
        permission: 'owner',
        handler: async (ctx) => {
          if (ctx.args[0] !== 'CONFIRM') {
            await ctx.reply(`Safety check: run ${ctx.prefix}kickall CONFIRM to remove all non-admin members.`);
            return;
          }
          const meta = await ctx.groupOps.getMetadata(ctx.chatId);
          if (!meta) {
            await ctx.reply('Group metadata unavailable.');
            return;
          }
          const targets = meta.participants.filter((p) => !p.admin).map((p) => p.id);
          if (targets.length === 0) {
            await ctx.reply('No non-admin members to remove.');
            return;
          }
          await ctx.groupOps.updateParticipants(ctx.chatId, targets, 'remove');
          await ctx.reply(`Removed ${targets.length} non-admin member(s).`);
        },
      },
      {
        name: 'sort',
        aliases: ['inactive'],
        description: 'List group members and count admins vs regular participants.',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          const meta = await ctx.groupOps.getMetadata(ctx.chatId);
          if (!meta) {
            await ctx.reply('Group metadata unavailable.');
            return;
          }
          const admins = meta.participants.filter((p) => p.admin).length;
          await ctx.reply(`*${meta.subject}*\nTotal members: ${meta.participants.length}\nAdmins: ${admins}\nMembers: ${meta.participants.length - admins}`);
        },
      },
      {
        name: 'hidetag',
        aliases: ['announce', 'tag'],
        description: 'Send a group announcement message.',
        usage: '.hidetag <message>',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          const text = ctx.rawArgs.trim() || ctx.quoted?.text || '';
          if (!text) {
            await ctx.reply(`Usage: ${ctx.prefix}hidetag <announcement>`);
            return;
          }
          await ctx.reply(text);
        },
      },
      {
        name: 'tagadmins',
        aliases: ['admins'],
        description: 'List all admins in this group.',
        category: 'Group',
        permission: 'group',
        handler: async (ctx) => {
          const meta = await ctx.groupOps.getMetadata(ctx.chatId);
          if (!meta) {
            await ctx.reply('Group metadata unavailable.');
            return;
          }
          const admins = meta.participants.filter((p) => p.admin);
          await ctx.reply(`*Group Admins (${admins.length})*\n${admins.map((a) => `• @${a.id.split('@')[0]}`).join('\n')}`);
        },
      },
      {
        name: 'resetlink',
        aliases: ['revokelink'],
        description: 'Revoke and generate a new group invite link.',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          if (!ctx.groupOps.revokeInviteCode) {
            await ctx.reply('Revoking group invite link requires a live connected WhatsApp socket.');
            return;
          }
          const code = await ctx.groupOps.revokeInviteCode(ctx.chatId);
          await ctx.reply(code ? `New invite link: https://chat.whatsapp.com/${code}` : 'Could not reset invite link.');
        },
      },
      {
        name: 'gname',
        description: 'Update the group subject/name.',
        usage: '.gname <new name>',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          if (!ctx.rawArgs.trim()) {
            await ctx.reply(`Usage: ${ctx.prefix}gname <new group name>`);
            return;
          }
          if (!ctx.groupOps.updateSubject) {
            await ctx.reply('Updating group name requires a live connected WhatsApp socket.');
            return;
          }
          await ctx.groupOps.updateSubject(ctx.chatId, ctx.rawArgs.trim().slice(0, 100));
          await ctx.reply(`Group name updated to "${ctx.rawArgs.trim().slice(0, 100)}".`);
        },
      },
      {
        name: 'gdesc',
        description: 'Update the group description.',
        usage: '.gdesc <new description>',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          if (!ctx.rawArgs.trim()) {
            await ctx.reply(`Usage: ${ctx.prefix}gdesc <description>`);
            return;
          }
          if (!ctx.groupOps.updateDescription) {
            await ctx.reply('Updating group description requires a live connected WhatsApp socket.');
            return;
          }
          await ctx.groupOps.updateDescription(ctx.chatId, ctx.rawArgs.trim().slice(0, 512));
          await ctx.reply('Group description updated.');
        },
      },
      {
        name: 'setgpp',
        description: 'Update group icon from a quoted image.',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          if (!ctx.groupOps.updatePicture) {
            await ctx.reply('Updating group icon requires a live connected WhatsApp socket.');
            return;
          }
          let media = null;
          try {
            media = (await ctx.downloadMedia('current')) ?? (await ctx.downloadMedia('quoted'));
          } catch (err) {
            await ctx.reply(`Cannot download image for ${ctx.prefix}setgpp: ${err instanceof Error ? err.message : 'Download failed.'}`);
            return;
          }
          if (!media || media.kind !== 'IMAGE') {
            await ctx.reply(`Reply to an image with ${ctx.prefix}setgpp.`);
            return;
          }
          await ctx.groupOps.updatePicture(ctx.chatId, media.buffer);
          await ctx.reply('Group profile picture updated.');
        },
      },
      {
        name: 'antiword',
        description: 'Manage blocked words list in this group (add|del|list|clear).',
        usage: '.antiword add|del|list|clear <word>',
        category: 'Moderation',
        permission: 'group_admin',
        handler: async (ctx) => {
          const key = `antiword:${ctx.accountId}:${ctx.chatId}`;
          const list = new Set<string>(JSON.parse(db.getKv(key) || '[]') as string[]);
          const sub = (ctx.args[0] || 'list').toLowerCase();
          const word = ctx.args.slice(1).join(' ').trim().toLowerCase();
          if (sub === 'add' && word) {
            list.add(word);
            db.setKv(key, JSON.stringify(Array.from(list)));
            await ctx.reply(`Added blocked word "${word}".`);
          } else if (sub === 'del' && word) {
            list.delete(word);
            db.setKv(key, JSON.stringify(Array.from(list)));
            await ctx.reply(`Removed blocked word "${word}".`);
          } else if (sub === 'clear') {
            db.setKv(key, '[]');
            await ctx.reply('Cleared blocked words list.');
          } else {
            await ctx.reply(`Blocked words (${list.size}): ${Array.from(list).join(', ') || 'none'}`);
          }
        },
      },
      {
        name: 'filter',
        description: 'Save a per-group auto-reply trigger.',
        usage: '.filter <trigger> | <reply>',
        category: 'Moderation',
        permission: 'group_admin',
        handler: async (ctx) => {
          const [triggerRaw, ...rest] = ctx.rawArgs.split('|');
          const trigger = triggerRaw?.trim().toLowerCase();
          const reply = rest.join('|').trim();
          if (!trigger || !reply) {
            await ctx.reply(`Usage: ${ctx.prefix}filter <trigger> | <reply text>`);
            return;
          }
          const key = `filters:${ctx.accountId}:${ctx.chatId}`;
          const map = JSON.parse(db.getKv(key) || '{}') as Record<string, string>;
          map[trigger] = reply;
          db.setKv(key, JSON.stringify(map));
          await ctx.reply(`Filter saved: "${trigger}" -> "${reply}"`);
        },
      },
      {
        name: 'stop',
        aliases: ['delfilter'],
        description: 'Delete a saved auto-reply trigger.',
        usage: '.stop <trigger>',
        category: 'Moderation',
        permission: 'group_admin',
        handler: async (ctx) => {
          const trigger = ctx.rawArgs.trim().toLowerCase();
          const key = `filters:${ctx.accountId}:${ctx.chatId}`;
          const map = JSON.parse(db.getKv(key) || '{}') as Record<string, string>;
          if (!trigger || !Object.prototype.hasOwnProperty.call(map, trigger)) {
            await ctx.reply('Filter not found.');
            return;
          }
          delete map[trigger];
          db.setKv(key, JSON.stringify(map));
          await ctx.reply(`Removed filter "${trigger}".`);
        },
      },
      {
        name: 'filters',
        description: 'List all saved auto-reply triggers in this group.',
        category: 'Moderation',
        permission: 'group',
        handler: async (ctx) => {
          const key = `filters:${ctx.accountId}:${ctx.chatId}`;
          const map = JSON.parse(db.getKv(key) || '{}') as Record<string, string>;
          const keys = Object.keys(map);
          if (keys.length === 0) {
            await ctx.reply('No filters configured in this group.');
            return;
          }
          await ctx.reply(`Active filters:\n${keys.map((k) => `• ${k}`).join('\n')}`);
        },
      },
      {
        name: 'poll',
        description: 'Create a native WhatsApp poll.',
        usage: '.poll Question | Opt1 | Opt2',
        category: 'Group',
        permission: 'group',
        handler: async (ctx) => {
          const parts = ctx.rawArgs.split('|').map((s) => s.trim()).filter(Boolean);
          if (parts.length < 3) {
            await ctx.reply(`Usage: ${ctx.prefix}poll Question | Option 1 | Option 2`);
            return;
          }
          const [question, ...options] = parts;
          if (!ctx.groupOps.sendPoll) {
            await ctx.reply(`Poll preview (connect WhatsApp to broadcast natively):\n*${question}*\n${options.map((o, i) => `${i + 1}. ${o}`).join('\n')}`);
            return;
          }
          await ctx.groupOps.sendPoll(ctx.chatId, question, options.slice(0, 10), 1);
        },
      },
      {
        name: 'vote',
        description: 'Run a quick yes/no group vote (.vote <q> | yes | no | result | end).',
        usage: '.vote <question | yes | no | result | end>',
        category: 'Group',
        permission: 'group',
        handler: async (ctx) => {
          const key = `${ctx.accountId}:${ctx.chatId}`;
          const arg = ctx.rawArgs.trim();
          const lower = arg.toLowerCase();
          const current = activeVotes.get(key);

          if (!arg) {
            await ctx.reply(
              current
                ? `Active vote: *${current.question}*\nYes: ${current.yes.size} | No: ${current.no.size}`
                : `Usage: ${ctx.prefix}vote <question>`
            );
            return;
          }
          if (lower === 'yes' || lower === 'no') {
            if (!current) {
              await ctx.reply('No active vote in this group.');
              return;
            }
            current.yes.delete(ctx.senderJid);
            current.no.delete(ctx.senderJid);
            if (lower === 'yes') current.yes.add(ctx.senderJid);
            else current.no.add(ctx.senderJid);
            await ctx.reply(`Recorded vote (${lower.toUpperCase()}). Yes: ${current.yes.size} | No: ${current.no.size}`);
            return;
          }
          if (lower === 'result') {
            await ctx.reply(
              current
                ? `*${current.question}*\nYes: ${current.yes.size} | No: ${current.no.size}`
                : 'No active vote.'
            );
            return;
          }
          if (lower === 'end') {
            if (!ctx.isGroupAdmin && !ctx.isSudo) {
              await ctx.reply('Only group admins can end a vote.');
              return;
            }
            activeVotes.delete(key);
            await ctx.reply(
              current
                ? `Vote ended: *${current.question}*\nFinal — Yes: ${current.yes.size} | No: ${current.no.size}`
                : 'No active vote to end.'
            );
            return;
          }
          activeVotes.set(key, { question: arg, yes: new Set(), no: new Set() });
          await ctx.reply(`*Vote started:* ${arg}\nReply with ${ctx.prefix}vote yes or ${ctx.prefix}vote no.`);
        },
      },
    ],
  };

  return [groupExtra];
}
