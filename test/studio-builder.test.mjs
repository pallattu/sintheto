import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { builderPath, builderSavePath, builderScriptPath, builderValidatePath } from '../src/application.mjs';
import { createAppServer, createBuiltinRegistry } from '../src/index.mjs';
import { createMemoryStorage } from '../src/preview.mjs';
import { publishRelease, releaseDefinitions } from '../src/releases.mjs';
import { paletteGroups } from '../src/studio-builder.mjs';
import { renderVisualUiInspector } from '../src/studio-builder-ui-inspectors.mjs';
import { createStudioServer, mountShowcaseStudio } from '../src/studio.mjs';

test('Visual Studio Builder serves three-pane workspace, starter payloads, and drag-and-drop script', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sintheto-builder-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const server = createAppServer({
    registry: createBuiltinRegistry(),
    storage: createMemoryStorage(),
    getDefinitions: () => ({ apps: new Map(), errors: [] }),
    mountStudio: srv => mountShowcaseStudio(srv, dir)
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;

  // Studio landing links directly to Visual Builder and per-starter builder deep links.
  const studioRes = await fetch(origin + '/__sintheto/studio');
  assert.equal(studioRes.status, 200);
  const studioHtml = await studioRes.text();
  assert.match(studioHtml, new RegExp('href="' + builderPath + '"'));
  assert.match(studioHtml, new RegExp('href="' + builderPath + '#starter=purchase-approvals"'));

  // Builder HTML page renders three-pane shell and embeds all starters under script-src 'self'.
  const builderRes = await fetch(origin + builderPath);
  assert.equal(builderRes.status, 200);
  const csp = builderRes.headers.get('content-security-policy') || '';
  assert.match(csp, /script-src 'self'/);
  const html = await builderRes.text();
  assert.match(html, /class="builder-shell"/);
  assert.match(html, /class="builder-left"/);
  assert.match(html, /id="builder-canvas-region"/);
  assert.match(html, /class="builder-right"/);
  assert.match(html, /id="builder-json-output"/);
  assert.match(html, /data-view-mode="flow"/);
  assert.match(html, /id="builder-flow-pane"/);
  assert.match(html, /draggable="true"/);

  const dataMatch = /<script type="application\/json" id="sintheto-builder-data">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(dataMatch, 'Expected embedded builder bootstrap JSON');
  const bootstrap = JSON.parse(dataMatch[1].replace(/\\u003c/g, '<'));
  assert.equal(bootstrap.starters.length, 14);
  assert.ok(bootstrap.starters.every(s => s.definition?.version === 1 && s.definition?.id));

  // All 32 palette component types are rendered in the palette.
  const declaredTypes = paletteGroups.flatMap(g => g.items.map(i => i.type));
  assert.equal(declaredTypes.length, 32);
  for (const type of declaredTypes) {
    assert.ok(html.includes('data-palette-type="' + type + '"'), 'Missing palette item: ' + type);
  }

  // Client JS module serves cleanly and covers every palette type + drag-and-drop + undo/redo.
  const jsRes = await fetch(origin + builderScriptPath);
  assert.equal(jsRes.status, 200);
  assert.match(jsRes.headers.get('content-type') || '', /text\/javascript/);
  const js = await jsRes.text();
  execFileSync(process.execPath, ['--check', '--input-type=module'], { input: js });
  assert.match(js, /application\/x-sintheto-palette/);
  assert.match(js, /application\/x-sintheto-block/);
  assert.match(js, /validateDraft/);
  assert.match(js, /undoStack/);
  for (const type of declaredTypes) {
    assert.ok(js.includes("case '" + type + "':"), 'Missing client factory for palette type: ' + type);
  }
  assert.match(html, /\.check-grid/);
  assert.match(html, /\.sub-card/);
  assert.match(js, /appendEntityListFields/);
  assert.match(js, /Show queue search and status filters/);
  assert.match(js, /Track elapsed hours deadline/);
  assert.match(js, /Visible columns/);
  assert.match(js, /KPI metrics/);
  assert.match(js, /Output columns \(comma-separated\)/);
  assert.match(html, /id="builder-data-panel"/);
  assert.match(html, /id="builder-workflows-panel"/);
  assert.match(html, /data-rail-tab="data"/);
  assert.match(html, /data-rail-tab="workflows"/);
  assert.match(js, /renderDataPanel/);
  assert.match(js, /renderWorkflowsPanel/);
  assert.match(js, /pruneRemovedEntityField/);
  assert.match(js, /pruneRemovedWorkflowState/);
  assert.match(js, /On create routing rules/);
  assert.match(html, /id="builder-theme-preset"/);
  assert.match(html, /<option value="pulse">Pulse Portal Dark<\/option>/);
  assert.ok(bootstrap.themePresets?.meridian && bootstrap.themePresets?.pulse?.dark);
  assert.match(html, /\.preview-kpi-grid/);
  assert.match(html, /\.preview-chart/);
  assert.match(html, /\.btn-primary\{background:var\(--sin-accent\);border-color:var\(--sin-accent\);color:var\(--sin-on-accent\)\}/);
  assert.match(html, /--sin-on-accent:#101525/);
  assert.doesNotMatch(html, /#6138d1|#7d5ce6|#be8869/i);
  assert.match(bootstrap.themePresets.default.accent, /^#5234bc$/);
  assert.match(js, /THEME_PRESETS/);
  assert.match(js, /renderSvgChart/);
  assert.match(js, /renderBlockPreview/);
  assert.match(js, /renderVisualUiInspector/);
  for (const uiType of ['kanban-board', 'schedule-view', 'calendar-view', 'timeline-view', 'chart-panel', 'deck-panel', 'query-builder', 'data-ingest', 'tabs-panel', 'accordion-panel', 'stepper-panel', 'tree-view', 'command-palette', 'dialog-panel', 'action-menu', 'split-pane']) {
    assert.ok(js.includes("case '" + uiType + "':"), 'Missing UI inspector branch for ' + uiType);
  }
  assert.match(csp, /connect-src 'self'/);
  assert.equal(bootstrap.localMode, true);
  assert.ok(Array.isArray(bootstrap.installedCapabilities) && bootstrap.installedCapabilities.includes('text'));
  assert.match(html, /\[hidden\]\{display:none !important\}/);
  assert.match(html, /id="builder-save-server"/);
  assert.match(html, /data-palette-type="chart"[^>]*>[\s\S]*?Optional pack/);
  assert.match(html, /data-palette-type="pallattu-form"[^>]*>[\s\S]*?Optional pack/);

  // Static export query omits server-save controls and switches localMode off.
  const staticRes = await fetch(origin + builderPath + '?static=1');
  assert.equal(staticRes.status, 200);
  const staticHtml = await staticRes.text();
  assert.doesNotMatch(staticHtml, /id="builder-save-server"/);
  const staticMatch = /<script type="application\/json" id="sintheto-builder-data">([\s\S]*?)<\/script>/.exec(staticHtml);
  const staticData = JSON.parse(staticMatch[1].replace(/\\u003c/g, '<'));
  assert.equal(staticData.localMode, false);
  assert.equal(staticData.installedCapabilities, null);
});

test('Visual Studio Builder validates and saves drafts on the local Studio server with revision safety', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sintheto-builder-save-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const studio = createStudioServer({ draftDirectory: dir });
  await once(studio.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { studio.close(done); studio.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + studio.address().port;

  const pageRes = await fetch(origin + builderPath);
  assert.equal(pageRes.status, 200);
  const pageHtml = await pageRes.text();
  const bootstrap = JSON.parse(/<script type="application\/json" id="sintheto-builder-data">([\s\S]*?)<\/script>/.exec(pageHtml)[1].replace(/\\u003c/g, '<'));

  const validDef = {
    version: 1,
    id: 'builder-roundtrip',
    title: 'Builder Roundtrip Desk',
    blocks: [{ type: 'text', heading: 'Hello Builder', body: 'Verified by runtime validate.' }]
  };

  // Cross-origin POST is rejected cleanly.
  const crossRes = await fetch(origin + builderValidatePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
    body: JSON.stringify({ definition: validDef })
  });
  assert.equal(crossRes.status, 403);

  // Valid definition passes server validate().
  const valOkRes = await fetch(origin + builderValidatePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: validDef })
  });
  assert.equal(valOkRes.status, 200);
  const valOk = await valOkRes.json();
  assert.equal(valOk.ok, true);
  assert.equal(valOk.id, 'builder-roundtrip');
  assert.ok(valOk.fingerprint);

  // Invalid definition fails server validate() with 422 and actionable error.
  const badRes = await fetch(origin + builderValidatePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: { version: 1, id: 'BAD ID', title: '' } })
  });
  assert.equal(badRes.status, 422);
  const badBody = await badRes.json();
  assert.equal(badBody.ok, false);
  assert.ok(badBody.error);

  // Stale revision is rejected with 409.
  const staleRes = await fetch(origin + builderSavePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: validDef, revision: 'stale-revision-0' })
  });
  assert.equal(staleRes.status, 409);

  // Matching revision saves into the Studio runtime and serves live preview.
  const saveRes = await fetch(origin + builderSavePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: validDef, revision: bootstrap.revision })
  });
  assert.equal(saveRes.status, 200);
  const saveBody = await saveRes.json();
  assert.equal(saveBody.ok, true);
  assert.notEqual(saveBody.revision, bootstrap.revision);

  const liveRes = await fetch(origin + saveBody.previewHref);
  assert.equal(liveRes.status, 200);
  const liveHtml = await liveRes.text();
  assert.match(liveHtml, /Builder Roundtrip Desk/);
  assert.match(liveHtml, /Hello Builder/);

  // Validate multi-page blueprint using text.links, workflow.detailPage, and workflow.intakePage.
  const multiPageFlowDef = {
    version: 1,
    id: 'builder-flow-check',
    title: 'Builder Flow Check',
    pages: [
      {
        id: 'home',
        title: 'Home',
        blocks: [{ type: 'text', heading: 'Start', body: 'Submit a request.', links: [{ page: 'intake', label: 'New request' }] }]
      },
      {
        id: 'intake',
        title: 'Intake',
        blocks: [{ type: 'workflow-intake', heading: 'New request', source: 'requests' }]
      },
      {
        id: 'queue',
        title: 'Queue',
        blocks: [
          {
            type: 'workflow',
            id: 'requests',
            heading: 'Requests',
            fieldLabel: 'Title',
            initial: 'new',
            detailPage: 'detail',
            intakePage: 'intake',
            states: [{ id: 'new', label: 'New', next: [] }]
          }
        ]
      },
      {
        id: 'detail',
        title: 'Detail',
        recordSource: 'requests',
        blocks: [{ type: 'record', heading: 'Details' }]
      }
    ]
  };
  const flowOkRes = await fetch(origin + builderValidatePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: multiPageFlowDef })
  });
  assert.equal(flowOkRes.status, 200);

  const badFlowDef = structuredClone(multiPageFlowDef);
  badFlowDef.pages[0].blocks[0].links = [{ page: 'missing', label: 'Broken' }];
  const flowBadRes = await fetch(origin + builderValidatePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: badFlowDef })
  });
  assert.equal(flowBadRes.status, 422);
});

