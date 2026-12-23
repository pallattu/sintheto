import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { builderPreviewDataPath } from '../src/application.mjs';
import { createStudioServer } from '../src/studio.mjs';
import { clearPreviewData, generateFictionalPreviewData } from '../src/studio-builder-fixtures.mjs';
import { builderScript } from '../src/studio-builder.mjs';

test('SIN-914: generates valid related fictional preview records and keeps them out of published data', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin914-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const northline = JSON.parse(await readFile('apps/northline.json', 'utf8'));
  const data1 = generateFictionalPreviewData(northline, { seed: 1, rowsPerEntity: 4 });
  assert.equal(data1.ephemeral, true);
  assert.equal(data1.generated, true);

  // Check foreign-key integrity and currency edge cases across workflows and entities
  for (const [entId, rows] of Object.entries(data1.entities)) {
    assert.equal(rows.length, 4);
    const entityDef = northline.entities.find(e => e.id === entId);
    for (const field of entityDef.fields) {
      if (field.type === 'reference') {
        const validIds = new Set((data1.entities[field.target] ?? []).map(r => r.id));
        for (const row of rows) {
          if (row.values[field.id]) assert.ok(validIds.has(row.values[field.id]));
        }
      }
    }
  }
  const spendRows = data1.workflows.spend;
  assert.ok(spendRows.length >= 4);
  assert.ok(spendRows.some(r => r.values.amount === 4999.99));
  assert.ok(spendRows.some(r => r.values.amount === 5000.00));
  assert.ok(new Set(spendRows.map(r => r.state)).size >= 2);

  // Regenerate with seed 2 produces distinct deterministic output
  const data2 = generateFictionalPreviewData(northline, { seed: 2, rowsPerEntity: 4 });
  assert.notDeepEqual(data1, data2);
  assert.deepEqual(data2, generateFictionalPreviewData(northline, { seed: 2, rowsPerEntity: 4 }));

  // Clear empties all generated data
  const cleared = clearPreviewData();
  assert.equal(cleared.generated, false);
  assert.deepEqual(cleared.entities, {});
  assert.deepEqual(cleared.workflows, {});

  // HTTP endpoint returns ephemeral preview data without leaking to drafts or releases
  const studio = createStudioServer({ draftDirectory: join(scratch, 'drafts') });
  await once(studio.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { studio.close(done); studio.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + studio.address().port;

  const genRes = await fetch(origin + builderPreviewDataPath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ definition: northline, seed: 3 })
  });
  assert.equal(genRes.status, 200);
  const genJson = await genRes.json();
  assert.equal(genJson.ok, true);
  assert.equal(genJson.previewData.ephemeral, true);
  assert.equal(genJson.previewData.seed, 3);

  const clrRes = await fetch(origin + builderPreviewDataPath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ action: 'clear' })
  });
  assert.equal(clrRes.status, 200);
  assert.equal((await clrRes.json()).previewData.generated, false);

  // Verify published release data directory stays empty
  const appsDir = join(scratch, 'apps');
  const releaseDir = join(scratch, 'releases');
  const dataDir = join(scratch, 'data');
  await rm(appsDir, { recursive: true, force: true });
  const { mkdir } = await import('node:fs/promises');
  await mkdir(appsDir, { recursive: true });
  await mkdir(dataDir, { recursive: true });
  await writeFile(join(appsDir, 'northline.json'), JSON.stringify(northline), 'utf8');
  execFileSync(process.execPath, ['src/cli.mjs', 'publish', appsDir, '--release-dir', releaseDir]);
  assert.deepEqual(await readdir(dataDir), []);

  assert.match(builderScript, /generateFictionalPreviewData/);
  assert.match(builderScript, /clearPreviewData/);
});
