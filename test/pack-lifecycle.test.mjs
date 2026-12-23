import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPackInstallManager } from '../src/pack-lifecycle.mjs';

function makePack(version, { permissions = ['records:read'], provides = ['status-feed'], runtimeVersion = '0.4.0' } = {}) {
  return {
    manifestVersion: 1,
    id: 'ops-status-pack',
    version,
    name: 'Ops Status Pack',
    summary: 'Reusable status feed capability pack.',
    kind: 'capability-pack',
    runtimeVersion,
    tags: ['ops'],
    author: 'Sintheto',
    license: 'MIT',
    capabilities: { provides, requires: ['text'] },
    permissions,
    extension: { module: 'extension.mjs', exportName: 'registerStatusFeed' }
  };
}

test('SIN-107: installs, pins, reviews upgrades, blocks silent permission expansion and breaking changes, and rolls back', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin107-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const manager = createPackInstallManager({ directory: scratch, runtimeVersion: '0.4.2' });
  const dependentApps = [{ id: 'northline', requiresCapabilities: ['status-feed'] }];

  // 1. Install and pin v1.0.0
  const installed = manager.install(makePack('1.0.0'), { actor: 'ops-dana', approvedPermissions: ['records:read'] });
  assert.equal(installed.version, '1.0.0');
  assert.equal(manager.listInstalled().length, 1);

  // 2. Compatible patch upgrade passes review and upgrades cleanly
  const patchReview = manager.reviewUpgrade(makePack('1.0.1'), { dependentApps });
  assert.equal(patchReview.ok, true);
  assert.equal(patchReview.compatible, true);
  const upgradedPatch = manager.upgrade(makePack('1.0.1'), { actor: 'ops-dana', dependentApps });
  assert.equal(upgradedPatch.pack.version, '1.0.1');
  assert.equal(upgradedPatch.pack.history.length, 1);

  // 3. Runtime incompatibility blocked
  const incompatReview = manager.reviewUpgrade(makePack('2.0.0', { runtimeVersion: '1.0.0' }), { dependentApps });
  assert.equal(incompatReview.ok, false);
  assert.equal(incompatReview.compatible, false);
  assert.throws(() => manager.upgrade(makePack('2.0.0', { runtimeVersion: '1.0.0' }), { dependentApps }), /Incompatible runtime/);

  // 4. Breaking dependent app capability removal blocked
  const breakReview = manager.reviewUpgrade(makePack('1.1.0', { provides: ['other-feed'] }), { dependentApps });
  assert.equal(breakReview.ok, false);
  assert.equal(breakReview.dependentIssues.length, 1);
  assert.throws(() => manager.upgrade(makePack('1.1.0', { provides: ['other-feed'] }), { dependentApps }), /requires capability/);

  // 5. Silent permission expansion blocked until explicitly approved
  const expanded = makePack('1.2.0', { permissions: ['records:read', 'webhook:write'] });
  const expandReview = manager.reviewUpgrade(expanded, { dependentApps });
  assert.equal(expandReview.ok, false);
  assert.deepEqual(expandReview.addedPermissions, ['webhook:write']);
  assert.throws(() => manager.upgrade(expanded, { actor: 'ops-dana', dependentApps }), /expands permissions/);

  const approvedUpgrade = manager.upgrade(expanded, { actor: 'ops-dana', approvePermissions: true, dependentApps });
  assert.equal(approvedUpgrade.pack.version, '1.2.0');
  assert.deepEqual(approvedUpgrade.pack.permissions, ['records:read', 'webhook:write']);

  // 6. Rollback restores earlier pinned version and permissions cleanly
  const rolledBack = manager.rollback('ops-status-pack', { toVersion: '1.0.0', actor: 'ops-dana' });
  assert.equal(rolledBack.version, '1.0.0');
  assert.deepEqual(rolledBack.permissions, ['records:read']);
  assert.equal(manager.getInstalled('ops-status-pack').version, '1.0.0');
});
