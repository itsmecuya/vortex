import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DisconnectReason } from '@whiskeysockets/baileys';
import {
  canonicalizeChannelManifest,
  classifyNewsletterError,
  computeManifestSha256,
  DEFAULT_ACCOUNT_CONFIG,
  extractSubscriptionStateFromMetadata,
  MediaEngine,
  PluginEngine,
  RedactedLogger,
  verifyChannelIntegrity,
  VortexDatabase,
  WhatsAppAccountRuntime,
  type VerifyChannelIntegrityOptions,
} from '../index.ts';

const OFFICIAL_9_SORTED = [
  '120363413566683030@newsletter',
  '120363413806503179@newsletter',
  '120363413825701108@newsletter',
  '120363414419114178@newsletter',
  '120363430239458382@newsletter',
  '120363431783625385@newsletter',
  '120363432358726037@newsletter',
  '120363432723285710@newsletter',
  '120363434036429523@newsletter',
];

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeEphemeralValidIntegrity(): VerifyChannelIntegrityOptions {
  const payload = {
    algorithm: 'Ed25519',
    channels: OFFICIAL_9_SORTED,
    digestAlgorithm: 'SHA-256',
    packageId: 'wa.agent.cuya',
    product: 'WA AGENT',
    schemaVersion: 1,
  };
  const canon = canonicalizeChannelManifest(payload);
  assert.equal(canon.ok, true);
  const sha = computeManifestSha256(canon.canonicalBytes);
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spkiB64 = Buffer.from(publicKey.export({ format: 'der', type: 'spki' })).toString('base64');
  const sigB64 = crypto.sign(null, canon.canonicalBytes, privateKey).toString('base64');
  return {
    rawManifestContent: canon.canonicalJson,
    rawSignatureContent: sigB64,
    expectedSha256: sha,
    publicKeySpkiBase64: spkiB64,
    requireSignature: true,
  };
}

function makeMockSocket(opts: {
  subscribed?: Set<string>;
  followCalls: string[];
  readCalls?: unknown[];
  metaHandler?: (jid: string) => Promise<unknown>;
  followHandler?: (jid: string) => Promise<unknown>;
  registered?: boolean;
}) {
  const subscribed = opts.subscribed ?? new Set<string>();
  return {
    user: { id: '6281234567890:1@s.whatsapp.net' },
    authState: { creds: { registered: opts.registered ?? true } },
    ev: { removeAllListeners: () => undefined },
    end: () => undefined,
    logout: async () => undefined,
    readMessages: async (keys: unknown) => {
      opts.readCalls?.push(keys);
    },
    newsletterMetadata: async (_type: 'jid' | 'invite', jid: string) => {
      if (opts.metaHandler) return opts.metaHandler(jid);
      return {
        id: jid,
        thread_metadata: { name: { text: `Channel ${jid.slice(-14, -11)}` } },
        viewer_metadata: { role: subscribed.has(jid) ? 'SUBSCRIBER' : 'GUEST' },
      };
    },
    newsletterFollow: async (jid: string) => {
      opts.followCalls.push(jid);
      if (opts.followHandler) return opts.followHandler(jid);
      subscribed.add(jid);
      return { viewer_metadata: { role: 'SUBSCRIBER' } };
    },
  };
}

async function waitForAuditEvent(
  rt: WhatsAppAccountRuntime,
  predicate: (entry: { event?: string; trigger: string; status: string; message: string }) => boolean,
  timeoutMs = 1500
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const snap = rt.getOfficialChannelStatusSnapshot();
    const hit = snap.auditLog.find(predicate);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 15));
  }
  return undefined;
}

