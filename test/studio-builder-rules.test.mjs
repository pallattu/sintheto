import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { builderPath, builderSavePath, builderValidatePath } from '../src/application.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { validate } from '../src/definition.mjs';
import { createStudioServer } from '../src/studio.mjs';
import {
  addWorkflowRule,
  moveWorkflowRule,
  rehearseWorkflowRules,
  removeWorkflowRule,
  updateWorkflowRule
} from '../src/studio-builder-rules.mjs';
import { builderScript } from '../src/studio-builder.mjs';

test('SIN-910: visual business rule editor updates Northline threshold, rehearses both sides, and round-trips through Studio', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sintheto-sin910-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const northline = JSON.parse(await readFile('apps/northline.json', 'utf8'));
  const queuePage = northline.pages.find(p => p.id === 'requests');
  const wf = queuePage.blocks.find(b => b.type === 'workflow');
  assert.ok(wf && Array.isArray(wf.events?.created));

  // Rehearse both sides of Northline's $5,000 threshold
  const below = rehearseWorkflowRules(wf, 'created', { state: wf.initial, values: { amount: 4999.99 } }, northline.entities);
  assert.equal(below.outcome, 'ok');
  assert.equal(below.state, 'standard-review');

  const atThreshold = rehearseWorkflowRules(wf, 'created', { state: wf.initial, values: { amount: 5000.00 } }, northline.entities);
  assert.equal(atThreshold.outcome, 'ok');
  assert.equal(atThreshold.state, 'escalated-review');

  const zero = rehearseWorkflowRules(wf, 'created', { state: wf.initial, values: { amount: 0 } }, northline.entities);
  assert.equal(zero.outcome, 'rejected');
  assert.equal(zero.status, 422);
  assert.match(zero.message, /\$0/);

  // Edit threshold rule from 5000 -> 7500 and update validation message
  assert.equal(updateWorkflowRule(wf, 'created', 0, { message: 'Amount must exceed zero USD.' }).ok, true);
  assert.equal(updateWorkflowRule(wf, 'created', 2, {
    when: { op: 'gte', field: 'amount', value: 7500 },
    thenState: 'escalated-review',
    elseState: 'standard-review'
  }).ok, true);

  assert.equal(rehearseWorkflowRules(wf, 'created', { state: wf.initial, values: { amount: 6000 } }).state, 'standard-review');
  assert.equal(rehearseWorkflowRules(wf, 'created', { state: wf.initial, values: { amount: 7500 } }).state, 'escalated-review');
  assert.equal(rehearseWorkflowRules(wf, 'created', { state: wf.initial, values: { amount: 0 } }).message, 'Amount must exceed zero USD.');

  // Add, reorder, and remove a transitioned rule
  const added = addWorkflowRule(wf, 'transitioned', {
    type: 'require',
    when: { op: 'gt', field: 'amount', value: 0 },
    message: 'Transition requires positive amount.'
  });
  assert.equal(added.ok, true);
  assert.equal(moveWorkflowRule(wf, 'created', 1, -1), true);
  assert.equal(moveWorkflowRule(wf, 'created', 0, 1), true);
  assert.equal(removeWorkflowRule(wf, 'transitioned', 0), true);

  validate(northline, createBuiltinRegistry());

  // Validate, save, and reopen via local Studio HTTP endpoints
  const studio = createStudioServer({ draftDirectory: dir });
  await once(studio.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { studio.close(done); studio.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + studio.address().port;

  const pageHtml = await (await fetch(origin + builderPath)).text();
  const rev = JSON.parse(
    /<script type="application\/json" id="sintheto-builder-data">([\s\S]*?)<\/script>/.exec(pageHtml)[1].replace(/\\u003c/g, '<')
  ).revision;

  const valRes = await fetch(origin + builderValidatePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: northline })
  });
  assert.equal(valRes.status, 200);

  const saveRes = await fetch(origin + builderSavePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: northline, revision: rev })
  });
  assert.equal(saveRes.status, 200);

  const reopenedHtml = await (await fetch(origin + builderPath)).text();
  const reopened = JSON.parse(
    /<script type="application\/json" id="sintheto-builder-data">([\s\S]*?)<\/script>/.exec(reopenedHtml)[1].replace(/\\u003c/g, '<')
  ).initialDraft;
  const reopenedWf = reopened.pages.find(p => p.id === 'requests').blocks.find(b => b.type === 'workflow');
  assert.equal(reopenedWf.events.created[0].message, 'Amount must exceed zero USD.');
  assert.equal(reopenedWf.events.created[2].when.value, 7500);
  assert.equal(reopenedWf.events.created[2].then[0].type, 'set-state');
  assert.equal(reopenedWf.events.created[2].else[0].state, 'standard-review');

  // Bundled script preserves expected section text and includes rules editor
  assert.match(builderScript, /On create routing rules/);
  assert.match(builderScript, /renderWorkflowRulesEditor/);
  assert.match(builderScript, /rehearseWorkflowRules/);
});
