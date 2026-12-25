import type { VortexPlugin } from '../types.ts';
import type { VortexDatabase } from '../database.ts';
import { normalizeDigits } from '../commandParser.ts';

const TOXIC_TERMS = ['scam', 'phishing', 'free-crypto-dm'];
const URL_REGEX = /https?:\/\/\S+|chat\.whatsapp\.com\/\S+/i;

function resolveTargetJid(rawArgs: string, quotedSender?: string): string | null {
  if (quotedSender && quotedSender.includes('@')) return quotedSender;
  const digits = normalizeDigits(rawArgs);
  if (digits.length >= 9 && digits.length <= 15) {
    return `${digits}@s.whatsapp.net`;
  }
  return null;
}

export function createGroupPlugins(db: VortexDatabase): VortexPlugin[] {
  const recentCounts = new Map<string, number[]>();

  const group: VortexPlugin = {
    id: 'group',
    name: 'Group Management',
    description: 'Admin tools: kick, add, promote, demote, mute, unmute, tagall, invite link, and delete.',
    category: 'Group',
    enabledByDefault: true,
    commands: [
      {
        name: 'kick',
        aliases: ['remove'],
        description: 'Remove a member from the group.',
        usage: '.kick <number or reply>',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          const target = resolveTargetJid(ctx.rawArgs, ctx.quoted?.senderJid);
          if (!target) {
            await ctx.reply(`Reply to a message or pass a phone number: ${ctx.prefix}kick <number>`);
            return;
          }
          await ctx.groupOps.updateParticipants(ctx.chatId, [target], 'remove');
          await ctx.reply(`Removed @${target.split('@')[0]}.`);
        },
      },
      {
        name: 'add',
        description: 'Add a phone number to the group.',
        usage: '.add <number>',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          const target = resolveTargetJid(ctx.rawArgs);
          if (!target) {
            await ctx.reply(`Usage: ${ctx.prefix}add <phone with country code>`);
            return;
          }
          await ctx.groupOps.updateParticipants(ctx.chatId, [target], 'add');
          await ctx.reply(`Invited +${target.split('@')[0]}.`);
        },
      },
      {
        name: 'promote',
        description: 'Promote a group member to admin.',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          const target = resolveTargetJid(ctx.rawArgs, ctx.quoted?.senderJid);
          if (!target) {
            await ctx.reply(`Reply to a user or run ${ctx.prefix}promote <number>.`);
            return;
          }
          await ctx.groupOps.updateParticipants(ctx.chatId, [target], 'promote');
          await ctx.reply(`Promoted +${target.split('@')[0]} to admin.`);
        },
      },
      {
        name: 'demote',
        description: 'Remove admin privileges from a group member.',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          const target = resolveTargetJid(ctx.rawArgs, ctx.quoted?.senderJid);
          if (!target) {
            await ctx.reply(`Reply to an admin or run ${ctx.prefix}demote <number>.`);
            return;
          }
          await ctx.groupOps.updateParticipants(ctx.chatId, [target], 'demote');
          await ctx.reply(`Demoted +${target.split('@')[0]}.`);
        },
      },
      {
        name: 'mute',
        description: 'Restrict group messaging to admins only.',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          await ctx.groupOps.updateSetting(ctx.chatId, 'announcement');
          await ctx.reply('Group is now muted (admins only).');
        },
      },
      {
        name: 'unmute',
        description: 'Allow all group members to send messages.',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          await ctx.groupOps.updateSetting(ctx.chatId, 'not_announcement');
          await ctx.reply('Group is now unmuted.');
        },
      },
      {
        name: 'linkgroup',
        aliases: ['gclink', 'link', 'invite', 'grouplink'],
        description: 'Retrieve the group invite link.',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          const code = await ctx.groupOps.getInviteCode(ctx.chatId);
          if (!code) {
            await ctx.reply('Could not fetch invite link (bot must be group admin).');
            return;
          }
          await ctx.reply(`https://chat.whatsapp.com/${code}`);
        },
      },
      {
        name: 'tagall',
        aliases: ['everyone'],
        description: 'List all members in the current group.',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          const meta = await ctx.groupOps.getMetadata(ctx.chatId);
          if (!meta) {
            await ctx.reply('Group metadata unavailable.');
            return;
          }
          const lines = meta.participants.map((p) => `• @${p.id.split('@')[0]}`);
          await ctx.reply(
            `${ctx.rawArgs ? `${ctx.rawArgs}\n\n` : ''}*${meta.subject}* (${meta.participants.length})\n${lines.join('\n')}`
          );
        },
      },
      {
        name: 'dlt',
        aliases: ['del', 'delete'],
        description: 'Delete a quoted message.',
        category: 'Group',
        permission: 'group_admin',
        handler: async (ctx) => {
          if (!ctx.quoted) {
            await ctx.reply(`Reply to a message with ${ctx.prefix}dlt.`);
            return;
          }
          await ctx.groupOps.deleteMessage(ctx.chatId, {
            id: ctx.quoted.waMessageId,
            remoteJid: ctx.chatId,
            participant: ctx.quoted.senderJid,
            fromMe: false,
          });
        },
      },
    ],
  };

  const guard: VortexPlugin = {
    id: 'group-guard',
    name: 'Group Guard & Moderation',
    description: 'SQLite-persisted antilink, antispam, antitoxic, antifake, PDM, and warning counters.',
    category: 'Moderation',
    enabledByDefault: true,
    onMessage: async (ctx) => {
      if (!ctx.isGroup || ctx.isFromMe || ctx.isSudo) return false;
      const policy = db.getGroupPolicy(ctx.accountId, ctx.chatId);

      if (policy.antilink && URL_REGEX.test(ctx.text)) {
        await ctx.deleteMessage().catch(() => undefined);
        const warns = db.incrementWarn(ctx.accountId, ctx.chatId, ctx.senderJid);
        await ctx.reply(
          `Link blocked for +${ctx.senderDigits}. Warning ${warns}/${ctx.config.warnLimit}.`
        );
        return true;
      }

      if (policy.antitoxic) {
        const lower = ctx.text.toLowerCase();
        if (TOXIC_TERMS.some((term) => lower.includes(term))) {
          await ctx.deleteMessage().catch(() => undefined);
          await ctx.reply(`Message removed by anti-toxic filter (+${ctx.senderDigits}).`);
          return true;
        }
      }

      if (policy.antispam) {
        const key = `${ctx.accountId}:${ctx.chatId}:${ctx.senderJid}`;
        const now = Date.now();
        const hits = (recentCounts.get(key) ?? []).filter((t) => now - t < 6000);
        hits.push(now);
        recentCounts.set(key, hits);
        if (hits.length >= 6) {
          recentCounts.set(key, []);
          const warns = db.incrementWarn(ctx.accountId, ctx.chatId, ctx.senderJid);
          await ctx.reply(`Spam detected (+${ctx.senderDigits}). Warning ${warns}/${ctx.config.warnLimit}.`);
          return true;
        }
      }

      return false;
    },
    commands: [
      {
        name: 'antilink',
        description: 'Toggle automatic removal of links in this group.',
        usage: '.antilink on | off',
        category: 'Moderation',
        permission: 'group_admin',
        handler: async (ctx) => {
          const mode = (ctx.args[0] || '').toLowerCase();
          if (mode !== 'on' && mode !== 'off') {
            const p = db.getGroupPolicy(ctx.accountId, ctx.chatId);
            await ctx.reply(`Anti-link is ${p.antilink ? 'ON' : 'OFF'}.`);
            return;
          }
          db.updateGroupPolicy(ctx.accountId, ctx.chatId, { antilink: mode === 'on' });
          await ctx.reply(`Anti-link ${mode === 'on' ? 'enabled' : 'disabled'} for this group.`);
        },
      },
      {
        name: 'antispam',
        description: 'Toggle flood/spam protection in this group.',
        usage: '.antispam on | off',
        category: 'Moderation',
        permission: 'group_admin',
        handler: async (ctx) => {
          const mode = (ctx.args[0] || '').toLowerCase();
          if (mode !== 'on' && mode !== 'off') {
            const p = db.getGroupPolicy(ctx.accountId, ctx.chatId);
            await ctx.reply(`Anti-spam is ${p.antispam ? 'ON' : 'OFF'}.`);
            return;
          }
          db.updateGroupPolicy(ctx.accountId, ctx.chatId, { antispam: mode === 'on' });
          await ctx.reply(`Anti-spam ${mode === 'on' ? 'enabled' : 'disabled'} for this group.`);
        },
      },
      {
        name: 'antitoxic',
        description: 'Toggle keyword moderation filter in this group.',
        usage: '.antitoxic on | off',
        category: 'Moderation',
        permission: 'group_admin',
        handler: async (ctx) => {
          const mode = (ctx.args[0] || '').toLowerCase();
          if (mode !== 'on' && mode !== 'off') {
            const p = db.getGroupPolicy(ctx.accountId, ctx.chatId);
            await ctx.reply(`Anti-toxic is ${p.antitoxic ? 'ON' : 'OFF'}.`);
            return;
          }
          db.updateGroupPolicy(ctx.accountId, ctx.chatId, { antitoxic: mode === 'on' });
          await ctx.reply(`Anti-toxic ${mode === 'on' ? 'enabled' : 'disabled'} for this group.`);
        },
      },
      {
        name: 'antifake',
        description: 'Configure allowed country code prefixes for newcomers.',
        usage: '.antifake on 62 1 | off | list',
        category: 'Moderation',
        permission: 'group_admin',
        handler: async (ctx) => {
          const sub = (ctx.args[0] || '').toLowerCase();
          if (sub === 'off') {
            db.updateGroupPolicy(ctx.accountId, ctx.chatId, { antifakePrefixes: [] });
            await ctx.reply('Anti-fake disabled.');
            return;
          }
          if (sub === 'on') {
            const codes = ctx.args.slice(1).map(normalizeDigits).filter(Boolean);
            db.updateGroupPolicy(ctx.accountId, ctx.chatId, { antifakePrefixes: codes });
            await ctx.reply(`Anti-fake allowed prefixes: ${codes.join(', ') || 'none'}`);
            return;
          }
          const p = db.getGroupPolicy(ctx.accountId, ctx.chatId);
          await ctx.reply(`Anti-fake prefixes: ${p.antifakePrefixes.join(', ') || 'disabled'}`);
        },
      },
      {
        name: 'pdm',
        description: 'Toggle promote/demote announcements.',
        usage: '.pdm on | off',
        category: 'Moderation',
        permission: 'group_admin',
        handler: async (ctx) => {
          const mode = (ctx.args[0] || '').toLowerCase();
          if (mode !== 'on' && mode !== 'off') {
            const p = db.getGroupPolicy(ctx.accountId, ctx.chatId);
            await ctx.reply(`PDM is ${p.pdm ? 'ON' : 'OFF'}.`);
            return;
          }
          db.updateGroupPolicy(ctx.accountId, ctx.chatId, { pdm: mode === 'on' });
          await ctx.reply(`PDM announcements ${mode === 'on' ? 'enabled' : 'disabled'}.`);
        },
      },
      {
        name: 'warn',
        description: 'Add a warning to a group member (persisted in SQLite).',
        category: 'Moderation',
        permission: 'group_admin',
        handler: async (ctx) => {
          const target = resolveTargetJid(ctx.rawArgs, ctx.quoted?.senderJid);
          if (!target) {
            await ctx.reply(`Reply to a user or pass a number: ${ctx.prefix}warn <number>`);
            return;
          }
          const count = db.incrementWarn(ctx.accountId, ctx.chatId, target);
          await ctx.reply(`Warned +${target.split('@')[0]} (${count}/${ctx.config.warnLimit}).`);
        },
      },
      {
        name: 'warns',
        aliases: ['warnings'],
        description: 'Check current warning count for a user.',
        category: 'Moderation',
        permission: 'group',
        handler: async (ctx) => {
          const target = resolveTargetJid(ctx.rawArgs, ctx.quoted?.senderJid) ?? ctx.senderJid;
          const count = db.getWarnCount(ctx.accountId, ctx.chatId, target);
          await ctx.reply(`Warnings for +${target.split('@')[0]}: ${count}/${ctx.config.warnLimit}`);
        },
      },
      {
        name: 'resetwarn',
        description: 'Clear warnings for a group member.',
        category: 'Moderation',
        permission: 'group_admin',
        handler: async (ctx) => {
          const target = resolveTargetJid(ctx.rawArgs, ctx.quoted?.senderJid);
          if (!target) {
            await ctx.reply(`Reply to a user or pass a number.`);
            return;
          }
          db.resetWarn(ctx.accountId, ctx.chatId, target);
          await ctx.reply(`Cleared warnings for +${target.split('@')[0]}.`);
        },
      },
    ],
  };

  return [group, guard];
}
