import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { connectorError, defineConnector, invokeConnectorAsync } from '../src/connectors.mjs';
import { createDeliveryQueue } from '../src/delivery-jobs.mjs';

test('delivery queue persists stable job IDs, deduplicates triggers, honors rate limits across restart, and reconciles lost responses', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sintheto-delivery-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const externalRecords = new Map();
  let nextSeq = 1;
  let mode = 'ok';

  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const idemKey = req.headers['idempotency-key'];

    if (mode === 'rate-limit') {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '2' });
      res.end(JSON.stringify({ error: 'too many requests' }));
      return;
    }
    if (mode === 'outage') {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'maintenance window' }));
      return;
    }
    if (mode === 'drop-after-write') {
      if (!externalRecords.has(idemKey)) {
        externalRecords.set(idemKey, { id: 'ext-' + (nextSeq++), ref: body.ref });
      }
      // Simulate lost response after the provider persisted the effect.
      req.socket.destroy();
      return;
    }
    if (body.badTarget) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid account code' }));
      return;
    }
    if (!externalRecords.has(idemKey)) {
      externalRecords.set(idemKey, { id: 'ext-' + (nextSeq++), ref: body.ref });
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(externalRecords.get(idemKey)));
  });

  const ready = once(provider, 'listening');
  provider.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => provider.close(resolve)));
  await ready;
  const endpoint = 'http://127.0.0.1:' + provider.address().port;

  let clock = Date.parse('2026-12-07T10:00:00Z');
  const queue1 = createDeliveryQueue({ directory: dir, now: () => clock, maxAttempts: 4, baseBackoffMs: 500 });

  async function executeHttp({ idempotencyKey, input }) {
    try {
      const response = await fetch(endpoint + '/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(1500)
      });
      if (response.status === 429) {
        const retrySec = Number(response.headers.get('retry-after') || '1');
        throw connectorError('temporary-failure', 'Rate limited by provider.', { status: 429, retryAfterMs: retrySec * 1000 });
      }
      if (response.status >= 500) {
        throw connectorError('temporary-failure', 'Provider unavailable.', { status: response.status });
      }
      if (!response.ok) {
        throw connectorError('permanent-failure', 'Provider rejected payload.', { status: response.status });
      }
      const created = await response.json();
      return { externalId: created.id, summary: 'Synced ' + created.ref };
    } catch (error) {
      if (error.name === 'ConnectorError') throw error;
      // Network drop after POST -> uncertain outcome.
      throw connectorError('temporary-failure', 'Connection closed before response was received.', {
        code: 'lost-response',
        uncertain: true
      });
    }
  }

  // 1. Repeated enqueue with the same idempotencyKey creates one jobId.
  const first = queue1.enqueue({
    idempotencyKey: 'northline:rev-3:req-100:erp.create-order',
    appId: 'northline',
    revision: '3',
    recordId: 'req-100',
    connector: 'erp',
    operation: 'create-order',
    input: { ref: 'PO-100' }
  });
  const duplicate = queue1.enqueue({
    idempotencyKey: 'northline:rev-3:req-100:erp.create-order',
    appId: 'northline',
    revision: '3',
    recordId: 'req-100',
    connector: 'erp',
    operation: 'create-order',
    input: { ref: 'PO-100' }
  });
  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(first.job.jobId, duplicate.job.jobId);

  // 2. Hit HTTP 429 rate limit, then verify queue waits out retryAfterMs and survives restart.
  mode = 'rate-limit';
  const rateRun = await queue1.processDue({ execute: executeHttp });
  assert.equal(rateRun.retryWait, 1);

  // Too early (only +500ms vs 2000ms retryAfterMs): skipped cleanly.
  clock += 500;
  const tooSoon = await queue1.processDue({ execute: executeHttp });
  assert.equal(tooSoon.skipped, 1);
  assert.equal(tooSoon.processed, 0);

  // Restart into a new queue instance after 503 outage resolves, advance clock beyond Retry-After.
  clock += 2000;
  mode = 'outage';
  const queue2 = createDeliveryQueue({ directory: dir, now: () => clock, maxAttempts: 4, baseBackoffMs: 500 });
  const outageRun = await queue2.processDue({ execute: executeHttp });
  assert.equal(outageRun.retryWait, 1);

  clock += 2000;
  mode = 'ok';
  const okRun = await queue2.processDue({ execute: executeHttp });
  assert.equal(okRun.delivered, 1);
  assert.equal(queue2.getJob(first.job.jobId).externalId, 'ext-1');
  assert.equal(queue2.getJob(first.job.jobId).attempts.length, 3);

  // 3. Lost response after external write -> uncertain -> operator replay preserves jobId/idempotencyKey and reconciles to single external record.
  mode = 'drop-after-write';
  const uncertainJob = queue2.enqueue({
    idempotencyKey: 'northline:rev-3:req-101:erp.create-order',
    appId: 'northline',
    revision: '3',
    recordId: 'req-101',
    connector: 'erp',
    operation: 'create-order',
    input: { ref: 'PO-101' }
  }).job;
  const dropped = await queue2.processDue({ execute: executeHttp });
  assert.equal(dropped.uncertain, 1);
  assert.equal(queue2.getJob(uncertainJob.jobId).status, 'uncertain');
  assert.match(queue2.getJob(uncertainJob.jobId).lastError.guidance, /idempotencyKey/);
  // Provider already created ext-2 once before dropping the response.
  assert.equal(externalRecords.size, 2);

  mode = 'ok';
  const replayed = queue2.replay(uncertainJob.jobId, { actor: 'ops-alice', reason: 'Verify lost POST response' });
  assert.equal(replayed.status, 'queued');
  assert.equal(replayed.replays.length, 1);
  const replayRun = await queue2.processDue({ execute: executeHttp });
  assert.equal(replayRun.delivered, 1);
  // Still only 2 external records total; reconciled to ext-2 without duplicate creation.
  assert.equal(externalRecords.size, 2);
  assert.equal(queue2.getJob(uncertainJob.jobId).externalId, 'ext-2');

  // 4. Non-idempotent provider uncertain outcome -> manual operator reconcile(), plus permanent failure.
  mode = 'drop-after-write';
  const nonIdem = queue2.enqueue({
    idempotencyKey: 'northline:rev-3:req-102:erp.create-order',
    appId: 'northline',
    revision: '3',
    recordId: 'req-102',
    connector: 'erp',
    operation: 'create-order',
    idempotentProvider: false,
    input: { ref: 'PO-102' }
  }).job;
  await queue2.processDue({ execute: executeHttp });
  const nonIdemState = queue2.getJob(nonIdem.jobId);
  assert.equal(nonIdemState.status, 'uncertain');
  assert.match(nonIdemState.lastError.guidance, /non-idempotent/i);

  const reconciled = queue2.reconcile(nonIdem.jobId, {
    actor: 'ops-alice',
    externalId: 'ext-3',
    note: 'Confirmed PO-102 exists in ERP portal.'
  });
  assert.equal(reconciled.status, 'reconciled');
  assert.equal(reconciled.externalId, 'ext-3');

  mode = 'ok';
  const perm = queue2.enqueue({
    idempotencyKey: 'northline:rev-3:req-103:erp.create-order',
    appId: 'northline',
    revision: '3',
    recordId: 'req-103',
    connector: 'erp',
    operation: 'create-order',
    input: { ref: 'PO-103', badTarget: true }
  }).job;
  const permRun = await queue2.processDue({ execute: executeHttp });
  assert.equal(permRun.failed, 1);
  assert.equal(queue2.getJob(perm.jobId).status, 'failed');
  assert.equal(queue2.getJob(perm.jobId).attempts.length, 1);
});

