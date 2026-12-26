import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import type {
  AccountConfig,
  AccountRecord,
  AccountRuntimeSnapshot,
  BotPlatformCapabilities,
  HostServiceState,
  LogEntry,
  NetworkState,
  StoredMessage,
} from './types.ts';
import { VortexDatabase } from './database.ts';
import { RedactedLogger, sanitizeErrorMessage } from './logger.ts';
import { MediaEngine } from './mediaEngine.ts';
import { PluginEngine } from './pluginEngine.ts';
import { StudioInboxService } from './studioInboxService.ts';
import { buildAllVortexPlugins } from './plugins/index.ts';
import { resolveSafeSubpath, sanitizeAccountId } from './security.ts';
import { WhatsAppAccountRuntime } from './whatsappRuntime.ts';
import { runDependencyHealthCheck, type DependencyHealthReport } from './dependencyHealth.ts';
import { AiEcosystemService } from './aiEcosystem.ts';

export interface SystemCapacityInfo {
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

export function computeDynamicCapacity(activeAccounts: number, totalAccounts: number): SystemCapacityInfo {
  const totalMemoryMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeMemoryMb = Math.round(os.freemem() / (1024 * 1024));
  const cpuCount = Math.max(1, os.cpus().length);
  const memoryPerAccountEstimateMb = 180;
  // Reserve headroom for OS + dashboard server
  const usableMb = Math.max(256, totalMemoryMb - 512);
  const memBound = Math.max(1, Math.floor(usableMb / memoryPerAccountEstimateMb));
  const cpuBound = Math.max(2, cpuCount * 2);
  const estimatedMaxAccounts = Math.max(1, Math.min(memBound, cpuBound, 20));

  return {
    totalMemoryMb,
    freeMemoryMb,
    cpuCount,
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    estimatedMaxAccounts,
    activeAccounts,
    totalAccounts,
    memoryPerAccountEstimateMb,
    note: 'Dynamic estimate based on host RAM and CPU cores; no hardcoded account limit.',
  };
}

export type VortexEvent =
  | { type: 'snapshot'; data: AccountRuntimeSnapshot }
  | { type: 'message'; data: StoredMessage }
  | { type: 'log'; data: LogEntry }
  | { type: 'accounts_changed'; data: { accountId: string } };

export class MultiAccountManager {
  public readonly db: VortexDatabase;
  public readonly logger: RedactedLogger;
  public readonly media: MediaEngine;
  public readonly plugins: PluginEngine;
  public readonly inbox: StudioInboxService;
  public readonly ai: AiEcosystemService;

  private runtimes = new Map<string, WhatsAppAccountRuntime>();
  private subscribers = new Set<(ev: VortexEvent) => void>();
  private reminderTimer: NodeJS.Timeout | null = null;
  private unsubscribeLog: (() => void) | null = null;
  private dependencyCache: { report: DependencyHealthReport; at: number } | null = null;
  private networkState: NetworkState = 'online';
  private hostServiceState: HostServiceState =
    process.env.WA_AGENT_ANDROID_SERVICE === '1' ? 'running' : 'server_process';

  constructor(dataDir: string) {
    this.db = new VortexDatabase(dataDir);
    this.logger = new RedactedLogger(500);
    this.media = new MediaEngine();
    this.plugins = new PluginEngine(this.logger);
    this.plugins.registerAll(buildAllVortexPlugins({ db: this.db, media: this.media }));
    this.inbox = new StudioInboxService(this.db);
    this.ai = new AiEcosystemService(this.db, this.logger);

    this.unsubscribeLog = this.logger.subscribe((entry) => {
      this.emit({ type: 'log', data: entry });
    });

    // Ensure every persisted account has a runtime wrapper (stopped until explicitly started or auto-resumed)
    for (const acc of this.db.listAccounts()) {
      this.ensureRuntime(acc.id);
    }

    // Flush due SQLite reminders every 15 seconds
    this.reminderTimer = setInterval(() => {
      void this.flushDueReminders();
    }, 15_000);
    this.reminderTimer.unref?.();
  }

  subscribe(listener: (ev: VortexEvent) => void): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  private emit(ev: VortexEvent): void {
    for (const sub of this.subscribers) {
      try {
        sub(ev);
      } catch {
        // Never allow SSE subscriber failures to affect bot runtime
      }
    }
  }

