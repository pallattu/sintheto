import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { loadApps } from '../src/definition.mjs';
import { createAppServer } from '../src/server.mjs';
import {
  createCoordinatedStorage,
  StorageConflictError,
  WorkerLeaseError
} from '../src/storage-coordinated.mjs';
import { CollectionLimitError } from '../src/storage.mjs';

test('coordinated storage serializes concurrent updates, rejects stale versions, and transfers expired worker leases across restarts', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sintheto-coord-storage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let clock = Date.parse('2026-12-07T14:00:00Z');
  const storage = createCoordinatedStorage(dir, {
    leaseMs: 1000,
    lockTimeoutMs: 2000,
    now: () => clock
  });

  // 1. Concurrent updateAtomic writers preserve all 20 appends with zero lost updates.
  await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      storage.updateAtomic('entity', 'demo-app', 'items', rows => [
        ...rows,
        { id: 'item-' + i, seq: i }
      ]))
  );
  const { version, rows } = storage.readVersioned('entity', 'demo-app', 'items');
  assert.equal(rows.length, 20);
  assert.equal(version, 20);

  // 2. Optimistic saveVersioned succeeds with fresh version and rejects stale version without overwriting.
  const nextVer = storage.saveVersioned('entity', 'demo-app', 'items', [...rows, { id: 'item-20', seq: 20 }], 20);
  assert.equal(nextVer, 21);
  assert.throws(
    () => storage.saveVersioned('entity', 'demo-app', 'items', [{ id: 'stale-clobber' }], 20),
    err => err instanceof StorageConflictError && err.expectedVersion === 20 && err.actualVersion === 21
  );
  assert.equal(storage.readVersioned('entity', 'demo-app', 'items').rows.length, 21);

  // 3. Worker lease ownership: live worker A blocks worker B; crash + expiry lets worker B take over cleanly.
  const leaseA = storage.acquireWorkerLease('worker-a', { task: 'workflow-worker' });
  assert.equal(leaseA.acquired, true);
  const deniedB = storage.acquireWorkerLease('worker-b', { task: 'workflow-worker' });
  assert.equal(deniedB.acquired, false);
  assert.equal(deniedB.holder, 'worker-a');
  assert.throws(
    () => storage.acquireWorkerLease('worker-b', { task: 'workflow-worker', strict: true }),
    err => err instanceof WorkerLeaseError && err.holder === 'worker-a'
  );

  // Worker A renews while healthy.
  clock += 600;
  const renewed = storage.renewWorkerLease('worker-a', leaseA.token, { task: 'workflow-worker' });
  assert.equal(renewed.renewed, true);

  // Worker A stops renewing (crashes). Clock passes leaseMs -> restarted store / worker B reclaims lease.
  clock += 1200;
  const storageRestarted = createCoordinatedStorage(dir, {
    leaseMs: 1000,
    lockTimeoutMs: 2000,
    now: () => clock
  });
  const reclaimedB = storageRestarted.acquireWorkerLease('worker-b', { task: 'workflow-worker' });
  assert.equal(reclaimedB.acquired, true);
  assert.equal(reclaimedB.reclaimedFrom, 'worker-a');
  assert.throws(
    () => storageRestarted.renewWorkerLease('worker-a', leaseA.token, { task: 'workflow-worker' }),
    WorkerLeaseError
  );
  assert.deepEqual(
    storageRestarted.releaseWorkerLease('worker-b', reclaimedB.token, { task: 'workflow-worker' }),
    { released: true }
  );
});

