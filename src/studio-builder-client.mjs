const payloadEl = document.getElementById('sintheto-builder-data');
const payload = payloadEl ? JSON.parse(payloadEl.textContent || '{}') : {};
const starters = Array.isArray(payload.starters) ? payload.starters : [];
const starterMap = new Map(starters.map(item => [item.id, item]));

const starterSelect = document.getElementById('builder-starter-select');
const pagesListEl = document.getElementById('builder-pages-list');
const addPageBtn = document.getElementById('builder-add-page');
const paletteFilterEl = document.getElementById('builder-palette-filter');
const paletteGroupsEl = document.getElementById('builder-palette-groups');
const centerEl = document.getElementById('builder-canvas-region');
const canvasFrameEl = document.getElementById('builder-canvas-frame');
const canvasContentEl = document.getElementById('builder-canvas-content');
const flowPaneEl = document.getElementById('builder-flow-pane');
const compareBaselineEl = document.getElementById('builder-compare-baseline');
const compareOutputEl = document.getElementById('builder-compare-output');
const historyOutputEl = document.getElementById('builder-history-output');
const checkpointLabelEl = document.getElementById('builder-checkpoint-label');
const saveCheckpointBtn = document.getElementById('builder-save-checkpoint');
const releaseOutputEl = document.getElementById('builder-release-output');
const releasePreflightBtn = document.getElementById('builder-release-preflight');
const releaseStageBtn = document.getElementById('builder-release-stage');
const releasePublishBtn = document.getElementById('builder-release-publish');
const jsonBytesEl = document.getElementById('builder-json-bytes');
const validationBoxEl = document.getElementById('builder-validation-box');
const jsonOutputEl = document.getElementById('builder-json-output');
const inspectorEl = document.getElementById('builder-inspector');
const validityPillEl = document.getElementById('builder-validity');
const statusEl = document.getElementById('builder-status');
const undoBtn = document.getElementById('builder-undo');
const redoBtn = document.getElementById('builder-redo');
const genSamplesBtn = document.getElementById('builder-gen-samples');
const clearSamplesBtn = document.getElementById('builder-clear-samples');
const copyJsonBtn = document.getElementById('builder-copy-json');
const downloadJsonBtn = document.getElementById('builder-download-json');
const importBtn = document.getElementById('builder-import-btn');
const importInput = document.getElementById('builder-import-input');
const railTabButtons = [...document.querySelectorAll('[data-rail-tab]')];
const buildPanelEl = document.getElementById('builder-build-panel');
const dataPanelEl = document.getElementById('builder-data-panel');
const workflowsPanelEl = document.getElementById('builder-workflows-panel');
const saveServerBtn = document.getElementById('builder-save-server');
const openPreviewLink = document.getElementById('builder-open-preview');

const viewButtons = [...document.querySelectorAll('[data-view-mode]')];
const deviceButtons = [...document.querySelectorAll('[data-device-mode]')];
const themeButtons = [...document.querySelectorAll('[data-theme-mode]')];
const themePresetSelect = document.getElementById('builder-theme-preset');
const rolePreviewSelect = document.getElementById('builder-role-preview');

const THEME_PRESETS = payload.themePresets || {};

function resolveInitialStarter() {
  const hash = location.hash || '';
  const match = /starter=([a-z0-9-]+)/i.exec(hash);
  if (match && starterMap.has(match[1])) return match[1];
  const query = new URLSearchParams(location.search).get('starter');
  if (query && starterMap.has(query)) return query;
  return null;
}

const initialStarterId = resolveInitialStarter();
let starterKey = initialStarterId || (payload.initialDraft ? '__draft' : '__blank');
let blueprint = initialStarterId
  ? clone(starterMap.get(initialStarterId).definition)
  : payload.initialDraft
    ? clone(payload.initialDraft)
    : makeBlankApp();

const historyStore = createHistoryStore({ maxEntries: 50 });

const state = {
  activePageId: 'home',
  selectedPath: null,
  railTab: 'build',
  selectedEntityId: null,
  selectedWorkflowId: null,
  viewMode: 'split',
  deviceMode: 'desktop',
  themeMode: 'light',
  themePreset: 'default',
  previewRole: '',
  previewData: clearPreviewData(),
  previewSeed: 0,
  serverRevision: payload.revision ?? '',
  undoStack: historyStore.undoStack,
  redoStack: historyStore.redoStack,
  dragSource: null
};

function setStatus(message) {
  if (statusEl) statusEl.textContent = message;
}

const getPages = (app = blueprint) => getBlueprintPages(app);

function getActivePage(app = blueprint) {
  const page = findActivePage(app, state.activePageId);
  if (page && page.id !== state.activePageId) state.activePageId = page.id;
  return page;
}

const getContainerByPath = (containerPath = []) => getContainerInApp(blueprint, state.activePageId, containerPath);
const getBlockByPath = path => getBlockInApp(blueprint, state.activePageId, path);
const pruneRemovedEntityField = (entityId, fieldId, fallbackFieldId) =>
  pruneRemovedEntityFieldInApp(blueprint, entityId, fieldId, fallbackFieldId);
