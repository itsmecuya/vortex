import fs from 'node:fs';
import path from 'node:path';
import type { BotPlatformCapabilities } from './types.ts';
import type { PluginEngine } from './pluginEngine.ts';

export type ParityStatus = 'PASS' | 'PARTIAL' | 'BLOCKED' | 'NOT_RUN';

export interface ParityEvidenceRecord {
  status: ParityStatus;
  testId: string;
  assertion: string;
  notes?: string;
  testedAt: string;
  durationMs?: number;
}

export interface PreviewEvidenceRecord {
  status: ParityStatus;
  httpStatus?: number;
  commandText: string;
  summary: string;
  testedAt: string;
  durationMs?: number;
}

export interface ParityEvidenceBundle {
  generatedAt: string;
  suite: string;
  items: Record<string, ParityEvidenceRecord>;
}

export interface PreviewEvidenceBundle {
  generatedAt: string;
  endpoint: string;
  items: Record<string, PreviewEvidenceRecord>;
}

export interface ParityInventoryItem {
  id: number;
  name: string;
  kind: 'command' | 'passive' | 'governance';
  category: string;
  upstreamSource: string;
  pluginId: string;
  handler: string;
  mappingType: 'exact' | 'alias' | 'runtime' | 'governance';
  mappedToCommand: string | null;
  dependencies: string[];
  actualDeps: Record<string, boolean>;
  needsLiveWhatsApp: boolean;
  registered: boolean;
  logicTested: boolean;
  logicStatus: ParityStatus;
  testId: string | null;
  assertionResult: string;
  previewTested: boolean;
  previewStatus: ParityStatus;
  liveWaStatus: ParityStatus;
  notes: string;
}

export interface ParitySummaryCounts {
  total: number;
  registered: number;
  logicTested: number;
  logicPassed: number;
  logicPartial: number;
  logicBlocked: number;
  previewTested: number;
  previewPassed: number;
  liveWaTested: number;
  notRun: number;
  // Backwards-compatible convenience aliases
  pass: number;
  partial: number;
  blocked: number;
}

export interface ParityReconciliation {
  upstreamPrimaryCommands: number;
  passiveRuntimeFeatures: number;
  totalInventoryItems: number;
  registeredPlugins: number;
  uniqueRegisteredCommands: number;
  exactPrimaryMatches: number;
  aliasMappedUpstream: Array<{ upstream: string; mappedTo: string }>;
  extraVortexCommands: Array<{ command: string; pluginId: string }>;
  conflicts: string[];
}

