import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { builderPath, builderReleasePath } from '../src/application.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { releaseDefinitions } from '../src/releases.mjs';
import { createCoordinatedStorage } from '../src/storage-coordinated.mjs';
import { createStudioServer } from '../src/studio.mjs';

test('SIN-918: Builder release controls run preflight, stage, block self-approval, approve, verify live, rollback, and audit', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin918-'));
  const releaseDir = join(scratch, 'releases');
  const dataDir = join(scratch, 'data');
  await mkdir(dataDir, { recursive: true });
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const auditEvents = [];
  const audit = {
    record: entry => auditEvents.push(entry),
    list: () => auditEvents
  };
  const studio = createStudioServer({
    draftDirectory: join(scratch, 'drafts'),
    releaseDirectory: releaseDir,
    dataDirectory: dataDir,
    audit,
    resolveOperator: req => {
      const who = req.headers['x-operator'];
      if (who === 'op-b') return { uid: 2002, username: 'op-b' };
      return { uid: 2001, username: 'op-a' };
    }
  });
  await once(studio.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { studio.close(done); studio.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + studio.address().port;

  const html = await (await fetch(origin + builderPath)).text();
  assert.match(html, /data-view-mode="release"/);
  assert.match(html, /id="builder-release-pane"/);

  const northlineV1 = JSON.parse(await readFile('apps/northline.json', 'utf8'));

  // 1. Preflight passes on compatible v1 definition
  const preRes = await fetch(origin + builderReleasePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'x-operator': 'op-a' },
    body: JSON.stringify({ action: 'preflight', definition: northlineV1 })
  });
  assert.equal(preRes.status, 200);

  // 2. Stage v1 as op-a
  const stage1 = await fetch(origin + builderReleasePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'x-operator': 'op-a' },
    body: JSON.stringify({ action: 'stage', definition: northlineV1 })
  });
  assert.equal(stage1.status, 200);
  const s1Json = await stage1.json();
  const rev1Id = s1Json.result.release;
  const review1Id = s1Json.result.id;

  // 3. Self-approval by op-a must be rejected with 403 and recovery guidance
  const selfApprove = await fetch(origin + builderReleasePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'x-operator': 'op-a' },
    body: JSON.stringify({ action: 'approve', reviewId: review1Id })
  });
  assert.equal(selfApprove.status, 403);
  const selfBody = await selfApprove.json();
  assert.equal(selfBody.ok, false);
  assert.match(selfBody.recovery, /second authorized operator/i);

  // 4. Approval by op-b activates v1
  const approve1 = await fetch(origin + builderReleasePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'x-operator': 'op-b' },
    body: JSON.stringify({ action: 'approve', reviewId: review1Id })
  });
  assert.equal(approve1.status, 200);
  assert.equal((await approve1.json()).status.active, rev1Id);

  // 5. Save a live record, then stage & approve v2 (renamed title)
  const store = createCoordinatedStorage(dataDir);
  store.save('workflow', 'northline', 'spend', [{
    id: 'rec-1',
    text: 'Existing order',
    state: 'standard-review',
    revision: 1,
    createdAt: '2026-06-01T12:00:00.000Z',
    values: { amount: 100, team: 'Facilities', supplier: 'Northwind Depot' }
  }]);
  const northlineV2 = structuredClone(northlineV1);
  northlineV2.title = 'Northline Spend Desk v2';

  const stage2Res = await fetch(origin + builderReleasePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'x-operator': 'op-a' },
    body: JSON.stringify({ action: 'stage', definition: northlineV2 })
  });
  const stage2 = await stage2Res.json();
  assert.equal(stage2.ok, true, JSON.stringify(stage2));
  const rev2Id = stage2.result.release;

  const approve2 = await fetch(origin + builderReleasePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'x-operator': 'op-b' },
    body: JSON.stringify({ action: 'approve', reviewId: stage2.result.id })
  });
  assert.equal(approve2.status, 200);

  const registry = createBuiltinRegistry();
  const liveAfterV2 = await releaseDefinitions({ directory: releaseDir, registry, cache: false })();
  assert.equal(liveAfterV2.apps.get('northline').title, 'Northline Spend Desk v2');
  assert.equal(liveAfterV2.releaseId, rev2Id);

  // 6. Stage rollback to v1 by op-a and approve by op-b
  const rbStage = await (await fetch(origin + builderReleasePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'x-operator': 'op-a' },
    body: JSON.stringify({ action: 'stage-rollback', releaseId: rev1Id })
  })).json();
  assert.equal(rbStage.ok, true);

  const rbApprove = await fetch(origin + builderReleasePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'x-operator': 'op-b' },
    body: JSON.stringify({ action: 'approve', reviewId: rbStage.result.id })
  });
  assert.equal(rbApprove.status, 200);

  const liveAfterRb = await releaseDefinitions({ directory: releaseDir, registry, cache: false })();
  assert.equal(liveAfterRb.apps.get('northline').title, northlineV1.title);
  assert.equal(liveAfterRb.releaseId, rev1Id);

  // 7. Audit log recorded preflight, stages, error (self-approval), approvals, and rollback
  const eventNames = auditEvents.map(e => e.event);
  assert.ok(eventNames.includes('release.preflight'));
  assert.ok(eventNames.includes('release.stage'));
  assert.ok(eventNames.includes('release.error'));
  assert.ok(eventNames.includes('release.approve'));
  assert.ok(eventNames.includes('release.stage-rollback'));
});
