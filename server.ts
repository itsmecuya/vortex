import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { GoogleGenAI } from '@google/genai';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  AiSpecializedService,
  buildAiProviderStatus,
  buildParityInventory,
  canonicalizePhoneDigits,
  checkOfficialUpdates,
  DEFAULT_ACCOUNT_CONFIG,
  FORWARDING_FEATURE_KEYS,
  getAvatarDiskUsage,
  getChannelFollowPolicy,
  MultiAccountManager,
  parseCommandText,
  resolveLocalAvatarFile,
  resolveSafeSubpath,
  sanitizeAccountId,
  sanitizeErrorMessage,
  VERIFIED_CUYARA_CHANNELS,
  type AccessListFeature,
  type AccessListType,
  type AiFeatureKey,
  type ForwardingFeatureKey,
  type ForwardingHistoryStatus,
  type ForwardingTarget,
  type LogLevel,
  type MessageKind,
  type PluginCommandContext,
  type ReadReceiptPolicy,
} from './bot-core/index.ts';
import { ANDROID_BUNDLE_META } from './src/core/androidBundle.ts';
import {
  evaluateNotificationReadiness,
  getEffectiveFeatureForwardingRule,
  isPlaceholderOwnerNumber,
  normalizeBareJid,
  resolveAutoForwardDestinations,
  resolveFeatureDestinations,
  resolveOwnerDestination,
  resolveViewOnceDestination,
  shouldAutoForwardMessage,
} from './bot-core/automationEngine.ts';
import { AI_PROVIDER_CAPABILITY_MATRIX } from './bot-core/aiCatalog.ts';
import { AiMediaStore } from './bot-core/aiMediaStore.ts';
import { AiMultimodalService } from './bot-core/aiMultimodal.ts';
import { generateDocument, type DocumentFormat } from './bot-core/documentGenerator.ts';
import { AiCredentialManager } from './bot-core/aiCredentialManager.ts';
import { MultiAgentOrchestrator } from './bot-core/multiAgentOrchestrator.ts';
import { TokenOptimizer } from './bot-core/tokenOptimizer.ts';
import { McpEcosystemService } from './bot-core/mcpEcosystem.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
const DATA_DIR = path.resolve(process.env.VORTEX_DATA_DIR || path.join(__dirname, 'data'));
const ANDROID_DIR = path.resolve(__dirname, 'android');

const readReceiptPolicySchema = z.enum(['never', 'manual', 'auto_commands', 'auto_all']);

const accountConfigPatchSchema = z
  .object({
    botName: z.string().trim().min(1).max(40).optional(),
    ownerName: z.string().trim().min(1).max(40).optional(),
    ownerNumber: z.string().max(24).optional(),
    ownerDestinationMode: z.enum(['OWNER_DM', 'SELF_CHAT', 'CUSTOM_JID']).optional(),
    ownerCustomJid: z.string().max(100).optional(),
    prefix: z.string().trim().min(1).max(4).optional(),
    mode: z.enum(['private', 'public']).optional(),
    aiName: z.string().trim().min(1).max(32).optional(),
    aiGroupMode: z.enum(['off', 'private', 'group']).optional(),
    stickerPack: z.string().trim().min(1).max(60).optional(),
    stickerAuthor: z.string().trim().min(1).max(60).optional(),
    autoSaveViewOnce: z.boolean().optional(),
    viewOnceAutoReaction: z.boolean().optional(),
    viewOnceReactionAnyEmoji: z.boolean().optional(),
    viewOnceAutoReply: z.boolean().optional(),
    viewOnceDestinationMode: z.enum(['OWNER_DM', 'SELF_CHAT', 'CUSTOM_JID']).optional(),
    viewOnceCustomJid: z.string().max(100).optional(),
    afkEnabled: z.boolean().optional(),
    afkMessage: z.string().max(1000).optional(),
    afkCooldownSeconds: z.number().int().min(10).max(3600).optional(),
    businessHoursEnabled: z.boolean().optional(),
    businessHoursStart: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/).optional(),
    businessHoursEnd: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/).optional(),
    businessHoursDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    businessHoursAwayMessage: z.string().max(1000).optional(),
    antiDeleteMode: z.enum(['off', 'private', 'chat']).optional(),
    antiDeleteWhitelistEnabled: z.boolean().optional(),
    antiDeleteBlacklistEnabled: z.boolean().optional(),
    antiEditEnabled: z.boolean().optional(),
    antiEditWhitelistEnabled: z.boolean().optional(),
    antiEditBlacklistEnabled: z.boolean().optional(),
    autoReadStatus: z.boolean().optional(),
    autoLikeStatus: z.boolean().optional(),
    autoLikeEmoji: z.string().trim().min(1).max(16).optional(),
    autoLikeWhitelistEnabled: z.boolean().optional(),
    autoLikeBlacklistEnabled: z.boolean().optional(),
    autoDownloadStatus: z.boolean().optional(),
    autoDownloadStatusPhoto: z.boolean().optional(),
    autoDownloadStatusVideo: z.boolean().optional(),
    autoDownloadStatusWhitelistEnabled: z.boolean().optional(),
    autoDownloadStatusBlacklistEnabled: z.boolean().optional(),
    autoForwardEnabled: z.boolean().optional(),
    autoForwardDestinationJid: z.string().max(100).optional(),
    autoForwardTargets: z
      .array(
        z.object({
          type: z.enum(['current_chat', 'contact', 'phone', 'group']),
          value: z.string().max(120),
          label: z.string().max(120),
          phone: z.string().max(32).optional(),
        })
      )
      .max(50)
      .optional(),
    autoForwardMediaFilter: z
      .array(z.enum(['TEXT', 'IMAGE', 'VIDEO', 'GIF', 'AUDIO', 'VOICE_NOTE', 'STICKER', 'DOCUMENT', 'LOCATION', 'CONTACT', 'SYSTEM']))
      .max(11)
      .optional(),
    autoForwardTextFilter: z.string().max(200).optional(),
    unlimitedMedia: z.boolean().optional(),
    antiCallEnabled: z.boolean().optional(),
    autoSyncContacts: z.boolean().optional(),
    reactionCommands: z.boolean().optional(),
    readReceiptPolicy: readReceiptPolicySchema.optional(),
    readReceiptsPrivacySync: z.enum(['default', 'all', 'none']).optional(),
    maxMb: z.number().int().min(1).max(2000).optional(),
    maxSongMinutes: z.number().int().min(1).max(600).optional(),
    ttsLang: z.string().trim().min(2).max(10).optional(),
    timezone: z.string().trim().min(2).max(60).optional(),
    warnLimit: z.number().int().min(1).max(20).optional(),
    sudoNumbers: z.array(z.string().max(24)).max(50).optional(),
    blockedCommands: z.array(z.string().max(40)).max(100).optional(),
    startupMessage: z.boolean().optional(),
    updateNotify: z.boolean().optional(),
    saveEmojis: z.array(z.string().max(8)).max(10).optional(),
    maxMediaCacheMb: z.number().int().min(20).max(50000).optional(),
    forwardingRouting: z
      .object({
        anti_delete: z
          .object({
            enabled: z.boolean(),
            mode: z.enum(['primary', 'custom']),
            targets: z
              .array(
                z.object({
                  type: z.enum(['self', 'contact', 'phone', 'group']),
                  value: z.string().max(120),
                  label: z.string().max(120),
                  phone: z.string().max(32).optional(),
                  participantCount: z.number().int().min(0).nullable().optional(),
                  verified: z.boolean().optional(),
                })
              )
              .max(30),
          })
          .optional(),
        anti_edit: z
          .object({
            enabled: z.boolean(),
            mode: z.enum(['primary', 'custom']),
            targets: z
              .array(
                z.object({
                  type: z.enum(['self', 'contact', 'phone', 'group']),
                  value: z.string().max(120),
                  label: z.string().max(120),
                  phone: z.string().max(32).optional(),
                  participantCount: z.number().int().min(0).nullable().optional(),
                  verified: z.boolean().optional(),
                })
              )
              .max(30),
          })
          .optional(),
        status_download: z
          .object({
            enabled: z.boolean(),
            mode: z.enum(['primary', 'custom']),
            targets: z
              .array(
                z.object({
                  type: z.enum(['self', 'contact', 'phone', 'group']),
                  value: z.string().max(120),
                  label: z.string().max(120),
                  phone: z.string().max(32).optional(),
                  participantCount: z.number().int().min(0).nullable().optional(),
                  verified: z.boolean().optional(),
                })
              )
              .max(30),
          })
          .optional(),
        auto_forward: z
          .object({
            enabled: z.boolean(),
            mode: z.enum(['primary', 'custom']),
            targets: z
              .array(
                z.object({
                  type: z.enum(['self', 'contact', 'phone', 'group']),
                  value: z.string().max(120),
                  label: z.string().max(120),
                  phone: z.string().max(32).optional(),
                  participantCount: z.number().int().min(0).nullable().optional(),
                  verified: z.boolean().optional(),
                })
              )
              .max(30),
          })
          .optional(),
        view_once: z
          .object({
            enabled: z.boolean(),
            mode: z.enum(['primary', 'custom']),
            targets: z
              .array(
                z.object({
                  type: z.enum(['self', 'contact', 'phone', 'group']),
                  value: z.string().max(120),
                  label: z.string().max(120),
                  phone: z.string().max(32).optional(),
                  participantCount: z.number().int().min(0).nullable().optional(),
                  verified: z.boolean().optional(),
                })
              )
              .max(30),
          })
          .optional(),
      })
      .optional(),
  })
  .strict();

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return LOOPBACK_HOSTS.has(lower);
}

export function isLoopbackAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  const clean = addr.trim().toLowerCase();
  return clean === '127.0.0.1' || clean === '::1' || clean === '::ffff:127.0.0.1';
}

export function extractHostname(rawHost: string | undefined): string | null {
  if (!rawHost) return null;
  const first = rawHost.split(',')[0]?.trim().toLowerCase();
  if (!first || /\s/.test(first)) return null;
  try {
    // Wrap bare IPv6 literals if needed
    const parsed = first.startsWith('[')
      ? new URL(`http://${first}`)
      : first.includes(':') && first.indexOf(':') !== first.lastIndexOf(':')
        ? new URL(`http://[${first}]`)
        : new URL(`http://${first}`);
    return parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '') || null;
  } catch {
    return null;
  }
}

export function isPreviewProxyRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    env.APP_URL?.trim() &&
      env.NG_ALLOWED_HOSTS?.trim() &&
      env.GOOGLE_RUNTIME?.trim()
  );
}

function collectAllowedHosts(extraAllowedHosts?: string[], env: NodeJS.ProcessEnv = process.env): Set<string> {
  const allowed = new Set<string>(LOOPBACK_HOSTS);
  for (const host of extraAllowedHosts ?? []) {
    const parsed = extractHostname(host);
    if (parsed) allowed.add(parsed);
  }
  if (isPreviewProxyRuntime(env)) {
    for (const entry of (env.NG_ALLOWED_HOSTS || '').split(',')) {
      const parsed = extractHostname(entry);
      if (parsed) allowed.add(parsed);
    }
    try {
      const appUrlHost = new URL(env.APP_URL!.trim()).hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (appUrlHost) allowed.add(appUrlHost);
    } catch {
      // Ignore malformed APP_URL
    }
  }
  return allowed;
}

function readCliHostArg(argv: string[] = process.argv): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--host' && typeof argv[i + 1] === 'string') {
      return argv[i + 1].trim();
    }
    if (arg.startsWith('--host=')) {
      return arg.slice('--host='.length).trim();
    }
  }
  return undefined;
}

export function resolveServerBindHost(
  env: NodeJS.ProcessEnv = process.env,
  argv: string[] = process.argv
): { host: string; previewProxyMode: boolean } {
  const previewProxyMode = isPreviewProxyRuntime(env);
  const publicFlag =
    env.PUBLIC_MODE?.trim().toLowerCase() === 'true' ||
    env.WA_AGENT_PUBLIC?.trim().toLowerCase() === 'true';
  if (publicFlag) {
    throw new Error(
      'Public network mode is blocked: WA AGENT runs without API token authentication and must not be exposed directly to the public internet without external authentication.'
    );
  }

  const requestedHost = (env.HOST?.trim() || readCliHostArg(argv) || '').toLowerCase();
  if (!requestedHost) {
    return {
      host: previewProxyMode ? '0.0.0.0' : '127.0.0.1',
      previewProxyMode,
    };
  }

  if (isLoopbackHostname(requestedHost)) {
    return { host: requestedHost, previewProxyMode };
  }

  if (previewProxyMode && requestedHost === '0.0.0.0') {
    return { host: '0.0.0.0', previewProxyMode: true };
  }

  throw new Error(
    `Refusing to bind unauthenticated API to non-loopback host "${requestedHost}". Run locally on 127.0.0.1/localhost or place the server behind an authenticated reverse proxy.`
  );
}

function createAccessGuardMiddleware(options: {
  allowedHosts: Set<string>;
  previewProxyMode: boolean;
}) {
  const { allowedHosts, previewProxyMode } = options;

  return function requireLocalOrTrustedOrigin(req: Request, res: Response, next: NextFunction): void {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Vary', 'Origin, Host');

    if (!previewProxyMode && !isLoopbackAddress(req.socket?.remoteAddress)) {
      res.status(403).json({
        error: 'Forbidden: WA AGENT API is restricted to localhost in local mode.',
        code: 'LOCAL_ACCESS_ONLY',
      });
      return;
    }

    const requestHostname = extractHostname(req.headers.host);
    const forwardedHostname = previewProxyMode
      ? extractHostname(
          typeof req.headers['x-forwarded-host'] === 'string'
            ? req.headers['x-forwarded-host']
            : undefined
        )
      : null;
    const effectiveHost = forwardedHostname || requestHostname;

    if (!requestHostname || !allowedHosts.has(requestHostname)) {
      res.status(403).json({
        error: 'Forbidden: request Host header is not allowed.',
        code: 'HOST_NOT_ALLOWED',
      });
      return;
    }
    if (forwardedHostname && !allowedHosts.has(forwardedHostname)) {
      res.status(403).json({
        error: 'Forbidden: forwarded Host header is not allowed.',
        code: 'HOST_NOT_ALLOWED',
      });
      return;
    }

    const secFetchSite =
      typeof req.headers['sec-fetch-site'] === 'string'
        ? req.headers['sec-fetch-site'].trim().toLowerCase()
        : '';
    if (secFetchSite === 'cross-site') {
      res.status(403).json({
        error: 'Forbidden: cross-site API requests are blocked.',
        code: 'CROSS_SITE_BLOCKED',
      });
      return;
    }

    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    let validSameHostOrigin = false;
    if (originHeader) {
      if (originHeader.toLowerCase() === 'null') {
        res.status(403).json({
          error: 'Forbidden: opaque or null Origin is not allowed.',
          code: 'ORIGIN_NOT_ALLOWED',
        });
        return;
      }
      let originHost: string | null = null;
      try {
        const parsedOrigin = new URL(originHeader);
        if (parsedOrigin.protocol === 'http:' || parsedOrigin.protocol === 'https:') {
          originHost = parsedOrigin.hostname.toLowerCase().replace(/^\[|\]$/g, '');
        }
      } catch {
        originHost = null;
      }
      if (!originHost || !allowedHosts.has(originHost) || originHost !== effectiveHost) {
        res.status(403).json({
          error: 'Forbidden: request Origin does not match allowed host.',
          code: 'ORIGIN_NOT_ALLOWED',
        });
        return;
      }
      validSameHostOrigin = true;
    }

    if (req.method === 'OPTIONS') {
      res.status(403).json({
        error: 'Forbidden: cross-origin preflight requests are not enabled.',
        code: 'PREFLIGHT_BLOCKED',
      });
      return;
    }

    if (STATE_CHANGING_METHODS.has(req.method.toUpperCase()) && !validSameHostOrigin) {
      const refererHeader = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
      let validSameHostReferer = false;
      if (refererHeader) {
        let refHost: string | null = null;
        try {
          const parsedRef = new URL(refererHeader);
          if (parsedRef.protocol === 'http:' || parsedRef.protocol === 'https:') {
            refHost = parsedRef.hostname.toLowerCase().replace(/^\[|\]$/g, '');
          }
        } catch {
          refHost = null;
        }
        if (!refHost || !allowedHosts.has(refHost) || refHost !== effectiveHost) {
          res.status(403).json({
            error: 'Forbidden: request Referer does not match allowed host.',
            code: 'ORIGIN_NOT_ALLOWED',
          });
          return;
        }
        validSameHostReferer = true;
      }

      const secFetchMode = typeof req.headers['sec-fetch-mode'] === 'string' ? req.headers['sec-fetch-mode'].trim() : '';
      const requestedWith = typeof req.headers['x-requested-with'] === 'string' ? req.headers['x-requested-with'].trim().toLowerCase() : '';
      if (secFetchMode && !validSameHostReferer && secFetchSite !== 'same-origin' && requestedWith !== 'wa-agent') {
        res.status(403).json({
          error: 'Forbidden: missing same-origin verification headers on state-changing request.',
          code: 'CSRF_CHECK_FAILED',
        });
        return;
      }
    }

    next();
  };
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function walkDirFiles(baseDir: string, currentDir = baseDir): string[] {
  if (!fs.existsSync(currentDir)) return [];
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    if (entry.name === 'build' || entry.name === '.gradle' || entry.name === 'node_modules') continue;
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDirFiles(baseDir, full));
    } else if (entry.isFile()) {
      results.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
  return results.sort();
}