export const PASSIVE_RUNTIME_FEATURES: Array<{
  key: string;
  name: string;
  kind: 'passive' | 'governance';
  category: string;
  upstreamSource: string;
  pluginId: string;
  handler: string;
  dependencies: string[];
  needsLiveWhatsApp: boolean;
  notes: string;
}> = [
  {
    key: 'passive:antidelete',
    name: 'Passive: Anti-Delete Event Capture',
    kind: 'passive',
    category: 'Privacy',
    upstreamSource: 'plugins/antidelete.js',
    pluginId: 'whatsapp-runtime',
    handler: 'whatsappRuntime.ts:handleMessagesUpdate (stubType 1|68)',
    dependencies: ['baileys', 'sqlite'],
    needsLiveWhatsApp: true,
    notes: 'Detects protocol revoke stub types 1/68, marks deleted in SQLite, forwards recovered text when mode != off.',
  },
  {
    key: 'passive:antiedit',
    name: 'Passive: Anti-Edit Diff Capture',
    kind: 'passive',
    category: 'Privacy',
    upstreamSource: 'plugins/antidelete.js',
    pluginId: 'whatsapp-runtime',
    handler: 'whatsappRuntime.ts:handleMessagesUpdate (editedMessage)',
    dependencies: ['baileys', 'sqlite'],
    needsLiveWhatsApp: true,
    notes: 'Records editedFromText diff in SQLite and notifies owner when antiEditEnabled is true.',
  },
  {
    key: 'passive:viewonce',
    name: 'Passive: View-Once Auto-Save',
    kind: 'passive',
    category: 'Privacy',
    upstreamSource: 'plugins/viewonce.js',
    pluginId: 'whatsapp-runtime',
    handler: 'whatsappRuntime.ts:handleMessagesUpsert (unwrapMessageContent)',
    dependencies: ['baileys', 'sqlite'],
    needsLiveWhatsApp: true,
    notes: 'Unwraps viewOnceMessage/V2/V2Extension and saves media locally only when autoSaveViewOnce is true.',
  },
  {
    key: 'passive:antilink',
    name: 'Passive: Anti-Link Group Guard',
    kind: 'passive',
    category: 'Moderation',
    upstreamSource: 'plugins/groupmgmt.js',
    pluginId: 'group-guard',
    handler: 'plugins/groupPlugins.ts:onMessage (antilink)',
    dependencies: ['sqlite'],
    needsLiveWhatsApp: true,
    notes: 'Matches URLs, deletes message, increments persisted warning counter; skips sudo/owner/fromMe.',
  },
  {
    key: 'passive:antispam',
    name: 'Passive: Anti-Spam Flood Guard',
    kind: 'passive',
    category: 'Moderation',
    upstreamSource: 'plugins/groupmgmt.js',
    pluginId: 'group-guard',
    handler: 'plugins/groupPlugins.ts:onMessage (antispam)',
    dependencies: ['sqlite'],
    needsLiveWhatsApp: true,
    notes: 'Triggers warning at >=6 messages within 6 seconds per sender/group; inactive when disabled.',
  },
  {
    key: 'passive:antitoxic',
    name: 'Passive: Anti-Toxic Keyword Guard',
    kind: 'passive',
    category: 'Moderation',
    upstreamSource: 'plugins/groupmgmt.js',
    pluginId: 'group-guard',
    handler: 'plugins/groupPlugins.ts:onMessage (antitoxic)',
    dependencies: ['sqlite'],
    needsLiveWhatsApp: true,
    notes: 'Filters blocked toxic terms and deletes offending messages; inactive when disabled.',
  },
  {
    key: 'passive:antiword',
    name: 'Passive: Anti-Word Custom List Hook',
    kind: 'passive',
    category: 'Moderation',
    upstreamSource: 'plugins/groupmgmt.js',
    pluginId: 'group-extra',
    handler: 'plugins/groupExpanded.ts:onMessage (antiword)',
    dependencies: ['sqlite'],
    needsLiveWhatsApp: true,
    notes: 'Matches per-group SQLite-persisted custom blocked word list, deletes message, warns sender.',
  },
  {
    key: 'passive:filters',
    name: 'Passive: Group Auto-Reply Filters Hook',
    kind: 'passive',
    category: 'Moderation',
    upstreamSource: 'plugins/groupmgmt.js',
    pluginId: 'group-extra',
    handler: 'plugins/groupExpanded.ts:onMessage (filters)',
    dependencies: ['sqlite'],
    needsLiveWhatsApp: true,
    notes: 'Replies automatically on exact case-insensitive triggers saved via .filter.',
  },
  {
    key: 'passive:stickercmd',
    name: 'Passive: Sticker SHA-256 Command Trigger',
    kind: 'passive',
    category: 'Sticker',
    upstreamSource: 'plugins/admin.js',
    pluginId: 'whatsapp-runtime',
    handler: 'whatsappRuntime.ts:handleMessagesUpsert (sticker sha256)',
    dependencies: ['sqlite'],
    needsLiveWhatsApp: true,
    notes: 'Hashes incoming sticker bytes with SHA-256 and dispatches bound command from SQLite.',
  },
  {
    key: 'passive:afk',
    name: 'Passive: AFK Return Auto-Clear',
    kind: 'passive',
    category: 'Tools',
    upstreamSource: 'plugins/tools.js',
    pluginId: 'profile-afk',
    handler: 'plugins/toolsExpanded.ts:onMessage (afk)',
    dependencies: ['sqlite'],
    needsLiveWhatsApp: true,
    notes: 'Clears persisted AFK state and welcomes user back on next non-fromMe message.',
  },
  {
    key: 'passive:anticall',
    name: 'Passive: Incoming Call Auto-Reject',
    kind: 'passive',
    category: 'Privacy',
    upstreamSource: 'lib/bootstrap.js',
    pluginId: 'whatsapp-runtime',
    handler: 'whatsappRuntime.ts:handleIncomingCalls',
    dependencies: ['baileys'],
    needsLiveWhatsApp: true,
    notes: 'Calls sock.rejectCall on status=offer only when antiCallEnabled is true.',
  },
  {
    key: 'passive:autoreadstatus',
    name: 'Passive: Auto-Read Status Feed',
    kind: 'passive',
    category: 'Privacy',
    upstreamSource: 'plugins/status.js',
    pluginId: 'whatsapp-runtime',
    handler: 'whatsappRuntime.ts:handleMessagesUpsert (status@broadcast)',
    dependencies: ['baileys'],
    needsLiveWhatsApp: true,
    notes: 'Caches status metadata locally only. Strict compliance: readMessages() is removed and never invoked even if legacy config stored autoReadStatus=true.',
  },
  {
    key: 'governance:readreceipts',
    name: 'Governance: Studio Inbox Read-Receipt Separation',
    kind: 'governance',
    category: 'Privacy',
    upstreamSource: 'itsmecuya/wa-agent',
    pluginId: 'studio-inbox',
    handler: 'readReceipts.ts + studioInboxService.ts',
    dependencies: ['sqlite'],
    needsLiveWhatsApp: false,
    notes: 'Default policy never; opening chats updates viewedInInboxAt only and never calls sock.readMessages().',
  },
];