const pruneRemovedWorkflowState = (workflow, stateId) =>
  pruneRemovedWorkflowStateInApp(blueprint, workflow, stateId);

function commitMutation(mutator, nextSelectedPath = state.selectedPath) {
  historyStore.push({
    blueprint,
    activePageId: state.activePageId,
    selectedPath: state.selectedPath
  });
  mutator();
  state.selectedPath = nextSelectedPath;
  renderAll();
}

function undo() {
  const prev = historyStore.undo({
    blueprint,
    activePageId: state.activePageId,
    selectedPath: state.selectedPath
  });
  if (!prev) return;
  blueprint = prev.blueprint;
  state.activePageId = prev.activePageId;
  state.selectedPath = prev.selectedPath;
  renderAll();
  setStatus('Undid last change.');
}

function redo() {
  const next = historyStore.redo({
    blueprint,
    activePageId: state.activePageId,
    selectedPath: state.selectedPath
  });
  if (!next) return;
  blueprint = next.blueprint;
  state.activePageId = next.activePageId;
  state.selectedPath = next.selectedPath;
  renderAll();
  setStatus('Redid change.');
}

function insertNewComponent(type, containerPath = [], index = null) {
  let placedPath = null;
  commitMutation(() => {
    const page = getActivePage();
    const newBlock = createBlockForType(type, blueprint, page);
    const list = getContainerByPath(containerPath);
    if (!list) return;
    const at = index === null ? list.length : Math.max(0, Math.min(index, list.length));
    list.splice(at, 0, newBlock);
    placedPath = [...containerPath, at];
  });
  state.selectedPath = placedPath;
  renderAll();
  setStatus('Added ' + type + ' component.');
}

function moveBlockTo(sourcePath, targetContainerPath, targetIndex, targetPageId = state.activePageId) {
  const sourceLoc = { pageId: state.activePageId, path: sourcePath };
  const targetLoc = { pageId: targetPageId, containerPath: targetContainerPath, index: targetIndex };
  const check = validateBlockDrop(blueprint, sourceLoc, targetLoc);
  if (!check.ok) {
    setStatus(check.reason);
    return false;
  }
  let nextLoc = null;
  commitMutation(() => {
    const res = moveBlockAcrossPages(blueprint, sourceLoc, targetLoc);
    if (res.ok) nextLoc = res.nextLocation;
  });
  if (nextLoc) {
    state.activePageId = nextLoc.pageId;
    state.selectedPath = nextLoc.path;
  }
  renderAll();
  setStatus(check.note || 'Moved component.');
  return true;
}

function handleKeyboardMove(path, action) {
  const sourceLoc = { pageId: state.activePageId, path };
  const probe = moveBlockKeyboard(clone(blueprint), sourceLoc, action);
  if (!probe.ok) {
    setStatus(probe.error);
    return;
  }
  let nextLoc = null;
  commitMutation(() => {
    const res = moveBlockKeyboard(blueprint, sourceLoc, action);
    if (res.ok) nextLoc = res.nextLocation;
  });
  if (nextLoc) {
    state.activePageId = nextLoc.pageId;
    state.selectedPath = nextLoc.path;
    renderAll();
    setStatus(probe.note || 'Moved component.');
  }
}

function nudgeBlock(path, delta) {
  const parentPath = path.slice(0, -1);
  const idx = path[path.length - 1];
  const list = getContainerByPath(parentPath);
  if (!list) return;
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= list.length) return;
  commitMutation(() => {
    const [item] = list.splice(idx, 1);
    list.splice(nextIdx, 0, item);
  }, [...parentPath, nextIdx]);
  setStatus(delta < 0 ? 'Moved component up.' : 'Moved component down.');
}

function duplicateBlock(path) {
  const parentPath = path.slice(0, -1);
  const idx = path[path.length - 1];
  const list = getContainerByPath(parentPath);
  if (!list || !list[idx]) return;
  commitMutation(() => {
    const copy = clone(list[idx]);
    const existing = collectActionIds(blueprint);
    const reassignIds = blk => {
      if (blk && typeof blk.id === 'string') {
        blk.id = toSlug(blk.id, existing, 'block');
        existing.add(blk.id);
      }
      if (blk?.type === 'layout' && Array.isArray(blk.blocks)) {
        blk.blocks.forEach(reassignIds);
      }
    };
    reassignIds(copy);
    list.splice(idx + 1, 0, copy);
  }, [...parentPath, idx + 1]);
  setStatus('Duplicated component.');
}

function deleteBlock(path) {
  const parentPath = path.slice(0, -1);
  const idx = path[path.length - 1];
  const list = getContainerByPath(parentPath);
  if (!list || idx < 0 || idx >= list.length) return;
  commitMutation(() => {
    list.splice(idx, 1);
  }, null);
  setStatus('Deleted component.');
}

