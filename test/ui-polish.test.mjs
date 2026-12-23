import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { docsPath } from '../src/application.mjs';
import { index } from '../src/render.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { validate } from '../src/definition.mjs';
import { createMemoryStorage } from '../src/preview.mjs';
import { createAppServer } from '../src/server.mjs';
import { loadStarter } from '../src/starter-templates.mjs';
import { appCss, commandCss, portalCss } from '../src/workspace-ui.mjs';

test('Item 1: category breakdowns show percent instead of duplicate counts, deadlines avoid repeated Due prefix, timeline formats timestamps and arrows, kanban omits dashes', async t => {
  const registry = createBuiltinRegistry();
  const storage = createMemoryStorage();
  const now = Date.parse('2026-12-10T12:00:00Z');
  const { definition, fixtures } = await loadStarter('customer-onboarding', now);
  const app = validate(definition, registry);
  for (const { scope, collection, rows } of fixtures) storage.save(scope, app.id, collection, rows);

  // Also test an active on-track deadline without repeated "Due: Due in".
  const { definition: deskDef, fixtures: deskFixtures } = await loadStarter('service-desk', now);
  const desk = validate(deskDef, registry);
  for (const { scope, collection, rows } of deskFixtures) storage.save(scope, desk.id, collection, rows);

  const apps = new Map([[app.id, app], [desk.id, desk]]);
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
  const onboardingHtml = await (await fetch(origin + '/customer-onboarding')).text();
  const catBlock = onboardingHtml.split('ops-category-breakdown')[1]?.split('</div>')[1] ?? '';
  assert.match(onboardingHtml, /ops-cat-nums"><strong>\d+<\/strong><span>\d+%<\/span>/);
  assert.doesNotMatch(onboardingHtml, /ops-cat-nums"><strong>(\d+)<\/strong><span>\1<\/span>/);
  assert.ok(catBlock !== undefined);

  // Timeline uses arrow character and localized date label instead of raw ISO or "->".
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
