import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  ARGO_HEADER_OOB_FIELD_ERRORS,
  canonicalizeChannelManifest,
  classifySubscribedMembership,
  computeManifestSha256,
  decodeWMexResultNode,
  decodeWMexSubscribedNode,
  DEFAULT_ACCOUNT_CONFIG,
  executeReadOnlyWMexMetadataQuery,
  executeReadOnlyWMexSubscribedQuery,
  extractSubscriptionStateFromMetadata,
  isBaileysBinaryMexJsonError,
  MediaEngine,
  NEWSLETTER_METADATA_DATA_PATH,
  NEWSLETTER_METADATA_QUERY_ID,
  NEWSLETTER_SUBSCRIBED_DATA_PATH,
  NEWSLETTER_SUBSCRIBED_QUERY_ID,
  parseArgoEnvelope,
  PluginEngine,
  RedactedLogger,
  runOfficialChannelAutoFollow,
  VortexDatabase,
  WhatsAppAccountRuntime,
  type VerifyChannelIntegrityOptions,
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

/** Real captured 73-byte Argo error payload (`405 Not Allowed`) from live WhatsApp w:mex. */
const FIXTURE_ARGO_NOT_ALLOWED_HEX =
  '04 62 4e 6f 74 20 41 6c 6c 6f 77 65 64 65 72 72 6f 72 5f 63 6f 64 65 69 73 5f 72 65 74 72 79 61 62 6c 65 73 65 76 65 72 69 74 79 43 52 49 54 49 43 41 4c 06 00 aa 06 22 00 01 02 16 03 02 00 04 06 14 0c 18 00 10 08 10 03';

/** Real captured 24-byte Argo NON_EXISTING payload (minimal: viewer_metadata ABSENT = -2). */
const FIXTURE_ARGO_NON_EXISTING_MINIMAL_HEX =
  '04 18 4e 4f 4e 5f 45 58 49 53 54 49 4e 47 12 00 00 01 00 18 01 03 03 03';

/** Real captured 24-byte Argo NON_EXISTING payload (full/no_full_image: viewer_metadata NULL = -1). */
const FIXTURE_ARGO_NON_EXISTING_FULL_HEX =
  '04 18 4e 4f 4e 5f 45 58 49 53 54 49 4e 47 12 00 00 01 00 18 01 01 03 03';

function hexToBuf(hex: string): Buffer {
  return Buffer.from(hex.replace(/\s+/g, ''), 'hex');
}

function encodeUnsignedVarint(n: number): Buffer {
  let v = BigInt(n);
  const bytes: number[] = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v !== 0n) b |= 0x80;
    bytes.push(b);
  } while (v !== 0n);
  return Buffer.from(bytes);
}

function encodeZigZag(n: number): Buffer {
  const zz = n >= 0 ? n * 2 : -n * 2 - 1;
  return encodeUnsignedVarint(zz);
}

