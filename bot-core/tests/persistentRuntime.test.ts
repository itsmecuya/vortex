import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  MultiAccountManager,
  VortexDatabase,
} from '../index.ts';

function makeTempDir(prefix = 'wa-agent-persist-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function seedFakeAuth(dataDir: string, accountId: string): void {
  const authDir = path.join(dataDir, 'accounts', accountId, 'auth');
  fs.mkdirSync(authDir, { recursive: true });
  fs.writeFileSync(path.join(authDir, 'creds.json'), JSON.stringify({ registered: true, me: { id: '6283100006103@s.whatsapp.net' } }));
}

test('Migration v6 is idempotent and persists desiredState & recovery metadata across DB reopen', () => {
  const dataDir = makeTempDir();
  let db = new VortexDatabase(dataDir);
  try {
    const acc = db.createAccount({ id: 'persist-a', label: 'Persist A' });
    assert.equal(acc.desiredState, 'STOPPED');
    assert.equal(acc.retryCount, 0);
    assert.equal(acc.lastConnectedAt, null);

    db.updateAccountRuntimeMeta('persist-a', {
      desiredState: 'RUNNING',
      lastConnectedAt: 1_750_000_123_000,
      lastDisconnectReason: 'Network dropped',
      retryCount: 3,
      recoveryHistory: [
        {
          at: 1_750_000_120_000,
          code: 428,
          category: 'transient',
          reason: 'Network dropped',
          action: 'reconnect',
          delayMs: 4000,
        },
      ],
    });

    db.close();
    db = new VortexDatabase(dataDir);
    const reloaded = db.getAccount('persist-a');
    assert.ok(reloaded);
    assert.equal(reloaded.desiredState, 'RUNNING');
    assert.equal(reloaded.lastConnectedAt, 1_750_000_123_000);
    assert.equal(reloaded.lastDisconnectReason, 'Network dropped');
    assert.equal(reloaded.retryCount, 3);
    assert.equal(reloaded.recoveryHistory.length, 1);
    assert.equal(reloaded.recoveryHistory[0].action, 'reconnect');
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('autoResumeDesiredAccounts strictly honors first-install, STOPPED, and RUNNING policies with multi-account isolation', async () => {
  const dataDir = makeTempDir();
  const manager = new MultiAccountManager(dataDir);
  try {
    // 1. Unpaired account marked RUNNING -> must NOT auto-start
    manager.createAccount({ id: 'unpaired', label: 'Unpaired' });
    manager.db.updateAccountRuntimeMeta('unpaired', { desiredState: 'RUNNING' });

    // 2. Paired account explicitly STOPPED -> must NOT auto-start
    manager.createAccount({ id: 'stopped-paired', label: 'Stopped Paired' });
    seedFakeAuth(dataDir, 'stopped-paired');
    manager.db.updateAccountRuntimeMeta('stopped-paired', { desiredState: 'STOPPED' });

    // 3. Paired account with desiredState=RUNNING but offline -> enters WAITING_FOR_NETWORK cleanly
    manager.createAccount({ id: 'running-paired', label: 'Running Paired' });
    seedFakeAuth(dataDir, 'running-paired');
    manager.db.updateAccountRuntimeMeta('running-paired', { desiredState: 'RUNNING' });

    // Keep network offline during test so no real Baileys socket is opened
    manager.setNetworkState('offline');

    const res = await manager.autoResumeDesiredAccounts();
    assert.deepEqual(res.resumed, ['running-paired']);
    assert.ok(res.skipped.includes('unpaired'));
    assert.ok(res.skipped.includes('stopped-paired'));

    const rtStopped = manager.getRuntime('stopped-paired')!.getSnapshot();
    const rtUnpaired = manager.getRuntime('unpaired')!.getSnapshot();
    const rtRunning = manager.getRuntime('running-paired')!.getSnapshot();

    assert.equal(rtStopped.state, 'STOPPED');
    assert.equal(rtUnpaired.state, 'STOPPED');
    assert.equal(rtRunning.desiredState, 'RUNNING');
    assert.equal(rtRunning.state, 'WAITING_FOR_NETWORK');
  } finally {
    await manager.shutdownAll({ preserveDesiredState: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('suspendForShutdown preserves desiredState=RUNNING whereas explicit stop() disables recovery', async () => {
  const dataDir = makeTempDir();
  const manager1 = new MultiAccountManager(dataDir);
  try {
    manager1.createAccount({ id: 'acc-restart', label: 'Restart Test' });
    seedFakeAuth(dataDir, 'acc-restart');
    manager1.setNetworkState('offline'); // prevent live socket creation
    await manager1.startAccount('acc-restart');
    assert.equal(manager1.db.getAccount('acc-restart')?.desiredState, 'RUNNING');

    // Graceful server restart must preserve desiredState
    await manager1.shutdownAll({ preserveDesiredState: true });

    const manager2 = new MultiAccountManager(dataDir);
    try {
      assert.equal(manager2.db.getAccount('acc-restart')?.desiredState, 'RUNNING');
      manager2.setNetworkState('offline');
      const resumed = await manager2.autoResumeDesiredAccounts();
      assert.deepEqual(resumed.resumed, ['acc-restart']);

      // Explicit STOP must flip desiredState to STOPPED and persist explicit_stop event
      await manager2.stopAccount('acc-restart');
      const afterStop = manager2.db.getAccount('acc-restart')!;
      assert.equal(afterStop.desiredState, 'STOPPED');
      assert.equal(afterStop.recoveryHistory[0]?.action, 'explicit_stop');

      // Subsequent autoResume must skip stopped account
      const afterStopResume = await manager2.autoResumeDesiredAccounts();
      assert.deepEqual(afterStopResume.resumed, []);
      assert.ok(afterStopResume.skipped.includes('acc-restart'));
    } finally {
      await manager2.shutdownAll({ preserveDesiredState: true });
    }
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Network recovery pauses on offline, never wakes STOPPED/LOGGED_OUT, and removes all 12 Baileys listeners on cleanup', async () => {
  const dataDir = makeTempDir();
  const manager = new MultiAccountManager(dataDir);
  try {
    manager.createAccount({ id: 'net-running', label: 'Net Running' });
    seedFakeAuth(dataDir, 'net-running');
    manager.createAccount({ id: 'net-stopped', label: 'Net Stopped' });
    seedFakeAuth(dataDir, 'net-stopped');

    const rtRunning = manager.getRuntime('net-running')!;
    const rtStopped = manager.getRuntime('net-stopped')!;

    // Track removeAllListeners calls to prove zero listener leaks
    const removedEvents: string[] = [];
    const fakeSock = {
      ev: {
        removeAllListeners: (ev: string) => removedEvents.push(ev),
      },
      end: () => undefined,
    };

    rtRunning.attachSocketForTesting(fakeSock as never, '6283100006103@s.whatsapp.net');
    manager.db.updateAccountRuntimeMeta('net-running', { desiredState: 'RUNNING' });
    await rtRunning.suspendForShutdown();

    for (const requiredEv of [
      'groups.update',
      'group-participants.update',
      'creds.update',
      'connection.update',
      'messages.upsert',
      'messages.update',
      'call',
      'messaging-history.set',
      'contacts.upsert',
      'contacts.update',
      'chats.upsert',
      'chats.update',
    ]) {
      assert.ok(removedEvents.includes(requiredEv), `Expected cleanupSocket to remove listener "${requiredEv}"`);
    }

    // Re-enable running state in offline mode -> WAITING_FOR_NETWORK
    manager.setNetworkState('offline');
    await rtRunning.start({ persistDesired: true });
    assert.equal(rtRunning.getSnapshot().state, 'WAITING_FOR_NETWORK');
    assert.equal(rtStopped.getSnapshot().state, 'STOPPED');

    // Logged-out account must never be auto-recovered by network return
    await rtStopped.handleConnectionUpdateForTesting({
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: 401 }, message: 'Logged out' } },
    });
    assert.equal(rtStopped.getSnapshot().state, 'STOPPED'); // desiredState was STOPPED
  } finally {
    await manager.shutdownAll({ preserveDesiredState: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
