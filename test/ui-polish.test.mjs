import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { builderPath, docsPath, getStartedPath, studioPath } from '../src/application.mjs';
import { blueprintsPath } from '../src/blueprints.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { validate } from '../src/definition.mjs';
import { createMemoryStorage } from '../src/preview.mjs';
import { index } from '../src/render.mjs';
import { createAppServer } from '../src/server.mjs';
import { loadStarter, loadStarterCatalog } from '../src/starter-templates.mjs';
import { builderScript } from '../src/studio-builder.mjs';
import { mountShowcaseStudio } from '../src/studio.mjs';
import { appCss, boardCss, commandCss, consoleCss, editorialCss, portalCss, workspaceCss } from '../src/workspace-ui.mjs';

test('Item 1: category breakdowns show percent instead of duplicate counts, deadlines avoid repeated Due prefix, timeline formats timestamps and arrows, kanban omits dashes', async t => {
  const registry = createBuiltinRegistry();
  const storage = createMemoryStorage();
  const now = Date.parse('2026-12-10T12:00:00Z');
  const { definition, fixtures } = await loadStarter('customer-onboarding', now);
  const app = validate(definition, registry);
  for (const { scope, collection, rows } of fixtures) storage.save(scope, app.id, collection, rows);

  // Synthetic workflow app with inline breakdowns enabled and no currency metric.
  const breakdownApp = validate({
    version: 1,
    id: 'cat-percent',
    title: 'Cat Percent',
    pages: [
      {
        id: 'home',
        title: 'Home',
        blocks: [
          {
            type: 'operations-overview',
            eyebrow: 'OPS',
            heading: 'Overview',
            body: 'Status summary.',
            source: 'items',
            links: [{ page: 'queue', label: 'Queue' }],
            metrics: [{ label: 'Total', page: 'queue' }]
          }
        ]
      },
      {
        id: 'queue',
        title: 'Queue',
        blocks: [
          {
            type: 'workflow',
            id: 'items',
            heading: 'Items',
            fieldLabel: 'Title',
            initial: 'open',
            textFields: [{ id: 'track', label: 'Track', required: true, choices: ['Alpha', 'Beta'] }],
            states: [{ id: 'open', label: 'Open', next: ['done'] }, { id: 'done', label: 'Done' }]
          }
        ]
      }
    ]
  }, registry);
  storage.save('workflow', breakdownApp.id, 'items', [
    { id: '11111111-1111-4111-8111-111111111111', text: 'One', state: 'open', values: { track: 'Alpha' } },
    { id: '22222222-2222-4222-8222-222222222222', text: 'Two', state: 'open', values: { track: 'Alpha' } },
    { id: '33333333-3333-4333-8333-333333333333', text: 'Three', state: 'done', values: { track: 'Beta' } }
  ]);

  const { definition: deskDef, fixtures: deskFixtures } = await loadStarter('service-desk', now);
  const desk = validate(deskDef, registry);
  for (const { scope, collection, rows } of deskFixtures) storage.save(scope, desk.id, collection, rows);

  const apps = new Map([[app.id, app], [desk.id, desk], [breakdownApp.id, breakdownApp]]);
  const server = createAppServer({
    registry,
    storage,
    workflow: { now: () => now },
    getDefinitions: () => ({ apps, errors: [] })
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => server.close(done)));
  const origin = 'http://127.0.0.1:' + server.address().port;

  // Non-currency category breakdown renders percentage instead of duplicate count.
  const breakdownHtml = await (await fetch(origin + '/cat-percent')).text();
  assert.match(breakdownHtml, /ops-cat-nums"><strong>2<\/strong><span>67%<\/span>/);
  assert.match(breakdownHtml, /ops-cat-nums"><strong>1<\/strong><span>33%<\/span>/);
  assert.doesNotMatch(breakdownHtml, /ops-cat-nums"><strong>(\d+)<\/strong><span>\1<\/span>/);

  // Timeline uses arrow character and localized date label instead of raw ISO or "->".
  const onboardingHtml = await (await fetch(origin + '/customer-onboarding')).text();
  const timelineAttr = onboardingHtml.match(/data-sintheto-timeline="([^"]+)"/)?.[1];
  assert.ok(timelineAttr);
  const timelineJson = timelineAttr
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>');
  const timeline = JSON.parse(timelineJson);
  assert.ok(timeline.items.length > 0);
  for (const item of timeline.items) {
    assert.doesNotMatch(item.timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    if (item.description) {
      assert.doesNotMatch(item.description, / -> /);
    }
  }
  assert.doesNotMatch(onboardingHtml, /class="timeline-item-desc">[^<]* -&gt; /);
  assert.ok(timeline.items.some(item => item.description?.includes('\u2192')));

  // Kanban omits empty/dash values.
  assert.doesNotMatch(onboardingHtml, /<span class="kanban-chip">(?:—|-)<\/span>/);
  const kanbanAttr = onboardingHtml.match(/data-sintheto-kanban="([^"]+)"/)?.[1];
  assert.ok(kanbanAttr);
  assert.doesNotMatch(kanbanAttr, /"tags":\[[^\]]*"(?:—|-)"/);

  // Service desk queue deadline does not duplicate "Due: Due in" or "Due: Overdue".
  const queueHtml = await (await fetch(origin + '/service-desk/queue')).text();
  assert.doesNotMatch(queueHtml, /Due:\s*(?:<span[^>]*>)?Due in/);
  assert.doesNotMatch(queueHtml, /Due:\s*<strong[^>]*>Overdue/);
  assert.match(queueHtml, /Due in /);

  // Layout CSS contracts.
  assert.match(appCss, /\.ops-metrics dd:not\(\.ops-metric-action\)\{[^}]*white-space:nowrap/);
  assert.match(appCss, /\.workflow-filter-footer\{/);
  assert.match(appCss, /\.browse-detail-panel \.entity-detail dl\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(commandCss, /@container command-main[\s\S]*\.ops-overview/);
  assert.match(portalCss, /@container portal-main[\s\S]*\.deck-panel,\.tabs-panel,\.text-block,\.form-pattern/);
  assert.match(portalCss, /\.portal-app \.app-panels\{[^}]*align-items:stretch/);

  // Docs Quick tracks uses 2x2 grid on desktop.
  const docsHtml = await (await fetch(origin + docsPath)).text();
  assert.match(docsHtml, /\.docs-tracks\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);

  // Homepage hero URL uses fictional internal host and dark-card footer hover is neutral.
  const homeHtml = index({ apps: new Map([['northline', { id: 'northline', title: 'Northline Spend Desk' }]]), errors: [] });
  assert.match(homeHtml, /northline\.internal\/spend/);
  assert.doesNotMatch(homeHtml, /127\.0\.0\.1:3000\/northline/);
  assert.match(homeHtml, /\.home \.with-blueprint\[data-scheme="dark"\] \.app-customize:hover\{background:#eef2f7\}/);
});

test('Item 2: showBreakdown validates and suppresses duplicate breakdown cards, mobile nav stays single-row, widget headings match card scale', async t => {
  const registry = createBuiltinRegistry();
  assert.throws(() => validate({
    version: 1,
    id: 'bad-breakdown',
    title: 'Bad Breakdown',
    pages: [
      {
        id: 'home',
        title: 'Home',
        blocks: [
          {
            type: 'operations-overview',
            eyebrow: 'OPS',
            heading: 'Overview',
            body: 'Body.',
            source: 'wf',
            showBreakdown: 'no',
            links: [{ page: 'home', label: 'Home' }],
            metrics: [{ label: 'Total' }]
          },
          {
            type: 'workflow',
            id: 'wf',
            heading: 'WF',
            fieldLabel: 'Title',
            initial: 'open',
            states: [{ id: 'open', label: 'Open' }]
          }
        ]
      }
    ]
  }, registry), /showBreakdown must be true or false/);

  const storage = createMemoryStorage();
  const apps = new Map();
  for (const id of ['northline', 'service-desk', 'customer-onboarding', 'hospital-facilities', 'meridian-ops', 'pulse-portal']) {
    const { definition, fixtures } = await loadStarter(id === 'northline' ? 'purchase-approvals' : id);
    const app = validate(definition, registry);
    apps.set(app.id, app);
    for (const { scope, collection, rows } of fixtures) storage.save(scope, app.id, collection, rows);
  }
  const server = createAppServer({ registry, storage, getDefinitions: () => ({ apps, errors: [] }) });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => server.close(done)));
  const origin = 'http://127.0.0.1:' + server.address().port;

  // Demo apps with dedicated charts/decks suppress inline duplicate breakdowns.
  for (const route of ['/service-desk', '/customer-onboarding', '/hospital-facilities', '/meridian-ops', '/pulse-portal']) {
    const html = await (await fetch(origin + route)).text();
    assert.doesNotMatch(html, /<div class="ops-breakdown(?:\s|")/, route + ' should hide redundant inline breakdown');
  }

  // Northline keeps inline breakdown and switches charts to non-redundant supplier and spend-by-status views.
  const northlineHtml = await (await fetch(origin + '/northline')).text();
  assert.match(northlineHtml, /<div class="ops-breakdown(?:\s|")/);
  assert.match(northlineHtml, /Spend by supplier/);
  assert.match(northlineHtml, /Spend by status/);
  assert.doesNotMatch(northlineHtml, /Spend by department/);

  // Pulse Portal moves register-service form from home to services page.
  const pulseHome = await (await fetch(origin + '/pulse-portal')).text();
  assert.doesNotMatch(pulseHome, /Register monitored service/);
  const pulseServices = await (await fetch(origin + '/pulse-portal/services')).text();
  assert.match(pulseServices, /Register monitored service/);

  // Mobile single-row scrollable nav rules across all top-bar shells and normalized widget heading scale.
  assert.match(appCss, /\.pallattu-chart-mount:not\(\[hidden\]\)\{min-height:210px\}/);
  assert.match(appCss, /:is\(\.chart-panel,\.deck-panel,[\s\S]*?>h2[\s\S]*?font-size:1rem/);
  for (const [label, css] of [['masthead', appCss], ['portal', portalCss], ['board', boardCss], ['console', consoleCss], ['command', commandCss]]) {
    assert.match(css, /flex-wrap:nowrap;overflow-x:auto/, label + ' mobile nav should scroll on one row');
  }
});

test('Item 3: unified host chrome across surfaces and Visual Builder IDE layout', async t => {
  const registry = createBuiltinRegistry();
  const storage = createMemoryStorage();
  const { definition, fixtures } = await loadStarter('purchase-approvals');
  const northline = validate(definition, registry);
  for (const { scope, collection, rows } of fixtures) storage.save(scope, northline.id, collection, rows);

  const server = createAppServer({
    registry,
    storage,
    sharedBlueprints: [northline],
    getDefinitions: () => ({ apps: new Map([[northline.id, northline]]), errors: [] }),
    mountStudio: srv => mountShowcaseStudio(srv)
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;

  // Unified sticky 3.75rem host header across every host surface.
  for (const route of ['/', studioPath, builderPath, docsPath, getStartedPath, blueprintsPath + '/northline']) {
    const html = await (await fetch(origin + route)).text();
    assert.match(html, /class="host-bar(?:\s|")/, route + ' should render unified host-bar header');
    assert.match(html, /min-height:3\.75rem/, route + ' should use unified 3.75rem header height');
  }

  // Homepage still omits Open Studio when studioHref is not supplied and preserves runtime-label hook.
  const standaloneHome = index({ apps: new Map(), errors: [] });
  assert.doesNotMatch(standaloneHome, /Open Studio/);
  assert.match(standaloneHome, /<span class="runtime-label"><span><\/span>Local workspace<\/span>/);

  // Visual Builder defaults to Canvas mode, splits global vs canvas controls, locks desktop IDE panes, and avoids duplicate canvas heading.
  const builderHtml = await (await fetch(origin + builderPath)).text();
  assert.match(builderHtml, /id="builder-canvas-region" class="builder-center mode-canvas"/);
  assert.match(builderHtml, /data-view-mode="canvas" aria-pressed="true"/);
  assert.match(builderHtml, /data-view-mode="split" aria-pressed="false"/);
  assert.match(builderHtml, /class="canvas-controls-bar"[\s\S]*id="builder-theme-preset"[\s\S]*id="builder-role-preview"/);
  assert.match(builderHtml, /class="toolbar-more"[\s\S]*id="builder-copy-json"[\s\S]*id="builder-import-btn"/);
  assert.match(builderHtml, /height:calc\(100dvh - 6\.75rem\);min-height:0;overflow:hidden/);
  assert.match(builderHtml, /\.builder-center\{order:-1\}/);
  assert.match(builderScript, /viewMode: 'canvas'/);
  assert.doesNotMatch(builderScript, /blueprint\.title \+ ' \/ ' \+ activePage\.title/);
});

test('Phase 1: overview strip layout, entity card-grid presentation, and distinct shell geometries', async t => {
  const registry = createBuiltinRegistry();

  assert.throws(() => validate({
    version: 1,
    id: 'bad-strip',
    title: 'Bad Strip',
    pages: [{
      id: 'home',
      title: 'Home',
      blocks: [
        { type: 'operations-overview', eyebrow: 'OPS', heading: 'H', body: 'B', source: 'wf', layout: 'banner', links: [{ page: 'home', label: 'Go' }], metrics: [{ label: 'All' }] },
        { type: 'workflow', id: 'wf', heading: 'WF', fieldLabel: 'T', initial: 'open', states: [{ id: 'open', label: 'Open' }] }
      ]
    }]
  }, registry), /layout must be hero or strip/);

  assert.throws(() => validate({
    version: 1,
    id: 'bad-cards',
    title: 'Bad Cards',
    entities: [{ id: 'items', label: 'Items', fields: [{ id: 'name', label: 'Name', type: 'text', required: true }] }],
    blocks: [{ type: 'entity-list', id: 'list', heading: 'Items', entity: 'items', columns: ['name'], presentation: 'cards', editable: true }]
  }, registry), /card lists cannot edit/);

  const app = validate({
    version: 1,
    id: 'variety-check',
    title: 'Variety Check',
    entities: [{
      id: 'courses',
      label: 'Courses',
      fields: [
        { id: 'title', label: 'Course', type: 'text', required: true },
        { id: 'track', label: 'Track', type: 'text', required: true },
        { id: 'level', label: 'Level', type: 'text', required: true }
      ]
    }],
    pages: [{
      id: 'home',
      title: 'Catalog',
      selections: [{ id: 'course', entity: 'courses' }],
      blocks: [
        {
          type: 'operations-overview',
          eyebrow: 'CATALOG',
          heading: 'Open enrollment',
          body: 'Browse active courses.',
          entitySource: 'courses',
          layout: 'strip',
          showBreakdown: false,
          links: [{ page: 'home', label: 'Refresh' }],
          metrics: [{ label: 'Courses' }]
        },
        {
          type: 'browse-detail',
          id: 'course-cards',
          entity: 'courses',
          selection: 'course',
          list: { heading: 'Courses', columns: ['title', 'track', 'level'], presentation: 'cards' },
          detail: { heading: 'Course details', fields: ['title', 'track', 'level'] }
        }
      ]
    }]
  }, registry);

  const storage = createMemoryStorage();
  storage.save('entity', app.id, 'courses', [
    { id: '11111111-1111-4111-8111-111111111111', values: { title: 'Typography Foundations', track: 'Design', level: 'Beginner' } }
  ]);
  const server = createAppServer({ registry, storage, getDefinitions: () => ({ apps: new Map([[app.id, app]]), errors: [] }) });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => server.close(done)));
  const html = await (await fetch('http://127.0.0.1:' + server.address().port + '/variety-check')).text();

  assert.match(html, /class="ops-overview ops-overview-strip"/);
  assert.match(html, /class="entity-card-grid"/);
  assert.match(html, /Typography Foundations/);
  assert.doesNotMatch(html, /class="entity-table entity-adaptive-table"/);

  assert.match(workspaceCss, /\.ops-overview:not\(\.ops-overview-strip\) \.ops-metrics\{gap:1px/);
  assert.match(commandCss, /@media\(min-width:901px\)\{\s*\.command-app\{display:grid;grid-template-columns:15\.5rem/);
  assert.match(editorialCss, /flex-direction:column;align-items:center/);
  assert.match(boardCss, /radial-gradient/);
  assert.match(boardCss, /inline-size:100%;max-width:none/);
  assert.match(consoleCss, /--app-panel-gap:\.75rem/);
});

test('Phase 2: zero-JS category tabs on homepage and Studio, and refreshed demo layouts', async t => {
  const registry = createBuiltinRegistry();
  const storage = createMemoryStorage();
  const apps = new Map();
  for (const id of ['customer-onboarding', 'service-desk', 'church-ministry', 'resource-hub', 'hospital-facilities', 'meridian-ops']) {
    const { definition, fixtures } = await loadStarter(id);
    const app = validate(definition, registry);
    apps.set(app.id, app);
    for (const { scope, collection, rows } of fixtures) storage.save(scope, app.id, collection, rows);
  }
  const server = createAppServer({
    registry,
    storage,
    getDefinitions: () => ({ apps, errors: [] }),
    mountStudio: srv => mountShowcaseStudio(srv)
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;

  // Showcase homepage renders zero-JS category tabs and tags cards.
  const homeHtml = await (await fetch(origin + '/')).text();
  assert.doesNotMatch(homeHtml, /<script\b/);
  assert.match(homeHtml, /id="demo-tab-featured" checked/);
  assert.match(homeHtml, /id="demo-tab-community"/);
  assert.match(homeHtml, /id="demo-tab-education-creative"/);
  assert.match(homeHtml, /id="demo-tab-internal"/);
  assert.match(homeHtml, /id="demo-tab-all"/);
  assert.match(homeHtml, /data-category="community"/);
  assert.match(homeHtml, /data-category="education-creative"/);
  assert.match(homeHtml, /data-category="internal"/);

  // Studio renders category filter tabs on starter cards.
  const studioHtml = await (await fetch(origin + studioPath)).text();
  assert.match(studioHtml, /id="starter-tab-all" checked/);
  assert.match(studioHtml, /id="starter-tab-community"/);
  assert.match(studioHtml, /id="starter-tab-education-creative"/);
  assert.match(studioHtml, /id="starter-tab-internal"/);
  assert.match(studioHtml, /class="starter"[^>]*data-category="community"/);

  // Refreshed demos use compact KPI strip and card-grid catalog.
  for (const route of ['/customer-onboarding', '/service-desk', '/ministry-hub', '/hospital-facilities', '/meridian-ops']) {
    const html = await (await fetch(origin + route)).text();
    assert.match(html, /class="ops-overview ops-overview-strip"/, route + ' should render compact KPI strip');
  }
  const resourceHtml = await (await fetch(origin + '/resource-hub')).text();
  assert.match(resourceHtml, /class="entity-card-grid"/);
});

test('Phase 3: four non-internal showcase demos validate, load sample/blank presets, render signature blocks, and feature 6 diverse apps', async t => {
  const registry = createBuiltinRegistry();
  const storage = createMemoryStorage();
  const apps = new Map();
  const newDemoIds = ['civic-events', 'oakridge-311', 'linden-academy', 'atelier-booking'];

  for (const id of newDemoIds) {
    const sample = await loadStarter(id, Date.now(), { preset: 'sample' });
    const blank = await loadStarter(id, Date.now(), { preset: 'blank' });
    const app = validate(sample.definition, registry);
    assert.ok(sample.fixtures.some(c => c.rows.length > 0), id + ' sample preset should have records');
    assert.ok(blank.fixtures.every(c => c.rows.length === 0), id + ' blank preset should be empty');
    apps.set(app.id, app);
    for (const { scope, collection, rows } of sample.fixtures) storage.save(scope, app.id, collection, rows);
  }

  const catalog = await loadStarterCatalog();
  const featured = catalog.filter(entry => entry.featured);
  assert.equal(featured.length, 6);
  assert.deepEqual(
    new Set(featured.map(entry => entry.category)),
    new Set(['community', 'education-creative', 'internal'])
  );

  const server = createAppServer({ registry, storage, getDefinitions: () => ({ apps, errors: [] }) });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = async route => {
    const res = await fetch(origin + route);
    assert.equal(res.status, 200, route + ' should return 200');
    return res.text();
  };

  // Civic Arts & Events Portal (portal shell)
  const civicHome = await get('/civic-events');
  assert.match(civicHome, /portal-app/);
  assert.match(civicHome, /ops-overview-strip/);
  assert.match(civicHome, /entity-card-grid/);
  assert.match(civicHome, /calendar-view/);
  assert.match(await get('/civic-events/venues'), /schedule-view/);
  assert.match(await get('/civic-events/guide'), /accordion-panel/);

  // Oakridge 311 Civic Desk (console shell)
  const civic311Home = await get('/oakridge-311');
  assert.match(civic311Home, /console-app/);
  assert.match(civic311Home, /ops-overview-strip/);
  assert.match(await get('/oakridge-311/tracker'), /query-builder-panel/);
  assert.match(await get('/oakridge-311/districts'), /tree-view/);
  const standardsHtml = await get('/oakridge-311/standards');
  assert.match(standardsHtml, /split-pane-panel/);
  assert.match(standardsHtml, /dialog-panel/);

  // Linden Learning Academy (editorial shell)
  const lindenHome = await get('/linden-academy');
  assert.match(lindenHome, /editorial-app/);
  assert.match(lindenHome, /entity-card-grid/);
  const roadmapHtml = await get('/linden-academy/roadmap');
  assert.match(roadmapHtml, /stepper-panel/);
  assert.match(roadmapHtml, /tabs-panel/);
  assert.match(await get('/linden-academy/sessions'), /calendar-view/);
  assert.match(await get('/linden-academy/handbook'), /accordion-panel/);

  // Atelier Studio & Gear (workspace shell + derived availability + computed pricing)
  const atelierHome = await get('/atelier-booking');
  assert.match(atelierHome, /workspace-app/);
  assert.match(atelierHome, /ops-overview-strip/);
  assert.match(atelierHome, /entity-card-grid/);
  assert.match(atelierHome, /schedule-view/);
  assert.match(atelierHome, /Checked out/);
  assert.match(atelierHome, /Available/);
  assert.match(await get('/atelier-booking/specs'), /browse-detail-pattern/);
  assert.match(await get('/atelier-booking/inventory'), /data-ingest-panel/);
  const bookingsEntity = apps.get('atelier-booking').entities.find(entity => entity.id === 'bookings');
  assert.ok(bookingsEntity.computed.some(field => field.id === 'estimated-total' && field.op === 'multiply'));
});

test('De-nesting overhaul: single-layer surfaces, collapsed headings, full-width browse-detail, and cleaner shells', () => {
  assert.match(appCss, /\.app-panels>section,/);
  assert.doesNotMatch(appCss, /\.app-panels section\{/);
  assert.match(appCss, /\.app-panels>section:is\(\.kanban-board,\.calendar-view,\.schedule-view/);
  assert.match(appCss, /\.app-panels>section:has\(>\.entity-card-grid,>\.entity-table,>\.workflow-rows,>\.workflow-register-table\)/);
  assert.match(appCss, /\.ops-overview-strip\{[^}]*border:0;border-bottom:1px solid var\(--sin-border\)/);
  assert.match(appCss, /\.browse-detail-pattern\[data-selection-active="false"\]>\.browse-detail-panel\{display:none\}/);
  assert.match(appCss, /\.app-body main:has\(>\.app-panels>:first-child:is\(\.ops-overview,\.content-pattern\)\) \.app-page-heading h1/);
  assert.doesNotMatch(portalCss, /border-block-start:2px solid var\(--sin-accent\)/);
  assert.doesNotMatch(consoleCss, /border-inline-start:3px solid var\(--sin-border\)/);
});
