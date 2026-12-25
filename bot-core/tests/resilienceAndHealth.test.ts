import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DisconnectReason, type WASocket } from '@whiskeysockets/baileys';
import {
  buildAllVortexPlugins,
  classifyDisconnectReason,
  computeReconnectDelayMs,
  MediaEngine,
  PluginEngine,
  RedactedLogger,
  runDependencyHealthCheck,
  VortexDatabase,
  WhatsAppAccountRuntime,
} from '../index.ts';

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vortex-resilience-'));
  const db = new VortexDatabase(dir);
  const logger = new RedactedLogger(100);
  const media = new MediaEngine();
  const plugins = new PluginEngine(logger);
  plugins.registerAll(buildAllVortexPlugins({ db, media }));
  return {
    dir,
    db,
    logger,
    media,
    plugins,
    cleanup() {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeFakeSocket(overrides?: Partial<Record<string, unknown>>): WASocket {
  return {
    user: { id: '628000111222@s.whatsapp.net' },
    authState: { creds: { registered: true } },
    ev: {
      on() {
        return undefined;
      },
      removeAllListeners() {
        return undefined;
      },
    },
    end() {
      return undefined;
    },
    logout: async () => undefined,
    sendPresenceUpdate: async () => undefined,
    ...overrides,
  } as unknown as WASocket;
}

test('R01: classifyDisconnectReason maps every Baileys disconnect code accurately', () => {
  assert.equal(classifyDisconnectReason(DisconnectReason.loggedOut).category, 'logged_out');
  assert.equal(classifyDisconnectReason(DisconnectReason.badSession).category, 'auth_invalid');
  assert.equal(classifyDisconnectReason(DisconnectReason.forbidden).category, 'auth_invalid');
  assert.equal(classifyDisconnectReason(DisconnectReason.multideviceMismatch).category, 'auth_invalid');
  assert.equal(classifyDisconnectReason(DisconnectReason.connectionReplaced).category, 'connection_replaced');
  assert.equal(classifyDisconnectReason(DisconnectReason.restartRequired).category, 'restart_required');
  assert.equal(classifyDisconnectReason(DisconnectReason.connectionClosed).category, 'transient');
  assert.equal(classifyDisconnectReason(DisconnectReason.connectionLost).category, 'transient');
  assert.equal(classifyDisconnectReason(DisconnectReason.timedOut).category, 'transient');
  assert.equal(classifyDisconnectReason(DisconnectReason.unavailableService).category, 'transient');
  assert.equal(classifyDisconnectReason(undefined, 'ECONNRESET socket hang up').category, 'transient');
});

test('R02: computeReconnectDelayMs uses exponential backoff with bounded jitter and cap (never stops retrying)', () => {
  const low0 = computeReconnectDelayMs(0, 2000, 60000, () => 0);
  const high0 = computeReconnectDelayMs(0, 2000, 60000, () => 1);
  assert.equal(low0, 1500);
  assert.equal(high0, 2500);

  const attempt3Mid = computeReconnectDelayMs(3, 2000, 60000, () => 0.5);
  assert.equal(attempt3Mid, 16000);

  // Even after 50 consecutive transient failures, backoff stays capped at maxMs
  const capped = computeReconnectDelayMs(50, 2000, 60000, () => 0.9);
  assert.ok(capped <= 60000 && capped >= 45000);
});

test('R03: LOGGED_OUT, AUTH_INVALID, and connectionReplaced stop auto-reconnect with accurate session health', async () => {
  const env = makeTempEnv();
  try {
    env.db.createAccount({ id: 'acc-logout', label: 'Logout Test' });
    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-logout',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
    });

    // LOGGED_OUT
    rt.attachSocketForTesting(makeFakeSocket(), '628000@s.whatsapp.net');
    await rt.handleConnectionUpdateForTesting({
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: DisconnectReason.loggedOut }, message: 'Logged out' } },
    });
    let snap = rt.getSnapshot();
    assert.equal(snap.state, 'LOGGED_OUT');
    assert.equal(snap.sessionHealth, 'unlinked');
    assert.equal(snap.nextReconnectAt, null);

    // AUTH_INVALID (badSession)
    rt.attachSocketForTesting(makeFakeSocket(), '628000@s.whatsapp.net');
    await rt.handleConnectionUpdateForTesting({
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: DisconnectReason.badSession }, message: 'Corrupt session' } },
    });
    snap = rt.getSnapshot();
    assert.equal(snap.state, 'AUTH_INVALID');
    assert.equal(snap.sessionHealth, 'auth_invalid');
    assert.equal(snap.nextReconnectAt, null);

    // RECOVERY_REQUIRED (connectionReplaced)
    rt.attachSocketForTesting(makeFakeSocket(), '628000@s.whatsapp.net');
    await rt.handleConnectionUpdateForTesting({
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: DisconnectReason.connectionReplaced }, message: 'Replaced' } },
    });
    snap = rt.getSnapshot();
    assert.equal(snap.state, 'RECOVERY_REQUIRED');
    assert.equal(snap.sessionHealth, 'recovery_required');
    assert.equal(snap.nextReconnectAt, null);
    assert.equal(snap.reconnectHistory.length, 3);

    await rt.stop();
  } finally {
    env.cleanup();
  }
});