test('coordinated storage works as drop-in provider for createAppServer across durable workflow restart recovery', async t => {
  const { workflowFields } = await import('../scripts/workflow-form-fixture.mjs');
  const { cpSync } = await import('node:fs');
  const { once } = await import('node:events');
  const { setTimeout: wait } = await import('node:timers/promises');

  const dir = mkdtempSync(join(tmpdir(), 'sintheto-coord-server-'));
  const appsDir = join(dir, 'apps');
  const dataDir = join(dir, 'data');
  mkdirSync(appsDir, { recursive: true });
  cpSync('apps/onboarding.json', join(appsDir, 'onboarding.json'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let clock = 100_000;
  const storage1 = createCoordinatedStorage(dataDir, { leaseMs: 1000, now: () => clock });
  const registry = createBuiltinRegistry();
  const server1 = createAppServer({
    directory: appsDir,
    registry,
    storage: storage1,
    workflow: { pollMs: 15, now: () => clock },
    getDefinitions: () => loadApps(appsDir, registry)
  });

  const ready1 = once(server1, 'listening');
  server1.listen(0, '127.0.0.1');
  await ready1;
  const origin1 = 'http://127.0.0.1:' + server1.address().port;

  const submitRes = await fetch(origin1 + '/onboarding/provision', {
    method: 'POST',
    headers: { origin: origin1 },
    body: new URLSearchParams({ text: 'Restart test laptop' }),
    redirect: 'manual'
  });
  assert.equal(submitRes.status, 303);
  await submitRes.text();

  const row = storage1.read('workflow', 'onboarding', 'provision')[0];
  const html = await (await fetch(origin1 + '/onboarding')).text();
  const actionPath = '/onboarding/provision/' + row.id;
  const approval = workflowFields(html, actionPath, { current: 'approval', next: 'hold' });
  const approveRes = await fetch(origin1 + actionPath, {
    method: 'POST',
    headers: { origin: origin1 },
    body: new URLSearchParams({ ...approval, approved: 'yes' }),
    redirect: 'manual'
  });
  assert.equal(approveRes.status, 303);
  await approveRes.text();
  await new Promise(resolve => server1.close(resolve));

  // Worker 1 holds lease, crashes while work is in hold/timer, clock passes timer & leaseMs.
  const lease1 = storage1.acquireWorkerLease('worker-1', { task: 'onboarding-worker' });
  assert.equal(lease1.acquired, true);
  clock += 5000;

  const storage2 = createCoordinatedStorage(dataDir, { leaseMs: 1000, now: () => clock });
  const lease2 = storage2.acquireWorkerLease('worker-2', { task: 'onboarding-worker' });
  assert.equal(lease2.acquired, true);
  assert.equal(lease2.reclaimedFrom, 'worker-1');

  const server2 = createAppServer({
    directory: appsDir,
    registry,
    storage: storage2,
    workflow: { pollMs: 15, now: () => clock },
    getDefinitions: () => loadApps(appsDir, registry)
  });
  const ready2 = once(server2, 'listening');
  server2.listen(0, '127.0.0.1');
  t.after(() => server2.listening ? new Promise(resolve => server2.close(resolve)) : undefined);
  await ready2;

  let finished;
  for (let i = 0; i < 40; i++) {
    finished = storage2.read('workflow', 'onboarding', 'provision')[0];
    if (finished?.state === 'ready' && finished?.run?.jobs?.[0]?.status === 'completed') break;
    await wait(15);
  }
  assert.equal(finished.state, 'ready');
  assert.equal(finished.run.jobs[0].status, 'completed');
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('SIN-514: writer paused past lock expiry cannot overwrite B committed via updateAtomic, and retries cleanly', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sintheto-sin514-atomic-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let clock = Date.parse('2026-12-07T14:00:00Z');
  const storage = createCoordinatedStorage(dir, { leaseMs: 100, lockTimeoutMs: 500, now: () => clock });

  const enteredA = deferred();
  const releaseA = deferred();

  const writerA = storage.updateAtomic('entity', 'demo-app', 'items', async rows => {
    enteredA.resolve();
    await releaseA.promise;
    return [...rows, { id: 'from-a-stale' }];
  });

  await enteredA.promise;
  clock += 150;

  const resultB = await storage.updateAtomic('entity', 'demo-app', 'items', rows => [
    ...rows,
    { id: 'from-b' }
  ]);
  assert.equal(resultB.version, 1);

  releaseA.resolve();
  await assert.rejects(
    writerA,
    err => err instanceof StorageConflictError &&
      err.code === 'STORAGE_CONFLICT' &&
      err.expectedVersion === 0 &&
      err.actualVersion === 1
  );

  const afterConflict = storage.readVersioned('entity', 'demo-app', 'items');
  assert.equal(afterConflict.version, 1);
  assert.deepEqual(afterConflict.rows, [{ id: 'from-b' }]);

  const retried = await storage.updateAtomic('entity', 'demo-app', 'items', rows => [
    ...rows,
    { id: 'from-a-retry' }
  ]);
  assert.equal(retried.version, 2);
  assert.deepEqual(storage.readVersioned('entity', 'demo-app', 'items').rows, [
    { id: 'from-b' },
    { id: 'from-a-retry' }
  ]);
});

test('SIN-514: writer paused past lock expiry cannot overwrite B committed via saveVersioned or save', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sintheto-sin514-save-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let clock = Date.parse('2026-12-07T14:00:00Z');
  const storage = createCoordinatedStorage(dir, { leaseMs: 100, lockTimeoutMs: 500, now: () => clock });

  // Case 1: B commits via saveVersioned after A's lock expires
  const enteredA1 = deferred();
  const releaseA1 = deferred();
  const writerA1 = storage.updateAtomic('entity', 'demo-app', 'items', async rows => {
    enteredA1.resolve();
    await releaseA1.promise;
    return [...rows, { id: 'stale-a1' }];
  });

  await enteredA1.promise;
  clock += 150;

  const verB1 = storage.saveVersioned('entity', 'demo-app', 'items', [{ id: 'from-saveVersioned' }], 0);
  assert.equal(verB1, 1);

  releaseA1.resolve();
  await assert.rejects(
    writerA1,
    err => err instanceof StorageConflictError && err.expectedVersion === 0 && err.actualVersion === 1
  );
  assert.deepEqual(storage.readVersioned('entity', 'demo-app', 'items'), {
    version: 1,
    rows: [{ id: 'from-saveVersioned' }]
  });

  // Case 2: B commits via unversioned save after A's lock expires
  const enteredA2 = deferred();
  const releaseA2 = deferred();
  const writerA2 = storage.updateAtomic('entity', 'demo-app', 'items', async rows => {
    enteredA2.resolve();
    await releaseA2.promise;
    return [...rows, { id: 'stale-a2' }];
  });

  await enteredA2.promise;
  clock += 150;

  storage.save('entity', 'demo-app', 'items', [{ id: 'from-save' }]);

  releaseA2.resolve();
  await assert.rejects(
    writerA2,
    err => err instanceof StorageConflictError && err.expectedVersion === 1 && err.actualVersion === 2
  );
  assert.deepEqual(storage.readVersioned('entity', 'demo-app', 'items'), {
    version: 2,
    rows: [{ id: 'from-save' }]
  });
});

test('SIN-514: expired writer resuming while B holds the reclaimed lock neither commits nor deletes B lock', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sintheto-sin514-overlap-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let clock = Date.parse('2026-12-07T14:00:00Z');
  const storage = createCoordinatedStorage(dir, { leaseMs: 100, lockTimeoutMs: 500, now: () => clock });

  const enteredA = deferred();
  const releaseA = deferred();
  const enteredB = deferred();
  const releaseB = deferred();

  const writerA = storage.updateAtomic('entity', 'demo-app', 'items', async rows => {
    enteredA.resolve();
    await releaseA.promise;
    return [...rows, { id: 'from-a' }];
  });

  await enteredA.promise;
  clock += 150;

  const writerB = storage.updateAtomic('entity', 'demo-app', 'items', async rows => {
    enteredB.resolve();
    await releaseB.promise;
    return [...rows, { id: 'from-b' }];
  });

  await enteredB.promise;
  releaseA.resolve();

  await assert.rejects(
    writerA,
    err => err instanceof StorageConflictError && err.expectedVersion === 0 && err.actualVersion === 0
  );

  // While B still holds the lock, a third writer C cannot acquire via saveVersioned
  assert.throws(
    () => storage.saveVersioned('entity', 'demo-app', 'items', [{ id: 'from-c' }], 0),
    StorageConflictError
  );

  releaseB.resolve();
  const resultB = await writerB;
  assert.equal(resultB.version, 1);
  assert.deepEqual(storage.readVersioned('entity', 'demo-app', 'items'), {
    version: 1,
    rows: [{ id: 'from-b' }]
  });
});

test('SIN-514: writer paused past lock expiry cannot commit even with no intervening writer', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sintheto-sin514-solo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let clock = Date.parse('2026-12-07T14:00:00Z');
  const storage = createCoordinatedStorage(dir, { leaseMs: 100, lockTimeoutMs: 500, now: () => clock });

  const enteredA = deferred();
  const releaseA = deferred();

  const writerA = storage.updateAtomic('entity', 'demo-app', 'items', async rows => {
    enteredA.resolve();
    await releaseA.promise;
    return [...rows, { id: 'expired-solo' }];
  });

  await enteredA.promise;
  clock += 150;
  releaseA.resolve();

  await assert.rejects(
    writerA,
    err => err instanceof StorageConflictError && err.expectedVersion === 0 && err.actualVersion === 0
  );
  assert.deepEqual(storage.readVersioned('entity', 'demo-app', 'items'), { version: 0, rows: [] });

  const nextVer = storage.saveVersioned('entity', 'demo-app', 'items', [{ id: 'fresh-commit' }], 0);
  assert.equal(nextVer, 1);
  assert.deepEqual(storage.readVersioned('entity', 'demo-app', 'items'), {
    version: 1,
    rows: [{ id: 'fresh-commit' }]
  });
});

