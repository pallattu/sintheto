import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { createDeliveryQueue } from '../src/delivery-jobs.mjs';
import { publishRelease, releaseStatus } from '../src/releases.mjs';
import { createCoordinatedStorage } from '../src/storage-coordinated.mjs';

const cliPath = join(process.cwd(), 'src', 'cli.mjs');

function startServe(args) {
  const child = spawn(process.execPath, [cliPath, ...args], {
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
  const ready = new Promise((resolveReady, rejectReady) => {
    let stdout = '';
    const timer = setTimeout(() => rejectReady(new Error('CLI serve timeout: ' + stderr)), 8000);
    child.stdout.on('data', chunk => {
      stdout += chunk.toString('utf8');
      const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(stdout);
      if (match) {
        clearTimeout(timer);
        resolveReady('http://127.0.0.1:' + match[1]);
      }
    });
    child.once('exit', code => {
      clearTimeout(timer);
      rejectReady(new Error('CLI exited early (' + code + '): ' + stderr));
    });
  });
  return {
    ready,
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      await exited;
    }
  };
}

const pkgVersion = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')).version;

function makePackManifest(version, permissions = ['records:read']) {
  return {
    manifestVersion: 1,
    id: 'cli-status-pack',
    version,
    name: 'CLI Status Pack',
    summary: 'Pack used to test CLI lockfile lifecycle.',
    kind: 'capability-pack',
    runtimeVersion: pkgVersion,
    tags: ['cli'],
    author: 'Sintheto',
    license: 'MIT',
    capabilities: { provides: ['status-widget'], requires: ['text'] },
    permissions,
    extension: { module: 'extension.mjs', exportName: 'registerStatusWidget' }
  };
}

test('CLI serve supports --sqlite persistence across restart and token-gated --operator-dashboard', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-cli-v1-serve-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const appsDir = join(scratch, 'apps');
  const dbPath = join(scratch, 'state.sqlite');
  const queueDir = join(scratch, 'queue');
  await mkdir(appsDir, { recursive: true });
  await writeFile(join(appsDir, 'requests.json'), await readFile('apps/requests.json', 'utf8'));

  const queue = createDeliveryQueue({ directory: queueDir });
  queue.enqueue({
    idempotencyKey: 'cli-op-job-1',
    appId: 'requests',
    recordId: 'rec-1',
    connector: 'erp',
    operation: 'create-order'
  });

  // First boot: submit a workflow record and inspect operator dashboard
  const proc1 = startServe([
    'serve', appsDir, '--port', '0',
    '--sqlite', dbPath,
    '--operator-dashboard',
    '--operator-token', 'secret-op-tok',
    '--queue-dir', queueDir
  ]);
  t.after(() => proc1.stop());
  const origin1 = await proc1.ready;
  const created = await fetch(origin1 + '/requests/equipment', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: origin1 },
    body: new URLSearchParams({ text: 'SQLite persisted request' }),
    redirect: 'manual'
  });
  assert.equal(created.status, 303);

  // Operator dashboard requires token
  assert.equal((await fetch(origin1 + '/__sintheto/operator/status')).status, 401);
  const statusRes = await fetch(origin1 + '/__sintheto/operator/status', {
    headers: { 'x-operator-token': 'secret-op-tok' }
  });
  assert.equal(statusRes.status, 200);
  const statusJson = await statusRes.json();
  assert.equal(statusJson.delivery.summary.queued, 1);

  const htmlRes = await fetch(origin1 + '/__sintheto/operator', {
    headers: { authorization: 'Bearer secret-op-tok' }
  });
  assert.equal(htmlRes.status, 200);
  assert.match(await htmlRes.text(), /Operator dashboard/);
  await proc1.stop();

  // Second boot: verify SQLite record survived restart
  const proc2 = startServe(['serve', appsDir, '--port', '0', '--sqlite', dbPath]);
  t.after(() => proc2.stop());
  const origin2 = await proc2.ready;
  const pageHtml = await (await fetch(origin2 + '/requests')).text();
  assert.match(pageHtml, /SQLite persisted request/);
  await proc2.stop();
});