export const UPSTREAM_COMMAND_SOURCES: Array<[string, string, string[]?, boolean?]> = [
  ['addsudo', 'plugins/admin.js'],
  ['delsudo', 'plugins/admin.js'],
  ['sudolist', 'plugins/admin.js'],
  ['mode', 'plugins/admin.js'],
  ['reactions', 'plugins/admin.js'],
  ['setcmd', 'plugins/admin.js', [], true],
  ['delcmd', 'plugins/admin.js'],
  ['listcmd', 'plugins/admin.js'],
  ['setcookies', 'plugins/admin.js'],
  ['delcookies', 'plugins/admin.js'],
  ['setmenu', 'plugins/admin.js'],
  ['ai', 'plugins/ai.js', ['gemini']],
  ['aichat', 'plugins/ai.js'],
  ['ask', 'plugins/ai.js', ['gemini']],
  ['allow', 'plugins/ai.js'],
  ['deny', 'plugins/ai.js'],
  ['revoke', 'plugins/ai.js'],
  ['aiperms', 'plugins/ai.js'],
  ['antidelete', 'plugins/antidelete.js'],
  ['antiedit', 'plugins/antidelete.js'],
  ['dl', 'plugins/download.js', ['yt-dlp']],
  ['spotify', 'plugins/download.js', ['yt-dlp', 'ffmpeg']],
  ['audio', 'plugins/download.js', ['yt-dlp', 'ffmpeg']],
  ['wcg', 'plugins/games.js'],
  ['wordle', 'plugins/games.js'],
  ['hangman', 'plugins/games.js'],
  ['scramble', 'plugins/games.js'],
  ['trivia', 'plugins/games.js'],
  ['join', 'plugins/games.js'],
  ['leave', 'plugins/games.js'],
  ['endgame', 'plugins/games.js'],
  ['games', 'plugins/games.js'],
  ['lb', 'plugins/games.js'],
  ['menu', 'plugins/general.js'],
  ['ping', 'plugins/general.js'],
  ['kick', 'plugins/group.js', [], true],
  ['dlt', 'plugins/group.js', [], true],
  ['tempkick', 'plugins/group.js', [], true],
  ['close', 'plugins/group.js', [], true],
  ['open', 'plugins/group.js', [], true],
  ['sort', 'plugins/group.js', [], true],
  ['antifake', 'plugins/groupextras.js'],
  ['pdm', 'plugins/groupextras.js'],
  ['vote', 'plugins/groupextras.js'],
  ['promote', 'plugins/groupmgmt.js', [], true],
  ['demote', 'plugins/groupmgmt.js', [], true],
  ['kickall', 'plugins/groupmgmt.js', [], true],
  ['tagall', 'plugins/groupmgmt.js', [], true],
  ['hidetag', 'plugins/groupmgmt.js', [], true],
  ['tagadmins', 'plugins/groupmgmt.js', [], true],
  ['link', 'plugins/groupmgmt.js', [], true],
  ['resetlink', 'plugins/groupmgmt.js', [], true],
  ['gname', 'plugins/groupmgmt.js', [], true],
  ['gdesc', 'plugins/groupmgmt.js', [], true],
  ['setgpp', 'plugins/groupmgmt.js', [], true],
  ['antilink', 'plugins/groupmgmt.js'],
  ['antiword', 'plugins/groupmgmt.js'],
  ['warn', 'plugins/groupmgmt.js'],
  ['warnings', 'plugins/groupmgmt.js'],
  ['resetwarn', 'plugins/groupmgmt.js'],
  ['filter', 'plugins/groupmgmt.js'],
  ['stop', 'plugins/groupmgmt.js'],
  ['filters', 'plugins/groupmgmt.js'],
  ['poll', 'plugins/groupmgmt.js', [], true],
  ['bal', 'plugins/ibro.js'],
  ['daily', 'plugins/ibro.js'],
  ['work', 'plugins/ibro.js'],
  ['rob', 'plugins/ibro.js'],
  ['slots', 'plugins/ibro.js'],
  ['coinflip', 'plugins/ibro.js'],
  ['dep', 'plugins/ibro.js'],
  ['with', 'plugins/ibro.js'],
  ['give', 'plugins/ibro.js'],
  ['shop', 'plugins/ibro.js'],
  ['buy', 'plugins/ibro.js'],
  ['inv', 'plugins/ibro.js'],
  ['rich', 'plugins/ibro.js'],
  ['8ball', 'plugins/ibro.js'],
  ['compliment', 'plugins/ibro.js'],
  ['roast', 'plugins/ibro.js'],
  ['pickupline', 'plugins/ibro.js'],
  ['ship', 'plugins/ibro.js'],
  ['rate', 'plugins/ibro.js'],
  ['truthordare', 'plugins/ibro.js'],
  ['wyr', 'plugins/ibro.js'],
  ['advice', 'plugins/ibro.js'],
  ['dadjoke', 'plugins/ibro.js'],
  ['rps', 'plugins/ibro.js'],
  ['ttt', 'plugins/ibro.js'],
  ['animequote', 'plugins/ibro.js'],
  ['anime', 'plugins/ibro.js'],
  ['manga', 'plugins/ibro.js'],
  ['animerec', 'plugins/ibro.js'],
  ['bible', 'plugins/ibro.js'],
  ['quran', 'plugins/ibro.js'],
  ['currency', 'plugins/ibro.js'],
  ['book', 'plugins/ibro.js'],
  ['npm', 'plugins/ibro.js'],
  ['genusername', 'plugins/ibro.js'],
  ['standings', 'plugins/ibro.js'],
  ['matches', 'plugins/ibro.js'],
  ['getgrouppp', 'plugins/ibro.js', [], true],
  ['image', 'plugins/image.js'],
  ['tomp3', 'plugins/media.js', ['ffmpeg']],
  ['voice', 'plugins/media.js', ['ffmpeg']],
  ['tovideo', 'plugins/media.js', ['ffmpeg']],
  ['take', 'plugins/media.js'],
  ['play', 'plugins/music.js', ['yt-dlp', 'ffmpeg']],
  ['playdoc', 'plugins/music.js', ['yt-dlp', 'ffmpeg']],
  ['yts', 'plugins/music.js'],
  ['lyrics', 'plugins/music.js'],
  ['remind', 'plugins/remind.js'],
  ['reminders', 'plugins/remind.js'],
  ['savestatus', 'plugins/status.js', [], true],
  ['sticker', 'plugins/sticker.js', ['ffmpeg']],
  ['s+a', 'plugins/sticker.js', ['ffmpeg']],
  ['toimg', 'plugins/sticker.js', ['ffmpeg']],
  ['alive', 'plugins/tools.js'],
  ['runtime', 'plugins/tools.js'],
  ['jid', 'plugins/tools.js'],
  ['getpp', 'plugins/tools.js', [], true],
  ['setpp', 'plugins/tools.js', [], true],
  ['setbio', 'plugins/tools.js', [], true],
  ['block', 'plugins/tools.js', [], true],
  ['unblock', 'plugins/tools.js', [], true],
  ['afk', 'plugins/tools.js'],
  ['exportsession', 'plugins/tools.js'],
  ['calc', 'plugins/tools.js'],
  ['weather', 'plugins/tools.js'],
  ['wiki', 'plugins/tools.js'],
  ['define', 'plugins/tools.js'],
  ['translate', 'plugins/tools.js'],
  ['short', 'plugins/tools.js'],
  ['qr', 'plugins/tools.js'],
  ['ss', 'plugins/tools.js'],
  ['github', 'plugins/tools.js'],
  ['price', 'plugins/tools.js'],
  ['quote', 'plugins/tools.js'],
  ['joke', 'plugins/tools.js'],
  ['fact', 'plugins/tools.js'],
  ['dice', 'plugins/tools.js'],
  ['flip', 'plugins/tools.js'],
  ['pick', 'plugins/tools.js'],
  ['password', 'plugins/tools.js'],
  ['time', 'plugins/tools.js'],
  ['fancy', 'plugins/tools.js'],
  ['base64', 'plugins/tools.js'],
  ['tts', 'plugins/tts.js', ['ffmpeg']],
  ['update', 'plugins/update.js'],
  ['vv', 'plugins/viewonce.js', [], true],
  ['save', 'plugins/viewonce.js', [], true],
  ['reactsave', 'plugins/viewonce.js'],
  ['setreact', 'plugins/viewonce.js'],
];