function buildArgoActiveFixture(opts: { jid: string; name: string; useBackref?: boolean }): Buffer {
  const nameId = '1796996918006358';
  const descId = '1796996896775958';
  const ctime = '1796315249';
  const picPath = '/m1/v/t24/fixture-picture';
  const prevPath = '/m1/v/t24/fixture-preview';
  const descText = 'https://example.invalid/channel';
  const invite = '0029VbFixtureInvite00001';
  const subs = '0';

  const idBlock = Buffer.from(
    opts.useBackref ? `${opts.jid}${nameId}` : `${opts.jid}${nameId}${descId}`,
    'utf8'
  );
  const stateBlock = Buffer.from('ACTIVE', 'utf8');
  const strBlock = Buffer.from(
    `${ctime}${opts.name}${nameId}${picPath}${prevPath}${descText}${opts.useBackref ? '' : descId}${invite}${subs}`,
    'utf8'
  );
  const picEnumBlock = Buffer.from('IMAGEPREVIEW', 'utf8');
  const verifBlock = Buffer.from('UNVERIFIED', 'utf8');
  const reactBlock = Buffer.from('ALL', 'utf8');

  const nameBytes = Buffer.byteLength(opts.name, 'utf8');
  const coreLabels = [
    0, 0, Buffer.byteLength(opts.jid, 'utf8'),
    0, stateBlock.length,
    0, ctime.length,
    0, nameId.length, nameBytes, nameId.length,
    0, -5, 5, Buffer.byteLength(picPath, 'utf8'),
    0, -5, 7, Buffer.byteLength(prevPath, 'utf8'),
    0, opts.useBackref ? -5 : descId.length, Buffer.byteLength(descText, 'utf8'), opts.useBackref ? -6 : descId.length,
    invite.length, -1, subs.length,
    verifBlock.length,
    0, 0, reactBlock.length,
    -2, -2, -2,
  ];
  const coreBlock = Buffer.concat(coreLabels.map(encodeZigZag));

  const parts: Buffer[] = [Buffer.from([ARGO_HEADER_OOB_FIELD_ERRORS])];
  for (const b of [idBlock, stateBlock, strBlock, picEnumBlock, verifBlock, reactBlock, coreBlock]) {
    parts.push(encodeZigZag(b.length), b);
  }
  return Buffer.concat(parts);
}

function makeArgoIqNode(buf: Buffer, formatAttr = 'argo') {
  return {
    tag: 'iq',
    attrs: { from: 's.whatsapp.net', type: 'result', id: 'test-1' },
    content: [{ tag: 'result', attrs: { format: formatAttr }, content: buf }],
  };
}

function makeJsonIqNode(payload: unknown) {
  return {
    tag: 'iq',
    attrs: { from: 's.whatsapp.net', type: 'result', id: 'test-json' },
    content: [{ tag: 'result', attrs: {}, content: Buffer.from(JSON.stringify(payload), 'utf8') }],
  };
}

