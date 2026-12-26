import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import JSZip from 'jszip';
import { createApp } from '../../server.ts';
import { resolveMediaSourceType } from '../mediaPipeline.ts';
import { resolveSafeSubpath } from '../security.ts';
import { validateApkFile } from '../../scripts/validate-apk.mjs';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function readUpstreamPinnedToken(): { token: string; digest: string } {
  const dictPath = path.resolve(process.cwd(), 'node_modules/protococktail/data/binary.json');
  const parsed = JSON.parse(fs.readFileSync(dictPath, 'utf8')) as {
    doubleByteTokens: string[][];
  };
  const token = parsed.doubleByteTokens[2][62];
  const digest = crypto.createHash('sha256').update(token).digest('hex');
  return { token, digest };
}

test('Secret scanner: pinned upstream protococktail token passes only in exact paths and rejects unknown or relocated tokens', async () => {
  const { token, digest } = readUpstreamPinnedToken();
  assert.equal(digest, '7ab242f431236c83b2aeabba8d1ea0bb79619191ea1abacb68fdad4cf6a2c99f');

  const tmpDir = makeTempDir('wa-agent-apk-scan-');
  try {
    // 1. Valid pinned token inside exact protococktail paths -> PASS with warning
    const okZip = new JSZip();
    okZip.file('AndroidManifest.xml', '<manifest/>');
    okZip.file('classes.dex', 'dex');
    okZip.file('assets/bot-runtime/entry.mjs', 'export {};');
    okZip.file('assets/bot-runtime/config/channels.manifest.json', fs.readFileSync(path.resolve(process.cwd(), 'config/channels.manifest.json'), 'utf8'));
    okZip.file('assets/bot-runtime/config/channels.manifest.sha256', fs.readFileSync(path.resolve(process.cwd(), 'config/channels.manifest.sha256'), 'utf8'));
    okZip.file('assets/bot-runtime/config/channels.manifest.sig', fs.readFileSync(path.resolve(process.cwd(), 'config/channels.manifest.sig'), 'utf8'));
    okZip.file(
      'assets/bot-runtime/node_modules/protococktail/data/binary.json',
      JSON.stringify({ doubleByteTokens: [[], [], [token]] })
    );
    const okApk = path.join(tmpDir, 'ok.apk');
    fs.writeFileSync(okApk, await okZip.generateAsync({ type: 'nodebuffer' }));
    const okRes = await validateApkFile(okApk);
    assert.equal(okRes.ok, true);
    assert.ok(okRes.warnings.some((w) => w.includes('protococktail/data/binary.json')));

    // 2. Different key-like token inside same protococktail file -> FAIL
    const syntheticOther = ['AIza', 'Sy', '0123456789abcdefABCDEF0123456789z'].join('');
    const badInsideZip = new JSZip();
    badInsideZip.file('AndroidManifest.xml', '<manifest/>');
    badInsideZip.file('classes.dex', 'dex');
    badInsideZip.file('assets/bot-runtime/entry.mjs', 'export {};');
    badInsideZip.file(
      'assets/bot-runtime/node_modules/protococktail/data/binary.json',
      JSON.stringify({ extra: syntheticOther })
    );
    const badInsideApk = path.join(tmpDir, 'bad-inside.apk');
    fs.writeFileSync(badInsideApk, await badInsideZip.generateAsync({ type: 'nodebuffer' }));
    const badInsideRes = await validateApkFile(badInsideApk);
    assert.equal(badInsideRes.ok, false);
    assert.ok(badInsideRes.errors.some((e) => e.includes('binary.json')));

    // 3. Even the pinned token relocated into another file -> FAIL
    const relocatedZip = new JSZip();
    relocatedZip.file('AndroidManifest.xml', '<manifest/>');
    relocatedZip.file('classes.dex', 'dex');
    relocatedZip.file('assets/bot-runtime/entry.mjs', `const x = "${token}";`);
    const relocatedApk = path.join(tmpDir, 'relocated.apk');
    fs.writeFileSync(relocatedApk, await relocatedZip.generateAsync({ type: 'nodebuffer' }));
    const relocatedRes = await validateApkFile(relocatedApk);
    assert.equal(relocatedRes.ok, false);
    assert.ok(relocatedRes.errors.some((e) => e.includes('entry.mjs')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Studio Inbox media API: supports Range streaming and neutralizes active web MIME types', async () => {
  const dataDir = makeTempDir('wa-agent-media-sec-');
  const { app, manager } = await createApp({
    dataDir,
    skipFrontend: true,
    previewProxyMode: false,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const account = manager.db.createAccount({ label: 'MediaSecTest', id: 'media-sec-1' });
    const mediaDir = resolveSafeSubpath(dataDir, 'accounts', account.id, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });

    const videoBytes = Buffer.from('0123456789ABCDEF');
    fs.writeFileSync(path.join(mediaDir, 'clip.mp4'), videoBytes);
    const mediaVideoId = 'media-vid-1';
    manager.db.upsertMessage({
      id: 'msg-vid-1',
      accountId: account.id,
      chatId: '6281234567890@s.whatsapp.net',
      chatType: 'PRIVATE',
      displayName: 'Tester',
      waMessageId: 'WA-VID-1',
      senderJid: '6281234567890@s.whatsapp.net',
      senderName: 'Tester',
      fromMe: false,
      isGroup: false,
      kind: 'VIDEO',
      text: 'sample video',
      timestampMs: Date.now(),
      media: {
        id: mediaVideoId,
        kind: 'VIDEO',
        mimeType: 'video/mp4',
        fileName: 'clip.mp4',
        sizeBytes: videoBytes.length,
        localPath: 'clip.mp4',
        available: true,
        createdAt: Date.now(),
      },
    });

    const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    fs.writeFileSync(path.join(mediaDir, 'vector.svg'), svgBytes);
    const mediaSvgId = 'media-svg-1';
    manager.db.upsertMessage({
      id: 'msg-svg-1',
      accountId: account.id,
      chatId: '6281234567890@s.whatsapp.net',
      chatType: 'PRIVATE',
      displayName: 'Tester',
      waMessageId: 'WA-SVG-1',
      senderJid: '6281234567890@s.whatsapp.net',
      senderName: 'Tester',
      fromMe: false,
      isGroup: false,
      kind: 'DOCUMENT',
      text: '',
      timestampMs: Date.now() + 1,
      media: {
        id: mediaSvgId,
        kind: 'DOCUMENT',
        mimeType: 'image/svg+xml',
        fileName: 'vector.svg',
        sizeBytes: svgBytes.length,
        localPath: 'vector.svg',
        available: true,
        createdAt: Date.now() + 1,
      },
    });

    const rangeRes = await fetch(`${baseUrl}/api/accounts/${account.id}/media/${mediaVideoId}`, {
      headers: { Range: 'bytes=0-3' },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(rangeRes.headers.get('content-disposition'), 'inline; filename="clip.mp4"');
    assert.equal(await rangeRes.text(), '0123');

    const svgRes = await fetch(`${baseUrl}/api/accounts/${account.id}/media/${mediaSvgId}`);
    assert.equal(svgRes.status, 200);
    assert.equal(svgRes.headers.get('content-type'), 'application/octet-stream');
    assert.equal(svgRes.headers.get('content-disposition'), 'attachment; filename="vector.svg"');
    assert.equal(svgRes.headers.get('x-content-type-options'), 'nosniff');
  } finally {
    await manager.shutdownAll().catch(() => undefined);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('resolveMediaSourceType: classifies Facebook and X/Twitter URLs explicitly', () => {
  const fbWatch = resolveMediaSourceType('https://www.facebook.com/watch/?v=123456789');
  assert.equal(fbWatch.platform, 'facebook');
  assert.equal(fbWatch.type, 'VIDEO');

  const fbShort = resolveMediaSourceType('https://fb.watch/abcXYZ123/');
  assert.equal(fbShort.platform, 'facebook');
  assert.equal(fbShort.type, 'VIDEO');

  const xPost = resolveMediaSourceType('https://x.com/user/status/1234567890');
  assert.equal(xPost.platform, 'twitter');

  const twitterPost = resolveMediaSourceType('https://twitter.com/user/status/1234567890');
  assert.equal(twitterPost.platform, 'twitter');
});

test('Privacy invariant: runtime source contains zero sock.readMessages or sendReceipt(s) invocations', () => {
  const roots = ['bot-core', 'src', 'server.ts'];
  const forbidden = /\b(sock\.readMessages|sendReceipts?)\s*\(/;
  const walk = (target: string, out: string[]) => {
    const abs = path.resolve(process.cwd(), target);
    const st = fs.statSync(abs);
    if (st.isFile()) {
      if (/\.(ts|tsx|js|mjs)$/.test(abs)) out.push(abs);
      return;
    }
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      if (entry.name === 'tests' || entry.name === 'node_modules') continue;
      walk(path.join(target, entry.name), out);
    }
  };
  const files: string[] = [];
  for (const r of roots) walk(r, files);
  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8');
    // Strip block/line comments and single/double-quoted prose strings before scanning for calls
    const codeOnly = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
      .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, '""');
    assert.doesNotMatch(
      codeOnly,
      forbidden,
      `Forbidden read-receipt invocation detected in ${path.relative(process.cwd(), file)}`
    );
  }
});