export const DEFAULT_EVIDENCE_PATH = path.resolve(process.cwd(), 'docs', 'parity-evidence.json');
export const DEFAULT_PREVIEW_EVIDENCE_PATH = path.resolve(process.cwd(), 'docs', 'preview-evidence.json');

export function loadParityEvidence(filePath = DEFAULT_EVIDENCE_PATH): ParityEvidenceBundle | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as ParityEvidenceBundle;
  } catch {
    return null;
  }
}

export function loadPreviewEvidence(filePath = DEFAULT_PREVIEW_EVIDENCE_PATH): PreviewEvidenceBundle | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as PreviewEvidenceBundle;
  } catch {
    return null;
  }
}

function resolveActualDeps(deps: string[], caps: BotPlatformCapabilities): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const d of deps) {
    if (d === 'ffmpeg') out[d] = Boolean(caps.ffmpeg);
    else if (d === 'ffprobe') out[d] = Boolean(caps.ffprobe);
    else if (d === 'magick') out[d] = Boolean(caps.magick);
    else if (d === 'yt-dlp') out[d] = Boolean(caps.ytDlp);
    else if (d === 'gemini') out[d] = Boolean(caps.geminiAvailable);
    else if (d === 'sqlite' || d === 'baileys') out[d] = true;
    else out[d] = false;
  }
  return out;
}