  private ensureRuntime(accountId: string): WhatsAppAccountRuntime {
    let rt = this.runtimes.get(accountId);
    if (!rt) {
      rt = new WhatsAppAccountRuntime({
        accountId,
        db: this.db,
        logger: this.logger,
        plugins: this.plugins,
        media: this.media,
        ai: this.ai,
        events: {
          onSnapshot: (snap) => this.emit({ type: 'snapshot', data: snap }),
          onMessage: (msg) => this.emit({ type: 'message', data: msg }),
        },
      });
      this.runtimes.set(accountId, rt);
    }
    return rt;
  }

  getCapabilities(): BotPlatformCapabilities {
    return this.media.getCapabilities();
  }

  listAccountsWithRuntime(): Array<AccountRecord & { runtime: AccountRuntimeSnapshot; mediaUsage: { count: number; totalBytes: number } }> {
    return this.db.listAccounts().map((acc) => ({
      ...acc,
      runtime: this.ensureRuntime(acc.id).getSnapshot(),
      mediaUsage: this.db.getMediaStorageUsage(acc.id),
    }));
  }

  getCapacity(): SystemCapacityInfo {
    const accounts = this.db.listAccounts();
    const active = Array.from(this.runtimes.values()).filter((rt) => {
      const s = rt.getSnapshot().state;
      return (
        s !== 'STOPPED' &&
        s !== 'DISCONNECTED' &&
        s !== 'LOGGED_OUT' &&
        s !== 'AUTH_INVALID' &&
        s !== 'RECOVERY_REQUIRED' &&
        s !== 'CRASH_LOCKED'
      );
    }).length;
    return computeDynamicCapacity(active, accounts.length);
  }

  async getDependencyHealth(forceRefresh = false): Promise<DependencyHealthReport> {
    if (!forceRefresh && this.dependencyCache && Date.now() - this.dependencyCache.at < 30_000) {
      return this.dependencyCache.report;
    }
    const report = await runDependencyHealthCheck(this.media);
    this.dependencyCache = { report, at: Date.now() };
    return report;
  }

  createAccount(input: {
    id?: string;
    label: string;
    config?: Partial<AccountConfig>;
    pluginStates?: Record<string, boolean>;
  }): AccountRecord {
    const label = input.label.trim().slice(0, 64);
    if (!label) {
      throw new Error('Account label is required.');
    }
    const rawId = input.id?.trim() || `${label}-${crypto.randomBytes(3).toString('hex')}`;
    const id = sanitizeAccountId(rawId);
    if (this.db.getAccount(id)) {
      throw new Error(`Account "${id}" already exists.`);
    }
    const created = this.db.createAccount({
      id,
      label,
      config: input.config,
      pluginStates: input.pluginStates,
    });
    this.ensureRuntime(created.id);
    this.logger.info('MultiAccount', `Created isolated account "${label}" (${id}).`, id);
    this.emit({ type: 'accounts_changed', data: { accountId: id } });
    return created;
  }

  updateAccount(
    accountId: string,
    patch: {
      label?: string;
      enabled?: boolean;
      config?: Partial<AccountConfig>;
      pluginStates?: Record<string, boolean>;
    }
  ): AccountRecord | null {
    const updated = this.db.updateAccount(accountId, patch);
    if (!updated) return null;
    this.emit({ type: 'accounts_changed', data: { accountId } });
    this.emit({ type: 'snapshot', data: this.ensureRuntime(accountId).getSnapshot() });
    return updated;
  }

