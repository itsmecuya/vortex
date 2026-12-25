import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  createApp,
  extractHostname,
  isLoopbackAddress,
  isLoopbackHostname,
  resolveServerBindHost,
} from '../../server.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function withServer(
  options: { allowedHosts?: string[]; previewProxyMode?: boolean },
  fn: (baseUrl: string, port: number, dataDir: string) => Promise<void>
): Promise<void> {
  const dataDir = makeTempDir('wa-agent-sec-');
  const { app, manager } = await createApp({
    dataDir,
    skipFrontend: true,
    allowedHosts: options.allowedHosts,
    previewProxyMode: options.previewProxyMode ?? false,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await fn(baseUrl, port, dataDir);
  } finally {
    await manager.shutdownAll().catch(() => undefined);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

function rawHttpRequest(params: {
  port: number;
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: params.port,
        method: params.method ?? 'GET',
        path: params.path,
        headers: params.headers,
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data });
        });
      }
    );
    req.on('error', reject);
    if (params.body) {
      req.write(params.body);
    }
    req.end();
  });
}

test('Security: bind host defaults to loopback and refuses unauthenticated public mode outside preview proxy', () => {
  assert.equal(isLoopbackHostname('127.0.0.1'), true);
  assert.equal(isLoopbackHostname('localhost'), true);
  assert.equal(isLoopbackHostname('::1'), true);
  assert.equal(isLoopbackHostname('0.0.0.0'), false);
  assert.equal(isLoopbackAddress('::ffff:127.0.0.1'), true);
  assert.equal(isLoopbackAddress('192.168.1.50'), false);
  assert.equal(extractHostname('[::1]:3000'), '::1');
  assert.equal(extractHostname('localhost:3000'), 'localhost');

  const localBind = resolveServerBindHost({}, ['node', 'server.ts']);
  assert.deepEqual(localBind, { host: '127.0.0.1', previewProxyMode: false });

  assert.throws(
    () => resolveServerBindHost({ PUBLIC_MODE: 'true' }, ['node', 'server.ts']),
    /Public network mode is blocked/i
  );
  assert.throws(
    () => resolveServerBindHost({ WA_AGENT_PUBLIC: 'true' }, ['node', 'server.ts']),
    /Public network mode is blocked/i
  );
  assert.throws(
    () => resolveServerBindHost({ HOST: '0.0.0.0' }, ['node', 'server.ts']),
    /Refusing to bind unauthenticated API/i
  );
  assert.throws(
    () => resolveServerBindHost({}, ['node', 'server.ts', '--host', '0.0.0.0']),
    /Refusing to bind unauthenticated API/i
  );

  const previewBind = resolveServerBindHost(
    {
      APP_URL: 'https://preview.example.run.app',
      NG_ALLOWED_HOSTS: 'preview.example.run.app',
      GOOGLE_RUNTIME: 'nodejs22',
    },
    ['node', 'server.ts', '--host', '0.0.0.0']
  );
  assert.deepEqual(previewBind, { host: '0.0.0.0', previewProxyMode: true });
});