export function buildParityReconciliation(plugins: PluginEngine): {
  reconciliation: ParityReconciliation;
  cmdMeta: Map<string, { pluginId: string; primaryName: string; isAlias: boolean }>;
} {
  const upstreamSet = new Set(UPSTREAM_COMMAND_SOURCES.map(([n]) => n.toLowerCase()));
  const primaryOwner = new Map<string, { pluginId: string; name: string }>();
  const aliasOwner = new Map<string, { pluginId: string; primaryName: string }>();
  const conflicts: string[] = [];

  for (const p of plugins.getPlugins()) {
    for (const c of p.commands) {
      const key = c.name.toLowerCase();
      if (primaryOwner.has(key)) {
        conflicts.push(`Duplicate primary "${key}" in ${primaryOwner.get(key)!.pluginId} and ${p.id}`);
      }
      primaryOwner.set(key, { pluginId: p.id, name: c.name });
      for (const a of c.aliases ?? []) {
        const ak = a.toLowerCase();
        if (primaryOwner.has(ak)) {
          conflicts.push(`Alias "${ak}" (${p.id}:${c.name}) collides with primary ${primaryOwner.get(ak)!.pluginId}:${primaryOwner.get(ak)!.name}`);
        } else if (aliasOwner.has(ak)) {
          conflicts.push(`Alias "${ak}" (${p.id}:${c.name}) collides with alias of ${aliasOwner.get(ak)!.pluginId}:${aliasOwner.get(ak)!.primaryName}`);
        }
        aliasOwner.set(ak, { pluginId: p.id, primaryName: c.name });
      }
    }
  }

  const cmdMeta = new Map<string, { pluginId: string; primaryName: string; isAlias: boolean }>();
  const aliasMappedUpstream: Array<{ upstream: string; mappedTo: string }> = [];
  let exactPrimaryMatches = 0;

  for (const [name] of UPSTREAM_COMMAND_SOURCES) {
    const k = name.toLowerCase();
    if (primaryOwner.has(k)) {
      const own = primaryOwner.get(k)!;
      exactPrimaryMatches++;
      cmdMeta.set(k, { pluginId: own.pluginId, primaryName: own.name, isAlias: false });
    } else if (aliasOwner.has(k)) {
      const own = aliasOwner.get(k)!;
      aliasMappedUpstream.push({ upstream: name, mappedTo: `${own.pluginId}:${own.primaryName}` });
      cmdMeta.set(k, { pluginId: own.pluginId, primaryName: own.primaryName, isAlias: true });
    }
  }

  const extraVortexCommands: Array<{ command: string; pluginId: string }> = [];
  for (const [k, own] of primaryOwner.entries()) {
    if (!upstreamSet.has(k)) {
      extraVortexCommands.push({ command: own.name, pluginId: own.pluginId });
    }
  }

  return {
    cmdMeta,
    reconciliation: {
      upstreamPrimaryCommands: UPSTREAM_COMMAND_SOURCES.length,
      passiveRuntimeFeatures: PASSIVE_RUNTIME_FEATURES.length,
      totalInventoryItems: UPSTREAM_COMMAND_SOURCES.length + PASSIVE_RUNTIME_FEATURES.length,
      registeredPlugins: plugins.getPlugins().length,
      uniqueRegisteredCommands: primaryOwner.size,
      exactPrimaryMatches,
      aliasMappedUpstream,
      extraVortexCommands,
      conflicts,
    },
  };
}

