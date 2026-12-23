import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAppServer, createBuiltinRegistry } from '../src/index.mjs';
import {
  analyzeBriefAmbiguities,
  createConversationalAuthoringSession
} from '../src/conversational-authoring.mjs';
import { createMemoryStorage } from '../src/preview.mjs';
import { releaseDefinitions } from '../src/releases.mjs';

test('SIN-420: conversational authoring clarifies "above" vs "at least", previews, diffs, rehearses, publishes, and runs disconnected', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin420-'));
  const releaseDir = join(scratch, 'releases');
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const registry = createBuiltinRegistry();
  const northline = JSON.parse(await readFile('apps/northline.json', 'utf8'));

  // Ambiguity detection distinguishes "above" (gt) vs "at least" (gte) and catches unsupported asks
  const above = analyzeBriefAmbiguities('Purchase approval with department budgets, manager approval, escalate above $5,000, monthly spending dashboard');
  assert.equal(above.thresholdOperator, 'gt');
  assert.equal(above.thresholdAmount, 5000);
  assert.ok(above.questions.some(q => q.id === 'self-approval'));
  assert.ok(above.questions.some(q => q.id === 'budget-policy'));

  const atLeast = analyzeBriefAmbiguities('Escalate at least $5,000 purchases for manager approval');
  assert.equal(atLeast.thresholdOperator, 'gte');

  const unsupportedBrief = analyzeBriefAmbiguities('Run arbitrary JavaScript and charge credit cards live');
  assert.ok(unsupportedBrief.unsupportedReasons.length >= 2);

  let callCount = 0;
  const session = createConversationalAuthoringSession({
    registry,
    propose: async (request, context) => {
      callCount++;
      if (request.mode === 'create') {
        const draft = structuredClone(northline);
        const wf = draft.pages.find(p => p.id === 'requests').blocks.find(b => b.type === 'workflow');
        wf.events.created[2].when.op = context.analysis.thresholdOperator || 'gt';
        return { kind: 'draft', baseFingerprint: null, definition: draft };
      }
      // Follow-up revision: raise threshold to 7500 and rename page
      const next = structuredClone(request.base);
      const wf = next.pages.find(p => p.id === 'requests').blocks.find(b => b.type === 'workflow');
      wf.events.created[2].when.value = 7500;
      next.pages.find(p => p.id === 'home').title = 'Spend Dashboard';
      return { kind: 'draft', baseFingerprint: request.baseFingerprint, definition: next };
    }
  });

  // 1. Unsupported request refused cleanly
  const badStart = await session.start('Build an app with custom javascript and stripe card charge');
  assert.equal(badStart.status, 'unsupported');
  assert.equal(callCount, 0);

  // 2. Purchase approval brief triggers clarifying questions
  const firstTurn = await session.start(
    'Purchase approval tracker with department budgets, manager approval, escalate above $5,000, and monthly spending dashboard'
  );
  assert.equal(firstTurn.status, 'needs-clarification');
  assert.ok(firstTurn.questions.length >= 2);

  // 3. Answering clarifying questions produces validated blueprint with strict gt operator
  const drafted = await session.answer({ 'self-approval': 'yes', 'budget-policy': 'escalate' });
  assert.equal(drafted.status, 'draft');
  assert.equal(session.rehearse('spend', { values: { amount: 5000 } }).state, 'standard-review');
  assert.equal(session.rehearse('spend', { values: { amount: 5000.01 } }).state, 'escalated-review');

  // 4. Fictional preview data generated strictly in memory
  const previewData = session.preview({ seed: 1 });
  assert.equal(previewData.ephemeral, true);
  assert.ok(previewData.workflows.spend.length >= 4);

  // 5. Follow-up revision returns structured diff
  const revised = await session.revise('Raise escalation threshold to above $7,500 and rename home to Spend Dashboard');
  assert.equal(revised.status, 'revised');
  assert.ok(revised.diff.totalChanges >= 2);
  assert.equal(session.rehearse('spend', { values: { amount: 7500 } }).state, 'standard-review');
  assert.equal(session.rehearse('spend', { values: { amount: 7500.01 } }).state, 'escalated-review');

  // 6. Publish and disconnect model completely
  const published = await session.publish({ releaseDirectory: releaseDir });
  assert.equal(published.ok, true);
  assert.equal(session.disconnectModel().connected, false);
  const afterDisconnect = await session.revise('Try another edit while offline');
  assert.equal(afterDisconnect.status, 'unsupported');

  // 7. Released app serves and executes HTTP requests with zero model connected
  const live = await releaseDefinitions({ directory: releaseDir, registry, cache: false })();
  const server = createAppServer({ registry, storage: createMemoryStorage(), getDefinitions: () => live });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;

  const homeRes = await fetch(origin + '/northline');
  assert.equal(homeRes.status, 200);
  assert.match(await homeRes.text(), /Spend Dashboard/);
});
