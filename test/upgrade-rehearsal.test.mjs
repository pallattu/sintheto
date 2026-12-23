import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createProductionAudit } from '../src/audit.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { createDeliveryQueue } from '../src/delivery-jobs.mjs';
import { createPackInstallManager } from '../src/pack-lifecycle.mjs';
import { publishRelease, releaseStatus } from '../src/releases.mjs';
import { createCoordinatedStorage } from '../src/storage-coordinated.mjs';
import { rehearseUpgrade } from '../src/upgrade-rehearsal.mjs';

function makePack(version, { permissions = ['records:read'] } = {}) {
  return {
    manifestVersion: 1,
    id: 'status-pack',
    version,
    name: 'Status Pack',
    summary: 'Reusable status widget pack.',
    kind: 'capability-pack',
    runtimeVersion: '0.4.0',
    tags: ['ops'],
    author: 'Sintheto',
    license: 'MIT',
    capabilities: { provides: ['status-widget'], requires: ['text'] },
    permissions,
    extension: { module: 'extension.mjs', exportName: 'registerStatusWidget' }
  };
}

test('SIN-521: rehearses preflight, dry-run migration, interrupted recovery, pinned packs, pending jobs, and rollback in isolation', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin521-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const registry = createBuiltinRegistry();
  const dataDir = join(scratch, 'data');
  const releaseDir = join(scratch, 'releases');
  const draftsV1 = join(scratch, 'drafts-v1');
  const draftsV2 = join(scratch, 'drafts-v2');
  const queueDir = join(scratch, 'queue');
  const auditDir = join(scratch, 'audit');
  const packsDir = join(scratch, 'packs');
  await mkdir(draftsV1, { recursive: true });
  await mkdir(draftsV2, { recursive: true });

  const northline = JSON.parse(await readFile('apps/northline.json', 'utf8'));
  await writeFile(join(draftsV1, 'northline.json'), JSON.stringify(northline, null, 2));

  const northlineV2 = structuredClone(northline);
  northlineV2.title = 'Northline Spend Desk v2';
  await writeFile(join(draftsV2, 'northline.json'), JSON.stringify(northlineV2, null, 2));

  const storage = createCoordinatedStorage(dataDir);
  await publishRelease({ drafts: draftsV1, directory: releaseDir, registry, storage });
  const initialActive = (await releaseStatus(releaseDir)).active;

  storage.save('workflow', 'northline', 'spend', [
    {
      id: 'rec-1',
      text: 'Lab bench',
      state: 'standard-review',
      revision: 1,
      createdAt: '2026-10-01T10:00:00.000Z',
      values: { team: 'Facilities', supplier: 'Northwind Depot', amount: 1500 },
      history: []
    }
  ]);

  const queue = createDeliveryQueue({ directory: queueDir });
  queue.enqueue({
    idempotencyKey: 'pending-upg-1',
    appId: 'northline',
    recordId: 'rec-1',
    connector: 'erp',
    operation: 'create-order'
  });

  const audit = createProductionAudit({ directory: auditDir });
  audit.record({ eventType: 'release.published', actor: 'ops-dana', appId: 'northline', releaseId: initialActive });

  const packManager = createPackInstallManager({ directory: packsDir, runtimeVersion: '0.4.0' });
  packManager.install(makePack('1.0.0'), { actor: 'ops-dana' });

  // Rehearsal with silent permission expansion must block in preflight
  const blocked = await rehearseUpgrade({
    currentReleaseDir: releaseDir,
    candidateDraftsDir: draftsV2,
    dataDir,
    queueDir,
    auditDir,
    packsDir,
    candidatePacks: [{ pack: makePack('1.1.0', { permissions: ['records:read', 'webhook:write'] }) }],
    dependentApps: [{ id: 'northline', requiresCapabilities: ['status-widget'] }],
    registry,
    runtimeVersion: '0.4.0'
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.preflight.ok, false);

  // Full rehearsal with compatible pack, dry-run migration plan, and simulated interrupt passes cleanly
  const report = await rehearseUpgrade({
    currentReleaseDir: releaseDir,
    candidateDraftsDir: draftsV2,
    dataDir,
    queueDir,
    auditDir,
    packsDir,
    candidatePacks: [{ pack: makePack('1.0.1') }],
    dependentApps: [{ id: 'northline', requiresCapabilities: ['status-widget'] }],
    registry,
    runtimeVersion: '0.4.0',
    migrationPlan: [{ app: 'northline', workflow: 'spend', states: { 'standard-review': 'standard-review' } }],
    simulateInterrupt: true
  });

  assert.equal(report.ok, true);
  assert.equal(report.preflight.ok, true);
  assert.equal(report.dryRun.blocked, false);
  assert.equal(report.interruptedRecovery.recovered, true);
  assert.equal(report.interruptedRecovery.auditOk, true);
  assert.equal(report.interruptedRecovery.pendingJobsRecovered, 1);
  assert.equal(report.pendingJobsPreserved, true);
  assert.equal(report.previousReleaseId, initialActive);
  assert.notEqual(report.upgradedReleaseId, initialActive);
  assert.equal(report.rolledBackReleaseId, initialActive);
  assert.ok(report.elapsedMs >= 0);

  // Production directories remain completely untouched
  assert.equal((await releaseStatus(releaseDir)).active, initialActive);
  assert.equal(packManager.getInstalled('status-pack').version, '1.0.0');
  assert.equal(queue.summarize().queued, 1);
  assert.equal(audit.verifyChain().ok, true);
});