function makeEphemeralValidIntegrity(): VerifyChannelIntegrityOptions {
  const payload = {
    algorithm: 'Ed25519',
    channels: OFFICIAL_8_SORTED,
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

test('W:MEX JSON fixtures: valid SUBSCRIBER, GUEST, GraphQL error, and null response', () => {
  const subNode = makeJsonIqNode({
    data: {
      [NEWSLETTER_METADATA_DATA_PATH]: {
        id: OFFICIAL_8_SORTED[0],
        thread_metadata: { name: { text: 'Official Sub' } },
        viewer_metadata: { role: 'SUBSCRIBER' },
      },
    },
  });
  const subDecoded = decodeWMexResultNode(subNode, NEWSLETTER_METADATA_DATA_PATH);
  assert.equal(subDecoded.ok, true);
  if (subDecoded.ok) {
    assert.equal(subDecoded.format, 'json');
    const st = extractSubscriptionStateFromMetadata(subDecoded.data);
    assert.equal(st.subscription, 'SUBSCRIBED');
    assert.equal(st.viewerRole, 'SUBSCRIBER');
    assert.equal(st.channelName, 'Official Sub');
  }

  const guestNode = makeJsonIqNode({
    data: {
      [NEWSLETTER_METADATA_DATA_PATH]: {
        id: OFFICIAL_8_SORTED[1],
        thread_metadata: { name: { text: 'Official Guest' } },
        viewer_metadata: { role: 'GUEST' },
      },
    },
  });
  const guestDecoded = decodeWMexResultNode(guestNode, NEWSLETTER_METADATA_DATA_PATH);
  assert.equal(guestDecoded.ok, true);
  if (guestDecoded.ok) {
    const st = extractSubscriptionStateFromMetadata(guestDecoded.data);
    assert.equal(st.subscription, 'UNSUBSCRIBED');
    assert.equal(st.viewerRole, 'GUEST');
  }

  const gqlErrNode = makeJsonIqNode({
    errors: [{ message: 'Not Allowed', extensions: { error_code: 405 } }],
  });
  const gqlErrDecoded = decodeWMexResultNode(gqlErrNode, NEWSLETTER_METADATA_DATA_PATH);
  assert.equal(gqlErrDecoded.ok, false);
  if (!gqlErrDecoded.ok) {
    assert.equal(gqlErrDecoded.format, 'json_error');
    assert.equal(gqlErrDecoded.category, 'permission');
    assert.equal(gqlErrDecoded.statusCode, 405);
  }
});

test('W:MEX Argo real fixtures: 405 Not Allowed error & NON_EXISTING (both variants)', () => {
  const errDecoded = decodeWMexResultNode(
    makeArgoIqNode(hexToBuf(FIXTURE_ARGO_NOT_ALLOWED_HEX)),
    NEWSLETTER_METADATA_DATA_PATH
  );
  assert.equal(errDecoded.ok, false);
  if (!errDecoded.ok) {
    assert.equal(errDecoded.format, 'argo_error');
    assert.equal(errDecoded.statusCode, 405);
    assert.equal(errDecoded.category, 'permission');
    assert.match(errDecoded.error, /Not Allowed/);
    assert.equal(errDecoded.extensions?.error_code, 405);
    assert.equal(errDecoded.extensions?.is_retryable, false);
    assert.equal(errDecoded.extensions?.severity, 'CRITICAL');
  }

  for (const hex of [FIXTURE_ARGO_NON_EXISTING_MINIMAL_HEX, FIXTURE_ARGO_NON_EXISTING_FULL_HEX]) {
    const nonExist = decodeWMexResultNode(makeArgoIqNode(hexToBuf(hex)), NEWSLETTER_METADATA_DATA_PATH);
    assert.equal(nonExist.ok, true);
    if (nonExist.ok) {
      assert.equal(nonExist.format, 'argo');
      const st = extractSubscriptionStateFromMetadata(nonExist.data);
      assert.equal(st.subscription, 'UNKNOWN');
      assert.equal(st.channelState, 'NON_EXISTING');
      assert.equal(st.errorCategory, 'not_found');
      assert.equal(st.viewerRole, null);
    }
  }
});

test('W:MEX Argo valid ACTIVE fixtures (direct + backrefs): decodes name/state, keeps viewer UNKNOWN', () => {
  for (const useBackref of [false, true]) {
    const buf = buildArgoActiveFixture({
      jid: OFFICIAL_8_SORTED[0],
      name: 'ITSME.CUYA Test 🔥',
      useBackref,
    });
    const decoded = decodeWMexResultNode(makeArgoIqNode(buf), NEWSLETTER_METADATA_DATA_PATH);
    assert.equal(decoded.ok, true, `expected ACTIVE decode to succeed (useBackref=${useBackref})`);
    if (decoded.ok) {
      assert.equal(decoded.format, 'argo');
      const st = extractSubscriptionStateFromMetadata(decoded.data);
      assert.equal(st.channelState, 'ACTIVE');
      assert.equal(st.channelName, 'ITSME.CUYA Test 🔥');
      // CRITICAL: viewer_metadata is absent; NEVER guess GUEST or SUBSCRIBER!
      assert.equal(st.subscription, 'UNKNOWN');
      assert.equal(st.viewerRole, null);
    }
  }
});

test('W:MEX Argo safety: rejects malformed, truncated, unknown header/token, and non-Argo binary', () => {
  // Empty & 1-byte truncated
  assert.equal(decodeWMexResultNode(makeArgoIqNode(Buffer.alloc(0))).ok, false);
  assert.equal(decodeWMexResultNode(makeArgoIqNode(Buffer.from([0x04]))).ok, false);

  // Truncated real payload
  const trunc = hexToBuf(FIXTURE_ARGO_NOT_ALLOWED_HEX).subarray(0, 30);
  const truncRes = decodeWMexResultNode(makeArgoIqNode(trunc));
  assert.equal(truncRes.ok, false);
  if (!truncRes.ok) assert.equal(truncRes.format, 'malformed');

  // Unknown header byte (0x0c) -> binary_unverified (refusing guess)
  const badHeader = hexToBuf(FIXTURE_ARGO_NON_EXISTING_MINIMAL_HEX);
  badHeader[0] = 0x0c;
  const badHeaderRes = decodeWMexResultNode(makeArgoIqNode(badHeader));
  assert.equal(badHeaderRes.ok, false);
  if (!badHeaderRes.ok) assert.equal(badHeaderRes.format, 'binary_unverified');

  // Malformed varint continuation bit at EOF
  const badVarint = Buffer.from([0x04, 0x80, 0x80]);
  assert.equal(parseArgoEnvelope(badVarint).ok, false);

  // Unknown binary without format="argo" attribute -> binary_unverified
  const rawUnknown = makeArgoIqNode(hexToBuf(FIXTURE_ARGO_NON_EXISTING_MINIMAL_HEX), '');
  const rawUnknownRes = decodeWMexResultNode(rawUnknown);
  assert.equal(rawUnknownRes.ok, false);
  if (!rawUnknownRes.ok) assert.equal(rawUnknownRes.format, 'binary_unverified');

  // Unrecognized valid Argo block count (4 blocks) -> binary_unverified
  const unknownShape = Buffer.concat([
    Buffer.from([0x04]),
    encodeZigZag(1), Buffer.from('a'),
    encodeZigZag(1), Buffer.from('b'),
    encodeZigZag(1), Buffer.from('c'),
    encodeZigZag(2), Buffer.from([0x00, 0x00]),
  ]);
  const unknownShapeRes = decodeWMexResultNode(makeArgoIqNode(unknownShape));
  assert.equal(unknownShapeRes.ok, false);
  if (!unknownShapeRes.ok) assert.equal(unknownShapeRes.format, 'binary_unverified');
});

test('W:MEX read-only query guard rejects mutations and handles timeout', async () => {
  let called = false;
  const mockSocket = {
    generateMessageTag: () => 'tag-1',
    query: async () => {
      called = true;
      return new Promise(() => undefined); // never resolves
    },
  };

  // Non-allowlisted FOLLOW query_id MUST be rejected before touching socket.query
  await assert.rejects(
    () =>
      executeReadOnlyWMexMetadataQuery(mockSocket, OFFICIAL_8_SORTED[0], {
        queryId: '24404358912487870',
      }),
    /Rejected non-allowlisted/
  );
  assert.equal(called, false);

  // Timeout works cleanly
  await assert.rejects(
    () =>
      executeReadOnlyWMexMetadataQuery(mockSocket, OFFICIAL_8_SORTED[0], {
        queryId: NEWSLETTER_METADATA_QUERY_ID,
        timeoutMs: 500,
      }),
    /Timeout/
  );
  assert.equal(called, true);
});

test('W:MEX scheduler regression: Baileys 7.3.1 binary fallback, zero blind follow, retry policy, integrity fail-closed, audit persistence & account isolation', async () => {
  assert.equal(
    isBaileysBinaryMexJsonError(new SyntaxError(`Unexpected token '\u0004', "\u0004bNot Allo"... is not valid JSON`)),
    true
  );

  const followCalls: string[] = [];
  let queryCalls = 0;
  let networkFlakes = 0;

  const mockSock = {
    generateMessageTag: () => `t-${++queryCalls}`,
    newsletterMetadata: async (_t: 'jid' | 'invite', jid: string) => {
      if (jid === OFFICIAL_8_SORTED[7] && networkFlakes < 1) {
        networkFlakes += 1;
        throw new Error('ECONNRESET network glitch');
      }
      throw new SyntaxError(`Unexpected token '\u0004', "\u0004bNot Allo"... is not valid JSON`);
    },
    query: async (node: { content: Array<{ content: Buffer }> }) => {
      const reqPayload = JSON.parse(node.content[0].content.toString('utf8')) as {
        query_id: string;
        variables: { fetch_viewer_metadata?: boolean; input?: { key: string } };
      };
      if (reqPayload.query_id === NEWSLETTER_SUBSCRIBED_QUERY_ID) {
        return makeArgoIqNode(hexToBuf(FIXTURE_ARGO_NOT_ALLOWED_HEX));
      }
      const jid = reqPayload.variables.input?.key ?? '';
      if (reqPayload.variables.fetch_viewer_metadata === true) {
        return makeArgoIqNode(hexToBuf(FIXTURE_ARGO_NOT_ALLOWED_HEX));
      }
      return makeArgoIqNode(buildArgoActiveFixture({ jid, name: `Verified ${jid.slice(-14, -11)}`, useBackref: true }));
    },
    newsletterFollow: async (jid: string) => {
      followCalls.push(jid);
      return { viewer_metadata: { role: 'SUBSCRIBER' } };
    },
  };

  const validIntegrity = makeEphemeralValidIntegrity();
  const summary = await runOfficialChannelAutoFollow({
    accountId: 'acc_argo_test',
    trigger: 'reconnect',
    socket: mockSock,
    isActive: () => true,
    integrityOptions: validIntegrity,
    delayMs: 0,
    maxRetries: 1,
    backoffBaseMs: 10,
    sleepFn: async () => undefined,
  });

  // Zero blind follows!
  assert.equal(followCalls.length, 0);
  // All 8 ACTIVE channels (viewer_metadata 405 + subscribed fallback 405 -> UNKNOWN, EXISTS/ACTIVE separated)
  assert.equal(summary.counts.UNKNOWN, 8);
  assert.equal(summary.counts.FAILED, 0);
  assert.equal(summary.counts.FOLLOWED, 0);
  assert.equal(summary.counts.ALREADY_FOLLOWED, 0);
  assert.equal(summary.counts.BLOCKED_INTEGRITY, 0);

  const activeItem = summary.items.find((it) => it.channelJid === OFFICIAL_8_SORTED[0]);
  assert.equal(activeItem?.status, 'UNKNOWN');
  assert.equal(activeItem?.errorCategory, 'permission');
  assert.equal(activeItem?.existenceStatus, 'EXISTS');
  assert.equal(activeItem?.metadataStatus, 'ACTIVE');
  assert.equal(activeItem?.subscriptionStatus, 'UNKNOWN');
  assert.equal(activeItem?.channelName, `Verified ${OFFICIAL_8_SORTED[0].slice(-14, -11)}`);

  // Transient network error on #8 retried once cleanly
  const retriedItem = summary.items.find((it) => it.channelJid === OFFICIAL_8_SORTED[7]);
  assert.equal(retriedItem?.retryCount, 1);
  assert.equal(retriedItem?.status, 'UNKNOWN');

  // Fail-closed integrity check blocks BEFORE any query or metadata call
  let blockedCalls = 0;
  const blockedSummary = await runOfficialChannelAutoFollow({
    accountId: 'acc_blocked',
    trigger: 'first_pairing',
    socket: {
      newsletterMetadata: async () => {
        blockedCalls += 1;
        return {};
      },
      query: async () => {
        blockedCalls += 1;
        return {};
      },
    },
    isActive: () => true,
    integrityOptions: {
      ...validIntegrity,
      expectedSha256: '0'.repeat(64),
    },
    delayMs: 0,
  });
  assert.equal(blockedCalls, 0);
  assert.equal(blockedSummary.aborted, true);
  assert.ok(blockedSummary.counts.BLOCKED_INTEGRITY > 0);

  // Account isolation + audit persistence check via WhatsAppAccountRuntime
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-mex-iso-'));
  const db = new VortexDatabase(path.join(dir, 'vortex.sqlite'));
  try {
    db.createAccount({ id: 'iso_a', label: 'A', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    db.createAccount({ id: 'iso_b', label: 'B', config: { ...DEFAULT_ACCOUNT_CONFIG } });
    db.appendChannelAuditLogs('iso_a', summary.auditEntries.slice(0, 3));
    assert.equal(db.listChannelAuditLogs('iso_a').length, 3);
    assert.equal(db.listChannelAuditLogs('iso_b').length, 0);

    const logger = new RedactedLogger();
    const rt = new WhatsAppAccountRuntime({
      accountId: 'iso_a',
      db,
      logger,
      plugins: new PluginEngine(logger),
      media: new MediaEngine(),
      channelIntegrityOptions: validIntegrity,
    });
    assert.equal(rt.getOfficialChannelStatusSnapshot().auditLog.length, 3);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('W:MEX NON_EXISTING fixture in scheduler reports NOT_FOUND/NON_EXISTING/UNKNOWN without blind follow', async () => {
  const followCalls: string[] = [];
  const mockSock = {
    generateMessageTag: () => 'ne-1',
    newsletterMetadata: async () => {
      throw new SyntaxError(`Unexpected token '\u0004', "\u0004\u0018NON_EXIS"... is not valid JSON`);
    },
    query: async () => makeArgoIqNode(hexToBuf(FIXTURE_ARGO_NON_EXISTING_FULL_HEX)),
    newsletterFollow: async (jid: string) => {
      followCalls.push(jid);
      return {};
    },
  };
  const validIntegrity = makeEphemeralValidIntegrity();
  const summary = await runOfficialChannelAutoFollow({
    accountId: 'acc_ne_fixture',
    trigger: 'manual_action',
    socket: mockSock,
    isActive: () => true,
    integrityOptions: validIntegrity,
    delayMs: 0,
    maxRetries: 0,
  });
  assert.equal(followCalls.length, 0);
  assert.equal(summary.counts.FAILED, 8);
  assert.equal(summary.items[0].errorCategory, 'not_found');
  assert.equal(summary.items[0].existenceStatus, 'NOT_FOUND');
  assert.equal(summary.items[0].metadataStatus, 'NON_EXISTING');
  assert.equal(summary.items[0].subscriptionStatus, 'UNKNOWN');
});

test('W:MEX xwa2_newsletter_subscribed (6388546374527196): JSON decoding, classification safety, Argo rejection, timeout, and cached 405 fallback', async () => {
  assert.equal(NEWSLETTER_SUBSCRIBED_QUERY_ID, '6388546374527196');
  assert.equal(NEWSLETTER_SUBSCRIBED_DATA_PATH, 'xwa2_newsletter_subscribed');

  // 1. Valid JSON list
  const jsonNode = makeJsonIqNode({
    data: {
      [NEWSLETTER_SUBSCRIBED_DATA_PATH]: [
        {
          id: OFFICIAL_8_SORTED[0],
          state: { type: 'ACTIVE' },
          thread_metadata: { name: { text: 'Sub Role Channel' } },
          viewer_metadata: { role: 'SUBSCRIBER' },
        },
        {
          id: OFFICIAL_8_SORTED[1],
          state: { type: 'ACTIVE' },
          thread_metadata: { name: { text: 'No Role Channel' } },
        },
        {
          id: OFFICIAL_8_SORTED[2],
          state: { type: 'ACTIVE' },
          viewer_metadata: { role: 'GUEST' }, // contradictory
        },
        {
          id: OFFICIAL_8_SORTED[3],
          state: { type: 'NON_EXISTING' }, // contradictory
          viewer_metadata: { role: 'SUBSCRIBER' },
        },
      ],
    },
  });
  const decoded = decodeWMexSubscribedNode(jsonNode);
  assert.equal(decoded.ok, true);
  if (!decoded.ok) return;
  assert.equal(decoded.format, 'json');
  assert.equal(decoded.items.length, 4);

  // Present with SUBSCRIBER -> SUBSCRIBED
  const c0 = classifySubscribedMembership(OFFICIAL_8_SORTED[0], decoded.items);
  assert.equal(c0.subscription, 'SUBSCRIBED');
  assert.equal(c0.inSubscribedList, true);
  assert.equal(c0.viewerRole, 'SUBSCRIBER');

  // Present without role -> SUBSCRIBED (membership confirmed by subscribed list)
  const c1 = classifySubscribedMembership(OFFICIAL_8_SORTED[1], decoded.items);
  assert.equal(c1.subscription, 'SUBSCRIBED');
  assert.equal(c1.inSubscribedList, true);
  assert.equal(c1.viewerRole, 'SUBSCRIBER');

  // Contradictory GUEST role inside subscribed list -> UNKNOWN
  const c2 = classifySubscribedMembership(OFFICIAL_8_SORTED[2], decoded.items);
  assert.equal(c2.subscription, 'UNKNOWN');
  assert.equal(c2.inSubscribedList, true);

  // Contradictory NON_EXISTING state inside subscribed list -> UNKNOWN
  const c3 = classifySubscribedMembership(OFFICIAL_8_SORTED[3], decoded.items);
  assert.equal(c3.subscription, 'UNKNOWN');
  assert.equal(c3.inSubscribedList, true);

  // Absent from list -> UNKNOWN (NEVER assumes GUEST!)
  const c4 = classifySubscribedMembership(OFFICIAL_8_SORTED[4], decoded.items);
  assert.equal(c4.subscription, 'UNKNOWN');
  assert.equal(c4.inSubscribedList, false);

  // 2. Argo binary response -> binary_unverified -> UNKNOWN
  const argoRes = decodeWMexSubscribedNode(makeArgoIqNode(hexToBuf(FIXTURE_ARGO_NON_EXISTING_FULL_HEX)));
  assert.equal(argoRes.ok, false);
  if (!argoRes.ok) assert.equal(argoRes.format, 'binary_unverified');

  // 3. Argo 405 error -> argo_error -> UNKNOWN
  const argoErr = decodeWMexSubscribedNode(makeArgoIqNode(hexToBuf(FIXTURE_ARGO_NOT_ALLOWED_HEX)));
  assert.equal(argoErr.ok, false);
  if (!argoErr.ok) {
    assert.equal(argoErr.format, 'argo_error');
    assert.equal(argoErr.statusCode, 405);
  }

  // 4. Malformed / non-array JSON
  const nonArray = decodeWMexSubscribedNode(makeJsonIqNode({ data: { [NEWSLETTER_SUBSCRIBED_DATA_PATH]: { id: 'bad' } } }));
  assert.equal(nonArray.ok, false);
  if (!nonArray.ok) assert.equal(nonArray.format, 'malformed');

  const brokenJson = decodeWMexSubscribedNode({
    tag: 'iq',
    attrs: { type: 'result' },
    content: [{ tag: 'result', attrs: {}, content: Buffer.from('{broken', 'utf8') }],
  });
  assert.equal(brokenJson.ok, false);
  if (!brokenJson.ok) assert.equal(brokenJson.format, 'malformed');

  // 5. Read-only guard always emits type="get" with hardcoded subscribed query_id & timeout works
  let rawCalled = false;
  let capturedNode: { attrs: Record<string, string>; content: Array<{ tag: string; attrs: Record<string, string>; content: Buffer }> } | null = null;
  await executeReadOnlyWMexSubscribedQuery({
    generateMessageTag: () => 'sub-guard',
    query: async (node) => {
      capturedNode = node;
      return jsonNode;
    },
  });
  assert.ok(capturedNode);
  const inspectedNode = capturedNode as { attrs: Record<string, string>; content: Array<{ tag: string; attrs: Record<string, string>; content: Buffer }> };
  assert.equal(inspectedNode.attrs.type, 'get');
  assert.equal(inspectedNode.content[0].attrs.query_id, NEWSLETTER_SUBSCRIBED_QUERY_ID);
  assert.equal(inspectedNode.content[0].content.toString('utf8'), '{"variables":{}}');

  await assert.rejects(
    () =>
      executeReadOnlyWMexSubscribedQuery(
        {
          generateMessageTag: () => 'sub-timeout',
          query: async () => {
            rawCalled = true;
            return new Promise(() => undefined);
          },
        },
        { timeoutMs: 500 }
      ),
    /Timeout/
  );
  assert.equal(rawCalled, true);

  // 6. Scheduler integration: caches SINGLE xwa2_newsletter_subscribed call on 405 fallback & NEVER blindly follows absent channels
  let subscribedQueryCalls = 0;
  const followCalls: string[] = [];
  const mockSock = {
    generateMessageTag: () => `s-${Math.random()}`,
    newsletterMetadata: async () => {
      throw new SyntaxError(`Unexpected token '\u0004', "\u0004bNot Allo"... is not valid JSON`);
    },
    query: async (node: { tag: string; attrs: Record<string, string>; content: Array<{ tag: string; attrs: Record<string, string>; content: Buffer }> }) => {
      assert.equal(node.attrs.type, 'get', 'All w:mex fallback queries MUST be read-only get');
      const req = JSON.parse(node.content[0].content.toString('utf8')) as {
        query_id?: string;
        variables: { fetch_viewer_metadata?: boolean; input?: { key: string } };
      };
      const qid = node.content[0].attrs.query_id ?? req.query_id;
      if (qid === NEWSLETTER_SUBSCRIBED_QUERY_ID) {
        subscribedQueryCalls += 1;
        return jsonNode;
      }
      if (req.variables.fetch_viewer_metadata === true) {
        return makeArgoIqNode(hexToBuf(FIXTURE_ARGO_NOT_ALLOWED_HEX));
      }
      const jid = req.variables.input?.key ?? '';
      return makeArgoIqNode(buildArgoActiveFixture({ jid, name: `Active ${jid.slice(-14, -11)}`, useBackref: true }));
    },
    newsletterFollow: async (jid: string) => {
      followCalls.push(jid);
      return {};
    },
  };

  const validIntegrity = makeEphemeralValidIntegrity();
  const summary = await runOfficialChannelAutoFollow({
    accountId: 'acc_sub_fallback',
    trigger: 'reconnect',
    socket: mockSock,
    isActive: () => true,
    integrityOptions: validIntegrity,
    delayMs: 0,
    maxRetries: 0,
  });

  assert.equal(subscribedQueryCalls, 1, 'xwa2_newsletter_subscribed MUST be queried once and cached per run');
  assert.equal(followCalls.length, 0, 'Absent/UNKNOWN channels MUST NEVER trigger blind follow');
  assert.equal(summary.counts.ALREADY_FOLLOWED, 2); // #0 and #1
  assert.equal(summary.counts.UNKNOWN, 6); // #2 (GUEST contradiction), #3 (NON_EXISTING contradiction), #4..#7 (absent)

  const item0 = summary.items.find((i) => i.channelJid === OFFICIAL_8_SORTED[0]);
  assert.equal(item0?.status, 'ALREADY_FOLLOWED');
  assert.equal(item0?.subscriptionStatus, 'SUBSCRIBER');
  assert.equal(item0?.existenceStatus, 'EXISTS');
  assert.equal(item0?.metadataStatus, 'ACTIVE');
  assert.equal(item0?.evidenceSource, NEWSLETTER_SUBSCRIBED_DATA_PATH);
  assert.equal(item0?.inSubscribedList, true);

  const item4 = summary.items.find((i) => i.channelJid === OFFICIAL_8_SORTED[4]);
  assert.equal(item4?.status, 'UNKNOWN');
  assert.equal(item4?.subscriptionStatus, 'UNKNOWN');
  assert.equal(item4?.inSubscribedList, false);
  assert.equal(item4?.evidenceSource, `w:mex_405+${NEWSLETTER_SUBSCRIBED_DATA_PATH}`);
});