function makeDropZone(containerPath, insertIndex, emptyLabel = null) {
  const zone = document.createElement('div');
  zone.className = 'builder-dropzone' + (emptyLabel ? ' is-empty-zone' : '');
  if (emptyLabel) zone.textContent = emptyLabel;
  zone.addEventListener('dragover', event => {
    event.preventDefault();
    event.dataTransfer.dropEffect = state.dragSource?.kind === 'palette' ? 'copy' : 'move';
    zone.classList.add('is-drop-target');
  });
  zone.addEventListener('dragleave', () => {
    zone.classList.remove('is-drop-target');
  });
  zone.addEventListener('drop', event => {
    event.preventDefault();
    zone.classList.remove('is-drop-target');
    const paletteType = event.dataTransfer.getData('application/x-sintheto-palette');
    const rawBlockPath = event.dataTransfer.getData('application/x-sintheto-block');
    if (paletteType) {
      insertNewComponent(paletteType, containerPath, insertIndex);
    } else if (rawBlockPath) {
      try {
        const srcPath = JSON.parse(rawBlockPath);
        moveBlockTo(srcPath, containerPath, insertIndex);
      } catch {
        // Ignore malformed drag payload
      }
    }
    state.dragSource = null;
  });
  return zone;
}

function renderBlockList(blocks, containerPath) {
  const stack = document.createElement('div');
  stack.className = 'canvas-stack';

  if (!blocks.length) {
    stack.appendChild(makeDropZone(containerPath, 0, 'Drop a component here'));
    return stack;
  }

  for (let i = 0; i < blocks.length; i++) {
    stack.appendChild(makeDropZone(containerPath, i));
    const block = blocks[i];
    const path = [...containerPath, i];

    const rolePreview = evaluateRolePreview(blueprint, state.previewRole);
    const roleHiddenWf = rolePreview.active && block.type === 'workflow' &&
      rolePreview.workflows.some(w => w.id === block.id && w.hidden);
    const card = document.createElement('div');
    card.className = 'canvas-block' +
      (samePath(state.selectedPath, path) ? ' is-selected' : '') +
      (roleHiddenWf ? ' is-role-hidden' : '');
    card.draggable = true;
    card.tabIndex = 0;
    card.setAttribute('data-block-path', JSON.stringify(path));

    card.addEventListener('click', event => {
      if (event.target.closest('.canvas-block-actions')) return;
      event.stopPropagation();
      state.selectedPath = path;
      renderAll();
    });
    card.addEventListener('keydown', event => {
      if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault();
        event.stopPropagation();
        const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowRight: 'into-layout', ArrowLeft: 'out-of-layout' };
        handleKeyboardMove(path, map[event.key]);
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        if (event.target !== card) return;
        event.preventDefault();
        state.selectedPath = path;
        renderAll();
      }
    });
    card.addEventListener('dragstart', event => {
      event.stopPropagation();
      state.dragSource = { kind: 'block', path };
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-sintheto-block', JSON.stringify(path));
    });
    card.addEventListener('dragend', () => {
      state.dragSource = null;
      document.querySelectorAll('.is-drop-target').forEach(el => el.classList.remove('is-drop-target'));
    });

    const head = document.createElement('div');
    head.className = 'canvas-block-head';

    const meta = document.createElement('div');
    meta.className = 'canvas-block-meta';
    const tag = document.createElement('span');
    tag.className = 'canvas-type-tag';
    tag.textContent = block.type;
    const title = document.createElement('h3');
    title.className = 'canvas-block-title';
    title.textContent = block.heading || block.list?.heading || block.title || block.id || block.type;
    meta.append(tag, title);

    const actions = document.createElement('div');
    actions.className = 'canvas-block-actions';

    const mkBtn = (label, ariaLabel, disabled, onClick) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm';
      btn.textContent = label;
      btn.setAttribute('aria-label', ariaLabel);
      btn.disabled = disabled;
      btn.addEventListener('click', event => {
        event.stopPropagation();
        onClick();
      });
      return btn;
    };

    const blockName = title.textContent;
    actions.append(
      mkBtn('Up', 'Move ' + blockName + ' up', i === 0, () => nudgeBlock(path, -1)),
      mkBtn('Down', 'Move ' + blockName + ' down', i === blocks.length - 1, () => nudgeBlock(path, 1)),
      mkBtn('Copy', 'Duplicate ' + blockName, false, () => duplicateBlock(path)),
      mkBtn('Delete', 'Delete ' + blockName, false, () => deleteBlock(path))
    );

    head.append(meta, actions);
    card.appendChild(head);

    const summary = summarizeBlock(block);
    if (summary && !['text', 'content-page', 'operations-overview'].includes(block.type)) {
      const p = document.createElement('p');
      p.className = 'canvas-block-summary';
      p.textContent = summary;
      card.appendChild(p);
    }

    if (block.type === 'layout') {
      const childWrap = document.createElement('div');
      childWrap.className = 'canvas-block-children' + (block.mode === 'regions' ? ' preview-regions' : '');
      childWrap.appendChild(renderBlockList(Array.isArray(block.blocks) ? block.blocks : [], path));
      card.appendChild(childWrap);
    } else {
      const previewEl = renderBlockPreview(block);
      if (previewEl) card.appendChild(previewEl);
    }

    stack.appendChild(card);
  }

  stack.appendChild(makeDropZone(containerPath, blocks.length));
  return stack;
}

