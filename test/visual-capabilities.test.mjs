import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import flagshipThemes from '../examples/flagship-themes.json' with { type: 'json' };
import { buildDemoSite } from '../scripts/build-demo.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { registerChartWithModule } from '../src/capabilities/pallattu-chart.mjs';
import { validate } from '../src/definition.mjs';
import {
  enablePallattuShowcasePacks,
  registerIngestWithModule,
  registerQueryWithModule,
  registerScheduleWithModule,
  registerUiWithModule
} from '../src/packs/pallattu-enhancements.mjs';
import { createMemoryStorage } from '../src/preview.mjs';
import { createAppServer } from '../src/server.mjs';
import { loadStarter, showcaseStarters } from '../src/starter-templates.mjs';

test('board, console, and command presentation shells validate and render distinct chrome', async t => {
  const registry = createBuiltinRegistry();
  const shells = [
    ['board', 'board-app', 'board-bar'],
    ['console', 'console-app', 'console-bar'],
    ['command', 'command-app', 'command-bar']
  ];
  const apps = new Map();
  for (const [shell] of shells) {
    const def = validate({
      version: 1,
      id: 'shell-' + shell,
      title: 'Shell ' + shell,
      presentation: shell,
      pages: [
        { id: 'home', title: 'Home', blocks: [{ type: 'text', heading: 'Overview', body: 'Hello ' + shell }] },
        { id: 'queue', title: 'Queue', blocks: [{ type: 'text', heading: 'Queue', body: 'Active items' }] }
      ]
    }, registry);
    apps.set(def.id, def);
  }
  const server = createAppServer({ registry, storage: createMemoryStorage(), getDefinitions: () => ({ apps, errors: [] }) });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => server.close(done)));
  const origin = 'http://127.0.0.1:' + server.address().port;

  for (const [shell, bodyClass, headerClass] of shells) {
    const html = await (await fetch(origin + '/shell-' + shell)).text();
    assert.match(html, new RegExp('class="app-body ' + bodyClass + '"'));
    assert.match(html, new RegExp('<header class="' + headerClass + '">'));
  }

  for (const [themeLabel, themeSpec] of [['midnight', 'midnight'], ['pulse-portal', flagshipThemes['pulse-portal']]]) {
    const darkServer = createAppServer({
      registry,
      storage: createMemoryStorage(),
      theme: themeSpec,
      getDefinitions: () => ({ apps, errors: [] })
    });
    await once(darkServer.listen(0, '127.0.0.1'), 'listening');
    t.after(() => new Promise(done => darkServer.close(done)));
    const darkOrigin = 'http://127.0.0.1:' + darkServer.address().port;
    const consoleHtml = await (await fetch(darkOrigin + '/shell-console')).text();
    assert.match(consoleHtml, /data-scheme="dark"/, themeLabel + ' console scheme');
    assert.match(consoleHtml, /\.console-app\[data-scheme="dark"\] \.console-bar\{background:var\(--sin-navigation-surface,var\(--sin-surface\)\);color:var\(--sin-text\)\}/);
    assert.match(consoleHtml, /\.console-app\[data-scheme="dark"\] \.console-bar \.app-nav a\[aria-current="page"\]\{background:var\(--sin-accent\);color:var\(--sin-on-accent\)\}/);
    const commandHtml = await (await fetch(darkOrigin + '/shell-command')).text();
    assert.match(commandHtml, /data-scheme="dark"/, themeLabel + ' command scheme');
    assert.match(commandHtml, /\.command-app\[data-scheme="dark"\] \.command-bar\{background:linear-gradient\(90deg,var\(--sin-navigation-surface,var\(--sin-surface\)\)/);
    assert.match(commandHtml, /\.command-app\[data-scheme="dark"\] \.command-bar \.app-nav a\[aria-current="page"\]\{background:var\(--sin-accent-surface\);color:var\(--sin-accent-text\)/);
  }
});

test('visual capabilities validate links, reject invalid bindings, and render zero-dependency SSR fallbacks', async t => {
  const registry = createBuiltinRegistry();
  const storage = createMemoryStorage();
  const app = validate({
    version: 1,
    id: 'visual-lab',
    title: 'Visual Lab',
    presentation: 'board',
    entities: [
      {
        id: 'depots',
        label: 'Depots',
        fields: [{ id: 'name', label: 'Depot', type: 'text', required: true }]
      },
      {
        id: 'jobs',
        label: 'Jobs',
        fields: [
          { id: 'name', label: 'Job', type: 'text', required: true },
          { id: 'depot', label: 'Depot', type: 'reference', target: 'depots', required: true },
          { id: 'date', label: 'Date', type: 'date', required: true },
          { id: 'start', label: 'Start', type: 'time', required: true },
          { id: 'hours', label: 'Hours', type: 'number', required: true }
        ]
      }
    ],
    pages: [
      {
        id: 'home',
        title: 'Board',
        blocks: [
          {
            type: 'kanban-board',
            heading: 'Work board',
            source: 'tasks',
            columns: ['queued', 'active', 'done'],
            fields: ['team', 'cost'],
            detailPage: 'task-detail',
            queuePage: 'queue'
          },
          {
            type: 'schedule-view',
            heading: 'Job timeline',
            entity: 'jobs',
            titleField: 'name',
            dateField: 'date',
            startField: 'start',
            durationField: 'hours',
            resourceField: 'depot',
            zoom: 'day',
            showCriticalPath: true
          },
          {
            type: 'calendar-view',
            heading: 'Job calendar',
            entity: 'jobs',
            titleField: 'name',
            dateField: 'date',
            startField: 'start',
            durationField: 'hours',
            locationField: 'depot',
            view: 'month'
          },
          {
            type: 'timeline-view',
            heading: 'Task activity',
            source: 'tasks',
            fields: ['team', 'cost'],
            detailPage: 'task-detail',
            groupByDate: true
          },
          {
            type: 'chart-panel',
            heading: 'Cost by team',
            source: 'tasks',
            groupBy: 'team',
            sum: 'cost',
            currency: 'USD',
            kind: 'horizontalBar'
          },
          {
            type: 'deck-panel',
            id: 'ops-deck',
            heading: 'Operations deck',
            widgets: [
              { id: 'w-donut', type: 'chart', title: 'Status donut', source: 'tasks', kind: 'donut' },
              { id: 'w-kpi', type: 'kpi', title: 'Total spend', source: 'tasks', sum: 'cost', currency: 'USD' },
              { id: 'w-table', type: 'table', title: 'Summary table', source: 'tasks' }
            ]
          },
          {
            type: 'query-builder',
            id: 'task-query',
            heading: 'Filter tasks',
            source: 'tasks',
            columns: ['team', 'cost'],
            detailPage: 'task-detail'
          },
          {
            type: 'data-ingest',
            id: 'job-ingest',
            heading: 'Import jobs',
            entity: 'jobs',
            sampleCsv: 'name,depot,date,start,hours\nValve check,North Depot,2026-12-20,09:00,3'
          },
          {
            type: 'tabs-panel',
            heading: 'Guidance tabs',
            activeId: 'ops',
            items: [
              { id: 'ops', label: 'Operations', badge: 'Live', content: 'Standard dispatch procedures.' },
              { id: 'safety', label: 'Safety', content: 'Verify lockout tags before servicing.' }
            ]
          },
          {
            type: 'accordion-panel',
            heading: 'Operator FAQs',
            showToggleAll: true,
            items: [
              { id: 'faq-one', summary: 'When do jobs escalate?', content: 'Unassigned jobs escalate four hours before start.', open: true }
            ]
          },
          {
            type: 'stepper-panel',
            heading: 'Shift readiness',
            activeId: 'assign',
            steps: [
              { id: 'log', label: 'Log job', status: 'completed', page: 'home' },
              { id: 'assign', label: 'Assign depot', status: 'current', page: 'queue' }
            ]
          },
          {
            type: 'tree-view',
            heading: 'Jobs by depot',
            entity: 'jobs',
            labelField: 'name',
            groupBy: 'depot',
            badgeField: 'date',
            expandedByDefault: true
          },
          {
            type: 'command-palette',
            heading: 'Quick jump',
            triggerLabel: 'Jump (Cmd+K)',
            includePages: true,
            items: [
              { id: 'open-queue', label: 'Open task queue', page: 'queue', shortcut: 'G Q' }
            ]
          },
          {
            type: 'dialog-panel',
            heading: 'Safety protocol',
            triggerLabel: 'Open protocol',
            title: 'Lockout protocol',
            body: 'Verify unit lockout before starting maintenance.',
            variant: 'drawer-end',
            primaryAction: { label: 'Open queue', page: 'queue' }
          },
          {
            type: 'action-menu',
            heading: 'Quick actions',
            triggerLabel: 'Actions',
            items: [
              { id: 'go-home', label: 'Overview', page: 'home', shortcut: 'G H' },
              { id: 'go-queue', label: 'Queue', page: 'queue', shortcut: 'G Q' }
            ]
          },
          {
            type: 'split-pane',
            id: 'ops-split',
            heading: 'Review tiers',
            orientation: 'horizontal',
            initialRatio: 0.5,
            primaryTitle: 'Routine',
            primaryText: 'Completed within 48 hours.',
            secondaryTitle: 'Urgent',
            secondaryText: 'Escalated after 12 hours.'
          }
        ]
      },
      {
        id: 'queue',
        title: 'Queue',
        blocks: [
          {
            type: 'workflow',
            id: 'tasks',
            heading: 'Tasks',
            fieldLabel: 'Task',
            initial: 'queued',
            detailPage: 'task-detail',
            textFields: [{ id: 'team', label: 'Team', choices: ['Ops', 'Field'] }],
            numberFields: [{ id: 'cost', label: 'Cost' }],
            states: [
              { id: 'queued', label: 'Queued', next: ['active'] },
              { id: 'active', label: 'Active', next: ['done'] },
              { id: 'done', label: 'Done' }
            ]
          },
          {
            type: 'records',
            heading: 'Task register',
            source: 'tasks',
            detailPage: 'task-detail',
            columns: ['team', 'cost']
          }
        ]
      },
      {
        id: 'task-detail',
        title: 'Task',
        recordSource: 'tasks',
        blocks: [{ type: 'record', heading: 'Detail', columns: ['team', 'cost'] }]
      }
    ]
  }, registry);

  storage.save('entity', app.id, 'depots', [{ id: 'dep-1', values: { name: 'North Depot' } }]);
  storage.save('entity', app.id, 'jobs', [
    { id: 'job-1', values: { name: 'Inspect pump', depot: 'dep-1', date: '2026-12-19', start: '08:30', hours: 4 } }
  ]);
  storage.save('workflow', app.id, 'tasks', [
    { id: 'tsk-1', text: 'Replace seal', state: 'active', values: { team: 'Field', cost: 450 } }
  ]);

  const apps = new Map([[app.id, app]]);
  const server = createAppServer({ registry, storage, getDefinitions: () => ({ apps, errors: [] }) });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => server.close(done)));
  const origin = 'http://127.0.0.1:' + server.address().port;

  const html = await (await fetch(origin + '/visual-lab')).text();
  assert.match(html, /class="kanban-board"/);
  assert.match(html, /data-sintheto-kanban="/);
  assert.match(html, /data-kanban-fallback/);
  assert.match(html, /Replace seal/);
  assert.match(html, /class="schedule-view"/);
  assert.match(html, /class="calendar-view"/);
  assert.match(html, /data-sintheto-calendar="/);
  assert.match(html, /data-calendar-fallback/);
  assert.match(html, /class="timeline-view"/);
  assert.match(html, /data-sintheto-timeline="/);
  assert.match(html, /data-timeline-fallback/);
  assert.match(html, /Inspect pump/);
  assert.match(html, /North Depot/);
  assert.match(html, /class="chart-panel"/);
  assert.match(html, /class="sin-chart-svg"/);
  assert.match(html, /class="deck-panel"/);
  assert.match(html, /\$450\.00/);
  assert.match(html, /class="query-builder-panel"/);
  assert.match(html, /class="data-ingest-panel"/);
  assert.match(html, /Valve check,North Depot/);
  assert.match(html, /class="tabs-panel"/);
  assert.match(html, /data-sintheto-tabs="/);
  assert.match(html, /data-tabs-fallback/);
  assert.match(html, /class="accordion-panel"/);
  assert.match(html, /data-sintheto-accordion="/);
  assert.match(html, /data-accordion-fallback/);
  assert.match(html, /class="stepper-panel"/);
  assert.match(html, /data-sintheto-stepper="/);
  assert.match(html, /data-stepper-fallback/);
  assert.match(html, /class="tree-view"/);
  assert.match(html, /data-sintheto-tree="/);
  assert.match(html, /data-tree-fallback/);
  assert.match(html, /class="command-palette-panel"/);
  assert.match(html, /data-sintheto-command="/);
  assert.match(html, /data-command-fallback/);
  assert.match(html, /--pd-accent:var\(--sin-accent\)/);
  assert.match(html, /class="dialog-panel"/);
  assert.match(html, /data-sintheto-dialog="/);
  assert.match(html, /data-dialog-fallback/);
  assert.match(html, /class="action-menu-panel"/);
  assert.match(html, /data-sintheto-menu="/);
  assert.match(html, /data-menu-fallback/);
  assert.match(html, /class="split-pane-panel"/);
  assert.match(html, /data-sintheto-split="/);
  assert.match(html, /data-split-fallback/);

  const queueHtml = await (await fetch(origin + '/visual-lab/queue')).text();
  assert.match(queueHtml, /data-sintheto-register-table="/);

  assert.throws(() => validate({
    version: 1,
    id: 'bad-schedule',
    title: 'Bad schedule',
    entities: [{ id: 'items', label: 'Items', fields: [{ id: 'name', label: 'Name', type: 'text' }] }],
    blocks: [{ type: 'schedule-view', heading: 'Bad', entity: 'items', titleField: 'name', dateField: 'name' }]
  }, registry), /dateField must refer to a date field/);

  assert.throws(() => validate({
    version: 1,
    id: 'bad-kanban',
    title: 'Bad kanban',
    blocks: [{ type: 'kanban-board', heading: 'Board', source: 'missing' }]
  }, registry), /source must refer to a workflow/);

  assert.throws(() => validate({
    version: 1,
    id: 'bad-calendar',
    title: 'Bad calendar',
    entities: [{ id: 'items', label: 'Items', fields: [{ id: 'name', label: 'Name', type: 'text' }] }],
    blocks: [{ type: 'calendar-view', heading: 'Bad', entity: 'items', titleField: 'name', dateField: 'name' }]
  }, registry), /dateField must refer to a date field/);

  assert.throws(() => validate({
    version: 1,
    id: 'bad-timeline',
    title: 'Bad timeline',
    entities: [{ id: 'items', label: 'Items', fields: [{ id: 'name', label: 'Name', type: 'text' }] }],
    blocks: [{ type: 'timeline-view', heading: 'Bad', entitySource: 'items', dateField: 'name' }]
  }, registry), /dateField must refer to a date field/);

  assert.throws(() => validate({
    version: 1,
    id: 'bad-tabs-dup',
    title: 'Bad tabs',
    blocks: [{ type: 'tabs-panel', items: [{ id: 'one', label: 'One', content: 'A' }, { id: 'one', label: 'Two', content: 'B' }] }]
  }, registry), /duplicate tab id/);

  assert.throws(() => validate({
    version: 1,
    id: 'bad-tabs-active',
    title: 'Bad tabs active',
    blocks: [{ type: 'tabs-panel', activeId: 'missing', items: [{ id: 'one', label: 'One', content: 'A' }] }]
  }, registry), /activeId: must match a declared tab id/);

  assert.throws(() => validate({
    version: 1,
    id: 'bad-stepper-page',
    title: 'Bad stepper',
    blocks: [{ type: 'stepper-panel', steps: [{ id: 'one', label: 'Step', page: 'missing' }] }]
  }, registry), /must point to a regular app page/);

  assert.throws(() => validate({
    version: 1,
    id: 'bad-command-page',
    title: 'Bad command',
    blocks: [{ type: 'command-palette', items: [{ id: 'go', label: 'Go', page: 'missing' }] }]
  }, registry), /must point to a regular app page/);

  assert.throws(() => validate({
    version: 1,
    id: 'bad-tree-groupby',
    title: 'Bad tree',
    entities: [{ id: 'items', label: 'Items', fields: [{ id: 'name', label: 'Name', type: 'text' }] }],
    blocks: [{ type: 'tree-view', heading: 'Tree', entity: 'items', labelField: 'name', groupBy: 'missing' }]
  }, registry), /groupBy must refer to a declared field/);

  assert.throws(() => validate({
    version: 1,
    id: 'bad-dialog-page',
    title: 'Bad dialog',
    blocks: [{ type: 'dialog-panel', triggerLabel: 'Open', title: 'Help', body: 'Notes', primaryAction: { label: 'Go', page: 'missing' } }]
  }, registry), /primaryAction\.page: must point to a regular app page/);

  assert.throws(() => validate({
    version: 1,
    id: 'bad-menu-page',
    title: 'Bad menu',
    blocks: [{ type: 'action-menu', triggerLabel: 'Actions', items: [{ id: 'go', label: 'Go', page: 'missing' }] }]
  }, registry), /must point to a regular app page/);

  assert.throws(() => validate({
    version: 1,
    id: 'bad-split-ratio',
    title: 'Bad split',
    blocks: [{ type: 'split-pane', id: 'split', initialRatio: 0.95, primaryTitle: 'A', primaryText: '1', secondaryTitle: 'B', secondaryText: '2' }]
  }, registry), /initialRatio: must be between 0.2 and 0.8/);
});

test('Pallattu 1.5.0 and 1.6.0 enhancement modules register local scripts and pass module syntax checks', async t => {
  const registry = createBuiltinRegistry();
  const uiStub = 'globalThis.PallattuUi={PallattuKanban:class{},PallattuCalendar:class{},PallattuTimeline:class{},PallattuTabs:class{},PallattuAccordion:class{},PallattuStepper:class{},PallattuTree:class{},PallattuCommand:class{},PallattuDialog:class{},PallattuMenu:class{},PallattuSplitPane:class{},PallattuDatePicker:class{},PallattuCombobox:class{},PallattuToastRegion:class{}};';
  const assets = new Map([
    ...registerChartWithModule(registry, 'globalThis.PallattuCharts={PallattuChart:class{}};', { version: '1.6.0' }),
    ...registerScheduleWithModule(registry, 'export class PallattuSchedule {}', { version: '1.6.0' }),
    ...registerQueryWithModule(registry, 'export class PallattuQuery {}', { version: '1.6.0' }),
    ...registerIngestWithModule(registry, 'export class PallattuIngest {}', { version: '1.6.0' }),
    ...registerUiWithModule(registry, uiStub, { version: '1.6.0' })
  ]);

  assert.match(assets.get('/__sintheto/pallattu-chart-client.mjs'), /globalThis\.PallattuCharts/);
  assert.match(assets.get('/__sintheto/pallattu-ui-client.mjs'), /globalThis\.PallattuUi/);
  assert.match(assets.get('/__sintheto/pallattu-ui-client.mjs'), /PallattuDatePicker/);
  assert.match(assets.get('/__sintheto/pallattu-ui-client.mjs'), /PallattuCombobox/);
  assert.match(assets.get('/__sintheto/pallattu-ui-client.mjs'), /PallattuToastRegion/);
  const uiCapabilities = ['kanban-board', 'calendar-view', 'timeline-view', 'tabs-panel', 'accordion-panel', 'stepper-panel', 'tree-view', 'command-palette', 'dialog-panel', 'action-menu', 'split-pane', 'entity-form', 'form', 'workflow-intake', 'workflow'];
  for (const capability of uiCapabilities) {
    assert.ok(registry.get(capability).scripts.includes('/__sintheto/pallattu-ui-client.mjs'), 'Missing UI script on ' + capability);
  }
  for (const [path, body] of assets) {
    if (path.endsWith('-client.mjs')) {
      execFileSync(process.execPath, ['--check', '--input-type=module'], { input: body });
      assert.doesNotMatch(body, /\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/);
    }
  }

  const autoRegistry = createBuiltinRegistry();
  const autoAssets = enablePallattuShowcasePacks(autoRegistry);
  if (autoAssets.size > 0) {
    for (const [path, body] of autoAssets) {
      if (path.endsWith('-client.mjs')) {
        execFileSync(process.execPath, ['--check', '--input-type=module'], { input: Buffer.isBuffer(body) ? body.toString('utf8') : body });
        assert.doesNotMatch(String(body), /\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/);
      }
    }
    assert.ok(autoRegistry.get('schedule-view').scripts.includes('/__sintheto/pallattu-schedule-client.mjs'));
    assert.ok(autoRegistry.get('query-builder').scripts.includes('/__sintheto/pallattu-query-client.mjs'));
    assert.ok(autoRegistry.get('data-ingest').scripts.includes('/__sintheto/pallattu-ingest-client.mjs'));
    for (const capability of uiCapabilities) {
      assert.ok(autoRegistry.get(capability).scripts.includes('/__sintheto/pallattu-ui-client.mjs'), 'Missing auto UI script on ' + capability);
    }
  }

  const noneRegistry = createBuiltinRegistry();
  const noneAssets = enablePallattuShowcasePacks(noneRegistry, { searchDirs: ['/nonexistent-pallattu-dir'] });
  assert.ok(noneAssets instanceof Map);
  t.assert.ok(true);
});

test('all 8 showcase apps expose distinct layout shells and visual capabilities', async t => {
  const registry = createBuiltinRegistry();
  const storage = createMemoryStorage();
  const apps = new Map();
  for (const key of showcaseStarters.values()) {
    const { definition, fixtures } = await loadStarter(key);
    const app = validate(definition, registry);
    apps.set(app.id, app);
    for (const { scope, collection, rows } of fixtures) storage.save(scope, app.id, collection, rows);
  }
  const server = createAppServer({
    registry,
    storage,
    appThemes: flagshipThemes,
    getDefinitions: () => ({ apps, errors: [] })
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => server.close(done)));
  const origin = 'http://127.0.0.1:' + server.address().port;

  const expectedShells = [
    ['/northline', 'workspace-app', /class="chart-panel"/],
    ['/hospital-facilities', 'workspace-app', /class="chart-panel"/],
    ['/service-desk', 'console-app', /class="chart-panel"/],
    ['/customer-onboarding', 'board-app', /class="kanban-board"/],
    ['/meridian-ops', 'command-app', /class="deck-panel"/],
    ['/pulse-portal', 'portal-app', /class="deck-panel"/],
    ['/ministry-hub', 'portal-app', /class="schedule-view"/],
    ['/resource-hub', 'editorial-app', /class="content-pattern"/]
  ];
  for (const [route, shellClass, pattern] of expectedShells) {
    const html = await (await fetch(origin + route)).text();
    assert.match(html, new RegExp('class="app-body ' + shellClass + '"'), route + ' shell');
    assert.match(html, pattern, route + ' capability');
  }

  assert.match(await (await fetch(origin + '/customer-onboarding')).text(), /class="timeline-view"/);
  assert.match(await (await fetch(origin + '/ministry-hub')).text(), /class="calendar-view"/);
  assert.match(await (await fetch(origin + '/hospital-facilities/inventory')).text(), /class="data-ingest-panel"/);
  assert.match(await (await fetch(origin + '/service-desk/register')).text(), /class="query-builder-panel"/);
  assert.match(await (await fetch(origin + '/meridian-ops/schedule')).text(), /class="schedule-view"/);
  assert.match(await (await fetch(origin + '/meridian-ops/schedule')).text(), /class="data-ingest-panel"/);
  assert.match(await (await fetch(origin + '/northline')).text(), /class="split-pane-panel"/);
  assert.match(await (await fetch(origin + '/northline/intake')).text(), /<select id="field-spend\.team" name="team"/);
  assert.match(await (await fetch(origin + '/ministry-hub/plan')).text(), /<input type="date" name="date"/);
  assert.match(await (await fetch(origin + '/ministry-hub/plan')).text(), /<select name="service"/);
  assert.match(await (await fetch(origin + '/hospital-facilities')).text(), /class="dialog-panel"/);
  assert.match(await (await fetch(origin + '/service-desk')).text(), /class="action-menu-panel"/);
  assert.match(await (await fetch(origin + '/pulse-portal')).text(), /class="tabs-panel"/);
  assert.match(await (await fetch(origin + '/pulse-portal/services')).text(), /class="query-builder-panel"/);
  assert.match(await (await fetch(origin + '/pulse-portal/services')).text(), /class="tree-view"/);
  assert.match(await (await fetch(origin + '/meridian-ops')).text(), /class="command-palette-panel"/);
  assert.match(await (await fetch(origin + '/resource-hub/first-week')).text(), /class="stepper-panel"/);
  assert.match(await (await fetch(origin + '/resource-hub/agreements')).text(), /class="accordion-panel"/);
  assert.match(await (await fetch(origin + '/resource-hub/search')).text(), /class="query-builder-panel"/);
});

test('buildDemoSite succeeds cleanly both with and without optional Pallattu packages', async t => {
  const prev = process.env.SINTHETO_PALLATTU_DIR;
  const outDir = await mkdtemp(join(tmpdir(), 'sintheto-demo-no-packs-'));
  t.after(async () => {
    if (prev === undefined) delete process.env.SINTHETO_PALLATTU_DIR;
    else process.env.SINTHETO_PALLATTU_DIR = prev;
    await rm(outDir, { recursive: true, force: true });
  });
  process.env.SINTHETO_PALLATTU_DIR = '/nonexistent-pallattu-dir';
  const summary = await buildDemoSite(outDir);
  assert.equal(summary.apps.length, 12);
});

test('SIN-313: kanban board honors detailPage override, workflow without detailPage, and queue fallback in native and enhanced views', async t => {
  const registry = createBuiltinRegistry();
  const storage = createMemoryStorage();

  const app = validate({
    version: 1,
    id: 'kanban-links',
    title: 'Kanban Links',
    pages: [
      {
        id: 'home',
        title: 'Override board',
        blocks: [
          {
            type: 'kanban-board',
            heading: 'Board with override',
            source: 'wf-with-detail',
            detailPage: 'board-detail',
            queuePage: 'queue-a'
          },
          {
            type: 'kanban-board',
            heading: 'Board inheriting workflow detail',
            source: 'wf-with-detail',
            queuePage: 'queue-a'
          },
          {
            type: 'kanban-board',
            heading: 'Board supplying detail where workflow omits it',
            source: 'wf-without-detail',
            detailPage: 'b-detail',
            queuePage: 'queue-b'
          },
          {
            type: 'kanban-board',
            heading: 'Board falling back to queue',
            source: 'wf-without-detail',
            queuePage: 'queue-b'
          }
        ]
      },
      {
        id: 'queue-a',
        title: 'Queue A',
        blocks: [
          {
            type: 'workflow',
            id: 'wf-with-detail',
            heading: 'Workflow A',
            fieldLabel: 'Item',
            initial: 'open',
            detailPage: 'default-detail',
            states: [{ id: 'open', label: 'Open', next: [] }]
          }
        ]
      },
      {
        id: 'default-detail',
        title: 'Default Detail',
        recordSource: 'wf-with-detail',
        blocks: [{ type: 'record', heading: 'Default details' }]
      },
      {
        id: 'board-detail',
        title: 'Board Detail',
        recordSource: 'wf-with-detail',
        blocks: [{ type: 'record', heading: 'Board override details' }]
      },
      {
        id: 'queue-b',
        title: 'Queue B',
        blocks: [
          {
            type: 'workflow',
            id: 'wf-without-detail',
            heading: 'Workflow B',
            fieldLabel: 'Item',
            initial: 'open',
            states: [{ id: 'open', label: 'Open', next: [] }]
          }
        ]
      },
      {
        id: 'b-detail',
        title: 'Workflow B Detail',
        recordSource: 'wf-without-detail',
        blocks: [{ type: 'record', heading: 'Workflow B details' }]
      }
    ]
  }, registry);

  const rowA = '11111111-1111-4111-8111-111111111111';
  const rowB = '22222222-2222-4222-8222-222222222222';
  storage.save('workflow', 'kanban-links', 'wf-with-detail', [
    { id: rowA, text: 'Alpha Card', state: 'open', values: {} }
  ]);
  storage.save('workflow', 'kanban-links', 'wf-without-detail', [
    { id: rowB, text: 'Beta Card', state: 'open', values: {} }
  ]);

  const server = createAppServer({
    registry,
    storage,
    getDefinitions: () => ({ apps: new Map([[app.id, app]]), errors: [] })
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => server.close(done)));
  const origin = 'http://127.0.0.1:' + server.address().port;

  const html = await (await fetch(origin + '/kanban-links')).text();
  const sections = html.split('<section class="kanban-board"').slice(1).map(chunk => '<section class="kanban-board"' + chunk);
  assert.equal(sections.length, 4);

  function extractBoard(sectionHtml) {
    const payloadMatch = /data-sintheto-kanban="([^"]+)"/.exec(sectionHtml);
    assert.ok(payloadMatch);
    const decoded = payloadMatch[1]
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>');
    const payload = JSON.parse(decoded);
    const anchorMatch = /<a class="kanban-card-title" data-ui-href-id="([^"]+)" href="([^"]+)">/.exec(sectionHtml);
    assert.ok(anchorMatch);
    return {
      payload,
      nativeId: anchorMatch[1],
      nativeHref: anchorMatch[2]
    };
  }

  const [overrideBoard, inheritedBoard, suppliedBoard, queueFallbackBoard] = sections.map(extractBoard);

  // 1. Board detailPage overrides workflow.detailPage in both native and enhanced payloads.
  assert.equal(overrideBoard.nativeId, rowA);
  assert.equal(overrideBoard.nativeHref, '/kanban-links/board-detail/' + rowA);
  assert.equal(overrideBoard.payload.cards[0].id, rowA);
  assert.equal(overrideBoard.payload.cards[0].href, '/kanban-links/board-detail/' + rowA);

  // 2. Board without detailPage still inherits workflow.detailPage.
  assert.equal(inheritedBoard.nativeHref, '/kanban-links/default-detail/' + rowA);
  assert.equal(inheritedBoard.payload.cards[0].href, '/kanban-links/default-detail/' + rowA);

  // 3. Workflow without detailPage uses board.detailPage when configured.
  assert.equal(suppliedBoard.nativeId, rowB);
  assert.equal(suppliedBoard.nativeHref, '/kanban-links/b-detail/' + rowB);
  assert.equal(suppliedBoard.payload.cards[0].id, rowB);
  assert.equal(suppliedBoard.payload.cards[0].href, '/kanban-links/b-detail/' + rowB);

  // 4. Neither workflow nor board sets detailPage -> falls back to queuePage anchor.
  const expectedQueueHref = '/kanban-links/queue-b#workflow-wf-without-detail.' + rowB;
  assert.equal(queueFallbackBoard.nativeHref, expectedQueueHref);
  assert.equal(queueFallbackBoard.payload.cards[0].href, expectedQueueHref);

  // Verify the overridden detail destination serves 200 OK.
  const detailRes = await fetch(origin + overrideBoard.nativeHref);
  assert.equal(detailRes.status, 200);
  assert.match(await detailRes.text(), /Board override details/);
});

test('SIN-809: Pallattu packs check passes syntax, resolves associated labels on workflow forms, and preserves enhanced/fallback parity', async t => {
  execFileSync(process.execPath, ['--check', 'scripts/check-pallattu-packs-browser.mjs'], { encoding: 'utf8' });

  const seededDepartments = [
    { id: 'dept-ops', createdAt: '2026-01-01T00:00:00.000Z', values: { name: 'Operations' } },
    { id: 'dept-tech', createdAt: '2026-01-01T00:00:00.000Z', values: { name: 'Technology' } }
  ];
  const blueprint = {
    version: 1,
    id: 'pack-parity',
    title: 'Pallattu Pack Parity',
    entities: [
      { id: 'departments', label: 'Department', fields: [{ id: 'name', label: 'Department name', type: 'text', required: true }] },
      {
        id: 'work-items',
        label: 'Work item',
        fields: [
          { id: 'title', label: 'Title', type: 'text', required: true },
          { id: 'due', label: 'Due date', type: 'date', required: true },
          { id: 'department', label: 'Department', type: 'reference', target: 'departments', required: true },
          { id: 'amount', label: 'Budget (USD)', type: 'number', currency: 'USD', required: true }
        ]
      }
    ],
    pages: [
      {
        id: 'home',
        title: 'Work intake',
        selections: [{ id: 'selected-item', entity: 'work-items' }],
        blocks: [
          { type: 'entity-form', id: 'create-item', heading: 'Log work item', entity: 'work-items' },
          { type: 'entity-list', id: 'work-list', heading: 'Work items', entity: 'work-items', selection: 'selected-item', columns: ['title', 'due', 'department', 'amount'] },
          { type: 'entity-detail', heading: 'Work item details', selection: 'selected-item' }
        ]
      },
      {
        id: 'queue',
        title: 'Approval queue',
        blocks: [{
          type: 'workflow',
          id: 'requests',
          heading: 'Approval queue',
          fieldLabel: 'Request title',
          initial: 'submitted',
          detailPage: 'approval-detail',
          textFields: [{ id: 'team', label: 'Department', choices: ['Operations', 'Technology'], required: true }],
          numberFields: [{ id: 'amount', label: 'Budget (USD)', currency: 'USD', required: true }],
          states: [
            { id: 'submitted', label: 'Submitted', next: ['approved'] },
            { id: 'escalated', label: 'Escalated review', next: ['approved'] },
            { id: 'approved', label: 'Approved' }
          ],
          events: {
            created: [
              { type: 'require', when: { op: 'gt', field: 'amount', value: 0 }, message: 'Budget must be greater than $0.' },
              { type: 'if', when: { op: 'gte', field: 'amount', value: 5000 }, then: [{ type: 'set-state', state: 'escalated' }] }
            ]
          }
        }]
      },
      {
        id: 'board',
        title: 'Approval board',
        blocks: [{ type: 'kanban-board', heading: 'Approval board', source: 'requests', detailPage: 'approval-detail', fields: ['team', 'amount'] }]
      },
      {
        id: 'approval-detail',
        title: 'Approval details',
        recordSource: 'requests',
        blocks: [{ type: 'record', heading: 'Approval summary', columns: ['team', 'amount'] }]
      }
    ]
  };

  async function exercise(enhanced) {
    const registry = createBuiltinRegistry();
    const assets = enhanced ? registerUiWithModule(registry, '/* ui */', { version: '1.6.0' }) : undefined;
    const app = validate(structuredClone(blueprint), registry);
    const storage = createMemoryStorage();
    storage.save('entity', app.id, 'departments', structuredClone(seededDepartments));

    const server = createAppServer({ registry, assets, storage, getDefinitions: () => ({ apps: new Map([[app.id, app]]), errors: [] }) });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
    const origin = 'http://127.0.0.1:' + server.address().port;

    if (enhanced) {
      const uiScript = await (await fetch(origin + '/__sintheto/pallattu-ui-client.mjs')).text();
      assert.match(uiScript, /function findAssociatedLabel/);
      assert.match(uiScript, /el\.labels\?\.\[0\]/);
      assert.match(uiScript, /if \(labelEl\) labelEl\.hidden = true/);
      assert.match(uiScript, /if \(labelEl\) labelEl\.hidden = false/);
    }

    const entityRes = await fetch(origin + '/pack-parity/create-item', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
      body: new URLSearchParams({ title: 'Server rack upgrade', due: '2026-12-20', department: 'dept-tech', amount: '4999.99' }),
      redirect: 'manual'
    });
    assert.equal(entityRes.status, 303);

    const queueHtml = await (await fetch(origin + '/pack-parity/queue')).text();
    assert.equal(queueHtml.includes('/__sintheto/pallattu-ui-client.mjs'), enhanced);
    const queueAction = queueHtml.match(/<form class="workflow-entry" method="post" action="([^"]+)">/)?.[1];
    assert.ok(queueAction);

    const invalidWorkflowRes = await fetch(origin + queueAction, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
      body: new URLSearchParams({ text: 'UPS battery replacement', team: 'Operations', amount: '-5' })
    });
    assert.equal(invalidWorkflowRes.status, 422);
    const invalidHtml = await invalidWorkflowRes.text();
    assert.match(invalidHtml, /value="UPS battery replacement"/);
    assert.match(invalidHtml, /<option value="Operations" selected>/);

    const validWorkflowRes = await fetch(origin + queueAction, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
      body: new URLSearchParams({ text: 'UPS battery replacement', team: 'Operations', amount: '5000.00' }),
      redirect: 'manual'
    });
    assert.equal(validWorkflowRes.status, 303);

    const boardHtml = await (await fetch(origin + '/pack-parity/board')).text();
    const linkMatch = boardHtml.match(/href="(\/pack-parity\/approval-detail\/[^"]+)"/);
    assert.ok(linkMatch);
    assert.equal((await fetch(origin + linkMatch[1])).status, 200);

    return {
      entities: storage.read('entity', app.id, 'work-items').map(({ id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest }) => rest),
      workflows: storage.read('workflow', app.id, 'requests').map(({ id: _id, createdAt: _createdAt, updatedAt: _updatedAt, history = [], ...rest }) => ({
        ...rest,
        history: history.map(({ at: _at, ...entry }) => entry)
      }))
    };
  }

  const enhancedRecords = await exercise(true);
  const fallbackRecords = await exercise(false);
  assert.deepEqual(enhancedRecords, fallbackRecords);
});
