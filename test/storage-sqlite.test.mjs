import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCoordinatedStorage, StorageConflictError, WorkerLeaseError } from '../src/storage-coordinated.mjs';
import {
  createSqliteStorage,
  migrateFileStorageToSqlite,
  migrateSqliteToFileStorage
} from '../src/storage-sqlite.mjs';

test('SIN-516: node:sqlite adapter supports CRUD, version conflicts, atomic updates, worker leases, receipts, backup/restore, and restart recovery', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin516-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  let clock = Date.parse('2026-08-01T12:00:00.000Z');
  const dbFile = join(scratch, 'sintheto.sqlite');
  const backupFile = join(scratch, 'sintheto-backup.sqlite');

  let storage = createSqliteStorage(dbFile, { leaseMs: 1000, now: () => clock });

  // CRUD & optimistic concurrency
  const empty = storage.readVersioned('workflow', 'northline', 'spend');
  assert.equal(empty.version, 0);
  assert.deepEqual(empty.rows, []);

  const v1 = storage.saveVersioned('workflow', 'northline', 'spend', [{ id: 'r1', text: 'Desk lamp', state: 'intake' }], 0);
  assert.equal(v1, 1);

  assert.throws(
    () => storage.saveVersioned('workflow', 'northline', 'spend', [{ id: 'r1', text: 'Stale write' }], 0),
    StorageConflictError
  );

  const updated = await storage.updateAtomic('workflow', 'northline', 'spend', rows => [
    ...rows,
    { id: 'r2', text: 'Chair', state: 'approved' }
  ]);
  assert.equal(updated.version, 2);
  assert.equal(updated.rows.length, 2);

  // Worker leases: exclusive hold, renewal, expiry rejection, takeover
  const leaseA = storage.acquireWorkerLease('worker-a', { task: 'timers' });
  assert.equal(leaseA.acquired, true);

  const leaseBBlocked = storage.acquireWorkerLease('worker-b', { task: 'timers' });
  assert.equal(leaseBBlocked.acquired, false);
  assert.equal(leaseBBlocked.holder, 'worker-a');

  clock += 500;
  const renewed = storage.renewWorkerLease('worker-a', leaseA.token, { task: 'timers' });
  assert.equal(renewed.renewed, true);

  clock += 1500;
  assert.throws(() => storage.renewWorkerLease('worker-a', leaseA.token, { task: 'timers' }), WorkerLeaseError);

  const leaseB = storage.acquireWorkerLease('worker-b', { task: 'timers' });
  assert.equal(leaseB.acquired, true);
  assert.equal(leaseB.reclaimedFrom, 'worker-a');

  assert.equal(storage.releaseWorkerLease('worker-a', leaseA.token, { task: 'timers' }).released, false);
  assert.equal(storage.releaseWorkerLease('worker-b', leaseB.token, { task: 'timers' }).released, true);

  // Receipts deduplication
  const receiptId = randomUUID();
  assert.equal(storage.writeReceipt('northline', 'spend', { id: receiptId, ok: true }).written, true);
  assert.equal(storage.writeReceipt('northline', 'spend', { id: receiptId, ok: true }).duplicate, true);
  assert.equal(storage.listReceipts({ app: 'northline' }).length, 1);

  // Backup and mutate, then restore
  storage.backupTo(backupFile);
  storage.save('workflow', 'northline', 'spend', [{ id: 'r-after', text: 'After backup' }]);
  assert.equal(storage.read('workflow', 'northline', 'spend')[0].id, 'r-after');

  storage.restoreFrom(backupFile);
  const restoredRows = storage.read('workflow', 'northline', 'spend');
  assert.equal(restoredRows.length, 2);
  assert.equal(restoredRows[0].id, 'r1');

  // Restart recovery: close and reopen
  storage.close();
  storage = createSqliteStorage(dbFile, { leaseMs: 1000, now: () => clock });
  assert.equal(storage.readVersioned('workflow', 'northline', 'spend').version, 2);
  assert.equal(storage.listReceipts().length, 1);
  storage.close();
});

test('SIN-516: migrates bidirectionally between file storage and node:sqlite', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin516-mig-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const fileDir = join(scratch, 'files');
  const roundtripDir = join(scratch, 'files-roundtrip');
  const dbPath = join(scratch, 'migrated.sqlite');

  const files = createCoordinatedStorage(fileDir);
  files.save('workflow', 'northline', 'spend', [{ id: 'w1', text: 'Monitor', state: 'approved' }]);
  files.save('entity', 'northline', 'vendors', [{ id: 'e1', values: { name: 'Northwind Depot' } }]);
  const rId = randomUUID();
  files.writeReceipt('northline', 'spend', { id: rId, ok: true });

  const toSqlite = migrateFileStorageToSqlite(fileDir, dbPath);
  assert.equal(toSqlite.collectionsMigrated, 2);
  assert.equal(toSqlite.recordsMigrated, 2);
  assert.equal(toSqlite.receiptsMigrated, 1);

  const toFiles = migrateSqliteToFileStorage(dbPath, roundtripDir);
  assert.equal(toFiles.collectionsMigrated, 2);
  assert.equal(toFiles.recordsMigrated, 2);
  assert.equal(toFiles.receiptsMigrated, 1);

  const restored = createCoordinatedStorage(roundtripDir);
  assert.equal(restored.read('workflow', 'northline', 'spend')[0].text, 'Monitor');
  assert.equal(restored.read('entity', 'northline', 'vendors')[0].values.name, 'Northwind Depot');
});
