import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAppServer, createBuiltinRegistry } from '../src/index.mjs';
import { createConnectionStore } from '../src/connections.mjs';
import { validate } from '../src/definition.mjs';
import { createDeliveryQueue } from '../src/delivery-jobs.mjs';
import { createMemoryStorage } from '../src/preview.mjs';
import { amountToCents, createWorkflowDeliveryBridge } from '../src/workflow-effects.mjs';
import { createWebhookErpPack, processQueuedErpDeliveries } from '../examples/webhook-connector/webhook-erp-pack.mjs';

test('SIN-712: Northline standard and escalated approvals create one ERP order in USD cents, declines create none, restart-safe', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin712-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const receivedOrders = [];
  const seenKeys = new Map();
  const erpServer = createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      if (req.method !== 'POST') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      const payload = JSON.parse(raw || '{}');
      const key = req.headers['idempotency-key'] || payload['idempotency-key'];
      if (key && seenKeys.has(key)) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(seenKeys.get(key)));
        return;
      }
      const order = {
        externalId: 'PO-' + (1000 + receivedOrders.length + 1),
        status: 'accepted',
        ...payload
      };
      receivedOrders.push(order);
      if (key) seenKeys.set(key, order);
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify(order));
    });
  });
  await once(erpServer.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { erpServer.close(done); erpServer.closeAllConnections(); }));
  const erpOrigin = 'http://127.0.0.1:' + erpServer.address().port;

  const scope = { workspaceId: 'ws-north', appId: 'northline', environment: 'staging', connectorId: 'erp-webhook' };
  const connStore = createConnectionStore({ directory: join(scratch, 'conns'), secretKey: 'pilot-secret-key' });
  connStore.connect({
    ...scope,
    endpoint: erpOrigin,
    authType: 'bearer',
    secret: 'erp-tok-123',
    ownerRole: 'finance-ops'
  });
  await connStore.testConnection(scope);

  const queueDir = join(scratch, 'queue');
  let queue = createDeliveryQueue({ directory: queueDir });
  const bridge = createWorkflowDeliveryBridge({
    deliveryQueue: queue,
    connector: 'erp-webhook',
    operation: 'create-order',
    connectionScope: scope,
    permissions: ['erp:write'],
    approveStates: ['approved'],
    mapRecord: record => ({
      ref: record.id,
      supplier: record.values.supplier,
      'cost-center': record.values.team,
      'amount-cents': amountToCents(record.values.amount, 'USD')
    })
  });

  const northline = JSON.parse(await readFile('apps/northline.json', 'utf8'));
  const registry = createBuiltinRegistry();
  const validated = validate(northline, registry);
  const storage = createMemoryStorage();

  const server = createAppServer({
    registry,
    storage,
    getDefinitions: () => ({ apps: new Map([[validated.id, validated]]), errors: [] }),
    onWorkflowTransition: event => bridge.handleTransition(event)
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;

  const submit = async (text, amount) => {
    const res = await fetch(origin + '/northline/spend', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
      body: new URLSearchParams({ text, team: 'Facilities', supplier: 'Northwind Depot', amount }),
      redirect: 'manual'
    });
    assert.equal(res.status, 303);
  };

  await submit('Standard drill', '4999.99');
  await submit('Escalated generator', '5000.00');
  await submit('Declined chairs', '250.00');

  const rows = storage.read('workflow', 'northline', 'spend');
  const decide = async (text, decision, reason) => {
    const row = rows.find(r => r.text === text);
    const queueHtml = await (await fetch(origin + '/northline/requests')).text();
    const forms = [...queueHtml.matchAll(new RegExp('<form[^>]*action="/northline/spend/' + row.id + '[^"]*"[^>]*>([\\s\\S]*?)</form>', 'g'))];
    const match = forms.find(f => f[1].includes('value="' + decision + '"'));
    assert.ok(match, 'Expected form ' + decision + ' for ' + text);
    const body = { decisionReason: reason, approved: 'yes' };
    for (const [, name, value] of match[1].matchAll(/<input\s+type="hidden"\s+name="([^"]+)"\s+value="([^"]*)"/g)) {
      body[name] = value;
    }
    const res = await fetch(origin + '/northline/spend/' + row.id, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
      body: new URLSearchParams(body),
      redirect: 'manual'
    });
    assert.equal(res.status, 303);
  };

  // Standard approval, escalated approval, and decline
  await decide('Standard drill', 'approve-standard', 'Standard ok');
  await decide('Escalated generator', 'approve-escalated', 'Escalated ok');
  await decide('Declined chairs', 'decline-standard', 'Not needed');

  // Enqueued 2 jobs only (decline created none)
  assert.equal(queue.listJobs().length, 2);

  // Simulate process restart between approval and dispatch
  queue = createDeliveryQueue({ directory: queueDir });
  const erpPack = createWebhookErpPack({ connectionStore: connStore, scope });
  await processQueuedErpDeliveries({ deliveryQueue: queue, pack: erpPack, connectionStore: connStore });
  // Second pass must create zero duplicates
  await processQueuedErpDeliveries({ deliveryQueue: queue, pack: erpPack, connectionStore: connStore });

  assert.equal(receivedOrders.length, 2, JSON.stringify(queue.listJobs()));
  const cents = receivedOrders.map(o => o.amountCents ?? o['amount-cents']).sort((a, b) => a - b);
  assert.deepEqual(cents, [499999, 500000]);
  assert.ok(receivedOrders.every(o => o.supplier === 'Northwind Depot' && (o.costCenter ?? o['cost-center']) === 'Facilities'));
  const delivered = queue.listJobs().every(j => j.status === 'delivered' && (j.externalId || j.result?.externalId || j.externalResult?.externalId)?.startsWith('PO-'));
  assert.equal(delivered, true);
});
