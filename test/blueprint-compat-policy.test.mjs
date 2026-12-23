import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createAppServer, createBuiltinRegistry } from '../src/index.mjs';
import { exportCatalog } from '../src/catalog.mjs';
import { validate } from '../src/definition.mjs';
import { createMemoryStorage } from '../src/preview.mjs';

test('SIN-108: historical v1 blueprint fixtures match schema contract, catalog, validator, and live HTTP server', async t => {
  const fixtureDir = 'test/fixtures/blueprint-compat';
  const files = (await readdir(fixtureDir)).filter(name => name.endsWith('.json')).sort();
  assert.ok(files.length >= 3, 'Expected at least 3 historical v1 blueprint fixtures');

  const schema = JSON.parse(await readFile('docs/app-v1.schema.json', 'utf8'));
  assert.equal(schema.properties.version.const, 1);

  const registry = createBuiltinRegistry();
  const catalog = exportCatalog(registry);
  const catalogTypes = new Set(catalog.capabilities.map(cap => cap.type));

  const apps = new Map();
  for (const file of files) {
    const raw = JSON.parse(await readFile(join(fixtureDir, file), 'utf8'));
    assert.equal(raw.version, 1, file + ' must declare version 1');
    assert.equal(typeof raw.id, 'string', file + ' must declare id');
    assert.equal(typeof raw.title, 'string', file + ' must declare title');

    const blocks = raw.blocks ?? raw.pages.flatMap(page => page.blocks);
    for (const block of blocks) {
      assert.ok(catalogTypes.has(block.type), file + ' uses unsupported catalog block type: ' + block.type);
    }

    const validated = validate(raw, registry);
    apps.set(validated.id, validated);
  }

  const server = createAppServer({
    registry,
    storage: createMemoryStorage(),
    getDefinitions: () => ({ apps, errors: [] }),
    authenticate: req => req.headers['x-actor'] === 'reviewer'
      ? { id: 'rev-1', roles: ['reviewer'] }
      : null
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;

  // Classic single-page v1 fixture renders 200
  const minimal = await fetch(origin + '/compat-minimal');
  assert.equal(minimal.status, 200);
  assert.match(await minimal.text(), /Request intake/);

  // Multi-page entity v1 fixture renders 200
  const entities = await fetch(origin + '/compat-entities');
  assert.equal(entities.status, 200);
  assert.match(await entities.text(), /Catalog items/);

  // Protected v1 fixture rejects anonymous (401) and serves authorized reviewer (200)
  const anon = await fetch(origin + '/compat-protected');
  assert.equal(anon.status, 401);
  const authed = await fetch(origin + '/compat-protected', { headers: { 'x-actor': 'reviewer' } });
  assert.equal(authed.status, 200);
  assert.match(await authed.text(), /Approval queue/);
});
