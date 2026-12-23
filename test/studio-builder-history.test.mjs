import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  builderCheckpointPath,
  builderHistoryPath,
  builderOpenDraftPath,
  builderPath,
  builderRestoreRevisionPath
} from '../src/application.mjs';
import { createStudioServer } from '../src/studio.mjs';

test('SIN-917: persists named draft checkpoints across restart, restores/redoes revisions, and rejects stale writes with 409', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sintheto-sin917-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const startStudio = async () => {
    const server = createStudioServer({ draftDirectory: dir });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const close = () => new Promise(done => { server.close(done); server.closeAllConnections(); });
    return { server, origin, close };
  };

  let studio = await startStudio();
  try {
    const html = await (await fetch(studio.origin + builderPath)).text();
    assert.match(html, /data-view-mode="history"/);
    let rev = (await (await fetch(studio.origin + builderHistoryPath)).json()).revision;

    const baseApp = { version: 1, id: 'history-app', title: 'Draft v1', blocks: [{ type: 'text', heading: 'One', body: 'Initial' }] };
    const cp1 = await fetch(studio.origin + builderCheckpointPath, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: studio.origin },
      body: JSON.stringify({ definition: baseApp, revision: rev, name: 'History App', label: 'Initial layout' })
    });
    assert.equal(cp1.status, 200);
    const cp1Json = await cp1.json();
    const draftId = cp1Json.draft.id;
    assert.equal(cp1Json.draft.label, 'Initial layout');
    const staleRev = cp1Json.revision;

    const v2App = { ...baseApp, title: 'Draft v2' };
    const cp2 = await fetch(studio.origin + builderCheckpointPath, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: studio.origin },
      body: JSON.stringify({ definition: v2App, revision: staleRev, label: 'Renamed title' })
    });
    assert.equal(cp2.status, 200);
    const cp2Json = await cp2.json();
    assert.equal(cp2Json.draft.revision, 2);
    assert.equal(cp2Json.history[0].label, 'Initial layout');

    // Concurrent stale tab attempting checkpoint must get 409 without overwriting v2
    const staleAttempt = await fetch(studio.origin + builderCheckpointPath, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: studio.origin },
      body: JSON.stringify({ definition: { ...baseApp, title: 'Stale overwrite' }, revision: staleRev, label: 'Bad write' })
    });
    assert.equal(staleAttempt.status, 409);

    await studio.close();
    studio = await startStudio();

    // Cross-session reopen draft
    const h0 = await (await fetch(studio.origin + builderHistoryPath)).json();
    assert.equal(h0.drafts.length, 1);
    const openRes = await fetch(studio.origin + builderOpenDraftPath, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: studio.origin },
      body: JSON.stringify({ draftId, revision: h0.revision })
    });
    assert.equal(openRes.status, 200);
    const openJson = await openRes.json();
    assert.equal(openJson.definition.title, 'Draft v2');
    assert.equal(openJson.history[0].revision, 1);

    // Restore revision 1 (cross-session undo) -> becomes rev 3, keeping rev 2 in history for redo
    const rest1 = await fetch(studio.origin + builderRestoreRevisionPath, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: studio.origin },
      body: JSON.stringify({ targetRevision: 1, revision: openJson.revision })
    });
    assert.equal(rest1.status, 200);
    const rest1Json = await rest1.json();
    assert.equal(rest1Json.definition.title, 'Draft v1');
    assert.equal(rest1Json.draft.revision, 3);
    assert.equal(rest1Json.history[0].revision, 2);

    // Stale restore attempt must get 409
    const staleRestore = await fetch(studio.origin + builderRestoreRevisionPath, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: studio.origin },
      body: JSON.stringify({ targetRevision: 2, revision: openJson.revision })
    });
    assert.equal(staleRestore.status, 409);

    // Redo back to revision 2 cleanly
    const rest2 = await fetch(studio.origin + builderRestoreRevisionPath, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: studio.origin },
      body: JSON.stringify({ targetRevision: 2, revision: rest1Json.revision })
    });
    assert.equal(rest2.status, 200);
    assert.equal((await rest2.json()).definition.title, 'Draft v2');
  } finally {
    await studio.close();
  }
});
