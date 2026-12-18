import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createConnectionStore, createDeliveryQueue, invokeConnectorAsync } from '../src/index.mjs';
import {
  createWebhookErpPack,
  dispatchApprovedOrder,
  processQueuedErpDeliveries
} from '../examples/webhook-connector/webhook-erp-pack.mjs';

test('webhook ERP connector pack handles idempotent delivery, 401 expiry/recovery, 429 rate limits, and uncertain drops', async t => {
  const workDir = await mkdtemp(join(tmpdir(), 'sintheto-webhook-test-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));

  let mode = 'ok';
  let activeToken = 'secret-v1';
  let seq = 0;
  let postCount = 0;
  const orders = new Map();

  const server = createServer(async (req, res) => {
    if (mode === 'drop-socket' && req.method === 'POST') {
      req.socket.destroy();
      return;
    }
    if (req.headers.authorization !== 'Bearer ' + activeToken) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'expired' }));
      return;
    }
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (mode === 'rate-limit' && req.method === 'POST') {
      res.writeHead(429, { 'retry-after': '1', 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'slow down' }));
      return;
    }
    if (req.method === 'GET' && req.url.startsWith('/orders')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ orders: [...orders.values()] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/orders') {
      postCount++;
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw || '{}');
      const key = req.headers['idempotency-key'] || body.ref;
      if (!orders.has(key)) {
        seq++;
        orders.set(key, {
          externalId: 'ERP-' + seq,
          ref: body.ref,
          supplier: body.supplier,
          status: 'created'
        });
      }
      const created = orders.get(key);
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ externalId: created.externalId, status: created.status }));
      return;
    }
    res.writeHead(404).end();
  });

  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const endpoint = 'http://127.0.0.1:' + server.address().port;

  let currentNow = 1_765_200_000_000;
  const scope = { workspaceId: 'northline', appId: 'northline', environment: 'staging', connectorId: 'erp-webhook' };
  const connectionStore = createConnectionStore({
    directory: join(workDir, 'connections'),
    secretKey: 'test-vault-secret'
  });
  const deliveryQueue = createDeliveryQueue({
    directory: join(workDir, 'queue'),
    now: () => currentNow
  });
  const pack = createWebhookErpPack({ connectionStore, scope });

  connectionStore.connect({
    ...scope,
    endpoint,
    authType: 'bearer',
    secret: activeToken,
    ownerRole: 'finance-ops'
  });
  assert.equal((await connectionStore.testConnection(scope)).status, 'connected');

  // 1. Happy path + duplicate enqueue deduplication.
  const first = await dispatchApprovedOrder({
    deliveryQueue, pack, connectionStore, scope, recordId: 'req-1',
    order: { supplier: 'Acme Tools', costCenter: 'Operations', amountCents: 125000 }
  });
  assert.equal(first.job.status, 'delivered');
  assert.equal(first.job.externalId, 'ERP-1');
  assert.equal(first.duplicate, false);

  const dup = await dispatchApprovedOrder({
    deliveryQueue, pack, connectionStore, scope, recordId: 'req-1',
    order: { supplier: 'Acme Tools', costCenter: 'Operations', amountCents: 125000 }
  });
  assert.equal(dup.duplicate, true);
  assert.equal(postCount, 1);

  const readBack = await invokeConnectorAsync(
    pack.connectors['erp-webhook'].operations['list-orders'],
    { limit: 10 },
    { permissions: ['erp:read'] }
  );
  assert.equal(readBack.length, 1);
  assert.equal(readBack[0]['external-id'], 'ERP-1');

  // 2. Upstream 401 rotates connection into expired; operator reconnects and replays cleanly.
  activeToken = 'secret-v2';
  const failedAuth = await dispatchApprovedOrder({
    deliveryQueue, pack, connectionStore, scope, recordId: 'req-2',
    order: { supplier: 'Northwind', costCenter: 'IT', amountCents: 45000 }
  });
  assert.equal(failedAuth.job.status, 'failed');
  assert.equal(connectionStore.getConnection(scope).status, 'expired');

  connectionStore.reconnect(scope, { secret: 'secret-v2' });
  assert.equal((await connectionStore.testConnection(scope)).status, 'connected');
  deliveryQueue.replay(failedAuth.jobId, { actor: 'finance-ops', reason: 'Rotated ERP bearer token' });
  await dispatchApprovedOrder({
    deliveryQueue, pack, connectionStore, scope, recordId: 'req-2',
    order: { supplier: 'Northwind', costCenter: 'IT', amountCents: 45000 }
  });
  assert.equal(deliveryQueue.getJob(failedAuth.jobId).status, 'delivered');
  assert.equal(deliveryQueue.getJob(failedAuth.jobId).externalId, 'ERP-2');

  // 3. 429 rate-limit respects Retry-After and completes on retry after window passes.
  mode = 'rate-limit';
  const rateLimited = await dispatchApprovedOrder({
    deliveryQueue, pack, connectionStore, scope, recordId: 'req-3',
    order: { supplier: 'Apex Supply', costCenter: 'Field', amountCents: 80000 }
  });
  assert.equal(rateLimited.job.status, 'retry-wait');
  assert.equal(rateLimited.job.lastError.retryAfterMs, 1000);

  mode = 'ok';
  currentNow += 1500;
  await dispatchApprovedOrder({
    deliveryQueue, pack, connectionStore, scope, recordId: 'req-3',
    order: { supplier: 'Apex Supply', costCenter: 'Field', amountCents: 80000 }
  });
  assert.equal(deliveryQueue.getJob(rateLimited.jobId).status, 'delivered');

  // 4. Dropped socket marks job uncertain -> operator reconciles with externalId.
  mode = 'drop-socket';
  const dropped = await dispatchApprovedOrder({
    deliveryQueue, pack, connectionStore, scope, recordId: 'req-4', idempotentProvider: false,
    order: { supplier: 'Contoso Logistics', costCenter: 'Fleet', amountCents: 310000 }
  });
  assert.equal(dropped.job.status, 'uncertain');
  const reconciled = deliveryQueue.reconcile(dropped.jobId, {
    actor: 'finance-ops',
    externalId: 'ERP-MANUAL-99',
    note: 'Confirmed via ERP audit log'
  });
  assert.equal(reconciled.status, 'reconciled');
  assert.equal(reconciled.externalId, 'ERP-MANUAL-99');
});

