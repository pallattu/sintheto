import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { constants as cryptoConstants, createHash, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAppServer } from '../src/server.mjs';
import { createOperatorDashboardHandler } from '../src/operator-dashboard.mjs';
import { createProductionAudit } from '../src/audit.mjs';
import { assertSafeOutboundUrl, isBlockedIp, readBoundedResponse, safeFetch } from '../src/safe-fetch.mjs';
import { createConnectionStore } from '../src/connections.mjs';
import { capturePilotBackup, restorePilotBackup } from '../src/pilot-recovery.mjs';
import { createSqliteStorage } from '../src/storage-sqlite.mjs';
import { createFileStorage } from '../src/storage.mjs';
import { createStudioServer } from '../src/studio.mjs';
import { builderReleasePath } from '../src/application.mjs';
import { serializeEntityCsv } from '../src/entity-csv.mjs';
import { checkedActor } from '../src/access.mjs';
import { createOidcHostAuth, verifySignedIdToken } from '../src/idp.mjs';
import { createHostSessions, createSqliteHostSessions } from '../src/session.mjs';
import { createWorkspaceAdmin } from '../src/workspace-admin.mjs';
import { computePackTreeDigest, signPack, verifyPackSignature } from '../src/pack-signing.mjs';
import { loadShareablePack } from '../src/pack-registry.mjs';
import { createPackInstallManager } from '../src/pack-lifecycle.mjs';
import { approveRelease, releaseDefinitions, stageRelease } from '../src/releases.mjs';
import { startTenantProcess } from '../src/tenant-process.mjs';
import { validate } from '../src/definition.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { createServer } from 'node:http';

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
  assert.equal(statusRes.headers.get('referrer-policy'), 'same-origin');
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

test('SIN-523: safeFetch blocks SSRF IPs, DNS rebinding, redirects, oversized bodies, and unallowlisted hosts', async t => {
  // Blocked IP literals (IPv4 private/IMDS/loopback, IPv6, IPv4-mapped IPv6)
  for (const ip of [
    '169.254.169.254', '10.0.0.1', '172.16.0.5', '192.168.1.10', '0.0.0.0', '100.64.0.1',
    '224.0.0.1', '255.255.255.255', '::', 'fc00::1', 'fd12::1', 'fe80::1', 'ff02::1',
    '::ffff:169.254.169.254', '::ffff:10.0.0.1', '::ffff:c0a8:0101', '::ffff:7f00:0001'
  ]) {
    assert.equal(isBlockedIp(ip, { allowLoopback: false }), true, 'Expected blocked IP: ' + ip);
  }
  assert.equal(isBlockedIp('127.0.0.1', { allowLoopback: false }), true);
  assert.equal(isBlockedIp('127.0.0.1', { allowLoopback: true }), false);
  assert.equal(isBlockedIp('::1', { allowLoopback: true }), false);
  assert.equal(isBlockedIp('::ffff:169.254.169.254', { allowLoopback: true }), true);
  assert.equal(isBlockedIp('93.184.216.34', { allowLoopback: false }), false);

  // URL policy checks
  assert.throws(() => assertSafeOutboundUrl('https://169.254.169.254/latest/meta-data'), /private|link-local/i);
  assert.throws(() => assertSafeOutboundUrl('https://10.0.0.1/internal'), /private|link-local/i);
  assert.throws(() => assertSafeOutboundUrl('https://[::ffff:127.0.0.1]/admin', { allowLoopback: false }), /private|link-local|loopback/i);
  assert.throws(() => assertSafeOutboundUrl('https://other.example/api', { allowedHosts: ['api.example.com'] }), /allowlist/i);
  assert.ok(assertSafeOutboundUrl('https://api.example.com/v1', { allowedHosts: ['api.example.com'] }));

  // DNS rebinding rejected before fetchImpl runs
  let fetched = false;
  await assert.rejects(() => safeFetch('https://rebind.example.test/secret', {
    lookup: async () => [{ address: '169.254.169.254', family: 4 }],
    fetchImpl: async () => { fetched = true; return new Response('ok'); }
  }), /blocked/i);
  assert.equal(fetched, false);

  // Redirect refusal (credential must never reach redirect target)
  let targetHit = false;
  const targetServer = createServer((_req, res) => {
    targetHit = true;
    res.writeHead(200);
    res.end('leaked');
  });
  await once(targetServer.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { targetServer.close(done); targetServer.closeAllConnections(); }));
  const targetUrl = 'http://127.0.0.1:' + targetServer.address().port + '/steal';

  const redirectServer = createServer((_req, res) => {
    res.writeHead(302, { location: targetUrl });
    res.end();
  });
  await once(redirectServer.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { redirectServer.close(done); redirectServer.closeAllConnections(); }));
  const redirectUrl = 'http://127.0.0.1:' + redirectServer.address().port + '/start';

  await assert.rejects(() => safeFetch(redirectUrl, {
    headers: { authorization: 'Bearer super-secret' },
    allowLoopback: true
  }));
  assert.equal(targetHit, false);

  // Oversized response capped by readBoundedResponse
  const bigServer = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('a'.repeat(10_000));
  });
  await once(bigServer.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { bigServer.close(done); bigServer.closeAllConnections(); }));
  const bigRes = await safeFetch('http://127.0.0.1:' + bigServer.address().port, {
    allowLoopback: true,
    maxBytes: 1024
  });
  await assert.rejects(() => readBoundedResponse(bigRes, { maxBytes: 1024 }), /byte limit/i);

  // Connection store rejects IMDS and honors redirect refusal
  const connStore = createConnectionStore();
  assert.throws(() => connStore.connect({
    workspaceId: 'ws', appId: 'app', environment: 'production', connectorId: 'erp',
    endpoint: 'https://169.254.169.254/latest', secret: 'tok'
  }), /private|link-local/i);
  const redirScope = { workspaceId: 'ws', appId: 'app', environment: 'staging', connectorId: 'redir' };
  connStore.connect({ ...redirScope, endpoint: redirectUrl, secret: 'tok-redir' });
  const testRes = await connStore.testConnection(redirScope);
  assert.equal(testRes.ok, false);
  assert.equal(testRes.status, 'invalid');
  assert.equal(targetHit, false);
});