test('SIN-908: changing chart source clears currency alongside sum and validates, saves, and reopens cleanly', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sintheto-sin908-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const studio = createStudioServer({ draftDirectory: dir });
  await once(studio.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { studio.close(done); studio.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + studio.address().port;

  function inspectChart(block, { workflows = [], entities = [] }) {
    const controls = [];
    const card = { appendChild(item) { controls.push(item); } };
    const noopEl = label => ({ label, appendChild() {} });
    const makeSelectRow = (label, options, value, onChange) => ({ kind: 'select', label, options, value, onChange });
    const makeTextInputRow = (label, value, onChange) => ({ kind: 'text', label, value, onChange });
    const handled = renderVisualUiInspector(card, block, {
      workflows,
      entities,
      pages: [],
      commitMutation(fn) { fn(); },
      makeSelectRow,
      makeTextInputRow,
      makeCheckRow: (label, value, onChange) => ({ kind: 'check', label, value, onChange }),
      makeCheckGridRow: (label, items, value, onChange) => ({ kind: 'check-grid', label, items, value, onChange }),
      makeDivider: () => ({ kind: 'divider' }),
      makeSectionHead: (title, actionLabel, onAction) => ({ kind: 'section', title, actionLabel, onAction }),
      toSlug: (raw, used, fallback) => {
        const base = String(raw || fallback || 'item');
        return used.has(base) ? base + '-1' : base;
      },
      el: noopEl
    });
    assert.equal(handled, true);
    return controls;
  }

  const pageRes = await fetch(origin + builderPath);
  const pageHtml = await pageRes.text();
  let revision = JSON.parse(
    /<script type="application\/json" id="sintheto-builder-data">([\s\S]*?)<\/script>/.exec(pageHtml)[1].replace(/\\u003c/g, '<')
  ).revision;

  async function validateSaveAndReopen(definition) {
    const valRes = await fetch(origin + builderValidatePath, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ definition })
    });
    assert.equal(valRes.status, 200);
    assert.equal((await valRes.json()).ok, true);

    const saveRes = await fetch(origin + builderSavePath, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ definition, revision })
    });
    assert.equal(saveRes.status, 200);
    const saveJson = await saveRes.json();
    assert.equal(saveJson.ok, true);
    revision = saveJson.revision;

    const reopenedHtml = await (await fetch(origin + builderPath)).text();
    const reopenedBootstrap = JSON.parse(
      /<script type="application\/json" id="sintheto-builder-data">([\s\S]*?)<\/script>/.exec(reopenedHtml)[1].replace(/\\u003c/g, '<')
    );
    revision = reopenedBootstrap.revision;
    return reopenedBootstrap.initialDraft;
  }

  // 1. Switch workflow currency chart from wf-a (numeric amount) to wf-b (no numeric fields).
  const wfChart = {
    type: 'chart-panel',
    heading: 'Spend by dept',
    source: 'wf-a',
    groupBy: 'team',
    sum: 'amount',
    currency: 'USD',
    kind: 'bar'
  };
  const wfA = {
    type: 'workflow',
    id: 'wf-a',
    heading: 'Spend',
    fieldLabel: 'Title',
    initial: 'open',
    textFields: [{ id: 'team', label: 'Department', required: true }],
    numberFields: [{ id: 'amount', label: 'Amount', required: true }],
    states: [{ id: 'open', label: 'Open', next: [] }]
  };
  const wfB = {
    type: 'workflow',
    id: 'wf-b',
    heading: 'Requests',
    fieldLabel: 'Title',
    initial: 'open',
    textFields: [{ id: 'category', label: 'Category', required: true }],
    states: [{ id: 'open', label: 'Open', next: [] }]
  };

  const wfControls = inspectChart(wfChart, { workflows: [wfA, wfB] });
  const wfSelect = wfControls.find(c => c.label === 'Workflow source');
  assert.ok(wfSelect);
  wfSelect.onChange('wf-b');

  assert.equal(wfChart.source, 'wf-b');
  assert.equal(wfChart.groupBy, undefined);
  assert.equal(wfChart.sum, undefined);
  assert.equal(wfChart.currency, undefined);

  const reopenedWfDef = await validateSaveAndReopen({
    version: 1,
    id: 'chart-wf-switch',
    title: 'Chart Workflow Switch',
    pages: [
      { id: 'home', title: 'Home', blocks: [wfChart] },
      { id: 'work', title: 'Work', blocks: [wfA, wfB] }
    ]
  });
  const savedWfChart = reopenedWfDef.pages[0].blocks[0];
  assert.equal(savedWfChart.source, 'wf-b');
  assert.equal(Object.hasOwn(savedWfChart, 'sum'), false);
  assert.equal(Object.hasOwn(savedWfChart, 'currency'), false);

  // 2. Switch entity currency chart from ent-a (numeric cost) to ent-b (text name only).
  const entChart = {
    type: 'chart-panel',
    heading: 'Entity spend',
    entitySource: 'ent-a',
    groupBy: 'dept',
    sum: 'cost',
    currency: 'USD',
    kind: 'horizontalBar'
  };
  const entA = {
    id: 'ent-a',
    label: 'Expenses',
    fields: [
      { id: 'dept', label: 'Department', type: 'text', required: true },
      { id: 'cost', label: 'Cost', type: 'number', required: true }
    ]
  };
  const entB = {
    id: 'ent-b',
    label: 'Teams',
    fields: [{ id: 'name', label: 'Name', type: 'text', required: true }]
  };

  const entControls = inspectChart(entChart, { entities: [entA, entB] });
  const entSelect = entControls.find(c => c.label === 'Entity source');
  assert.ok(entSelect);
  entSelect.onChange('ent-b');

  assert.equal(entChart.entitySource, 'ent-b');
  assert.equal(entChart.groupBy, undefined);
  assert.equal(entChart.sum, undefined);
  assert.equal(entChart.currency, undefined);

  const reopenedEntDef = await validateSaveAndReopen({
    version: 1,
    id: 'chart-ent-switch',
    title: 'Chart Entity Switch',
    entities: [entA, entB],
    pages: [
      { id: 'home', title: 'Home', blocks: [entChart] },
      { id: 'list-a', title: 'A', blocks: [{ type: 'entity-list', id: 'list-a', heading: 'A', entity: 'ent-a', columns: ['dept', 'cost'] }] },
      { id: 'list-b', title: 'B', blocks: [{ type: 'entity-list', id: 'list-b', heading: 'B', entity: 'ent-b', columns: ['name'] }] }
    ]
  });
  const savedEntChart = reopenedEntDef.pages[0].blocks[0];
  assert.equal(savedEntChart.entitySource, 'ent-b');
  assert.equal(Object.hasOwn(savedEntChart, 'sum'), false);
  assert.equal(Object.hasOwn(savedEntChart, 'currency'), false);
});

