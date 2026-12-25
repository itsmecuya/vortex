import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { timingSafeTokenEqual } from '../security.ts';
import { createApp } from '../../server.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function withServer(
  envToken: string | undefined,
  fn: (baseUrl: string, shutdown: () => Promise<void>) => Promise<void>
): Promise<void> {
  const prev = process.env.VORTEX_API_TOKEN;
  if (envToken === undefined) {
    delete process.env.VORTEX_API_TOKEN;
  } else {
    process.env.VORTEX_API_TOKEN = envToken;
  }

  const dataDir = makeTempDir('wa-agent-sec-');
  const { app, manager } = await createApp({ dataDir, skipFrontend: true });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  const shutdown = async () => {
    await manager.shutdownAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  try {
    await fn(baseUrl, shutdown);
  } finally {
    try {
      await shutdown();
    } catch {
      // already closed
    }
    if (prev === undefined) {
      delete process.env.VORTEX_API_TOKEN;
    } else {
      process.env.VORTEX_API_TOKEN = prev;
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

const PROTECTED_ROUTE_PROBES: Array<{ method: string; path: string; body?: string }> = [
  { method: 'POST', path: '/api/auth/verify' },
  { method: 'GET', path: '/api/system/status' },
  { method: 'GET', path: '/api/system/dependencies' },
  { method: 'GET', path: '/api/parity/inventory' },
  { method: 'GET', path: '/api/events' },
  { method: 'GET', path: '/api/accounts' },
  { method: 'POST', path: '/api/accounts', body: JSON.stringify({ label: 'Unauth' }) },
  { method: 'POST', path: '/api/accounts/test/start' },
  { method: 'POST', path: '/api/accounts/test/stop' },
  { method: 'POST', path: '/api/accounts/test/pairing-code', body: JSON.stringify({ phoneNumber: '628123456789' }) },
  { method: 'POST', path: '/api/accounts/test/logout' },
  { method: 'DELETE', path: '/api/accounts/test' },
  { method: 'GET', path: '/api/accounts/test/chats' },
  { method: 'GET', path: '/api/accounts/test/media/item1' },
  { method: 'GET', path: '/api/accounts/test/view-once-status' },
  { method: 'GET', path: '/api/accounts/test/automations' },
  { method: 'GET', path: '/api/accounts/test/plugins' },
  { method: 'GET', path: '/api/accounts/test/channels' },
  { method: 'POST', path: '/api/accounts/test/channels/inspect' },
  { method: 'POST', path: '/api/accounts/test/channels/follow', body: JSON.stringify({ confirm: true }) },
  { method: 'GET', path: '/api/channels/policy' },
  { method: 'GET', path: '/api/accounts/test/contacts' },
  { method: 'GET', path: '/api/accounts/test/sync-status' },
  { method: 'GET', path: '/api/accounts/test/vault' },
  { method: 'GET', path: '/api/logs' },
  { method: 'DELETE', path: '/api/logs' },
  { method: 'GET', path: '/api/android/manifest' },
  { method: 'POST', path: '/api/android/export', body: '{}' },
];

test('Security: timingSafeTokenEqual compares safely across equal, unequal, and mismatched lengths', () => {
  assert.equal(timingSafeTokenEqual('abc-123', 'abc-123'), true);
  assert.equal(timingSafeTokenEqual('abc-123', 'abc-124'), false);
  assert.equal(timingSafeTokenEqual('short', 'much-longer-secret-value'), false);
});

test('Security: server fails closed with 401 on all protected routes when VORTEX_API_TOKEN is unset', async () => {
  await withServer(undefined, async (baseUrl) => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('cache-control'), 'no-store');
    const health = (await healthRes.json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(health).sort(), [
      'appName',
      'authConfigured',
      'authRequired',
      'ok',
      'version',
    ]);
    assert.equal(health.ok, true);
    assert.equal(health.authRequired, true);
    assert.equal(health.authConfigured, false);

    for (const probe of PROTECTED_ROUTE_PROBES) {
      const res = await fetch(`${baseUrl}${probe.path}`, {
        method: probe.method,
        headers: probe.body ? { 'Content-Type': 'application/json' } : undefined,
        body: probe.body,
      });
      assert.equal(res.status, 401, `Expected 401 for ${probe.method} ${probe.path} when unconfigured`);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const data = (await res.json()) as { code?: string };
      assert.equal(data.code, 'AUTH_NOT_CONFIGURED');
    }
  });
});

test('Security: Bearer-only enforcement rejects missing, query-param, x-vortex-token, and invalid tokens without leaking secrets', async () => {
  const configured = crypto.randomBytes(24).toString('hex');
  const badToken = 'wrong-token-value-never-echo';

  await withServer(configured, async (baseUrl) => {
    // Health reports configured without leaking token or sensitive data
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthText = await healthRes.text();
    assert.equal(healthText.includes(configured), false);
    const health = JSON.parse(healthText) as Record<string, unknown>;
    assert.equal(health.authRequired, true);
    assert.equal(health.authConfigured, true);
    assert.equal('db' in health, false);
    assert.equal('binaries' in health, false);
    assert.equal('node' in health, false);

    // Every sensitive route group rejects missing token with 401
    for (const probe of PROTECTED_ROUTE_PROBES) {
      const res = await fetch(`${baseUrl}${probe.path}`, {
        method: probe.method,
        headers: probe.body ? { 'Content-Type': 'application/json' } : undefined,
        body: probe.body,
      });
      assert.equal(res.status, 401, `Expected 401 without token on ${probe.method} ${probe.path}`);
    }

    // Query param token MUST be rejected
    const queryRes = await fetch(`${baseUrl}/api/accounts?token=${encodeURIComponent(configured)}`);
    assert.equal(queryRes.status, 401);

    // Legacy x-vortex-token header MUST be rejected
    const legacyHeaderRes = await fetch(`${baseUrl}/api/accounts`, {
      headers: { 'x-vortex-token': configured },
    });
    assert.equal(legacyHeaderRes.status, 401);

    // Invalid Bearer token MUST return 401 and never leak either token
    const invalidRes = await fetch(`${baseUrl}/api/accounts`, {
      headers: { Authorization: `Bearer ${badToken}` },
    });
    assert.equal(invalidRes.status, 401);
    const invalidText = await invalidRes.text();
    assert.equal(invalidText.includes(configured), false);
    assert.equal(invalidText.includes(badToken), false);
    assert.equal((JSON.parse(invalidText) as { code?: string }).code, 'INVALID_TOKEN');

    // Valid Bearer token succeeds across login verify and authorized API calls
    const authHeaders = { Authorization: `Bearer ${configured}` };
    const verifyRes = await fetch(`${baseUrl}/api/auth/verify`, { method: 'POST', headers: authHeaders });
    assert.equal(verifyRes.status, 200);
    assert.deepEqual(await verifyRes.json(), { ok: true, authenticated: true });

    const accRes = await fetch(`${baseUrl}/api/accounts`, { headers: authHeaders });
    assert.equal(accRes.status, 200);
    assert.equal(accRes.headers.get('cache-control'), 'no-store');

    const statusRes = await fetch(`${baseUrl}/api/system/status`, { headers: authHeaders });
    assert.equal(statusRes.status, 200);

    const policyRes = await fetch(`${baseUrl}/api/channels/policy`, { headers: authHeaders });
    assert.equal(policyRes.status, 200);

    // Token revocation / rotation invalidates previous session immediately
    process.env.VORTEX_API_TOKEN = crypto.randomBytes(24).toString('hex');
    const revokedRes = await fetch(`${baseUrl}/api/accounts`, { headers: authHeaders });
    assert.equal(revokedRes.status, 401);
  });
});
