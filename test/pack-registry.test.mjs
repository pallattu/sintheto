import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  bundledPacksDir,
  createAppServer,
  createBuiltinRegistry,
  discoverPackRegistry,
  installShareablePack,
  loadShareablePack,
  materializePackBlueprints,
  validatePackManifest
} from '../src/index.mjs';

const cli = (...args) => spawnSync(process.execPath, ['src/cli.mjs', ...args], { encoding: 'utf8' });

test('validatePackManifest accepts valid pack kinds and rejects invalid fields, traversal, and kind mismatches', () => {
  const wf = validatePackManifest({
    manifestVersion: 1,
    id: 'my-workflow-pack',
    version: '1.0.0',
    name: 'My Workflow Pack',
    summary: 'Valid workflow pack.',
    kind: 'workflow-pack',
    tags: ['ops', 'approvals'],
    blueprints: [{ id: 'app-a', title: 'App A', path: './blueprints/app-a.json' }]
  });
  assert.equal(wf.kind, 'workflow-pack');
  assert.equal(Object.isFrozen(wf), true);

  const cap = validatePackManifest({
    manifestVersion: 1,
    id: 'my-cap-pack',
    version: '2.1.0',
    name: 'Capability Pack',
    summary: 'Capability-only pack.',
    kind: 'capability-pack',
    permissions: ['widgets:read'],
    extension: { module: './ext/index.mjs', exportName: 'widgetPack' }
  });
  assert.equal(cap.kind, 'capability-pack');

  const hybrid = validatePackManifest({
    manifestVersion: 1,
    id: 'my-hybrid-pack',
    version: '0.3.1',
    name: 'Hybrid Pack',
    summary: 'Both extension and blueprints.',
    kind: 'hybrid-pack',
    blueprints: [{ id: 'board', title: 'Board', path: 'blueprints/board.json' }],
    extension: { module: './extension.mjs' }
  });
  assert.equal(hybrid.kind, 'hybrid-pack');

  assert.throws(() => validatePackManifest({
    manifestVersion: 1, id: 'x', version: '1.0.0', name: 'X', summary: 'X', kind: 'workflow-pack',
    unknownField: true, blueprints: [{ id: 'a', title: 'A', path: './a.json' }]
  }), /unknown key/);

  assert.throws(() => validatePackManifest({
    manifestVersion: 1, id: 'BadId', version: '1.0.0', name: 'X', summary: 'X', kind: 'workflow-pack',
    blueprints: [{ id: 'a', title: 'A', path: './a.json' }]
  }), /lowercase slug/);

  assert.throws(() => validatePackManifest({
    manifestVersion: 1, id: 'x', version: '1.0', name: 'X', summary: 'X', kind: 'workflow-pack',
    blueprints: [{ id: 'a', title: 'A', path: './a.json' }]
  }), /semantic version/);

  assert.throws(() => validatePackManifest({
    manifestVersion: 1, id: 'x', version: '1.0.0', name: 'X', summary: 'X', kind: 'workflow-pack',
    blueprints: [{ id: 'a', title: 'A', path: '../escape.json' }]
  }), /inside the pack/);

  assert.throws(() => validatePackManifest({
    manifestVersion: 1, id: 'x', version: '1.0.0', name: 'X', summary: 'X', kind: 'workflow-pack',
    blueprints: [{ id: 'a', title: 'A', path: '/etc/passwd.json' }]
  }), /relative path/);

  assert.throws(() => validatePackManifest({
    manifestVersion: 1, id: 'x', version: '1.0.0', name: 'X', summary: 'X', kind: 'capability-pack',
    extension: { module: './extension.js' }
  }), /\.mjs/);

  assert.throws(() => validatePackManifest({
    manifestVersion: 1, id: 'x', version: '1.0.0', name: 'X', summary: 'X', kind: 'workflow-pack',
    blueprints: [
      { id: 'dup', title: 'One', path: './one.json' },
      { id: 'dup', title: 'Two', path: './two.json' }
    ]
  }), /duplicate blueprint id/);

  assert.throws(() => validatePackManifest({
    manifestVersion: 1, id: 'x', version: '1.0.0', name: 'X', summary: 'X', kind: 'workflow-pack',
    permissions: ['foo:read'],
    blueprints: [{ id: 'a', title: 'A', path: './a.json' }]
  }), /cannot declare extension or permissions/);

  assert.throws(() => validatePackManifest({
    manifestVersion: 1, id: 'x', version: '1.0.0', name: 'X', summary: 'X', kind: 'capability-pack',
    blueprints: [{ id: 'a', title: 'A', path: './a.json' }],
    extension: { module: './extension.mjs' }
  }), /cannot declare blueprints/);

  assert.throws(() => validatePackManifest({
    manifestVersion: 1, id: 'x', version: '1.0.0', name: 'X', summary: 'X', kind: 'hybrid-pack',
    blueprints: [{ id: 'a', title: 'A', path: './a.json' }]
  }), /requires both blueprints and extension/);
});