function navigateToPage(pageId, { openCanvas = false } = {}) {
  const target = getPages().find(p => p.id === pageId);
  if (!target) return;
  state.activePageId = pageId;
  state.selectedPath = null;
  if (openCanvas && state.viewMode === 'flow') state.viewMode = 'split';
  renderAll();
  setStatus('Opened page ' + target.title + '.');
}

function addNewPage() {
  let newPageId = null;
  commitMutation(() => {
    const pages = ensureMultiPage(blueprint);
    const title = 'Page ' + (pages.length + 1);
    newPageId = toSlug('page-' + (pages.length + 1), new Set(pages.map(p => p.id)), 'page');
    pages.push({
      id: newPageId,
      title,
      blocks: [{ type: 'text', heading: title, body: 'Add components to this page from the left palette.' }]
    });
  }, null);
  if (newPageId) {
    state.activePageId = newPageId;
    renderAll();
    setStatus('Added new page.');
  }
}

function renderPagesRail() {
  renderPagesRailView({
    pagesListEl,
    pages: getPages(),
    activePage: getActivePage(),
    onSelect: id => navigateToPage(id),
    onReorder: (id, delta) => {
      commitMutation(() => { reorderPage(blueprint, id, delta); }, null);
      setStatus('Updated page order.');
    },
    onRemove: page => {
      commitMutation(() => {
        removePageAndCleanRefs(blueprint, page.id);
        if (state.activePageId === page.id) state.activePageId = 'home';
      }, null);
      setStatus('Removed page ' + page.title + '.');
    },
    onDropBlock: (srcPath, targetPageId) => {
      moveBlockTo(srcPath, [], Number.MAX_SAFE_INTEGER, targetPageId);
    }
  });
}

function renderCanvas() {
  const activePage = getActivePage();
  applyCanvasTheme();

  canvasContentEl.dataset.presentation = blueprint.presentation || '';
  canvasContentEl.textContent = '';
  canvasContentEl.appendChild(renderCanvasNavBar(blueprint, activePage, id => navigateToPage(id)));

  const header = document.createElement('div');
  header.className = 'canvas-app-header';
  const h1 = document.createElement('h1');
  h1.textContent = blueprint.title + ' / ' + activePage.title;
  const sub = document.createElement('span');
  sub.className = 'canvas-app-sub';
  sub.textContent = activePage.recordSource
    ? 'Detail route for workflow "' + activePage.recordSource + '"'
    : 'Page ID: ' + activePage.id;
  header.append(h1, sub);
  canvasContentEl.appendChild(header);

  const roleBanner = renderRolePreviewBanner(evaluateRolePreview(blueprint, state.previewRole));
  if (roleBanner) canvasContentEl.appendChild(roleBanner);

  canvasContentEl.appendChild(renderBlockList(activePage.blocks || [], []));
}

function renderJsonPane() {
  const jsonText = JSON.stringify(blueprint, null, 2);
  jsonOutputEl.textContent = jsonText;

  const installedCaps = payload.localMode && Array.isArray(payload.installedCapabilities)
    ? payload.installedCapabilities
    : null;
  const { errors, bytes } = validateDraft(blueprint, installedCaps);
  const kib = (bytes / 1024).toFixed(1);
  jsonBytesEl.textContent = kib + ' KiB / 128 KiB';

  validationBoxEl.className = 'validation-box ' + (errors.length ? 'is-invalid' : 'is-valid');
  validationBoxEl.textContent = '';
  const summary = document.createElement('strong');
  if (errors.length === 0) {
    summary.textContent = 'Valid v1 blueprint';
    validationBoxEl.appendChild(summary);
    validityPillEl.className = 'validity-pill is-valid';
    validityPillEl.textContent = 'Valid v1';
  } else {
    summary.textContent = errors.length + ' validation issue(s):';
    validationBoxEl.appendChild(summary);
    const ul = document.createElement('ul');
    for (const err of errors) {
      const li = document.createElement('li');
      li.textContent = err;
      ul.appendChild(li);
    }
    validationBoxEl.appendChild(ul);
    validityPillEl.className = 'validity-pill is-invalid';
    validityPillEl.textContent = errors.length + ' issue(s)';
  }
}

function renderRailTabs() {
  for (const btn of railTabButtons) {
    btn.setAttribute('aria-selected', String(btn.dataset.railTab === state.railTab));
  }
  if (buildPanelEl) buildPanelEl.hidden = state.railTab !== 'build';
  if (dataPanelEl) dataPanelEl.hidden = state.railTab !== 'data';
  if (workflowsPanelEl) workflowsPanelEl.hidden = state.railTab !== 'workflows';
}

