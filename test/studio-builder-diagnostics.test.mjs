import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { builderValidatePath } from '../src/application.mjs';
import { createStudioServer } from '../src/studio.mjs';
import {
  buildSuggestedRepair,
  resolveDiagnosticTarget
} from '../src/studio-builder-diagnostics.mjs';
import { createHistoryStore } from '../src/studio-builder-state.mjs';
import { builderScript } from '../src/studio-builder.mjs';

test('SIN-913: validation returns structured diagnostics with undoable inline repairs preserving unrelated edits', async t => {
  const studio = createStudioServer();
  await once(studio.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { studio.close(done); studio.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + studio.address().port;

  const app = {
    version: 1,
    id: 'repair-demo',
    title: 'Repair Demo',
    pages: [
      {
        id: 'home',
        title: 'Home',
        blocks: [
          { type: 'text', heading: 'Keep this edit', body: 'Unrelated content preserved.' },
          { type: 'unknown-widget', heading: 'Bad block' }
        ]
      }
    ]
  };

  // Validate returns structured diagnostic and repair offer
  const valRes = await fetch(origin + builderValidatePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: app })
  });
  assert.equal(valRes.status, 422);
  const body = await valRes.json();
  assert.equal(body.ok, false);
  assert.ok(Array.isArray(body.diagnostics) && body.diagnostics.length === 1);
  const diag = body.diagnostics[0];
  assert.equal(diag.code, 'unsupported-capability');
  assert.ok(diag.repairOffer);
  assert.equal(diag.repairOffer.mode, 'replace-block');

  // Target resolution maps path to exact page, block, and rail tab
  const target = resolveDiagnosticTarget(app, diag.path);
  assert.equal(target.pageId, 'home');
  assert.deepEqual(target.blockPath, [1]);
  assert.equal(target.railTab, 'build');

  // Build previewable repair, apply with history snapshot, verify unrelated edit preserved
  const history = createHistoryStore();
  history.push({ blueprint: app, activePageId: 'home', selectedPath: [1] });
  const repair = buildSuggestedRepair(app, diag);
  assert.ok(repair);
  assert.equal(repair.apply(app), true);
  assert.equal(app.pages[0].blocks[0].heading, 'Keep this edit');
  assert.equal(app.pages[0].blocks[1].type, 'text');

  // Re-validate passes after repair
  const okRes = await fetch(origin + builderValidatePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: app })
  });
  assert.equal(okRes.status, 200);

  // Undo restores original block while unrelated edit stays intact
  const undone = history.undo({ blueprint: app, activePageId: 'home', selectedPath: [1] });
  assert.equal(undone.blueprint.pages[0].blocks[1].type, 'unknown-widget');
  assert.equal(undone.blueprint.pages[0].blocks[0].heading, 'Keep this edit');

  assert.match(builderScript, /renderInlineDiagnostics/);
  assert.match(builderScript, /resolveDiagnosticTarget/);
});
