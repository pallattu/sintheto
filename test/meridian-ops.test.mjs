import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { workflowFields } from '../scripts/workflow-form-fixture.mjs';
import flagshipThemes from '../examples/flagship-themes.json' with { type: 'json' };
import { bundleBlueprint, loadBlueprintSource } from '../src/blueprint-files.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { validate } from '../src/definition.mjs';
import { createMemoryStorage } from '../src/preview.mjs';
import { createAppServer } from '../src/server.mjs';
import { loadStarter } from '../src/starter-templates.mjs';

test('Meridian Field Operations composes modular JSON folders and $ref fragments cleanly', async () => {
  const registry = createBuiltinRegistry();
  const loaded = await loadBlueprintSource('apps/meridian-ops');
  assert.equal(loaded.layout, 'folder');
  assert.equal(loaded.definition.id, 'meridian-ops');
  assert.equal(loaded.definition.entities.length, 5);
  assert.equal(loaded.definition.pages.length, 10);
  assert.ok(loaded.filesRead.some(file => file.endsWith('/_shared/urgency-field.json')));
  assert.ok(loaded.filesRead.some(file => file.endsWith('/_shared/site-reference-field.json')));
  assert.ok(loaded.definition.translations?.es);

  const bundled = await bundleBlueprint('apps/meridian-ops', { registry });
  assert.equal(bundled.app.id, 'meridian-ops');
  assert.equal(bundled.layout, 'folder');

  const repairsPage = bundled.app.pages.find(page => page.id === 'repairs');
  const repairsWorkflow = repairsPage.blocks.find(block => block.type === 'workflow');
  assert.deepEqual(
    repairsWorkflow.referenceFields.find(field => field.id === 'site'),
    JSON.parse(await readFile('apps/meridian-ops/_shared/site-reference-field.json', 'utf8'))
  );
  assert.deepEqual(
    repairsWorkflow.textFields.find(field => field.id === 'urgency'),
    JSON.parse(await readFile('apps/meridian-ops/_shared/urgency-field.json', 'utf8'))
  );
});

