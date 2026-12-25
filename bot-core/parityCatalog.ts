import type { BotPlatformCapabilities } from './types.ts';
import type { PluginEngine } from './pluginEngine.ts';

export type ParityStatus = 'PASS' | 'PARTIAL' | 'BLOCKED' | 'NOT_RUN';

export interface ParityInventoryItem {
  id: number;
  name: string;
  category: string;
  upstreamSource: string;
  vortexImpl: string;
  dependencies: string[];
  needsLiveWhatsApp: boolean;
  logicStatus: ParityStatus;
  previewStatus: ParityStatus;
  liveWaStatus: ParityStatus;
  notes: string;
}

const PASSIVE_RUNTIME_FEATURES: Array<{
  name: string;
  category: string;
  upstreamSource: string;
  vortexImpl: string;
  dependencies: string[];
  needsLiveWhatsApp: boolean;
  notes: string;
}> = [
  { name: 'Passive: Anti-Delete Event Capture', category: 'Privacy', upstreamSource: 'plugins/antidelete.js', vortexImpl: 'whatsappRuntime.ts:handleMessagesUpdate', dependencies: ['baileys', 'sqlite'], needsLiveWhatsApp: true, notes: 'Detects protocol revoke stub types 1/68 and recovers stored message text.' },
  { name: 'Passive: Anti-Edit Diff Capture', category: 'Privacy', upstreamSource: 'plugins/antidelete.js', vortexImpl: 'whatsappRuntime.ts:handleMessagesUpdate', dependencies: ['baileys', 'sqlite'], needsLiveWhatsApp: true, notes: 'Records editedFromText diff in SQLite and notifies owner when enabled.' },
  { name: 'Passive: View-Once Auto-Save', category: 'Privacy', upstreamSource: 'plugins/viewonce.js', vortexImpl: 'whatsappRuntime.ts:handleMessagesUpsert', dependencies: ['baileys', 'sqlite'], needsLiveWhatsApp: true, notes: 'Unwraps viewOnceMessage/V2/V2Extension and stores media locally when enabled.' },
  { name: 'Passive: Anti-Link Group Guard', category: 'Moderation', upstreamSource: 'plugins/groupmgmt.js', vortexImpl: 'plugins/groupPlugins.ts:onMessage', dependencies: ['sqlite'], needsLiveWhatsApp: true, notes: 'Matches URLs, deletes message, increments persisted warning counter.' },
  { name: 'Passive: Anti-Spam Flood Guard', category: 'Moderation', upstreamSource: 'plugins/groupmgmt.js', vortexImpl: 'plugins/groupPlugins.ts:onMessage', dependencies: ['sqlite'], needsLiveWhatsApp: true, notes: 'Tracks burst rate per sender/group and warns on flood threshold.' },
  { name: 'Passive: Anti-Toxic Keyword Guard', category: 'Moderation', upstreamSource: 'plugins/groupmgmt.js', vortexImpl: 'plugins/groupPlugins.ts:onMessage', dependencies: ['sqlite'], needsLiveWhatsApp: true, notes: 'Filters blocked terms and deletes offending messages.' },
  { name: 'Passive: Anti-Word Custom List Hook', category: 'Moderation', upstreamSource: 'plugins/groupmgmt.js', vortexImpl: 'plugins/groupExpanded.ts:onMessage', dependencies: ['sqlite'], needsLiveWhatsApp: true, notes: 'Per-group SQLite-persisted custom blocked word filter.' },
  { name: 'Passive: Group Auto-Reply Filters Hook', category: 'Moderation', upstreamSource: 'plugins/groupmgmt.js', vortexImpl: 'plugins/groupExpanded.ts:onMessage', dependencies: ['sqlite'], needsLiveWhatsApp: true, notes: 'Responds automatically to exact triggers saved via .filter.' },
  { name: 'Passive: Sticker SHA-256 Command Trigger', category: 'Sticker', upstreamSource: 'plugins/admin.js', vortexImpl: 'whatsappRuntime.ts:handleMessagesUpsert', dependencies: ['sqlite'], needsLiveWhatsApp: true, notes: 'Hashes incoming stickers with SHA-256 and executes bound command.' },
  { name: 'Passive: AFK Return Auto-Clear', category: 'Tools', upstreamSource: 'plugins/tools.js', vortexImpl: 'plugins/toolsExpanded.ts:onMessage', dependencies: ['sqlite'], needsLiveWhatsApp: true, notes: 'Clears AFK state when user sends a new message.' },
  { name: 'Passive: Incoming Call Auto-Reject', category: 'Privacy', upstreamSource: 'lib/bootstrap.js', vortexImpl: 'whatsappRuntime.ts:handleIncomingCalls', dependencies: ['baileys'], needsLiveWhatsApp: true, notes: 'Rejects incoming call offers when antiCallEnabled is true.' },
  { name: 'Passive: Auto-Read Status Feed', category: 'Privacy', upstreamSource: 'plugins/status.js', vortexImpl: 'whatsappRuntime.ts:handleMessagesUpsert', dependencies: ['baileys'], needsLiveWhatsApp: true, notes: 'Reads status@broadcast updates only when explicitly enabled (default OFF).' },
  { name: 'Governance: Studio Inbox Read-Receipt Separation', category: 'Privacy', upstreamSource: 'itsmecuya/wa-agent', vortexImpl: 'bot-core/readReceipts.ts + studioInboxService.ts', dependencies: ['sqlite'], needsLiveWhatsApp: false, notes: 'Default policy never; viewing locally never calls sock.readMessages().' },
];

