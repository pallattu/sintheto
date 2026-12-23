import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createProductionAudit } from '../src/audit.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { createDeliveryQueue } from '../src/delivery-jobs.mjs';
import { capturePilotBackup, restorePilotBackup } from '../src/pilot-recovery.mjs';
import { publishRelease, releaseStatus, rollbackRelease } from '../src/releases.mjs';
import { createCoordinatedStorage } from '../src/storage-coordinated.mjs';

test('SIN-030: pilot backup restores releases, approvals, pending deliveries, rollback, and audit continuity with zero duplicate orders', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin030-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const draftsDir = join(scratch, 'drafts');
  const releaseDir = join(scratch, 'releases');
  const dataDir = join(scratch, 'data');
  const queueDir = join(scratch, 'queue');
  const auditDir = join(scratch, 'audit');
  const backupDir = join(scratch, 'backup');
  const restoreDir = join(scratch, 'restored');

  const registry = createBuiltinRegistry();
  const northline = JSON.parse(await readFile('apps/northline.json', 'utf8'));
  const storage = createCoordinatedStorage(dataDir);

  const { mkdir } = await import('node:fs/promises');
  await mkdir(draftsDir, { recursive: true });
  await writeFile(join(draftsDir, 'northline.json'), JSON.stringify(northline, null, 2));
  await publishRelease({ drafts: draftsDir, directory: releaseDir, registry, storage });
  const rel1 = (await releaseStatus(releaseDir)).active;

  const northlineV2 = structuredClone(northline);
  northlineV2.title = 'Northline Spend Desk v2';
  await writeFile(join(draftsDir, 'northline.json'), JSON.stringify(northlineV2, null, 2));
  await publishRelease({ drafts: draftsDir, directory: releaseDir, registry, storage });
  const rel2 = (await releaseStatus(releaseDir)).active;
  assert.notEqual(rel1, rel2);

  // Save valid approval history matching Northline's schema
  storage.save('workflow', 'northline', 'spend', [
    {
      id: 'rec-1',
      text: 'Approved microscope',
      state: 'approved',
      revision: 2,
      createdAt: '2026-06-01T10:00:00.000Z',
      values: { team: 'Facilities', supplier: 'Northwind Depot', amount: 1200 },
      history: [{ actor: 'dana', action: 'approve-standard', at: '2026-06-01T10:05:00.000Z' }]
    },
    {
      id: 'rec-2',
      text: 'Pending server rack',
      state: 'approved',
      revision: 2,
      createdAt: '2026-06-01T11:00:00.000Z',
      values: { team: 'Facilities', supplier: 'Apex Gear', amount: 5400 },
      history: [{ actor: 'dana', action: 'approve-escalated', at: '2026-06-01T11:05:00.000Z' }]
    }
  ]);

  // Seed audit chain
  const audit = createProductionAudit({ directory: auditDir });
  audit.record({ eventType: 'release.published', actor: 'ops-dana', appId: 'northline', releaseId: rel1 });
  audit.record({ eventType: 'release.published', actor: 'ops-dana', appId: 'northline', releaseId: rel2 });
  audit.record({ eventType: 'workflow.decision', actor: 'dana', appId: 'northline', recordId: 'rec-1', action: 'approve-standard' });

  // Seed 1 delivered job and 1 queued pending job
  const queue = createDeliveryQueue({ directory: queueDir });
  const externalOrders = new Map();
  const dispatch = async payload => {
    if (!externalOrders.has(payload.idempotencyKey)) {
      externalOrders.set(payload.idempotencyKey, { externalId: 'PO-' + (externalOrders.size + 1), recordId: payload.recordId });
    }
    return { externalId: externalOrders.get(payload.idempotencyKey).externalId, summary: 'accepted' };
  };

  queue.enqueue({
    idempotencyKey: 'northline:rec-1:approve',
    appId: 'northline',
    revision: '1',
    recordId: 'rec-1',
    connector: 'erp',
    operation: 'create-order'
  });
  await queue.processDue({ execute: dispatch });

  queue.enqueue({
    idempotencyKey: 'northline:rec-2:approve',
    appId: 'northline',
    revision: '2',
    recordId: 'rec-2',
    connector: 'erp',
    operation: 'create-order'
  });
  assert.equal(externalOrders.size, 1);

  // Capture backup
  const manifest = capturePilotBackup({ backupDir, dataDir, releaseDir, queueDir, auditDir });
  assert.equal(manifest.counts.releases, 2);
  assert.equal(manifest.counts.jobs, 2);
  assert.equal(manifest.counts.pendingJobs, 1);
  assert.equal(manifest.counts.auditEntries, 3);
  assert.ok(manifest.elapsedMs >= 0);

  // Tamper check rejects corrupted backups
  const tamperedDir = join(scratch, 'tampered');
  await mkdir(tamperedDir, { recursive: true });
  await writeFile(join(tamperedDir, 'manifest.json'), JSON.stringify({ ...manifest, counts: { ...manifest.counts, jobs: 99 } }));
  assert.throws(() => restorePilotBackup({ backupDir: tamperedDir, targetDir: join(scratch, 'bad-restore') }), /checksum/i);

  // Restore into isolated directory
  const restored = restorePilotBackup({ backupDir, targetDir: restoreDir });
  assert.ok(restored.elapsedMs >= 0);
  assert.equal(restored.auditChain.ok, true);
  assert.equal(restored.auditChain.count, 3);

  // Approval history intact
  const restoredStorage = createCoordinatedStorage(restored.dataDir);
  const rows = restoredStorage.read('workflow', 'northline', 'spend');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].history[0].action, 'approve-standard');
  assert.equal(rows[1].history[0].action, 'approve-escalated');

  // Audit continuity after restore
  const restoredAudit = createProductionAudit({ directory: restored.auditDir });
  restoredAudit.record({ eventType: 'recovery.verified', actor: 'ops-dana', appId: 'northline', releaseId: rel2 });
  const afterChain = restoredAudit.verifyChain();
  assert.equal(afterChain.ok, true);
  assert.equal(afterChain.count, 4);

  // Rollback works cleanly on restored release ledger
  const beforeRollback = await releaseStatus(restored.releaseDir);
  assert.equal(beforeRollback.active, rel2);
  await rollbackRelease({ id: rel1, directory: restored.releaseDir, registry, storage: restoredStorage });
  const afterRollback = await releaseStatus(restored.releaseDir);
  assert.equal(afterRollback.active, rel1);

  // Resume delivery on restored queue -> creates only 1 new order, 0 duplicates
  const restoredQueue = createDeliveryQueue({ directory: restored.queueDir });
  assert.equal(restoredQueue.summarize().delivered, 1);
  assert.equal(restoredQueue.summarize().queued, 1);

  await restoredQueue.processDue({ execute: dispatch });
  await restoredQueue.processDue({ execute: dispatch });
  assert.equal(externalOrders.size, 2);
  assert.equal(restoredQueue.summarize().delivered, 2);
});
