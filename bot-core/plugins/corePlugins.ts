import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { GoogleGenAI } from '@google/genai';
import type { VortexPlugin } from '../types.ts';
import type { VortexDatabase } from '../database.ts';
import { normalizeDigits } from '../commandParser.ts';
import { safeEvaluateArithmetic } from '../security.ts';

function formatUptime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return [h, m, r].map((n) => String(n).padStart(2, '0')).join(':');
}

export function createCorePlugins(db?: VortexDatabase): VortexPlugin[] {
  const general: VortexPlugin = {
    id: 'general',
    name: 'General & Menu',
    description: 'Core bot menu, runtime health, uptime, and owner info commands.',
    category: 'General',
    enabledByDefault: true,
    commands: [
      {
        name: 'menu',
        aliases: ['help', 'commands', 'cmds', 'start'],
        description: 'Show active plugins and commands for this account.',
        category: 'General',
        permission: 'all',
        handler: async (ctx) => {
          const summaries = ctx.getPluginSummaries().filter((p) => p.enabled);
          const lines = summaries.map(
            (p) => `*${p.name}*\n${p.commands.map((c) => `${ctx.prefix}${c}`).join(', ')}`
          );
          await ctx.reply(
            [
              `*${ctx.config.botName}* — ${ctx.config.mode.toUpperCase()} MODE`,
              `Prefix: ${ctx.prefix} | Uptime: ${formatUptime(ctx.getUptimeSeconds())}`,
              `Active plugins: ${summaries.length}`,
              '',
              ...lines,
            ].join('\n')
          );
        },
      },
      {
        name: 'alive',
        aliases: ['status'],
        description: 'Report live runtime status and capabilities.',
        category: 'General',
        permission: 'all',
        handler: async (ctx) => {
          const caps = ctx.capabilities;
          await ctx.reply(
            [
              `*${ctx.config.botName} is online*`,
              `Uptime: ${formatUptime(ctx.getUptimeSeconds())}`,
              `Mode: ${ctx.config.mode} | Receipts: ${ctx.config.readReceiptPolicy}`,
              `FFmpeg: ${caps.ffmpeg ? 'ready' : 'missing'} | FFprobe: ${caps.ffprobe ? 'ready' : 'missing'}`,
              `ImageMagick: ${caps.magick ? 'ready' : 'missing'} | AI: ${ctx.geminiApiKey ? 'configured' : 'disabled'}`,
            ].join('\n')
          );
        },
      },
      {
        name: 'runtime',
        aliases: ['uptime'],
        description: 'Display current account socket uptime.',
        category: 'General',
        permission: 'all',
        handler: async (ctx) => {
          await ctx.reply(`Runtime uptime: ${formatUptime(ctx.getUptimeSeconds())}`);
        },
      },
      {
        name: 'owner',
        description: 'Display owner identity.',
        category: 'General',
        permission: 'all',
        handler: async (ctx) => {
          await ctx.reply(
            `Owner: ${ctx.config.ownerName}${ctx.config.ownerNumber ? ` (+${ctx.config.ownerNumber})` : ''}`
          );
        },
      },
    ],
  };

  const admin: VortexPlugin = {
    id: 'admin',
    name: 'Owner & Sudo Admin',
    description: 'Manage sudo users, bot mode, command prefix, and blocked commands.',
    category: 'Admin',
    enabledByDefault: true,
    commands: [
      {
        name: 'addsudo',
        aliases: ['setsudo'],
        description: 'Grant sudo access to a phone number or quoted sender.',
        usage: '.addsudo <number>',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          const candidate =
            normalizeDigits(ctx.rawArgs) ||
            (ctx.quoted ? normalizeDigits(ctx.quoted.senderJid.split('@')[0]) : '');
          if (candidate.length < 9 || candidate.length > 15) {
            await ctx.reply(`Usage: ${ctx.prefix}addsudo <phone with country code>`);
            return;
          }
          if (ctx.config.sudoNumbers.includes(candidate)) {
            await ctx.reply(`+${candidate} is already in the sudo list.`);
            return;
          }
          ctx.updateConfig({ sudoNumbers: [...ctx.config.sudoNumbers, candidate] });
          await ctx.reply(`Added +${candidate} to sudo users.`);
        },
      },
      {
        name: 'delsudo',
        aliases: ['remsudo'],
        description: 'Revoke sudo access from a phone number.',
        usage: '.delsudo <number>',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          const candidate =
            normalizeDigits(ctx.rawArgs) ||
            (ctx.quoted ? normalizeDigits(ctx.quoted.senderJid.split('@')[0]) : '');
          if (!candidate) {
            await ctx.reply(`Usage: ${ctx.prefix}delsudo <phone number>`);
            return;
          }
          const next = ctx.config.sudoNumbers.filter((n) => normalizeDigits(n) !== candidate);
          ctx.updateConfig({ sudoNumbers: next });
          await ctx.reply(`Removed +${candidate} from sudo users.`);
        },
      },
      {
        name: 'sudolist',
        aliases: ['getsudo'],
        description: 'List configured sudo users for this account.',
        category: 'Admin',
        permission: 'sudo',
        handler: async (ctx) => {
          if (ctx.config.sudoNumbers.length === 0) {
            await ctx.reply('No sudo numbers configured.');
            return;
          }
          await ctx.reply(`Sudo users:\n${ctx.config.sudoNumbers.map((n) => `• +${n}`).join('\n')}`);
        },
      },
      {
        name: 'mode',
        description: 'Switch bot access mode between private and public.',
        usage: '.mode private | public',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          const arg = (ctx.args[0] || '').toLowerCase();
          if (arg !== 'private' && arg !== 'public') {
            await ctx.reply(`Current mode: ${ctx.config.mode}\nUsage: ${ctx.prefix}mode private | public`);
            return;
          }
          ctx.updateConfig({ mode: arg });
          await ctx.reply(`Bot mode updated to ${arg.toUpperCase()}.`);
        },
      },
      {
        name: 'setprefix',
        description: 'Change command prefix for this account.',
        usage: '.setprefix <symbol>',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          const next = ctx.args[0]?.trim();
          if (!next || next.length > 3) {
            await ctx.reply(`Usage: ${ctx.prefix}setprefix <1-3 characters>`);
            return;
          }
          ctx.updateConfig({ prefix: next });
          await ctx.reply(`Command prefix updated to "${next}".`);
        },
      },
      {
        name: 'blockcmd',
        description: 'Block or unblock a command for non-owner users.',
        usage: '.blockcmd on|off <command>',
        category: 'Admin',
        permission: 'owner',
        handler: async (ctx) => {
          const action = (ctx.args[0] || '').toLowerCase();
          const target = (ctx.args[1] || '').toLowerCase();
          if (!target || (action !== 'on' && action !== 'off')) {
            await ctx.reply(`Usage: ${ctx.prefix}blockcmd on|off <command>`);
            return;
          }
          const cur = new Set(ctx.config.blockedCommands);
          if (action === 'on') cur.add(target);
          else cur.delete(target);
          ctx.updateConfig({ blockedCommands: Array.from(cur) });
          await ctx.reply(`Command "${target}" ${action === 'on' ? 'blocked' : 'unblocked'} for non-owners.`);
        },
      },
    ],
  };

  const privacy: VortexPlugin = {
    id: 'privacy',
    name: 'Privacy & Read Receipts',
    description: 'Configure per-account read receipt policy and anti-call protection.',
    category: 'Privacy',
    enabledByDefault: true,
    commands: [
      {
        name: 'receipts',
        description: 'Inspect read receipt policy (strictly locked to never).',
        usage: '.receipts',
        category: 'Privacy',
        permission: 'owner',
        handler: async (ctx) => {
          const next = (ctx.args[0] || '').toLowerCase();
          if (next && next !== 'never') {
            await ctx.reply(
              'Read receipt policy is strictly locked to "never". WA AGENT never sends WhatsApp read receipts.'
            );
            return;
          }
          ctx.updateConfig({ readReceiptPolicy: 'never', autoReadStatus: false });
          await ctx.reply(
            'Read receipt policy: never (locked)\nWA AGENT never sends automatic or manual read receipts, and Studio Inbox only updates local state.'
          );
        },
      },
      {
        name: 'anticall',
        description: 'Toggle automatic rejection of incoming WhatsApp calls.',
        usage: '.anticall on | off',
        category: 'Privacy',
        permission: 'owner',
        handler: async (ctx) => {
          const arg = (ctx.args[0] || '').toLowerCase();
          if (arg !== 'on' && arg !== 'off') {
            await ctx.reply(`Anti-call is ${ctx.config.antiCallEnabled ? 'ON' : 'OFF'}.`);
            return;
          }
          ctx.updateConfig({ antiCallEnabled: arg === 'on' });
          await ctx.reply(`Anti-call ${arg === 'on' ? 'enabled' : 'disabled'}.`);
        },
      },
    ],
  };

  const tools: VortexPlugin = {
    id: 'tools',
    name: 'Utility Tools',
    description: 'Safe calculator, real QR generator, Base64/SHA-256 encoder, and timezone clock.',
    category: 'Tools',
    enabledByDefault: true,
    commands: [
      {
        name: 'calc',
        aliases: ['math', 'calculate'],
        description: 'Evaluate basic arithmetic safely (no eval).',
        usage: '.calc (12+8)*3',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          if (!ctx.rawArgs) {
            await ctx.reply(`Usage: ${ctx.prefix}calc (12+8)*3`);
            return;
          }
          const res = safeEvaluateArithmetic(ctx.rawArgs);
          if (!res.ok) {
            await ctx.reply(res.error);
            return;
          }
          await ctx.reply(`${ctx.rawArgs} = *${res.value}*`);
        },
      },
      {
        name: 'qr',
        description: 'Generate a real scannable QR code image.',
        usage: '.qr <text or url>',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const payload = ctx.rawArgs || ctx.quoted?.text || '';
          if (!payload) {
            await ctx.reply(`Usage: ${ctx.prefix}qr <text or url>`);
            return;
          }
          const buf = await QRCode.toBuffer(payload.slice(0, 800), {
            type: 'png',
            width: 512,
            margin: 2,
          });
          await ctx.sendMedia({
            kind: 'image',
            buffer: buf,
            mimeType: 'image/png',
            caption: `QR generated (${payload.length} chars)`,
          });
        },
      },
      {
        name: 'base64',
        aliases: ['b64'],
        description: 'Encode or decode Base64 strings.',
        usage: '.base64 enc|dec <text>',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const op = (ctx.args[0] || '').toLowerCase();
          const body = ctx.args.slice(1).join(' ') || ctx.quoted?.text || '';
          if ((op !== 'enc' && op !== 'dec') || !body) {
            await ctx.reply(`Usage: ${ctx.prefix}base64 enc|dec <text>`);
            return;
          }
          const out =
            op === 'enc'
              ? Buffer.from(body, 'utf8').toString('base64')
              : Buffer.from(body, 'base64').toString('utf8');
          await ctx.reply(out.slice(0, 3500));
        },
      },
      {
        name: 'hash',
        description: 'Compute SHA-256 digest of text.',
        usage: '.hash <text>',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const body = ctx.rawArgs || ctx.quoted?.text || '';
          if (!body) {
            await ctx.reply(`Usage: ${ctx.prefix}hash <text>`);
            return;
          }
          const digest = crypto.createHash('sha256').update(body, 'utf8').digest('hex');
          await ctx.reply(`SHA-256:\n${digest}`);
        },
      },
      {
        name: 'time',
        description: 'Display current date and time in configured timezone.',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          try {
            const formatted = new Intl.DateTimeFormat('en-GB', {
              dateStyle: 'full',
              timeStyle: 'long',
              timeZone: ctx.config.timezone || 'UTC',
            }).format(new Date());
            await ctx.reply(`${formatted} (${ctx.config.timezone})`);
          } catch {
            await ctx.reply(new Date().toISOString());
          }
        },
      },
      {
        name: 'readmore',
        description: 'Insert WhatsApp read-more break between two lines.',
        usage: '.readmore top|bottom',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const [top = 'Tap to expand', bottom = 'Hidden text'] = ctx.rawArgs.split('|');
          await ctx.reply(`${top.trim()}${'\u200E'.repeat(4001)}\n${bottom.trim()}`);
        },
      },
    ],
  };

  const ai: VortexPlugin = {
    id: 'ai',
    name: 'AI Assistant (Optional Gemini)',
    description: 'Optional Gemini assistant powered only by your own configured API key.',
    category: 'AI',
    enabledByDefault: true,
    requires: ['gemini'],
    commands: [
      {
        name: 'ai',
        aliases: ['ask', 'riri', 'gpt'],
        description: 'Ask the optional Gemini AI assistant.',
        usage: '.ai <question>',
        category: 'AI',
        permission: 'all',
        requires: ['gemini'],
        handler: async (ctx) => {
          if (!ctx.aiGenerate && !ctx.geminiApiKey) {
            await ctx.reply(
              'AI module is optional and currently unconfigured. Open Settings → AI Intelligence → AI Provider Center to add a free or BYOK provider. All non-AI bot features remain active.'
            );
            return;
          }
          let allowList: string[] = [];
          let denyList: string[] = [];
          let permReadFailed = false;
          if (db) {
            try {
              const rawAllow = JSON.parse(db.getKv(`ai_allow:${ctx.accountId}`) || '[]');
              allowList = Array.isArray(rawAllow) ? rawAllow.map((v) => String(v).trim()).filter(Boolean) : [];
            } catch {
              allowList = [];
            }
            try {
              const rawDeny = JSON.parse(db.getKv(`ai_deny:${ctx.accountId}`) || '[]');
              if (!Array.isArray(rawDeny)) permReadFailed = true;
              else denyList = rawDeny.map((v) => String(v).trim()).filter(Boolean);
            } catch {
              permReadFailed = true;
            }
          }
          const matchesEntry = (list: string[]): boolean => {
            if (list.includes(ctx.chatId) || list.includes(ctx.senderJid)) return true;
            if (ctx.senderDigits) {
              return list.some((entry) => entry === ctx.senderDigits || entry.replace(/:\d+/, '').replace(/\D+/g, '') === ctx.senderDigits);
            }
            return false;
          };
          const isDenied = !ctx.isOwner && (permReadFailed || matchesEntry(denyList));
          if (isDenied) {
            await ctx.reply(
              permReadFailed
                ? 'AI access temporarily denied (permission list verification failed).'
                : 'AI access is denied for this user/chat by owner settings.'
            );
            return;
          }
          const isAllowed = matchesEntry(allowList);
          if (ctx.isGroup && ctx.config.aiGroupMode === 'off' && !ctx.isOwner && !isAllowed) {
            await ctx.reply('AI replies are disabled in groups by owner settings.');
            return;
          }
          if (ctx.isGroup && ctx.config.aiGroupMode === 'private' && !ctx.isSudo && !isAllowed) {
            await ctx.reply('AI is restricted to owner/sudo inside groups.');
            return;
          }
          const prompt = ctx.rawArgs || ctx.quoted?.text || '';
          if (!prompt) {
            await ctx.reply(`Usage: ${ctx.prefix}ai <your question>`);
            return;
          }
          const sysInst = `You are ${ctx.config.aiName}, an optional AI assistant inside the ${ctx.config.botName} WhatsApp bot. Be concise, accurate, and helpful.`;
          if (ctx.aiGenerate) {
            const routed = await ctx.aiGenerate({
              prompt: prompt.slice(0, 2000),
              systemInstruction: sysInst,
              isPrivateChat: !ctx.isGroup,
            });
            if (!routed.ok || !routed.text) {
              await ctx.reply(routed.error || 'No eligible AI provider is available right now.');
              return;
            }
            await ctx.reply(routed.text);
            return;
          }
          const client = new GoogleGenAI({
            apiKey: ctx.geminiApiKey!,
            httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
          });
          const interaction = await client.interactions.create({
            model: 'gemini-helium',
            input: prompt.slice(0, 2000),
            system_instruction: sysInst,
            generation_config: { thinking_level: 'low' },
            store: false,
          });
          const answer = interaction.output_text?.trim();
          await ctx.reply(answer || 'AI returned an empty response.');
        },
      },
    ],
  };

  return [general, admin, privacy, tools, ai];
}