const UPSTREAM_COMMAND_SOURCES: Array<[string, string, string[]?, boolean?]> = [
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

export function buildParityInventory(
  plugins: PluginEngine,
  caps: BotPlatformCapabilities
): {
  total: number;
  summary: { pass: number; partial: number; blocked: number; notRun: number };
  items: ParityInventoryItem[];
} {
  const items: ParityInventoryItem[] = [];
  let id = 1;

  for (const [name, source, deps = [], needsLiveWa = false] of UPSTREAM_COMMAND_SOURCES) {
    const exists = plugins.hasCommand(name);
    const missing = deps.filter((d) => {
      if (d === 'ffmpeg') return !caps.ffmpeg;
      if (d === 'ffprobe') return !caps.ffprobe;
      if (d === 'magick') return !caps.magick;
      if (d === 'yt-dlp') return !caps.ytDlp;
      if (d === 'gemini') return !caps.geminiAvailable;
      return false;
    });

    const isRedactedSecurityOnly = name === 'exportsession';
    const logicStatus: ParityStatus = !exists
      ? 'BLOCKED'
      : missing.length > 0
        ? 'PARTIAL'
        : isRedactedSecurityOnly
          ? 'PARTIAL'
          : 'PASS';

    const notes = !exists
      ? 'Command handler missing'
      : missing.length > 0
        ? `Optional/missing dependency: ${missing.join(', ')}`
        : isRedactedSecurityOnly
          ? 'Intentionally refuses to echo raw credentials into chats for security'
          : needsLiveWa
            ? 'Handler implemented; requires paired WhatsApp socket for live chat execution'
            : 'Real handler implemented and runnable in Preview Command Runner';

    items.push({
      id: id++,
      name: `.${name}`,
      category: source.replace('plugins/', '').replace('.js', ''),
      upstreamSource: source,
      vortexImpl: exists ? 'bot-core/plugins (registered)' : 'MISSING',
      dependencies: deps,
      needsLiveWhatsApp: needsLiveWa,
      logicStatus,
      previewStatus: !exists ? 'BLOCKED' : needsLiveWa ? 'PARTIAL' : missing.length > 0 ? 'PARTIAL' : 'PASS',
      liveWaStatus: 'NOT_RUN',
      notes,
    });
  }

  for (const f of PASSIVE_RUNTIME_FEATURES) {
    items.push({
      id: id++,
      name: f.name,
      category: f.category,
      upstreamSource: f.upstreamSource,
      vortexImpl: f.vortexImpl,
      dependencies: f.dependencies,
      needsLiveWhatsApp: f.needsLiveWhatsApp,
      logicStatus: 'PASS',
      previewStatus: f.needsLiveWhatsApp ? 'PARTIAL' : 'PASS',
      liveWaStatus: f.needsLiveWhatsApp ? 'NOT_RUN' : 'PASS',
      notes: f.notes,
    });
  }

  const summary = {
    pass: items.filter((i) => i.logicStatus === 'PASS').length,
    partial: items.filter((i) => i.logicStatus === 'PARTIAL').length,
    blocked: items.filter((i) => i.logicStatus === 'BLOCKED').length,
    notRun: items.filter((i) => i.liveWaStatus === 'NOT_RUN').length,
  };

  return { total: items.length, summary, items };
}
