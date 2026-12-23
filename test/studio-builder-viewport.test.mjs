import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { builderPath, previewPath } from '../src/application.mjs';
import { createDraftPreviewServer } from '../src/preview.mjs';
import { createStudioServer } from '../src/studio.mjs';
import { builderScript } from '../src/studio-builder.mjs';

test('SIN-915: Visual Builder and live preview support desktop, tablet (768px), and phone (390px) presets', async t => {
  const studio = createStudioServer();
  await once(studio.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { studio.close(done); studio.closeAllConnections(); }));
  const studioOrigin = 'http://127.0.0.1:' + studio.address().port;

  const html = await (await fetch(studioOrigin + builderPath)).text();
  assert.match(html, /data-device-mode="desktop"/);
  assert.match(html, /data-device-mode="tablet"/);
  assert.match(html, /data-device-mode="phone"/);
  assert.match(html, /\.canvas-frame\.is-tablet\{max-width:768px/);
  assert.match(html, /\.canvas-frame\.is-phone\{max-width:390px/);
  assert.match(builderScript, /is-tablet/);

  // Test live draft preview page across all three viewport widths on Northline (form, queue, record detail)
  const northline = JSON.parse(await readFile('apps/northline.json', 'utf8'));
  const preview = createDraftPreviewServer({ draft: northline });
  await once(preview.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { preview.close(done); preview.closeAllConnections(); }));
  const previewOrigin = 'http://127.0.0.1:' + preview.address().port;

  for (const [mode, expectedClass, expectedTitle] of [
    ['desktop', 'desktop', 'Desktop app preview'],
    ['tablet', 'tablet', 'Tablet app preview'],
    ['phone', 'phone', 'Phone app preview']
  ]) {
    const res = await fetch(previewOrigin + previewPath + '?device=' + mode);
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.match(body, /href="\?device=tablet"/);
    assert.match(body, new RegExp('<iframe class="' + expectedClass + '" title="' + expectedTitle + '"'));
    assert.match(body, /iframe\.tablet\{width:min\(100%,768px\)/);
  }
});
