import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { connectorError } from '../src/connectors.mjs';
import { createDeliveryQueue } from '../src/delivery-jobs.mjs';
import { createCoordinatedStorage, StorageConflictError, WorkerLeaseError } from '../src/storage-coordinated.mjs';
import { createSqliteStorage } from '../src/storage-sqlite.mjs';

const adapters = [
  {
    name: 'coordinated-file',
    open: (dir, opts) => ({
      storage: createCoordinatedStorage(join(dir, 'files'), opts),
      close: () => {}
    })
  },
  {
    name: 'sqlite-wal',
    open: (dir, opts) => {
      const storage = createSqliteStorage(join(dir, 'state.sqlite'), opts);
      return { storage, close: () => storage.close() };
    }
  }
];

for (const adapter of adapters) {
  test(`SIN-517 (${adapter.name}): commit-boundary fault injection preserves accepted writes, rejects stale updates, and fences leases`, async t => {
    const scratch = await mkdtemp(join(tmpdir(), `sintheto-sin517-${adapter.name}-`));
    t.after(() => rm(scratch, { recursive: true, force: true }));

    let clock = Date.parse('2026-09-01T10:00:00.000Z');
    const { storage, close } = adapter.open(scratch, { leaseMs: 1000, now: () => clock });
    t.after(() => close());

    // 1. Seed initial workflow record
    const v1 = storage.saveVersioned('workflow', 'northline', 'spend', [
      { id: 'rec-1', text: 'Purchase desk', state: 'standard-review', revision: 1 }
    ], 0);
    assert.equal(v1, 1);

    // 2. Concurrent edit/approval: writer A and writer B both read v1
    const snapA = storage.readVersioned('workflow', 'northline', 'spend');
    const snapB = storage.readVersioned('workflow', 'northline', 'spend');
    assert.equal(snapA.version, snapB.version);

    // Writer B commits approval first
    const v2 = storage.saveVersioned('workflow', 'northline', 'spend', [
      { ...snapB.rows[0], state: 'approved', revision: 2 }
    ], snapB.version);
    assert.equal(v2, 2);

    // Writer A's stale update must be rejected with StorageConflictError
    assert.throws(
      () => storage.saveVersioned('workflow', 'northline', 'spend', [
        { ...snapA.rows[0], state: 'declined', revision: 2 }
      ], snapA.version),
      StorageConflictError
    );

    // Accepted write survives unchanged
    assert.equal(storage.read('workflow', 'northline', 'spend')[0].state, 'approved');

    // 3. Fault injection inside updateAtomic mutator leaves state and version untouched
    await assert.rejects(
      () => storage.updateAtomic('workflow', 'northline', 'spend', async rows => {
        rows.push({ id: 'corrupt', state: 'broken' });
        throw new Error('simulated crash before commit');
      }),
      /simulated crash before commit/
    );
    const afterFault = storage.readVersioned('workflow', 'northline', 'spend');
    assert.equal(afterFault.version, 2);
    assert.equal(afterFault.rows.length, 1);
    assert.equal(afterFault.rows[0].state, 'approved');

    // 4. Worker crash and lease takeover fences stale worker
    const w1 = storage.acquireWorkerLease('worker-1', { task: 'timers' });
    assert.equal(w1.acquired, true);
    clock += 1500;
    assert.throws(() => storage.renewWorkerLease('worker-1', w1.token, { task: 'timers' }), WorkerLeaseError);

    const w2 = storage.acquireWorkerLease('worker-2', { task: 'timers' });
    assert.equal(w2.acquired, true);
    assert.equal(w2.reclaimedFrom, 'worker-1');
    assert.equal(storage.releaseWorkerLease('worker-1', w1.token, { task: 'timers' }).released, false);
    assert.equal(storage.releaseWorkerLease('worker-2', w2.token, { task: 'timers' }).released, true);

    // 5. Idempotent receipt write suppresses duplicates after retry
    const receiptId = randomUUID();
    storage.writeReceipt('northline', 'spend', { id: receiptId, recordId: 'rec-1', ok: true });
    storage.writeReceipt('northline', 'spend', { id: receiptId, recordId: 'rec-1', ok: true });
    if (typeof storage.listReceipts === 'function') {
      assert.equal(storage.listReceipts({ app: 'northline' }).length, 1);
    }
  });
}

test('SIN-517: commit-boundary timeout on external delivery leaves uncertain state reconcilable with zero duplicates', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin517-deliv-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const queueDir = join(scratch, 'queue');
  const queue = createDeliveryQueue({ directory: queueDir });
  const externalLedger = [];

  const { job } = queue.enqueue({
    idempotencyKey: 'tx-key-1',
    appId: 'northline',
    recordId: 'rec-1',
    connector: 'erp',
    operation: 'create-order',
    idempotentProvider: false
  });

  // Provider commits the write, then drops the response before acknowledgement
  await queue.processDue({
    execute: async payload => {
      externalLedger.push({ id: 'PO-TX-1', key: payload.idempotencyKey });
      throw connectorError('temporary-failure', 'Response dropped after commit', { code: 'timeout', uncertain: true });
    }
  });

  // Reopen queue simulating crash restart
  const restarted = createDeliveryQueue({ directory: queueDir });
  assert.equal(restarted.getJob(job.jobId).status, 'uncertain');
  assert.throws(() => restarted.replay(job.jobId, { actor: 'ops' }), /reconcile/i);

  restarted.reconcile(job.jobId, { actor: 'ops', externalId: 'PO-TX-1', note: 'Confirmed in ERP' });
  assert.equal(restarted.getJob(job.jobId).status, 'reconciled');
  assert.equal(externalLedger.length, 1);
});