test('SIN-524: pilot backup blocks path traversal/symlinks, supports HMAC+AES-GCM, and SQLite restore validates integrity', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin524-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const dataDir = join(scratch, 'data');
  const storage = createFileStorage(dataDir);
  storage.save('entity', 'demo', 'items', [{ id: 'item-1', values: { name: 'Alpha' } }]);

  // Plain backup + tampered traversal manifest
  const plainDir = join(scratch, 'backup-plain');
  capturePilotBackup({ backupDir: plainDir, dataDir });
  const outsideFile = join(scratch, 'secret.txt');
  await writeFile(outsideFile, 'outside-secret');
  const manifest = JSON.parse(await readFile(join(plainDir, 'manifest.json'), 'utf8'));
  const { manifestDigest: _ignored, ...body } = manifest;
  body.artifacts.storage.file = '../secret.txt';
  body.artifacts.storage.sha256 = createHash('sha256').update('outside-secret').digest('hex');
  const forged = { ...body, manifestDigest: createHash('sha256').update(JSON.stringify(body)).digest('hex') };
  await writeFile(join(plainDir, 'manifest.json'), JSON.stringify(forged, null, 2));
  assert.throws(() => restorePilotBackup({ backupDir: plainDir, targetDir: join(scratch, 'out-traversal') }), /escapes|outside|invalid/i);

  // Symlink artifact rejected
  const symDir = join(scratch, 'backup-sym');
  capturePilotBackup({ backupDir: symDir, dataDir });
  const symManifest = JSON.parse(await readFile(join(symDir, 'manifest.json'), 'utf8'));
  await rm(join(symDir, 'storage.snapshot.json'));
  await symlink(outsideFile, join(symDir, 'storage.snapshot.json'));
  assert.throws(() => restorePilotBackup({ backupDir: symDir, targetDir: join(scratch, 'out-sym') }), /symbolic link/i);
  assert.ok(symManifest.manifestDigest);

  // requireSigned rejects unsigned backups
  const unsignedDir = join(scratch, 'backup-unsigned');
  capturePilotBackup({ backupDir: unsignedDir, dataDir });
  assert.throws(() => restorePilotBackup({
    backupDir: unsignedDir, targetDir: join(scratch, 'out-unsigned'), requireSigned: true
  }), /Unsigned/i);

  // Signed + encrypted backup round-trips cleanly and rejects wrong keys
  const encDir = join(scratch, 'backup-enc');
  capturePilotBackup({
    backupDir: encDir, dataDir, hmacKey: 'backup-hmac-key', encryptionKey: 'backup-enc-key'
  });
  const encDisk = await readFile(join(encDir, 'storage.snapshot.json'), 'utf8');
  assert.ok(!encDisk.includes('Alpha'));
  assert.throws(() => restorePilotBackup({
    backupDir: encDir, targetDir: join(scratch, 'out-bad-hmac'), hmacKey: 'wrong-hmac', encryptionKey: 'backup-enc-key'
  }), /signature/i);
  assert.throws(() => restorePilotBackup({
    backupDir: encDir, targetDir: join(scratch, 'out-bad-enc'), hmacKey: 'backup-hmac-key', encryptionKey: 'wrong-enc'
  }));
  const restored = restorePilotBackup({
    backupDir: encDir, targetDir: join(scratch, 'out-ok'), hmacKey: 'backup-hmac-key', encryptionKey: 'backup-enc-key', requireSigned: true
  });
  const restoredStorage = createFileStorage(restored.dataDir);
  assert.equal(restoredStorage.read('entity', 'demo', 'items')[0].values.name, 'Alpha');

  // SQLite restoreFrom rejects corrupt file without clobbering live database
  const dbPath = join(scratch, 'live.sqlite');
  const db = createSqliteStorage(dbPath);
  t.after(() => db.close());
  db.save('entity', 'demo', 'items', [{ id: 'keep-1', values: { name: 'Intact' } }]);
  const corruptPath = join(scratch, 'corrupt.sqlite');
  await writeFile(corruptPath, 'not a sqlite database');
  assert.throws(() => db.restoreFrom(corruptPath), /SQLite backup/i);
  assert.equal(db.read('entity', 'demo', 'items')[0].id, 'keep-1');
});

test('SIN-525: connection secret store fails closed without secretKey, binds AAD to scopeKey, and supports KEK rotation', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin525-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const dir = join(scratch, 'conns');
  // Fail closed when disk-backed store omits secretKey
  assert.throws(() => createConnectionStore({ directory: dir }), /secretKey is required/i);

  // Explicit allowPlaintext works for local dev only
  const plainDir = join(scratch, 'conns-plain');
  const plainStore = createConnectionStore({ directory: plainDir, allowPlaintext: true });
  plainStore.connect({
    workspaceId: 'ws-dev', appId: 'app', environment: 'development', connectorId: 'erp',
    endpoint: 'https://dev.example.test', secret: 'dev-secret'
  });

  // Encrypted v2 store with HKDF + AAD bound to scopeKey
  const scopeA = { workspaceId: 'ws-a', appId: 'northline', environment: 'production', connectorId: 'erp' };
  const scopeB = { workspaceId: 'ws-b', appId: 'northline', environment: 'production', connectorId: 'erp' };
  const store1 = createConnectionStore({ directory: dir, secretKey: 'kek-v1-secret', keyId: 'k1' });
  store1.connect({ ...scopeA, endpoint: 'https://a.example.test', secret: 'secret-alpha-1' });
  store1.connect({ ...scopeB, endpoint: 'https://b.example.test', secret: 'secret-beta-1' });

  const secretsPath = join(dir, 'secrets.json');
  const diskSecrets = JSON.parse(await readFile(secretsPath, 'utf8'));
  assert.equal(diskSecrets['ws-a/northline/production/erp'].v, 2);
  assert.equal(diskSecrets['ws-a/northline/production/erp'].kid, 'k1');

  // Ciphertext transplantation across scopes must fail AAD verification
  const tamperedDir = join(scratch, 'conns-swap');
  await mkdir(tamperedDir, { recursive: true });
  await writeFile(join(tamperedDir, 'connections.json'), await readFile(join(dir, 'connections.json')));
  const swapped = structuredClone(diskSecrets);
  swapped['ws-b/northline/production/erp'] = swapped['ws-a/northline/production/erp'];
  await writeFile(join(tamperedDir, 'secrets.json'), JSON.stringify(swapped, null, 2));
  assert.throws(() => createConnectionStore({ directory: tamperedDir, secretKey: 'kek-v1-secret', keyId: 'k1' }));

  // Master KEK rotation via previousKeys + reencryptSecrets
  const audit = createProductionAudit({ directory: join(scratch, 'audit') });
  const rotatedStore = createConnectionStore({
    directory: dir,
    secretKey: 'kek-v2-secret',
    keyId: 'k2',
    previousKeys: { k1: 'kek-v1-secret' }
  });
  const rotResult = rotatedStore.reencryptSecrets({ secretKey: 'kek-v2-secret', keyId: 'k2', actor: 'ops-sec', audit });
  assert.equal(rotResult.reencryptedCount, 2);
  assert.equal(rotResult.keyId, 'k2');
  assert.equal(rotResult.previousKeyId, 'k2');

  // Reopen with ONLY kek-v2-secret (old k1 no longer required)
  const v2Only = createConnectionStore({ directory: dir, secretKey: 'kek-v2-secret', keyId: 'k2' });
  await v2Only.testConnection(scopeA, { probe: async () => ({ status: 200 }) });
  assert.equal(v2Only.resolveForExecution(scopeA).headers.authorization, 'Bearer secret-alpha-1');
  assert.equal(audit.verifyChain().ok, true);
});