test('Meridian Field Operations coordinates fleet holds, parts routing, slot cloning, and lifecycle', async t => {
  const registry = createBuiltinRegistry();
  const storage = createMemoryStorage();
  const { definition, fixtures } = await loadStarter('meridian-ops');
  const blank = await loadStarter('meridian-ops', Date.now(), { preset: 'blank' });
  assert.ok(blank.fixtures.every(item => item.rows.length === 0));

  const app = validate(definition, registry);
  const apps = new Map([[app.id, app]]);
  for (const { scope, collection, rows } of fixtures) storage.save(scope, app.id, collection, rows);

  const server = createAppServer({
    registry,
    storage,
    appThemes: flagshipThemes,
    getDefinitions: () => ({ apps, errors: [] })
  });
  const ready = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await ready;
  const origin = 'http://127.0.0.1:' + server.address().port;

  const get = async (route, headers = {}) => {
    const res = await fetch(origin + route, { headers });
    assert.equal(res.status, 200);
    return res.text();
  };
  const post = async (route, values) => {
    const res = await fetch(origin + route, {
      method: 'POST',
      headers: { origin },
      body: new URLSearchParams(values),
      redirect: 'manual'
    });
    return { status: res.status, location: res.headers.get('location'), html: await res.text() };
  };

  // Multi-surface overview aggregates both workflows and dispatch coverage.
  const home = await get('/meridian-ops');
  assert.match(home, /Vehicles on hold<\/dt><dd>3<\/dd>/);
  assert.match(home, /Pending approvals<\/dt><dd>2<\/dd>/);
  assert.match(home, /Approved spend<\/dt><dd>\$4,290\.00<\/dd>/);
  assert.match(home, /Total dispatch slots<\/dt><dd>6<\/dd>/);
  assert.match(home, /Unassigned slots<\/dt><dd>2<\/dd>/);
  assert.match(home, /Staffed slots<\/dt><dd>4<\/dd>/);

  // Spanish localization via Accept-Language header.
  const homeEs = await get('/meridian-ops', { 'accept-language': 'es' });
  assert.match(homeEs, /Operaciones de Campo Meridian/);
  assert.match(homeEs, /Tablero de flota/);

  // Derived fleet availability holds Crane Rig CR-08 until safety confirmation completes.
  const heldBoard = await get('/meridian-ops/fleet?fleet-board.q=CR-08');
  assert.match(heldBoard, /Crane Rig CR-08[\s\S]*On hold/);

  const safetyTicketId = '85000000-0000-4000-8000-000000000001';
  const repairAction = '/meridian-ops/fleet-repairs/' + safetyTicketId;
  const unconfirmed = await post(
    repairAction,
    workflowFields(await get('/meridian-ops/repairs'), repairAction, {
      current: 'safety-check',
      decision: 'release-unit',
      decisionReason: 'Load cell tested and recalibrated.'
    })
  );
  assert.equal(unconfirmed.status, 422);

  const released = await post(
    repairAction,
    workflowFields(await get('/meridian-ops/repairs'), repairAction, {
      current: 'safety-check',
      decision: 'release-unit',
      decisionReason: 'Load cell tested and recalibrated.',
      approved: 'yes'
    })
  );
  assert.equal(released.status, 303);
  assert.match(await get('/meridian-ops/fleet?fleet-board.q=CR-08'), /Crane Rig CR-08[\s\S]*Ready/);

  // Parts orders route >= $2,500 to director-review and < $2,500 to standard-review.
  const northgateId = '80000000-0000-4000-8000-000000000001';
  const directorOrder = await post('/meridian-ops/parts-orders', {
    text: 'High-voltage relay cabinet',
    site: northgateId,
    urgency: 'Priority',
    vendor: 'Gridline Supply Co.',
    amount: '3100'
  });
  assert.equal(directorOrder.status, 303);
  assert.match(await get(directorOrder.location), /Director review/);

  const standardOrder = await post('/meridian-ops/parts-orders', {
    text: 'Insulated hot-stick set',
    site: northgateId,
    urgency: 'Standard',
    vendor: 'Midwest Line Tools',
    amount: '750'
  });
  assert.equal(standardOrder.status, 303);
  assert.match(await get(standardOrder.location), /Standard review/);

  // Job package cloning copies child slots while rejecting duplicate technician assignments.
  const substationOrderId = '83000000-0000-4000-8000-000000000001';
  const cloned = await post('/meridian-ops/create-work-order', {
    name: 'Substation phase 2',
    site: northgateId,
    date: '2026-12-22',
    start: '07:30',
    'crew-hours': '5',
    'hourly-rate': '140',
    _sintheto_copy_from: substationOrderId
  });
  assert.equal(cloned.status, 303);
  const afterClone = await get('/meridian-ops');
  assert.match(afterClone, /Total dispatch slots<\/dt><dd>8<\/dd>/);
  assert.match(afterClone, /Unassigned slots<\/dt><dd>4<\/dd>/);

  const dupSlot = await post('/meridian-ops/add-dispatch-slot', {
    role: 'Backup aerial tech',
    'work-order': substationOrderId,
    technician: '81000000-0000-4000-8000-000000000001',
    arrival: '07:20'
  });
  assert.equal(dupSlot.status, 409);

  // CSV export includes computed estimated-labor column when includeComputed=1.
  const csv = await get('/meridian-ops/work-order-list/export.csv?includeComputed=1');
  assert.match(csv, /estimated-labor/);
  assert.match(csv, /Substation feeder upgrade/);

  // Lifecycle archive/restore works on editable directories.
  const harborId = '80000000-0000-4000-8000-000000000002';
  const siteDetail = await get('/meridian-ops/directory?site-directory.record=' + harborId);
  const archiveRev = siteDetail.match(/action="\/meridian-ops\/site-directory\/[^"]+\/archive"[\s\S]*?name="_sintheto_revision" value="([a-f0-9]{64})"/)[1];
  const archived = await post('/meridian-ops/site-directory/' + harborId + '/archive', { _sintheto_revision: archiveRev });
  assert.equal(archived.status, 303);
  const archivedView = await get('/meridian-ops/directory?site-directory.archived=archived&site-directory.record=' + harborId);
  assert.match(archivedView, /Restore record/);
});