test('CLI packs supports pin-install, pinned, upgrade with permission gate, and rollback', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-cli-v1-packs-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const lockDir = join(scratch, 'locks');
  const packV1 = join(scratch, 'pack-v1');
  const packV2 = join(scratch, 'pack-v2');
  await mkdir(packV1, { recursive: true });
  await mkdir(packV2, { recursive: true });
  await writeFile(join(packV1, 'pack.json'), JSON.stringify(makePackManifest('1.0.0', ['records:read']), null, 2));
  await writeFile(join(packV2, 'pack.json'), JSON.stringify(makePackManifest('1.1.0', ['records:read', 'webhook:write']), null, 2));

  const install = spawnSync(process.execPath, [
    cliPath, 'packs', 'pin-install', packV1, '--lock-dir', lockDir, '--grant', 'records:read'
  ], { encoding: 'utf8' });
  assert.equal(install.status, 0, install.stderr);

  const pinned = spawnSync(process.execPath, [
    cliPath, 'packs', 'pinned', '--lock-dir', lockDir, '--json'
  ], { encoding: 'utf8' });
  assert.equal(pinned.status, 0, pinned.stderr);
  assert.equal(JSON.parse(pinned.stdout)[0].version, '1.0.0');

  const blocked = spawnSync(process.execPath, [
    cliPath, 'packs', 'upgrade', packV2, '--lock-dir', lockDir
  ], { encoding: 'utf8' });
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /expands permissions/);

  const approved = spawnSync(process.execPath, [
    cliPath, 'packs', 'upgrade', packV2, '--lock-dir', lockDir, '--approve-permissions'
  ], { encoding: 'utf8' });
  assert.equal(approved.status, 0, approved.stderr);
  assert.equal(JSON.parse(approved.stdout).pack.version, '1.1.0');

  const rollback = spawnSync(process.execPath, [
    cliPath, 'packs', 'rollback', 'cli-status-pack', '--lock-dir', lockDir, '--to-version', '1.0.0'
  ], { encoding: 'utf8' });
  assert.equal(rollback.status, 0, rollback.stderr);
  assert.equal(JSON.parse(rollback.stdout).version, '1.0.0');
});

test('CLI rehearse-upgrade validates candidate release, migration plan, and interrupt recovery without mutating live release', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-cli-v1-rehearse-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const draftsV1 = join(scratch, 'drafts-v1');
  const draftsV2 = join(scratch, 'drafts-v2');
  const releaseDir = join(scratch, 'releases');
  const dataDir = join(scratch, 'data');
  const queueDir = join(scratch, 'queue');
  const planPath = join(scratch, 'plan.json');
  await mkdir(draftsV1, { recursive: true });
  await mkdir(draftsV2, { recursive: true });

  const northline = JSON.parse(await readFile('apps/northline.json', 'utf8'));
  await writeFile(join(draftsV1, 'northline.json'), JSON.stringify(northline, null, 2));
  const northlineV2 = structuredClone(northline);
  northlineV2.title = 'Northline v2 CLI';
  await writeFile(join(draftsV2, 'northline.json'), JSON.stringify(northlineV2, null, 2));

  const registry = createBuiltinRegistry();
  const storage = createCoordinatedStorage(dataDir);
  await publishRelease({ drafts: draftsV1, directory: releaseDir, registry, storage });
  const initialActive = (await releaseStatus(releaseDir)).active;

  storage.save('workflow', 'northline', 'spend', [{
    id: 'r1', text: 'Chair', state: 'standard-review', revision: 1,
    createdAt: '2026-10-01T00:00:00.000Z',
    values: { team: 'Facilities', supplier: 'Northwind', amount: 400 },
    history: []
  }]);
  const queue = createDeliveryQueue({ directory: queueDir });
  queue.enqueue({ idempotencyKey: 'reh-1', appId: 'northline', recordId: 'r1', connector: 'erp', operation: 'create-order' });
  await writeFile(planPath, JSON.stringify([{ app: 'northline', workflow: 'spend', states: { 'standard-review': 'standard-review' } }]));

  const run = spawnSync(process.execPath, [
    cliPath, 'rehearse-upgrade', draftsV2,
    '--release-dir', releaseDir,
    '--data-dir', dataDir,
    '--queue-dir', queueDir,
    '--plan', planPath,
    '--simulate-interrupt'
  ], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  const report = JSON.parse(run.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.pendingJobsPreserved, true);
  assert.equal(report.interruptedRecovery.recovered, true);
  assert.equal((await releaseStatus(releaseDir)).active, initialActive);
});