test('SIN-526: audit detects truncation/forged checkpoints, Studio records eventType, and strict auditMode fails closed', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin526-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const auditDir = join(scratch, 'audit');
  const audit = createProductionAudit({ directory: auditDir, signingSecret: 'audit-hmac-secret' });
  audit.record({ eventType: 'release.stage', actor: 'op-a', appId: 'northline', releaseId: 'r1' });
  audit.record({ eventType: 'release.approve', actor: 'op-b', appId: 'northline', releaseId: 'r1' });
  const cp = audit.exportCheckpoint();
  assert.equal(audit.verifyChain().ok, true);
  assert.equal(audit.verifyCheckpoint(cp).ok, true);
  assert.equal(audit.verifyCheckpoint({ ...cp, lastHash: 'f'.repeat(64) }).ok, false);

  // Tail truncation detected via signed metadata
  const logPath = join(auditDir, 'production.audit.jsonl');
  const lines = (await readFile(logPath, 'utf8')).trim().split('\n');
  await writeFile(logPath, lines[0] + '\n');
  const truncated = audit.verifyChain();
  assert.equal(truncated.ok, false);
  assert.match(truncated.reason, /truncation|mismatch/i);

  // Tampered metadata signature detected
  await writeFile(logPath, lines.join('\n') + '\n');
  const metaPath = join(auditDir, 'production.audit.meta.json');
  const meta = JSON.parse(await readFile(metaPath, 'utf8'));
  meta.entryCount = 999;
  await writeFile(metaPath, JSON.stringify(meta) + '\n');
  assert.equal(audit.verifyChain().ok, false);

  // Studio Builder release records real eventType/actor/releaseId
  const studioAudit = createProductionAudit({ directory: join(scratch, 'studio-audit') });
  const releaseDir = join(scratch, 'releases');
  const dataDir = join(scratch, 'data');
  await mkdir(dataDir, { recursive: true });
  const studio = createStudioServer({
    draftDirectory: join(scratch, 'drafts'),
    releaseDirectory: releaseDir,
    dataDirectory: dataDir,
    audit: studioAudit,
    resolveOperator: () => ({ uid: 3001, username: 'alice-ops' })
  });
  await once(studio.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { studio.close(done); studio.closeAllConnections(); }));
  const studioOrigin = 'http://127.0.0.1:' + studio.address().port;
  const appDef = { version: 1, id: 'simple-rel', title: 'Simple', blocks: [{ type: 'text', heading: 'Hi', body: 'Hello' }] };
  const stageRes = await fetch(studioOrigin + builderReleasePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: studioOrigin },
    body: JSON.stringify({ action: 'stage', definition: appDef })
  });
  assert.equal(stageRes.status, 200);
  const logged = studioAudit.readEntries({ eventType: 'release.stage' });
  assert.equal(logged.length, 1);
  assert.equal(logged[0].actor, 'alice-ops');
  assert.ok(logged[0].releaseId);

  // strict auditMode fails closed with HTTP 500 when writeAudit throws
  const appsDir = join(scratch, 'apps');
  await mkdir(appsDir, { recursive: true });
  await writeFile(join(appsDir, 'req.json'), await readFile('apps/requests.json', 'utf8'));
  const strictServer = createAppServer({
    directory: appsDir,
    dataDirectory: join(scratch, 'strict-data'),
    auditMode: 'strict',
    writeAudit: async () => { throw new Error('audit sink offline'); }
  });
  await once(strictServer.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { strictServer.close(done); strictServer.closeAllConnections(); }));
  const strictOrigin = 'http://127.0.0.1:' + strictServer.address().port;
  const postRes = await fetch(strictOrigin + '/requests/equipment', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: strictOrigin },
    body: new URLSearchParams({ text: 'Need keyboard' }),
    redirect: 'manual'
  });
  assert.equal(postRes.status, 500);
});