test('SIN-808: Visual Builder check passes syntax and edits, validates, saves, reopens, previews, and publishes to a released app', async t => {
  execFileSync(process.execPath, ['--check', 'scripts/check-builder-browser.mjs'], { encoding: 'utf8' });

  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin808-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const studioDraftDir = join(scratch, 'studio-drafts');
  const draftAppsDir = join(scratch, 'draft-apps');
  const releaseDir = join(scratch, 'releases');
  const releaseDataDir = join(scratch, 'release-data');
  await mkdir(draftAppsDir, { recursive: true });

  const studio = createStudioServer({ draftDirectory: studioDraftDir });
  await once(studio.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { studio.close(done); studio.closeAllConnections(); }));
  const studioOrigin = 'http://127.0.0.1:' + studio.address().port;

  const builderRes = await fetch(studioOrigin + builderPath);
  assert.equal(builderRes.status, 200);
  const builderHtml = await builderRes.text();
  const payloadMatch = builderHtml.match(/<script type="application\/json" id="sintheto-builder-data">([\s\S]*?)<\/script>/);
  assert.ok(payloadMatch);
  const initialPayload = JSON.parse(payloadMatch[1].replace(/\\u003c/g, '<'));
  const starter = initialPayload.starters.find(s => s.id === 'purchase-approvals');
  assert.ok(starter);

  const edited = structuredClone(starter.definition);
  const requestsPage = edited.pages.find(p => p.id === 'requests');
  const workflowBlock = requestsPage.blocks.find(b => b.type === 'workflow');
  workflowBlock.heading = 'Updated purchase requests';
  workflowBlock.fieldLabel = 'Equipment request title';

  const validateRes = await fetch(studioOrigin + builderValidatePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: studioOrigin },
    body: JSON.stringify({ definition: edited })
  });
  assert.equal(validateRes.status, 200);
  assert.equal((await validateRes.json()).ok, true);

  const saveRes = await fetch(studioOrigin + builderSavePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: studioOrigin },
    body: JSON.stringify({ definition: edited, revision: initialPayload.revision })
  });
  assert.equal(saveRes.status, 200);
  const saved = await saveRes.json();
  assert.equal(saved.ok, true);
  assert.ok(saved.previewHref);

  const reopenedHtml = await (await fetch(studioOrigin + builderPath)).text();
  const reopenedMatch = reopenedHtml.match(/<script type="application\/json" id="sintheto-builder-data">([\s\S]*?)<\/script>/);
  const reopenedPayload = JSON.parse(reopenedMatch[1].replace(/\\u003c/g, '<'));
  const reopenedWorkflow = reopenedPayload.initialDraft.pages.find(p => p.id === 'requests').blocks.find(b => b.type === 'workflow');
  assert.equal(reopenedWorkflow.heading, 'Updated purchase requests');
  assert.equal(reopenedWorkflow.fieldLabel, 'Equipment request title');

  const previewRes = await fetch(studioOrigin + saved.previewHref);
  assert.equal(previewRes.status, 200);
  assert.match(await previewRes.text(), /Northline Spend Desk/);

  const exportedRes = await fetch(studioOrigin + '/__sintheto/studio/export');
  assert.equal(exportedRes.status, 200);
  await writeFile(join(draftAppsDir, 'northline.json'), await exportedRes.text(), 'utf8');

  const registry = createBuiltinRegistry();
  const releaseId = await publishRelease({ directory: releaseDir, registry, drafts: draftAppsDir });
  assert.ok(releaseId);

  const released = createAppServer({
    registry,
    dataDirectory: releaseDataDir,
    getDefinitions: releaseDefinitions({ directory: releaseDir, registry })
  });
  await once(released.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { released.close(done); released.closeAllConnections(); }));
  const releasedOrigin = 'http://127.0.0.1:' + released.address().port;

  const intakeHtml = await (await fetch(releasedOrigin + '/northline/intake')).text();
  assert.match(intakeHtml, /Equipment request title/);
  const intakeAction = intakeHtml.match(/<form class="workflow-entry" method="post" action="([^"]+)">/)?.[1];
  assert.ok(intakeAction, 'Intake page should render workflow submit action');

  const submitRes = await fetch(releasedOrigin + intakeAction, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: releasedOrigin },
    body: new URLSearchParams({
      text: 'Released pump controller',
      team: 'Facilities',
      supplier: 'Acme Tools',
      amount: '4999.99'
    }),
    redirect: 'manual'
  });
  assert.equal(submitRes.status, 303);

  const requestsRes = await fetch(releasedOrigin + '/northline/requests');
  const requestsHtml = await requestsRes.text();
  assert.match(requestsHtml, /Updated purchase requests/);
  const itemPos = requestsHtml.indexOf('Released pump controller');
  assert.notEqual(itemPos, -1, 'Submitted request should appear in Updated purchase requests');
  const itemSlice = requestsHtml.slice(itemPos, requestsHtml.indexOf('</li>', itemPos));
  const decisionFormMatch = itemSlice.match(/<form class="workflow-decision-form" method="post" action="([^"]+)">([\s\S]*?)<\/form>/);
  assert.ok(decisionFormMatch, 'Request row should render approve decision form');
  const [, decisionAction, decisionFormHtml] = decisionFormMatch;
  const hiddenInputs = Object.fromEntries(
    [...decisionFormHtml.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map(m => [m[1], m[2]])
  );
  assert.equal(hiddenInputs.decision, 'approve-standard');

  const decideRes = await fetch(releasedOrigin + decisionAction, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: releasedOrigin },
    body: new URLSearchParams({
      ...hiddenInputs,
      approved: 'yes',
      decisionReason: 'Approved in SIN-808 release lifecycle check'
    }),
    redirect: 'manual'
  });
  assert.equal(decideRes.status, 303);

  const registerHtml = await (await fetch(releasedOrigin + '/northline/register')).text();
  assert.match(registerHtml, /Released pump controller[\s\S]*Approved/);
});