function renderToolbarControls() {
  if (starterSelect) starterSelect.value = starterMap.has(starterKey) ? starterKey : '__blank';
  undoBtn.disabled = state.undoStack.length === 0;
  redoBtn.disabled = state.redoStack.length === 0;

  centerEl.className = 'builder-center mode-' + state.viewMode;
  for (const btn of viewButtons) {
    btn.setAttribute('aria-pressed', String(btn.dataset.viewMode === state.viewMode));
  }
  for (const btn of deviceButtons) {
    btn.setAttribute('aria-pressed', String(btn.dataset.deviceMode === state.deviceMode));
  }
  for (const btn of themeButtons) {
    btn.setAttribute('aria-pressed', String(btn.dataset.themeMode === state.themeMode));
  }
  if (themePresetSelect) themePresetSelect.value = state.themePreset;
  if (rolePreviewSelect) {
    const roles = collectBlueprintRoles(blueprint);
    if (state.previewRole && !roles.includes(state.previewRole)) state.previewRole = '';
    rolePreviewSelect.textContent = '';
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'All roles';
    rolePreviewSelect.appendChild(allOpt);
    for (const role of roles) {
      const opt = document.createElement('option');
      opt.value = role;
      opt.textContent = role;
      rolePreviewSelect.appendChild(opt);
    }
    rolePreviewSelect.value = state.previewRole;
  }
}

function renderAll() {
  renderRailTabs();
  renderToolbarControls();
  renderPagesRail();
  renderDataPanel();
  renderWorkflowsPanel();
  renderCanvas();
  renderFlowView(flowPaneEl, blueprint, state.activePageId, { onNavigate: navigateToPage, onAddPage: addNewPage });
  renderJsonPane();
  renderInspector();
}

for (const tabBtn of railTabButtons) {
  tabBtn.addEventListener('click', () => {
    state.railTab = tabBtn.dataset.railTab;
    renderRailTabs();
  });
}

if (starterSelect) {
  starterSelect.addEventListener('change', () => {
    const next = starterSelect.value;
    commitMutation(() => {
      if (next === '__blank') {
        starterKey = '__blank';
        blueprint = makeBlankApp();
      } else if (starterMap.has(next)) {
        starterKey = next;
        blueprint = clone(starterMap.get(next).definition);
      }
      state.activePageId = 'home';
    }, null);
    setStatus('Loaded ' + blueprint.title + '.');
  });
}

async function refreshComparePane() {
  if (!compareOutputEl) return;
  if (!payload.localMode || !payload.comparePath) {
    compareOutputEl.textContent = 'Version comparison requires a local Studio server.';
    return;
  }
  compareOutputEl.textContent = 'Comparing blueprint...';
  try {
    const baseline = compareBaselineEl?.value || 'saved';
    const { ok, data } = await compareDraftOnServer({
      comparePath: payload.comparePath,
      definition: blueprint,
      baseline
    });
    compareOutputEl.textContent = '';
    if (!ok) {
      compareOutputEl.textContent = data?.error || 'Could not compare blueprint versions.';
      return;
    }
    const header = document.createElement('p');
    header.className = 'inspector-note';
    header.textContent = 'Baseline: ' + data.baselineLabel + ' · ' + data.summary.totalChanges + ' change(s) detected.';
    compareOutputEl.appendChild(header);
    for (const grp of data.summary.groups) {
      const box = document.createElement('div');
      box.className = 'compare-group';
      const h = document.createElement('h3');
      h.textContent = grp.group + ' (' + grp.items.length + ')';
      box.appendChild(h);
      if (!grp.items.length) {
        const none = document.createElement('p');
        none.className = 'inspector-note';
        none.textContent = 'No changes.';
        box.appendChild(none);
      } else {
        const ul = document.createElement('ul');
        for (const item of grp.items) {
          const li = document.createElement('li');
          li.textContent = item.kind + ': ' + item.label + (item.where ? ' (page ' + item.where + ')' : '');
          ul.appendChild(li);
        }
        box.appendChild(ul);
      }
      compareOutputEl.appendChild(box);
    }
  } catch {
    compareOutputEl.textContent = 'Network error while comparing blueprint versions.';
  }
}

