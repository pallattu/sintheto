import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createProductionAudit } from '../src/audit.mjs';
import { createConnectionStore } from '../src/connections.mjs';
import { connectorError } from '../src/connectors.mjs';
import { createDeliveryQueue } from '../src/delivery-jobs.mjs';
import { createOperatorDeliveryController } from '../src/delivery-operator.mjs';
import { createIncidentMonitor } from '../src/observability.mjs';
import { createOperatorDashboardHandler } from '../src/operator-dashboard.mjs';

test('SIN-518: operator dashboard traces an incident from alert to audited recovery with role checks', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin518-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const audit = createProductionAudit({ directory: join(scratch, 'audit') });
  const monitor = createIncidentMonitor({
    alertThresholds: { failureCount: 1 }
  });
  const queue = createDeliveryQueue({ directory: join(scratch, 'queue') });
  const scope = { workspaceId: 'ws-north', appId: 'northline', environment: 'production', connectorId: 'erp' };
  const connStore = createConnectionStore({ directory: join(scratch, 'conns'), secretKey: 'sin518-key' });
  connStore.connect({
    ...scope,
    endpoint: 'https://erp.example.test/orders',
    authType: 'bearer',
    secret: 'super-secret-value-9999',
    ownerRole: 'integrations-admin'
  });

  // Trigger a delivery timeout and incident alert
  const { job } = queue.enqueue({
    idempotencyKey: 'inc-job-1',
    appId: 'northline',
    revision: '3',
    recordId: 'rec-inc-1',
    connector: 'erp',
    operation: 'create-order',
    connectionScope: scope,
    idempotentProvider: false
  });
  await queue.processDue({
    execute: async () => {
      throw connectorError('temporary-failure', 'ERP response lost <script>x</script>', { code: 'timeout', uncertain: true });
    }
  });
  monitor.recordEvent({
    type: 'delivery.uncertain',
    jobId: job.jobId,
    correlationId: job.jobId
  });
  const openAlerts = monitor.listAlerts({ openOnly: true });
  assert.ok(openAlerts.length >= 1, 'Expected alert opened on error event');
  const alertId = openAlerts[0].id;

  const actors = new Map([
    ['viewer', { id: 'viewer-1', roles: ['requester'] }],
    ['operator', { id: 'ops-dana', roles: ['operator'] }]
  ]);
  const deliveryController = createOperatorDeliveryController({
    deliveryQueue: queue,
    connectionStore: connStore,
    audit,
    allowedRoles: ['operator', 'integrations-admin']
  });
  const handler = createOperatorDashboardHandler({
    deployments: [{ id: 'prod-1', revision: 'rev-3', status: 'running', appCount: 3 }],
    monitor,
    deliveryQueue: queue,
    deliveryController,
    connectionStore: connStore,
    workerState: { activeHolder: 'worker-1', lagMs: 42 },
    audit,
    authenticate: req => actors.get(req.headers['x-actor']) ?? null
  });

  const server = createServer(async (req, res) => {
    const handled = await handler(req, res);
    if (!handled) { res.writeHead(404); res.end('Not found'); }
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;

  // Unauthenticated -> 401; unauthorized viewer -> 403
  assert.equal((await fetch(origin + '/__sintheto/operator/status')).status, 401);
  assert.equal((await fetch(origin + '/__sintheto/operator/status', { headers: { 'x-actor': 'viewer' } })).status, 403);
  assert.equal((await fetch(origin + '/__sintheto/operator/actions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-actor': 'viewer' },
    body: JSON.stringify({ action: 'acknowledge-alert', alertId })
  })).status, 403);

  // Authorized operator inspects JSON & HTML dashboard
  const statusBefore = await (await fetch(origin + '/__sintheto/operator/status', { headers: { 'x-actor': 'operator' } })).json();
  assert.equal(statusBefore.alerts.length, openAlerts.length);
  assert.equal(statusBefore.delivery.attention.length, 1);
  assert.equal(statusBefore.connections[0].status, 'untested');
  assert.ok(!JSON.stringify(statusBefore).includes('super-secret-value-9999'));

  const html = await (await fetch(origin + '/__sintheto/operator', { headers: { 'x-actor': 'operator' } })).text();
  assert.ok(!html.includes('<script>x</script>'));
  assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;'));
  assert.ok(!html.includes('super-secret-value-9999'));

  // Operator reconciles uncertain job and acknowledges alert
  const recRes = await fetch(origin + '/__sintheto/operator/actions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-actor': 'operator' },
    body: JSON.stringify({ action: 'reconcile-job', jobId: job.jobId, externalId: 'PO-REC-9', note: 'Verified in ERP' })
  });
  assert.equal(recRes.status, 200);

  const ackRes = await fetch(origin + '/__sintheto/operator/actions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-actor': 'operator' },
    body: JSON.stringify({ action: 'acknowledge-alert', alertId, note: 'Job reconciled' })
  });
  assert.equal(ackRes.status, 200);

  const statusAfter = await (await fetch(origin + '/__sintheto/operator/status', { headers: { 'x-actor': 'operator' } })).json();
  assert.equal(statusAfter.alerts.length, 0);
  assert.equal(statusAfter.delivery.attention.length, 0);
  assert.equal(statusAfter.delivery.summary.reconciled, 1);

  const chain = audit.verifyChain();
  assert.equal(chain.ok, true);
  assert.ok(chain.count >= 4); // 2 denials + reconcile + acknowledge
});