function detectLanguage(relPath: string): string {
  if (relPath.endsWith('.kt') || relPath.endsWith('.kts')) return 'kotlin';
  if (relPath.endsWith('.xml')) return 'xml';
  if (relPath.endsWith('.json')) return 'json';
  if (relPath.endsWith('.mjs') || relPath.endsWith('.js')) return 'javascript';
  if (relPath.endsWith('.sh')) return 'bash';
  if (relPath.endsWith('.properties') || relPath.endsWith('.toml')) return 'ini';
  return 'text';
}

function detectCategory(relPath: string): string {
  if (relPath.endsWith('.kt')) return 'kotlin';
  if (relPath.includes('gradle') || relPath.endsWith('.toml') || relPath.endsWith('.properties')) return 'gradle';
  if (relPath.includes('res/') || relPath.endsWith('AndroidManifest.xml')) return 'manifest';
  if (relPath.includes('assets/')) return 'runtime';
  return 'config';
}

export async function createApp(options?: {
  dataDir?: string;
  skipFrontend?: boolean;
  allowedHosts?: string[];
  previewProxyMode?: boolean;
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '8mb' }));

  const previewProxyMode = options?.previewProxyMode ?? isPreviewProxyRuntime();
  const allowedHosts = collectAllowedHosts(options?.allowedHosts);
  const accessGuard = createAccessGuardMiddleware({ allowedHosts, previewProxyMode });

  const targetDataDir = options?.dataDir ? path.resolve(options.dataDir) : DATA_DIR;
  const manager = new MultiAccountManager(targetDataDir);
  manager.logger.info(
    'Server',
    `WA AGENT booted (data dir initialized, access mode: ${previewProxyMode ? 'preview-proxy' : 'local-only'}).`
  );

  // Public health endpoint (strictly non-sensitive status only, still protected against cross-site/host spoofing)
  app.get('/api/health', accessGuard, (_req: Request, res: Response) => {
    res.json({
      ok: true,
      appName: 'WA AGENT',
      version: '1.0.0',
      accessMode: previewProxyMode ? 'preview-proxy' : 'local-only',
    });
  });

  // Protected API routes (enforces localhost restriction in local mode + Host/Origin/Fetch-Metadata checks)
  const api = express.Router();
  api.use(accessGuard);

  api.get('/system/status', (_req: Request, res: Response) => {
    const caps = manager.getCapabilities();
    res.json({
      capacity: manager.getCapacity(),
      capabilities: {
        ffmpeg: Boolean(caps.ffmpeg),
        ffprobe: Boolean(caps.ffprobe),
        magick: Boolean(caps.magick),
        ytDlp: Boolean(caps.ytDlp),
        geminiAvailable: caps.geminiAvailable,
      },
      db: manager.db.getDatabaseStats(),
      pluginCount: manager.plugins.getPlugins().length,
      commandCount: manager.plugins.getUniqueCommands().length,
      androidProjectPresent: fs.existsSync(path.join(ANDROID_DIR, 'app', 'build.gradle.kts')),
      workflowPresent: fs.existsSync(path.join(__dirname, '.github', 'workflows', 'build-apk.yml')),
    });
  });

  api.get('/system/dependencies', async (req: Request, res: Response) => {
    try {
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const report = await manager.getDependencyHealth(refresh);
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/system/runtime-health', (_req: Request, res: Response) => {
    const accounts = manager.listAccountsWithRuntime().map((a) => ({
      accountId: a.id,
      label: a.label,
      desiredState: a.runtime.desiredState,
      actualState: a.runtime.state,
      sessionHealth: a.runtime.sessionHealth,
      hasAuthState: a.runtime.hasAuthState,
      retryCount: a.runtime.reconnectAttempts,
      nextReconnectAt: a.runtime.nextReconnectAt,
      lastConnectedAt: a.runtime.lastConnectedAt,
      lastDisconnectReason: a.runtime.lastDisconnectReason,
    }));
    res.json({
      networkState: manager.getNetworkState(),
      serviceState: manager.getHostServiceState(),
      autoResumeEnabled: true,
      accounts,
      connectedCount: accounts.filter((a) => a.actualState === 'CONNECTED').length,
      runningDesiredCount: accounts.filter((a) => a.desiredState === 'RUNNING').length,
    });
  });

  api.post('/system/network-state', (req: Request, res: Response) => {
    const schema = z.object({
      state: z.enum(['online', 'offline', 'wifi', 'cellular', 'unknown']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid network state.' });
      return;
    }
    const result = manager.setNetworkState(parsed.data.state);
    res.json(result);
  });

  api.post('/system/stop-all', async (_req: Request, res: Response) => {
    try {
      const result = await manager.stopAllExplicitly();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- 166-Feature Parity Inventory & Real Preview Command Runner ---

  api.get('/parity/inventory', (_req: Request, res: Response) => {
    const caps = manager.getCapabilities();
    const inventory = buildParityInventory(manager.plugins, caps);
    res.json({
      ...inventory,
      pluginCount: manager.plugins.getPlugins().length,
      uniqueCommandCount: manager.plugins.getUniqueCommands().length,
      binaries: {
        ffmpeg: Boolean(caps.ffmpeg),
        ffprobe: Boolean(caps.ffprobe),
        magick: Boolean(caps.magick),
        ytDlp: Boolean(caps.ytDlp),
        geminiAvailable: caps.geminiAvailable,
      },
      binaryPaths: {
        ffmpeg: caps.ffmpeg,
        ffprobe: caps.ffprobe,
        magick: caps.magick,
        ytDlp: caps.ytDlp,
      },
      whatsappIdentityNote:
        'WhatsApp delivers view-once messages reliably to Android-identity linked devices, while pairing-code flows may reject Android identity. QR linking is the recommended path for full view-once parity.',
    });
  });

  api.post('/preview/command', async (req: Request, res: Response) => {
    const previewSchema = z.object({
      commandText: z.string().trim().min(1).max(2000),
      accountId: z.string().max(48).optional(),
      isGroup: z.boolean().optional(),
      isOwner: z.boolean().optional(),
      isSudo: z.boolean().optional(),
      isGroupAdmin: z.boolean().optional(),
      sampleMediaBase64: z.string().max(7_000_000).optional(),
      sampleMediaMimeType: z.string().max(120).optional(),
      sampleMediaKind: z.enum(['IMAGE', 'VIDEO', 'GIF', 'AUDIO', 'VOICE_NOTE', 'STICKER', 'DOCUMENT']).optional(),
      sampleTarget: z.enum(['current', 'quoted']).optional(),
      quotedText: z.string().max(2000).optional(),
    });
    const parsedBody = previewSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: parsedBody.error.issues[0]?.message ?? 'Invalid preview command payload.' });
      return;
    }

    const {
      commandText,
      accountId: requestedAccountId,
      isGroup = true,
      isOwner = true,
      isSudo = true,
      isGroupAdmin = true,
      sampleMediaBase64,
      sampleMediaMimeType,
      sampleMediaKind,
      sampleTarget = 'quoted',
      quotedText,
    } = parsedBody.data;

    let account = null;
    if (requestedAccountId) {
      try {
        const cleanId = sanitizeAccountId(requestedAccountId);
        account = manager.db.getAccount(cleanId);
      } catch {
        res.status(400).json({ error: 'Invalid account ID.' });
        return;
      }
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
    } else {
      const sandboxId = 'preview-sandbox';
      account = manager.db.getAccount(sandboxId);
      if (!account) {
        account = manager.createAccount({
          id: sandboxId,
          label: 'Preview Sandbox (Local)',
          config: {
            botName: 'WA AGENT',
            ownerName: 'Preview Owner',
            ownerNumber: '',
            mode: 'public',
            reactionCommands: false,
            antiCallEnabled: false,
            autoReadStatus: false,
            readReceiptPolicy: 'never',
          },
        });
      }
    }

    const parsed = parseCommandText(commandText, account.config.prefix);
    const replies: string[] = [];
    const reactions: string[] = [];
    const mediaOutputs: Array<{
      kind: 'image' | 'video' | 'audio' | 'sticker' | 'document';
      mimeType: string;
      sizeBytes: number;
      fileName?: string;
      caption?: string;
      ptt?: boolean;
      dataUrl: string | null;
      truncated: boolean;
    }> = [];
    let configUpdated = false;
    const chatId = isGroup ? 'preview-group@g.us' : '628000000000@s.whatsapp.net';
    const senderJid = isOwner ? '628000000000@s.whatsapp.net' : '628111111111@s.whatsapp.net';
    const startedAt = Date.now();

    const liveWaRequiredError = (feature: string) =>
      new Error(`"${feature}" requires a live paired WhatsApp socket (not connected in Preview Command Runner).`);

    let sampleBuffer: Buffer | null = null;
    if (sampleMediaBase64) {
      const stripped = sampleMediaBase64.includes(',')
        ? sampleMediaBase64.slice(sampleMediaBase64.indexOf(',') + 1).trim()
        : sampleMediaBase64.trim();
      if (!stripped) {
        res.status(400).json({ error: 'Sample media payload is empty.' });
        return;
      }
      sampleBuffer = Buffer.from(stripped, 'base64');
      if (sampleBuffer.length === 0) {
        res.status(400).json({ error: 'Sample media payload could not be decoded into bytes.' });
        return;
      }
      if (sampleBuffer.length > 5 * 1024 * 1024) {
        res.status(400).json({ error: 'Sample media exceeds 5 MB limit for Preview Runner.' });
        return;
      }
    }

    if (!parsed) {
      const hookStopped = await manager.plugins.runMessageHooks(
        {
          accountId: account.id,
          config: account.config,
          chatId,
          senderJid,
          senderDigits: isOwner ? '628000000000' : '628111111111',
          senderName: isOwner ? 'Preview Owner' : 'Preview User',
          isGroup,
          isOwner,
          isSudo,
          isFromMe: false,
          messageId: `prev-${Date.now()}`,
          text: commandText,
          kind: 'TEXT',
          reply: async (text) => {
            replies.push(text);
          },
          deleteMessage: async () => {
            replies.push('[Preview Hook] Would delete this message on live WhatsApp.');
          },
        },
        account.pluginStates
      );
      res.json({
        mode: 'preview_local_runtime',
        liveWhatsAppConnected: false,
        accountId: account.id,
        handled: hookStopped,
        kind: 'message_hook',
        command: null,
        pluginId: null,
        replies,
        reactions,
        media: mediaOutputs,
        configUpdated,
        durationMs: Date.now() - startedAt,
        error: hookStopped
          ? undefined
          : `No command prefix "${account.config.prefix}" detected and no passive hook triggered.`,
      });
      return;
    }

    const caps = {
      ...manager.getCapabilities(),
      geminiAvailable: Boolean(account.hasCustomGeminiKey || process.env.GEMINI_API_KEY?.trim()),
    };
    const geminiApiKey = manager.db.getAccountGeminiKey(account.id) ?? (process.env.GEMINI_API_KEY?.trim() || null);

    let liveConfig = { ...account.config };
    const ctx: PluginCommandContext = {
      accountId: account.id,
      config: liveConfig,
      command: parsed.command,
      prefix: parsed.prefix,
      args: parsed.args,
      rawArgs: parsed.rawArgs,
      text: commandText,
      chatId,
      senderJid,
      senderDigits: isOwner ? '628000000000' : '628111111111',
      senderName: isOwner ? 'Preview Owner' : 'Preview User',
      isGroup,
      isOwner,
      isSudo,
      isFromMe: isOwner,
      isGroupAdmin,
      isBotGroupAdmin: false,
      messageId: `prev-${Date.now()}`,
      quoted:
        sampleBuffer && sampleTarget === 'quoted'
          ? {
              waMessageId: `prev-quoted-${Date.now()}`,
              senderJid,
              text: quotedText ?? '',
              kind: (sampleMediaKind ?? 'IMAGE') as MessageKind,
            }
          : quotedText
            ? {
                waMessageId: `prev-quoted-${Date.now()}`,
                senderJid,
                text: quotedText,
                kind: 'TEXT',
              }
            : null,
      capabilities: caps,
      geminiApiKey,
      reply: async (text) => {
        replies.push(text);
      },
      sendMedia: async (payload) => {
        const maxInline = 2 * 1024 * 1024;
        const truncated = payload.buffer.length > maxInline;
        const targetJid = payload.toJid ?? chatId;
        mediaOutputs.push({
          kind: payload.kind,
          mimeType: payload.mimeType,
          sizeBytes: payload.buffer.length,
          fileName: payload.fileName,
          caption: payload.caption,
          ptt: payload.ptt,
          dataUrl: truncated
            ? null
            : `data:${payload.mimeType};base64,${payload.buffer.toString('base64')}`,
          truncated,
        });
        return { messageId: `preview-${Date.now()}`, confirmed: true, targetJid, error: null };
      },
      react: async (emoji) => {
        reactions.push(emoji);
      },
      downloadMedia: async (target) => {
        if (!sampleBuffer || target !== sampleTarget) return null;
        return {
          buffer: sampleBuffer,
          mimeType: sampleMediaMimeType || 'image/png',
          kind: (sampleMediaKind ?? 'IMAGE') as MessageKind,
        };
      },
      groupOps: {
        getMetadata: async () => null,
        updateParticipants: async () => {
          throw liveWaRequiredError('group participants update');
        },
        updateSetting: async () => {
          throw liveWaRequiredError('group settings update');
        },
        getInviteCode: async () => {
          throw liveWaRequiredError('group invite link');
        },
        revokeInviteCode: async () => {
          throw liveWaRequiredError('group invite link revoke');
        },
        updateSubject: async () => {
          throw liveWaRequiredError('group name update');
        },
        updateDescription: async () => {
          throw liveWaRequiredError('group description update');
        },
        updatePicture: async () => {
          throw liveWaRequiredError('group picture update');
        },
        sendPoll: async () => {
          throw liveWaRequiredError('native WhatsApp poll');
        },
        deleteMessage: async () => {
          throw liveWaRequiredError('message deletion');
        },
      },
      accountOps: {
        getProfilePicture: async () => {
          throw liveWaRequiredError('profile picture lookup');
        },
        updateProfilePicture: async () => {
          throw liveWaRequiredError('profile picture update');
        },
        updateProfileStatus: async () => {
          throw liveWaRequiredError('profile bio update');
        },
        updateBlockStatus: async () => {
          throw liveWaRequiredError('block/unblock contact');
        },
        listCachedStatuses: () => [],
      },
      updateConfig: (patch) => {
        const updated = manager.updateAccount(account.id, { config: patch });
        if (updated) {
          liveConfig = { ...updated.config };
          ctx.config = liveConfig;
          configUpdated = true;
          return updated.config;
        }
        return liveConfig;
      },
      getOwnerJid: () => resolveOwnerDestination(liveConfig, null).jid,
      resolveViewOnceDestination: () => resolveViewOnceDestination(liveConfig, null),
      getUptimeSeconds: () => Math.floor(process.uptime()),
      getPluginSummaries: () =>
        manager.plugins.getPlugins().map((p) => ({
          id: p.id,
          name: p.name,
          enabled: manager.plugins.isPluginEnabled(p.id, account.pluginStates),
          commands: p.commands.map((c) => c.name),
        })),
    };

    const result = await manager.plugins.dispatch(parsed.command, ctx, account.pluginStates);

    res.json({
      mode: 'preview_local_runtime',
      liveWhatsAppConnected: false,
      accountId: account.id,
      handled: result.handled,
      kind: 'command',
      command: `${parsed.prefix}${parsed.command}`,
      pluginId: result.pluginId ?? null,
      replies,
      reactions,
      media: mediaOutputs,
      configUpdated,
      durationMs: Date.now() - startedAt,
      error: result.handled
        ? result.error
        : `Unknown or disabled command "${parsed.prefix}${parsed.command}".`,
    });
  });

  // Server-Sent Events stream for real-time account snapshots, messages, and redacted logs
  api.get('/events', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (type: string, data: unknown) => {
      res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('connected', { ts: Date.now() });

    const unsubscribe = manager.subscribe((ev) => {
      sendEvent(ev.type, ev.data);
    });

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 25_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });

  // --- Accounts CRUD & Lifecycle ---

  api.get('/accounts', (_req: Request, res: Response) => {
    res.json({
      capacity: manager.getCapacity(),
      accounts: manager.listAccountsWithRuntime(),
    });
  });

  api.post('/accounts', (req: Request, res: Response) => {
    const schema = z.object({
      id: z.string().max(48).optional(),
      label: z.string().trim().min(1).max(64),
      config: accountConfigPatchSchema.optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid account payload.' });
      return;
    }
    try {
      const account = manager.createAccount({
        id: parsed.data.id,
        label: parsed.data.label,
        config: parsed.data.config,
      });
      res.status(201).json({ account, runtime: manager.getRuntime(account.id)?.getSnapshot() });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id', (req: Request, res: Response) => {
    let accountId: string;
    try {
      accountId = sanitizeAccountId(String(req.params.id));
    } catch {
      res.status(400).json({ error: 'Invalid account ID.' });
      return;
    }
    const account = manager.db.getAccount(accountId);
    if (!account) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({
      account,
      runtime: manager.getRuntime(accountId)?.getSnapshot(),
      readReceiptStatus: manager.inbox.getReadReceiptStatus(accountId),
      mediaUsage: manager.db.getMediaStorageUsage(accountId),
    });
  });

  api.patch('/accounts/:id', (req: Request, res: Response) => {
    let accountId: string;
    try {
      accountId = sanitizeAccountId(String(req.params.id));
    } catch {
      res.status(400).json({ error: 'Invalid account ID.' });
      return;
    }
    const schema = z.object({
      label: z.string().trim().min(1).max(64).optional(),
      enabled: z.boolean().optional(),
      config: accountConfigPatchSchema.optional(),
      pluginStates: z.record(z.string(), z.boolean()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid update payload.' });
      return;
    }
    const patchData = { ...parsed.data };
    if (patchData.config) {
      patchData.config = {
        ...patchData.config,
        readReceiptPolicy: 'never',
        autoReadStatus: false,
        readReceiptsPrivacySync:
          patchData.config.readReceiptsPrivacySync === 'all' ? 'default' : patchData.config.readReceiptsPrivacySync,
      };
      if (typeof patchData.config.ownerNumber === 'string') {
        const trimmedOwner = patchData.config.ownerNumber.trim();
        patchData.config = {
          ...patchData.config,
          ownerNumber: trimmedOwner ? canonicalizePhoneDigits(trimmedOwner) || trimmedOwner : '',
        };
      }
    }
    const updated = manager.updateAccount(accountId, patchData);
    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({ account: updated, readReceiptStatus: manager.inbox.getReadReceiptStatus(accountId) });
  });

  api.delete('/accounts/:id', async (req: Request, res: Response) => {
    let accountId: string;
    try {
      accountId = sanitizeAccountId(String(req.params.id));
    } catch {
      res.status(400).json({ error: 'Invalid account ID.' });
      return;
    }
    const ok = await manager.deleteAccount(accountId);
    if (!ok) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({ ok: true, accountId });
  });

  api.post('/accounts/:id/start', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const reset = Boolean((req.body as { resetCrashLock?: boolean } | undefined)?.resetCrashLock);
      const runtime = await manager.startAccount(accountId, reset);
      res.json({ runtime });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/stop', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const runtime = await manager.stopAccount(accountId);
      res.json({ runtime });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/restart', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const runtime = await manager.restartAccount(accountId);
      res.json({ runtime });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/reconnect', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const force = Boolean((req.body as { force?: boolean } | undefined)?.force);
      const runtime = await manager.reconnectAccount(accountId, force);
      res.json({ runtime });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/test-connection', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const result = await manager.testAccountConnection(accountId);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/logout', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const runtime = await manager.logoutAccount(accountId);
      res.json({ runtime });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/pairing-code', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const phone = typeof (req.body as { phoneNumber?: unknown })?.phoneNumber === 'string'
        ? (req.body as { phoneNumber: string }).phoneNumber
        : '';
      const rt = manager.getRuntime(accountId);
      if (!rt) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const code = await rt.requestPairingCode(phone);
      res.json({ pairingCode: code, runtime: rt.getSnapshot() });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.put('/accounts/:id/read-receipt-policy', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const schema = z.object({
        policy: readReceiptPolicySchema,
        privacySync: z.enum(['default', 'all', 'none']).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid read receipt policy.' });
        return;
      }
      if (parsed.data.policy !== 'never') {
        res.status(403).json({
          error: 'Read receipt policy is strictly locked to "never". WA AGENT never sends WhatsApp read receipts.',
        });
        return;
      }
      if (parsed.data.privacySync === 'all') {
        res.status(403).json({
          error: 'readReceiptsPrivacySync="all" is disabled under strict NEVER compliance.',
        });
        return;
      }
      const updated = manager.updateAccount(accountId, {
        config: {
          readReceiptPolicy: 'never',
          autoReadStatus: false,
          ...(parsed.data.privacySync ? { readReceiptsPrivacySync: parsed.data.privacySync } : {}),
        },
      });
      if (!updated) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      if (parsed.data.privacySync === 'none') {
        const rt = manager.getRuntime(accountId);
        await rt?.syncReadReceiptsPrivacy('none').catch(() => undefined);
      }
      res.json({
        account: updated,
        readReceiptStatus: manager.inbox.getReadReceiptStatus(accountId),
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.put('/accounts/:id/gemini-key', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const keyRaw = (req.body as { apiKey?: string | null })?.apiKey;
      const value = typeof keyRaw === 'string' && keyRaw.trim() ? keyRaw.trim() : null;
      manager.db.setAccountGeminiKey(accountId, value);
      if (value) {
        manager.ai.saveProvider(accountId, {
          id: 'gemini',
          catalogId: 'gemini',
          apiKey: value,
          enabled: true,
        });
      } else if (manager.db.getAiProvider(accountId, 'gemini')) {
        manager.ai.saveProvider(accountId, {
          id: 'gemini',
          catalogId: 'gemini',
          apiKey: null,
        });
      }
      manager.logger.security(
        'SecretVault',
        value ? 'Stored encrypted per-account Gemini API key.' : 'Cleared per-account Gemini API key.',
        accountId
      );
      res.json({ ok: true, hasCustomGeminiKey: Boolean(value) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- Plugins & Sticker Bindings ---

  api.get('/accounts/:id/plugins', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const caps = {
        ...manager.getCapabilities(),
        geminiAvailable: Boolean(account.hasCustomGeminiKey || process.env.GEMINI_API_KEY?.trim()),
      };
      const summaries = manager.plugins.getPluginSummaries(account.pluginStates, caps).map((p) => ({
        ...p,
        sha256: crypto
          .createHash('sha256')
          .update(`${p.id}:${p.name}:${p.category}:${p.commands.map((c) => c.name).sort().join(',')}`)
          .digest('hex')
          .slice(0, 16),
      }));
      res.json({
        plugins: summaries,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/plugins/manifests', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const caps = {
        ...manager.getCapabilities(),
        geminiAvailable: Boolean(account.hasCustomGeminiKey || process.env.GEMINI_API_KEY?.trim()),
      };
      const manifests = manager.plugins.getPluginManifests(account.pluginStates, caps);
      res.json({ apiVersion: '1.0.0', manifests });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.put('/accounts/:id/plugins/:pluginId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const pluginId = String(req.params.pluginId).trim();
      const enabled = Boolean((req.body as { enabled?: boolean })?.enabled);
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const updated = manager.updateAccount(accountId, {
        pluginStates: { [pluginId]: enabled },
      });
      res.json({ ok: true, pluginId, enabled, pluginStates: updated?.pluginStates });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/sticker-binds', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      res.json({ binds: manager.db.listStickerBindings(accountId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/sticker-binds/:bindId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const ok = manager.db.deleteStickerBinding(accountId, String(req.params.bindId));
      res.json({ ok });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- Reminders & Scheduler ---

  api.get('/accounts/:id/reminders', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json({ reminders: manager.db.listPendingReminders(accountId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/reminders', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const schema = z.object({
        chatId: z.string().trim().min(5).max(80),
        message: z.string().trim().min(1).max(1000),
        dueAt: z.number().int().positive(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reminder payload.' });
        return;
      }
      const now = Date.now();
      const reminder = manager.db.addReminder({
        id: `rem-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        accountId,
        chatId: parsed.data.chatId,
        senderJid: 'dashboard@local',
        message: parsed.data.message,
        dueAt: parsed.data.dueAt,
        createdAt: now,
      });
      res.status(201).json({ reminder });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/reminders/:reminderId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const ok = manager.db.deleteReminder(accountId, String(req.params.reminderId));
      res.json({ ok });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- Group Policies (SQLite backed) ---

  api.get('/accounts/:id/group-policies', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json({ policies: manager.db.listGroupPolicies(accountId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.put('/accounts/:id/group-policies/:groupJid', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const groupJid = decodeURIComponent(String(req.params.groupJid)).trim();
      if (!groupJid || groupJid.length > 100 || !groupJid.includes('@')) {
        res.status(400).json({ error: 'Valid group JID is required (e.g. 120363000000@g.us).' });
        return;
      }
      const schema = z.object({
        antilink: z.boolean().optional(),
        antispam: z.boolean().optional(),
        antitoxic: z.boolean().optional(),
        antifakePrefixes: z.array(z.string().trim().max(8)).max(20).optional(),
        pdm: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid group policy payload.' });
        return;
      }
      const policy = manager.db.updateGroupPolicy(accountId, groupJid, parsed.data);
      res.json({ policy });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- View Once Live Download & Delivery Status ---

  api.get('/accounts/:id/view-once-status', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const rt = manager.getRuntime(accountId);
      const dest = rt ? rt.getViewOnceDestination(account) : resolveViewOnceDestination(account.config, null);
      res.json({
        accountId,
        destination: dest,
        config: {
          autoSaveViewOnce: account.config.autoSaveViewOnce,
          viewOnceAutoReaction: account.config.viewOnceAutoReaction,
          viewOnceReactionAnyEmoji: account.config.viewOnceReactionAnyEmoji,
          viewOnceAutoReply: account.config.viewOnceAutoReply,
          viewOnceDestinationMode: account.config.viewOnceDestinationMode,
          viewOnceCustomJid: account.config.viewOnceCustomJid,
          saveEmojis: account.config.saveEmojis,
          readReceiptPolicy: account.config.readReceiptPolicy,
        },
        downloadStates: rt?.listViewOnceStates() ?? [],
        deliveryStates: rt?.listViewOnceDeliveryStates() ?? [],
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- Shared Owner Destination Resolver & Delivery Readiness ---

  api.get('/accounts/:id/owner-destination', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const rt = manager.getRuntime(accountId);
      const snap = rt?.getSnapshot();
      const connectedJid = snap?.connectedJid ?? null;
      const connected = snap?.state === 'CONNECTED' && Boolean(connectedJid);
      const readiness = rt
        ? rt.getNotificationReadiness(account)
        : evaluateNotificationReadiness(account.config, connectedJid);
      res.json({
        accountId,
        connected,
        connectedJid: connectedJid ? connectedJid.split(':')[0] + (connectedJid.includes('@') ? '@' + connectedJid.split('@')[1] : '') : null,
        config: {
          ownerNumber: account.config.ownerNumber,
          ownerDestinationMode: account.config.ownerDestinationMode ?? account.config.viewOnceDestinationMode ?? 'OWNER_DM',
          ownerCustomJid: account.config.ownerCustomJid ?? account.config.viewOnceCustomJid ?? '',
          viewOnceDestinationMode: account.config.viewOnceDestinationMode,
          viewOnceCustomJid: account.config.viewOnceCustomJid,
        },
        readiness,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/owner-destination/validate', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const body = z
        .object({
          mode: z.enum(['OWNER_DM', 'SELF_CHAT', 'CUSTOM_JID']).optional(),
          ownerNumber: z.string().max(32).optional(),
          customJid: z.string().max(120).optional(),
        })
        .parse(req.body ?? {});
      const rt = manager.getRuntime(accountId);
      const connectedJid = rt?.getSnapshot().connectedJid ?? null;
      const candidate = {
        ...account.config,
        ownerDestinationMode: body.mode ?? account.config.ownerDestinationMode ?? account.config.viewOnceDestinationMode ?? 'OWNER_DM',
        ownerNumber: body.ownerNumber !== undefined ? body.ownerNumber.trim() : account.config.ownerNumber,
        ownerCustomJid: body.customJid !== undefined ? body.customJid.trim() : (account.config.ownerCustomJid ?? account.config.viewOnceCustomJid ?? ''),
        viewOnceDestinationMode: body.mode ?? account.config.viewOnceDestinationMode,
        viewOnceCustomJid: body.customJid !== undefined ? body.customJid.trim() : account.config.viewOnceCustomJid,
      };
      const resolution = resolveOwnerDestination(candidate, connectedJid);
      const readiness = evaluateNotificationReadiness(candidate, connectedJid);
      res.json({
        accountId,
        dryRun: true,
        resolution,
        readiness,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.put('/accounts/:id/owner-destination', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const body = z
        .object({
          mode: z.enum(['OWNER_DM', 'SELF_CHAT', 'CUSTOM_JID']),
          ownerNumber: z.string().max(32).optional(),
          customJid: z.string().max(120).optional(),
          syncViewOnce: z.boolean().optional(),
        })
        .parse(req.body ?? {});
      const rt = manager.getRuntime(accountId);
      const connectedJid = rt?.getSnapshot().connectedJid ?? null;
      const rawOwner = body.ownerNumber !== undefined ? body.ownerNumber.trim() : account.config.ownerNumber;
      const normalizedOwner = rawOwner ? canonicalizePhoneDigits(rawOwner) || rawOwner : '';
      const rawCustom = body.customJid !== undefined ? body.customJid.trim() : (account.config.ownerCustomJid ?? account.config.viewOnceCustomJid ?? '');
      const syncVo = body.syncViewOnce !== false;

      const candidate = {
        ...account.config,
        ownerNumber: normalizedOwner,
        ownerDestinationMode: body.mode,
        ownerCustomJid: rawCustom,
        ...(syncVo ? { viewOnceDestinationMode: body.mode, viewOnceCustomJid: rawCustom } : {}),
      };
      const resolution = resolveOwnerDestination(candidate, connectedJid);
      if (body.mode === 'OWNER_DM' && resolution.status === 'BLOCKED_CONFIG') {
        res.status(400).json({ error: resolution.error, resolution });
        return;
      }
      if (body.mode === 'CUSTOM_JID' && resolution.status === 'BLOCKED_CONFIG') {
        res.status(400).json({ error: resolution.error, resolution });
        return;
      }

      const updated = manager.updateAccount(accountId, {
        config: {
          ownerNumber: normalizedOwner,
          ownerDestinationMode: body.mode,
          ownerCustomJid: rawCustom,
          ...(syncVo ? { viewOnceDestinationMode: body.mode, viewOnceCustomJid: rawCustom } : {}),
        },
      });
      const readiness = evaluateNotificationReadiness(updated!.config, connectedJid);
      res.json({
        account: updated,
        resolution: readiness.ownerDestination,
        readiness,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/owner-destination', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const updated = manager.updateAccount(accountId, {
        config: {
          ownerNumber: '',
          ownerDestinationMode: 'OWNER_DM',
          ownerCustomJid: '',
          viewOnceDestinationMode: 'OWNER_DM',
          viewOnceCustomJid: '',
        },
      });
      const rt = manager.getRuntime(accountId);
      const connectedJid = rt?.getSnapshot().connectedJid ?? null;
      const readiness = evaluateNotificationReadiness(updated!.config, connectedJid);
      res.json({
        ok: true,
        account: updated,
        readiness,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- Pusat Penerusan (Centralized Forwarding Destination Manager) ---

  const forwardingTargetSchema = z.object({
    type: z.enum(['self', 'contact', 'phone', 'group']),
    value: z.string().max(120),
    label: z.string().max(120),
    phone: z.string().max(32).optional(),
    participantCount: z.number().int().min(0).nullable().optional(),
    verified: z.boolean().optional(),
  });

  const validateAndNormalizeForwardingTargets = (
    rawTargets: ForwardingTarget[]
  ): { ok: true; targets: ForwardingTarget[] } | { ok: false; error: string } => {
    const out: ForwardingTarget[] = [];
    const seen = new Set<string>();
    for (const item of rawTargets) {
      if (item.type === 'self') {
        if (seen.has('self')) continue;
        seen.add('self');
        out.push({
          type: 'self',
          value: 'SELF_CHAT',
          label: item.label.trim() || 'Chat Pribadi Sendiri',
          verified: true,
        });
        continue;
      }
      if (item.type === 'group') {
        const bare = normalizeBareJid(item.value);
        if (!bare || !bare.endsWith('@g.us')) {
          return { ok: false, error: 'Grup WhatsApp yang dipilih tidak valid.' };
        }
        if (seen.has(bare)) continue;
        seen.add(bare);
        out.push({
          type: 'group',
          value: bare,
          label: item.label.trim() || 'Grup WhatsApp',
          participantCount: item.participantCount ?? null,
        });
        continue;
      }
      // contact or phone
      const rawVal = item.value.includes('@') ? item.value : `${canonicalizePhoneDigits(item.value)}@s.whatsapp.net`;
      const bare = normalizeBareJid(rawVal);
      const digits = canonicalizePhoneDigits(bare ?? item.value);
      if (!bare || !bare.endsWith('@s.whatsapp.net') || !digits || digits.length < 7 || digits.length > 16 || /^(\d)\1+$/.test(digits)) {
        return { ok: false, error: 'Nomor WhatsApp tujuan tidak valid (gunakan format internasional).' };
      }
      if (isPlaceholderOwnerNumber(digits)) {
        return { ok: false, error: 'Nomor placeholder tidak diizinkan sebagai tujuan penerusan.' };
      }
      if (seen.has(bare)) continue;
      seen.add(bare);
      out.push({
        type: item.type,
        value: bare,
        label: item.label.trim() || digits,
        phone: digits,
        verified: item.verified,
      });
    }
    return { ok: true, targets: out };
  };

  const buildForwardingOverview = (accountId: string) => {
    const account = manager.db.getAccount(accountId);
    if (!account) return null;
    const rt = manager.getRuntime(accountId);
    const snap = rt?.getSnapshot();
    const rawConnectedJid = snap?.connectedJid ?? null;
    const connectedBare = normalizeBareJid(rawConnectedJid);
    const connected = snap?.state === 'CONNECTED' && Boolean(connectedBare);
    const selfPhone = connectedBare
      ? canonicalizePhoneDigits(connectedBare)
      : account.phoneNumber
        ? canonicalizePhoneDigits(account.phoneNumber)
        : null;
    const selfDbInfo = connectedBare
      ? manager.db.resolveContactDisplayForAlert(accountId, connectedBare)
      : null;
    const cfgOwnerName =
      account.config.ownerName && account.config.ownerName.trim() !== 'Owner'
        ? account.config.ownerName.trim()
        : null;
    const selfName = selfDbInfo?.name?.trim() || cfgOwnerName || (account.label !== 'Primary' ? account.label : null);

    const primaryRes = resolveOwnerDestination(account.config, connectedBare);
    let primaryMethod: 'self' | 'contact' | 'phone' | 'group' = 'self';
    let primaryLabel = 'Belum dikonfigurasi';
    let primaryValue = '';
    if (primaryRes.mode === 'SELF_CHAT') {
      primaryMethod = 'self';
      primaryValue = 'SELF_CHAT';
      primaryLabel = selfPhone
        ? selfName
          ? `Chat Pribadi Sendiri · ${selfPhone} · ${selfName}`
          : `Chat Pribadi Sendiri · ${selfPhone}`
        : 'Chat Pribadi Sendiri (menunggu akun terhubung)';
    } else if (primaryRes.mode === 'CUSTOM_JID') {
      const bare = normalizeBareJid(account.config.ownerCustomJid ?? account.config.viewOnceCustomJid ?? '');
      primaryValue = bare ?? '';
      if (bare && bare.endsWith('@g.us')) {
        primaryMethod = 'group';
        const gName = manager.db.getConversationDisplayName(accountId, bare);
        primaryLabel = gName ? `Grup · ${gName}` : 'Grup WhatsApp';
      } else {
        primaryMethod = 'contact';
        const info = bare ? manager.db.resolveContactDisplayForAlert(accountId, bare) : { phone: null, name: null };
        primaryLabel = info.name
          ? `${info.name} · ${info.phone ?? canonicalizePhoneDigits(bare ?? '')}`
          : info.phone ?? canonicalizePhoneDigits(bare ?? '') ?? 'Kontak Khusus';
      }
    } else {
      primaryMethod = 'phone';
      primaryValue = canonicalizePhoneDigits(account.config.ownerNumber ?? '') || '';
      if (primaryValue) {
        const info = manager.db.resolveContactDisplayForAlert(accountId, `${primaryValue}@s.whatsapp.net`);
        primaryLabel = info.name ? `${info.name} · ${primaryValue}` : primaryValue;
      }
    }

    const features = FORWARDING_FEATURE_KEYS.map((feature) => {
      const rule = getEffectiveFeatureForwardingRule(account.config, feature);
      const resolution = resolveFeatureDestinations(account.config, feature, connectedBare, {
        connectedName: selfName,
      });
      return {
        feature,
        enabled: rule.enabled,
        mode: rule.mode,
        targets: rule.targets,
        status: resolution.status,
        resolvedDestinations: resolution.destinations,
        blockedReason: resolution.blockedReason,
      };
    });

    const recent = manager.db.listAutoForwardLogs(accountId, 500);
    const summary = {
      total: recent.length,
      success: recent.filter((r) => r.status === 'SUCCESS' || r.status === 'SENT').length,
      processing: recent.filter((r) => r.status === 'PROCESSING').length,
      failed: recent.filter((r) => r.status === 'FAILED').length,
      blockedConfig: recent.filter((r) => r.status === 'BLOCKED_CONFIG').length,
    };

    return {
      accountId,
      connected,
      self: {
        jid: connectedBare,
        phone: selfPhone,
        name: selfName,
      },
      primary: {
        method: primaryMethod,
        mode: primaryRes.mode,
        value: primaryValue,
        label: primaryLabel,
        status: primaryRes.status,
        error: primaryRes.error,
        normalizedPhone: primaryRes.normalizedPhone,
      },
      features,
      summary,
      readReceiptPolicy: account.config.readReceiptPolicy,
    };
  };

  api.get('/accounts/:id/forwarding', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const overview = buildForwardingOverview(accountId);
      if (!overview) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json(overview);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.put('/accounts/:id/forwarding/primary', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const body = z
        .object({
          method: z.enum(['self', 'contact', 'phone', 'group']),
          value: z.string().max(120).optional(),
          label: z.string().max(120).optional(),
          phone: z.string().max(32).optional(),
        })
        .parse(req.body ?? {});

      if (body.method === 'self') {
        manager.updateAccount(accountId, {
          config: {
            ownerDestinationMode: 'SELF_CHAT',
            viewOnceDestinationMode: 'SELF_CHAT',
          },
        });
      } else if (body.method === 'phone') {
        const digits = canonicalizePhoneDigits(body.phone ?? body.value ?? '');
        if (!digits || digits.length < 7 || digits.length > 16 || /^(\d)\1+$/.test(digits)) {
          res.status(400).json({ error: 'Format nomor internasional tidak valid (contoh: 6281234567890).' });
          return;
        }
        if (isPlaceholderOwnerNumber(digits)) {
          res.status(400).json({ error: 'Nomor placeholder tidak diizinkan sebagai tujuan utama.' });
          return;
        }
        manager.updateAccount(accountId, {
          config: {
            ownerNumber: digits,
            ownerDestinationMode: 'OWNER_DM',
            viewOnceDestinationMode: 'OWNER_DM',
          },
        });
      } else if (body.method === 'contact') {
        const rawVal = (body.value ?? '').trim();
        const bare = normalizeBareJid(rawVal.includes('@') ? rawVal : `${canonicalizePhoneDigits(rawVal)}@s.whatsapp.net`);
        const digits = canonicalizePhoneDigits(bare ?? rawVal);
        if (!bare || !bare.endsWith('@s.whatsapp.net') || !digits || isPlaceholderOwnerNumber(digits)) {
          res.status(400).json({ error: 'Kontak tujuan tidak valid.' });
          return;
        }
        manager.updateAccount(accountId, {
          config: {
            ownerCustomJid: bare,
            ownerDestinationMode: 'CUSTOM_JID',
            viewOnceCustomJid: bare,
            viewOnceDestinationMode: 'CUSTOM_JID',
          },
        });
      } else if (body.method === 'group') {
        const bare = normalizeBareJid(body.value ?? '');
        if (!bare || !bare.endsWith('@g.us')) {
          res.status(400).json({ error: 'Grup WhatsApp tujuan tidak valid.' });
          return;
        }
        manager.updateAccount(accountId, {
          config: {
            ownerCustomJid: bare,
            ownerDestinationMode: 'CUSTOM_JID',
            viewOnceCustomJid: bare,
            viewOnceDestinationMode: 'CUSTOM_JID',
          },
        });
      }

      res.json(buildForwardingOverview(accountId));
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.put('/accounts/:id/forwarding/features/:feature', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const featureParam = String(req.params.feature) as ForwardingFeatureKey;
      if (!FORWARDING_FEATURE_KEYS.includes(featureParam)) {
        res.status(400).json({ error: 'Fitur penerusan tidak dikenali.' });
        return;
      }

      const body = z
        .object({
          enabled: z.boolean(),
          mode: z.enum(['primary', 'custom']),
          targets: z.array(forwardingTargetSchema).max(30).default([]),
        })
        .parse(req.body ?? {});

      let cleanTargets: ForwardingTarget[] = [];
      if (body.mode === 'custom') {
        const validated = validateAndNormalizeForwardingTargets(body.targets);
        if (!validated.ok) {
          res.status(400).json({ error: validated.error });
          return;
        }
        if (body.enabled && validated.targets.length === 0) {
          res.status(400).json({ error: 'Pilih minimal satu tujuan khusus atau gunakan Tujuan Utama.' });
          return;
        }
        cleanTargets = validated.targets;
      }

      const nextRouting = {
        ...(account.config.forwardingRouting ?? {}),
        [featureParam]: {
          enabled: body.enabled,
          mode: body.mode,
          targets: cleanTargets,
        },
      };

      const flagPatch: Partial<typeof account.config> = { forwardingRouting: nextRouting };
      if (featureParam === 'anti_delete') {
        flagPatch.antiDeleteMode = body.enabled
          ? account.config.antiDeleteMode === 'chat'
            ? 'chat'
            : 'private'
          : 'off';
      } else if (featureParam === 'anti_edit') {
        flagPatch.antiEditEnabled = body.enabled;
      } else if (featureParam === 'status_download') {
        flagPatch.autoDownloadStatus = body.enabled;
      } else if (featureParam === 'auto_forward') {
        flagPatch.autoForwardEnabled = body.enabled;
      } else if (featureParam === 'view_once') {
        flagPatch.autoSaveViewOnce = body.enabled;
      }

      manager.updateAccount(accountId, { config: flagPatch });
      res.json(buildForwardingOverview(accountId));
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/forwarding/groups', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const rt = manager.getRuntime(accountId);
      if (rt) {
        const result = await rt.fetchLiveGroupsDirectory({ search, refresh });
        res.json(result);
        return;
      }
      const cached = manager.db.listGroups(accountId, { search, limit: 250, offset: 0 });
      res.json({
        connected: false,
        source: 'cache',
        groups: cached.items,
        total: cached.total,
        error: 'Akun WhatsApp belum aktif. Menampilkan cache grup tersimpan.',
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/forwarding/verify-phone', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const body = z.object({ phone: z.string().max(40) }).parse(req.body ?? {});
      const rt = manager.getRuntime(accountId);
      if (rt) {
        const verified = await rt.verifyForwardingPhone(body.phone);
        res.json(verified);
        return;
      }
      const digits = canonicalizePhoneDigits(body.phone);
      if (!digits || digits.length < 7 || digits.length > 16 || /^(\d)\1+$/.test(digits)) {
        res.json({
          valid: false,
          normalizedPhone: digits || null,
          jid: null,
          displayName: null,
          existsOnWhatsApp: null,
          source: 'format_only',
          error: 'Format nomor internasional tidak valid (contoh: 6281234567890).',
        });
        return;
      }
      if (isPlaceholderOwnerNumber(digits)) {
        res.json({
          valid: false,
          normalizedPhone: digits,
          jid: null,
          displayName: null,
          existsOnWhatsApp: null,
          source: 'format_only',
          error: 'Nomor placeholder tidak diizinkan sebagai tujuan penerusan.',
        });
        return;
      }
      const jid = `${digits}@s.whatsapp.net`;
      const local = manager.db.resolveContactDisplayForAlert(accountId, jid);
      res.json({
        valid: true,
        normalizedPhone: digits,
        jid,
        displayName: local.name || null,
        existsOnWhatsApp: null,
        source: local.name ? 'contacts' : 'format_only',
        error: null,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/forwarding/history', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const limit = Math.min(300, Math.max(1, Number(req.query.limit || 100)));
      const rawFeature = typeof req.query.feature === 'string' ? req.query.feature.trim() : '';
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const feature = FORWARDING_FEATURE_KEYS.includes(rawFeature as ForwardingFeatureKey)
        ? (rawFeature as ForwardingFeatureKey)
        : undefined;
      const allowedStatuses = new Set(['SUCCESS', 'PROCESSING', 'FAILED', 'BLOCKED_CONFIG', 'SENT', 'SKIPPED_DUPLICATE']);
      const status = allowedStatuses.has(rawStatus)
        ? (rawStatus as ForwardingHistoryStatus)
        : undefined;
      const logs = manager.db.listAutoForwardLogs(accountId, limit, { feature, status });
      res.json({ logs });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/owner-destination/test', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const body = z
        .object({
          confirmSend: z.boolean().optional(),
        })
        .parse(req.body ?? {});
      const rt = manager.getRuntime(accountId);
      if (!rt) {
        const destination = resolveOwnerDestination(account.config, null);
        res.json({
          sent: false,
          dryRun: true,
          requiresConfirmation: destination.status === 'READY',
          ackConfirmed: false,
          waMessageId: null,
          destination,
          connected: false,
          error:
            destination.status !== 'READY'
              ? destination.error
              : body.confirmSend
                ? 'Akun WhatsApp belum terhubung. Pengiriman test dibatalkan.'
                : null,
        });
        return;
      }
      const result = await rt.testOwnerDestination({ confirmSend: Boolean(body.confirmSend) });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- Automation Studio (IF/ELSE Rules & Logs) ---

  const automationRuleSchema = z.object({
    name: z.string().trim().min(1).max(80),
    enabled: z.boolean().default(true),
    scope: z.enum(['all', 'private', 'group']).default('all'),
    matchType: z.enum(['contains', 'equals', 'starts_with', 'regex']).default('contains'),
    keyword: z.string().max(200).default(''),
    senderFilter: z.string().max(300).default(''),
    timeStart: z.string().max(10).default(''),
    timeEnd: z.string().max(10).default(''),
    responseText: z.string().max(2000).default(''),
    elseResponseText: z.string().max(2000).default(''),
    cooldownSeconds: z.number().int().min(0).max(86400).default(30),
  });

  api.get('/accounts/:id/automations', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json({ rules: manager.db.listAutomationRules(accountId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/automations', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const parsed = automationRuleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid automation rule.' });
        return;
      }
      const rule = manager.db.createAutomationRule({
        id: `ar-${crypto.randomBytes(6).toString('hex')}`,
        accountId,
        ...parsed.data,
      });
      res.status(201).json({ rule });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.patch('/accounts/:id/automations/:ruleId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const parsed = automationRuleSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid automation rule patch.' });
        return;
      }
      const rule = manager.db.updateAutomationRule(accountId, String(req.params.ruleId), parsed.data);
      if (!rule) {
        res.status(404).json({ error: 'Automation rule not found.' });
        return;
      }
      res.json({ rule });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/automations/:ruleId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const ok = manager.db.deleteAutomationRule(accountId, String(req.params.ruleId));
      res.json({ ok });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/automation-logs', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const limit = Number(req.query.limit || 100);
      res.json({ logs: manager.db.listAutomationLogs(accountId, limit) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- Personal Vault (CRUD, Search, JSON Export/Import) ---

  const vaultItemSchema = z.object({
    id: z.string().trim().min(1).max(64).optional(),
    category: z.enum(['note', 'message', 'media_ref', 'template', 'contact']).default('note'),
    title: z.string().trim().min(1).max(120),
    content: z.string().max(10000).default(''),
    tags: z.array(z.string().trim().max(32)).max(12).default([]),
    sourceChatId: z.string().max(100).nullable().default(null),
  });

  api.get('/accounts/:id/vault', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      res.json({ items: manager.db.listVaultItems(accountId, { category, search }) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/vault', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const parsed = vaultItemSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid vault item.' });
        return;
      }
      const item = manager.db.upsertVaultItem({
        id: parsed.data.id ?? `vi-${crypto.randomBytes(6).toString('hex')}`,
        accountId,
        category: parsed.data.category,
        title: parsed.data.title,
        content: parsed.data.content,
        tags: parsed.data.tags,
        sourceChatId: parsed.data.sourceChatId,
      });
      res.status(201).json({ item });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/vault/:itemId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const ok = manager.db.deleteVaultItem(accountId, String(req.params.itemId));
      res.json({ ok });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/vault/export', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const items = manager.db.listVaultItems(accountId);
      res.json({
        appName: 'WA AGENT',
        packageId: 'wa.agent.cuya',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        accountId,
        items,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/vault/import', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const schema = z.object({ items: z.array(vaultItemSchema).max(500) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid vault import payload.' });
        return;
      }
      let imported = 0;
      for (const raw of parsed.data.items) {
        manager.db.upsertVaultItem({
          id: raw.id ?? `vi-${crypto.randomBytes(6).toString('hex')}`,
          accountId,
          category: raw.category,
          title: raw.title,
          content: raw.content,
          tags: raw.tags,
          sourceChatId: raw.sourceChatId,
        });
        imported += 1;
      }
      res.json({ ok: true, imported });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- Studio Inbox (strictly local read; explicit send & explicit mark-read) ---

  api.get('/accounts/:id/chats', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const filterRaw = typeof req.query.filter === 'string' ? req.query.filter.toUpperCase() : 'ALL';
      const filter = ['ALL', 'PRIVATE', 'GROUP', 'UNREAD', 'UNREPLIED'].includes(filterRaw)
        ? (filterRaw as 'ALL' | 'PRIVATE' | 'GROUP' | 'UNREAD' | 'UNREPLIED')
        : 'ALL';
      const sortRaw = typeof req.query.sort === 'string' ? req.query.sort.toLowerCase() : 'recent';
      const sort = ['recent', 'unread', 'unreplied', 'priority', 'name'].includes(sortRaw)
        ? (sortRaw as 'recent' | 'unread' | 'unreplied' | 'priority' | 'name')
        : 'recent';
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const limit = Number(req.query.limit || 50);
      const offset = Number(req.query.offset || 0);
      const result = manager.inbox.listConversations(accountId, { search, filter, sort, limit, offset });
      if (!result) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/chats/:chatId/messages', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const chatId = decodeURIComponent(String(req.params.chatId));
      const limit = Number(req.query.limit || 60);
      const offset = Number(req.query.offset || 0);
      const markViewedLocally = req.query.markViewed !== 'false';
      const result = manager.inbox.getMessages(accountId, chatId, {
        limit,
        offset,
        markViewedLocally,
      });
      if (!result) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/chats/:chatId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const chatId = decodeURIComponent(String(req.params.chatId));
      const ok = manager.inbox.deleteConversation(accountId, chatId);
      res.json({ ok });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/chats/:chatId/send', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const chatId = decodeURIComponent(String(req.params.chatId));
      const text = typeof (req.body as { text?: unknown })?.text === 'string'
        ? (req.body as { text: string }).text.trim()
        : '';
      if (!text || text.length > 4000) {
        res.status(400).json({ error: 'Message text is required (1-4000 characters).' });
        return;
      }
      const rt = manager.getRuntime(accountId);
      if (!rt) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const message = await rt.sendText(chatId, text);
      res.status(201).json({ message });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/chats/:chatId/mark-read', (_req: Request, res: Response) => {
    res.status(403).json({
      error: 'Read receipts are strictly disabled (policy: NEVER). WA AGENT never sends WhatsApp read receipts.',
    });
  });

  api.get('/accounts/:id/avatar', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const jid = typeof req.query.jid === 'string' ? req.query.jid.trim() : '';
      if (!jid || jid.length > 120 || !/^[A-Za-z0-9._:+-]+@(s\.whatsapp\.net|g\.us|lid)$/.test(jid)) {
        res.status(400).json({ error: 'Invalid JID parameter.' });
        return;
      }
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const rt = manager.getRuntime(accountId);
      if (!rt) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const result = await rt.getProfilePictureUrlCached(jid, forceRefresh);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/avatar-file/:fileName', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const rawName = String(req.params.fileName);
      const absPath = resolveLocalAvatarFile(manager.db.dataDir, accountId, rawName);
      if (!absPath) {
        res.status(404).json({ error: 'Cached avatar not found.' });
        return;
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.sendFile(absPath);
    } catch {
      res.status(404).json({ error: 'Cached avatar not accessible.' });
    }
  });

  api.get('/system/updates', async (_req: Request, res: Response) => {
    try {
      const result = await checkOfficialUpdates({
        currentVersion: ANDROID_BUNDLE_META.versionName,
        currentVersionCode: ANDROID_BUNDLE_META.versionCode,
        pluginCount: manager.plugins.getPlugins().length,
        commandCount: manager.plugins.getUniqueCommands().length,
        manifestUrl: process.env.WA_AGENT_UPDATE_MANIFEST_URL || null,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/ai-status', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const overview = manager.ai.getOverview(accountId);
      const base = buildAiProviderStatus(overview.connectedCount > 0);
      res.json({
        ...base,
        reason:
          overview.status === 'CONNECTED'
            ? `${overview.connectedCount} provider AI terhubung dan terverifikasi.`
            : overview.status === 'CONFIGURED'
              ? `${overview.configuredCount} provider dikonfigurasi — jalankan Test Connection untuk memverifikasi.`
              : overview.status === 'DISABLED'
                ? 'AI dinonaktifkan oleh Emergency Disable.'
                : base.reason,
        status: overview.status,
        configured: overview.configuredCount > 0,
        connectedCount: overview.connectedCount,
        configuredCount: overview.configuredCount,
        routingMode: overview.settings.routingMode,
        envGeminiPresent: overview.envGeminiPresent,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- AI Provider Center (Multi-Provider, Free-First, Encrypted BYOK) ---

  const aiProviderSaveSchema = z
    .object({
      id: z.string().trim().min(1).max(48).optional(),
      catalogId: z.string().trim().min(1).max(48),
      displayName: z.string().trim().min(1).max(64).optional(),
      baseUrl: z.string().trim().max(300).optional(),
      authHeader: z.string().trim().max(40).optional(),
      defaultModel: z.string().trim().min(1).max(128).optional(),
      customModels: z.array(z.string().trim().min(1).max(128)).max(30).optional(),
      apiKey: z.string().max(400).nullable().optional(),
      enabled: z.boolean().optional(),
      priority: z.number().int().min(1).max(999).optional(),
      tierOverride: z.enum(['free', 'paid', 'trial', 'local', 'unknown']).nullable().optional(),
      allowLocal: z.boolean().optional(),
    })
    .strict();

  const aiSettingsPatchSchema = z
    .object({
      routingMode: z
        .enum(['FREE_ONLY', 'FREE_FIRST', 'BALANCED', 'BEST_QUALITY', 'LOWEST_LATENCY', 'LOWEST_COST', 'MANUAL'])
        .optional(),
      allowPaidProvider: z.boolean().optional(),
      autoPaidFallback: z.boolean().optional(),
      requireUserApprovalForPaid: z.boolean().optional(),
      defaultProviderId: z.string().trim().max(48).nullable().optional(),
      dailyRequestLimit: z.number().int().min(1).max(100000).optional(),
      monthlySpendingLimitUsd: z.number().min(0).max(10000).optional(),
      emergencyDisableAi: z.boolean().optional(),
      sharedApiKeyEnabled: z.boolean().optional(),
      mode: z.enum(['PERSONAL', 'SAFE_SHARING']).optional(),
      privacyExcludePrivateChats: z.boolean().optional(),
      privacyRedactPii: z.boolean().optional(),
      privacyRequireConsent: z.boolean().optional(),
      featureRoutes: z
        .record(
          z.string(),
          z.object({
            enabled: z.boolean(),
            providerId: z.string().trim().max(48).optional(),
            modelId: z.string().trim().max(128).optional(),
            fallbackProviderId: z.string().trim().max(48).optional(),
            fallbackModelId: z.string().trim().max(128).optional(),
            dailyLimit: z.number().int().min(1).max(10000).optional(),
            monthlySpendLimitUsd: z.number().min(0).max(10000).optional(),
            priority: z.number().int().min(1).max(999).optional(),
          })
        )
        .optional(),
    })
    .strict();

  api.get('/accounts/:id/ai/overview', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json(manager.ai.getOverview(accountId));
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/ai/providers', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const parsed = aiProviderSaveSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid provider payload.' });
        return;
      }
      const saved = manager.ai.saveProvider(accountId, parsed.data);
      res.status(201).json({ provider: saved });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.patch('/accounts/:id/ai/providers/:providerId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const providerId = String(req.params.providerId).trim().toLowerCase();
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const existing = manager.ai.listProviders(accountId).find((p) => p.id === providerId);
      if (!existing) {
        res.status(404).json({ error: 'AI provider not found.' });
        return;
      }
      const parsed = aiProviderSaveSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid provider update.' });
        return;
      }
      const saved = manager.ai.saveProvider(accountId, {
        ...parsed.data,
        id: providerId,
        catalogId: parsed.data.catalogId ?? existing.catalogId,
      });
      res.json({ provider: saved });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/ai/providers/:providerId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const providerId = String(req.params.providerId).trim().toLowerCase();
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      if (providerId === 'gemini') {
        manager.db.setAccountGeminiKey(accountId, null);
      }
      const deleted = manager.ai.deleteProvider(accountId, providerId);
      res.json({ ok: true, deleted });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/ai/providers/:providerId/test', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const providerId = String(req.params.providerId).trim().toLowerCase();
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const modelOverride =
        typeof (req.body as { model?: unknown })?.model === 'string'
          ? (req.body as { model: string }).model.trim()
          : undefined;
      const result = await manager.ai.testConnection(accountId, providerId, modelOverride);
      res.status(result.ok ? 200 : 502).json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.put('/accounts/:id/ai/settings', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const parsed = aiSettingsPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid AI settings payload.' });
        return;
      }
      const settings = manager.ai.updateSettings(accountId, parsed.data);
      res.json({ settings });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/ai/usage', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const onlyErrors = req.query.onlyErrors === '1' || req.query.onlyErrors === 'true';
      const limit = Number(req.query.limit || 50);
      res.json({
        summary: manager.db.getAiUsageSummary(accountId),
        logs: manager.db.listAiUsageLogs(accountId, { onlyErrors, limit }),
        auditLogs: manager.db.listAiAuditLogs(accountId, 40),
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/ai/generate', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const schema = z.object({
        feature: z.enum([
          'general_chat',
          'message_summarization',
          'long_conversation_summary',
          'smart_reply',
          'translation',
          'tone_rewrite',
          'text_extraction',
          'media_understanding',
          'audio_transcription',
          'audio_generation',
          'document_analysis',
          'semantic_search',
          'reranking',
          'automation_assistant',
          'plugin_assistant',
          'error_diagnosis',
          'bot_config_assistant',
          'inbox_organization',
        ]),
        prompt: z.string().trim().min(1).max(6000),
        systemInstruction: z.string().max(1000).optional(),
        providerId: z.string().trim().max(48).optional(),
        modelId: z.string().trim().max(128).optional(),
        isPrivateChat: z.boolean().optional(),
        consentGranted: z.boolean().optional(),
        allowPaidOverride: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid AI generation payload.' });
        return;
      }
      const result = await manager.ai.generate({
        accountId,
        ...parsed.data,
      });
      res.status(result.ok ? 200 : result.code === 'PAID_BLOCKED' || result.code === 'CONSENT_REQUIRED' || result.code === 'PRIVATE_CHAT_EXCLUDED' ? 403 : result.code === 'LIMIT_EXCEEDED' || result.code === 'SPEND_LIMIT_EXCEEDED' || result.code === 'RATE_LIMITED' ? 429 : 502).json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/ai/compatible-models', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const byFeature = manager.ai.getCompatibleModelsByFeature(accountId);
      const feat = typeof req.query.feature === 'string' ? req.query.feature.trim() : '';
      if (feat) {
        if (!(feat in byFeature)) {
          res.status(400).json({ error: `Unknown AI feature "${feat}".` });
          return;
        }
        res.json({ feature: feat, models: byFeature[feat as AiFeatureKey] });
        return;
      }
      res.json({ compatibleModelsByFeature: byFeature });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/ai/features/:featureKey', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const featureKey = String(req.params.featureKey).trim() as AiFeatureKey;
      const settings = manager.ai.resetFeatureRoute(accountId, featureKey);
      res.json({ ok: true, settings });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  const aiMediaStore = new AiMediaStore(DATA_DIR);
  const aiMultimodal = new AiMultimodalService(manager.ai, { mediaStore: aiMediaStore });
  const aiSpecialized = new AiSpecializedService(manager.ai);

  // --- Multimodal Capability Matrix, Image Gen/Edit, Document Studio & Isolated AI Media Library ---

  api.get('/accounts/:id/ai/capability-matrix', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json({
        accountId,
        matrix: AI_PROVIDER_CAPABILITY_MATRIX,
        note: 'Capabilities marked MOCK_TESTED_ONLY or IMPLEMENTED_NOT_LIVE_TESTED have not been verified against live external API keys.',
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/ai/images/generate', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const parsed = z
        .object({
          prompt: z.string().trim().min(1).max(2000),
          aspectRatio: z.enum(['1:1', '16:9', '9:16', '4:3', '3:4']).optional(),
          size: z.enum(['1K', '2K']).optional(),
          providerId: z.string().trim().min(1).max(80).optional(),
          modelId: z.string().trim().min(1).max(160).optional(),
          consentGranted: z.boolean().optional(),
          allowPaidOverride: z.boolean().optional(),
          saveToLibrary: z.boolean().optional(),
        })
        .strict()
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid image generation payload.' });
        return;
      }
      const result = await aiMultimodal.generateImage({ accountId, ...parsed.data });
      if (!result.ok) {
        const status =
          result.code === 'PAID_BLOCKED' || result.code === 'AI_DISABLED' || result.code === 'CONSENT_REQUIRED'
            ? 403
            : result.code === 'CAPABILITY_MISMATCH' || result.code === 'PROVIDER_UNSUPPORTED'
              ? 422
              : result.code === 'INVALID_INPUT'
                ? 400
                : 502;
        res.status(status).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/ai/images/edit', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const parsed = z
        .object({
          prompt: z.string().trim().min(1).max(2000),
          sourceImageBase64: z.string().min(8).max(12 * 1024 * 1024),
          sourceMimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
          aspectRatio: z.enum(['1:1', '16:9', '9:16', '4:3', '3:4']).optional(),
          size: z.enum(['1K', '2K']).optional(),
          providerId: z.string().trim().min(1).max(80).optional(),
          modelId: z.string().trim().min(1).max(160).optional(),
          consentGranted: z.boolean().optional(),
          allowPaidOverride: z.boolean().optional(),
          saveToLibrary: z.boolean().optional(),
        })
        .strict()
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid image edit payload.' });
        return;
      }
      const result = await aiMultimodal.editImage({ accountId, ...parsed.data });
      if (!result.ok) {
        const status =
          result.code === 'PAID_BLOCKED' || result.code === 'AI_DISABLED' || result.code === 'CONSENT_REQUIRED'
            ? 403
            : result.code === 'CAPABILITY_MISMATCH' || result.code === 'PROVIDER_UNSUPPORTED'
              ? 422
              : result.code === 'INVALID_INPUT' || result.code === 'UNSUPPORTED_MIME' || result.code === 'PAYLOAD_TOO_LARGE'
                ? 400
                : 502;
        res.status(status).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/ai/documents/generate', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const parsed = z
        .object({
          format: z.enum(['pdf', 'docx', 'xlsx', 'pptx', 'csv', 'md', 'txt']),
          title: z.string().trim().min(1).max(140),
          subtitle: z.string().max(240).optional(),
          author: z.string().max(100).optional(),
          body: z.string().max(100_000).optional(),
          sections: z
            .array(
              z.object({
                heading: z.string().max(200),
                paragraphs: z.array(z.string().max(10_000)).max(30),
                bullets: z.array(z.string().max(1000)).max(40).optional(),
              })
            )
            .max(30)
            .optional(),
          table: z
            .object({
              sheetName: z.string().max(40).optional(),
              headers: z.array(z.string().max(120)).min(1).max(30),
              rows: z.array(z.array(z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]))).max(500),
            })
            .optional(),
          slides: z
            .array(
              z.object({
                title: z.string().max(160),
                bullets: z.array(z.string().max(600)).max(12),
              })
            )
            .max(25)
            .optional(),
          saveToLibrary: z.boolean().optional(),
        })
        .strict()
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid document generation payload.' });
        return;
      }

      const generated = await generateDocument({
        ...parsed.data,
        format: parsed.data.format as DocumentFormat,
      });

      const mediaItem =
        parsed.data.saveToLibrary !== false
          ? aiMediaStore.saveItem({
              accountId,
              buffer: generated.buffer,
              mimeType: generated.mimeType,
              fileName: generated.fileName,
              source: 'ai_doc_gen',
              providerId: 'local_pure_js',
              model: `document-generator/${generated.format}`,
              promptSummary: parsed.data.title,
            })
          : null;

      res.json({
        ok: true,
        format: generated.format,
        fileName: generated.fileName,
        mimeType: generated.mimeType,
        sizeBytes: generated.sizeBytes,
        validated: generated.validated,
        validationDetail: generated.validationDetail,
        mediaItem,
        draftOnly: true,
        requiresExplicitSendApproval: true,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/ai-media', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const kindRaw = String(req.query.kind ?? 'all').toLowerCase();
      const kind = (['all', 'image', 'audio', 'video', 'document'].includes(kindRaw) ? kindRaw : 'all') as
        | 'all'
        | 'image'
        | 'audio'
        | 'video'
        | 'document';
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const limit = Number(req.query.limit ?? 30);
      const offset = Number(req.query.offset ?? 0);
      res.json(aiMediaStore.listItems(accountId, { kind, search, limit, offset }));
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/ai-media/:itemId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const itemId = String(req.params.itemId);
      const loaded = aiMediaStore.readItemBytes(accountId, itemId);
      if (!loaded) {
        res.status(404).json({ error: 'AI media item not found.' });
        return;
      }
      const isDownload = req.query.download === '1';
      res.setHeader('Content-Type', loaded.item.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        `${isDownload ? 'attachment' : 'inline'}; filename="${loaded.item.fileName.replace(/["\\\r\n]/g, '_')}"`
      );
      res.send(loaded.buffer);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.patch('/accounts/:id/ai-media/:itemId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const itemId = String(req.params.itemId);
      const parsed = z.object({ fileName: z.string().trim().min(1).max(120) }).strict().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid file name.' });
        return;
      }
      const updated = aiMediaStore.renameItem(accountId, itemId, parsed.data.fileName);
      if (!updated) {
        res.status(404).json({ error: 'AI media item not found.' });
        return;
      }
      res.json({ item: updated });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/ai-media/:itemId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const itemId = String(req.params.itemId);
      const deleted = aiMediaStore.deleteItem(accountId, itemId);
      if (!deleted) {
        res.status(404).json({ error: 'AI media item not found.' });
        return;
      }
      res.json({ deleted: true, itemId });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- Phase 5–9: Multi API Keys, Multi-Agent, Token Optimizer & MCP Ecosystem ---
  const credentialManager = new AiCredentialManager(manager.db);
  const tokenOptimizer = new TokenOptimizer(manager.db);
  const multiAgent = new MultiAgentOrchestrator(manager.db, manager.ai, tokenOptimizer);
  const mcpService = new McpEcosystemService(manager.db);

  // Multi API Key Credential Manager (unlimited entries per provider, AES-256-GCM)
  api.get('/accounts/:id/ai/credentials', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const providerId = typeof req.query.providerId === 'string' ? req.query.providerId : undefined;
      res.json({ credentials: credentialManager.listCredentials(accountId, providerId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/ai/credentials', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const schema = z.object({
        providerId: z.string().trim().min(2).max(48),
        label: z.string().trim().min(1).max(80),
        secret: z.string().trim().min(6).max(512),
        priority: z.number().int().min(1).max(999).optional(),
        enabled: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid credential payload.' });
        return;
      }
      const credential = credentialManager.addCredential({ accountId, ...parsed.data });
      res.status(201).json({ credential });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.patch('/accounts/:id/ai/credentials/:credId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const schema = z.object({
        label: z.string().trim().min(1).max(80).optional(),
        secret: z.string().trim().min(6).max(512).optional(),
        enabled: z.boolean().optional(),
        priority: z.number().int().min(1).max(999).optional(),
        clearCooldown: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid patch payload.' });
        return;
      }
      const updated = credentialManager.updateCredential(accountId, String(req.params.credId), parsed.data);
      if (!updated) {
        res.status(404).json({ error: 'Credential not found.' });
        return;
      }
      res.json({ credential: updated });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/ai/credentials/:credId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const deleted = credentialManager.deleteCredential(accountId, String(req.params.credId));
      if (!deleted) {
        res.status(404).json({ error: 'Credential not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // Multi-Agent Builder & Orchestrator
  api.get('/accounts/:id/ai/agents', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      res.json({ agents: multiAgent.ensureDefaultAgents(accountId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/ai/agents', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const schema = z.object({
        id: z.string().trim().max(80).optional(),
        name: z.string().trim().min(1).max(80),
        role: z.enum(['orchestrator', 'research', 'analyst', 'strategist', 'specialist', 'reviewer', 'synthesis']),
        description: z.string().max(260).optional(),
        providerId: z.string().max(48).nullable().optional(),
        modelId: z.string().max(128).nullable().optional(),
        capabilities: z.array(z.string().max(40)).max(16).optional(),
        permissions: z.array(z.string().max(40)).max(12).optional(),
        contextBudget: z.number().int().min(200).max(8000).optional(),
        tokenBudget: z.number().int().min(100).max(4000).optional(),
        timeoutMs: z.number().int().min(2000).max(60000).optional(),
        enabled: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid agent payload.' });
        return;
      }
      const agent = multiAgent.saveAgent(accountId, parsed.data);
      res.json({ agent });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/ai/agents/:agentId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const deleted = multiAgent.deleteAgent(accountId, String(req.params.agentId));
      res.json({ deleted });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/ai/orchestrate', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const schema = z.object({
        prompt: z.string().trim().min(1).max(4000),
        mode: z.enum(['SIMPLE', 'SMART', 'EXPERT', 'CONSENSUS']).optional(),
        consentGranted: z.boolean().optional(),
        useCache: z.boolean().optional(),
        maxTaskTokens: z.number().int().min(150).max(6000).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid orchestration request.' });
        return;
      }
      const result = await multiAgent.execute({ accountId, ...parsed.data });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/ai/orchestrate/runs', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      res.json({ runs: multiAgent.listRuns(accountId, 30) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // Token Optimizer
  api.get('/accounts/:id/ai/optimizer/analytics', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      res.json(tokenOptimizer.getAnalytics(accountId));
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/ai/optimizer/cache/clear', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const cleared = tokenOptimizer.clearCache(accountId);
      res.json({ cleared });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // MCP Manager, Client & Tool Registry
  api.get('/accounts/:id/mcp/connectors', (_req: Request, res: Response) => {
    res.json({ connectors: mcpService.getPreparedConnectors() });
  });

  api.get('/accounts/:id/mcp/servers', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      res.json({ servers: mcpService.listServers(accountId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/mcp/servers', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const schema = z.object({
        name: z.string().trim().min(1).max(80),
        transport: z.enum(['streamable_http', 'stdio']),
        endpointOrCmd: z.string().trim().min(1).max(300),
        args: z.array(z.string().max(120)).max(12).optional(),
        authToken: z.string().max(512).optional(),
        riskLevel: z.enum(['low', 'medium', 'high']).optional(),
        timeoutMs: z.number().int().min(2000).max(45000).optional(),
        allowedTools: z.array(z.string().max(80)).max(50).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid MCP server payload.' });
        return;
      }
      const server = mcpService.addServer(accountId, parsed.data);
      res.status(201).json({ server });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/mcp/servers/:srvId/approve', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const schema = z.object({ approved: z.boolean(), note: z.string().max(200).optional() });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid approval payload.' });
        return;
      }
      const server = mcpService.approveServer(accountId, String(req.params.srvId), parsed.data.approved, parsed.data.note);
      if (!server) {
        res.status(404).json({ error: 'MCP server not found.' });
        return;
      }
      res.json({ server });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/mcp/servers/:srvId/enabled', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const enabled = Boolean(req.body?.enabled);
      const server = mcpService.setServerEnabled(accountId, String(req.params.srvId), enabled);
      if (!server) {
        res.status(404).json({ error: 'MCP server not found.' });
        return;
      }
      res.json({ server });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/mcp/servers/:srvId/connect', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const out = await mcpService.connectAndDiscover(accountId, String(req.params.srvId));
      res.json(out);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/mcp/servers/:srvId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const deleted = mcpService.deleteServer(accountId, String(req.params.srvId));
      res.json({ deleted });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/mcp/tools', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      res.json({ tools: mcpService.listDiscoveredTools(accountId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/mcp/logs', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      res.json({ logs: mcpService.listExecutionLogs(accountId, 30) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/ai/specialized/:capability', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const capability = String(req.params.capability).trim();
      const baseFields = {
        providerId: z.string().trim().max(48).optional(),
        modelId: z.string().trim().max(128).optional(),
        isPrivateChat: z.boolean().optional(),
        consentGranted: z.boolean().optional(),
        allowPaidOverride: z.boolean().optional(),
        timeoutMs: z.number().int().min(1000).max(60_000).optional(),
      };

      const sendResult = (result: { ok: boolean; code?: string }) => {
        const status = result.ok
          ? 200
          : result.code === 'PAYLOAD_TOO_LARGE'
            ? 413
            : result.code === 'INVALID_INPUT' || result.code === 'UNSUPPORTED_MIME'
              ? 400
              : result.code === 'PAID_BLOCKED' ||
                  result.code === 'CONSENT_REQUIRED' ||
                  result.code === 'PRIVATE_CHAT_EXCLUDED' ||
                  result.code === 'AI_DISABLED' ||
                  result.code === 'FEATURE_DISABLED'
                ? 403
                : result.code === 'LIMIT_EXCEEDED' ||
                    result.code === 'SPEND_LIMIT_EXCEEDED' ||
                    result.code === 'RATE_LIMITED'
                  ? 429
                  : 502;
        res.status(status).json(result);
      };

      if (capability === 'vision') {
        const parsed = z
          .object({ ...baseFields, imageBase64: z.string().min(1).max(7_500_000), mimeType: z.string().min(1).max(64), prompt: z.string().trim().min(1).max(2000) })
          .strict()
          .safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid vision payload.' });
          return;
        }
        sendResult(await aiSpecialized.analyzeMedia({ accountId, ...parsed.data }));
        return;
      }

      if (capability === 'audio_transcription') {
        const parsed = z
          .object({
            ...baseFields,
            audioBase64: z.string().min(1).max(7_800_000),
            mimeType: z.string().min(1).max(64),
            prompt: z.string().max(400).optional(),
            language: z.string().max(10).optional(),
          })
          .strict()
          .safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid audio transcription payload.' });
          return;
        }
        sendResult(await aiSpecialized.transcribeAudio({ accountId, ...parsed.data }));
        return;
      }

      if (capability === 'tts') {
        const parsed = z
          .object({ ...baseFields, text: z.string().trim().min(1).max(4000), voice: z.string().trim().max(64).optional() })
          .strict()
          .safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid TTS payload.' });
          return;
        }
        sendResult(await aiSpecialized.synthesizeSpeech({ accountId, ...parsed.data }));
        return;
      }

      if (capability === 'document') {
        const parsed = z
          .object({
            ...baseFields,
            documentBase64: z.string().min(1).max(7_500_000).optional(),
            textContent: z.string().max(12_000).optional(),
            mimeType: z.string().min(1).max(64),
            prompt: z.string().trim().min(1).max(2000),
          })
          .strict()
          .safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid document payload.' });
          return;
        }
        sendResult(await aiSpecialized.analyzeDocument({ accountId, ...parsed.data }));
        return;
      }

      if (capability === 'embedding') {
        const parsed = z
          .object({ ...baseFields, texts: z.array(z.string().min(1).max(2000)).min(1).max(32) })
          .strict()
          .safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid embedding payload.' });
          return;
        }
        sendResult(await aiSpecialized.embedTexts({ accountId, ...parsed.data }));
        return;
      }

      if (capability === 'rerank') {
        const parsed = z
          .object({
            ...baseFields,
            query: z.string().trim().min(1).max(1000),
            documents: z.array(z.string().max(2000)).min(1).max(50),
            topN: z.number().int().min(1).max(50).optional(),
          })
          .strict()
          .safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid rerank payload.' });
          return;
        }
        sendResult(await aiSpecialized.rerankDocuments({ accountId, ...parsed.data }));
        return;
      }

      res.status(400).json({
        error: `Unsupported specialized capability "${capability}". Allowed: vision, audio_transcription, tts, document, embedding, rerank.`,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- Server-Side Owner Permission Gate (backed by SQLite ai_permission_requests + ai_allow/ai_deny KV) ---

  api.get('/accounts/:id/ai/permissions', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json(manager.db.getAiPermissionState(accountId));
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/ai/permissions/requests', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const schema = z
        .object({
          senderJid: z.string().trim().min(3).max(128),
          senderDigits: z.string().max(24).optional(),
          chatId: z.string().max(128).optional(),
          requestText: z.string().trim().min(1).max(300),
          scope: z.enum(['ai_chat', 'ai_media', 'ai_tools']).default('ai_chat'),
          expiresAt: z.number().int().positive().nullable().optional(),
        })
        .strict();
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid permission request payload.' });
        return;
      }
      if (parsed.data.expiresAt !== null && parsed.data.expiresAt !== undefined && parsed.data.expiresAt <= Date.now()) {
        res.status(400).json({ error: 'expiresAt must be a future timestamp.' });
        return;
      }
      const created = manager.db.createAiPermissionRequest({
        id: `perm-${crypto.randomUUID().slice(0, 8)}`,
        accountId,
        ...parsed.data,
      });
      res.status(201).json({ request: created, state: manager.db.getAiPermissionState(accountId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/ai/permissions/requests/:reqId/decide', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const reqId = String(req.params.reqId).trim();
      const schema = z
        .object({
          decision: z.enum(['approved', 'denied', 'revoked']),
        })
        .strict();
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid decision payload.' });
        return;
      }
      const decided = manager.db.decideAiPermissionRequest(accountId, reqId, parsed.data.decision, 'owner');
      if (!decided) {
        res.status(404).json({ error: 'Permission request not found.' });
        return;
      }
      res.json({ ...decided, state: manager.db.getAiPermissionState(accountId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/ai/permissions/rules/:target', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const target = String(req.params.target).trim();
      if (!target) {
        res.status(400).json({ error: 'Target identifier is required.' });
        return;
      }
      const result = manager.db.removeAiPermissionRule(accountId, target);
      res.json({ ...result, state: manager.db.getAiPermissionState(accountId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/ai/permissions/requests/:reqId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const reqId = String(req.params.reqId).trim();
      const deleted = manager.db.deleteAiPermissionRequest(accountId, reqId);
      res.json({ ok: true, deleted, state: manager.db.getAiPermissionState(accountId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/groups', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const limit = Number(req.query.limit || 100);
      const offset = Number(req.query.offset || 0);
      res.json(manager.db.listGroups(accountId, { search, limit, offset }));
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/media', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const rawCat = typeof req.query.category === 'string' ? req.query.category.toLowerCase() : 'all';
      const allowedCats = ['all', 'image', 'video', 'audio', 'document', 'private', 'group', 'status'];
      const category = (allowedCats.includes(rawCat) ? rawCat : 'all') as
        | 'all'
        | 'image'
        | 'video'
        | 'audio'
        | 'document'
        | 'private'
        | 'group'
        | 'status';
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const limit = Number(req.query.limit || 36);
      const offset = Number(req.query.offset || 0);
      res.json(manager.db.listMediaLibrary(accountId, { category, search, limit, offset }));
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/media/:mediaId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const mediaId = String(req.params.mediaId);
      const resolved = manager.inbox.resolveMediaFile(accountId, mediaId);
      if (!resolved) {
        res.status(404).json({ error: 'Media item not found.' });
        return;
      }
      const rawMime = (resolved.media.mimeType || 'application/octet-stream').trim().toLowerCase();
      const baseMime = rawMime.split(';')[0]?.trim() || 'application/octet-stream';
      const isActiveWebContent =
        baseMime === 'text/html' ||
        baseMime === 'application/xhtml+xml' ||
        baseMime === 'image/svg+xml' ||
        baseMime === 'text/javascript' ||
        baseMime === 'application/javascript' ||
        baseMime === 'text/xml' ||
        baseMime === 'application/xml';
      const safeDownloadName =
        String(resolved.media.fileName || 'media.bin')
          .replace(/[^\x20-\x7E]/g, '_')
          .replace(/["\\;\r\n]/g, '_')
          .trim() || 'media.bin';
      res.setHeader('Content-Type', isActiveWebContent ? 'application/octet-stream' : resolved.media.mimeType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader(
        'Content-Disposition',
        `${isActiveWebContent ? 'attachment' : 'inline'}; filename="${safeDownloadName}"`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(resolved.absPath);
    } catch {
      res.status(404).json({ error: 'Media item not accessible.' });
    }
  });

  // --- Redacted Logs ---

  api.get('/logs', (req: Request, res: Response) => {
    const accountId = typeof req.query.accountId === 'string' && req.query.accountId ? req.query.accountId : undefined;
    const levelRaw = typeof req.query.level === 'string' && req.query.level !== 'ALL' ? req.query.level : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const limit = Number(req.query.limit || 200);
    res.json({
      logs: manager.logger.getEntries({
        accountId,
        level: levelRaw as LogLevel | undefined,
        search,
        limit,
      }),
    });
  });

  api.delete('/logs', (req: Request, res: Response) => {
    const accountId = typeof req.query.accountId === 'string' && req.query.accountId ? req.query.accountId : undefined;
    manager.logger.clear(accountId);
    res.json({ ok: true });
  });

  // --- Real Android Project Inspection & Export ---

  api.get('/android/manifest', (_req: Request, res: Response) => {
    const relFiles = walkDirFiles(ANDROID_DIR);
    const files = relFiles.map((rel) => {
      const abs = resolveSafeSubpath(ANDROID_DIR, rel);
      const stat = fs.statSync(abs);
      return {
        path: `android/${rel}`,
        language: detectLanguage(rel),
        category: detectCategory(rel),
        summaryId: `File project Android real: ${rel}`,
        summaryEn: `Real Android project file: ${rel}`,
        sizeBytes: stat.size,
      };
    });
    res.json({
      meta: {
        ...ANDROID_BUNDLE_META,
        realProjectOnDisk: files.length > 0,
        fileCount: files.length,
      },
      files,
    });
  });

  api.get('/android/file', (req: Request, res: Response) => {
    const requested = typeof req.query.path === 'string' ? req.query.path : '';
    const rel = requested.startsWith('android/') ? requested.slice('android/'.length) : requested;
    if (!rel) {
      res.status(400).json({ error: 'File path query parameter is required.' });
      return;
    }
    try {
      const abs = resolveSafeSubpath(ANDROID_DIR, rel);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        res.status(404).json({ error: 'Android project file not found.' });
        return;
      }
      const content = fs.readFileSync(abs, 'utf8');
      res.json({
        path: `android/${rel}`,
        language: detectLanguage(rel),
        category: detectCategory(rel),
        summaryId: `File project Android real: ${rel}`,
        summaryEn: `Real Android project file: ${rel}`,
        content,
      });
    } catch {
      res.status(400).json({ error: 'Invalid Android project path.' });
    }
  });

  api.post('/android/export', async (req: Request, res: Response) => {
    try {
      const zip = new JSZip();
      const relFiles = walkDirFiles(ANDROID_DIR);
      for (const rel of relFiles) {
        const abs = resolveSafeSubpath(ANDROID_DIR, rel);
        zip.file(`android/${rel}`, fs.readFileSync(abs));
      }

      const workflowPath = path.join(__dirname, '.github', 'workflows', 'build-apk.yml');
      if (fs.existsSync(workflowPath)) {
        zip.file('.github/workflows/build-apk.yml', fs.readFileSync(workflowPath));
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        config?: Record<string, unknown>;
        enabledPlugins?: Record<string, boolean>;
      };
      const exportConfig = {
        ...DEFAULT_ACCOUNT_CONFIG,
        ...(body.config ?? {}),
        pluginStates: body.enabledPlugins ?? {},
        exportedAt: new Date().toISOString(),
        note: 'No secrets, API keys, or WhatsApp session credentials are included in this archive.',
      };
      zip.file(
        'android/app/src/main/assets/bot-runtime/vortex.config.json',
        JSON.stringify(exportConfig, null, 2)
      );

      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="wa-agent-android-project.zip"');
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // --- Optional Gemini AI Test Endpoint (explicitly optional) ---

  api.post('/ai/chat', async (req: Request, res: Response) => {
    const { accountId, message, aiName, botName, prefix, mode, language } = (req.body || {}) as {
      accountId?: string;
      message?: string;
      aiName?: string;
      botName?: string;
      prefix?: string;
      mode?: string;
      language?: string;
    };
    const trimmed = typeof message === 'string' ? message.trim() : '';
    if (!trimmed || trimmed.length > 2000) {
      res.status(400).json({ error: 'Message text is required (max 2000 characters).' });
      return;
    }

    const safeAi = typeof aiName === 'string' && aiName.trim() ? aiName.trim().slice(0, 32) : 'Riri';
    const safeBot = typeof botName === 'string' && botName.trim() ? botName.trim().slice(0, 32) : 'WA AGENT';
    const safePrefix = typeof prefix === 'string' && prefix.trim() ? prefix.trim().slice(0, 4) : '.';
    const safeMode = mode === 'public' ? 'public' : 'private';
    const langHint = language === 'en' ? 'Reply concisely in English.' : 'Reply concisely in Indonesian.';
    const sysInst = `You are ${safeAi}, the optional AI assistant inside ${safeBot} (prefix "${safePrefix}", mode "${safeMode}"). ${langHint}`;

    // Route through per-account Free-First AI Ecosystem when an account exists
    let targetAccountId: string | null = null;
    if (typeof accountId === 'string' && accountId.trim()) {
      try {
        targetAccountId = sanitizeAccountId(accountId);
      } catch {
        res.status(400).json({ error: 'Invalid accountId.' });
        return;
      }
    } else {
      targetAccountId = manager.db.listAccounts()[0]?.id ?? null;
    }

    if (targetAccountId && manager.db.getAccount(targetAccountId)) {
      const routed = await manager.ai.generate({
        accountId: targetAccountId,
        feature: 'general_chat',
        prompt: trimmed,
        systemInstruction: sysInst,
        consentGranted: true,
      });
      if (!routed.ok || !routed.text) {
        const httpStatus =
          routed.code === 'NO_PROVIDER' || routed.code === 'AI_DISABLED'
            ? 503
            : routed.code === 'PAID_BLOCKED' || routed.code === 'CONSENT_REQUIRED'
              ? 403
              : routed.code === 'LIMIT_EXCEEDED' || routed.code === 'RATE_LIMITED'
                ? 429
                : 502;
        res.status(httpStatus).json({
          error: routed.error || 'No eligible AI provider configured.',
          code: routed.code,
          attemptedProviders: routed.attemptedProviders,
        });
        return;
      }
      res.json({
        reply: routed.text,
        providerId: routed.providerId,
        model: routed.model,
        tier: routed.tier,
        latencyMs: routed.latencyMs,
        aiName: safeAi,
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'No AI provider configured yet. Open Settings → AI Intelligence → AI Provider Center to connect a free or BYOK provider.',
      });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: trimmed,
        system_instruction: sysInst,
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const reply = interaction.output_text?.trim();
      if (!reply) {
        res.status(502).json({ error: 'AI returned an empty response.' });
        return;
      }
      res.json({ reply, providerId: 'gemini', model: 'gemini-helium', aiName: safeAi });
    } catch (err) {
      res.status(502).json({ error: `AI request failed: ${sanitizeErrorMessage(err)}` });
    }
  });

  // --- WA AGENT v1.0.0 Extended Operational Endpoints ---

  api.get('/channels/policy', (_req: Request, res: Response) => {
    const policy = getChannelFollowPolicy();
    res.json({
      policy,
      integrity: policy.integrity,
      channels: VERIFIED_CUYARA_CHANNELS,
    });
  });

  api.get('/accounts/:id/channels', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const policy = getChannelFollowPolicy();
      const rt = manager.getRuntime(accountId);
      const statusSnap = rt?.getOfficialChannelStatusSnapshot() ?? null;
      const integrity = statusSnap?.integrity ?? policy.integrity;
      res.json({
        policy: { ...policy, integrity },
        integrity,
        inFlight: statusSnap?.inFlight ?? false,
        connectionState: statusSnap?.connectionState ?? 'STOPPED',
        summary: statusSnap?.summary ?? null,
        auditLog: statusSnap?.auditLog ?? [],
        channels: VERIFIED_CUYARA_CHANNELS,
        states: statusSnap?.states ?? manager.db.listChannelFollowStates(accountId),
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // Read-only channel metadata inspection (never invokes newsletterFollow; fail-closed on invalid manifest)
  api.post('/accounts/:id/channels/inspect', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const policy = getChannelFollowPolicy();
      if (!policy.integrity.ok) {
        res.status(409).json({
          error: `${policy.integrity.code}: ${policy.integrity.reason}`,
          code: 'CHANNEL_INTEGRITY_INVALID',
          integrity: policy.integrity,
        });
        return;
      }
      const rt = manager.getRuntime(accountId);
      if (!rt) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const includeRawDiagnostic =
        req.query?.diagnostic === '1' ||
        req.query?.diagnostic === 'true' ||
        Boolean((req.body as { includeRawDiagnostic?: unknown } | undefined)?.includeRawDiagnostic);
      const rawVariant = String(
        req.query?.variant ?? (req.body as { variant?: unknown } | undefined)?.variant ?? 'full'
      );
      const variant =
        rawVariant === 'minimal' || rawVariant === 'no_full_image' || rawVariant === 'no_viewer'
          ? rawVariant
          : 'full';
      const metadata = await rt.inspectOfficialChannelsMetadata(
        includeRawDiagnostic ? { includeRawDiagnostic: true, variant } : undefined
      );
      const statusSnap = rt.getOfficialChannelStatusSnapshot();
      res.json({
        accountId,
        metadata,
        integrity: statusSnap.integrity,
        states: statusSnap.states,
        auditLog: statusSnap.auditLog,
      });
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      if (msg.includes('CHANNEL_INTEGRITY_INVALID')) {
        res.status(409).json({ error: msg, code: 'CHANNEL_INTEGRITY_INVALID' });
        return;
      }
      res.status(400).json({ error: msg });
    }
  });

  // Manual reconciliation trigger (fail-closed on invalid manifest; rejects explicit { confirm: false })
  api.post('/accounts/:id/channels/follow', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const policy = getChannelFollowPolicy();
      if (!policy.integrity.ok) {
        res.status(409).json({
          error: `${policy.integrity.code}: ${policy.integrity.reason}`,
          code: 'CHANNEL_INTEGRITY_INVALID',
          integrity: policy.integrity,
        });
        return;
      }
      if (req.body && typeof req.body === 'object' && 'confirm' in req.body) {
        const confirmSchema = z.object({ confirm: z.boolean() }).strict();
        const parsed = confirmSchema.safeParse(req.body);
        if (!parsed.success || parsed.data.confirm !== true) {
          res.status(400).json({
            error: 'Invalid confirmation payload; pass { "confirm": true } or an empty body to reconcile.',
          });
          return;
        }
      }
      const rt = manager.getRuntime(accountId);
      if (!rt) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const snap = rt.getSnapshot();
      if (snap.state !== 'CONNECTED') {
        res.status(409).json({ error: 'Account must be CONNECTED before executing channel reconciliation.' });
        return;
      }
      const summary = await rt.reconcileOfficialChannelFollows({ trigger: 'manual_action' });
      const statusSnap = rt.getOfficialChannelStatusSnapshot();
      res.json({
        accountId,
        integrity: statusSnap.integrity,
        summary,
        auditLog: statusSnap.auditLog,
        states: statusSnap.states,
      });
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      if (msg.includes('CHANNEL_INTEGRITY_INVALID')) {
        res.status(409).json({ error: msg, code: 'CHANNEL_INTEGRITY_INVALID' });
        return;
      }
      res.status(400).json({ error: msg });
    }
  });

  api.get('/accounts/:id/contacts', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const savedOnly = req.query.savedOnly === 'true' || req.query.savedOnly === '1';
      const rawFilter = typeof req.query.filter === 'string' ? req.query.filter.toLowerCase() : savedOnly ? 'saved' : 'all';
      const filter = (['all', 'saved', 'unsaved', 'recent'].includes(rawFilter) ? rawFilter : 'all') as
        | 'all'
        | 'saved'
        | 'unsaved'
        | 'recent';
      const limit = Number(req.query.limit || 48);
      const offset = Number(req.query.offset || 0);
      const paged = manager.db.listContactsPaginated(accountId, { filter, search, limit, offset });
      res.json({
        contacts: paged.items,
        items: paged.items,
        total: paged.total,
        totalCount: paged.counts.all,
        counts: paged.counts,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/sync-status', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json({ sync: manager.db.getSyncStatus(accountId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  const accessFeatureSchema = z.enum([
    'global',
    'auto_like',
    'auto_download',
    'anti_delete',
    'anti_edit',
    'auto_forward',
    'contact',
    'group',
    'automation',
  ]);
  const accessListTypeSchema = z.enum(['whitelist', 'blacklist']);

  api.get('/accounts/:id/access-rules', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const featureParsed = accessFeatureSchema.safeParse(req.query.feature);
      const listTypeParsed = accessListTypeSchema.safeParse(req.query.listType);
      res.json({
        rules: manager.db.listAccessRules(accountId, {
          feature: featureParsed.success ? (featureParsed.data as AccessListFeature) : undefined,
          listType: listTypeParsed.success ? (listTypeParsed.data as AccessListType) : undefined,
        }),
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/access-rules', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const schema = z.object({
        feature: accessFeatureSchema.default('global'),
        listType: accessListTypeSchema,
        target: z.string().trim().min(3).max(120),
        label: z.string().trim().max(80).default(''),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid access list rule.' });
        return;
      }
      const rule = manager.db.addAccessRule({
        id: `alr-${crypto.randomBytes(6).toString('hex')}`,
        accountId,
        feature: parsed.data.feature,
        listType: parsed.data.listType,
        target: parsed.data.target,
        label: parsed.data.label,
      });
      res.status(201).json({ rule });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/access-rules/:ruleId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const ok = manager.db.deleteAccessRule(accountId, String(req.params.ruleId));
      res.json({ ok });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/access-rules/export', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      res.json({
        appName: 'WA AGENT',
        packageId: 'wa.agent.cuya',
        exportedAt: new Date().toISOString(),
        accountId,
        rules: manager.db.listAccessRules(accountId),
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/access-rules/import', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const schema = z.object({
        rules: z.array(
          z.object({
            feature: accessFeatureSchema.default('global'),
            listType: accessListTypeSchema,
            target: z.string().trim().min(3).max(120),
            label: z.string().trim().max(80).default(''),
          })
        ).max(500),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid import payload.' });
        return;
      }
      let imported = 0;
      for (const r of parsed.data.rules) {
        manager.db.addAccessRule({
          id: `alr-${crypto.randomBytes(6).toString('hex')}`,
          accountId,
          feature: r.feature,
          listType: r.listType,
          target: r.target,
          label: r.label,
        });
        imported += 1;
      }
      res.json({ ok: true, imported });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/status-items', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const limit = Number(req.query.limit || 100);
      res.json({ items: manager.db.listStatusItems(accountId, limit) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/status-media/:fileName', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const rawName = path.basename(String(req.params.fileName));
      const statusDir = resolveSafeSubpath(manager.db.dataDir, 'accounts', accountId, 'statuses');
      const absPath = resolveSafeSubpath(statusDir, rawName);
      if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
        res.status(404).json({ error: 'Status media not found.' });
        return;
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(absPath);
    } catch {
      res.status(404).json({ error: 'Status media not accessible.' });
    }
  });

  api.get('/accounts/:id/auto-forward-logs', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const limit = Number(req.query.limit || 100);
      res.json({ logs: manager.db.listAutoForwardLogs(accountId, limit) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/diagnostics', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const diag = manager.db.getAccountDiagnostics(accountId);
      const dbPath = path.join(manager.db.dataDir, 'vortex.sqlite');
      const dbSizeBytes = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
      const authDir = resolveSafeSubpath(manager.db.dataDir, 'accounts', accountId, 'auth');
      const authFiles = fs.existsSync(authDir) ? fs.readdirSync(authDir).length : 0;
      const snapshot = manager.getRuntime(accountId)?.getSnapshot() ?? null;
      const avatarDisk = getAvatarDiskUsage(manager.db.dataDir, accountId);
      res.json({
        ...diag,
        storage: { dbSizeBytes, authFiles, avatarDiskCount: avatarDisk.count, avatarDiskBytes: avatarDisk.totalBytes },
        runtime: {
          state: snapshot?.state ?? 'STOPPED',
          sessionHealth: snapshot?.sessionHealth ?? 'unknown',
          hasAuthState: snapshot?.hasAuthState ?? false,
          readReceiptPolicy: snapshot?.readReceiptPolicy ?? account.config.readReceiptPolicy,
          connectedAt: snapshot?.connectedAt ?? null,
          totalReconnects: snapshot?.totalReconnects ?? 0,
        },
        ai: (() => {
          const overview = manager.ai.getOverview(accountId);
          const activeProvider =
            overview.providers.find((p) => p.enabled && p.status === 'CONNECTED') ??
            overview.providers.find((p) => p.enabled && (p.hasApiKey || p.allowLocal)) ??
            null;
          const base = buildAiProviderStatus(overview.connectedCount > 0 || overview.configuredCount > 0);
          return {
            ...base,
            provider: activeProvider?.id ?? (overview.envGeminiPresent && overview.settings.mode === 'PERSONAL' ? 'gemini' : 'none'),
            available:
              overview.status !== 'DISABLED' &&
              (overview.connectedCount > 0 ||
                overview.configuredCount > 0 ||
                (overview.envGeminiPresent && overview.settings.mode === 'PERSONAL')),
            reason:
              overview.status === 'DISABLED'
                ? 'AI dinonaktifkan oleh Emergency Disable.'
                : overview.status === 'CONNECTED'
                  ? `${overview.connectedCount} provider AI terhubung (${activeProvider?.displayName ?? 'AI'}).`
                  : overview.status === 'CONFIGURED'
                    ? `${overview.configuredCount} provider dikonfigurasi — jalankan Test Connection.`
                    : base.reason,
          };
        })(),
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/auto-forward/dry-run', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const account = manager.db.getAccount(accountId);
      if (!account) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const schema = z.object({
        sourceChatId: z.string().trim().min(3).max(80).default('628555000111@s.whatsapp.net'),
        senderJid: z.string().trim().min(3).max(80).default('628555000111@s.whatsapp.net'),
        kind: z.enum(['TEXT', 'IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT', 'STICKER', 'GIF', 'VOICE_NOTE']).default('TEXT'),
        text: z.string().max(1000).default('Contoh pesan simulasi lokal'),
        isGroup: z.boolean().default(false),
        fromMe: z.boolean().default(false),
        targets: z
          .array(
            z.object({
              type: z.enum(['current_chat', 'contact', 'phone', 'group']),
              value: z.string().min(1).max(80),
              label: z.string().min(1).max(120),
              phone: z.string().max(24).optional(),
            })
          )
          .max(25)
          .optional(),
        textFilter: z.string().max(160).optional(),
      });
      const parsed = schema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid dry-run payload.' });
        return;
      }
      const fx = parsed.data;
      const targetsInput = fx.targets ?? account.config.autoForwardTargets ?? [];
      const resolvedDestinations = resolveAutoForwardDestinations({
        targets: targetsInput,
        legacyDestinationJid: account.config.autoForwardDestinationJid,
        sourceChatId: fx.sourceChatId,
      });
      const lists = manager.db.getEffectiveAccessLists(accountId, 'auto_forward');
      const evaluations = resolvedDestinations.map((dest) => {
        const resEval = shouldAutoForwardMessage({
          enabled: Boolean(account.config.autoForwardEnabled),
          fromMe: fx.fromMe,
          isGroup: fx.isGroup,
          destinationJid: dest,
          chatId: fx.sourceChatId,
          senderJid: fx.senderJid,
          kind: fx.kind,
          text: fx.text,
          mediaFilter: account.config.autoForwardMediaFilter ?? [],
          textFilter: fx.textFilter ?? account.config.autoForwardTextFilter ?? '',
          whitelist: lists.whitelist,
          blacklist: lists.blacklist,
          whitelistEnabled: lists.whitelist.length > 0,
          blacklistEnabled: lists.blacklist.length > 0,
        });
        return {
          ...resEval,
          destinationJid: resEval.destinationJid ?? dest,
        };
      });
      res.json({
        simulated: true,
        sentRealMessage: false,
        enabled: Boolean(account.config.autoForwardEnabled),
        sourceChatId: fx.sourceChatId,
        skippedCurrentChatCount: targetsInput.filter((t) => t.type === 'current_chat').length,
        evaluations,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/recovered-messages', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const limit = Number(req.query.limit || 100);
      res.json({ items: manager.db.listRecoveredMessages(accountId, limit) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/media-filters', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json({ rules: manager.db.listMediaFilterRules(accountId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/media-filters', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const schema = z.object({
        id: z.string().max(64).optional(),
        scope: z.enum(['account', 'contact', 'chat']).default('account'),
        targetJid: z.string().max(120).default(''),
        action: z.enum(['allow', 'block']).default('allow'),
        mediaKinds: z.array(z.string().max(24)).max(16).default([]),
        mimePrefixes: z.array(z.string().max(64)).max(16).default([]),
        extensions: z.array(z.string().max(16)).max(32).default([]),
        minSizeBytes: z.number().int().min(0).nullable().default(null),
        maxSizeBytes: z.number().int().min(0).nullable().default(null),
        minDurationSec: z.number().int().min(0).nullable().default(null),
        maxDurationSec: z.number().int().min(0).nullable().default(null),
        enabled: z.boolean().default(true),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid media filter rule.' });
        return;
      }
      const rule = manager.db.upsertMediaFilterRule({
        ...parsed.data,
        id: parsed.data.id ?? `mfr-${crypto.randomBytes(6).toString('hex')}`,
        accountId,
      });
      res.status(201).json({ rule });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.delete('/accounts/:id/media-filters/:ruleId', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const ok = manager.db.deleteMediaFilterRule(accountId, String(req.params.ruleId));
      res.json({ ok });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.get('/accounts/:id/stories', (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      if (!manager.db.getAccount(accountId)) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json({
        history: manager.db.listStoryPublishHistory(accountId, Number(req.query.limit || 50)),
        note: 'WA AGENT mengirimkan media sumber tanpa kompresi tambahan; namun WhatsApp dapat tetap menerapkan kompresi atau batas server sendiri.',
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  api.post('/accounts/:id/stories', async (req: Request, res: Response) => {
    try {
      const accountId = sanitizeAccountId(String(req.params.id));
      const rt = manager.getRuntime(accountId);
      if (!rt) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const schema = z.object({
        kind: z.enum(['image', 'video', 'text']),
        caption: z.string().max(2000).default(''),
        mimeType: z.string().max(120).optional(),
        fileName: z.string().max(180).optional(),
        mediaBase64: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid story payload.' });
        return;
      }
      let buffer: Buffer | undefined;
      if (parsed.data.kind !== 'text') {
        if (!parsed.data.mediaBase64) {
          res.status(400).json({ error: 'Media payload is required for image/video status.' });
          return;
        }
        const raw = parsed.data.mediaBase64.includes(',')
          ? parsed.data.mediaBase64.slice(parsed.data.mediaBase64.indexOf(',') + 1)
          : parsed.data.mediaBase64;
        buffer = Buffer.from(raw, 'base64');
        if (buffer.length === 0) {
          res.status(400).json({ error: 'Decoded media buffer is empty.' });
          return;
        }
      }
      const result = await rt.publishStatus({
        kind: parsed.data.kind,
        buffer,
        mimeType: parsed.data.mimeType,
        fileName: parsed.data.fileName,
        caption: parsed.data.caption,
      });
      res.status(result.ok ? 201 : 502).json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.use('/api', api);

  if (!options?.skipFrontend) {
    if (!isProduction) {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.resolve(__dirname, 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req: Request, res: Response) => {
        const indexFile = path.join(distPath, 'index.html');
        if (fs.existsSync(indexFile)) {
          res.sendFile(indexFile);
        } else {
          res.status(404).send('Build output not found. Run npm run build first.');
        }
      });
    }
  }

  return { app, manager };
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectEntry) {
  let bind: { host: string; previewProxyMode: boolean };
  try {
    bind = resolveServerBindHost();
  } catch (err) {
    console.error('Refusing to start server:', sanitizeErrorMessage(err));
    process.exit(1);
  }

  createApp({ previewProxyMode: bind.previewProxyMode })
    .then(({ app, manager }) => {
      const server = app.listen(PORT, bind.host, () => {
        console.log(
          `WA AGENT Console running at http://${bind.host === '0.0.0.0' ? 'localhost' : bind.host}:${PORT} (mode: ${bind.previewProxyMode ? 'preview-proxy' : 'local-only'})`
        );
        // Auto-resume only paired, enabled accounts whose persisted desiredState === 'RUNNING'
        void manager.autoResumeDesiredAccounts().catch((err) => {
          console.warn('Auto-resume failed:', sanitizeErrorMessage(err));
        });
      });

      const gracefulShutdown = async (signal: string) => {
        console.log(`Received ${signal}; suspending WA AGENT runtimes while preserving desiredState...`);
        await manager.shutdownAll({ preserveDesiredState: true });
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 5000).unref();
      };

      process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
      process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
    })
    .catch((err) => {
      console.error('Failed to start server:', sanitizeErrorMessage(err));
      process.exit(1);
    });
}