test('loadShareablePack rejects symlink escapes and fails closed on extension execution and permissions', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sintheto-pack-sec-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  // 1. Symlink escape inside blueprint path.
  const symPack = join(root, 'symlink-pack');
  await mkdir(join(symPack, 'blueprints'), { recursive: true });
  const outsideJson = join(root, 'outside.json');
  await writeFile(outsideJson, JSON.stringify({
    version: 1, id: 'outside', title: 'Outside',
    blocks: [{ type: 'text', heading: 'Hi', body: 'World' }]
  }));
  await symlink(outsideJson, join(symPack, 'blueprints', 'outside.json'));
  await writeFile(join(symPack, 'pack.json'), JSON.stringify({
    manifestVersion: 1,
    id: 'symlink-pack',
    version: '1.0.0',
    name: 'Symlink Pack',
    summary: 'Escapes pack root.',
    kind: 'workflow-pack',
    blueprints: [{ id: 'outside', title: 'Outside', path: './blueprints/outside.json' }]
  }));
  await assert.rejects(() => loadShareablePack(symPack), /symbolic link|outside/i);

  // 2. Fail-closed extension check: importing sentinel module must never happen without allowExtensions: true.
  const sentinelPack = join(root, 'sentinel-pack');
  await mkdir(sentinelPack, { recursive: true });
  const sentinelFlag = join(root, 'sentinel-executed.txt');
  await writeFile(join(sentinelPack, 'extension.mjs'), `
    import { writeFileSync } from 'node:fs';
    writeFileSync(${JSON.stringify(sentinelFlag)}, 'executed');
    export const pack = {
      id: 'sentinel-pack',
      version: '1.0.0',
      capabilities: { 'sentinel-block': { validate() {}, render: () => '<p>ok</p>' } }
    };
  `);
  await writeFile(join(sentinelPack, 'pack.json'), JSON.stringify({
    manifestVersion: 1,
    id: 'sentinel-pack',
    version: '1.0.0',
    name: 'Sentinel Pack',
    summary: 'Must not execute unless explicitly opted in.',
    kind: 'capability-pack',
    permissions: ['sentinel:read'],
    extension: { module: './extension.mjs', exportName: 'pack' }
  }));

  const safeLoaded = await loadShareablePack(sentinelPack, { allowExtensions: false });
  assert.equal(safeLoaded.extensionLoaded, false);
  assert.equal(existsSync(sentinelFlag), false);

  const registry = createBuiltinRegistry();
  await assert.rejects(
    () => installShareablePack(sentinelPack, { registry, allowExtensions: false }),
    /allowExtensions: true/
  );
  assert.equal(existsSync(sentinelFlag), false);

  await assert.rejects(
    () => loadShareablePack(sentinelPack, { allowExtensions: true, grantPermissions: [] }),
    /Permission not granted.*sentinel:read/
  );

  // 3. Mismatched extension id/version and undeclared connector permissions are rejected.
  const mismatchPack = join(root, 'mismatch-pack');
  await mkdir(mismatchPack, { recursive: true });
  await writeFile(join(mismatchPack, 'extension.mjs'), `
    export const pack = {
      id: 'other-id',
      version: '1.0.0',
      capabilities: { 'other-block': { validate() {}, render: () => '<p>x</p>' } }
    };
  `);
  await writeFile(join(mismatchPack, 'pack.json'), JSON.stringify({
    manifestVersion: 1,
    id: 'mismatch-pack',
    version: '1.0.0',
    name: 'Mismatch Pack',
    summary: 'Mismatched ID.',
    kind: 'capability-pack',
    extension: { module: './extension.mjs', exportName: 'pack' }
  }));
  await assert.rejects(
    () => loadShareablePack(mismatchPack, { allowExtensions: true }),
    /must match pack\.json/
  );

  const undeclaredPermPack = join(root, 'undeclared-perm-pack');
  await mkdir(undeclaredPermPack, { recursive: true });
  await writeFile(join(undeclaredPermPack, 'extension.mjs'), `
    export const pack = {
      id: 'undeclared-perm-pack',
      version: '1.0.0',
      connectors: {
        hidden: {
          permissions: ['secret:write'],
          operations: { ping: { input: {}, result: { ok: 'boolean' }, run: () => ({ ok: true }) } }
        }
      }
    };
  `);
  await writeFile(join(undeclaredPermPack, 'pack.json'), JSON.stringify({
    manifestVersion: 1,
    id: 'undeclared-perm-pack',
    version: '1.0.0',
    name: 'Undeclared Perm Pack',
    summary: 'Undeclared connector permission.',
    kind: 'capability-pack',
    extension: { module: './extension.mjs', exportName: 'pack' }
  }));
  await assert.rejects(
    () => loadShareablePack(undeclaredPermPack, { allowExtensions: true, grantPermissions: ['secret:write'] }),
    /must be declared in pack\.json/
  );
});