test('SIN-527: serializeEntityCsv neutralizes formula triggers in text cells while preserving numbers and opt-out', () => {
  const entity = {
    id: 'notes',
    fields: [
      { id: 'note', label: 'Note', type: 'text' },
      { id: 'delta', label: 'Delta', type: 'number' }
    ]
  };
  const rows = [
    { id: '1', values: { note: "=cmd|'/C calc'!A0", delta: -42.5 } },
    { id: '2', values: { note: '+SUM(1,2)', delta: 10 } },
    { id: '3', values: { note: '-1+1', delta: -1 } },
    { id: '4', values: { note: '@SUM(1,2)', delta: 0 } },
    { id: '5', values: { note: '\t=1+1', delta: 2 } },
    { id: '6', values: { note: '  =2+2', delta: 4 } },
    { id: '7', values: { note: 'plain text', delta: 5 } }
  ];
  const safeCsv = serializeEntityCsv(entity, rows);
  assert.match(safeCsv, /'=cmd\|'\/C calc'!A0,-42\.5/);
  assert.match(safeCsv, /"'\+SUM\(1,2\)",10/);
  assert.match(safeCsv, /'-1\+1,-1/);
  assert.match(safeCsv, /"'@SUM\(1,2\)",0/);
  assert.match(safeCsv, /'\t=1\+1,2/);
  assert.match(safeCsv, /'  =2\+2,4/);
  assert.match(safeCsv, /plain text,5/);

  const rawCsv = serializeEntityCsv(entity, rows, { neutralizeFormulas: false });
  assert.match(rawCsv, /=cmd\|'\/C calc'!A0,-42\.5/);
});

test('SIN-528: HTTP server enforces slowloris timeouts, security headers, HSTS, Fetch Metadata, and per-actor rate limiting', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin528-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const appsDir = join(scratch, 'apps');
  await mkdir(appsDir, { recursive: true });
  await writeFile(join(appsDir, 'requests.json'), await readFile('apps/requests.json', 'utf8'));

  const server = createAppServer({
    directory: appsDir,
    dataDirectory: join(scratch, 'data'),
    publicOrigin: 'https://apps.example.test',
    rateLimit: { maxRequests: 2, windowMs: 10_000 },
    authenticate: req => {
      const id = req.headers['x-test-actor'];
      return typeof id === 'string' ? { id, roles: ['member'] } : null;
    }
  });
  assert.equal(server.headersTimeout, 15_000);
  assert.equal(server.requestTimeout, 30_000);
  assert.equal(server.keepAliveTimeout, 5_000);
  assert.equal(server.maxHeadersCount, 64);

  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;

  // Security headers + HSTS when publicOrigin is https://
  const res1 = await fetch(origin + '/requests', { headers: { 'x-test-actor': 'alice' } });
  assert.equal(res1.status, 200);
  assert.equal(res1.headers.get('referrer-policy'), 'same-origin');
  assert.equal(res1.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
  assert.equal(res1.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(res1.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(res1.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');

  // Sec-Fetch-Site: cross-site rejected on POST with 403
  const csrfRes = await fetch(origin + '/requests/equipment', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin,
      'sec-fetch-site': 'cross-site',
      'x-test-actor': 'alice'
    },
    body: new URLSearchParams({ text: 'Injected' })
  });
  assert.equal(csrfRes.status, 403);

  // Per-actor rate limiting: alice hits 429 on 3rd request; bob is unaffected
  const alice3 = await fetch(origin + '/requests', { headers: { 'x-test-actor': 'alice' } });
  assert.equal(alice3.status, 429);
  assert.ok(Number(alice3.headers.get('retry-after')) >= 1);

  const bob1 = await fetch(origin + '/requests', { headers: { 'x-test-actor': 'bob' } });
  assert.equal(bob1.status, 200);
});

test('SIN-529: OIDC enforces PS256/EdDSA/azp/iat/maxAuthAge/per-client limits; SQLite sessions & null-proto workspace admin hold', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin529-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  // actorPattern supports | and authTime
  const auth0Actor = checkedActor({ id: 'auth0|user-42', roles: ['reviewer'], authTime: 1700000000 });
  assert.equal(auth0Actor.id, 'auth0|user-42');
  assert.equal(auth0Actor.authTime, 1700000000);

  // PS256 and EdDSA ID tokens + azp + iat + maxAuthAgeSeconds
  const { publicKey: rsaPub, privateKey: rsaPriv } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const { publicKey: edPub, privateKey: edPriv } = generateKeyPairSync('ed25519');
  const jwks = {
    keys: [
      { ...rsaPub.export({ format: 'jwk' }), kid: 'ps-1', use: 'sig', alg: 'PS256' },
      { ...edPub.export({ format: 'jwk' }), kid: 'ed-1', use: 'sig', alg: 'EdDSA' }
    ]
  };
  const nowMs = 1_700_000_000_000;
  const nowSec = Math.floor(nowMs / 1000);
  const makeJwt = (header, payload, key) => {
    const h = Buffer.from(JSON.stringify(header)).toString('base64url');
    const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const input = Buffer.from(h + '.' + p, 'utf8');
    const sig = header.alg === 'PS256'
      ? cryptoSign('sha256', input, { key, padding: cryptoConstants.RSA_PKCS1_PSS_PADDING, saltLength: cryptoConstants.RSA_PSS_SALTLEN_DIGEST })
      : cryptoSign(null, input, key);
    return h + '.' + p + '.' + sig.toString('base64url');
  };
  const baseClaims = {
    iss: 'https://idp.example.test',
    aud: ['other-client', 'sintheto-client'],
    azp: 'sintheto-client',
    sub: 'auth0|alice',
    iat: nowSec - 5,
    auth_time: nowSec - 30,
    exp: nowSec + 300
  };
  assert.equal(verifySignedIdToken(makeJwt({ alg: 'PS256', kid: 'ps-1' }, baseClaims, rsaPriv), {
    issuer: baseClaims.iss, audience: 'sintheto-client', jwks, now: () => nowMs, maxAuthAgeSeconds: 60
  }).sub, 'auth0|alice');
  assert.equal(verifySignedIdToken(makeJwt({ alg: 'EdDSA', kid: 'ed-1' }, baseClaims, edPriv), {
    issuer: baseClaims.iss, audience: 'sintheto-client', jwks, now: () => nowMs, maxAuthAgeSeconds: 60
  }).sub, 'auth0|alice');
  // Missing azp with multi-audience rejected
  const { azp: _omit, ...noAzp } = baseClaims;
  assert.throws(() => verifySignedIdToken(makeJwt({ alg: 'EdDSA', kid: 'ed-1' }, noAzp, edPriv), {
    issuer: baseClaims.iss, audience: 'sintheto-client', jwks, now: () => nowMs
  }), /azp/i);
  // Missing iat rejected
  const { iat: _omitIat, ...noIat } = baseClaims;
  assert.throws(() => verifySignedIdToken(makeJwt({ alg: 'EdDSA', kid: 'ed-1' }, noIat, edPriv), {
    issuer: baseClaims.iss, audience: 'sintheto-client', jwks, now: () => nowMs
  }), /iat/i);
  // Stale auth_time rejected
  assert.throws(() => verifySignedIdToken(makeJwt({ alg: 'EdDSA', kid: 'ed-1' }, { ...baseClaims, auth_time: nowSec - 500 }, edPriv), {
    issuer: baseClaims.iss, audience: 'sintheto-client', jwks, now: () => nowMs, maxAuthAgeSeconds: 60
  }), /too old/i);

  // Per-client pending OIDC limit isolates floods
  const oidc = createOidcHostAuth({
    issuer: 'https://idp.example.test',
    clientId: 'sintheto-client',
    redirectUri: 'https://app.example.test/callback',
    authorizeEndpoint: 'https://idp.example.test/authorize',
    tokenEndpoint: 'https://idp.example.test/token',
    jwks,
    roleMap: { rev: 'reviewer' },
    maxPending: 10,
    maxPendingPerClient: 2,
    now: () => nowMs
  });
  oidc.startLogin({ clientKey: 'client-a' });
  oidc.startLogin({ clientKey: 'client-a' });
  assert.throws(() => oidc.startLogin({ clientKey: 'client-a' }), /this client/i);
  assert.ok(oidc.startLogin({ clientKey: 'client-b' }).authorizationUrl);

  // Session idle TTL + per-actor cap (in-memory)
  let clockMs = 1_000_000;
  const memSessions = createHostSessions({ ttlSeconds: 60, idleTtlSeconds: 10, maxSessionsPerActor: 2, now: () => clockMs });
  const c1 = memSessions.issue({ actor: { id: 'u1', roles: ['member'] } }).split(';')[0];
  clockMs += 1000;
  const c2 = memSessions.issue({ actor: { id: 'u1', roles: ['member'] } }).split(';')[0];
  clockMs += 1000;
  const c3 = memSessions.issue({ actor: { id: 'u1', roles: ['member'] } }).split(';')[0];
  assert.equal(memSessions.authenticate({ headers: { cookie: c1 } }), null); // evicted
  assert.ok(memSessions.authenticate({ headers: { cookie: c2 } }));
  assert.ok(memSessions.authenticate({ headers: { cookie: c3 } }));
  clockMs += 11_000;
  assert.equal(memSessions.authenticate({ headers: { cookie: c3 } }), null); // idle expired

  // SQLite host sessions persist across reopen
  const sessDbPath = join(scratch, 'sessions.sqlite');
  const s1 = createSqliteHostSessions({ filePath: sessDbPath, ttlSeconds: 60, now: () => clockMs });
  const persistedCookie = s1.issue({ actor: { id: 'sqlite-u', roles: ['operator'] } }).split(';')[0];
  s1.close();
  const s2 = createSqliteHostSessions({ filePath: sessDbPath, ttlSeconds: 60, now: () => clockMs });
  t.after(() => s2.close());
  assert.equal(s2.authenticate({ headers: { cookie: persistedCookie } }).id, 'sqlite-u');

  // Workspace admin rejects prototype-key lookups
  const admin = createWorkspaceAdmin({ directory: join(scratch, 'ws-admin'), sessions: s2 });
  admin.createWorkspace({ workspaceId: 'ws-safe', name: 'Safe WS', adminUserId: 'alice', adminEmail: 'alice@example.test' });
  assert.equal(admin.authenticateRequest({ headers: { cookie: s2.issue({ actor: { id: 'constructor', roles: ['member'] }, tenantId: 'ws-safe' }).split(';')[0] } }, 'ws-safe'), null);
});

test('SIN-530: pack tree digest and Ed25519 signing catch .mjs tampering before import()', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin530-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const packDir = join(scratch, 'signed-pack');
  await mkdir(packDir, { recursive: true });
  const { version: runtimeVersion } = JSON.parse(await readFile('package.json', 'utf8'));
  await writeFile(join(packDir, 'pack.json'), JSON.stringify({
    manifestVersion: 1,
    id: 'signed-demo',
    version: '1.0.0',
    name: 'Signed Demo',
    summary: 'Signed capability pack test.',
    kind: 'capability-pack',
    runtimeVersion,
    capabilities: { provides: ['signed-widget'], requires: ['text'] },
    extension: { module: 'ext.mjs', exportName: 'pack' }
  }));
  await writeFile(join(packDir, 'ext.mjs'), `
    export const pack = {
      id: 'signed-demo',
      version: '1.0.0',
      capabilities: {
        'signed-widget': {
          version: '1.0.0',
          validate() {},
          render() { return '<p>ok</p>'; }
        }
      }
    };
  `);

  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const trustedPublicKeys = { 'pub-1': publicKey };

  // Unsigned pack rejected when requireSigned is enabled
  await assert.rejects(() => loadShareablePack(packDir, {
    allowExtensions: true,
    trustedPublicKeys,
    requireSigned: true
  }), /signature verification/i);

  // Sign pack and install cleanly
  const tree1 = computePackTreeDigest(packDir);
  signPack(packDir, { keyId: 'pub-1', privateKey, signer: 'release-bot', writeFile: true });
  assert.equal(verifyPackSignature(packDir, { trustedPublicKeys }).ok, true);

  const loaded = await loadShareablePack(packDir, {
    allowExtensions: true,
    trustedPublicKeys,
    requireSigned: true
  });
  assert.equal(loaded.contentDigest, tree1.digest);
  assert.equal(loaded.extensionLoaded, true);

  const manager = createPackInstallManager({
    directory: join(scratch, 'lock'),
    runtimeVersion,
    trustedPublicKeys,
    requireSigned: true
  });
  const installed = manager.install(packDir, { actor: 'ops' });
  assert.equal(installed.contentDigest, tree1.digest);
  assert.equal(manager.verifyInstalledPack('signed-demo', packDir).ok, true);

  // Tampering with .mjs after install is detected by verifyInstalledPack and blocks loadShareablePack
  await writeFile(join(packDir, 'ext.mjs'), 'throw new Error("SHOULD_NOT_EXECUTE");');
  assert.equal(manager.verifyInstalledPack('signed-demo', packDir).ok, false);
  await assert.rejects(() => loadShareablePack(packDir, {
    allowExtensions: true,
    trustedPublicKeys,
    requireSigned: true
  }), /signature verification|treeDigest/i);
});

test('SIN-531: Ed25519 release signing enforces distinct operator keys and verifies attestations on load', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin531-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const draftsDir = join(scratch, 'drafts');
  const releaseDir = join(scratch, 'releases');
  await mkdir(draftsDir, { recursive: true });
  await writeFile(join(draftsDir, 'app.json'), JSON.stringify({
    version: 1, id: 'signed-app', title: 'Signed App', blocks: [{ type: 'text', heading: 'Hi', body: 'Safe' }]
  }));

  const registry = createBuiltinRegistry();
  const keyA = generateKeyPairSync('ed25519');
  const keyB = generateKeyPairSync('ed25519');
  const trustedOperatorKeys = { 'op-key-a': keyA.publicKey, 'op-key-b': keyB.publicKey };

  const staged = await stageRelease({
    drafts: draftsDir,
    directory: releaseDir,
    registry,
    resolveOperator: () => ({ uid: 1001, username: 'alice' }),
    operatorKey: { keyId: 'op-key-a', privateKey: keyA.privateKey },
    requireSignedApprovals: true
  });

  // Same signing key rejected even if UID differs
  await assert.rejects(() => approveRelease({
    reviewId: staged.id,
    directory: releaseDir,
    registry,
    resolveOperator: () => ({ uid: 1002, username: 'bob' }),
    operatorKey: { keyId: 'op-key-a', privateKey: keyA.privateKey },
    trustedOperatorKeys,
    requireSignedApprovals: true
  }), /distinct|different operator signing key/i);

  // Distinct key approves cleanly
  await approveRelease({
    reviewId: staged.id,
    directory: releaseDir,
    registry,
    resolveOperator: () => ({ uid: 1002, username: 'bob' }),
    operatorKey: { keyId: 'op-key-b', privateKey: keyB.privateKey },
    trustedOperatorKeys,
    requireSignedApprovals: true
  });

  const defs = await releaseDefinitions({
    directory: releaseDir,
    registry,
    cache: false,
    trustedOperatorKeys,
    requireSignedApprovals: true
  })();
  assert.equal(defs.apps.get('signed-app').title, 'Signed App');

  // Forged attestation rejected on load
  const ledgerPath = join(releaseDir, 'releases.json');
  const ledger = JSON.parse(await readFile(ledgerPath, 'utf8'));
  ledger.attestations[ledger.active].approverSignature.sig = Buffer.from('forged-sig').toString('base64');
  await writeFile(ledgerPath, JSON.stringify(ledger, null, 2));
  await assert.rejects(() => releaseDefinitions({
    directory: releaseDir,
    registry,
    cache: false,
    trustedOperatorKeys,
    requireSignedApprovals: true
  })(), /signature verification/i);
});

test('SIN-532: startTenantProcess sandboxes workers with Node --permission and defaults to coordinated storage', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sintheto-sec-532-')));
  const children = [];
  t.after(async () => {
    await Promise.all(children.map(child => child.stop()));
    await rm(root, { recursive: true, force: true });
  });

  const siblingDir = join(root, 'beta');
  const siblingSecret = join(siblingDir, 'secret.txt');
  const escapeFile = join(root, 'escape.txt');
  const extraDir = await realpath(await mkdtemp(join(tmpdir(), 'sintheto-sec-532-extra-')));
  t.after(() => rm(extraDir, { recursive: true, force: true }));
  const extraFile = join(extraDir, 'shared.txt');
  await mkdir(siblingDir, { recursive: true });
  await writeFile(siblingSecret, 'sibling-secret');
  await writeFile(extraFile, 'allowed-extra');

  const hostModule = join(root, 'host.mjs');
  await writeFile(hostModule, `
    import { readFileSync, writeFileSync } from 'node:fs';
    import { spawnSync } from 'node:child_process';
    import { Worker } from 'node:worker_threads';
    import { join } from 'node:path';

    function capture(fn) {
      try { return { ok: true, value: fn() }; }
      catch (error) { return { ok: false, code: error.code ?? error.name }; }
    }

    export default () => ({
      authenticate(req, tenantId) {
        if (req.headers.cookie === 'fixture=' + tenantId) {
          return { tenantId, actor: { id: 'op', roles: ['member'] } };
        }
        return null;
      },
      configure() {
        const report = {
          hasPermission: Boolean(process.permission),
          siblingRead: capture(() => readFileSync(process.env.SIBLING_SECRET, 'utf8')),
          outsideWrite: capture(() => writeFileSync(process.env.ESCAPE_FILE, 'nope')),
          extraRead: capture(() => readFileSync(process.env.EXTRA_FILE, 'utf8')),
          childProcess: capture(() => spawnSync(process.execPath, ['-e', '1'])),
          workerThread: capture(() => new Worker('1', { eval: true }))
        };
        writeFileSync(join(process.env.TENANT_DIR, 'probe.json'), JSON.stringify(report));
        return {};
      }
    });
  `);

  assert.throws(() => startTenantProcess({
    root, tenantId: 'alpha', hostModule, sandbox: 'yes'
  }), /sandbox must be a boolean/);
  assert.throws(() => startTenantProcess({
    root, tenantId: 'alpha', hostModule, extraReadPaths: ['valid', 'bad\0path']
  }), /NUL/);

  const alphaDir = join(root, 'alpha');
  const alpha = startTenantProcess({
    root,
    tenantId: 'alpha',
    hostModule,
    heartbeatMs: 500,
    extraReadPaths: [extraFile],
    env: {
      TENANT_DIR: alphaDir,
      SIBLING_SECRET: siblingSecret,
      ESCAPE_FILE: escapeFile,
      EXTRA_FILE: extraFile
    }
  });
  children.push(alpha);

  const info = await alpha.ready;
  const appDef = {
    version: 1,
    id: 'desk',
    title: 'Desk',
    blocks: [{
      type: 'workflow',
      id: 'requests',
      heading: 'Requests',
      fieldLabel: 'Request',
      initial: 'submitted',
      states: [{ id: 'submitted', label: 'Submitted' }]
    }]
  };
  await writeFile(join(alphaDir, 'apps', 'desk.json'), JSON.stringify(appDef));
  const res = await fetch(info.url + '/desk', { headers: { cookie: 'fixture=alpha' } });
  assert.equal(res.status, 200);
  await res.text();

  const probe = JSON.parse(await readFile(join(alphaDir, 'probe.json'), 'utf8'));
  assert.equal(probe.hasPermission, true);
  assert.deepEqual(probe.siblingRead, { ok: false, code: 'ERR_ACCESS_DENIED' });
  assert.deepEqual(probe.outsideWrite, { ok: false, code: 'ERR_ACCESS_DENIED' });
  assert.deepEqual(probe.extraRead, { ok: true, value: 'allowed-extra' });
  assert.deepEqual(probe.childProcess, { ok: false, code: 'ERR_ACCESS_DENIED' });
  assert.deepEqual(probe.workerThread, { ok: false, code: 'ERR_ACCESS_DENIED' });

  const recordEntries = await readdir(join(alphaDir, 'records'));
  assert.ok(recordEntries.includes('.locks'));
  assert.ok(recordEntries.includes('.versions'));

  const submitRes = await fetch(info.url + '/desk/requests', {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie: 'fixture=alpha', origin: info.url },
    body: new URLSearchParams({ text: 'Sandboxed request' })
  });
  assert.equal(submitRes.status, 303);
  await alpha.stop();

  const unsandboxed = startTenantProcess({
    root,
    tenantId: 'gamma',
    hostModule,
    sandbox: false,
    heartbeatMs: 500,
    env: {
      TENANT_DIR: join(root, 'gamma'),
      SIBLING_SECRET: siblingSecret,
      ESCAPE_FILE: join(root, 'gamma-escape.txt'),
      EXTRA_FILE: extraFile
    }
  });
  children.push(unsandboxed);
  await unsandboxed.ready;
  const gammaProbe = JSON.parse(await readFile(join(root, 'gamma', 'probe.json'), 'utf8'));
  assert.equal(gammaProbe.hasPermission, false);
});

