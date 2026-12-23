import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { builderComparePath, builderSavePath, builderPath } from '../src/application.mjs';
import { summarizeAppReview } from '../src/app-review.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { publishRelease } from '../src/releases.mjs';
import { createStudioServer } from '../src/studio.mjs';

test('SIN-916: summarizeAppReview and /builder/compare highlight data, permission, rule, and layout changes', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin916-'));
  const draftsDir = join(scratch, 'drafts');
  const releaseApps = join(scratch, 'release-apps');
  const releaseDir = join(scratch, 'releases');
  await mkdir(releaseApps, { recursive: true });
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const registry = createBuiltinRegistry();
  const base = JSON.parse(await readFile('apps/northline.json', 'utf8'));
  await writeFile(join(releaseApps, 'northline.json'), JSON.stringify(base), 'utf8');
  await publishRelease({ drafts: releaseApps, directory: releaseDir, registry });

  const modified = structuredClone(base);
  // Layout change
  modified.pages.find(p => p.id === 'home').title = 'Northline Updated';
  // Data change
  modified.entities = [{ id: 'vendors', label: 'Vendors', fields: [{ id: 'name', label: 'Vendor name', type: 'text', required: true }] }];
  // Rule change (keep blueprint valid with protected access)
  const wf = modified.pages.find(p => p.id === 'requests').blocks.find(b => b.type === 'workflow');
  wf.events.created = wf.events.created.filter(rule => rule.type === 'require');
  wf.events.created[0].message = 'Cost must exceed zero.';
  // Permission change
  modified.access = { readRoles: ['staff'], writeRoles: ['staff'] };
  wf.access = { submitRoles: ['staff'], reviewRoles: ['staff'] };

  const summary = summarizeAppReview(base, modified, registry);
  assert.equal(summary.hasBaseline, true);
  assert.ok(summary.totalChanges >= 4);
  for (const name of ['Pages', 'Records', 'Workflow rules and actions', 'Permissions']) {
    const grp = summary.groups.find(g => g.group === name);
    assert.ok(grp && grp.items.length >= 1, 'Expected changes in group ' + name);
  }

  const studio = createStudioServer({ draftDirectory: draftsDir, releaseDirectory: releaseDir });
  await once(studio.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { studio.close(done); studio.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + studio.address().port;

  // Save baseline first
  const html = await (await fetch(origin + builderPath)).text();
  assert.match(html, /data-view-mode="compare"/);
  const rev = JSON.parse(
    /<script type="application\/json" id="sintheto-builder-data">([\s\S]*?)<\/script>/.exec(html)[1].replace(/\\u003c/g, '<')
  ).revision;
  assert.equal((await fetch(origin + builderSavePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: base, revision: rev })
  })).status, 200);

  // Compare against saved draft
  const savedCmp = await fetch(origin + builderComparePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: modified, baseline: 'saved' })
  });
  assert.equal(savedCmp.status, 200);
  const savedJson = await savedCmp.json();
  assert.equal(savedJson.baselineLabel, 'Saved draft');
  assert.equal(savedJson.baselineMissing, false);
  assert.ok(savedJson.summary.totalChanges >= 4);

  // Compare against live release
  const liveCmp = await fetch(origin + builderComparePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: modified, baseline: 'live' })
  });
  assert.equal(liveCmp.status, 200);
  const liveJson = await liveCmp.json();
  assert.equal(liveJson.baselineLabel, 'Live release');
  assert.equal(liveJson.baselineMissing, false);
  assert.ok(liveJson.summary.approvals.some(a => a.group === 'Permissions'));
  assert.ok(liveJson.summary.approvals.some(a => a.group === 'Records'));
});
