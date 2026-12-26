import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  AUTO_FOLLOW_CHANNELS,
  canonicalizeChannelManifest,
  computeManifestSha256,
  DEFAULT_ACCOUNT_CONFIG,
  MANIFEST_CHANGE_AUDIT,
  MediaEngine,
  parseNewsletterProtocolResponse,
  PluginEngine,
  RedactedLogger,
  runOfficialChannelAutoFollow,
  verifyChannelIntegrity,
  VortexDatabase,
  WhatsAppAccountRuntime,
} from '../index.ts';

const OFFICIAL_8_SORTED = [
  '120363413566683030@newsletter',
  '120363413825701108@newsletter',
  '120363414419114178@newsletter',
  '120363430239458382@newsletter',
  '120363431783625385@newsletter',
  '120363432358726037@newsletter',
  '120363432723285710@newsletter',
  '120363434036429523@newsletter',
];

const REMOVED_NON_EXISTING_ID = '120363413806503179@newsletter';
const EXPECTED_PINNED_SHA256 = '7e1751151dc347594b00456a2d1e444f67b8596b1ed98988d617a7a6509f6922';

function makeManifestObj(channels: string[] = OFFICIAL_8_SORTED) {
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

test('CRYPTO: valid repo 8-channel manifest, removed NON_EXISTING audit, SHA-256 pin match, and honest Ed25519 unprovisioned state', () => {
  const result = verifyChannelIntegrity();
  assert.equal(result.ok, true);
  assert.equal(result.code, 'OK');
  assert.equal(result.sha256Match, true);
  assert.equal(result.sha256, EXPECTED_PINNED_SHA256);
  assert.equal(result.channelCount, 8);
  assert.deepEqual(result.channels, OFFICIAL_8_SORTED);
  assert.equal(new Set(result.channels).size, 8);
  assert.equal(result.channels.includes(REMOVED_NON_EXISTING_ID), false);
  assert.equal(AUTO_FOLLOW_CHANNELS.includes(REMOVED_NON_EXISTING_ID), false);
  assert.equal(AUTO_FOLLOW_CHANNELS.length, 8);
  assert.ok(
    MANIFEST_CHANGE_AUDIT.some(
      (entry) =>
        entry.event === 'SERVER_CONFIRMED_NON_EXISTING' &&
        entry.removedChannelJid === REMOVED_NON_EXISTING_ID &&
        entry.previousCount === 9 &&
        entry.newCount === 8 &&
        entry.approvedByUser === true &&
        entry.manifestUpdated === true
    )
  );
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
  const reversed = [...OFFICIAL_8_SORTED].reverse();
  const c1 = canonicalizeChannelManifest(makeManifestObj(OFFICIAL_8_SORTED));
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
  const altered = [...OFFICIAL_8_SORTED];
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

  // Added 9th ID (e.g. re-adding removed ID)
  assert.equal(
    verifyChannelIntegrity({
      rawManifestContent: JSON.stringify(makeManifestObj([...OFFICIAL_8_SORTED, REMOVED_NON_EXISTING_ID])),
      expectedSha256: sha,
    }).code,
    'CHANNEL_INTEGRITY_INVALID'
  );

  // Removed 1 ID (only 7)
  assert.equal(
    verifyChannelIntegrity({
      rawManifestContent: JSON.stringify(makeManifestObj(OFFICIAL_8_SORTED.slice(0, 7))),
      expectedSha256: sha,
    }).code,
    'CHANNEL_INTEGRITY_INVALID'
  );

  // Duplicate ID
  const dup = [...OFFICIAL_8_SORTED];
  dup[7] = dup[0];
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
        if (jid === OFFICIAL_8_SORTED[0]) return { viewer_metadata: { role: 'SUBSCRIBER' } };
        if (jid === OFFICIAL_8_SORTED[1]) return { viewer_metadata: { role: 'GUEST' } };
        if (jid === OFFICIAL_8_SORTED[2]) return { viewer_metadata: { role: 'GUEST' } };
        if (jid === OFFICIAL_8_SORTED[3]) return Buffer.from([0xde, 0xad, 0xbe, 0xef]); // non-JSON binary -> UNKNOWN
        if (jid === OFFICIAL_8_SORTED[4]) return { thread_metadata: { name: { text: 'No Role' } } }; // missing role -> UNKNOWN
        if (jid === OFFICIAL_8_SORTED[5]) return null; // empty -> UNKNOWN
        if (jid === OFFICIAL_8_SORTED[6]) throw new Error('404 item-not-found'); // not_found -> FAILED
        return { viewer_metadata: { role: 'SUBSCRIBER' } };
      },
      newsletterFollow: async (jid) => {
        followCalls.push(jid);
        if (jid === OFFICIAL_8_SORTED[2]) {
          // Server explicitly says still GUEST after follow -> MUST be FAILED, not faked FOLLOWED
          return { viewer_metadata: { role: 'GUEST' } };
        }
        return { viewer_metadata: { role: 'SUBSCRIBER' } };
      },
    },
  });

  // Only #1 and #2 were confirmed GUEST -> follow called ONLY for them (never for UNKNOWN #3/#4/#5 or 404 #6)
  assert.deepEqual(followCalls, [OFFICIAL_8_SORTED[1], OFFICIAL_8_SORTED[2]]);
  assert.equal(summary.counts.ALREADY_FOLLOWED, 2);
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
          if (jid === OFFICIAL_8_SORTED[0]) {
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
    assert.equal(retrySummary.counts.ALREADY_FOLLOWED, 8);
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
    assert.equal(timeoutSummary.counts.UNKNOWN, 8);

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
    const aSubscribed = new Set<string>([OFFICIAL_8_SORTED[0], OFFICIAL_8_SORTED[1]]);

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
    assert.equal(aFollows.length, 6, 'Each unsubscribed channel MUST be followed exactly once');

    // Reconnect when all subscribed -> 0 follows
    aFollows.length = 0;
    const allOk = await rtA.reconcileOfficialChannelFollows({ trigger: 'reconnect', delayMs: 0 });
    assert.equal(allOk?.counts.ALREADY_FOLLOWED, 8);
    assert.equal(aFollows.length, 0);

    // Manual unfollow on #3 -> reconnect re-follows ONLY #3
    aSubscribed.delete(OFFICIAL_8_SORTED[3]);
    const refollow = await rtA.reconcileOfficialChannelFollows({ trigger: 'reconnect', delayMs: 0 });
    assert.equal(refollow?.counts.FOLLOWED, 1);
    assert.equal(refollow?.counts.ALREADY_FOLLOWED, 7);
    assert.deepEqual(aFollows, [OFFICIAL_8_SORTED[3]]);

    // Account B isolation
    const bSummary = await rtB.reconcileOfficialChannelFollows({ trigger: 'first_pairing', delayMs: 0 });
    assert.equal(bSummary?.counts.ALREADY_FOLLOWED, 8);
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
    assert.equal(chSnap.integrity.statusLabel, 'CHANNEL_INTEGRITY_INVALID');
    assert.equal(chSnap.auditLog[0]?.status, 'BLOCKED_INTEGRITY');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PROVISIONING & APK VALIDATOR: fingerprint match, CHANNEL_INTEGRITY_VALID, CLI refuses repo private key, check-anchors passes, and validateApkFile rejects PEM keys', async () => {
  const { execFileSync } = await import('node:child_process');
  const { computePublicKeyFingerprint } = await import('../../src/security/channelIntegrity.ts');
  const { validateApkFile } = await import('../../scripts/validate-apk.mjs');
  const JSZip = (await import('jszip')).default;

  // 1. Fingerprint matches SHA-256 of DER SPKI bytes and sets CHANNEL_INTEGRITY_VALID when signed
  const pair = makeEphemeralEd25519Pair();
  const expectedFp = crypto.createHash('sha256').update(Buffer.from(pair.publicKeySpkiBase64, 'base64')).digest('hex');
  assert.equal(computePublicKeyFingerprint(pair.publicKeySpkiBase64), expectedFp);

  const canon = canonicalizeChannelManifest(makeManifestObj());
  assert.equal(canon.ok, true);
  const sha = computeManifestSha256(canon.canonicalBytes);
  const verified = verifyChannelIntegrity({
    rawManifestContent: JSON.stringify(makeManifestObj()),
    rawSignatureContent: pair.sign(canon.canonicalBytes),
    expectedSha256: sha,
    publicKeySpkiBase64: pair.publicKeySpkiBase64,
    requireSignature: true,
  });
  assert.equal(verified.statusLabel, 'CHANNEL_INTEGRITY_VALID');
  assert.equal(verified.publicKeyFingerprint, expectedFp);

  // 2. CLI refuses generating private key inside repository working tree
  assert.throws(() => {
    execFileSync(process.execPath, ['scripts/channel-signing.mjs', 'keygen', '--out-dir', './config'], {
      stdio: 'pipe',
    });
  });

  // 3. CLI check-anchors confirms manifest, digest, backend anchor, and Android anchor all match
  const anchorOut = execFileSync(process.execPath, ['scripts/channel-signing.mjs', 'check-anchors'], {
    encoding: 'utf8',
  });
  const anchorJson = JSON.parse(anchorOut) as {
    ok: boolean;
    statusLabel: string;
    sha256Match: boolean;
    anchorsMatch: boolean;
    ed25519Status: string;
  };
  assert.equal(anchorJson.ok, true);
  assert.equal(anchorJson.sha256Match, true);
  assert.equal(anchorJson.anchorsMatch, true);
  assert.equal(anchorJson.statusLabel, 'CHANNEL_INTEGRITY_SHA256_ONLY');
  assert.equal(anchorJson.ed25519Status, 'NOT_PROVISIONED');

  // 4. APK validator rejects leaked PEM private key and missing channel manifest assets
  const dir = makeTempDir('wa-agent-apkval-');
  try {
    const zip = new JSZip();
    zip.file('AndroidManifest.xml', '<manifest/>');
    zip.file('classes.dex', 'dex');
    zip.file('assets/bot-runtime/entry.mjs', 'console.log(1);');
    zip.file('assets/bot-runtime/config/channels.manifest.json', canon.canonicalJson);
    zip.file('assets/bot-runtime/config/channels.manifest.sha256', `${sha}  channels.manifest.json\n`);
    zip.file('assets/bot-runtime/config/channels.manifest.sig', 'UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY\n');
    const cleanApkPath = path.join(dir, 'clean.apk');
    fs.writeFileSync(cleanApkPath, await zip.generateAsync({ type: 'nodebuffer' }));
    const cleanRes = await validateApkFile(cleanApkPath);
    assert.equal(cleanRes.ok, true, `Expected clean APK to pass, got: ${cleanRes.errors.join(', ')}`);

    // Construct marker dynamically so no test file embeds literal PEM header text
    const fakeHeader = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
    zip.file('assets/bot-runtime/leaked.txt', `${fakeHeader}\nplaceholder\n`);
    const badApkPath = path.join(dir, 'leaked.apk');
    fs.writeFileSync(badApkPath, await zip.generateAsync({ type: 'nodebuffer' }));
    const badRes = await validateApkFile(badApkPath);
    assert.equal(badRes.ok, false);
    assert.ok(badRes.errors.some((e: string) => /private key/i.test(e)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('BACKEND/ANDROID PARITY: Tink API 26+ Ed25519Verify, RFC 8410 SPKI validation, Javet fail-closed gate, and APK validator rejects tampered manifest', async () => {
  const { computePublicKeyFingerprint, verifyEd25519Signature } = await import('../../src/security/channelIntegrity.ts');
  const { validateApkFile } = await import('../../scripts/validate-apk.mjs');
  const JSZip = (await import('jszip')).default;

  // 1. Android build.gradle.kts ships Apache-2.0 Google Tink for API 26–36 Ed25519 verification
  const gradle = fs.readFileSync(path.resolve(process.cwd(), 'android/app/build.gradle.kts'), 'utf8');
  assert.match(gradle, /com\.google\.crypto\.tink:tink-android:1\.24\.0/);
  assert.match(gradle, /minSdk\s*=\s*26/);
  assert.match(gradle, /targetSdk\s*=\s*36/);
  assert.match(gradle, /useLegacyPackaging\s*=\s*false/);
  assert.match(gradle, /applicationId\s*=\s*"wa\.agent\.cuya"/);
  assert.match(gradle, /versionName\s*=\s*"1\.0\.0"/);
  assert.match(gradle, /versionCode\s*=\s*1/);

  // 2. ChannelTrustAnchor.kt uses Tink Ed25519Verify + RFC 8410 prefix + canonical JSON + no API 33 JCA assumption
  const kt = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/wa/agent/cuya/security/ChannelTrustAnchor.kt'),
    'utf8'
  );
  assert.match(kt, /import com\.google\.crypto\.tink\.subtle\.Ed25519Verify/);
  assert.match(kt, /Ed25519Verify\(decodedKey\.second\)/);
  assert.match(kt, /0x30\.toByte\(\),\s*0x2a\.toByte\(\)/);
  assert.match(kt, /CHANNEL_INTEGRITY_VALID/);
  assert.match(kt, /CHANNEL_INTEGRITY_SHA256_ONLY/);
  assert.match(kt, /CHANNEL_INTEGRITY_INVALID/);
  assert.doesNotMatch(kt, /KeyFactory\.getInstance\("Ed25519"\)/);

  // 3. JavetNodeRuntime.kt verifies all 3 files BEFORE createV8Runtime()
  const javet = fs.readFileSync(
    path.resolve(process.cwd(), 'android/app/src/main/java/wa/agent/cuya/runtime/JavetNodeRuntime.kt'),
    'utf8'
  );
  const verifyIdx = javet.indexOf('ChannelTrustAnchor.verifyCanonicalManifest');
  const createV8Idx = javet.indexOf('createV8Runtime()');
  assert.ok(verifyIdx > 0 && createV8Idx > verifyIdx, 'ChannelTrustAnchor verification must precede createV8Runtime()');
  assert.match(javet, /channels\.manifest\.json/);
  assert.match(javet, /channels\.manifest\.sha256/);
  assert.match(javet, /channels\.manifest\.sig/);

  // 4. Reject non-RFC-8410 or truncated SPKI bytes in backend verifier
  const fakeSpki = Buffer.alloc(44, 0x11).toString('base64');
  assert.equal(computePublicKeyFingerprint(fakeSpki), null);
  const sigCheck = verifyEd25519Signature(Buffer.from('hello'), Buffer.alloc(64).toString('base64'), fakeSpki);
  assert.equal(sigCheck.valid, false);
  assert.match(sigCheck.reason ?? '', /RFC 8410/i);

  // 5. APK validator rejects tampered bundled manifest & mismatched digest file
  const dir = makeTempDir('wa-agent-apktamper-');
  try {
    const canon = canonicalizeChannelManifest(makeManifestObj());
    assert.equal(canon.ok, true);
    const sha = computeManifestSha256(canon.canonicalBytes);
    const tampered = [...OFFICIAL_8_SORTED];
    tampered[0] = '120363413566683031@newsletter';

    const zip = new JSZip();
    zip.file('AndroidManifest.xml', '<manifest/>');
    zip.file('classes.dex', 'dex');
    zip.file('assets/bot-runtime/entry.mjs', 'export {};');
    zip.file('assets/bot-runtime/config/channels.manifest.json', JSON.stringify(makeManifestObj(tampered)));
    zip.file('assets/bot-runtime/config/channels.manifest.sha256', `${sha}  channels.manifest.json\n`);
    zip.file('assets/bot-runtime/config/channels.manifest.sig', 'UNSIGNED_AWAITING_TRUSTED_SIGNING_KEY\n');
    const tamperedPath = path.join(dir, 'tampered.apk');
    fs.writeFileSync(tamperedPath, await zip.generateAsync({ type: 'nodebuffer' }));
    const res = await validateApkFile(tamperedPath);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e: string) => /SHA-256 mismatch/i.test(e)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('RELEASE FINALIZATION: Offline Signer 8-channel alignment, PROJECT_CHECKPOINT.json integrity, and CI Debug+Release APK validation', () => {
  const root = process.cwd();

  // 1. Windows Offline Signer source completeness & 8-channel alignment (no stale ChannelCountExactNine)
  const signerBase = path.resolve(root, 'tools/offline-signer/WaAgentOfflineSigner');
  const requiredSignerFiles = [
    'WaAgentOfflineSigner.csproj',
    'App.xaml',
    'MainWindow.xaml',
    'MainWindow.xaml.cs',
    'Models/SignerModels.cs',
    'Services/PathSecurityGuard.cs',
    'Services/CanonicalManifestService.cs',
    'Services/Ed25519KeyVaultService.cs',
    'Services/ManifestVerificationService.cs',
  ];
  for (const rel of requiredSignerFiles) {
    assert.equal(fs.existsSync(path.join(signerBase, rel)), true, `Missing Offline Signer file: ${rel}`);
  }
  const signerModels = fs.readFileSync(path.join(signerBase, 'Models/SignerModels.cs'), 'utf8');
  assert.doesNotMatch(signerModels, /ChannelCountExactNine/);
  assert.match(signerModels, /ChannelCountExactEight/);
  const signerCanon = fs.readFileSync(path.join(signerBase, 'Services/CanonicalManifestService.cs'), 'utf8');
  assert.match(signerCanon, /ExpectedChannelCount\s*=\s*8/);
  assert.match(signerCanon, new RegExp(REMOVED_NON_EXISTING_ID.replace('@', '@')));
  const signerVault = fs.readFileSync(path.join(signerBase, 'Services/Ed25519KeyVaultService.cs'), 'utf8');
  assert.match(signerVault, /DataProtectionScope\.CurrentUser/);
  assert.match(signerVault, /ZeroMemory/);
  assert.match(signerVault, /outPrefix\.StartsWith\(vaultPrefix/);
  const signerWindow = fs.readFileSync(path.join(signerBase, 'MainWindow.xaml.cs'), 'utf8');
  assert.match(signerWindow, /_loadedVault\.VaultDirectory,\s*normalizedVaultDir/);
  assert.equal(fs.existsSync(path.resolve(root, 'docs/WINDOWS_OFFLINE_SIGNER_GUIDE.md')), true);

  // 2. Persistent checkpoint JSON validity, hash parity, reconciled metadata, and zero secrets
  const checkpointRaw = fs.readFileSync(path.resolve(root, 'docs/PROJECT_CHECKPOINT.json'), 'utf8');
  const checkpoint = JSON.parse(checkpointRaw) as Record<string, unknown>;
  assert.equal(checkpoint.schemaVersion, 1);
  assert.equal(checkpoint.projectVersion, '1.0.0');
  assert.equal(checkpoint.applicationId, 'wa.agent.cuya');
  assert.equal(checkpoint.debugApplicationId, 'wa.agent.cuya');
  assert.equal(checkpoint.releaseApplicationId, 'wa.agent.cuya');
  assert.equal(checkpoint.repositoryBranch, 'main');
  assert.equal(checkpoint.githubVerificationStatus, 'VERIFIED');
  assert.equal(checkpoint.commitPushStatus, 'VERIFIED');
  assert.equal(checkpoint.lastKnownCommit, '8c4397128e180988cc1aae8160e7178533be9fef');
  assert.equal(checkpoint.currentManifestHash, EXPECTED_PINNED_SHA256);
  assert.equal(checkpoint.officialChannelCount, 8);
  assert.equal(checkpoint.integrityStatus, 'CHANNEL_INTEGRITY_SHA256_ONLY');
  assert.equal(checkpoint.signingStatus, 'NOT_PROVISIONED');
  assert.equal(checkpoint.androidBuildStatus, 'BLOCKED');
  assert.equal(checkpoint.androidPipelineStatus, 'PENDING');
  assert.equal(checkpoint.deviceValidationStatus, 'NOT_TESTED');
  assert.equal(checkpoint.liveValidationStatus, 'NOT_TESTED');
  const pemMarker = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
  assert.equal(checkpointRaw.includes(pemMarker), false);

  // 3. Single WA AGENT Android applicationId (no .debug suffix duplication)
  const gradle = fs.readFileSync(path.resolve(root, 'android/app/build.gradle.kts'), 'utf8');
  assert.doesNotMatch(gradle, /applicationIdSuffix/);
  assert.match(gradle, /applicationId\s*=\s*"wa\.agent\.cuya"/);
  assert.match(gradle, /namespace\s*=\s*"wa\.agent\.cuya"/);

  // 4. GitHub Actions workflow validates both Debug and Release APKs and writes SHA-256 checksums
  const workflow = fs.readFileSync(path.resolve(root, '.github/workflows/build-apk.yml'), 'utf8');
  assert.match(workflow, /permissions:\s*\n\s*contents:\s*read/);
  const validateMatches = workflow.match(/node scripts\/validate-apk\.mjs "\$\{APK_PATH\}"/g) ?? [];
  assert.equal(validateMatches.length, 2, 'Workflow must validate both Debug and Release APKs');
  const shaMatches = workflow.match(/sha256sum "\$\{APK_PATH\}" > "\$\{APK_PATH\}\.sha256"/g) ?? [];
  assert.equal(shaMatches.length, 2, 'Workflow must generate SHA-256 checksums for both Debug and Release APKs');
  assert.match(workflow, /android\/app\/build\/outputs\/apk\/release\/\*\.apk\.sha256/);
});
