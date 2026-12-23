import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import {
  copyBlueprintJson,
  readImportedBlueprintFile,
  saveDraftToServer,
  validateDraftOnServer
} from '../src/studio-builder-api.mjs';
import { CHART_COLORS, summarizeBlock } from '../src/studio-builder-render.mjs';
import {
  collectActionIds,
  collectWorkflows,
  createBlockForType,
  createHistoryStore,
  ensureEntity,
  ensureMultiPage,
  ensureWorkflow,
  findActivePage,
  getBlockInApp,
  isPrefixPath,
  makeBlankApp,
  pruneRemovedEntityFieldInApp,
  pruneRemovedWorkflowStateInApp,
  samePath,
  toSlug,
  validateDraft
} from '../src/studio-builder-state.mjs';
import { builderScript } from '../src/studio-builder.mjs';

test('SIN-919: studio-builder-state manages blueprints, history, paths, validation, and pruning', () => {
  const app = makeBlankApp();
  assert.equal(app.version, 1);
  assert.deepEqual(validateDraft(app).errors, []);

  assert.equal(toSlug('My Orders!', new Set(['my-orders']), 'item'), 'my-orders-2');
  assert.equal(samePath([0, 1], [0, 1]), true);
  assert.equal(samePath([0, 1], [0, 2]), false);
  assert.equal(isPrefixPath([0], [0, 2]), true);
  assert.equal(isPrefixPath([1], [0, 2]), false);

  const history = createHistoryStore({ maxEntries: 2 });
  history.push({ blueprint: app, activePageId: 'home', selectedPath: [0] });
  app.title = 'Updated';
  history.push({ blueprint: app, activePageId: 'home', selectedPath: null });
  app.title = 'Third';
  const prev = history.undo({ blueprint: app, activePageId: 'home', selectedPath: null });
  assert.equal(prev.blueprint.title, 'Updated');
  const redone = history.redo({ blueprint: prev.blueprint, activePageId: 'home', selectedPath: null });
  assert.equal(redone.blueprint.title, 'Third');

  const ent = ensureEntity(app, 'vendors', 'Vendors');
  assert.equal(ent.id, 'vendors');
  const pages = ensureMultiPage(app);
  assert.equal(pages.length, 1);
  const { block: wf } = ensureWorkflow(app, 'home');
  assert.equal(collectWorkflows(app).length, 1);
  assert.ok(collectActionIds(app).has(wf.id));
  assert.ok(getBlockInApp(app, 'home', [0]));
  assert.equal(findActivePage(app, 'missing').id, 'home');

  const listBlock = createBlockForType('entity-list', app, pages[0]);
  pages[0].blocks.push(listBlock);
  assert.equal(listBlock.entity, 'vendors');
  pruneRemovedEntityFieldInApp(app, 'vendors', 'name', 'category');
  assert.ok(!listBlock.columns.includes('name'));

  wf.states.push({ id: 'hold', label: 'Hold', next: [] });
  wf.states[0].next.push('hold');
  wf.queuePriority = ['hold'];
  pruneRemovedWorkflowStateInApp(app, wf, 'hold');
  assert.ok(!wf.states[0].next.includes('hold'));
  assert.equal(wf.queuePriority, undefined);

  const packCheck = validateDraft(
    { version: 1, id: 'x', title: 'X', blocks: [{ type: 'chart', data: 'wf', kind: 'bar' }] },
    ['text']
  );
  assert.ok(packCheck.errors.some(e => e.includes('optional runtime pack')));
});

test('SIN-919: studio-builder-api handles validate, save, conflict, copy, and import boundaries', async () => {
  const def = makeBlankApp();
  const okValidate = await validateDraftOnServer({
    validatePath: '/validate',
    definition: def,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, id: def.id }) })
  });
  assert.equal(okValidate.ok, true);
  assert.equal(okValidate.status, 200);

  const conflictSave = await saveDraftToServer({
    savePath: '/save',
    definition: def,
    revision: 'stale',
    fetchImpl: async () => ({ ok: false, status: 409, json: async () => ({ ok: false, error: 'Conflict' }) })
  });
  assert.equal(conflictSave.ok, false);
  assert.equal(conflictSave.status, 409);

  let copied = '';
  await copyBlueprintJson(def, { writeText: async text => { copied = text; } });
  assert.equal(JSON.parse(copied).id, def.id);

  const parsed = await readImportedBlueprintFile({ text: async () => JSON.stringify(def) });
  assert.equal(parsed.id, def.id);
  await assert.rejects(
    readImportedBlueprintFile({ text: async () => '[]' }),
    /JSON object/
  );
});

test('SIN-919: studio-builder-render helpers and bundled builderScript remain valid', () => {
  assert.ok(CHART_COLORS.length >= 4);
  assert.match(summarizeBlock({ type: 'text', body: 'Hello world' }), /Hello world/);
  assert.match(summarizeBlock({ type: 'workflow', states: [{ id: 'a' }], initial: 'a' }), /1 states/);
  assert.match(summarizeBlock({ type: 'records', source: 'req', detailPage: 'detail' }), /detail/);

  execFileSync(process.execPath, ['--check', '--input-type=module'], { input: builderScript });
  assert.doesNotMatch(builderScript, /^import\s+.*studio-builder-/m);
  assert.doesNotMatch(builderScript, /^export\s+(?:const|let|var|function|class)\b/m);
});
