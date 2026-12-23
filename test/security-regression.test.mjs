import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAppServer } from '../src/server.mjs';
import { createOperatorDashboardHandler } from '../src/operator-dashboard.mjs';
import { createProductionAudit } from '../src/audit.mjs';

function rawRequest(port, path, { method = 'GET', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, path, method, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8')
      }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('SIN-522: operator dashboard enforces Host, timeout, security headers, fail-closed auth, and CSRF guards', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin522-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const appsDir = join(scratch, 'apps');
  const dataDir = join(scratch, 'data');
  await mkdir(appsDir, { recursive: true });
  await mkdir(dataDir, { recursive: true });
  await writeFile(join(appsDir, 'hello.json'), JSON.stringify({
    version: 1, id: 'hello', title: 'Hello', blocks: [{ type: 'text', heading: 'Hi', body: 'Test' }]
  }));

  const audit = createProductionAudit({ directory: join(scratch, 'audit') });
  let slowMode = false;
  const operatorHandler = createOperatorDashboardHandler({
    audit,
    authenticate: async req => {
      if (slowMode) {
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      return req.headers['x-operator-token'] === 'ops-tok'
        ? { id: 'ops-1', roles: ['operator'] }
        : null;
    }
  });
  const server = createAppServer({
    directory: appsDir,
    dataDirectory: dataDir,
    requestTimeoutMs: 80,
    operatorHandler
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const port = server.address().port;
  const origin = 'http://127.0.0.1:' + port;

  // DNS rebinding / bad Host header rejected before operator handler
  const badHost = await rawRequest(port, '/__sintheto/operator/status', {
    headers: { host: 'evil.example', 'x-operator-token': 'ops-tok' }
  });
  assert.equal(badHost.status, 400);

  // Full security headers on JSON and HTML operator responses
  const statusRes = await fetch(origin + '/__sintheto/operator/status', {
    headers: { 'x-operator-token': 'ops-tok' }
  });
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(statusRes.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(statusRes.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(statusRes.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.match(statusRes.headers.get('content-security-policy'), /frame-ancestors 'none'/);

  const htmlRes = await fetch(origin + '/__sintheto/operator', {
    headers: { 'x-operator-token': 'ops-tok' }
  });
  assert.equal(htmlRes.status, 200);
  assert.match(htmlRes.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');

  // Cross-origin Origin rejected with 403
  const crossOrigin = await fetch(origin + '/__sintheto/operator/actions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://attacker.example',
      'x-operator-token': 'ops-tok'
    },
    body: JSON.stringify({ action: 'acknowledge-alert', alertId: 'a1' })
  });
  assert.equal(crossOrigin.status, 403);

  // Fetch Metadata cross-site rejected with 403
  const crossSite = await fetch(origin + '/__sintheto/operator/actions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'sec-fetch-site': 'cross-site',
      'x-operator-token': 'ops-tok'
    },
    body: JSON.stringify({ action: 'acknowledge-alert', alertId: 'a1' })
  });
  assert.equal(crossSite.status, 403);

  // Form-urlencoded without same-origin Origin rejected with 403
  const formNoOrigin = await fetch(origin + '/__sintheto/operator/actions', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-operator-token': 'ops-tok'
    },
    body: 'action=acknowledge-alert&alertId=a1'
  });
  assert.equal(formNoOrigin.status, 403);

  // Request timeout applies to operatorHandler
  slowMode = true;
  const timedOut = await fetch(origin + '/__sintheto/operator/status', {
    headers: { 'x-operator-token': 'ops-tok' }
  });
  assert.equal(timedOut.status, 504);
  slowMode = false;

  // Missing authenticate or empty allowedRoles fails closed
  const noAuthHandler = createOperatorDashboardHandler({ audit });
  const noAuthServer = createAppServer({ directory: appsDir, dataDirectory: dataDir, operatorHandler: noAuthHandler });
  await once(noAuthServer.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { noAuthServer.close(done); noAuthServer.closeAllConnections(); }));
  assert.equal((await fetch('http://127.0.0.1:' + noAuthServer.address().port + '/__sintheto/operator/status')).status, 401);

  const emptyRolesHandler = createOperatorDashboardHandler({
    audit,
    authenticate: async () => ({ id: 'ops-1', roles: ['operator'] }),
    allowedRoles: []
  });
  const emptyRolesServer = createAppServer({ directory: appsDir, dataDirectory: dataDir, operatorHandler: emptyRolesHandler });
  await once(emptyRolesServer.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { emptyRolesServer.close(done); emptyRolesServer.closeAllConnections(); }));
  assert.equal((await fetch('http://127.0.0.1:' + emptyRolesServer.address().port + '/__sintheto/operator/status')).status, 403);

  assert.equal(audit.verifyChain().ok, true);
});