test('R04: restartRequired reconnects cleanly without incrementing crash-loop guard', async () => {
  const env = makeTempEnv();
  try {
    env.db.createAccount({ id: 'acc-restart', label: 'Restart Test' });
    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-restart',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
    });

    for (let i = 0; i < 6; i++) {
      rt.attachSocketForTesting(makeFakeSocket(), '628000@s.whatsapp.net');
      await rt.handleConnectionUpdateForTesting({
        connection: 'close',
        lastDisconnect: { error: { output: { statusCode: DisconnectReason.restartRequired }, message: 'Restart req' } },
      });
    }
    const snap = rt.getSnapshot();
    assert.equal(snap.state, 'RECONNECTING');
    assert.equal(snap.crashLoopLocked, false);
    assert.equal(snap.lastDisconnectCategory, 'restart_required');
    await rt.stop();
  } finally {
    env.cleanup();
  }
});

test('R05: rapid transient crash loop enters CRASH_LOCKED with scheduled cooldown (not permanent lockout)', async () => {
  const env = makeTempEnv();
  try {
    env.db.createAccount({ id: 'acc-crash', label: 'Crash Loop Test' });
    const rt = new WhatsAppAccountRuntime({
      accountId: 'acc-crash',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
    });

    for (let i = 0; i < 5; i++) {
      rt.attachSocketForTesting(makeFakeSocket(), '628000@s.whatsapp.net');
      await rt.handleConnectionUpdateForTesting({
        connection: 'close',
        lastDisconnect: { error: { output: { statusCode: DisconnectReason.connectionLost }, message: 'Network drop' } },
      });
    }
    const locked = rt.getSnapshot();
    assert.equal(locked.state, 'CRASH_LOCKED');
    assert.equal(locked.crashLoopLocked, true);
    assert.ok(locked.crashCooldownUntil && locked.crashCooldownUntil > Date.now());
    assert.equal(locked.reconnectHistory[0]?.action, 'crash_locked');
    await rt.stop();
  } finally {
    env.cleanup();
  }
});

