import type {
  BotPlatformCapabilities,
  PluginCommandContext,
  PluginCommandSpec,
  VortexPlugin,
} from './types.ts';
import { checkCommandPermission } from './commandParser.ts';
import { RedactedLogger, sanitizeErrorMessage } from './logger.ts';

interface RegisteredCommand {
  plugin: VortexPlugin;
  spec: PluginCommandSpec & {
    handler: (ctx: PluginCommandContext) => Promise<void>;
  };
}

export class PluginEngine {
  private plugins = new Map<string, VortexPlugin>();
  private commands = new Map<string, RegisteredCommand>();
  private readonly logger: RedactedLogger;

  constructor(logger: RedactedLogger) {
    this.logger = logger;
  }

  register(plugin: VortexPlugin): void {
    if (this.plugins.has(plugin.id)) {
      this.logger.warn('PluginEngine', `Plugin "${plugin.id}" already registered; overwriting.`);
    }
    this.plugins.set(plugin.id, plugin);

    for (const cmd of plugin.commands) {
      const entry: RegisteredCommand = { plugin, spec: cmd };
      this.commands.set(cmd.name.toLowerCase(), entry);
      for (const alias of cmd.aliases ?? []) {
        const key = alias.toLowerCase();
        if (!this.commands.has(key)) {
          this.commands.set(key, entry);
        }
      }
    }
  }

  registerAll(list: VortexPlugin[]): void {
    for (const plugin of list) {
      this.register(plugin);
    }
    this.logger.info(
      'PluginEngine',
      `Registered ${this.plugins.size} plugins (${this.getUniqueCommands().length} unique commands).`
    );
  }

  getPlugins(): VortexPlugin[] {
    return Array.from(this.plugins.values());
  }

  getUniqueCommands(): Array<{ pluginId: string; spec: PluginCommandSpec }> {
    const seen = new Set<string>();
    const out: Array<{ pluginId: string; spec: PluginCommandSpec }> = [];
    for (const reg of this.commands.values()) {
      if (seen.has(`${reg.plugin.id}:${reg.spec.name}`)) continue;
      seen.add(`${reg.plugin.id}:${reg.spec.name}`);
      out.push({ pluginId: reg.plugin.id, spec: reg.spec });
    }
    return out;
  }

  isPluginEnabled(pluginId: string, accountPluginStates: Record<string, boolean>): boolean {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) return false;
    if (typeof accountPluginStates[pluginId] === 'boolean') {
      return accountPluginStates[pluginId];
    }
    return plugin.enabledByDefault;
  }

  getPluginSummaries(
    accountPluginStates: Record<string, boolean>,
    capabilities: BotPlatformCapabilities
  ) {
    return this.getPlugins().map((plugin) => {
      const missingDeps = (plugin.requires ?? []).filter((req) => {
        if (req === 'gemini') return !capabilities.geminiAvailable;
        if (req === 'ffmpeg') return !capabilities.ffmpeg;
        if (req === 'ffprobe') return !capabilities.ffprobe;
        if (req === 'magick') return !capabilities.magick;
        if (req === 'yt-dlp') return !capabilities.ytDlp;
        return false;
      });
      return {
        id: plugin.id,
        name: plugin.name,
        description: plugin.description,
        category: plugin.category,
        enabled: this.isPluginEnabled(plugin.id, accountPluginStates),
        requires: plugin.requires ?? [],
        missingDeps,
        commands: plugin.commands.map((c) => ({
          name: c.name,
          aliases: c.aliases ?? [],
          description: c.description,
          usage: c.usage ?? '',
          permission: c.permission,
        })),
      };
    });
  }

  async runMessageHooks(
    ctx: Parameters<NonNullable<VortexPlugin['onMessage']>>[0],
    accountPluginStates: Record<string, boolean>
  ): Promise<boolean> {
    for (const plugin of this.plugins.values()) {
      if (!plugin.onMessage) continue;
      if (!this.isPluginEnabled(plugin.id, accountPluginStates)) continue;
      try {
        const stopped = await plugin.onMessage(ctx);
        if (stopped) return true;
      } catch (err) {
        this.logger.error(
          'PluginEngine',
          `onMessage hook error in plugin "${plugin.id}": ${sanitizeErrorMessage(err)}`,
          ctx.accountId
        );
      }
    }
    return false;
  }

  hasCommand(commandName: string): boolean {
    return this.commands.has(commandName.toLowerCase());
  }

  async dispatch(
    commandName: string,
    ctx: PluginCommandContext,
    accountPluginStates: Record<string, boolean>
  ): Promise<{ handled: boolean; pluginId?: string; error?: string }> {
    const reg = this.commands.get(commandName.toLowerCase());
    if (!reg) {
      return { handled: false };
    }

    if (!this.isPluginEnabled(reg.plugin.id, accountPluginStates)) {
      return { handled: false };
    }

    const perm = checkCommandPermission({
      spec: reg.spec,
      config: ctx.config,
      isOwner: ctx.isOwner,
      isSudo: ctx.isSudo,
      isDeveloper: ctx.isDeveloper,
      isGroup: ctx.isGroup,
      isGroupAdmin: ctx.isGroupAdmin,
    });
    if (!perm.allowed) {
      // Silently ignore non-sudo messages in private mode to avoid spamming chats
      if (ctx.config.mode !== 'private' || ctx.isSudo || ctx.isOwner || ctx.isDeveloper) {
        await ctx.reply(perm.reason ?? 'Permission denied.');
      }
      return { handled: true, pluginId: reg.plugin.id };
    }

    try {
      if (ctx.config.reactionCommands) {
        await ctx.react('⏳').catch(() => undefined);
      }
      await reg.spec.handler(ctx);
      if (ctx.config.reactionCommands) {
        await ctx.react('✅').catch(() => undefined);
      }
      this.logger.cmd(
        'PluginEngine',
        `Executed ${ctx.prefix}${reg.spec.name} (plugin: ${reg.plugin.id}) in ${ctx.chatId}`,
        ctx.accountId
      );
      return { handled: true, pluginId: reg.plugin.id };
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      this.logger.error(
        'PluginEngine',
        `Command ${ctx.prefix}${reg.spec.name} crashed in plugin "${reg.plugin.id}": ${msg}`,
        ctx.accountId
      );
      if (ctx.config.reactionCommands) {
        await ctx.react('❌').catch(() => undefined);
      }
      await ctx.reply(`Command error (${reg.spec.name}): ${msg}`).catch(() => undefined);
      return { handled: true, pluginId: reg.plugin.id, error: msg };
    }
  }
}
