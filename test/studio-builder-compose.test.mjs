import assert from 'node:assert/strict';
import test from 'node:test';
import {
  moveBlockAcrossPages,
  moveBlockKeyboard,
  validateBlockDrop
} from '../src/studio-builder-compose.mjs';
import { createHistoryStore } from '../src/studio-builder-state.mjs';
import { builderScript } from '../src/studio-builder.mjs';

test('SIN-912: cross-page and nested layout block moves preserve bindings, selection, undo, and reject invalid drops', () => {
  const app = {
    version: 1,
    id: 'compose-demo',
    title: 'Compose Demo',
    pages: [
      {
        id: 'home',
        title: 'Home',
        blocks: [
          { type: 'text', heading: 'Intro', body: 'Hello' },
          { type: 'layout', mode: 'regions', blocks: [{ type: 'text', heading: 'Nested', body: 'Inside' }] },
          { type: 'workflow', id: 'requests', heading: 'Requests', fieldLabel: 'Item', initial: 'open', states: [{ id: 'open', label: 'Open', next: [] }] }
        ]
      },
      {
        id: 'secondary',
        title: 'Secondary',
        blocks: [{ type: 'text', heading: 'Other', body: 'Target' }]
      },
      {
        id: 'detail',
        title: 'Detail',
        recordSource: 'requests',
        blocks: [{ type: 'record', heading: 'Details' }]
      }
    ]
  };

  // Invalid: drop layout into itself
  const selfDrop = validateBlockDrop(app, { pageId: 'home', path: [1] }, { pageId: 'home', containerPath: [1], index: 0 });
  assert.equal(selfDrop.ok, false);
  assert.match(selfDrop.reason, /inside itself/i);

  // Invalid: workflow onto recordSource detail page
  const wfDetailDrop = validateBlockDrop(app, { pageId: 'home', path: [2] }, { pageId: 'detail', containerPath: [], index: 0 });
  assert.equal(wfDetailDrop.ok, false);
  assert.match(wfDetailDrop.reason, /record detail page/i);

  // Invalid: move only block off secondary page
  const emptyPageDrop = validateBlockDrop(app, { pageId: 'secondary', path: [0] }, { pageId: 'home', containerPath: [], index: 0 });
  assert.equal(emptyPageDrop.ok, false);
  assert.match(emptyPageDrop.reason, /only block/i);

  // Invalid: excessive nesting depth (> 4)
  const deepApp = {
    version: 1,
    id: 'deep',
    title: 'Deep',
    pages: [{
      id: 'home',
      title: 'Home',
      blocks: [
        { type: 'layout', blocks: [{ type: 'layout', blocks: [{ type: 'layout', blocks: [{ type: 'layout', blocks: [] }] }] }] },
        { type: 'layout', blocks: [] }
      ]
    }]
  };
  const deepDrop = validateBlockDrop(deepApp, { pageId: 'home', path: [1] }, { pageId: 'home', containerPath: [0, 0, 0, 0], index: 0 });
  assert.equal(deepDrop.ok, false);
  assert.match(deepDrop.reason, /deeper than 4/i);

  // Valid: keyboard nest Intro into adjacent layout, then lift back out
  const history = createHistoryStore();
  history.push({ blueprint: app, activePageId: 'home', selectedPath: [0] });
  const nested = moveBlockKeyboard(app, { pageId: 'home', path: [0] }, 'into-layout');
  assert.equal(nested.ok, true);
  assert.deepEqual(nested.nextLocation, { pageId: 'home', path: [0, 1] });
  assert.equal(app.pages[0].blocks[0].blocks[1].heading, 'Intro');

  const lifted = moveBlockKeyboard(app, nested.nextLocation, 'out-of-layout');
  assert.equal(lifted.ok, true);
  assert.deepEqual(lifted.nextLocation, { pageId: 'home', path: [1] });
  assert.equal(app.pages[0].blocks[1].heading, 'Intro');

  // Valid: cross-page move preserves bindings and undo restores exact original layout
  const cross = moveBlockAcrossPages(app, { pageId: 'home', path: [1] }, { pageId: 'secondary', containerPath: [], index: 1 });
  assert.equal(cross.ok, true);
  assert.deepEqual(cross.nextLocation, { pageId: 'secondary', path: [1] });
  assert.equal(app.pages[1].blocks[1].heading, 'Intro');

  const restored = history.undo({ blueprint: app, activePageId: 'secondary', selectedPath: [1] });
  assert.equal(restored.activePageId, 'home');
  assert.deepEqual(restored.selectedPath, [0]);
  assert.equal(restored.blueprint.pages[0].blocks[0].heading, 'Intro');

  assert.match(builderScript, /validateBlockDrop/);
  assert.match(builderScript, /moveBlockAcrossPages/);
  assert.match(builderScript, /handleKeyboardMove/);
});