test('R06: multi-account isolation & honest testConnection reporting', async () => {
  const env = makeTempEnv();
  try {
    env.db.createAccount({ id: 'acc-a', label: 'Account A' });
    env.db.createAccount({ id: 'acc-b', label: 'Account B' });
    const rtA = new WhatsAppAccountRuntime({
      accountId: 'acc-a',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
    });
    const rtB = new WhatsAppAccountRuntime({
      accountId: 'acc-b',
      db: env.db,
      logger: env.logger,
      plugins: env.plugins,
      media: env.media,
    });

    rtA.attachSocketForTesting(makeFakeSocket(), '628111@s.whatsapp.net');
    rtB.attachSocketForTesting(makeFakeSocket(), '628222@s.whatsapp.net');

    // Account A hits AUTH_INVALID — Account B must remain CONNECTED and healthy
    await rtA.handleConnectionUpdateForTesting({
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: DisconnectReason.forbidden }, message: 'Forbidden' } },
    });

    assert.equal(rtA.getSnapshot().state, 'AUTH_INVALID');
    assert.equal(rtB.getSnapshot().state, 'CONNECTED');

    const testA = await rtA.testConnection();
    assert.equal(testA.liveWhatsAppConnected, false);
    assert.equal(testA.ok, false);

    const testB = await rtB.testConnection();
    assert.equal(testB.liveWhatsAppConnected, true);
    assert.equal(testB.ok, true);

    await rtA.stop();
    await rtB.stop();
  } finally {
    env.cleanup();
  }
});

test('R07: dependencyHealth probes real host binaries, Node, SQLite, Baileys, and marks unverified targets honestly', async () => {
  const media = new MediaEngine();
  const report = await runDependencyHealthCheck(media);
  assert.ok(report.host.nodeVersion.startsWith('v'));
  assert.ok(report.items.length >= 9);

  const node = report.items.find((i) => i.id === 'node');
  const sqlite = report.items.find((i) => i.id === 'sqlite');
  const baileys = report.items.find((i) => i.id === 'baileys');
  assert.equal(node?.status, 'ok');
  assert.equal(sqlite?.status, 'ok');
  assert.equal(baileys?.status, 'ok');

  const arm64 = report.platformMatrix.find((r) => r.target.includes('Termux'));
  const windows = report.platformMatrix.find((r) => r.target.includes('Windows'));
  assert.equal(arm64?.verificationStatus, process.arch === 'arm64' ? 'VERIFIED' : 'DOCUMENTED_UNVERIFIED');
  assert.equal(windows?.verificationStatus, process.platform === 'win32' ? 'VERIFIED' : 'DOCUMENTED_UNVERIFIED');
});

test('R08: corrupt media buffer fails cleanly without throwing unhandled crash', async () => {
  const media = new MediaEngine();
  const caps = media.getCapabilities();
  if (!caps.ffmpeg) return;
  const corrupt = Buffer.from('not-a-valid-image-or-video-stream');
  await assert.rejects(
    async () => {
      await media.toStickerWebP(corrupt, {
        inputExt: 'jpg',
        isAnimated: false,
        cropSquare: false,
        packName: 'Test',
        authorName: 'Test',
      });
    },
    (err: unknown) => err instanceof Error && !(err instanceof TypeError) && err.message.length > 0
  );
});

test('R09: database group policies & reminders isolate per account', () => {
  const env = makeTempEnv();
  try {
    env.db.createAccount({ id: 'iso-1', label: 'Iso 1' });
    env.db.createAccount({ id: 'iso-2', label: 'Iso 2' });

    env.db.updateGroupPolicy('iso-1', '120363111111@g.us', { antilink: true, antifakePrefixes: ['91'] });
    assert.equal(env.db.listGroupPolicies('iso-1').length, 1);
    assert.equal(env.db.listGroupPolicies('iso-2').length, 0);

    env.db.addReminder({
      id: 'rem-iso-1',
      accountId: 'iso-1',
      chatId: '628111@s.whatsapp.net',
      senderJid: 'owner@local',
      message: 'Test reminder',
      dueAt: Date.now() + 60_000,
      createdAt: Date.now(),
    });
    assert.equal(env.db.listPendingReminders('iso-1').length, 1);
    assert.equal(env.db.listPendingReminders('iso-2').length, 0);
    assert.equal(env.db.deleteReminder('iso-2', 'rem-iso-1'), false);
    assert.equal(env.db.deleteReminder('iso-1', 'rem-iso-1'), true);
  } finally {
    env.cleanup();
  }
});