test('SIN-514: independent instances with wall-clock leaseMs preserve B and reject expired A', async t => {
  const { setTimeout: wait } = await import('node:timers/promises');
  const dir = mkdtempSync(join(tmpdir(), 'sintheto-sin514-wallclock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const storageA = createCoordinatedStorage(dir, { leaseMs: 40, lockTimeoutMs: 1000 });
  const storageB = createCoordinatedStorage(dir, { leaseMs: 40, lockTimeoutMs: 1000 });

  const enteredA = deferred();
  const releaseA = deferred();

  const writerA = storageA.updateAtomic('entity', 'demo-app', 'items', async rows => {
    enteredA.resolve();
    await releaseA.promise;
    return [...rows, { id: 'a-stale' }];
  });

  await enteredA.promise;
  await wait(60);

  const resultB = await storageB.updateAtomic('entity', 'demo-app', 'items', rows => [
    ...rows,
    { id: 'b-winner' }
  ]);
  assert.equal(resultB.version, 1);

  releaseA.resolve();
  await assert.rejects(writerA, StorageConflictError);

  assert.deepEqual(storageB.readVersioned('entity', 'demo-app', 'items'), {
    version: 1,
    rows: [{ id: 'b-winner' }]
  });
});

test('SIN-514: concurrent reclaimers on an expired lock serialize cleanly with zero lost updates', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sintheto-sin514-reclaimers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let clock = Date.parse('2026-12-07T14:00:00Z');
  const storage = createCoordinatedStorage(dir, { leaseMs: 100, lockTimeoutMs: 2000, now: () => clock });

  const enteredA = deferred();
  const releaseA = deferred();

  const writerA = storage.updateAtomic('entity', 'demo-app', 'items', async rows => {
    enteredA.resolve();
    await releaseA.promise;
    return [...rows, { id: 'a-stale' }];
  });

  await enteredA.promise;
  clock += 150;

  const reclaimers = Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      storage.updateAtomic('entity', 'demo-app', 'items', rows => [...rows, { id: 'reclaimer-' + i }])
    )
  );

  // Release A after reclaimers are queued so A fails while reclaimers contend and serialize.
  releaseA.resolve();
  await assert.rejects(writerA, StorageConflictError);
  await reclaimers;

  const finalState = storage.readVersioned('entity', 'demo-app', 'items');
  assert.equal(finalState.version, 6);
  assert.equal(finalState.rows.length, 6);
  assert.equal(finalState.rows.some(row => row.id === 'a-stale'), false);
});

