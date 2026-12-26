import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  canonicalizeChannelManifest,
  computeManifestSha256,
  DEFAULT_ACCOUNT_CONFIG,
  MediaEngine,
  parseNewsletterProtocolResponse,
  PluginEngine,
  RedactedLogger,
  runOfficialChannelAutoFollow,
  verifyChannelIntegrity,
  VortexDatabase,
  WhatsAppAccountRuntime,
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

function makeManifestObj(channels: string[] = OFFICIAL_9_SORTED) {
  return {
    algorithm: 'Ed25519',
    channels,
    digestAlgorithm: 'SHA-256',
    packageId: 'wa.agent.cuya',
    product: 'WA AGENT',
    schemaVersion: 1,
  };
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeEphemeralEd25519Pair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  return {
    publicKeySpkiBase64: Buffer.from(spkiDer).toString('base64'),
    sign: (bytes: Buffer) => crypto.sign(null, bytes, privateKey).toString('base64'),
  };
}

test('CRYPTO: valid repo manifest, SHA-256 pin match, and honest Ed25519 unprovisioned state', () => {
  const result = verifyChannelIntegrity();
  assert.equal(result.ok, true);
  assert.equal(result.code, 'OK');
  assert.equal(result.sha256Match, true);
  assert.equal(result.channelCount, 9);
  assert.deepEqual(result.channels, OFFICIAL_9_SORTED);
  assert.equal(result.signatureStatus, 'NOT_PROVISIONED');
  assert.equal(result.ed25519Active, false);
  assert.equal(result.protectionLevel, 'SHA256_PINNED_AWAITING_ED25519');

  // Strict mode MUST fail closed until real offline Ed25519 signing key is provisioned
  const strict = verifyChannelIntegrity({ requireSignature: true });
  assert.equal(strict.ok, false);
  assert.equal(strict.code, 'CHANNEL_INTEGRITY_INVALID');
  assert.equal(strict.signatureStatus, 'NOT_PROVISIONED');
});