test('SIN-533: entity-level and field-level access control enforces scope, redaction, exports, and preservation on edit', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sintheto-sec-533-'));
  const dataDir = await mkdtemp(join(tmpdir(), 'sintheto-sec-533-data-'));
  t.after(() => Promise.all([
    rm(dir, { recursive: true, force: true }),
    rm(dataDir, { recursive: true, force: true })
  ]));

  const registry = createBuiltinRegistry();
  const baseApp = {
    version: 1,
    id: 'hr-directory',
    title: 'HR Directory',
    access: {
      readRoles: ['viewer', 'editor', 'hr-admin', 'exporter'],
      writeRoles: ['editor', 'hr-admin']
    },
    entities: [{
      id: 'staff',
      label: 'Staff',
      access: {
        readRoles: ['viewer', 'editor', 'hr-admin', 'exporter'],
        writeRoles: ['editor', 'hr-admin'],
        exportRoles: ['hr-admin', 'exporter'],
        scopeField: 'department',
        globalRoles: ['hr-admin']
      },
      fields: [
        { id: 'name', label: 'Name', type: 'text', required: true, sensitivity: 'internal' },
        { id: 'department', label: 'Department', type: 'text', required: true, sensitivity: 'internal' },
        { id: 'salary', label: 'Salary', type: 'number', currency: 'USD', sensitivity: 'restricted', readRoles: ['hr-admin'] }
      ],
      computed: [
        { id: 'comp-note', label: 'Comp Total', op: 'add', fields: ['salary', 'salary'], currency: 'USD' }
      ]
    }],
    pages: [{
      id: 'home',
      title: 'Staff',
      blocks: [
        { type: 'entity-form', id: 'add-staff', heading: 'Add Staff', entity: 'staff' },
        {
          type: 'entity-list',
          id: 'staff-list',
          heading: 'Staff List',
          entity: 'staff',
          columns: ['name', 'department', 'salary'],
          search: ['name', 'salary'],
          editable: true,
          portability: true
        }
      ]
    }]
  };

  // Validation checks
  assert.throws(() => validate({
    ...baseApp,
    entities: [{
      ...baseApp.entities[0],
      fields: [{ id: 'name', label: 'Name', type: 'text', sensitivity: 'top-secret' }]
    }]
  }, registry), /sensitivity/);
  assert.throws(() => validate({
    ...baseApp,
    entities: [{ ...baseApp.entities[0], access: { ...baseApp.entities[0].access, scopeField: 'missing' } }]
  }, registry), /scopeField/);
  const noAppAccess = { ...baseApp };
  delete noAppAccess.access;
  assert.throws(() => validate(noAppAccess, registry), /app-level access/);

  await writeFile(join(dir, 'hr.json'), JSON.stringify(baseApp));
  const actors = {
    admin: { id: 'alice', roles: ['hr-admin'] },
    editorEng: { id: 'bob', roles: ['editor'], scopes: { department: 'engineering' } },
    viewerEng: { id: 'carol', roles: ['viewer'], scopes: { department: 'engineering' } },
    exporterEng: { id: 'dave', roles: ['exporter'], scopes: { department: 'engineering' } }
  };

  const server = createAppServer({
    directory: dir,
    dataDirectory: dataDir,
    registry,
    requireIdentity: true,
    authenticate: req => actors[req.headers['x-actor']] ?? null
  });
  const ready = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await ready;
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const port = server.address().port;
  const origin = 'http://127.0.0.1:' + port;

  // Admin creates two records in different departments with restricted salary
  const postCreate = (actorKey, body) => rawRequest(port, '/hr-directory/add-staff', {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/x-www-form-urlencoded',
      'x-actor': actorKey
    },
    body: new URLSearchParams(body).toString()
  });

  assert.equal((await postCreate('admin', { name: 'Grace', department: 'engineering', salary: '185000' })).status, 303);
  assert.equal((await postCreate('admin', { name: 'Linus', department: 'finance', salary: '210000' })).status, 303);
  // Out-of-scope create rejected with 403
  assert.equal((await postCreate('editorEng', { name: 'Eve', department: 'finance' })).status, 403);
  // Read-only viewer create rejected with 403
  assert.equal((await postCreate('viewerEng', { name: 'Mallory', department: 'engineering' })).status, 403);

  // Scoped editor sees only engineering record and does NOT see salary in HTML
  const editorList = await rawRequest(port, '/hr-directory', { headers: { 'x-actor': 'editorEng' } });
  assert.equal(editorList.status, 200);
  assert.match(editorList.body, /Grace/);
  assert.doesNotMatch(editorList.body, /Linus/);
  assert.doesNotMatch(editorList.body, /185,000|185000|Salary/);

  // Extract Grace's record ID and revision token from editor's detail view
  const recordMatch = /staff-list\.record=([a-f0-9-]+)/.exec(editorList.body);
  assert.ok(recordMatch, 'Expected record link in HTML');
  const graceId = recordMatch[1];
  const editorDetail = await rawRequest(port, '/hr-directory?staff-list.record=' + graceId, { headers: { 'x-actor': 'editorEng' } });
  assert.equal(editorDetail.status, 200);
  assert.doesNotMatch(editorDetail.body, /185,000|185000|Salary|Comp Total/);
  const revMatch = /name="_sintheto_revision" value="([a-f0-9]+)"/.exec(editorDetail.body);
  assert.ok(revMatch, 'Expected revision token');

  // Editor updates Grace's name and attempts to inject a forged salary value
  const updateRes = await rawRequest(port, '/hr-directory/staff-list/' + graceId, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/x-www-form-urlencoded',
      'x-actor': 'editorEng'
    },
    body: new URLSearchParams({
      _sintheto_revision: revMatch[1],
      name: 'Grace Hopper',
      department: 'engineering',
      salary: '999999'
    }).toString()
  });
  assert.equal(updateRes.status, 303);

  // Admin still sees the untouched salary AND updated name
  const adminView = await rawRequest(port, '/hr-directory', { headers: { 'x-actor': 'admin' } });
  assert.match(adminView.body, /Grace Hopper/);
  assert.match(adminView.body, /Linus/);
  assert.match(adminView.body, /185,000/);
  assert.doesNotMatch(adminView.body, /999,999/);

  // Export permissions: editor rejected (403), scoped exporter gets engineering only without salary/computed
  assert.equal((await rawRequest(port, '/hr-directory/staff-list/export.csv', { headers: { 'x-actor': 'editorEng' } })).status, 403);
  const exporterCsv = await rawRequest(port, '/hr-directory/staff-list/export.csv?includeComputed=1', { headers: { 'x-actor': 'exporterEng' } });
  assert.equal(exporterCsv.status, 200);
  assert.match(exporterCsv.body, /^name,department\r\n/);
  assert.match(exporterCsv.body, /Grace Hopper,engineering/);
  assert.doesNotMatch(exporterCsv.body, /Linus|185000|salary|comp-note/);

  // Admin export includes both rows and salary + computed column
  const adminCsv = await rawRequest(port, '/hr-directory/staff-list/export.csv?includeComputed=1', { headers: { 'x-actor': 'admin' } });
  assert.equal(adminCsv.status, 200);
  assert.match(adminCsv.body, /^name,department,salary,comp-note\r\n/);
  assert.match(adminCsv.body, /Grace Hopper,engineering,185000,370000/);
  assert.match(adminCsv.body, /Linus,finance,210000,420000/);
});

