import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import flagshipThemes from '../examples/flagship-themes.json' with { type: 'json' };
import { workflowFields } from '../scripts/workflow-form-fixture.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { validate } from '../src/definition.mjs';
import { createMemoryStorage } from '../src/preview.mjs';
import { createAppServer } from '../src/server.mjs';
import { loadStarter } from '../src/starter-templates.mjs';

test('portal presentation validates cleanly and rejects unknown presentation values', () => {
  const registry = createBuiltinRegistry();
  const valid = validate({
    version: 1,
    id: 'portal-check',
    title: 'Portal Check',
    presentation: 'portal',
    blocks: [{ type: 'text', heading: 'Status', body: 'Operational.' }]
  }, registry);
  assert.equal(valid.presentation, 'portal');

  assert.throws(() => validate({
    version: 1,
    id: 'portal-bad',
    title: 'Bad Presentation',
    presentation: 'sidebar-magic',
    blocks: [{ type: 'text', heading: 'Status', body: 'Operational.' }]
  }, registry), /workspace, editorial, portal, board, console or command/);
});

test('Pulse Command Portal renders top-bar Bento layout, dark scheme, and live incident/release flows', async t => {
  const registry = createBuiltinRegistry();
  const storage = createMemoryStorage();
  const { definition, fixtures } = await loadStarter('pulse-portal');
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

  const get = async route => {
    const res = await fetch(origin + route);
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

  // Home page renders dark showcase card for pulse-portal.
  const directoryHtml = await get('/');
  assert.match(directoryHtml, /data-scheme="dark"[^>]*>[\s\S]*?href="\/pulse-portal"/);

  // Portal shell uses sticky top command bar, no workspace-rail, container-query split Bento CSS, and dark scheme.
  const portalHome = await get('/pulse-portal');
  assert.match(portalHome, /class="app-body portal-app"/);
  assert.match(portalHome, /<header class="portal-bar"><div class="portal-bar-inner">/);
  assert.doesNotMatch(portalHome, /<aside class="workspace-rail">/);
  assert.match(portalHome, /container:portal-main \/ inline-size/);
  assert.match(portalHome, /color-scheme:dark;/);
  assert.match(portalHome, /class="app-nav-count"/);
  assert.match(portalHome, /Active incidents<\/dt><dd>2<\/dd>/);
  assert.match(portalHome, /Awaiting sign-off<\/dt><dd>2<\/dd>/);

  // Active incident holds Edge Auth Gateway until resolved with confirmation.
  const heldServices = await get('/pulse-portal/services?service-matrix.q=edge-auth');
  assert.match(heldServices, /Edge Auth Gateway[\s\S]*Incident active/);

  const activeIncidentId = '92000000-0000-4000-8000-000000000001';
  const incidentAction = '/pulse-portal/incidents/' + activeIncidentId;
  const resolved = await post(
    incidentAction,
    workflowFields(await get('/pulse-portal/incidents'), incidentAction, {
      current: 'monitoring',
      decision: 'resolve-incident',
      decisionReason: 'Latency normalized across edge POPs.',
      approved: 'yes'
    })
  );
  assert.equal(resolved.status, 303);
  assert.match(await get('/pulse-portal/services?service-matrix.q=edge-auth'), /Edge Auth Gateway[\s\S]*Operational/);

  // Release risk score >= 7 routes to CAB review; < 7 routes to Ready to deploy.
  const edgeAuthId = '90000000-0000-4000-8000-000000000001';
  const devonId = '91000000-0000-4000-8000-000000000001';
  const highRisk = await post('/pulse-portal/releases', {
    text: 'v4.19.0 · Kernel TLS tuning',
    service: edgeAuthId,
    owner: devonId,
    channel: 'Global',
    'risk-score': '8'
  });
  assert.equal(highRisk.status, 303);
  assert.match(await get(highRisk.location), /CAB review/);

  const lowRisk = await post('/pulse-portal/releases', {
    text: 'v4.19.1 · Metrics label cleanup',
    service: edgeAuthId,
    owner: devonId,
    channel: 'Canary',
    'risk-score': '2'
  });
  assert.equal(lowRisk.status, 303);
  assert.match(await get(lowRisk.location), /Ready to deploy/);
});
