import crypto from 'node:crypto';
import type {
  BotPlatformCapabilities,
  PluginCommandContext,
  PluginCommandSpec,
  VortexPlugin,
} from './types.ts';
import { checkCommandPermission } from './commandParser.ts';
import { RedactedLogger, sanitizeErrorMessage } from './logger.ts';

export const WA_AGENT_PLUGIN_API_VERSION = '1.0.0';

export const FORBIDDEN_PLUGIN_PERMISSIONS = new Set([
  'modify_read_receipt_policy',
  'bypass_send_approval',
  'read_credentials',
  'read_master_key',
  'auto_execute_untrusted',
]);

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  requiredDependencies: string[];
  optionalDependencies: string[];
  permissions: string[];
  capabilities: string[];
  supportedRuntime: Array<'node22' | 'android-arm64'>;
  minWaAgentVersion: string;
  integritySha256: string;
  enabled: boolean;
  missingDependencies: string[];
  health: 'healthy' | 'degraded' | 'error';
  invocationCount: number;
  errorCount: number;
  lastError: string | null;
}

export function validatePluginManifest(plugin: VortexPlugin): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!/^[a-z0-9_-]{2,48}$/i.test(plugin.id)) {
    errors.push(`Invalid plugin id format: "${plugin.id}".`);
  }
  if (!plugin.name || !plugin.name.trim()) {
    errors.push(`Plugin "${plugin.id}" is missing a name.`);
  }
  const declaredPermissions = (plugin as VortexPlugin & { permissions?: string[] }).permissions ?? [];
  for (const perm of declaredPermissions) {
    if (FORBIDDEN_PLUGIN_PERMISSIONS.has(perm)) {
      errors.push(`Plugin "${plugin.id}" requested forbidden permission "${perm}".`);
    }
  }
  return { valid: errors.length === 0, errors };
}

function computePluginDigest(plugin: VortexPlugin): string {
  const fingerprint = JSON.stringify({
    id: plugin.id,
    name: plugin.name,
    category: plugin.category,
    requires: [...(plugin.requires ?? [])].sort(),
    commands: plugin.commands.map((c) => ({
      name: c.name,
      permission: c.permission,
      aliases: [...(c.aliases ?? [])].sort(),
    })),
  });
  return crypto.createHash('sha256').update(fingerprint).digest('hex').slice(0, 16);
}

interface RegisteredCommand {
  plugin: VortexPlugin;
  spec: PluginCommandSpec & {
    handler: (ctx: PluginCommandContext) => Promise<void>;
  };
}

export class PluginEngine {
  private plugins = new Map<string, VortexPlugin>();
  private commands = new Map<string, RegisteredCommand>();
  private healthStats = new Map<string, { invocations: number; errors: number; lastError: string | null }>();
  private readonly logger: RedactedLogger;

  constructor(logger: RedactedLogger) {
    this.logger = logger;
  }

  register(plugin: VortexPlugin): void {
    const check = validatePluginManifest(plugin);
    if (!check.valid) {
      throw new Error(`Plugin manifest rejected: ${check.errors.join(' ')}`);
    }
    if (this.plugins.has(plugin.id)) {
      this.logger.warn('PluginEngine', `Plugin "${plugin.id}" already registered; overwriting.`);
    }
    this.plugins.set(plugin.id, plugin);
    if (!this.healthStats.has(plugin.id)) {
      this.healthStats.set(plugin.id, { invocations: 0, errors: 0, lastError: null });
    }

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

  getPluginManifests(
    accountPluginStates: Record<string, boolean>,
    capabilities: BotPlatformCapabilities
  ): PluginManifest[] {
    return this.getPlugins().map((plugin) => {
      const reqs = plugin.requires ?? [];
      const missingDeps = reqs.filter((req) => {
        if (req === 'gemini') return !capabilities.geminiAvailable;
        if (req === 'ffmpeg') return !capabilities.ffmpeg;
        if (req === 'ffprobe') return !capabilities.ffprobe;
        if (req === 'magick') return !capabilities.magick;
        if (req === 'yt-dlp') return !capabilities.ytDlp;
        return false;
      });
      const stats = this.healthStats.get(plugin.id) ?? { invocations: 0, errors: 0, lastError: null };
      const permissions = Array.from(new Set(plugin.commands.map((c) => c.permission)));
      return {
        id: plugin.id,
        name: plugin.name,
        version: WA_AGENT_PLUGIN_API_VERSION,
        description: plugin.description,
        author: '@ITSME.CUYA - SURYA ALFARIZKY',
        requiredDependencies: reqs,
        optionalDependencies: [],
        permissions,
        capabilities: [plugin.category.toLowerCase(), ...(plugin.onMessage ? ['message_hook'] : [])],
        supportedRuntime: ['node22', 'android-arm64'],
        minWaAgentVersion: '1.0.0',
        integritySha256: computePluginDigest(plugin),
        enabled: this.isPluginEnabled(plugin.id, accountPluginStates),
        missingDependencies: missingDeps,
        health: stats.errors > 0 ? 'error' : missingDeps.length > 0 ? 'degraded' : 'healthy',
        invocationCount: stats.invocations,
        errorCount: stats.errors,
        lastError: stats.lastError,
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
        const msg = sanitizeErrorMessage(err);
        const st = this.healthStats.get(plugin.id) ?? { invocations: 0, errors: 0, lastError: null };
        st.errors += 1;
        st.lastError = msg;
        this.healthStats.set(plugin.id, st);
        this.logger.error(
          'PluginEngine',
          `onMessage hook error in plugin "${plugin.id}": ${msg}`,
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
      const st = this.healthStats.get(reg.plugin.id) ?? { invocations: 0, errors: 0, lastError: null };
      st.invocations += 1;
      this.healthStats.set(reg.plugin.id, st);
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
      const st = this.healthStats.get(reg.plugin.id) ?? { invocations: 0, errors: 0, lastError: null };
      st.errors += 1;
      st.lastError = msg;
      this.healthStats.set(reg.plugin.id, st);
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