test('discoverPackRegistry finds curated bundled packs, filters by metadata, and isolates broken packs', async t => {
  const discovered = await discoverPackRegistry(bundledPacksDir, {
    allowExtensions: true,
    grantPermissions: ['status-feed:read']
  });
  assert.deepEqual(discovered.errors, []);
  assert.deepEqual(
    discovered.entries.map(entry => entry.id),
    ['it-access-approvals', 'status-feed-pack', 'vendor-intake-pack']
  );

  const workflowOnly = await discoverPackRegistry(bundledPacksDir, { kind: 'workflow-pack' });
  assert.deepEqual(workflowOnly.entries.map(entry => entry.id), ['it-access-approvals', 'vendor-intake-pack']);

  const tagged = await discoverPackRegistry(bundledPacksDir, { tag: 'procurement' });
  assert.deepEqual(tagged.entries.map(entry => entry.id), ['vendor-intake-pack']);

  const queried = await discoverPackRegistry(bundledPacksDir, {
    query: 'incident',
    allowExtensions: true,
    grantPermissions: ['status-feed:read']
  });
  assert.deepEqual(queried.entries.map(entry => entry.id), ['status-feed-pack']);

  // Duplicate ID and broken pack isolation.
  const tempRegistry = await mkdtemp(join(tmpdir(), 'sintheto-pack-reg-'));
  t.after(() => rm(tempRegistry, { recursive: true, force: true }));
  await cp(join(bundledPacksDir, 'it-access-approvals'), join(tempRegistry, 'a-first'), { recursive: true });
  await cp(join(bundledPacksDir, 'it-access-approvals'), join(tempRegistry, 'b-duplicate'), { recursive: true });
  await mkdir(join(tempRegistry, 'c-broken'));
  await writeFile(join(tempRegistry, 'c-broken', 'pack.json'), '{not-json');

  const mixed = await discoverPackRegistry(tempRegistry);
  assert.deepEqual(mixed.entries.map(entry => entry.id), ['it-access-approvals']);
  assert.equal(mixed.errors.length, 2);
  assert.match(mixed.errors[0], /b-duplicate: duplicate pack id it-access-approvals/);
  assert.match(mixed.errors[1], /c-broken:/);
});

