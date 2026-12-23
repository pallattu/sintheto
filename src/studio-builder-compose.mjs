import { getBlueprintPages } from './studio-builder-flow.mjs';
import { getContainerInApp, isPrefixPath, samePath } from './studio-builder-state.mjs';

export const MAX_LAYOUT_NESTING_DEPTH = 4;

function subtreeMaxLayoutDepth(block) {
  if (!block || block.type !== 'layout') return 0;
  let maxChild = 0;
  for (const child of block.blocks ?? []) {
    maxChild = Math.max(maxChild, subtreeMaxLayoutDepth(child));
  }
  return 1 + maxChild;
}

export function validateBlockDrop(app, sourceLoc, targetLoc) {
  if (!sourceLoc || !Array.isArray(sourceLoc.path) || !sourceLoc.path.length) {
    return { ok: false, reason: 'Select a valid block to move.' };
  }
  const pages = getBlueprintPages(app);
  const srcPage = pages.find(p => p.id === sourceLoc.pageId);
  const dstPage = pages.find(p => p.id === targetLoc?.pageId);
  if (!srcPage) return { ok: false, reason: 'Source page "' + sourceLoc.pageId + '" was not found.' };
  if (!dstPage) return { ok: false, reason: 'Target page "' + targetLoc?.pageId + '" was not found.' };

  const srcParentPath = sourceLoc.path.slice(0, -1);
  const srcIdx = sourceLoc.path[sourceLoc.path.length - 1];
  const srcList = getContainerInApp(app, srcPage.id, srcParentPath);
  const block = srcList?.[srcIdx];
  if (!block) return { ok: false, reason: 'Source block could not be found.' };

  const dstContainerPath = Array.isArray(targetLoc.containerPath) ? targetLoc.containerPath : [];
  if (srcPage.id === dstPage.id && isPrefixPath(sourceLoc.path, dstContainerPath)) {
    return { ok: false, reason: 'Cannot move a layout container inside itself or one of its children.' };
  }

  const dstList = getContainerInApp(app, dstPage.id, dstContainerPath);
  if (!dstList) {
    return { ok: false, reason: 'Target container is not a layout block.' };
  }

  const blockDepth = subtreeMaxLayoutDepth(block);
  if (dstContainerPath.length + blockDepth > MAX_LAYOUT_NESTING_DEPTH) {
    return { ok: false, reason: 'Cannot nest layouts deeper than ' + MAX_LAYOUT_NESTING_DEPTH + ' levels.' };
  }

  if (dstPage.recordSource && block.type === 'workflow') {
    return { ok: false, reason: 'Cannot move a workflow queue onto a record detail page.' };
  }

  if (srcPage.id !== dstPage.id && srcParentPath.length === 0 && srcList.length <= 1) {
    return { ok: false, reason: 'Cannot move the only block off page "' + srcPage.title + '". Add another block first.' };
  }

  const note = srcPage.id !== dstPage.id
    ? 'Moved "' + (block.heading || block.title || block.id || block.type) + '" to "' + dstPage.title + '" with bindings preserved.'
    : null;
  return { ok: true, note };
}

export function moveBlockAcrossPages(app, sourceLoc, targetLoc) {
  const check = validateBlockDrop(app, sourceLoc, targetLoc);
  if (!check.ok) return { ok: false, error: check.reason, nextLocation: null };

  const srcParentPath = sourceLoc.path.slice(0, -1);
  const srcIdx = sourceLoc.path[sourceLoc.path.length - 1];
  const srcList = getContainerInApp(app, sourceLoc.pageId, srcParentPath);
  const [item] = srcList.splice(srcIdx, 1);

  const dstContainerPath = Array.isArray(targetLoc.containerPath) ? [...targetLoc.containerPath] : [];
  if (sourceLoc.pageId === targetLoc.pageId) {
    for (let d = 0; d < dstContainerPath.length; d++) {
      if (srcParentPath.length === d && dstContainerPath[d] > srcIdx) {
        dstContainerPath[d]--;
      }
    }
  }
  const dstList = getContainerInApp(app, targetLoc.pageId, dstContainerPath);
  let insertAt = Number.isInteger(targetLoc.index) ? targetLoc.index : dstList.length;
  if (sourceLoc.pageId === targetLoc.pageId && samePath(srcParentPath, dstContainerPath) && insertAt > srcIdx) {
    insertAt--;
  }
  insertAt = Math.max(0, Math.min(insertAt, dstList.length));
  dstList.splice(insertAt, 0, item);

  return {
    ok: true,
    note: check.note,
    nextLocation: {
      pageId: targetLoc.pageId,
      path: [...dstContainerPath, insertAt]
    }
  };
}

export function moveBlockKeyboard(app, sourceLoc, action) {
  if (!sourceLoc || !Array.isArray(sourceLoc.path) || !sourceLoc.path.length) {
    return { ok: false, error: 'Select a block first.' };
  }
  const parentPath = sourceLoc.path.slice(0, -1);
  const idx = sourceLoc.path[sourceLoc.path.length - 1];
  const list = getContainerInApp(app, sourceLoc.pageId, parentPath);
  if (!list || !list[idx]) return { ok: false, error: 'Selected block not found.' };

  if (action === 'up') {
    if (idx === 0) return { ok: false, error: 'Block is already at the top.' };
    return moveBlockAcrossPages(app, sourceLoc, { pageId: sourceLoc.pageId, containerPath: parentPath, index: idx - 1 });
  }
  if (action === 'down') {
    if (idx >= list.length - 1) return { ok: false, error: 'Block is already at the bottom.' };
    return moveBlockAcrossPages(app, sourceLoc, { pageId: sourceLoc.pageId, containerPath: parentPath, index: idx + 2 });
  }
  if (action === 'into-layout') {
    // Prefer previous sibling layout, otherwise next sibling layout
    const targetIdx = idx > 0 && list[idx - 1]?.type === 'layout'
      ? idx - 1
      : idx + 1 < list.length && list[idx + 1]?.type === 'layout'
        ? idx + 1
        : -1;
    if (targetIdx < 0) {
      return { ok: false, error: 'No adjacent layout container to nest this block inside.' };
    }
    const targetLayout = list[targetIdx];
    const insertAt = Array.isArray(targetLayout.blocks) ? targetLayout.blocks.length : 0;
    return moveBlockAcrossPages(app, sourceLoc, {
      pageId: sourceLoc.pageId,
      containerPath: [...parentPath, targetIdx],
      index: insertAt
    });
  }
  if (action === 'out-of-layout') {
    if (!parentPath.length) {
      return { ok: false, error: 'Block is already at the top level of the page.' };
    }
    const outerParent = parentPath.slice(0, -1);
    const layoutIdx = parentPath[parentPath.length - 1];
    return moveBlockAcrossPages(app, sourceLoc, {
      pageId: sourceLoc.pageId,
      containerPath: outerParent,
      index: layoutIdx + 1
    });
  }
  if (typeof action === 'string' && action.startsWith('to-page:')) {
    const targetPageId = action.slice('to-page:'.length);
    return moveBlockAcrossPages(app, sourceLoc, {
      pageId: targetPageId,
      containerPath: [],
      index: Number.MAX_SAFE_INTEGER
    });
  }
  return { ok: false, error: 'Unsupported move action: ' + String(action) };
}