test('CRYPTO: canonical ordering independence and real ephemeral Ed25519 sign/verify lifecycle', () => {
  const reversed = [...OFFICIAL_9_SORTED].reverse();
  const c1 = canonicalizeChannelManifest(makeManifestObj(OFFICIAL_9_SORTED));
  const c2 = canonicalizeChannelManifest({
    schemaVersion: 1,
    product: 'WA AGENT',
    packageId: 'wa.agent.cuya',
    digestAlgorithm: 'SHA-256',
    algorithm: 'Ed25519',
    channels: reversed,
  });
  assert.equal(c1.ok, true);
  assert.equal(c2.ok, true);
  assert.equal(c1.canonicalJson, c2.canonicalJson);
  const sha = computeManifestSha256(c1.canonicalBytes);
  assert.equal(sha, computeManifestSha256(c2.canonicalBytes));

  const pair = makeEphemeralEd25519Pair();
  const sigB64 = pair.sign(c1.canonicalBytes);

  const verified = verifyChannelIntegrity({
    rawManifestContent: JSON.stringify(makeManifestObj(reversed), null, 2),
    rawSignatureContent: sigB64,
    expectedSha256: sha,
    publicKeySpkiBase64: pair.publicKeySpkiBase64,
    requireSignature: true,
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.ed25519Active, true);
  assert.equal(verified.signatureStatus, 'VERIFIED');
  assert.equal(verified.protectionLevel, 'ED25519_AND_SHA256_VERIFIED');
});

test('CRYPTO: rejects altered, added, removed, duplicated IDs, malformed JSON, tampered sig, and wrong public key', () => {
  const baseCanon = canonicalizeChannelManifest(makeManifestObj());
  assert.equal(baseCanon.ok, true);
  const sha = computeManifestSha256(baseCanon.canonicalBytes);
  const pair = makeEphemeralEd25519Pair();
  const otherPair = makeEphemeralEd25519Pair();
  const sigB64 = pair.sign(baseCanon.canonicalBytes);

  // Altered single ID
  const altered = [...OFFICIAL_9_SORTED];
  altered[0] = '120363413566683031@newsletter';
  assert.equal(
    verifyChannelIntegrity({
      rawManifestContent: JSON.stringify(makeManifestObj(altered)),
      rawSignatureContent: sigB64,
      expectedSha256: sha,
      publicKeySpkiBase64: pair.publicKeySpkiBase64,
    }).code,
    'CHANNEL_INTEGRITY_INVALID'
  );

  // Added 10th ID
  assert.equal(
    verifyChannelIntegrity({
      rawManifestContent: JSON.stringify(makeManifestObj([...OFFICIAL_9_SORTED, '120363999999999999@newsletter'])),
      expectedSha256: sha,
    }).code,
    'CHANNEL_INTEGRITY_INVALID'
  );

  // Removed 1 ID (only 8)
  assert.equal(
    verifyChannelIntegrity({
      rawManifestContent: JSON.stringify(makeManifestObj(OFFICIAL_9_SORTED.slice(0, 8))),
      expectedSha256: sha,
    }).code,
    'CHANNEL_INTEGRITY_INVALID'
  );

  // Duplicate ID
  const dup = [...OFFICIAL_9_SORTED];
  dup[8] = dup[0];
  assert.equal(
    verifyChannelIntegrity({
      rawManifestContent: JSON.stringify(makeManifestObj(dup)),
      expectedSha256: sha,
    }).code,
    'CHANNEL_INTEGRITY_INVALID'
  );

  // Malformed JSON
  assert.equal(
    verifyChannelIntegrity({ rawManifestContent: '{not-valid-json', expectedSha256: sha }).code,
    'CHANNEL_INTEGRITY_INVALID'
  );

  // Tampered signature (flip one character)
  const flipped = sigB64.slice(0, -2) + (sigB64.slice(-2, -1) === 'A' ? 'B' : 'A') + sigB64.slice(-1);
  assert.equal(
    verifyChannelIntegrity({
      rawManifestContent: JSON.stringify(makeManifestObj()),
      rawSignatureContent: flipped,
      expectedSha256: sha,
      publicKeySpkiBase64: pair.publicKeySpkiBase64,
    }).code,
    'CHANNEL_INTEGRITY_INVALID'
  );

  // Wrong public key
  assert.equal(
    verifyChannelIntegrity({
      rawManifestContent: JSON.stringify(makeManifestObj()),
      rawSignatureContent: sigB64,
      expectedSha256: sha,
      publicKeySpkiBase64: otherPair.publicKeySpkiBase64,
    }).code,
    'CHANNEL_INTEGRITY_INVALID'
  );

  // Partial provisioning (sig present, public key null)
  assert.equal(
    verifyChannelIntegrity({
      rawManifestContent: JSON.stringify(makeManifestObj()),
      rawSignatureContent: sigB64,
      expectedSha256: sha,
      publicKeySpkiBase64: null,
    }).code,
    'CHANNEL_INTEGRITY_INVALID'
  );

  // Partial provisioning (public key present, placeholder sig)
  assert.equal(
    verifyChannelIntegrity({
      rawManifestContent: JSON.stringify(makeManifestObj()),
      rawSignatureContent: 'UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY',
      expectedSha256: sha,
      publicKeySpkiBase64: pair.publicKeySpkiBase64,
    }).code,
    'CHANNEL_INTEGRITY_INVALID'
  );
});

test('AUTO FOLLOW & BAILEYS ADAPTER: handles non-JSON binary, IQ errors, empty payloads, UNKNOWN without blind follow, and post-follow GUEST rejection', async () => {
  assert.equal(parseNewsletterProtocolResponse(Buffer.from([0x00, 0x01, 0xff])).ok, false);
  assert.equal(parseNewsletterProtocolResponse(Buffer.alloc(0)).ok, false);
  assert.equal(parseNewsletterProtocolResponse('plain non-json text').ok, false);
  assert.equal(parseNewsletterProtocolResponse({ tag: 'iq', attrs: { type: 'error' } }).ok, false);
  assert.equal(parseNewsletterProtocolResponse({ errors: [{ message: 'forbidden', extensions: { error_code: 403 } }] }).ok, false);
  assert.equal(parseNewsletterProtocolResponse(Buffer.from(JSON.stringify({ viewer_metadata: { role: 'SUBSCRIBER' } }))).ok, true);

  const followCalls: string[] = [];
  const summary = await runOfficialChannelAutoFollow({
    accountId: 'acc_proto',
    trigger: 'first_pairing',
    delayMs: 0,
    maxRetries: 0,
    sleepFn: async () => undefined,
    isActive: () => true,
    socket: {
      newsletterMetadata: async (_t, jid) => {
        if (jid === OFFICIAL_9_SORTED[0]) return { viewer_metadata: { role: 'SUBSCRIBER' } };
        if (jid === OFFICIAL_9_SORTED[1]) return { viewer_metadata: { role: 'GUEST' } };
        if (jid === OFFICIAL_9_SORTED[2]) return { viewer_metadata: { role: 'GUEST' } };
        if (jid === OFFICIAL_9_SORTED[3]) return Buffer.from([0xde, 0xad, 0xbe, 0xef]); // non-JSON binary -> UNKNOWN
        if (jid === OFFICIAL_9_SORTED[4]) return { thread_metadata: { name: { text: 'No Role' } } }; // missing role -> UNKNOWN
        if (jid === OFFICIAL_9_SORTED[5]) return null; // empty -> UNKNOWN
        if (jid === OFFICIAL_9_SORTED[6]) throw new Error('404 item-not-found'); // not_found -> FAILED
        return { viewer_metadata: { role: 'SUBSCRIBER' } };
      },
      newsletterFollow: async (jid) => {
        followCalls.push(jid);
        if (jid === OFFICIAL_9_SORTED[2]) {
          // Server explicitly says still GUEST after follow -> MUST be FAILED, not faked FOLLOWED
          return { viewer_metadata: { role: 'GUEST' } };
        }
        return { viewer_metadata: { role: 'SUBSCRIBER' } };
      },
    },
  });

  // Only #1 and #2 were confirmed GUEST -> follow called ONLY for them (never for UNKNOWN #3/#4/#5 or 404 #6)
  assert.deepEqual(followCalls, [OFFICIAL_9_SORTED[1], OFFICIAL_9_SORTED[2]]);
  assert.equal(summary.counts.ALREADY_FOLLOWED, 3);
  assert.equal(summary.counts.FOLLOWED, 1);
  assert.equal(summary.counts.FAILED, 2);
  assert.equal(summary.counts.UNKNOWN, 3);
  assert.equal(summary.counts.BLOCKED_INTEGRITY, 0);
});

test('AUTO FOLLOW: first pairing, reconnect skip vs manual unfollow, retry backoff, timeout, concurrency lock, and account isolation', async () => {
  const dir = makeTempDir('wa-agent-af-');
  const db = new VortexDatabase(path.join(dir, 'vortex.sqlite'));
  try {
    db.createAccount({ id: 'acc_a', label: 'Account A', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    db.createAccount({ id: 'acc_b', label: 'Account B', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    const logger = new RedactedLogger();
    const plugins = new PluginEngine(logger);
    const media = new MediaEngine();

    // Retry + exponential backoff test
    const sleeps: number[] = [];
    let metaAttempts = 0;
    const retrySummary = await runOfficialChannelAutoFollow({
      accountId: 'acc_a',
      trigger: 'reconnect',
      delayMs: 0,
      maxRetries: 2,
      backoffBaseMs: 50,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      isActive: () => true,
      socket: {
        newsletterMetadata: async (_t, jid) => {
          if (jid === OFFICIAL_9_SORTED[0]) {
            metaAttempts += 1;
            if (metaAttempts <= 2) throw new Error('ECONNRESET transient network error');
          }
          return { viewer_metadata: { role: 'SUBSCRIBER' } };
        },
        newsletterFollow: async () => ({ ok: true }),
      },
    });
    assert.equal(metaAttempts, 3);
    assert.deepEqual(sleeps, [50, 100]);
    assert.equal(retrySummary.counts.ALREADY_FOLLOWED, 9);
    assert.equal(retrySummary.items[0].retryCount, 2);

    // Timeout test
    const timeoutSummary = await runOfficialChannelAutoFollow({
      accountId: 'acc_a',
      trigger: 'reconnect',
      delayMs: 0,
      timeoutMs: 100,
      maxRetries: 0,
      sleepFn: async () => undefined,
      isActive: () => true,
      socket: {
        newsletterMetadata: async () =>
          new Promise((resolve) => setTimeout(() => resolve({ viewer_metadata: { role: 'GUEST' } }), 300)),
        newsletterFollow: async () => ({ ok: true }),
      },
    });
    assert.equal(timeoutSummary.counts.UNKNOWN, 9);

    // Two concurrent reconnect calls on acc_a MUST share ONE execution lock (no duplicate follows)
    const rtA = new WhatsAppAccountRuntime({
      accountId: 'acc_a',
      db,
      logger,
      plugins,
      media,
      channelAutoFollowTiming: { delayMs: 0, maxRetries: 0, sleepFn: async () => undefined },
    });
    const rtB = new WhatsAppAccountRuntime({
      accountId: 'acc_b',
      db,
      logger,
      plugins,
      media,
      channelAutoFollowTiming: { delayMs: 0, maxRetries: 0, sleepFn: async () => undefined },
    });

    const aFollows: string[] = [];
    const bFollows: string[] = [];
    const aSubscribed = new Set<string>([OFFICIAL_9_SORTED[0], OFFICIAL_9_SORTED[1]]);

    (rtA as unknown as { attachSocketForTesting: (s: unknown, j: string) => void }).attachSocketForTesting(
      {
        newsletterMetadata: async (_t: string, jid: string) => {
          await new Promise((r) => setTimeout(r, 5));
          return { viewer_metadata: { role: aSubscribed.has(jid) ? 'SUBSCRIBER' : 'GUEST' } };
        },
        newsletterFollow: async (jid: string) => {
          aFollows.push(jid);
          aSubscribed.add(jid);
          return { ok: true };
        },
      },
      '628111111111@s.whatsapp.net'
    );
    (rtB as unknown as { attachSocketForTesting: (s: unknown, j: string) => void }).attachSocketForTesting(
      {
        newsletterMetadata: async () => ({ viewer_metadata: { role: 'SUBSCRIBER' } }),
        newsletterFollow: async (jid: string) => {
          bFollows.push(jid);
          return { ok: true };
        },
      },
      '628222222222@s.whatsapp.net'
    );

    const [p1, p2] = await Promise.all([
      rtA.reconcileOfficialChannelFollows({ trigger: 'reconnect', delayMs: 0 }),
      rtA.reconcileOfficialChannelFollows({ trigger: 'reconnect', delayMs: 0 }),
    ]);
    assert.strictEqual(p1, p2, 'Concurrent reconnects MUST share the exact same in-flight promise');
    assert.equal(aFollows.length, 7, 'Each unsubscribed channel MUST be followed exactly once');

    // Reconnect when all subscribed -> 0 follows
    aFollows.length = 0;
    const allOk = await rtA.reconcileOfficialChannelFollows({ trigger: 'reconnect', delayMs: 0 });
    assert.equal(allOk?.counts.ALREADY_FOLLOWED, 9);
    assert.equal(aFollows.length, 0);

    // Manual unfollow on #3 -> reconnect re-follows ONLY #3
    aSubscribed.delete(OFFICIAL_9_SORTED[3]);
    const refollow = await rtA.reconcileOfficialChannelFollows({ trigger: 'reconnect', delayMs: 0 });
    assert.equal(refollow?.counts.FOLLOWED, 1);
    assert.equal(refollow?.counts.ALREADY_FOLLOWED, 8);
    assert.deepEqual(aFollows, [OFFICIAL_9_SORTED[3]]);

    // Account B isolation
    const bSummary = await rtB.reconcileOfficialChannelFollows({ trigger: 'first_pairing', delayMs: 0 });
    assert.equal(bSummary?.counts.ALREADY_FOLLOWED, 9);
    assert.equal(bFollows.length, 0);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DATA SAFETY: fail-closed start() blocks socket creation and preserves existing session/DB/archive untouched', async () => {
  const dir = makeTempDir('wa-agent-ds-');
  const dbPath = path.join(dir, 'vortex.sqlite');
  const db = new VortexDatabase(dbPath);
  try {
    db.createAccount({ id: 'ds_acc', label: 'Data Safety', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    db.upsertMessage({
      id: 'm1',
      accountId: 'ds_acc',
      chatId: '628999999999@s.whatsapp.net',
      chatType: 'PRIVATE',
      displayName: 'Archive Contact',
      waMessageId: 'WA1',
      fromMe: false,
      senderJid: '628999999999@s.whatsapp.net',
      senderName: 'Archive Contact',
      isGroup: false,
      kind: 'TEXT',
      text: 'Important archived message',
      caption: null,
      isViewOnce: false,
      timestampMs: Date.now(),
    });
    const sessionDir = path.join(db.dataDir, 'accounts', 'ds_acc', 'auth');
    fs.mkdirSync(sessionDir, { recursive: true });
    const credsPath = path.join(sessionDir, 'creds.json');
    fs.writeFileSync(credsPath, '{"me":{"id":"preserved"}}', 'utf8');

    const logger = new RedactedLogger();
    const plugins = new PluginEngine(logger);
    const media = new MediaEngine();
    const runtime = new WhatsAppAccountRuntime({
      accountId: 'ds_acc',
      db,
      logger,
      plugins,
      media,
      channelIntegrityOptions: { rawManifestContent: '{"tampered":true}' },
    });

    await runtime.start();
    const snap = runtime.getSnapshot();
    assert.equal(snap.state, 'RECOVERY_REQUIRED');
    assert.match(snap.lastError ?? '', /CHANNEL_INTEGRITY_INVALID/);

    // Session, DB, and message archive MUST remain intact
    assert.equal(fs.existsSync(credsPath), true);
    assert.equal(fs.readFileSync(credsPath, 'utf8'), '{"me":{"id":"preserved"}}');
    assert.equal(db.getAccount('ds_acc')?.label, 'Data Safety');
    assert.equal(db.listMessages('ds_acc', '628999999999@s.whatsapp.net', { limit: 10 }).items.length, 1);

    // Status snapshot reports BLOCKED_INTEGRITY honestly
    const chSnap = runtime.getOfficialChannelStatusSnapshot();
    assert.equal(chSnap.integrity.ok, false);
    assert.equal(chSnap.integrity.code, 'CHANNEL_INTEGRITY_INVALID');
    assert.equal(chSnap.auditLog[0]?.status, 'BLOCKED_INTEGRITY');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