async function refreshHistoryPane() {
  if (!historyOutputEl) return;
  if (!payload.draftsEnabled || !payload.historyPath) {
    historyOutputEl.textContent = 'Start Studio with --draft-dir to persist editing history across sessions.';
    return;
  }
  try {
    const { ok, data } = await fetchBuilderHistory({ historyPath: payload.historyPath });
    historyOutputEl.textContent = '';
    if (!ok) {
      historyOutputEl.textContent = data?.error || 'Could not load editing history.';
      return;
    }
    if (data.revision) state.serverRevision = data.revision;
    if (data.active) {
      const head = document.createElement('p');
      head.className = 'inspector-note';
      head.textContent = 'Active draft: ' + data.active.name + ' · rev ' + data.active.revision + (data.active.label ? ' (' + data.active.label + ')' : '');
      historyOutputEl.appendChild(head);
    }
    const revHead = document.createElement('h3');
    revHead.textContent = 'Prior revisions (' + (data.history?.length || 0) + ')';
    historyOutputEl.appendChild(revHead);
    for (const item of data.history ?? []) {
      const row = document.createElement('div');
      row.className = 'history-item';
      const txt = document.createElement('span');
      txt.textContent = 'rev ' + item.revision + ' · ' + (item.label || item.title);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm';
      btn.textContent = 'Restore';
      btn.addEventListener('click', async () => {
        const res = await restoreBuilderRevision({
          restoreRevisionPath: payload.restoreRevisionPath,
          targetRevision: item.revision,
          revision: state.serverRevision
        });
        if (!res.ok) { setStatus(res.data?.error || 'Could not restore revision.'); return; }
        blueprint = clone(res.data.definition);
        state.serverRevision = res.data.revision;
        renderAll();
        refreshHistoryPane();
        setStatus('Restored revision ' + item.revision + '.');
      });
      row.append(txt, btn);
      historyOutputEl.appendChild(row);
    }
    const dHead = document.createElement('h3');
    dHead.textContent = 'Saved drafts (' + (data.drafts?.length || 0) + ')';
    historyOutputEl.appendChild(dHead);
    for (const d of data.drafts ?? []) {
      const row = document.createElement('div');
      row.className = 'history-item';
      const txt = document.createElement('span');
      txt.textContent = d.name + ' · rev ' + d.revision + (d.label ? ' (' + d.label + ')' : '');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm';
      btn.textContent = 'Open';
      btn.addEventListener('click', async () => {
        const res = await openBuilderDraft({
          openDraftPath: payload.openDraftPath,
          draftId: d.id,
          revision: state.serverRevision
        });
        if (!res.ok) { setStatus(res.data?.error || 'Could not open draft.'); return; }
        blueprint = clone(res.data.definition);
        state.serverRevision = res.data.revision;
        state.activePageId = 'home';
        renderAll();
        refreshHistoryPane();
        setStatus('Opened draft "' + d.name + '".');
      });
      row.append(txt, btn);
      historyOutputEl.appendChild(row);
    }
  } catch {
    historyOutputEl.textContent = 'Network error while loading editing history.';
  }
}

if (saveCheckpointBtn) {
  saveCheckpointBtn.addEventListener('click', async () => {
    if (!payload.draftsEnabled || !payload.checkpointPath) {
      setStatus('Start Studio with --draft-dir to save checkpoints.');
      return;
    }
    const label = checkpointLabelEl?.value?.trim() || 'Checkpoint';
    const res = await saveBuilderCheckpoint({
      checkpointPath: payload.checkpointPath,
      definition: blueprint,
      revision: state.serverRevision,
      name: blueprint.title,
      label
    });
    if (!res.ok) {
      setStatus(res.data?.error || 'Could not save checkpoint.');
      return;
    }
    state.serverRevision = res.data.revision;
    if (checkpointLabelEl) checkpointLabelEl.value = '';
    refreshHistoryPane();
    setStatus('Saved checkpoint "' + label + '" (rev ' + res.data.draft.revision + ').');
  });
}

async function refreshReleasePane() {
  if (!releaseOutputEl) return;
  if (!payload.releaseEnabled || !payload.releasePath) {
    releaseOutputEl.textContent = 'Start Studio with --release-dir <directory> (and optionally --data-dir <directory>) to manage releases and rollbacks.';
    return;
  }
  try {
    const { ok, data } = await fetchBuilderReleaseStatus({ releasePath: payload.releasePath });
    releaseOutputEl.textContent = '';
    if (!ok) {
      releaseOutputEl.textContent = (data?.error || 'Release status unavailable.') + (data?.recovery ? ' ' + data.recovery : '');
      return;
    }
    const status = data.status || {};
    const active = document.createElement('p');
    active.className = 'inspector-note';
    active.textContent = 'Active release: ' + (status.active || 'none') + (status.reviewRequired ? ' · Two-person review required' : '');
    releaseOutputEl.appendChild(active);
    if (status.pendingReview) {
      const box = document.createElement('div');
      box.className = 'history-item';
      const lbl = document.createElement('span');
      lbl.textContent = 'Pending ' + status.pendingReview.type + ' review: ' + status.pendingReview.id;
      const approveBtn = document.createElement('button');
      approveBtn.type = 'button';
      approveBtn.className = 'btn btn-sm btn-primary';
      approveBtn.textContent = 'Approve';
      approveBtn.addEventListener('click', async () => {
        const res = await runBuilderReleaseAction({
          releasePath: payload.releasePath,
          action: 'approve',
          reviewId: status.pendingReview.id
        });
        setStatus(res.ok ? 'Approved and activated release.' : ((res.data?.error || 'Approval rejected.') + (res.data?.recovery ? ' ' + res.data.recovery : '')));
        refreshReleasePane();
      });
      box.append(lbl, approveBtn);
      releaseOutputEl.appendChild(box);
    }
    for (const rel of status.releases ?? []) {
      const row = document.createElement('div');
      row.className = 'history-item';
      const txt = document.createElement('span');
      txt.textContent = rel.id.slice(0, 12) + ' · ' + (rel.apps || []).join(', ') + (rel.id === status.active ? ' (active)' : '');
      row.appendChild(txt);
      if (rel.id !== status.active) {
        const rbBtn = document.createElement('button');
        rbBtn.type = 'button';
        rbBtn.className = 'btn btn-sm';
        rbBtn.textContent = status.reviewRequired ? 'Stage rollback' : 'Roll back';
        rbBtn.addEventListener('click', async () => {
          const res = await runBuilderReleaseAction({
            releasePath: payload.releasePath,
            action: status.reviewRequired ? 'stage-rollback' : 'rollback',
            releaseId: rel.id
          });
          setStatus(res.ok ? 'Rollback action completed.' : ((res.data?.error || 'Rollback failed.') + (res.data?.recovery ? ' ' + res.data.recovery : '')));
          refreshReleasePane();
        });
        row.appendChild(rbBtn);
      }
      releaseOutputEl.appendChild(row);
    }
  } catch {
    releaseOutputEl.textContent = 'Network error while loading release status.';
  }
}