async function startIsolatedErpServer(t, initialToken, prefix) {
  let activeToken = initialToken;
  let mode = 'ok';
  let seq = 0;
  const requests = [];
  const orders = new Map();

  const server = createServer(async (req, res) => {
    const auth = req.headers.authorization || '';
    if (req.method === 'GET' && req.url === '/') {
      if (auth !== 'Bearer ' + activeToken) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method === 'POST' && req.url === '/orders') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      requests.push({ auth, body, idempotencyKey: req.headers['idempotency-key'] || '' });

      if (auth !== 'Bearer ' + activeToken) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      if (mode === 'rate-limit') {
        res.writeHead(429, { 'retry-after': '2', 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'slow down' }));
        return;
      }
      const key = req.headers['idempotency-key'] || body.ref;
      if (!orders.has(key)) {
        seq++;
        orders.set(key, {
          externalId: prefix + '-' + seq,
          ref: body.ref,
          supplier: body.supplier,
          status: 'created'
        });
      }
      const created = orders.get(key);
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ externalId: created.externalId, status: created.status }));
      return;
    }

    res.writeHead(404).end();
  });

  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  return {
    endpoint: 'http://127.0.0.1:' + server.address().port,
    requests,
    setMode(next) { mode = next; },
    setToken(next) { activeToken = next; }
  };
}