  async deleteAccount(accountId: string): Promise<boolean> {
    const rt = this.runtimes.get(accountId);
    if (rt) {
      await rt.stop();
      this.runtimes.delete(accountId);
    }
    const deleted = this.db.deleteAccount(accountId);
    if (deleted) {
      try {
        const accountDir = resolveSafeSubpath(this.db.dataDir, 'accounts', accountId);
        fs.rmSync(accountDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
      this.logger.info('MultiAccount', `Deleted account "${accountId}" and its isolated data.`, accountId);
      this.emit({ type: 'accounts_changed', data: { accountId } });
    }
    return deleted;
  }

  getRuntime(accountId: string): WhatsAppAccountRuntime | null {
    const acc = this.db.getAccount(accountId);
    if (!acc) return null;
    return this.ensureRuntime(accountId);
  }

  async startAccount(accountId: string, resetCrashLock = false): Promise<AccountRuntimeSnapshot> {
    const rt = this.getRuntime(accountId);
    if (!rt) throw new Error('Account not found.');
    await rt.start({ resetCrashLock });
    return rt.getSnapshot();
  }

  async stopAccount(accountId: string): Promise<AccountRuntimeSnapshot> {
    const rt = this.getRuntime(accountId);
    if (!rt) throw new Error('Account not found.');
    await rt.stop();
    return rt.getSnapshot();
  }

  async restartAccount(accountId: string): Promise<AccountRuntimeSnapshot> {
    const rt = this.getRuntime(accountId);
    if (!rt) throw new Error('Account not found.');
    await rt.restart();
    return rt.getSnapshot();
  }

  async reconnectAccount(accountId: string, force = false): Promise<AccountRuntimeSnapshot> {
    const rt = this.getRuntime(accountId);
    if (!rt) throw new Error('Account not found.');
    await rt.reconnect(force);
    return rt.getSnapshot();
  }

  async testAccountConnection(accountId: string) {
    const rt = this.getRuntime(accountId);
    if (!rt) throw new Error('Account not found.');
    return rt.testConnection();
  }

  async logoutAccount(accountId: string): Promise<AccountRuntimeSnapshot> {
    const rt = this.getRuntime(accountId);
    if (!rt) throw new Error('Account not found.');
    await rt.logoutAndClearAuth();
    return rt.getSnapshot();
  }

  getNetworkState(): NetworkState {
    return this.networkState;
  }

  setNetworkState(next: NetworkState): { networkState: NetworkState; affectedAccounts: number } {
    this.networkState = next;
    let affected = 0;
    for (const rt of this.runtimes.values()) {
      rt.setNetworkState(next);
      affected += 1;
    }
    this.logger.info('NetworkRecovery', `Network state updated to "${next}" across ${affected} runtime(s).`);
    return { networkState: next, affectedAccounts: affected };
  }

  setHostServiceState(next: HostServiceState): void {
    this.hostServiceState = next;
    for (const rt of this.runtimes.values()) {
      rt.setServiceState(next);
    }
  }

  getHostServiceState(): HostServiceState {
    return this.hostServiceState;
  }

  /**
   * Automatically resumes ONLY accounts that are enabled, already paired (hasAuthState),
   * and have persisted desiredState === 'RUNNING'. Isolated per account.
   */
  async autoResumeDesiredAccounts(): Promise<{ resumed: string[]; skipped: string[] }> {
    const resumed: string[] = [];
    const skipped: string[] = [];
    for (const acc of this.db.listAccounts()) {
      if (!acc.enabled || !acc.hasAuthState || acc.desiredState !== 'RUNNING') {
        skipped.push(acc.id);
        continue;
      }
      const rt = this.ensureRuntime(acc.id);
      rt.syncDesiredStateFromDb(acc.desiredState);
      rt.setServiceState(this.hostServiceState);
      rt.setNetworkState(this.networkState);
      try {
        void rt.start({ persistDesired: false, reason: 'auto_resume' });
        resumed.push(acc.id);
      } catch (err) {
        this.logger.warn(
          'AutoResume',
          `Failed auto-resuming account "${acc.id}": ${sanitizeErrorMessage(err)}`,
          acc.id
        );
      }
    }
    if (resumed.length > 0) {
      this.logger.wa('AutoResume', `Auto-resumed ${resumed.length} account(s) with desiredState=RUNNING: ${resumed.join(', ')}`);
    }
    return { resumed, skipped };
  }

  async stopAllExplicitly(): Promise<{ stopped: string[] }> {
    const stopped: string[] = [];
    for (const [id, rt] of this.runtimes.entries()) {
      await rt.stop().catch(() => undefined);
      stopped.push(id);
    }
    return { stopped };
  }

  private async flushDueReminders(): Promise<void> {
    const due = this.db.getDueReminders(Date.now());
    for (const rem of due) {
      const rt = this.runtimes.get(rem.accountId);
      if (!rt || rt.getSnapshot().state !== 'CONNECTED') continue;
      try {
        await rt.sendText(rem.chatId, `Reminder: ${rem.message}`);
        this.db.markReminderSent(rem.id);
      } catch (err) {
        this.logger.warn(
          'Reminders',
          `Failed sending due reminder ${rem.id}: ${sanitizeErrorMessage(err)}`,
          rem.accountId
        );
      }
    }
  }

  async shutdownAll(opts?: { preserveDesiredState?: boolean }): Promise<void> {
    const preserve = opts?.preserveDesiredState !== false;
    if (this.reminderTimer) {
      clearInterval(this.reminderTimer);
      this.reminderTimer = null;
    }
    if (this.unsubscribeLog) {
      this.unsubscribeLog();
      this.unsubscribeLog = null;
    }
    for (const rt of this.runtimes.values()) {
      if (preserve) {
        await rt.suspendForShutdown().catch(() => undefined);
      } else {
        await rt.stop().catch(() => undefined);
      }
    }
    this.db.close();
  }
}