export function buildParityInventory(
  plugins: PluginEngine,
  caps: BotPlatformCapabilities,
  evidenceBundle?: ParityEvidenceBundle | null,
  previewBundle?: PreviewEvidenceBundle | null
): {
  total: number;
  evidenceGeneratedAt: string | null;
  previewGeneratedAt: string | null;
  summary: ParitySummaryCounts;
  reconciliation: ParityReconciliation;
  items: ParityInventoryItem[];
} {
  const evidence = evidenceBundle === undefined ? loadParityEvidence() : evidenceBundle;
  const preview = previewBundle === undefined ? loadPreviewEvidence() : previewBundle;
  const { reconciliation, cmdMeta } = buildParityReconciliation(plugins);

  const items: ParityInventoryItem[] = [];
  let id = 1;

  for (const [name, source, deps = [], needsLiveWa = false] of UPSTREAM_COMMAND_SOURCES) {
    const key = `.${name}`;
    const registered = plugins.hasCommand(name);
    const meta = cmdMeta.get(name.toLowerCase());
    const actualDeps = resolveActualDeps(deps, caps);
    const missingDeps = Object.entries(actualDeps)
      .filter(([, ok]) => !ok)
      .map(([d]) => d);

    const ev = evidence?.items?.[key];
    const pv = preview?.items?.[key];

    // Evidence-based status ONLY — never grant PASS purely from registration!
    let logicStatus: ParityStatus;
    let assertionResult: string;
    if (!registered) {
      logicStatus = 'BLOCKED';
      assertionResult = 'Handler is not registered in PluginEngine.';
    } else if (!ev) {
      logicStatus = 'NOT_RUN';
      assertionResult = 'No recorded execution evidence yet (run npm test to generate docs/parity-evidence.json).';
    } else {
      logicStatus = ev.status;
      assertionResult = ev.assertion;
    }

    const previewStatus: ParityStatus = !registered
      ? 'BLOCKED'
      : pv
        ? pv.status
        : 'NOT_RUN';

    const noteParts: string[] = [];
    if (meta?.isAlias) noteParts.push(`Mapped via alias to .${meta.primaryName}.`);
    if (missingDeps.length > 0) noteParts.push(`Missing/optional dep: ${missingDeps.join(', ')}.`);
    if (needsLiveWa) noteParts.push('Requires live WhatsApp socket for end-to-end delivery (tested via boundary adapter only).');
    if (ev?.notes) noteParts.push(ev.notes);
    if (pv) noteParts.push(`Preview HTTP ${pv.httpStatus ?? '?'}: ${pv.summary}`);

    items.push({
      id: id++,
      name: key,
      kind: 'command',
      category: source.replace('plugins/', '').replace('.js', ''),
      upstreamSource: source,
      pluginId: meta?.pluginId ?? 'MISSING',
      handler: registered && meta ? `${meta.pluginId}:${meta.primaryName}${meta.isAlias ? ` (alias .${name})` : ''}` : 'MISSING',
      mappingType: meta?.isAlias ? 'alias' : 'exact',
      mappedToCommand: meta?.isAlias ? `.${meta.primaryName}` : null,
      dependencies: deps,
      actualDeps,
      needsLiveWhatsApp: needsLiveWa,
      registered,
      logicTested: Boolean(ev),
      logicStatus,
      testId: ev?.testId ?? null,
      assertionResult,
      previewTested: Boolean(pv),
      previewStatus,
      liveWaStatus: 'NOT_RUN',
      notes: noteParts.join(' ') || 'No additional limitations recorded.',
    });
  }

  for (const f of PASSIVE_RUNTIME_FEATURES) {
    const actualDeps = resolveActualDeps(f.dependencies, caps);
    const ev = evidence?.items?.[f.key];
    const pv = preview?.items?.[f.key];

    const logicStatus: ParityStatus = ev ? ev.status : 'NOT_RUN';
    const assertionResult = ev
      ? ev.assertion
      : 'No recorded runtime/hook test evidence yet (run npm test to generate docs/parity-evidence.json).';

    items.push({
      id: id++,
      name: f.name,
      kind: f.kind,
      category: f.category,
      upstreamSource: f.upstreamSource,
      pluginId: f.pluginId,
      handler: f.handler,
      mappingType: f.kind === 'governance' ? 'governance' : 'runtime',
      mappedToCommand: null,
      dependencies: f.dependencies,
      actualDeps,
      needsLiveWhatsApp: f.needsLiveWhatsApp,
      registered: true,
      logicTested: Boolean(ev),
      logicStatus,
      testId: ev?.testId ?? null,
      assertionResult,
      previewTested: Boolean(pv),
      previewStatus: pv ? pv.status : 'NOT_RUN',
      liveWaStatus: 'NOT_RUN',
      notes: [f.notes, ev?.notes].filter(Boolean).join(' '),
    });
  }

  const logicPassed = items.filter((i) => i.logicStatus === 'PASS').length;
  const logicPartial = items.filter((i) => i.logicStatus === 'PARTIAL').length;
  const logicBlocked = items.filter((i) => i.logicStatus === 'BLOCKED').length;
  const notRun = items.filter((i) => i.logicStatus === 'NOT_RUN').length;
  const logicTested = items.filter((i) => i.logicTested).length;
  const previewTested = items.filter((i) => i.previewTested).length;
  const previewPassed = items.filter((i) => i.previewStatus === 'PASS').length;
  const liveWaTested = items.filter((i) => i.needsLiveWhatsApp && i.liveWaStatus !== 'NOT_RUN').length;

  return {
    total: items.length,
    evidenceGeneratedAt: evidence?.generatedAt ?? null,
    previewGeneratedAt: preview?.generatedAt ?? null,
    summary: {
      total: items.length,
      registered: items.filter((i) => i.registered).length,
      logicTested,
      logicPassed,
      logicPartial,
      logicBlocked,
      previewTested,
      previewPassed,
      liveWaTested,
      notRun,
      pass: logicPassed,
      partial: logicPartial,
      blocked: logicBlocked,
    },
    reconciliation,
    items,
  };
}
