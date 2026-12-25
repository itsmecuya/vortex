import crypto from 'node:crypto';
import type { VortexPlugin } from '../types.ts';
import type { VortexDatabase } from '../database.ts';

async function getJson<T>(url: string, timeoutMs = 10_000): Promise<T> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'User-Agent': 'VortexCoreBot/2.0', Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`API returned HTTP ${res.status}.`);
  return (await res.json()) as T;
}

const pick = <T,>(arr: T[]): T => arr[crypto.randomInt(0, arr.length)];

const WORD_LIST = ['android', 'baileys', 'sticker', 'socket', 'kotlin', 'database', 'network', 'library', 'runtime', 'security'];
const EIGHT_BALL = ['Yes, definitely.', 'Most likely.', 'Ask again later.', 'Outlook not so good.', 'No, unlikely.', 'Without a doubt.'];
const COMPLIMENTS = ['Your attention to detail really stands out.', 'You bring great energy to every project.', 'You make complex problems feel approachable.'];
const ROASTS = ['Your Wi-Fi drops slower than your reaction time.', 'Even a TODO comment gets finished faster than your errands.', 'You debug by staring intensely and hoping it apologizes.'];
const PICKUP_LINES = ['Are you a clean build? Because you make everything compile right.', 'Are you SQLite WAL mode? Because I feel zero lock contention around you.'];
const TRUTHS = ['What is a hobby you want to start this year?', 'What is the funniest bug you ever shipped?'];
const DARES = ['Send the last emoji you used three times.', 'Describe your current day using only 3 words.'];
const WYRS = ['Would you rather have infinite battery or instant downloads?', 'Would you rather code in dark mode forever or never use a mouse again?'];
const ANIME_RECS = ['Frieren: Beyond Journey\'s End', 'Fullmetal Alchemist: Brotherhood', 'Vinland Saga', 'Mob Psycho 100', 'Steins;Gate'];