test('SIN-514: failed base.save cleans up commit slot so subsequent valid write succeeds', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sintheto-sin514-cleanup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const storage = createCoordinatedStorage(dir, { leaseMs: 1000, lockTimeoutMs: 1000, maxRows: 1 });

  await assert.rejects(
    storage.updateAtomic('entity', 'demo-app', 'items', () => [{ id: '1' }, { id: '2' }]),
    CollectionLimitError
  );
  assert.deepEqual(storage.readVersioned('entity', 'demo-app', 'items'), { version: 0, rows: [] });

  const ok = await storage.updateAtomic('entity', 'demo-app', 'items', () => [{ id: '1' }]);
  assert.equal(ok.version, 1);
  assert.deepEqual(storage.readVersioned('entity', 'demo-app', 'items'), { version: 1, rows: [{ id: '1' }] });
});

test('SIN-514: renewWorkerLease rejects expired lease even before another worker reclaims', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sintheto-sin514-lease-renew-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  let clock = Date.parse('2026-12-07T14:00:00Z');
  const storage = createCoordinatedStorage(dir, { leaseMs: 100, now: () => clock });

  const lease = storage.acquireWorkerLease('worker-a', { task: 'workflow-worker' });
  assert.equal(lease.acquired, true);

  clock += 100;
  assert.throws(
    () => storage.renewWorkerLease('worker-a', lease.token, { task: 'workflow-worker' }),
    err => err instanceof WorkerLeaseError && err.holder === null
  );
});