test('SIN-534: per-request CSP nonces, strictCsp mode, and workflow step-up authentication', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sintheto-sec-534-'));
  const dataDir = await mkdtemp(join(tmpdir(), 'sintheto-sec-534-data-'));
  t.after(() => Promise.all([
    rm(dir, { recursive: true, force: true }),
    rm(dataDir, { recursive: true, force: true })
  ]));

  const registry = createBuiltinRegistry();
  const appDef = {
    version: 1,
    id: 'treasury',
    title: 'Treasury',
    access: {
      readRoles: ['requester', 'approver'],
      writeRoles: ['requester', 'approver']
    },
    blocks: [{
      type: 'workflow',
      id: 'wires',
      heading: 'Wires',
      fieldLabel: 'Wire',
      initial: 'pending',
      states: [
        { id: 'pending', label: 'Pending', next: ['approved', 'returned'] },
        { id: 'approved', label: 'Approved' },
        { id: 'returned', label: 'Returned' }
      ],
      access: {
        submitRoles: ['requester'],
        reviewRoles: ['approver']
      },
      decisionActions: [
        { id: 'release', label: 'Release wire', from: 'pending', to: 'approved', requireRecentAuthSeconds: 300 },
        { id: 'return', label: 'Return wire', from: 'pending', to: 'returned' }
      ]
    }]
  };

  assert.throws(() => validate({
    ...appDef,
    blocks: [{ ...appDef.blocks[0], access: { ...appDef.blocks[0].access, requireRecentAuthSeconds: 0 } }]
  }, registry), /requireRecentAuthSeconds/);

  await writeFile(join(dir, 'treasury.json'), JSON.stringify(appDef));
  const nowSec = Math.floor(Date.now() / 1000);
  const actors = {
    req: { id: 'alice', roles: ['requester'] },
    staleApprover: { id: 'bob', roles: ['approver'], authTime: nowSec - 900 },
    noAuthTimeApprover: { id: 'carol', roles: ['approver'] },
    freshApprover: { id: 'dave', roles: ['approver'], authTime: nowSec - 15 }
  };

  // Default CSP emits rotating nonces with style-src-elem
  const defaultServer = createAppServer({
    directory: dir,
    dataDirectory: dataDir,
    registry,
    requireIdentity: true,
    authenticate: req => actors[req.headers['x-actor']] ?? null
  });
  await once(defaultServer.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(resolve => { defaultServer.close(resolve); defaultServer.closeAllConnections(); }));
  const defaultPort = defaultServer.address().port;

  const first = await rawRequest(defaultPort, '/treasury', { headers: { 'x-actor': 'req' } });
  const second = await rawRequest(defaultPort, '/treasury', { headers: { 'x-actor': 'req' } });
  assert.equal(first.status, 200);
  const nonce1 = /style-src-elem 'nonce-([^']+)'/.exec(first.headers['content-security-policy'])?.[1];
  const nonce2 = /style-src-elem 'nonce-([^']+)'/.exec(second.headers['content-security-policy'])?.[1];
  assert.ok(nonce1 && nonce2 && nonce1 !== nonce2);
  assert.equal(Buffer.from(nonce1, 'base64').length, 16);
  assert.ok(first.body.includes('<style nonce="' + nonce1 + '">'));

  // Strict CSP removes 'unsafe-inline' and all inline style attributes
  const strictServer = createAppServer({
    directory: dir,
    dataDirectory: dataDir,
    registry,
    strictCsp: true,
    requireIdentity: true,
    authenticate: req => actors[req.headers['x-actor']] ?? null
  });
  await once(strictServer.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(resolve => { strictServer.close(resolve); strictServer.closeAllConnections(); }));
  const strictPort = strictServer.address().port;

  const strictRes = await rawRequest(strictPort, '/treasury', { headers: { 'x-actor': 'req' } });
  assert.equal(strictRes.status, 200);
  const strictCspHeader = strictRes.headers['content-security-policy'];
  assert.match(strictCspHeader, /style-src 'nonce-[^']+'; style-src-attr 'none'/);
  assert.doesNotMatch(strictCspHeader, /unsafe-inline/);
  assert.doesNotMatch(strictRes.body, /\sstyle="/);

  // Submit a wire and test step-up enforcement
  const origin = 'http://127.0.0.1:' + strictPort;
  const submit = await rawRequest(strictPort, '/treasury/wires', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/x-www-form-urlencoded', 'x-actor': 'req' },
    body: new URLSearchParams({ text: 'Wire 42' }).toString()
  });
  assert.equal(submit.status, 303);

  const queueHtml = (await rawRequest(strictPort, '/treasury', { headers: { 'x-actor': 'freshApprover' } })).body;
  const recordId = /action="\/treasury\/wires\/([a-f0-9-]+)"/.exec(queueHtml)?.[1];
  const revision = /name="_sintheto_revision" value="([a-f0-9]+)"/.exec(queueHtml)?.[1];
  assert.ok(recordId && revision);

  const decide = (actorKey, decision) => rawRequest(strictPort, '/treasury/wires/' + recordId, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/x-www-form-urlencoded', 'x-actor': actorKey },
    body: new URLSearchParams({ _sintheto_revision: revision, current: 'pending', decision }).toString()
  });

  const missingAuth = await decide('noAuthTimeApprover', 'release');
  assert.equal(missingAuth.status, 403);
  assert.match(missingAuth.body, /Recent re-authentication is required/);

  const staleAuth = await decide('staleApprover', 'release');
  assert.equal(staleAuth.status, 403);
  assert.match(staleAuth.body, /Recent re-authentication is required/);

  const freshAuth = await decide('freshApprover', 'release');
  assert.equal(freshAuth.status, 303);
});