for (const [btn, action] of [
  [releasePreflightBtn, 'preflight'],
  [releaseStageBtn, 'stage'],
  [releasePublishBtn, 'publish']
]) {
  if (!btn) continue;
  btn.addEventListener('click', async () => {
    if (!payload.releaseEnabled || !payload.releasePath) {
      setStatus('Start Studio with --release-dir <directory> to run release actions.');
      return;
    }
    const res = await runBuilderReleaseAction({
      releasePath: payload.releasePath,
      action,
      definition: blueprint
    });
    setStatus(res.ok
      ? 'Release ' + action + ' succeeded.'
      : ((res.data?.error || 'Release ' + action + ' failed.') + (res.data?.recovery ? ' ' + res.data.recovery : '')));
    refreshReleasePane();
  });
}

for (const btn of viewButtons) {
  btn.addEventListener('click', () => {
    state.viewMode = btn.dataset.viewMode;
    renderToolbarControls();
    if (state.viewMode === 'compare') refreshComparePane();
    if (state.viewMode === 'history') refreshHistoryPane();
    if (state.viewMode === 'release') refreshReleasePane();
  });
}

if (compareBaselineEl) {
  compareBaselineEl.addEventListener('change', () => {
    if (state.viewMode === 'compare') refreshComparePane();
  });
}

for (const btn of deviceButtons) {
  btn.addEventListener('click', () => {
    state.deviceMode = btn.dataset.deviceMode;
    renderAll();
  });
}

for (const btn of themeButtons) {
  btn.addEventListener('click', () => {
    state.themeMode = btn.dataset.themeMode;
    if (state.themeMode === 'light' && state.themePreset === 'midnight') {
      state.themePreset = 'default';
    }
    renderAll();
  });
}

if (themePresetSelect) {
  themePresetSelect.addEventListener('change', () => {
    state.themePreset = themePresetSelect.value;
    if (state.themePreset === 'midnight') state.themeMode = 'dark';
    else if (state.themeMode === 'dark') state.themeMode = 'light';
    renderAll();
    setStatus('Applied ' + state.themePreset + ' preview theme.');
  });
}

if (rolePreviewSelect) {
  rolePreviewSelect.addEventListener('change', () => {
    state.previewRole = rolePreviewSelect.value;
    renderAll();
    setStatus(state.previewRole ? 'Previewing as role ' + state.previewRole + '.' : 'Showing all roles.');
  });
}

undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);
if (genSamplesBtn) {
  genSamplesBtn.addEventListener('click', () => {
    state.previewSeed += 1;
    state.previewData = generateFictionalPreviewData(blueprint, { seed: state.previewSeed });
    genSamplesBtn.textContent = 'Regenerate samples';
    if (clearSamplesBtn) clearSamplesBtn.hidden = false;
    const entCount = Object.values(state.previewData.entities).reduce((n, rows) => n + rows.length, 0);
    const wfCount = Object.values(state.previewData.workflows).reduce((n, rows) => n + rows.length, 0);
    renderAll();
    setStatus('Generated ' + entCount + ' entity and ' + wfCount + ' workflow fictional preview records (seed ' + state.previewSeed + '). Not saved to published data.');
  });
}
if (clearSamplesBtn) {
  clearSamplesBtn.addEventListener('click', () => {
    state.previewData = clearPreviewData();
    if (genSamplesBtn) genSamplesBtn.textContent = 'Generate samples';
    clearSamplesBtn.hidden = true;
    renderAll();
    setStatus('Cleared fictional preview data.');
  });
}
addPageBtn.addEventListener('click', addNewPage);