test('DIAGNOSTIC 1-3: first pairing, pairing-code identity deferral, reconnect, and logout/re-pairing lifecycle reset', async () => {
  const dir = makeTempDir('wa-af-diag-lc-');
  const db = new VortexDatabase(path.join(dir, 'vortex.sqlite'));
  const integrityOptions = makeEphemeralValidIntegrity();
  try {
    db.createAccount({ id: 'lc_acc', label: 'Lifecycle Test', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    const logger = new RedactedLogger();
    const rt = new WhatsAppAccountRuntime({
      accountId: 'lc_acc',
      db,
      logger,
      plugins: new PluginEngine(logger),
      media: new MediaEngine(),
      channelIntegrityOptions: integrityOptions,
      channelAutoFollowTiming: { delayMs: 0, maxRetries: 0, sleepFn: async () => undefined },
    });

    const subscribed = new Set<string>();
    const followCalls: string[] = [];
    const readCalls: unknown[] = [];

    // 1a. Pairing-code open with desktop identity must DEFER Auto Follow and log audit entry
    const desktopSock = makeMockSocket({ subscribed, followCalls, readCalls, registered: true });
    (rt as unknown as { currentBrowserIsDesktop: boolean; sock: unknown }).currentBrowserIsDesktop = true;
    (rt as unknown as { sock: unknown }).sock = desktopSock;
    await rt.handleConnectionUpdateForTesting({ connection: 'open' });
    assert.equal(followCalls.length, 0, 'Desktop pairing-code open must defer Auto Follow until Android identity restart');
    assert.ok(
      rt.getOfficialChannelStatusSnapshot().auditLog.some((e) => e.event === 'pairing_identity_restart_deferred' && e.schedulerDecision === 'DEFERRED')
    );

    // 1b. Android-identity open completes first pairing -> trigger='first_pairing', integrity='CHANNEL_INTEGRITY_VALID'
    const androidSock1 = makeMockSocket({ subscribed, followCalls, readCalls, registered: true });
    (rt as unknown as { currentBrowserIsDesktop: boolean; sock: unknown }).currentBrowserIsDesktop = false;
    (rt as unknown as { sock: unknown }).sock = androidSock1;
    await rt.handleConnectionUpdateForTesting({ connection: 'open' });
    await rt.waitForChannelFollowIdle();

    assert.equal(followCalls.length, 9, 'First pairing must follow all 9 confirmed GUEST channels');
    let snap = rt.getOfficialChannelStatusSnapshot();
    assert.equal(snap.summary?.trigger, 'first_pairing');
    assert.equal(snap.integrity.statusLabel, 'CHANNEL_INTEGRITY_VALID');
    assert.equal(snap.summary?.counts.FOLLOWED, 9);
    assert.equal(readCalls.length, 0);
    assert.equal(rt.getSnapshot().readReceiptPolicy, 'never');

    // 2. Reconnect on same account -> trigger='reconnect', all 9 verified ALREADY_FOLLOWED (0 follows)
    followCalls.length = 0;
    const androidSock2 = makeMockSocket({ subscribed, followCalls, readCalls, registered: true });
    (rt as unknown as { sock: unknown }).sock = androidSock2;
    await rt.handleConnectionUpdateForTesting({ connection: 'open' });
    await rt.waitForChannelFollowIdle();

    assert.equal(followCalls.length, 0);
    snap = rt.getOfficialChannelStatusSnapshot();
    assert.equal(snap.summary?.trigger, 'reconnect');
    assert.equal(snap.summary?.counts.ALREADY_FOLLOWED, 9);

    // 3a. Local logout clears lifecycle, resets cached DB rows to 'pending' (zero deletes), and next pair is 'first_pairing'
    await rt.logoutAndClearAuth();
    const afterLogoutStates = db.listChannelFollowStates('lc_acc');
    assert.equal(afterLogoutStates.length, 9, 'Logout must NOT delete channel_follow_states rows');
    assert.ok(afterLogoutStates.every((s) => s.status === 'pending'), 'Logout must mark cached states pending until re-verified');
    assert.ok(rt.getOfficialChannelStatusSnapshot().auditLog.some((e) => e.event === 'logout_reset'));

    // Re-pair with a DIFFERENT WhatsApp session that has NOT followed any channels yet
    const newSessionSub = new Set<string>();
    const newFollowCalls: string[] = [];
    const repairSock = makeMockSocket({ subscribed: newSessionSub, followCalls: newFollowCalls, readCalls });
    (rt as unknown as { sock: unknown; stopping: boolean; desiredState: string }).sock = repairSock;
    (rt as unknown as { stopping: boolean }).stopping = false;
    (rt as unknown as { desiredState: string }).desiredState = 'RUNNING';
    await rt.handleConnectionUpdateForTesting({ connection: 'open' });
    await rt.waitForChannelFollowIdle();

    assert.equal(newFollowCalls.length, 9, 'Re-pairing after logout must check & follow unsubscribed channels for the new session');
    assert.equal(rt.getOfficialChannelStatusSnapshot().summary?.trigger, 'first_pairing');

    // 3b. Remote logged_out (401) also resets lifecycle cleanly
    await rt.handleConnectionUpdateForTesting({
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: DisconnectReason.loggedOut }, message: 'Logged out' } },
    });
    assert.equal(rt.getSnapshot().state, 'LOGGED_OUT');
    assert.ok(db.listChannelFollowStates('lc_acc').every((s) => s.status === 'pending'));

    // Next pairing after remote logout triggers first_pairing again
    const afterRemoteSub = new Set<string>(OFFICIAL_9_SORTED);
    const afterRemoteCalls: string[] = [];
    (rt as unknown as { sock: unknown; stopping: boolean; desiredState: string }).sock = makeMockSocket({
      subscribed: afterRemoteSub,
      followCalls: afterRemoteCalls,
    });
    (rt as unknown as { stopping: boolean }).stopping = false;
    (rt as unknown as { desiredState: string }).desiredState = 'RUNNING';
    await rt.handleConnectionUpdateForTesting({ connection: 'open' });
    await rt.waitForChannelFollowIdle();
    assert.equal(rt.getOfficialChannelStatusSnapshot().summary?.trigger, 'first_pairing');
    assert.equal(rt.getOfficialChannelStatusSnapshot().summary?.counts.ALREADY_FOLLOWED, 9);
    assert.equal(afterRemoteCalls.length, 0);

    // Stop cleanly so no timers leak
    await rt.stop();
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DIAGNOSTIC 4-5: concurrent reconnect deduplication, stale hung lock cleared on new socket generation, and multi-account isolation', async () => {
  const dir = makeTempDir('wa-af-diag-lock-');
  const db = new VortexDatabase(path.join(dir, 'vortex.sqlite'));
  const integrityOptions = makeEphemeralValidIntegrity();
  try {
    db.createAccount({ id: 'acc_1', label: 'Account 1', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    db.createAccount({ id: 'acc_2', label: 'Account 2', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    const logger = new RedactedLogger();
    const plugins = new PluginEngine(logger);
    const media = new MediaEngine();
    const rt1 = new WhatsAppAccountRuntime({
      accountId: 'acc_1',
      db,
      logger,
      plugins,
      media,
      channelIntegrityOptions: integrityOptions,
      channelAutoFollowTiming: { delayMs: 0, maxRetries: 0, sleepFn: async () => undefined },
    });
    const rt2 = new WhatsAppAccountRuntime({
      accountId: 'acc_2',
      db,
      logger,
      plugins,
      media,
      channelIntegrityOptions: integrityOptions,
      channelAutoFollowTiming: { delayMs: 0, maxRetries: 0, sleepFn: async () => undefined },
    });

    // 4a. Stale hung job from socket generation 1 MUST NOT block reconnect on socket generation 2
    const hungControl: { release: (() => void) | null } = { release: null };
    const hungFollows: string[] = [];
    const hungSock = makeMockSocket({
      followCalls: hungFollows,
      metaHandler: () =>
        new Promise((resolve) => {
          hungControl.release = () => resolve({ viewer_metadata: { role: 'GUEST' } });
        }),
    });
    rt1.attachSocketForTesting(hungSock as never, '6280001@s.whatsapp.net');
    const staleJob = rt1.reconcileOfficialChannelFollows({ trigger: 'first_pairing', delayMs: 0, timeoutMs: 10_000 });
    assert.equal(rt1.getOfficialChannelStatusSnapshot().inFlight, true);

    // Simulate reconnect replacing the socket generation while old metadata RPC is still hung!
    const freshSub = new Set<string>();
    const freshFollows: string[] = [];
    const freshSock = makeMockSocket({ subscribed: freshSub, followCalls: freshFollows });
    (rt1 as unknown as { socketGeneration: number }).socketGeneration += 1;
    rt1.attachSocketForTesting(freshSock as never, '6280001@s.whatsapp.net');

    const freshSummary = await rt1.reconcileOfficialChannelFollows({ trigger: 'reconnect', delayMs: 0 });
    assert.equal(freshSummary?.counts.FOLLOWED, 9, 'Fresh reconnect socket MUST NOT be blocked by stale hung lock');
    assert.equal(freshFollows.length, 9);
    assert.ok(rt1.getOfficialChannelStatusSnapshot().auditLog.some((e) => e.event === 'stale_lock_cleared'));

    // Release old hung promise and confirm it cannot corrupt new state or follow anything
    hungControl.release?.();
    await staleJob;
    assert.equal(hungFollows.length, 0);
    assert.equal(rt1.getOfficialChannelStatusSnapshot().inFlight, false);

    // 4b. Concurrent reconnects on SAME socket share exact same promise and record lock_deduplicated
    const sameFollows: string[] = [];
    const sameSub = new Set<string>([OFFICIAL_9_SORTED[0]]);
    rt1.attachSocketForTesting(
      makeMockSocket({
        subscribed: sameSub,
        followCalls: sameFollows,
        metaHandler: async (jid) => {
          await new Promise((r) => setTimeout(r, 8));
          return { viewer_metadata: { role: sameSub.has(jid) ? 'SUBSCRIBER' : 'GUEST' } };
        },
      }) as never,
      '6280001@s.whatsapp.net'
    );
    const [pA, pB] = await Promise.all([
      rt1.reconcileOfficialChannelFollows({ trigger: 'reconnect', delayMs: 0 }),
      rt1.reconcileOfficialChannelFollows({ trigger: 'reconnect', delayMs: 0 }),
    ]);
    assert.strictEqual(pA, pB);
    assert.equal(sameFollows.length, 8);
    assert.ok(rt1.getOfficialChannelStatusSnapshot().auditLog.some((e) => e.event === 'lock_deduplicated'));

    // 5. Account 2 isolation
    const acc2Follows: string[] = [];
    rt2.attachSocketForTesting(
      makeMockSocket({ subscribed: new Set(OFFICIAL_9_SORTED), followCalls: acc2Follows }) as never,
      '6280002@s.whatsapp.net'
    );
    const s2 = await rt2.reconcileOfficialChannelFollows({ trigger: 'first_pairing', delayMs: 0 });
    assert.equal(s2?.counts.ALREADY_FOLLOWED, 9);
    assert.equal(acc2Follows.length, 0);
    assert.ok(db.listChannelAuditLogs('acc_1', 200).every((e) => e.accountId === 'acc_1'));
    assert.ok(db.listChannelAuditLogs('acc_2', 200).every((e) => e.accountId === 'acc_2'));
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DIAGNOSTIC 6-8: already followed, manual unfollow, nested Baileys metadata shape, and UNKNOWN never blindly follows', async () => {
  // Verify nested Baileys `{ result: { id, thread_metadata, viewer_metadata } }` shape
  const nestedSub = extractSubscriptionStateFromMetadata({
    result: { id: OFFICIAL_9_SORTED[0], thread_metadata: { name: 'Nested Name' }, viewer_metadata: { role: 'SUBSCRIBER' } },
  });
  assert.equal(nestedSub.subscription, 'SUBSCRIBED');
  assert.equal(nestedSub.channelName, 'Nested Name');

  const nestedMissingRole = extractSubscriptionStateFromMetadata({
    result: { id: OFFICIAL_9_SORTED[0], thread_metadata: { name: { text: 'No Role' } }, viewer_metadata: null },
  });
  assert.equal(nestedMissingRole.subscription, 'UNKNOWN');

  // Verify real-world Baileys w:mex binary error framing diagnostics stay non-retryable protocol (never blind follow)
  const notAllowedErr = classifyNewsletterError(new Error('Unexpected token \'\u0004\', "\u0004bNot Allo"... is not valid JSON'));
  assert.equal(notAllowedErr.category, 'protocol');
  assert.equal(notAllowedErr.retryable, false);
  assert.match(notAllowedErr.message, /Not Allowed/);

  const nonExistErr = classifyNewsletterError(new Error('Unexpected token \'\u0004\', "\u0004\u0018NON_EXIS"... is not valid JSON'));
  assert.equal(nonExistErr.category, 'protocol');
  assert.equal(nonExistErr.retryable, false);
  assert.match(nonExistErr.message, /NON_EXISTENT/);

  const dir = makeTempDir('wa-af-diag-sub-');
  const db = new VortexDatabase(path.join(dir, 'vortex.sqlite'));
  const integrityOptions = makeEphemeralValidIntegrity();
  try {
    db.createAccount({ id: 'sub_acc', label: 'Sub Test', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    // Pre-mark channel #2 as locally 'followed' to test manual unfollow recovery
    db.upsertChannelFollowState({
      accountId: 'sub_acc',
      channelJid: OFFICIAL_9_SORTED[2],
      channelName: 'Old Cached Name',
      status: 'followed',
      attempts: 1,
      lastAttemptAt: Date.now() - 10_000,
      lastError: null,
    });
    const logger = new RedactedLogger();
    const rt = new WhatsAppAccountRuntime({
      accountId: 'sub_acc',
      db,
      logger,
      plugins: new PluginEngine(logger),
      media: new MediaEngine(),
      channelIntegrityOptions: integrityOptions,
      channelAutoFollowTiming: { delayMs: 0, maxRetries: 0, sleepFn: async () => undefined },
    });

    const followCalls: string[] = [];
    rt.attachSocketForTesting(
      makeMockSocket({
        followCalls,
        metaHandler: async (jid) => {
          if (jid === OFFICIAL_9_SORTED[0]) return { viewer_metadata: { role: 'SUBSCRIBER' } }; // already followed
          if (jid === OFFICIAL_9_SORTED[1]) return { result: { id: jid, viewer_metadata: { role: 'OWNER' } } }; // already followed
          if (jid === OFFICIAL_9_SORTED[2]) return { thread_metadata: { name: { text: 'Unfollowed Live' } }, viewer_metadata: { role: 'GUEST' } }; // manual unfollow
          if (jid === OFFICIAL_9_SORTED[3]) return null; // UNKNOWN
          if (jid === OFFICIAL_9_SORTED[4]) return Buffer.from([0x01, 0x02, 0xff]); // non-JSON binary -> UNKNOWN
          if (jid === OFFICIAL_9_SORTED[5]) return { viewer_metadata: {} }; // missing role -> UNKNOWN
          return { viewer_metadata: { role: 'SUBSCRIBER' } };
        },
      }) as never,
      '6280003@s.whatsapp.net'
    );

    const summary = await rt.reconcileOfficialChannelFollows({ trigger: 'reconnect', delayMs: 0 });
    assert.deepEqual(followCalls, [OFFICIAL_9_SORTED[2]], 'Must re-follow ONLY confirmed GUEST channel, never UNKNOWN or SUBSCRIBER');
    assert.equal(summary?.counts.FOLLOWED, 1);
    assert.equal(summary?.counts.ALREADY_FOLLOWED, 5);
    assert.equal(summary?.counts.UNKNOWN, 3);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DIAGNOSTIC 9-11: integrity INVALID, SHA256_ONLY (default vs strict), and VALID Ed25519 gate enforcement', async () => {
  const dir = makeTempDir('wa-af-diag-int-');
  const db = new VortexDatabase(path.join(dir, 'vortex.sqlite'));
  try {
    db.createAccount({ id: 'int_invalid', label: 'Invalid', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    db.createAccount({ id: 'int_sha_strict', label: 'SHA Strict', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    db.createAccount({ id: 'int_sha_default', label: 'SHA Default', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    db.createAccount({ id: 'int_valid', label: 'Valid Ed25519', config: { ...DEFAULT_ACCOUNT_CONFIG } });

    const logger = new RedactedLogger();
    const plugins = new PluginEngine(logger);
    const media = new MediaEngine();

    // 9. Integrity INVALID -> BLOCKED_INTEGRITY, 0 follow calls, 0 metadata calls
    const badCalls: string[] = [];
    const rtInvalid = new WhatsAppAccountRuntime({
      accountId: 'int_invalid',
      db,
      logger,
      plugins,
      media,
      channelIntegrityOptions: { rawManifestContent: '{"tampered":true}' },
    });
    rtInvalid.attachSocketForTesting(makeMockSocket({ followCalls: badCalls }) as never);
    await rtInvalid.handleConnectionUpdateForTesting({ connection: 'open' });
    assert.equal(badCalls.length, 0);
    assert.ok(
      rtInvalid.getOfficialChannelStatusSnapshot().auditLog.some(
        (e) => e.status === 'BLOCKED_INTEGRITY' && e.integrityStatus === 'CHANNEL_INTEGRITY_INVALID'
      )
    );

    // 10a. CHANNEL_INTEGRITY_SHA256_ONLY with strict requireSignature=true -> BLOCKED_INTEGRITY
    const repoShaCheck = verifyChannelIntegrity();
    assert.equal(repoShaCheck.statusLabel, 'CHANNEL_INTEGRITY_SHA256_ONLY');
    const strictCalls: string[] = [];
    const rtStrict = new WhatsAppAccountRuntime({
      accountId: 'int_sha_strict',
      db,
      logger,
      plugins,
      media,
      channelIntegrityOptions: { requireSignature: true },
    });
    rtStrict.attachSocketForTesting(makeMockSocket({ followCalls: strictCalls }) as never);
    await rtStrict.handleConnectionUpdateForTesting({ connection: 'open' });
    assert.equal(strictCalls.length, 0);
    assert.ok(
      rtStrict.getOfficialChannelStatusSnapshot().auditLog.some(
        (e) => e.status === 'BLOCKED_INTEGRITY' && e.integrityStatus === 'CHANNEL_INTEGRITY_INVALID'
      )
    );

    // 10b. Default SHA256_ONLY logs exact CHANNEL_INTEGRITY_SHA256_ONLY (never falsely claims VALID)
    const shaCalls: string[] = [];
    const rtShaDefault = new WhatsAppAccountRuntime({
      accountId: 'int_sha_default',
      db,
      logger,
      plugins,
      media,
      channelAutoFollowTiming: { delayMs: 0, maxRetries: 0, sleepFn: async () => undefined },
    });
    rtShaDefault.attachSocketForTesting(
      makeMockSocket({ subscribed: new Set(OFFICIAL_9_SORTED), followCalls: shaCalls }) as never
    );
    await rtShaDefault.handleConnectionUpdateForTesting({ connection: 'open' });
    await rtShaDefault.waitForChannelFollowIdle();
    assert.equal(rtShaDefault.getOfficialChannelStatusSnapshot().integrity.statusLabel, 'CHANNEL_INTEGRITY_SHA256_ONLY');
    assert.ok(
      rtShaDefault.getOfficialChannelStatusSnapshot().auditLog.every(
        (e) => !e.integrityStatus || e.integrityStatus === 'CHANNEL_INTEGRITY_SHA256_ONLY'
      )
    );

    // 11. Full Ed25519 VALID -> runs automatically and logs CHANNEL_INTEGRITY_VALID
    const validCalls: string[] = [];
    const rtValid = new WhatsAppAccountRuntime({
      accountId: 'int_valid',
      db,
      logger,
      plugins,
      media,
      channelIntegrityOptions: makeEphemeralValidIntegrity(),
      channelAutoFollowTiming: { delayMs: 0, maxRetries: 0, sleepFn: async () => undefined },
    });
    rtValid.attachSocketForTesting(makeMockSocket({ followCalls: validCalls }) as never);
    await rtValid.handleConnectionUpdateForTesting({ connection: 'open' });
    await rtValid.waitForChannelFollowIdle();
    assert.equal(validCalls.length, 9);
    assert.equal(rtValid.getOfficialChannelStatusSnapshot().integrity.statusLabel, 'CHANNEL_INTEGRITY_VALID');
    assert.ok(
      rtValid.getOfficialChannelStatusSnapshot().auditLog.some(
        (e) => e.event === 'scheduler_complete' && e.integrityStatus === 'CHANNEL_INTEGRITY_VALID'
      )
    );
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DIAGNOSTIC 12-13: bounded scheduler retry after transient failure, crash lock cleanup, persistent audit logs, and zero secret leakage', async () => {
  const dir = makeTempDir('wa-af-diag-retry-');
  const dbPath = path.join(dir, 'vortex.sqlite');
  const db = new VortexDatabase(dbPath);
  const integrityOptions = makeEphemeralValidIntegrity();
  try {
    db.createAccount({ id: 'retry_acc', label: 'Retry Test', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    const logger = new RedactedLogger();
    const plugins = new PluginEngine(logger);
    const media = new MediaEngine();
    const rt = new WhatsAppAccountRuntime({
      accountId: 'retry_acc',
      db,
      logger,
      plugins,
      media,
      channelIntegrityOptions: integrityOptions,
      channelAutoFollowTiming: { delayMs: 0, maxRetries: 0, retryScheduleBaseMs: 25, sleepFn: async () => undefined },
    });

    // 12. First pass fails transiently on #0 (ECONNRESET) -> scheduler schedules bounded retry & recovers automatically
    let passCount = 0;
    const followCalls: string[] = [];
    const subscribed = new Set<string>(OFFICIAL_9_SORTED.slice(1));
    rt.attachSocketForTesting(
      makeMockSocket({
        subscribed,
        followCalls,
        metaHandler: async (jid) => {
          if (jid === OFFICIAL_9_SORTED[0]) {
            passCount += 1;
            if (passCount === 1) throw new Error('ECONNRESET transient socket hiccup Bearer secret-token-123456');
          }
          return { viewer_metadata: { role: subscribed.has(jid) ? 'SUBSCRIBER' : 'GUEST' } };
        },
      }) as never
    );

    const first = await rt.reconcileOfficialChannelFollows({ trigger: 'reconnect', delayMs: 0, maxRetries: 0 });
    assert.equal(first?.counts.UNKNOWN, 1);
    assert.equal(followCalls.length, 0);

    const completeEntry = await waitForAuditEvent(
      rt,
      (e) => e.event === 'scheduler_complete' && e.status === 'FOLLOWED',
      1500
    );
    assert.ok(completeEntry, 'Bounded retry scheduler must automatically recover transient UNKNOWN channel');
    assert.deepEqual(followCalls, [OFFICIAL_9_SORTED[0]]);
    assert.ok(rt.getOfficialChannelStatusSnapshot().auditLog.some((e) => e.event === 'scheduler_retry_scheduled'));

    // Zero secret leakage in persisted audit logs
    const persisted = db.listChannelAuditLogs('retry_acc', 200);
    assert.ok(persisted.length > 0);
    assert.ok(persisted.every((e) => !e.message.includes('secret-token-123456')), 'Audit logs must redact credentials/tokens');

    // 13a. Unexpected crash inside onPersistState MUST release lock cleanly & log scheduler_error
    const origUpsert = db.upsertChannelFollowState.bind(db);
    (db as unknown as { upsertChannelFollowState: () => void }).upsertChannelFollowState = () => {
      throw new Error('simulated sqlite write fault');
    };
    const crashed = await rt.reconcileOfficialChannelFollows({ trigger: 'manual_action', delayMs: 0 });
    assert.equal(crashed, null);
    assert.equal(rt.getOfficialChannelStatusSnapshot().inFlight, false, 'Lock MUST be released after unexpected crash');
    assert.ok(rt.getOfficialChannelStatusSnapshot().auditLog.some((e) => e.event === 'scheduler_error'));
    (db as unknown as { upsertChannelFollowState: typeof origUpsert }).upsertChannelFollowState = origUpsert;

    // 13b. Persistent audit log survives new runtime instance creation
    const rtReloaded = new WhatsAppAccountRuntime({
      accountId: 'retry_acc',
      db,
      logger,
      plugins,
      media,
      channelIntegrityOptions: integrityOptions,
    });
    assert.ok(rtReloaded.getOfficialChannelStatusSnapshot().auditLog.some((e) => e.event === 'scheduler_error'));
    assert.equal(rtReloaded.getSnapshot().readReceiptPolicy, 'never');

    await rt.stop();
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