export function createFunAndGamesExpandedPlugins(db: VortexDatabase): VortexPlugin[] {
  const lobbies = new Map<string, { type: 'wcg' | 'wordle' | 'hangman'; word: string; players: Set<string>; guesses: Set<string>; lastChar?: string }>();

  const gamesExtra: VortexPlugin = {
    id: 'games-extra',
    name: 'Multiplayer Games Suite',
    description: 'Word Chain (wcg), Wordle, Hangman, lobby join/leave, endgame, and game list.',
    category: 'Games',
    enabledByDefault: true,
    commands: [
      {
        name: 'games',
        description: 'List all available mini-games.',
        category: 'Games',
        permission: 'all',
        handler: async (ctx) => {
          await ctx.reply(
            [
              '*Available Games*',
              `• ${ctx.prefix}trivia — multiple-choice/short quiz`,
              `• ${ctx.prefix}scramble — word unscramble race`,
              `• ${ctx.prefix}wcg — word chain lobby`,
              `• ${ctx.prefix}wordle — hidden word guess`,
              `• ${ctx.prefix}hangman — letter guessing game`,
              `• ${ctx.prefix}rps <rock|paper|scissors>`,
              `• ${ctx.prefix}ttt — tic-tac-toe board preview`,
            ].join('\n')
          );
        },
      },
      {
        name: 'wcg',
        aliases: ['wordchain', 'chain'],
        description: 'Start or join a Word Chain lobby in this chat.',
        category: 'Games',
        permission: 'all',
        handler: async (ctx) => {
          const key = `${ctx.accountId}:${ctx.chatId}`;
          let lobby = lobbies.get(key);
          if (!lobby || lobby.type !== 'wcg') {
            const seed = pick(WORD_LIST);
            lobby = { type: 'wcg', word: seed, players: new Set([ctx.senderJid]), guesses: new Set([seed]), lastChar: seed.slice(-1) };
            lobbies.set(key, lobby);
            await ctx.reply(`*Word Chain started!* Starting word: *${seed}* (next letter: *${seed.slice(-1).toUpperCase()}*). Use ${ctx.prefix}join to enter.`);
            return;
          }
          lobby.players.add(ctx.senderJid);
          await ctx.reply(`Joined Word Chain lobby (${lobby.players.size} players).`);
        },
      },
      {
        name: 'wordle',
        aliases: ['wordguess', 'wg'],
        description: 'Start a Wordle guessing round (.wordle [guess]).',
        category: 'Games',
        permission: 'all',
        handler: async (ctx) => {
          const key = `${ctx.accountId}:${ctx.chatId}`;
          const guess = (ctx.args[0] || '').toLowerCase();
          let game = lobbies.get(key);
          if (!game || game.type !== 'wordle') {
            const secret = pick(WORD_LIST.filter((w) => w.length >= 5 && w.length <= 7));
            game = { type: 'wordle', word: secret, players: new Set([ctx.senderJid]), guesses: new Set() };
            lobbies.set(key, game);
            await ctx.reply(`*Wordle started!* Hidden word has *${secret.length}* letters. Guess with ${ctx.prefix}wordle <word>.`);
            return;
          }
          if (!guess) {
            await ctx.reply(`Hidden word length: ${game.word.length}. Guesses so far: ${game.guesses.size}`);
            return;
          }
          game.guesses.add(guess);
          if (guess === game.word) {
            lobbies.delete(key);
            await ctx.reply(`Solved! The word was *${game.word.toUpperCase()}* in ${game.guesses.size} guess(es).`);
            return;
          }
          const feedback = Array.from(guess.padEnd(game.word.length, '_').slice(0, game.word.length))
            .map((ch, idx) => (ch === game.word[idx] ? '🟩' : game.word.includes(ch) ? '🟨' : '⬛'))
            .join('');
          await ctx.reply(`${guess.toUpperCase()}  ${feedback}`);
        },
      },
      {
        name: 'hangman',
        aliases: ['hm'],
        description: 'Start or guess a letter in Hangman (.hangman [letter]).',
        category: 'Games',
        permission: 'all',
        handler: async (ctx) => {
          const key = `${ctx.accountId}:${ctx.chatId}`;
          const letter = (ctx.args[0] || '').toLowerCase().slice(0, 1);
          let game = lobbies.get(key);
          if (!game || game.type !== 'hangman') {
            const secret = pick(WORD_LIST);
            game = { type: 'hangman', word: secret, players: new Set([ctx.senderJid]), guesses: new Set() };
            lobbies.set(key, game);
            await ctx.reply(`*Hangman started!* ${'_ '.repeat(secret.length).trim()}\nGuess with ${ctx.prefix}hangman <letter>.`);
            return;
          }
          if (letter && /[a-z]/.test(letter)) game.guesses.add(letter);
          const masked = Array.from(game.word).map((c) => (game.guesses.has(c) ? c.toUpperCase() : '_')).join(' ');
          if (!masked.includes('_')) {
            lobbies.delete(key);
            await ctx.reply(`You won! Word: *${game.word.toUpperCase()}*`);
            return;
          }
          await ctx.reply(`${masked}\nGuessed: ${Array.from(game.guesses).join(', ') || 'none'}`);
        },
      },
      {
        name: 'join',
        description: 'Join an active Word Chain lobby.',
        category: 'Games',
        permission: 'all',
        handler: async (ctx) => {
          const lobby = lobbies.get(`${ctx.accountId}:${ctx.chatId}`);
          if (!lobby) {
            await ctx.reply(`No active game lobby. Start one with ${ctx.prefix}wcg.`);
            return;
          }
          lobby.players.add(ctx.senderJid);
          await ctx.reply(`${ctx.senderName} joined (${lobby.players.size} players).`);
        },
      },
      {
        name: 'leave',
        description: 'Leave an active game lobby.',
        category: 'Games',
        permission: 'all',
        handler: async (ctx) => {
          const lobby = lobbies.get(`${ctx.accountId}:${ctx.chatId}`);
          if (!lobby) {
            await ctx.reply('No active game lobby.');
            return;
          }
          lobby.players.delete(ctx.senderJid);
          await ctx.reply(`${ctx.senderName} left the lobby.`);
        },
      },
      {
        name: 'endgame',
        aliases: ['stopgame'],
        description: 'Stop the active game in this chat.',
        category: 'Games',
        permission: 'all',
        handler: async (ctx) => {
          const deleted = lobbies.delete(`${ctx.accountId}:${ctx.chatId}`);
          await ctx.reply(deleted ? 'Active game stopped.' : 'No active game running.');
        },
      },
    ],
  };

  const economyExtra: VortexPlugin = {
    id: 'economy-extra',
    name: 'Economy Banking & Actions',
    description: 'Work, rob, slots, coinflip, deposit, withdraw, transfer, inventory, and net worth leaderboard.',
    category: 'Economy',
    enabledByDefault: true,
    commands: [
      {
        name: 'work',
        description: 'Earn coins by completing a quick shift.',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          const w = db.getWallet(ctx.accountId, ctx.senderJid, ctx.senderName);
          const earned = crypto.randomInt(120, 420);
          db.updateWallet(ctx.accountId, ctx.senderJid, { name: ctx.senderName, wallet: w.wallet + earned, lastWorkAt: Date.now() });
          await ctx.reply(`You earned *${earned}* coins! Wallet: ${w.wallet + earned}`);
        },
      },
      {
        name: 'rob',
        description: 'Attempt to steal coins from another wallet (risks a fine).',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          const target = ctx.quoted?.senderJid;
          if (!target || target === ctx.senderJid) {
            await ctx.reply(`Reply to another user with ${ctx.prefix}rob.`);
            return;
          }
          const mine = db.getWallet(ctx.accountId, ctx.senderJid, ctx.senderName);
          const theirs = db.getWallet(ctx.accountId, target, target.split('@')[0]);
          if (theirs.wallet < 100) {
            await ctx.reply('Target wallet is too low.');
            return;
          }
          if (crypto.randomInt(0, 2) === 1) {
            const haul = Math.min(theirs.wallet, crypto.randomInt(50, 250));
            db.updateWallet(ctx.accountId, ctx.senderJid, { wallet: mine.wallet + haul });
            db.updateWallet(ctx.accountId, target, { wallet: theirs.wallet - haul });
            await ctx.reply(`Stole *${haul}* coins!`);
          } else {
            const fine = Math.min(mine.wallet, 100);
            db.updateWallet(ctx.accountId, ctx.senderJid, { wallet: mine.wallet - fine });
            await ctx.reply(`Caught! Paid a *${fine}* coin fine.`);
          }
        },
      },
      {
        name: 'slots',
        aliases: ['slot'],
        description: 'Spin virtual slots.',
        usage: '.slots <bet>',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          const bet = Math.max(10, Number(ctx.args[0]) || 50);
          const w = db.getWallet(ctx.accountId, ctx.senderJid, ctx.senderName);
          if (w.wallet < bet) {
            await ctx.reply(`Insufficient funds (have ${w.wallet}).`);
            return;
          }
          const reels = ['🍒', '🍋', '💎', '7️⃣'];
          const [a, b, c] = [pick(reels), pick(reels), pick(reels)];
          const mult = a === b && b === c ? 5 : a === b || b === c || a === c ? 2 : 0;
          const delta = mult > 0 ? bet * (mult - 1) : -bet;
          db.updateWallet(ctx.accountId, ctx.senderJid, { wallet: w.wallet + delta });
          await ctx.reply(`[ ${a} | ${b} | ${c} ]\n${delta >= 0 ? `Won +${delta}` : `Lost ${bet}`} coins.`);
        },
      },
      {
        name: 'coinflip',
        aliases: ['cf', 'gamble'],
        description: 'Bet virtual coins on heads or tails.',
        usage: '.coinflip <heads|tails> <bet>',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          const side = (ctx.args[0] || '').toLowerCase();
          const bet = Math.max(10, Number(ctx.args[1]) || 50);
          if (side !== 'heads' && side !== 'tails') {
            await ctx.reply(`Usage: ${ctx.prefix}coinflip heads|tails <bet>`);
            return;
          }
          const w = db.getWallet(ctx.accountId, ctx.senderJid, ctx.senderName);
          if (w.wallet < bet) {
            await ctx.reply(`Insufficient funds (have ${w.wallet}).`);
            return;
          }
          const landed = crypto.randomInt(0, 2) === 0 ? 'heads' : 'tails';
          const delta = landed === side ? bet : -bet;
          db.updateWallet(ctx.accountId, ctx.senderJid, { wallet: w.wallet + delta });
          await ctx.reply(`Landed *${landed.toUpperCase()}*. ${delta > 0 ? `Won +${bet}` : `Lost ${bet}`} coins.`);
        },
      },
      {
        name: 'dep',
        aliases: ['deposit'],
        description: 'Deposit coins from wallet into bank.',
        usage: '.dep <amount|all>',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          const w = db.getWallet(ctx.accountId, ctx.senderJid, ctx.senderName);
          const amt = ctx.args[0] === 'all' ? w.wallet : Math.floor(Number(ctx.args[0]) || 0);
          if (amt <= 0 || amt > w.wallet) {
            await ctx.reply(`Enter an amount between 1 and ${w.wallet}.`);
            return;
          }
          db.updateWallet(ctx.accountId, ctx.senderJid, { wallet: w.wallet - amt, bank: w.bank + amt });
          await ctx.reply(`Deposited ${amt} coins. Bank: ${w.bank + amt}`);
        },
      },
      {
        name: 'with',
        aliases: ['withdraw'],
        description: 'Withdraw coins from bank to wallet.',
        usage: '.with <amount|all>',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          const w = db.getWallet(ctx.accountId, ctx.senderJid, ctx.senderName);
          const amt = ctx.args[0] === 'all' ? w.bank : Math.floor(Number(ctx.args[0]) || 0);
          if (amt <= 0 || amt > w.bank) {
            await ctx.reply(`Enter an amount between 1 and ${w.bank}.`);
            return;
          }
          db.updateWallet(ctx.accountId, ctx.senderJid, { wallet: w.wallet + amt, bank: w.bank - amt });
          await ctx.reply(`Withdrew ${amt} coins. Wallet: ${w.wallet + amt}`);
        },
      },
      {
        name: 'give',
        aliases: ['pay', 'transfer'],
        description: 'Transfer coins to a quoted user.',
        usage: 'Reply with .give <amount>',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          const target = ctx.quoted?.senderJid;
          const amt = Math.floor(Number(ctx.args[0]) || 0);
          if (!target || amt <= 0) {
            await ctx.reply(`Reply to a user with ${ctx.prefix}give <amount>.`);
            return;
          }
          const mine = db.getWallet(ctx.accountId, ctx.senderJid, ctx.senderName);
          if (mine.wallet < amt) {
            await ctx.reply(`Insufficient funds (have ${mine.wallet}).`);
            return;
          }
          const theirs = db.getWallet(ctx.accountId, target, target.split('@')[0]);
          db.updateWallet(ctx.accountId, ctx.senderJid, { wallet: mine.wallet - amt });
          db.updateWallet(ctx.accountId, target, { wallet: theirs.wallet + amt });
          await ctx.reply(`Transferred ${amt} coins to +${target.split('@')[0]}.`);
        },
      },
      {
        name: 'inv',
        aliases: ['inventory'],
        description: 'Show purchased items.',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          const w = db.getWallet(ctx.accountId, ctx.senderJid, ctx.senderName);
          await ctx.reply(`Inventory: ${w.inventory.join(', ') || 'empty'}`);
        },
      },
      {
        name: 'rich',
        aliases: ['econlb', 'networth'],
        description: 'Display richest wallets on this account.',
        category: 'Economy',
        permission: 'all',
        handler: async (ctx) => {
          const top = db.getLeaderboard(ctx.accountId, 10);
          await ctx.reply(top.length ? top.map((r, i) => `${i + 1}. ${r.name} — ${r.total}`).join('\n') : 'No wallets yet.');
        },
      },
    ],
  };

  const funSuite: VortexPlugin = {
    id: 'fun-suite',
    name: 'Fun & Social Games',
    description: '8ball, compliments, roasts, ship, rate, truth or dare, WYR, advice, dadjoke, RPS, and tic-tac-toe.',
    category: 'Fun',
    enabledByDefault: true,
    commands: [
      {
        name: '8ball',
        aliases: ['eightball'],
        description: 'Ask the magic 8-ball a question.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          await ctx.reply(`Magic 8-Ball: *${pick(EIGHT_BALL)}*`);
        },
      },
      {
        name: 'compliment',
        description: 'Send a friendly compliment.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          await ctx.reply(pick(COMPLIMENTS));
        },
      },
      {
        name: 'roast',
        description: 'Send a lighthearted roast.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          await ctx.reply(pick(ROASTS));
        },
      },
      {
        name: 'pickupline',
        aliases: ['flirt'],
        description: 'Send a cheeky tech pickup line.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          await ctx.reply(pick(PICKUP_LINES));
        },
      },
      {
        name: 'ship',
        description: 'Calculate a fun compatibility score.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          const score = crypto.randomInt(10, 101);
          await ctx.reply(`Compatibility score for ${ctx.rawArgs || ctx.senderName}: *${score}%*`);
        },
      },
      {
        name: 'rate',
        description: 'Rate anything out of 10.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          await ctx.reply(`Rating for "${ctx.rawArgs || 'that'}": *${crypto.randomInt(1, 11)}/10*`);
        },
      },
      {
        name: 'truthordare',
        aliases: ['tod', 'truth', 'dare'],
        description: 'Play truth or dare.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          const isDare = ctx.command === 'dare' || (ctx.command !== 'truth' && crypto.randomInt(0, 2) === 1);
          await ctx.reply(`*${isDare ? 'DARE' : 'TRUTH'}:* ${isDare ? pick(DARES) : pick(TRUTHS)}`);
        },
      },
      {
        name: 'wyr',
        aliases: ['wouldyourather'],
        description: 'Would You Rather question.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          await ctx.reply(pick(WYRS));
        },
      },
      {
        name: 'advice',
        description: 'Fetch a piece of random advice.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          const data = await getJson<{ slip?: { advice?: string } }>('https://api.adviceslip.com/advice');
          await ctx.reply(data.slip?.advice ?? 'Take breaks and drink water.');
        },
      },
      {
        name: 'dadjoke',
        description: 'Fetch a clean dad joke.',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          const res = await fetch('https://icanhazdadjoke.com/', {
            signal: AbortSignal.timeout(10_000),
            headers: { Accept: 'application/json', 'User-Agent': 'VortexCoreBot/2.0' },
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as { joke?: string };
          await ctx.reply(data.joke ?? 'No joke available.');
        },
      },
      {
        name: 'rps',
        description: 'Play rock-paper-scissors against the bot.',
        usage: '.rps rock|paper|scissors',
        category: 'Fun',
        permission: 'all',
        handler: async (ctx) => {
          const user = (ctx.args[0] || '').toLowerCase();
          if (!['rock', 'paper', 'scissors'].includes(user)) {
            await ctx.reply(`Usage: ${ctx.prefix}rps rock | paper | scissors`);
            return;
          }
          const bot = pick(['rock', 'paper', 'scissors']);
          const win =
            (user === 'rock' && bot === 'scissors') ||
            (user === 'paper' && bot === 'rock') ||
            (user === 'scissors' && bot === 'paper');
          await ctx.reply(`You: ${user} | Bot: ${bot}\n*${user === bot ? 'DRAW' : win ? 'YOU WIN' : 'BOT WINS'}*`);
        },
      },
      {
        name: 'ttt',
        aliases: ['tictactoe'],
        description: 'Display a numbered tic-tac-toe board.',
        category: 'Games',
        permission: 'all',
        handler: async (ctx) => {
          await ctx.reply('Tic-Tac-Toe Board:\n1️⃣ 2️⃣ 3️⃣\n4️⃣ 5️⃣ 6️⃣\n7️⃣ 8️⃣ 9️⃣');
        },
      },
    ],
  };

  const animeAndRefs: VortexPlugin = {
    id: 'anime-refs-sports',
    name: 'Anime, References & Sports',
    description: 'Jikan anime/manga lookup, Bible/Quran verses, currency, books, npm registry, usernames, football standings/fixtures, and group icon.',
    category: 'Anime',
    enabledByDefault: true,
    commands: [
      {
        name: 'animequote',
        aliases: ['aquotes'],
        description: 'Random anime quote fallback.',
        category: 'Anime',
        permission: 'all',
        handler: async (ctx) => {
          const res = await fetch('https://yurippe.vercel.app/api/quotes?random=1', { signal: AbortSignal.timeout(10_000) }).catch(() => null);
          if (res?.ok) {
            const arr = (await res.json()) as Array<{ quote?: string; character?: string; show?: string }>;
            if (arr[0]?.quote) {
              await ctx.reply(`"${arr[0].quote}"\n— ${arr[0].character ?? ''} (${arr[0].show ?? ''})`);
              return;
            }
          }
          await ctx.reply('Quote API temporarily unreachable. Try again shortly.');
        },
      },
      {
        name: 'anime',
        description: 'Search anime metadata via Jikan (MyAnimeList).',
        usage: '.anime <title>',
        category: 'Anime',
        permission: 'all',
        handler: async (ctx) => {
          if (!ctx.rawArgs.trim()) {
            await ctx.reply(`Usage: ${ctx.prefix}anime <title>`);
            return;
          }
          const data = await getJson<{ data?: Array<{ title?: string; score?: number; episodes?: number; url?: string; synopsis?: string }> }>(
            `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(ctx.rawArgs.trim())}&limit=1`
          );
          const a = data.data?.[0];
          if (!a) {
            await ctx.reply('No anime found.');
            return;
          }
          await ctx.reply(`*${a.title}*\nScore: ${a.score ?? '?'} | Episodes: ${a.episodes ?? '?'}\n${(a.synopsis ?? '').slice(0, 400)}\n${a.url ?? ''}`);
        },
      },
      {
        name: 'manga',
        description: 'Search manga metadata via Jikan.',
        usage: '.manga <title>',
        category: 'Anime',
        permission: 'all',
        handler: async (ctx) => {
          if (!ctx.rawArgs.trim()) {
            await ctx.reply(`Usage: ${ctx.prefix}manga <title>`);
            return;
          }
          const data = await getJson<{ data?: Array<{ title?: string; score?: number; chapters?: number; url?: string }> }>(
            `https://api.jikan.moe/v4/manga?q=${encodeURIComponent(ctx.rawArgs.trim())}&limit=1`
          );
          const m = data.data?.[0];
          if (!m) {
            await ctx.reply('No manga found.');
            return;
          }
          await ctx.reply(`*${m.title}*\nScore: ${m.score ?? '?'} | Chapters: ${m.chapters ?? '?'}\n${m.url ?? ''}`);
        },
      },
      {
        name: 'animerec',
        aliases: ['animerecommend'],
        description: 'Recommend a highly rated anime title.',
        category: 'Anime',
        permission: 'all',
        handler: async (ctx) => {
          await ctx.reply(`Recommended anime: *${pick(ANIME_RECS)}*`);
        },
      },
      {
        name: 'bible',
        description: 'Fetch a Bible verse via bible-api.com.',
        usage: '.bible John 3:16',
        category: 'Search',
        permission: 'all',
        handler: async (ctx) => {
          const ref = ctx.rawArgs.trim() || 'John 3:16';
          const d = await getJson<{ reference?: string; text?: string }>(`https://bible-api.com/${encodeURIComponent(ref)}`);
          await ctx.reply(`*${d.reference ?? ref}*\n${(d.text ?? '').trim().slice(0, 1200)}`);
        },
      },
      {
        name: 'quran',
        description: 'Fetch a Quran ayah (default 1:1) via api.alquran.cloud.',
        usage: '.quran 1:1',
        category: 'Search',
        permission: 'all',
        handler: async (ctx) => {
          const ref = ctx.rawArgs.trim() || '1:1';
          const d = await getJson<{ data?: { text?: string; surah?: { englishName?: string }; numberInSurah?: number } }>(
            `https://api.alquran.cloud/v1/ayah/${encodeURIComponent(ref)}/en.asad`
          );
          await ctx.reply(`*${d.data?.surah?.englishName ?? ref}:${d.data?.numberInSurah ?? ''}*\n${d.data?.text ?? 'Not found.'}`);
        },
      },
      {
        name: 'currency',
        aliases: ['forex', 'convert'],
        description: 'Convert currency using open.er-api.com.',
        usage: '.currency 100 USD IDR',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const amount = Number(ctx.args[0]) || 1;
          const from = (ctx.args[1] || 'USD').toUpperCase();
          const to = (ctx.args[2] || 'IDR').toUpperCase();
          const d = await getJson<{ rates?: Record<string, number> }>(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`);
          const rate = d.rates?.[to];
          if (!rate) {
            await ctx.reply(`Unsupported currency pair: ${from} -> ${to}`);
            return;
          }
          await ctx.reply(`${amount} ${from} = *${(amount * rate).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${to}*`);
        },
      },
      {
        name: 'book',
        description: 'Search books via OpenLibrary.',
        usage: '.book <title>',
        category: 'Search',
        permission: 'all',
        handler: async (ctx) => {
          if (!ctx.rawArgs.trim()) {
            await ctx.reply(`Usage: ${ctx.prefix}book <title>`);
            return;
          }
          const d = await getJson<{ docs?: Array<{ title?: string; author_name?: string[]; first_publish_year?: number }> }>(
            `https://openlibrary.org/search.json?q=${encodeURIComponent(ctx.rawArgs.trim())}&limit=3`
          );
          const lines = (d.docs ?? []).map(
            (b) => `• *${b.title}* — ${b.author_name?.[0] ?? 'Unknown'} (${b.first_publish_year ?? '?'})`
          );
          await ctx.reply(lines.join('\n') || 'No books found.');
        },
      },
      {
        name: 'npm',
        description: 'Look up an npm package version and description.',
        usage: '.npm <package>',
        category: 'Search',
        permission: 'all',
        handler: async (ctx) => {
          const pkg = ctx.args[0]?.trim();
          if (!pkg) {
            await ctx.reply(`Usage: ${ctx.prefix}npm <package-name>`);
            return;
          }
          const d = await getJson<{ name?: string; description?: string; 'dist-tags'?: { latest?: string } }>(
            `https://registry.npmjs.org/${encodeURIComponent(pkg)}`
          );
          await ctx.reply(`*${d.name ?? pkg}* (v${d['dist-tags']?.latest ?? '?'})\n${d.description ?? ''}`);
        },
      },
      {
        name: 'genusername',
        aliases: ['usernamegen'],
        description: 'Generate random clean usernames.',
        category: 'Tools',
        permission: 'all',
        handler: async (ctx) => {
          const adj = ['swift', 'quiet', 'lunar', 'silver', 'vivid', 'crisp'];
          const noun = ['orbit', 'pulse', 'vector', 'prism', 'atlas', 'nova'];
          const list = Array.from({ length: 4 }, () => `${pick(adj)}_${pick(noun)}_${crypto.randomInt(10, 99)}`);
          await ctx.reply(list.join('\n'));
        },
      },
      {
        name: 'standings',
        aliases: ['table'],
        description: 'Football league standings lookup via TheSportsDB.',
        usage: '.standings [leagueId]',
        category: 'Sports',
        permission: 'all',
        handler: async (ctx) => {
          const leagueId = /^\d+$/.test(ctx.args[0] || '') ? ctx.args[0] : '4328';
          const d = await getJson<{ table?: Array<{ intRank?: string; strTeam?: string; intPoints?: string }> }>(
            `https://www.thesportsdb.com/api/v1/json/3/lookuptable.php?l=${leagueId}`
          );
          const rows = (d.table ?? []).slice(0, 10).map((r) => `${r.intRank}. ${r.strTeam} — ${r.intPoints} pts`);
          await ctx.reply(rows.join('\n') || 'Standings unavailable for this league ID.');
        },
      },
      {
        name: 'matches',
        aliases: ['fixtures'],
        description: 'Upcoming football fixtures via TheSportsDB.',
        usage: '.matches [leagueId]',
        category: 'Sports',
        permission: 'all',
        handler: async (ctx) => {
          const leagueId = /^\d+$/.test(ctx.args[0] || '') ? ctx.args[0] : '4328';
          const d = await getJson<{ events?: Array<{ strEvent?: string; dateEvent?: string }> }>(
            `https://www.thesportsdb.com/api/v1/json/3/eventsnextleague.php?id=${leagueId}`
          );
          const rows = (d.events ?? []).slice(0, 6).map((e) => `• ${e.dateEvent ?? ''}: ${e.strEvent ?? ''}`);
          await ctx.reply(rows.join('\n') || 'No upcoming fixtures returned.');
        },
      },
      {
        name: 'getgrouppp',
        aliases: ['grouppp', 'gpp'],
        description: 'Fetch current group profile picture URL.',
        category: 'Group',
        permission: 'group',
        handler: async (ctx) => {
          if (!ctx.accountOps?.getProfilePicture) {
            await ctx.reply('Group profile picture lookup requires a live connected WhatsApp socket.');
            return;
          }
          const url = await ctx.accountOps.getProfilePicture(ctx.chatId);
          await ctx.reply(url ?? 'No group profile picture available.');
        },
      },
    ],
  };

  return [gamesExtra, economyExtra, funSuite, animeAndRefs];
}