test('installShareablePack and materializePackBlueprints serve all three packs end to end over HTTP', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sintheto-pack-http-'));
  const appsDir = join(root, 'apps');
  const dataDir = join(root, 'data');
  t.after(() => rm(root, { recursive: true, force: true }));

  const registry = createBuiltinRegistry();
  for (const [id, opts] of [
    ['it-access-approvals', {}],
    ['vendor-intake-pack', {}],
    ['status-feed-pack', { allowExtensions: true, grantPermissions: ['status-feed:read'] }]
  ]) {
    const installed = await installShareablePack(join(bundledPacksDir, id), { registry, ...opts });
    assert.equal(installed.diagnosis.ok, true);
    await materializePackBlueprints(installed.pack, appsDir);
  }

  // Overwrite protection check.
  await assert.rejects(() => materializePackBlueprints(join(bundledPacksDir, 'it-access-approvals'), appsDir), /EEXIST/);
  const overwritten = await materializePackBlueprints(join(bundledPacksDir, 'it-access-approvals'), appsDir, { overwrite: true });
  assert.equal(overwritten.files.length, 1);

  const server = createAppServer({ directory: appsDir, dataDirectory: dataDir, registry });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(resolveClose => { server.close(resolveClose); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;

  const statusHtml = await (await fetch(origin + '/service-status')).text();
  assert.match(statusHtml, /<td>Auth Gateway<\/td><td>Operational<\/td><td>99\.98%<\/td>/);
  assert.match(statusHtml, /<td>Webhook Relay<\/td><td>Degraded<\/td><td>99\.12%<\/td>/);

  const incidentSubmit = await fetch(origin + '/service-status/incidents', {
    method: 'POST',
    redirect: 'manual',
    headers: { origin },
    body: new URLSearchParams({ text: 'Webhook latency spike' })
  });
  assert.equal(incidentSubmit.status, 303);
  const updatedStatus = await (await fetch(origin + '/service-status')).text();
  assert.match(updatedStatus, /Webhook latency spike/);

  const accessSubmit = await fetch(origin + '/it-access-approvals/access-requests', {
    method: 'POST',
    redirect: 'manual',
    headers: { origin },
    body: new URLSearchParams({
      text: 'Production audit export',
      'system-name': 'Northline Ledger',
      team: 'Finance',
      'access-level': '4'
    })
  });
  assert.equal(accessSubmit.status, 303);
  const accessQueue = await (await fetch(origin + '/it-access-approvals/queue')).text();
  assert.match(accessQueue, /Production audit export/);
  assert.match(accessQueue, /Security review/);

  const vendorHtml = await (await fetch(origin + '/vendor-intake')).text();
  assert.match(vendorHtml, /Vendor Intake Desk/);
});

test('sintheto packs CLI lists, inspects, validates, installs, and wires --pack/--grant into catalog', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sintheto-pack-cli-'));
  const appsDir = join(root, 'apps');
  t.after(() => rm(root, { recursive: true, force: true }));

  const listed = cli('packs', 'list', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  const listedJson = JSON.parse(listed.stdout);
  assert.equal(listedJson.entries.length, 3);
  assert.equal(listedJson.errors.length, 0);

  const inspected = cli('packs', 'inspect', 'it-access-approvals');
  assert.equal(inspected.status, 0, inspected.stderr);
  assert.equal(JSON.parse(inspected.stdout).manifest.id, 'it-access-approvals');

  const validated = cli('packs', 'validate', './examples/packs', '--allow-extensions', '--grant', 'status-feed:read', '--json');
  assert.equal(validated.status, 0, validated.stderr);
  assert.equal(JSON.parse(validated.stdout).validated, 3);

  const installed = cli('packs', 'install', 'vendor-intake-pack', '--output', appsDir);
  assert.equal(installed.status, 0, installed.stderr);
  const written = JSON.parse(await readFile(join(appsDir, 'vendor-intake.json'), 'utf8'));
  assert.equal(written.id, 'vendor-intake');

  const deniedCatalog = cli('catalog', '--pack', './examples/packs/status-feed-pack');
  assert.notEqual(deniedCatalog.status, 0);
  assert.match(deniedCatalog.stderr, /Permission not granted.*status-feed:read/);

  const allowedCatalog = cli('catalog', '--pack', './examples/packs/status-feed-pack', '--grant', 'status-feed:read');
  assert.equal(allowedCatalog.status, 0, allowedCatalog.stderr);
  const catalog = JSON.parse(allowedCatalog.stdout);
  assert.ok(catalog.capabilities.some(cap => cap.type === 'status-feed' && cap.provider === 'status-feed-pack'));
  assert.ok(catalog.connectors.some(conn => conn.name === 'service-status-feed'));
});