test('API access: Dashboard and Studio Inbox routes work locally without VORTEX_API_TOKEN or /api/auth/verify', async () => {
  await withServer({ previewProxyMode: false }, async (baseUrl, port) => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('cache-control'), 'no-store');
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('access-control-allow-origin'), null);
    const health = (await healthRes.json()) as Record<string, unknown>;
    assert.deepEqual(health, {
      ok: true,
      appName: 'WA AGENT',
      version: '1.0.0',
      accessMode: 'local-only',
    });

    // Legacy token verify endpoint is removed (pass same-origin header so it reaches routing)
    const verifyRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'wa-agent' },
    });
    assert.equal(verifyRes.status, 404);

    // Core Dashboard routes succeed without any Authorization header
    const statusRes = await fetch(`${baseUrl}/api/system/status`);
    assert.equal(statusRes.status, 200);
    const statusText = await statusRes.text();
    assert.equal(statusText.includes('AUTH_NOT_CONFIGURED'), false);

    const accountsRes = await fetch(`${baseUrl}/api/accounts`);
    assert.equal(accountsRes.status, 200);
    assert.equal(accountsRes.headers.get('access-control-allow-origin'), null);

    // Create an account and confirm Studio Inbox chats endpoint works without token
    const createRes = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/accounts',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: `http://127.0.0.1:${port}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'wa-agent',
      },
      body: JSON.stringify({ label: 'Local Test Account' }),
    });
    assert.equal(createRes.status, 201);
    const created = JSON.parse(createRes.body) as { account: { id: string } };

    const chatsRes = await fetch(`${baseUrl}/api/accounts/${created.account.id}/chats`);
    assert.equal(chatsRes.status, 200);
    const chatsData = (await chatsRes.json()) as { items: unknown[]; total: number };
    assert.equal(chatsData.total, 0);
    assert.deepEqual(chatsData.items, []);

    const logsRes = await fetch(`${baseUrl}/api/logs`);
    assert.equal(logsRes.status, 200);

    const policyRes = await fetch(`${baseUrl}/api/channels/policy`);
    assert.equal(policyRes.status, 200);

    // SSE stream opens without token
    const controller = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events`, {
      headers: { Accept: 'text/event-stream', 'X-Requested-With': 'wa-agent' },
      signal: controller.signal,
    });
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);
    controller.abort();
  });
});

test('Security: Host spoofing, cross-site Origin, null Origin, Referer mismatch, OPTIONS preflight, and CSRF probes are blocked', async () => {
  await withServer({ previewProxyMode: false }, async (_baseUrl, port) => {
    // Spoofed Host header (DNS rebinding protection)
    const badHost = await rawHttpRequest({
      port,
      path: '/api/accounts',
      headers: { Host: 'evil.example' },
    });
    assert.equal(badHost.status, 403);
    assert.equal((JSON.parse(badHost.body) as { code?: string }).code, 'HOST_NOT_ALLOWED');

    // Cross-site Origin on GET
    const badOriginGet = await rawHttpRequest({
      port,
      path: '/api/accounts',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: 'https://evil.example',
      },
    });
    assert.equal(badOriginGet.status, 403);
    assert.equal((JSON.parse(badOriginGet.body) as { code?: string }).code, 'ORIGIN_NOT_ALLOWED');

    // Cross-site Origin on POST
    const badOriginPost = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/accounts',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: 'https://evil.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ label: 'Blocked' }),
    });
    assert.equal(badOriginPost.status, 403);
    assert.equal((JSON.parse(badOriginPost.body) as { code?: string }).code, 'ORIGIN_NOT_ALLOWED');

    // Opaque null Origin
    const nullOrigin = await rawHttpRequest({
      port,
      path: '/api/system/status',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: 'null',
      },
    });
    assert.equal(nullOrigin.status, 403);
    assert.equal((JSON.parse(nullOrigin.body) as { code?: string }).code, 'ORIGIN_NOT_ALLOWED');

    // Sec-Fetch-Site: cross-site
    const crossSiteFetch = await rawHttpRequest({
      port,
      path: '/api/accounts',
      headers: {
        Host: `127.0.0.1:${port}`,
        'Sec-Fetch-Site': 'cross-site',
      },
    });
    assert.equal(crossSiteFetch.status, 403);
    assert.equal((JSON.parse(crossSiteFetch.body) as { code?: string }).code, 'CROSS_SITE_BLOCKED');

    // Mismatched Referer without Origin on state-changing POST
    const badReferer = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/accounts',
      headers: {
        Host: `127.0.0.1:${port}`,
        Referer: 'https://evil.example/form',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ label: 'Blocked' }),
    });
    assert.equal(badReferer.status, 403);
    assert.equal((JSON.parse(badReferer.body) as { code?: string }).code, 'ORIGIN_NOT_ALLOWED');

    // Browser-initiated POST missing Origin, Referer, same-origin Sec-Fetch-Site, and X-Requested-With
    const missingCsrfHeaders = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/accounts',
      headers: {
        Host: `127.0.0.1:${port}`,
        'Sec-Fetch-Mode': 'cors',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ label: 'Blocked' }),
    });
    assert.equal(missingCsrfHeaders.status, 403);
    assert.equal((JSON.parse(missingCsrfHeaders.body) as { code?: string }).code, 'CSRF_CHECK_FAILED');

    // OPTIONS preflight is rejected (no wildcard CORS)
    const preflight = await rawHttpRequest({
      port,
      method: 'OPTIONS',
      path: '/api/accounts',
      headers: {
        Host: `127.0.0.1:${port}`,
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.equal(preflight.status, 403);
    assert.equal(preflight.headers['access-control-allow-origin'], undefined);
  });
});

test('Security: preview-proxy mode allows exact allowed host/origin while still rejecting third-party origins', async () => {
  const allowedHost = 'ais-dev-test.asia-southeast1.run.app';
  await withServer({ previewProxyMode: true, allowedHosts: [allowedHost] }, async (_baseUrl, port) => {
    const okRes = await rawHttpRequest({
      port,
      path: '/api/health',
      headers: {
        Host: allowedHost,
        'X-Forwarded-Host': allowedHost,
        Origin: `https://${allowedHost}`,
        'Sec-Fetch-Site': 'same-origin',
      },
    });
    assert.equal(okRes.status, 200);
    assert.equal((JSON.parse(okRes.body) as { accessMode?: string }).accessMode, 'preview-proxy');

    const badOrigin = await rawHttpRequest({
      port,
      path: '/api/accounts',
      headers: {
        Host: allowedHost,
        'X-Forwarded-Host': allowedHost,
        Origin: 'https://attacker.example',
      },
    });
    assert.equal(badOrigin.status, 403);

    const badForwardedHost = await rawHttpRequest({
      port,
      path: '/api/accounts',
      headers: {
        Host: allowedHost,
        'X-Forwarded-Host': 'attacker.example',
      },
    });
    assert.equal(badForwardedHost.status, 403);
  });
});