test('SIN-709: shared delivery queue isolates destinations, credentials, rate limits, and revocations across workspaces', async t => {
  const workDir = await mkdtemp(join(tmpdir(), 'sintheto-sin709-ws-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));

  const serverAlpha = await startIsolatedErpServer(t, 'token-alpha', 'ALPHA');
  const serverBeta = await startIsolatedErpServer(t, 'token-beta', 'BETA');

  let currentNow = 1_765_300_000_000;
  const scopeAlpha = { workspaceId: 'workspace-alpha', appId: 'northline', environment: 'staging', connectorId: 'erp-webhook' };
  const scopeBeta = { workspaceId: 'workspace-beta', appId: 'northline', environment: 'staging', connectorId: 'erp-webhook' };

  const connectionStore = createConnectionStore({
    directory: join(workDir, 'connections'),
    secretKey: 'test-vault-secret'
  });
  const deliveryQueue = createDeliveryQueue({
    directory: join(workDir, 'queue'),
    now: () => currentNow
  });
  const pack = createWebhookErpPack({ connectionStore });

  connectionStore.connect({
    ...scopeAlpha,
    endpoint: serverAlpha.endpoint,
    authType: 'bearer',
    secret: 'token-alpha',
    ownerRole: 'finance-ops'
  });
  connectionStore.connect({
    ...scopeBeta,
    endpoint: serverBeta.endpoint,
    authType: 'bearer',
    secret: 'token-beta',
    ownerRole: 'finance-ops'
  });
  assert.equal((await connectionStore.testConnection(scopeAlpha)).status, 'connected');
  assert.equal((await connectionStore.testConnection(scopeBeta)).status, 'connected');

  // 1. Two workspaces dispatching the same recordId on a shared queue do not collide or leak credentials.
  const alphaShared = await dispatchApprovedOrder({
    deliveryQueue,
    pack,
    connectionStore,
    scope: scopeAlpha,
    recordId: 'req-shared-1',
    order: { supplier: 'Alpha Supplier', costCenter: 'Ops', amountCents: 11000 }
  });
  const betaShared = await dispatchApprovedOrder({
    deliveryQueue,
    pack,
    connectionStore,
    scope: scopeBeta,
    recordId: 'req-shared-1',
    order: { supplier: 'Beta Supplier', costCenter: 'IT', amountCents: 22000 }
  });
  assert.equal(alphaShared.duplicate, false);
  assert.equal(betaShared.duplicate, false);
  assert.equal(alphaShared.job.status, 'delivered');
  assert.equal(betaShared.job.status, 'delivered');
  assert.equal(alphaShared.job.externalId, 'ALPHA-1');
  assert.equal(betaShared.job.externalId, 'BETA-1');

  // 2. Delayed retry on workspace-alpha neither throttles workspace-beta nor uses beta's credentials when alpha retries.
  serverAlpha.setMode('rate-limit');
  const alphaDelayed = await dispatchApprovedOrder({
    deliveryQueue,
    pack,
    connectionStore,
    scope: scopeAlpha,
    recordId: 'req-delayed',
    order: { supplier: 'Alpha Delayed', costCenter: 'Ops', amountCents: 33000 }
  });
  assert.equal(alphaDelayed.job.status, 'retry-wait');

  const betaImmediate = await dispatchApprovedOrder({
    deliveryQueue,
    pack,
    connectionStore,
    scope: scopeBeta,
    recordId: 'req-beta-now',
    order: { supplier: 'Beta Immediate', costCenter: 'IT', amountCents: 44000 }
  });
  assert.equal(betaImmediate.job.status, 'delivered');
  assert.equal(betaImmediate.job.externalId, 'BETA-2');

  serverAlpha.setMode('ok');
  currentNow += 2500;
  const betaLater = await dispatchApprovedOrder({
    deliveryQueue,
    pack,
    connectionStore,
    scope: scopeBeta,
    recordId: 'req-beta-later',
    order: { supplier: 'Beta Later', costCenter: 'IT', amountCents: 55000 }
  });
  assert.equal(betaLater.job.status, 'delivered');
  assert.equal(deliveryQueue.getJob(alphaDelayed.jobId).status, 'delivered');
  assert.equal(deliveryQueue.getJob(alphaDelayed.jobId).externalId, 'ALPHA-2');

  // 3. Revoking workspace-alpha before its delayed retry blocks alpha without touching workspace-beta.
  serverAlpha.setMode('rate-limit');
  const alphaBeforeRevoke = await dispatchApprovedOrder({
    deliveryQueue,
    pack,
    connectionStore,
    scope: scopeAlpha,
    recordId: 'req-revoked',
    order: { supplier: 'Alpha Revoked', costCenter: 'Ops', amountCents: 66000 }
  });
  assert.equal(alphaBeforeRevoke.job.status, 'retry-wait');
  const alphaCountBeforeRevoke = serverAlpha.requests.length;

  connectionStore.revoke(scopeAlpha, { actor: 'sec-ops', reason: 'Rotated out' });
  currentNow += 2500;

  const betaAfterRevoke = await dispatchApprovedOrder({
    deliveryQueue,
    pack,
    connectionStore,
    scope: scopeBeta,
    recordId: 'req-beta-after-revoke',
    order: { supplier: 'Beta After Revoke', costCenter: 'IT', amountCents: 77000 }
  });
  assert.equal(betaAfterRevoke.job.status, 'delivered');
  const alphaRevokedJob = deliveryQueue.getJob(alphaBeforeRevoke.jobId);
  assert.equal(alphaRevokedJob.status, 'failed');
  assert.equal(alphaRevokedJob.lastError.code, 'connection-revoked');
  assert.equal(serverAlpha.requests.length, alphaCountBeforeRevoke);

  // 4. 401 expiry on workspace-beta marks only workspace-beta as expired.
  connectionStore.reconnect(scopeAlpha, { secret: 'token-alpha' });
  assert.equal((await connectionStore.testConnection(scopeAlpha)).status, 'connected');

  serverBeta.setToken('token-beta-v2');
  const betaExpired = await dispatchApprovedOrder({
    deliveryQueue,
    pack,
    connectionStore,
    scope: scopeBeta,
    recordId: 'req-beta-expired',
    order: { supplier: 'Beta Expired', costCenter: 'IT', amountCents: 88000 }
  });
  assert.equal(betaExpired.job.status, 'failed');
  assert.equal(connectionStore.getConnection(scopeBeta).status, 'expired');
  assert.equal(connectionStore.getConnection(scopeAlpha).status, 'connected');

  // Verify zero cross-workspace credential or order leakage across the entire run.
  assert.equal(serverAlpha.requests.some(r => r.auth === 'Bearer token-beta' || String(r.body.supplier).startsWith('Beta')), false);
  assert.equal(serverBeta.requests.some(r => r.auth === 'Bearer token-alpha' || String(r.body.supplier).startsWith('Alpha')), false);
});

test('SIN-709: queued jobs resolve operation, scope, and grants from the queued work only', async t => {
  const workDir = await mkdtemp(join(tmpdir(), 'sintheto-sin709-grants-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));

  const serverAlpha = await startIsolatedErpServer(t, 'token-alpha', 'ALPHA');
  const serverBeta = await startIsolatedErpServer(t, 'token-beta', 'BETA');

  let currentNow = 1_765_310_000_000;
  const scopeAlpha = { workspaceId: 'workspace-alpha', appId: 'northline', environment: 'staging', connectorId: 'erp-webhook' };
  const scopeBeta = { workspaceId: 'workspace-beta', appId: 'northline', environment: 'staging', connectorId: 'erp-webhook' };

  const connectionStore = createConnectionStore({
    directory: join(workDir, 'connections'),
    secretKey: 'test-vault-secret'
  });
  const deliveryQueue = createDeliveryQueue({
    directory: join(workDir, 'queue'),
    now: () => currentNow
  });
  const pack = createWebhookErpPack({ connectionStore });

  connectionStore.connect({
    ...scopeAlpha,
    endpoint: serverAlpha.endpoint,
    authType: 'bearer',
    secret: 'token-alpha',
    ownerRole: 'finance-ops'
  });
  connectionStore.connect({
    ...scopeBeta,
    endpoint: serverBeta.endpoint,
    authType: 'bearer',
    secret: 'token-beta',
    ownerRole: 'finance-ops'
  });
  await connectionStore.testConnection(scopeAlpha);
  await connectionStore.testConnection(scopeBeta);

  // 1. Alpha queued without erp:write cannot borrow Beta's erp:write grant during the same processDue pass.
  const deniedAlpha = deliveryQueue.enqueue({
    idempotencyKey: 'workspace-alpha:staging:northline:1:req-no-write:erp-webhook:create-order',
    appId: 'northline',
    revision: '1',
    recordId: 'req-no-write',
    connector: 'erp-webhook',
    operation: 'create-order',
    connectionScope: scopeAlpha,
    permissions: ['erp:read'],
    input: {
      ref: 'req-no-write',
      supplier: 'Alpha ReadOnly',
      'cost-center': 'Ops',
      'amount-cents': 1500
    }
  });
  const betaWithWrite = await dispatchApprovedOrder({
    deliveryQueue,
    pack,
    connectionStore,
    scope: scopeBeta,
    recordId: 'req-beta-write',
    permissions: ['erp:read', 'erp:write'],
    order: { supplier: 'Beta Write', costCenter: 'IT', amountCents: 2500 }
  });
  assert.equal(betaWithWrite.job.status, 'delivered');
  const deniedAlphaJob = deliveryQueue.getJob(deniedAlpha.job.jobId);
  assert.equal(deniedAlphaJob.status, 'failed');
  assert.equal(deniedAlphaJob.lastError.code, 'missing-permission');
  assert.equal(serverAlpha.requests.length, 0);

  // 2. Dynamic grant revocation via resolvePermissions blocks alpha on delayed retry while beta succeeds.
  serverAlpha.setMode('rate-limit');
  const alphaGrantWait = await dispatchApprovedOrder({
    deliveryQueue,
    pack,
    connectionStore,
    scope: scopeAlpha,
    recordId: 'req-grant-revoked',
    permissions: ['erp:read', 'erp:write'],
    order: { supplier: 'Alpha Grant Revoked', costCenter: 'Ops', amountCents: 3500 }
  });
  assert.equal(alphaGrantWait.job.status, 'retry-wait');

  serverAlpha.setMode('ok');
  currentNow += 2500;
  const activeGrants = new Map([
    [scopeAlpha.workspaceId, ['erp:read']],
    [scopeBeta.workspaceId, ['erp:read', 'erp:write']]
  ]);

  const betaDynamic = await dispatchApprovedOrder({
    deliveryQueue,
    pack,
    connectionStore,
    scope: scopeBeta,
    recordId: 'req-beta-dynamic',
    permissions: ['erp:read', 'erp:write'],
    resolvePermissions: queued => activeGrants.get(queued.connectionScope?.workspaceId) ?? [],
    order: { supplier: 'Beta Dynamic', costCenter: 'IT', amountCents: 4500 }
  });
  assert.equal(betaDynamic.job.status, 'delivered');
  const alphaGrantFailed = deliveryQueue.getJob(alphaGrantWait.jobId);
  assert.equal(alphaGrantFailed.status, 'failed');
  assert.equal(alphaGrantFailed.lastError.code, 'missing-permission');

  // 3. Unknown operation and missing/mismatched scope fail closed with zero HTTP calls.
  const unknownOp = deliveryQueue.enqueue({
    idempotencyKey: 'workspace-alpha:staging:northline:1:req-unknown-op:erp-webhook:delete-order',
    appId: 'northline',
    revision: '1',
    recordId: 'req-unknown-op',
    connector: 'erp-webhook',
    operation: 'delete-order',
    connectionScope: scopeAlpha,
    permissions: ['erp:read', 'erp:write'],
    input: {}
  });
  const badScope = deliveryQueue.enqueue({
    idempotencyKey: 'workspace-alpha:staging:northline:1:req-bad-scope:erp-webhook:create-order',
    appId: 'other-app',
    revision: '1',
    recordId: 'req-bad-scope',
    connector: 'erp-webhook',
    operation: 'create-order',
    connectionScope: scopeAlpha,
    permissions: ['erp:read', 'erp:write'],
    input: {
      ref: 'req-bad-scope',
      supplier: 'Bad Scope',
      'cost-center': 'Ops',
      'amount-cents': 500
    }
  });

  const alphaBeforeDrain = serverAlpha.requests.length;
  const drainSummary = await processQueuedErpDeliveries({ deliveryQueue, pack, connectionStore });
  assert.equal(drainSummary.failed, 2);
  assert.equal(deliveryQueue.getJob(unknownOp.job.jobId).lastError.code, 'unknown-operation');
  assert.equal(deliveryQueue.getJob(badScope.job.jobId).lastError.code, 'invalid-connection-scope');
  assert.equal(serverAlpha.requests.length, alphaBeforeDrain);
});
