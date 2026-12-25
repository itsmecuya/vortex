import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { GoogleGenAI } from '@google/genai';
import { fileURLToPath } from 'url';
import {
  ANDROID_BUNDLE_META,
  buildAndroidProjectFiles,
} from './src/core/androidBundle.ts';
import { VORTEX_PLUGINS } from './src/core/vortexCatalog.ts';
import {
  buildVortexExportConfig,
  type BuildVortexExportConfigInput,
} from './src/utils/vortexCore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function buildRiriSystemPrompt(botName: string, aiName: string, prefix: string, mode: string, language: string): string {
  const catalogSummary = VORTEX_PLUGINS.map(
    (p) => `- ${p.titleEn} (${p.file}): ${p.commands.map((c) => `${prefix}${c.name}`).join(', ')}`
  ).join('\n');

  const langHint =
    language === 'en'
      ? 'Respond clearly and concisely in English.'
      : 'Respond clearly and concisely in natural Indonesian (Bahasa Indonesia).';

  return [
    `You are ${aiName}, the built-in AI assistant inside ${botName} (Vortex Core Android).`,
    `Architecture: Standalone Android 16 (API 36), arm64-v8a, embedded Node.js 22 runtime, @whiskeysockets/baileys 7.0.2, FFmpeg + FFprobe + ImageMagick, Android Foreground Service (dataSync).`,
    `Current mode: ${mode}. Active command prefix: "${prefix}".`,
    `Imported Vortex plugins and commands:\n${catalogSummary}`,
    `When users test a command (like ${prefix}menu, ${prefix}s, ${prefix}s+a, ${prefix}play, ${prefix}vv, ${prefix}antidelete, ${prefix}alive, ${prefix}remind), explain what Vortex executes locally via Baileys 7.0.2 / FFmpeg / ImageMagick and produce a crisp WhatsApp-style bot reply preview.`,
    `Keep replies focused, friendly, and concise (under 180 words unless asked for details).`,
    langHint,
  ].join('\n\n');
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'vortex-core-studio',
      node: process.version,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  app.get('/api/android/manifest', (_req: Request, res: Response) => {
    const files = buildAndroidProjectFiles().map((file) => ({
      path: file.path,
      language: file.language,
      category: file.category,
      summaryId: file.summaryId,
      summaryEn: file.summaryEn,
      sizeBytes: Buffer.byteLength(file.content, 'utf8'),
    }));
    res.json({
      meta: ANDROID_BUNDLE_META,
      files,
    });
  });

  app.get('/api/android/file', (req: Request, res: Response) => {
    const requestedPath = typeof req.query.path === 'string' ? req.query.path : '';
    const match = buildAndroidProjectFiles().find((f) => f.path === requestedPath);
    if (!match) {
      res.status(404).json({ error: 'File not found in Android bundle allowlist' });
      return;
    }
    res.json(match);
  });

  const sendAndroidZip = async (
    res: Response,
    exportInput: Omit<BuildVortexExportConfigInput, 'plugins' | 'meta'>
  ) => {
    try {
      const zip = new JSZip();
      const files = buildAndroidProjectFiles();
      for (const file of files) {
        zip.file(file.path, file.content);
      }

      const generatedConfig = buildVortexExportConfig({
        ...exportInput,
        plugins: VORTEX_PLUGINS,
        meta: {
          nodeVersion: ANDROID_BUNDLE_META.nodeVersion,
          baileysVersion: ANDROID_BUNDLE_META.baileysVersion,
          targetSdk: ANDROID_BUNDLE_META.targetSdk,
          abi: ANDROID_BUNDLE_META.abi,
        },
      });

      zip.file(
        'android/app/src/main/assets/bot-runtime/vortex.config.json',
        JSON.stringify(generatedConfig, null, 2)
      );

      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="vortex-core-android16-arm64.zip"'
      );
      res.send(buffer);
    } catch (err) {
      console.error('Export zip failed:', err);
      res.status(500).json({ error: 'Failed to generate Android project archive.' });
    }
  };

  app.post('/api/android/export', async (req: Request, res: Response) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      config?: Record<string, unknown>;
      enabledPlugins?: Record<string, boolean>;
      stickerBinds?: Array<{
        id: string;
        stickerHash: string;
        label: string;
        command: string;
        createdAt: string;
      }>;
    };

    const safeEnabled: Record<string, boolean> = {};
    if (body.enabledPlugins && typeof body.enabledPlugins === 'object') {
      for (const [k, v] of Object.entries(body.enabledPlugins)) {
        if (typeof v === 'boolean') safeEnabled[k] = v;
      }
    }

    await sendAndroidZip(res, {
      config: (body.config && typeof body.config === 'object' ? body.config : {}) as Record<string, never>,
      enabledPlugins: safeEnabled,
      stickerBinds: Array.isArray(body.stickerBinds) ? body.stickerBinds : [],
    });
  });

  app.get('/api/android/export', async (req: Request, res: Response) => {
    await sendAndroidZip(res, {
      config: {
        botName: typeof req.query.botName === 'string' ? req.query.botName : 'Vortex',
        prefix: typeof req.query.prefix === 'string' ? req.query.prefix : '.',
        mode: req.query.mode === 'public' ? 'public' : 'private',
        ownerNumber: typeof req.query.ownerNumber === 'string' ? req.query.ownerNumber : '',
        aiName: typeof req.query.aiName === 'string' ? req.query.aiName : 'Riri',
        stickerPack: typeof req.query.stickerPack === 'string' ? req.query.stickerPack : 'Vortex Core',
        stickerAuthor:
          typeof req.query.stickerAuthor === 'string' ? req.query.stickerAuthor : 'Vortex Android',
      },
    });
  });

  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    const { message, botName, aiName, prefix, mode, language, history } = (req.body || {}) as {
      message?: string;
      botName?: string;
      aiName?: string;
      prefix?: string;
      mode?: string;
      language?: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    };

    const trimmed = typeof message === 'string' ? message.trim() : '';
    if (!trimmed) {
      res.status(400).json({ error: 'Message text is required.' });
      return;
    }
    if (trimmed.length > 2000) {
      res.status(400).json({ error: 'Message is too long (max 2000 characters).' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in the server environment. Configure it in Settings > Secrets to chat live with Riri AI.',
      });
      return;
    }

    const safeBot = typeof botName === 'string' && botName.trim() ? botName.trim().slice(0, 40) : 'Vortex';
    const safeAi = typeof aiName === 'string' && aiName.trim() ? aiName.trim().slice(0, 30) : 'Riri';
    const safePrefix = typeof prefix === 'string' && prefix.trim() ? prefix.trim().slice(0, 3) : '.';
    const safeMode = mode === 'public' ? 'public' : 'private';
    const safeLang = language === 'en' ? 'en' : 'id';

    const priorTurns = Array.isArray(history)
      ? history
          .slice(-6)
          .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string')
          .map((h) => `${h.role === 'user' ? 'User' : safeAi}: ${h.text.slice(0, 500)}`)
          .join('\n')
      : '';

    const composedInput = priorTurns
      ? `Recent conversation:\n${priorTurns}\n\nUser: ${trimmed}`
      : trimmed;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: composedInput,
        system_instruction: buildRiriSystemPrompt(safeBot, safeAi, safePrefix, safeMode, safeLang),
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      const reply = interaction.output_text?.trim();
      if (!reply) {
        res.status(502).json({ error: 'The AI model returned an empty response.' });
        return;
      }

      res.json({
        reply,
        model: 'gemini-helium',
        aiName: safeAi,
      });
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Unexpected AI service error.';
      console.error('Gemini interaction error:', errMsg);
      res.status(502).json({
        error: `AI request failed: ${errMsg}`,
      });
    }
  });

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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Vortex Core Studio running at http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