if (paletteFilterEl && paletteGroupsEl) {
  paletteFilterEl.addEventListener('input', () => {
    const q = paletteFilterEl.value.trim().toLowerCase();
    for (const group of paletteGroupsEl.querySelectorAll('.palette-group')) {
      let visible = 0;
      for (const item of group.querySelectorAll('.palette-item')) {
        const match = !q || item.textContent.toLowerCase().includes(q) || item.dataset.paletteType.includes(q);
        item.hidden = !match;
        if (match) visible++;
      }
      group.hidden = visible === 0;
    }
  });
}

for (const item of document.querySelectorAll('.palette-item')) {
  item.addEventListener('dragstart', event => {
    const type = item.dataset.paletteType;
    state.dragSource = { kind: 'palette', type };
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setData('application/x-sintheto-palette', type);
  });
  item.addEventListener('dragend', () => {
    state.dragSource = null;
    document.querySelectorAll('.is-drop-target').forEach(el => el.classList.remove('is-drop-target'));
  });
  item.addEventListener('click', () => {
    insertNewComponent(item.dataset.paletteType, []);
  });
}

copyJsonBtn.addEventListener('click', async () => {
  try {
    await copyBlueprintJson(blueprint);
    setStatus('Copied JSON blueprint.');
  } catch {
    setStatus('Copy failed in this browser.');
  }
});

if (saveServerBtn && payload.localMode && payload.savePath) {
  saveServerBtn.addEventListener('click', async () => {
    saveServerBtn.disabled = true;
    setStatus('Validating and saving to Studio...');
    try {
      const { ok, status, data } = await saveDraftToServer({
        savePath: payload.savePath,
        definition: blueprint,
        revision: state.serverRevision
      });
      if (!ok) {
        validityPillEl.className = 'validity-pill is-invalid';
        validityPillEl.textContent = status === 409 ? 'Revision conflict' : 'Validation error';
        validationBoxEl.className = 'validation-box is-invalid';
        validationBoxEl.textContent = '';
        const strong = document.createElement('strong');
        strong.textContent = data.error || 'Server rejected blueprint save.';
        validationBoxEl.appendChild(strong);
        if (Array.isArray(data.diagnostics) && data.diagnostics.length && typeof renderInlineDiagnostics === 'function') {
          renderInlineDiagnostics(validationBoxEl, blueprint, data.diagnostics, {
            onJump: target => {
              if (target.pageId) state.activePageId = target.pageId;
              if (target.blockPath) state.selectedPath = target.blockPath;
              if (target.entityId) state.selectedEntityId = target.entityId;
              if (target.workflowId) state.selectedWorkflowId = target.workflowId;
              state.railTab = target.railTab || 'build';
              renderAll();
              if (target.fieldKey && inspectorEl) {
                const match = [...inspectorEl.querySelectorAll('label')].find(l => l.textContent.toLowerCase().includes(target.fieldKey.toLowerCase()));
                const input = match?.htmlFor ? document.getElementById(match.htmlFor) : null;
                if (input) {
                  input.classList.add('is-field-invalid');
                  input.focus();
                }
              }
            },
            onApplyRepair: repair => {
              commitMutation(() => { repair.apply(blueprint); });
              setStatus('Applied repair: ' + repair.label + '. Use Undo to revert.');
            }
          });
        }
        setStatus(data.error || 'Could not save to Studio.');
        return;
      }
      state.serverRevision = data.revision;
      if (openPreviewLink && data.previewHref) {
        openPreviewLink.href = data.previewHref;
        openPreviewLink.hidden = false;
      }
      validityPillEl.className = 'validity-pill is-valid';
      validityPillEl.textContent = 'Saved v1';
      validationBoxEl.className = 'validation-box is-valid';
      validationBoxEl.textContent = '';
      const strong = document.createElement('strong');
      strong.textContent = 'Saved and verified by Sintheto runtime.';
      validationBoxEl.appendChild(strong);
      setStatus('Saved "' + blueprint.title + '" to Studio.');
    } catch {
      setStatus('Network error while saving to Studio.');
    } finally {
      saveServerBtn.disabled = false;
    }
  });
}

downloadJsonBtn.addEventListener('click', () => {
  const filename = downloadBlueprintJson(blueprint);
  setStatus('Downloaded ' + filename + '.');
});

importBtn.addEventListener('click', () => importInput.click());
importInput.addEventListener('change', async () => {
  const file = importInput.files?.[0];
  importInput.value = '';
  if (!file) return;
  try {
    const parsed = await readImportedBlueprintFile(file);
    commitMutation(() => {
      blueprint = parsed;
      starterKey = '__custom';
      state.activePageId = 'home';
    }, null);
    setStatus('Imported ' + file.name + '.');
  } catch (error) {
    setStatus('Import error: ' + error.message);
  }
});

document.addEventListener('keydown', event => {
  if (!(event.metaKey || event.ctrlKey)) return;
  if (event.target.matches('input,textarea,select')) return;
  if (event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
  }
});

canvasFrameEl.addEventListener('click', event => {
  if (event.target === canvasFrameEl || event.target === canvasContentEl) {
    state.selectedPath = null;
    renderAll();
  }
});

renderAll();
