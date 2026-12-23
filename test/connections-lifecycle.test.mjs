import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createProductionAudit } from '../src/audit.mjs';
import { createConnectionStore, renderConnectionBanner } from '../src/connections.mjs';

test('SIN-519: manages connection ownership, rotation, expiry, revocation, workspace isolation, and secret non-leakage', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin519-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const connDir = join(scratch, 'conns');
  const auditDir = join(scratch, 'audit');
  const audit = createProductionAudit({ directory: auditDir });
  const store = createConnectionStore({ directory: connDir, secretKey: 'sin519-master-key' });

  const secretA1 = 'wsA-live-secret-token-AAA111';
  const secretA2 = 'wsA-rotated-secret-token-AAA222';
  const secretB1 = 'wsB-isolated-secret-token-BBB999';

  const baseNow = Date.parse('2026-10-01T00:00:00.000Z');
  const threeDaysLater = baseNow + 3 * 86_400_000;
  const thirtyDaysLater = baseNow + 30 * 86_400_000;

  const scopeA = { workspaceId: 'ws-alpha', appId: 'northline', environment: 'production', connectorId: 'erp' };
  const scopeB = { workspaceId: 'ws-beta', appId: 'northline', environment: 'production', connectorId: 'erp' };

  store.connect({
    ...scopeA,
    endpoint: 'https://alpha-erp.example.test',
    authType: 'bearer',
    secret: secretA1,
    ownerRole: 'integrations-admin',
    owner: 'dana@northline.example',
    expiresAt: threeDaysLater
  });
  store.connect({
    ...scopeB,
    endpoint: 'https://beta-erp.example.test',
    authType: 'bearer',
    secret: secretB1,
    ownerRole: 'beta-admin',
    owner: 'sam@beta.example',
    expiresAt: thirtyDaysLater
  });

  // Expiry detection
  assert.equal(store.isExpired(scopeA, baseNow), false);
  assert.equal(store.isExpired(scopeA, threeDaysLater + 1000), true);
  const expiring = store.listExpiring({ withinMs: 7 * 86_400_000, now: baseNow });
  assert.equal(expiring.length, 1);
  assert.equal(expiring[0].workspaceId, 'ws-alpha');

  // Test & rotate secret -> resets to untested, updates hint/metadata, audits without leaking
  const tested = await store.testConnection(scopeA, { probe: async () => ({ status: 200 }), now: baseNow });
  assert.equal(tested.ok, true);

  const rotated = store.rotateSecret(scopeA, {
    secret: secretA2,
    expiresAt: thirtyDaysLater,
    actor: 'ops-dana',
    audit
  });
  assert.equal(rotated.status, 'untested');
  assert.equal(rotated.keyHint, '••••A222');
  assert.equal(rotated.rotatedBy, 'ops-dana');
  assert.ok(rotated.rotatedAt);
  assert.throws(() => store.resolveForExecution(scopeA, { now: baseNow }), /not been verified/i);

  // Transfer ownership
  const transferred = store.transferOwner(scopeA, {
    owner: 'platform-oncall@northline.example',
    ownerRole: 'platform-admin',
    actor: 'ops-dana',
    audit
  });
  assert.equal(transferred.owner, 'platform-oncall@northline.example');
  assert.equal(transferred.ownerRole, 'platform-admin');

  // Workspace isolation on secrets and execution
  await store.testConnection(scopeA, { probe: async () => ({ status: 200 }), now: baseNow });
  await store.testConnection(scopeB, { probe: async () => ({ status: 200 }), now: baseNow });
  assert.equal(store.resolveForExecution(scopeA, { now: baseNow }).headers.authorization, 'Bearer ' + secretA2);
  assert.equal(store.resolveForExecution(scopeB, { now: baseNow }).headers.authorization, 'Bearer ' + secretB1);

  // Revoke clears secret and blocks rotation
  const revoked = store.revoke(scopeA, { actor: 'ops-dana', reason: 'Key retired' });
  assert.equal(revoked.status, 'revoked');
  assert.equal(revoked.keyHint, 'None');
  assert.throws(() => store.rotateSecret(scopeA, { secret: 'nope', actor: 'ops-dana' }), /revoked/i);

  // Zero secret leakage across exports, disk metadata, HTML banner, and audit logs
  const safeMeta = JSON.stringify(store.exportSafeMetadata());
  const metaFile = await readFile(join(connDir, 'connections.json'), 'utf8');
  const secretsFile = await readFile(join(connDir, 'secrets.json'), 'utf8');
  const banner = renderConnectionBanner(revoked);
  const auditText = JSON.stringify(audit.readEntries());

  for (const leakTarget of [safeMeta, metaFile, secretsFile, banner, auditText]) {
    assert.ok(!leakTarget.includes(secretA1));
    assert.ok(!leakTarget.includes(secretA2));
    assert.ok(!leakTarget.includes(secretB1));
  }
  assert.equal(audit.verifyChain().ok, true);
});
