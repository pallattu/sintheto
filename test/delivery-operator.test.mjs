import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createProductionAudit } from '../src/audit.mjs';
import { createConnectionStore } from '../src/connections.mjs';
import { connectorError } from '../src/connectors.mjs';
import { createDeliveryQueue } from '../src/delivery-jobs.mjs';
import {
  buildDeliveryTrace,
  createOperatorDeliveryController,
  renderDeliveryTraceHtml
} from '../src/delivery-operator.mjs';

test('SIN-713: operator traces delivery and recovers expired credentials, rate limits, and uncertain writes', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin713-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  let clock = Date.parse('2026-06-01T10:00:00.000Z');
  const now = () => clock;
  const auditDir = join(scratch, 'audit');
  const audit = createProductionAudit({ directory: auditDir, now });
  const scope = { workspaceId: 'ws-north', appId: 'northline', environment: 'staging', connectorId: 'erp' };
  const connStore = createConnectionStore({ directory: join(scratch, 'conns'), secretKey: 'sin713-key' });
  connStore.connect({
    ...scope,
    endpoint: 'https://erp.example.test/orders',
    authType: 'bearer',
    secret: 'old-token-1234',
    ownerRole: 'integrations-admin'
  });
  await connStore.testConnection(scope, { probe: async () => ({ status: 200 }), now: clock });

  const queue = createDeliveryQueue({ directory: join(scratch, 'queue'), now, maxAttempts: 3, baseBackoffMs: 1000 });
  const operator = { id: 'op-dana', roles: ['integrations-admin'] };
  const viewer = { id: 'viewer-lee', roles: ['requester'] };
  const controller = createOperatorDeliveryController({
    deliveryQueue: queue,
    connectionStore: connStore,
    audit,
    releaseLookup: job => ({ releaseId: 'rel-2026-06', revision: job.revision, appId: job.appId, status: 'active' }),
    requestLookup: job => ({ id: job.recordId, appId: job.appId, text: 'Lab monitor <script>alert(1)</script>', state: 'approved', values: { amount: 4200, apiKey: 'must-not-leak' } })
  });

  const externalRecords = [];

  // 1) Unauthorized actor rejected with 403 and audited
  const { job: job1 } = queue.enqueue({
    idempotencyKey: 'key-401',
    appId: 'northline',
    revision: '2',
    recordId: 'req-401',
    connector: 'erp',
    operation: 'create-order',
    connectionScope: scope,
    idempotentProvider: true
  });
  assert.throws(() => controller.inspect(job1.jobId, { actor: viewer }), err => err.statusCode === 403);
  assert.throws(() => controller.replay(job1.jobId, { actor: viewer }), err => err.statusCode === 403);

  // 2) Expired credential (401) -> reconnect -> replay -> 1 external record
  await queue.processDue({
    execute: async () => {
      throw connectorError('permission-denied', 'Token expired', { status: 401, code: 'unauthorized' });
    }
  });
  await connStore.testConnection(scope, { probe: async () => ({ status: 401 }), now: clock });
  const expiredTrace = controller.inspect(job1.jobId, { actor: operator });
  assert.equal(expiredTrace.status, 'failed');
  assert.equal(expiredTrace.connection.status, 'expired');
  assert.equal(expiredTrace.release.releaseId, 'rel-2026-06');
  assert.equal(expiredTrace.request.values.apiKey, undefined);
  assert.match(expiredTrace.guidance, /expired/i);

  const html = renderDeliveryTraceHtml(expiredTrace);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  await controller.reconnectAndReplay(job1.jobId, {
    actor: operator,
    connectionUpdate: { secret: 'fresh-token-9999' },
    probe: async () => ({ status: 200 })
  });
  await queue.processDue({
    execute: async payload => {
      externalRecords.push({ key: payload.idempotencyKey, externalId: 'PO-401' });
      return { externalId: 'PO-401', summary: 'Created after credential refresh' };
    }
  });
  assert.equal(externalRecords.filter(r => r.key === 'key-401').length, 1);

  // 3) Rate limit (429) -> retry-wait -> delayed retry succeeds
  const { job: job2 } = queue.enqueue({
    idempotencyKey: 'key-429',
    appId: 'northline',
    revision: '2',
    recordId: 'req-429',
    connector: 'erp',
    operation: 'create-order',
    connectionScope: scope,
    idempotentProvider: true
  });
  await queue.processDue({
    execute: async () => {
      throw connectorError('temporary-failure', 'Rate limited', { status: 429, code: 'rate-limited', retryAfterMs: 5000 });
    }
  });
  const limitedTrace = controller.inspect(job2.jobId, { actor: operator });
  assert.equal(limitedTrace.status, 'retry-wait');
  assert.match(limitedTrace.guidance, /retry|rate limit/i);

  // Before backoff expires, nothing dispatches
  const earlyPass = await queue.processDue({
    execute: async () => {
      externalRecords.push({ key: 'key-429', externalId: 'PO-429-early' });
      return { externalId: 'PO-429-early' };
    }
  });
  assert.equal(earlyPass.processed, 0);

  clock += 5000;
  await queue.processDue({
    execute: async payload => {
      externalRecords.push({ key: payload.idempotencyKey, externalId: 'PO-429' });
      return { externalId: 'PO-429', summary: 'Created after backoff' };
    }
  });
  assert.equal(externalRecords.filter(r => r.key === 'key-429').length, 1);

  // 4) Lost response (uncertain, non-idempotent) -> replay rejected -> authorized reconcile
  const { job: job3 } = queue.enqueue({
    idempotencyKey: 'key-lost',
    appId: 'northline',
    revision: '2',
    recordId: 'req-lost',
    connector: 'erp',
    operation: 'create-order',
    connectionScope: scope,
    idempotentProvider: false
  });
  await queue.processDue({
    execute: async payload => {
      // External system wrote the order, then the response dropped
      externalRecords.push({ key: payload.idempotencyKey, externalId: 'PO-LOST-1' });
      throw connectorError('temporary-failure', 'Socket closed after send', { code: 'timeout', uncertain: true });
    }
  });
  assert.throws(() => controller.replay(job3.jobId, { actor: operator }), /reconcile/i);
  assert.throws(() => controller.reconcile(job3.jobId, { actor: viewer, externalId: 'PO-LOST-1' }), err => err.statusCode === 403);

  controller.reconcile(job3.jobId, { actor: operator, externalId: 'PO-LOST-1', note: 'Verified PO-LOST-1 in ERP' });
  assert.equal(externalRecords.filter(r => r.key === 'key-lost').length, 1);

  const chain = audit.verifyChain();
  assert.equal(chain.ok, true);
  assert.ok(chain.count >= 5);

  const finalTrace = buildDeliveryTrace({ job: queue.getJob(job3.jobId), connectionStore: connStore, auditEntries: audit.listEntries?.() ?? [] });
  assert.equal(finalTrace.status, 'reconciled');
  assert.equal(finalTrace.externalResult.externalId, 'PO-LOST-1');
  assert.equal(finalTrace.externalResult.reconciledBy, 'op-dana');
});
