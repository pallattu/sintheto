import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { builderValidatePath } from '../src/application.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { validate } from '../src/definition.mjs';
import { createStudioServer } from '../src/studio.mjs';
import {
  addEntityRelationship,
  collectEntityRelationships,
  removeEntityRelationship,
  updateEntityRelationship
} from '../src/studio-builder-relations.mjs';
import { validateDraft } from '../src/studio-builder-state.mjs';
import { builderScript } from '../src/studio-builder.mjs';

test('SIN-909: entity relationship helpers create, retarget, remove, and flag exact broken bindings', async t => {
  const app = {
    version: 1,
    id: 'rel-demo',
    title: 'Relationship Demo',
    entities: [
      { id: 'vendors', label: 'Vendors', fields: [{ id: 'name', label: 'Vendor name', type: 'text', required: true }] },
      { id: 'sites', label: 'Sites', fields: [{ id: 'site-name', label: 'Site name', type: 'text', required: true }] },
      { id: 'orders', label: 'Orders', fields: [{ id: 'title', label: 'Order title', type: 'text', required: true }] }
    ],
    pages: [
      {
        id: 'home',
        title: 'Orders',
        blocks: [
          { type: 'entity-form', id: 'order-form', heading: 'New order', entity: 'orders' },
          { type: 'entity-list', id: 'order-list', heading: 'Order list', entity: 'orders', columns: ['title'] }
        ]
      }
    ]
  };
  const registry = createBuiltinRegistry();

  // 1. Create relationship orders.vendor -> vendors
  const created = addEntityRelationship(app, {
    sourceEntityId: 'orders',
    fieldId: 'vendor',
    label: 'Vendor',
    targetEntityId: 'vendors',
    required: true
  });
  assert.equal(created.ok, true);
  assert.equal(created.brokenBindings.length, 0);
  app.pages[0].blocks[1].columns.push('vendor');
  validate(app, registry);

  // 2. Retarget relationship orders.vendor -> sites
  const updated = updateEntityRelationship(app, {
    sourceEntityId: 'orders',
    fieldId: 'vendor',
    targetEntityId: 'sites',
    label: 'Fulfillment site'
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.field.target, 'sites');
  assert.equal(updated.brokenBindings.length, 0);
  validate(app, registry);

  // 3. Remove without cleanup reports exact broken binding on dependent entity-list
  const removed = removeEntityRelationship(app, {
    sourceEntityId: 'orders',
    fieldId: 'vendor',
    cleanupDependents: false
  });
  assert.equal(removed.removed, true);
  assert.equal(removed.brokenBindings.length, 1);
  assert.equal(removed.brokenBindings[0].pageId, 'home');
  assert.equal(removed.brokenBindings[0].blockType, 'entity-list');
  assert.equal(removed.brokenBindings[0].fieldId, 'vendor');
  assert.match(validateDraft(app).errors.join('\n'), /orders\.vendor/);

  // 4. Re-add and remove with cleanupDependents removes the reference from dependent list cleanly
  addEntityRelationship(app, { sourceEntityId: 'orders', fieldId: 'vendor', label: 'Vendor', targetEntityId: 'vendors' });
  const cleaned = removeEntityRelationship(app, {
    sourceEntityId: 'orders',
    fieldId: 'vendor',
    cleanupDependents: true
  });
  assert.equal(cleaned.removed, true);
  assert.equal(cleaned.brokenBindings.length, 0);
  assert.deepEqual(validateDraft(app).errors, []);
  validate(app, registry);

  // 5. Missing target entity is highlighted in relationship report
  app.entities[2].fields.push({ id: 'ghost', label: 'Ghost', type: 'reference', target: 'missing-ent' });
  const report = collectEntityRelationships(app);
  assert.equal(report.edges.some(e => e.fieldId === 'ghost' && e.broken), true);
  assert.ok(report.brokenBindings.some(b => b.kind === 'missing-target-entity' && b.fieldId === 'ghost'));

  // 6. Verify HTTP validate endpoint accepts valid relationship blueprint and rejects broken binding
  const studio = createStudioServer();
  await once(studio.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { studio.close(done); studio.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + studio.address().port;

  const badRes = await fetch(origin + builderValidatePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: app })
  });
  assert.equal(badRes.status, 422);

  // Clean ghost reference and verify 200 OK
  app.entities[2].fields = app.entities[2].fields.filter(f => f.id !== 'ghost');
  const okRes = await fetch(origin + builderValidatePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: app })
  });
  assert.equal(okRes.status, 200);

  // 7. Bundled builder script includes relationship diagram UI
  assert.match(builderScript, /renderEntityRelationshipDiagram/);
  assert.match(builderScript, /collectEntityRelationships/);
});