test('SIN-710: timed-out writes pause non-idempotent jobs across restarts and retain idempotencyKey on safe replay', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sintheto-sin710-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const externalRecords = new Map();
  const seenRequests = [];
  let seq = 0;
  let responseDelayMs = 200;

  const provider = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/orders') {
      res.writeHead(404).end();
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const idemKey = req.headers['idempotency-key'] || '';
    seenRequests.push({ idemKey, ref: body.ref });

    if (!externalRecords.has(idemKey)) {
      seq++;
      externalRecords.set(idemKey, { id: 'ext-timeout-' + seq, ref: body.ref });
    }
    const created = externalRecords.get(idemKey);

    if (responseDelayMs > 0) {
      await new Promise(resolve => setTimeout(resolve, responseDelayMs));
    }
    if (!res.destroyed && !res.writableEnded) {
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify(created));
    }
  });

  await once(provider.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { provider.close(done); provider.closeAllConnections(); }));
  const endpoint = 'http://127.0.0.1:' + provider.address().port;

  const connector = defineConnector('erp-write', {
    permissions: ['erp:write'],
    operations: {
      'create-order': {
        mode: 'write',
        timeoutMs: 60,
        requiredPermissions: ['erp:write'],
        input: { ref: { type: 'text' }, 'idempotency-key': { type: 'text' } },
        result: { id: 'text', ref: 'text' },
        async run(input, { signal }) {
          const res = await fetch(endpoint + '/orders', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'idempotency-key': input['idempotency-key']
            },
            body: JSON.stringify({ ref: input.ref }),
            signal
          });
          return res.json();
        }
      }
    }
  });
  const writeOp = connector.operations['create-order'];

  const executeWrite = ({ idempotencyKey, input }) =>
    invokeConnectorAsync(
      writeOp,
      { ref: input.ref, 'idempotency-key': idempotencyKey },
      { permissions: ['erp:write'] }
    ).then(result => ({ externalId: result.id, summary: 'Created ' + result.ref }));

  // 1. Non-idempotent job times out after provider accepted write -> pauses for reconciliation across restarts.
  const queue1 = createDeliveryQueue({ directory: dir, maxAttempts: 4, baseBackoffMs: 10 });
  const nonIdem = queue1.enqueue({
    idempotencyKey: 'northline:rev-4:req-201:erp-write.create-order',
    appId: 'northline',
    revision: '4',
    recordId: 'req-201',
    connector: 'erp-write',
    operation: 'create-order',
    idempotentProvider: false,
    input: { ref: 'PO-201' }
  }).job;

  const firstRun = await queue1.processDue({ execute: executeWrite });
  assert.equal(firstRun.uncertain, 1);
  assert.equal(externalRecords.size, 1);

  const afterTimeout = queue1.getJob(nonIdem.jobId);
  assert.equal(afterTimeout.status, 'uncertain');
  assert.equal(afterTimeout.lastError.code, 'timeout');
  assert.equal(afterTimeout.lastError.uncertain, true);

  // Restart into a fresh queue instance; job stays paused and rejects replay().
  responseDelayMs = 0;
  const queueRestarted = createDeliveryQueue({ directory: dir, maxAttempts: 4, baseBackoffMs: 10 });
  const restartedJob = queueRestarted.getJob(nonIdem.jobId);
  assert.equal(restartedJob.status, 'uncertain');

  const idlePass = await queueRestarted.processDue({ execute: executeWrite });
  assert.equal(idlePass.processed, 0);
  assert.equal(seenRequests.length, 1);

  assert.throws(
    () => queueRestarted.replay(nonIdem.jobId, { actor: 'ops-alice', reason: 'Attempt unsafe replay' }),
    /non-idempotent.*reconcile/i
  );

  const reconciled = queueRestarted.reconcile(nonIdem.jobId, {
    actor: 'ops-alice',
    externalId: 'ext-timeout-1',
    note: 'Confirmed PO-201 exists in ERP after timeout.'
  });
  assert.equal(reconciled.status, 'reconciled');
  assert.equal(reconciled.externalId, 'ext-timeout-1');
  assert.equal(seenRequests.length, 1);

  // 2. Idempotent job times out after provider accepted write -> safe replay retains original idempotencyKey.
  responseDelayMs = 200;
  const idemKey = 'northline:rev-4:req-202:erp-write.create-order';
  const idemJob = queueRestarted.enqueue({
    idempotencyKey: idemKey,
    appId: 'northline',
    revision: '4',
    recordId: 'req-202',
    connector: 'erp-write',
    operation: 'create-order',
    idempotentProvider: true,
    input: { ref: 'PO-202' }
  }).job;

  const idemTimeoutRun = await queueRestarted.processDue({ execute: executeWrite });
  assert.equal(idemTimeoutRun.uncertain, 1);
  assert.equal(externalRecords.size, 2);

  responseDelayMs = 0;
  const queueAfterRestart = createDeliveryQueue({ directory: dir, maxAttempts: 4, baseBackoffMs: 10 });
  assert.equal(queueAfterRestart.getJob(idemJob.jobId).status, 'uncertain');

  const replayed = queueAfterRestart.replay(idemJob.jobId, {
    actor: 'ops-alice',
    reason: 'Safe idempotent retry after write timeout'
  });
  assert.equal(replayed.status, 'queued');

  const replayRun = await queueAfterRestart.processDue({ execute: executeWrite });
  assert.equal(replayRun.delivered, 1);

  const completed = queueAfterRestart.getJob(idemJob.jobId);
  assert.equal(completed.status, 'delivered');
  assert.equal(completed.externalId, 'ext-timeout-2');
  assert.equal(externalRecords.size, 2);
  assert.deepEqual(
    seenRequests.filter(r => r.ref === 'PO-202').map(r => r.idemKey),
    [idemKey, idemKey]
  );
});
