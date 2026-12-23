import { getBlueprintPages, validatePageFlows } from './studio-builder-flow.mjs';

export const SLUG_RE = /^[a-z][a-z0-9-]{0,47}$/;
export const MAX_CORE_BYTES = 131072;
export const textEncoder = new TextEncoder();

export function clone(value) {
  return structuredClone(value);
}

export function makeBlankApp() {
  return {
    version: 1,
    id: 'custom-app',
    title: 'Custom Operations App',
    blocks: [
      {
        type: 'text',
        heading: 'Welcome',
        body: 'Drag components from the left palette or click any component to start building.'
      }
    ]
  };
}

export function toSlug(input, existingSet, fallback = 'item') {
  const base = String(input || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .slice(0, 48)
    .replace(/-+$/, '') || fallback;
  if (!existingSet || !existingSet.has(base)) return base;
  for (let i = 2; ; i++) {
    const suffix = '-' + i;
    const candidate = base.slice(0, 48 - suffix.length) + suffix;
    if (!existingSet.has(candidate)) return candidate;
  }
}

export const getPagesOf = app => getBlueprintPages(app);

export function ensureMultiPage(app) {
  if (Array.isArray(app.pages)) return app.pages;
  const homeBlocks = Array.isArray(app.blocks) ? app.blocks : [];
  app.pages = [{ id: 'home', title: app.title || 'Home', blocks: homeBlocks }];
  delete app.blocks;
  return app.pages;
}

export function findActivePage(app, activePageId) {
  const pages = getBlueprintPages(app);
  return pages.find(page => page.id === activePageId) || pages[0];
}

export function* walkBlockEntries(blocks, pathPrefix = []) {
  if (!Array.isArray(blocks)) return;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const path = [...pathPrefix, i];
    yield { block, path };
    if (block?.type === 'layout' && Array.isArray(block.blocks)) {
      yield* walkBlockEntries(block.blocks, path);
    }
  }
}

export function collectActionIds(app) {
  const ids = new Set();
  for (const page of getBlueprintPages(app)) {
    for (const { block } of walkBlockEntries(page.blocks)) {
      if (typeof block?.id === 'string') ids.add(block.id);
    }
  }
  return ids;
}

export function collectWorkflows(app) {
  const workflows = [];
  for (const page of getBlueprintPages(app)) {
    for (const { block } of walkBlockEntries(page.blocks)) {
      if (block?.type === 'workflow') workflows.push({ block, page });
    }
  }
  return workflows;
}

export function getContainerInApp(app, activePageId, containerPath = []) {
  const page = findActivePage(app, activePageId);
  if (!page) return null;
  let blocks = Array.isArray(app.pages) ? page.blocks : (app.blocks ??= []);
  for (const idx of containerPath) {
    const parent = blocks[idx];
    if (!parent || parent.type !== 'layout') return null;
    if (!Array.isArray(parent.blocks)) parent.blocks = [];
    blocks = parent.blocks;
  }
  return blocks;
}

export function getBlockInApp(app, activePageId, path) {
  if (!Array.isArray(path) || !path.length) return null;
  const container = getContainerInApp(app, activePageId, path.slice(0, -1));
  return container?.[path[path.length - 1]] ?? null;
}

export function samePath(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

export function isPrefixPath(prefix, candidate) {
  if (prefix.length > candidate.length) return false;
  return prefix.every((v, i) => v === candidate[i]);
}

export function createHistoryStore({ maxEntries = 50 } = {}) {
  const undoStack = [];
  const redoStack = [];
  return {
    undoStack,
    redoStack,
    push(snapshot) {
      undoStack.push({
        blueprint: clone(snapshot.blueprint),
        activePageId: snapshot.activePageId,
        selectedPath: snapshot.selectedPath ? [...snapshot.selectedPath] : null
      });
      if (undoStack.length > maxEntries) undoStack.shift();
      redoStack.length = 0;
    },
    undo(current) {
      if (!undoStack.length) return null;
      const prev = undoStack.pop();
      redoStack.push({
        blueprint: clone(current.blueprint),
        activePageId: current.activePageId,
        selectedPath: current.selectedPath ? [...current.selectedPath] : null
      });
      return prev;
    },
    redo(current) {
      if (!redoStack.length) return null;
      const next = redoStack.pop();
      undoStack.push({
        blueprint: clone(current.blueprint),
        activePageId: current.activePageId,
        selectedPath: current.selectedPath ? [...current.selectedPath] : null
      });
      return next;
    }
  };
}


export function ensureEntity(app, preferredId = 'items', preferredLabel = 'Work Items') {
  if (!Array.isArray(app.entities)) app.entities = [];
  if (app.entities.length) return app.entities[0];
  const entityId = toSlug(preferredId, new Set(), 'items');
  const entity = {
    id: entityId,
    label: preferredLabel,
    fields: [
      { id: 'name', label: 'Name', type: 'text', required: true },
      { id: 'category', label: 'Category', type: 'text' },
      { id: 'amount', label: 'Amount', type: 'number', default: 0 },
      { id: 'active', label: 'Active', type: 'boolean', default: true }
    ]
  };
  app.entities.push(entity);
  return entity;
}

export function ensureWorkflow(app, activePageId) {
  const existing = collectWorkflows(app);
  if (existing.length) return existing[0];
  const ids = collectActionIds(app);
  const wfId = toSlug('requests', ids, 'requests');
  const wf = {
    type: 'workflow',
    id: wfId,
    heading: 'Approval queue',
    fieldLabel: 'Request summary',
    initial: 'submitted',
    pageSize: 25,
    queueFilters: true,
    states: [
      { id: 'submitted', label: 'Submitted', next: ['approved', 'declined'] },
      { id: 'approved', label: 'Approved', next: [] },
      { id: 'declined', label: 'Declined', next: [] }
    ]
  };
  const pages = ensureMultiPage(app);
  const queueId = toSlug('queue', new Set(pages.map(p => p.id)), 'queue');
  const targetPage = queueId === activePageId
    ? { id: toSlug('review-queue', new Set(pages.map(p => p.id)), 'review-queue'), title: 'Review queue', blocks: [wf] }
    : { id: queueId, title: 'Queue', blocks: [wf] };
  pages.push(targetPage);
  return { block: wf, page: targetPage };
}

export function ensureRecordDetailPage(app, workflowBlock) {
  const pages = getPages(app);
  const existing = pages.find(p => p.recordSource === workflowBlock.id);
  if (existing) return existing.id;
  const allPages = ensureMultiPage(app);
  const detailId = toSlug(workflowBlock.id + '-detail', new Set(allPages.map(p => p.id)), 'detail');
  allPages.push({
    id: detailId,
    title: 'Request detail',
    recordSource: workflowBlock.id,
    blocks: [{ type: 'record', heading: 'Record details' }]
  });
  return detailId;
}

export function createSplitIntakePage(app, workflowBlock) {
  const pages = ensureMultiPage(app);
  const detailPage = ensureRecordDetailPage(app, workflowBlock);
  const intakeId = toSlug(workflowBlock.id + '-intake', new Set(pages.map(p => p.id)), 'intake');
  pages.push({
    id: intakeId,
    title: 'Submit ' + (workflowBlock.heading || 'request').toLowerCase(),
    blocks: [{ type: 'workflow-intake', heading: 'New ' + (workflowBlock.heading || 'request').toLowerCase(), source: workflowBlock.id }]
  });
  workflowBlock.detailPage = detailPage;
  workflowBlock.intakePage = intakeId;
  return intakeId;
}

export function createBlockForType(type, app, activePage) {
  const actionIds = collectActionIds(app);
  switch (type) {
    case 'text':
      return {
        type: 'text',
        heading: 'Section heading',
        body: 'Describe what this team uses this page for.'
      };
    case 'content-page':
      return {
        type: 'content-page',
        heading: 'Team guide',
        body: 'Share instructions, policy notes, or next steps here.',
        sections: [
          { heading: 'Key steps', body: 'Outline how requests are reviewed and completed.' }
        ]
      };
    case 'layout':
      return {
        type: 'layout',
        mode: 'regions',
        heading: 'Two-column layout',
        blocks: [
          { type: 'text', heading: 'Left column', body: 'Drop or add components inside this layout container.' }
        ]
      };
    case 'tabs-panel':
      return {
        type: 'tabs-panel',
        heading: 'Playbooks & guidance',
        activeId: 'overview',
        items: [
          { id: 'overview', label: 'Overview', content: 'Key operating rules and expectations for the team.' },
          { id: 'escalation', label: 'Escalation', content: 'Steps to follow when an item needs urgent review.' }
        ]
      };
    case 'accordion-panel':
      return {
        type: 'accordion-panel',
        heading: 'Frequently asked questions',
        showToggleAll: true,
        items: [
          { id: 'sla', summary: 'Response windows', content: 'Triage new submissions within one business day.', open: true },
          { id: 'handoff', summary: 'Handoff checklist', content: 'Confirm owner, priority, and next action before resolving.' }
        ]
      };
    case 'stepper-panel': {
      const targetPage = getPages(app).find(p => !p.recordSource)?.id;
      return {
        type: 'stepper-panel',
        heading: 'Process milestones',
        activeId: 'prepare',
        steps: [
          { id: 'prepare', label: 'Prepare intake', description: 'Verify required fields', status: 'completed', ...(targetPage ? { page: targetPage } : {}) },
          { id: 'review', label: 'Team review', description: 'Assign an owner and approve', status: 'current' },
          { id: 'complete', label: 'Complete handoff', description: 'Record final outcome', status: 'upcoming' }
        ]
      };
    }
    case 'dialog-panel': {
      const targetPage = getPages(app).find(p => !p.recordSource)?.id;
      return {
        type: 'dialog-panel',
        heading: 'Operational protocol',
        triggerLabel: 'View protocol',
        title: 'Standard review protocol',
        body: 'Verify required approvals and checklist items before updating record status.',
        variant: 'drawer-end',
        ...(targetPage ? { primaryAction: { label: 'Open workspace', page: targetPage } } : {})
      };
    }
    case 'split-pane':
      return {
        type: 'split-pane',
        id: toSlug('split-view', actionIds, 'split-view'),
        heading: 'Policy comparison',
        orientation: 'horizontal',
        initialRatio: 0.5,
        primaryTitle: 'Standard path',
        primaryText: 'Requests under threshold complete routine review.',
        secondaryTitle: 'Escalated path',
        secondaryText: 'High-impact items require written approval notes.'
      };
    case 'action-menu': {
      const targetPage = getPages(app).find(p => !p.recordSource)?.id || 'home';
      return {
        type: 'action-menu',
        heading: 'Quick actions',
        triggerLabel: 'Actions',
        items: [
          { id: 'open-main', label: 'Open page', page: targetPage, shortcut: 'G H' }
        ]
      };
    }
    case 'entity-form': {
      const entity = ensureEntity(app);
      return {
        type: 'entity-form',
        id: toSlug(entity.id + '-form', actionIds, 'entity-form'),
        heading: 'Add ' + entity.label.toLowerCase(),
        entity: entity.id
      };
    }
    case 'form': case 'pallattu-form': {
      const entity = ensureEntity(app);
      return {
        type,
        id: toSlug(entity.id + (type === 'pallattu-form' ? '-pallattu-form' : '-intake'), actionIds, 'guided-form'),
        heading: 'Submit ' + entity.label.toLowerCase(),
        entity: entity.id,
        intro: 'Complete the required fields below to record a new entry.'
      };
    }
    case 'entity-list': {
      const entity = ensureEntity(app);
      const scalarCols = entity.fields.filter(f => f.type !== 'reference').slice(0, 3).map(f => f.id);
      return {
        type: 'entity-list',
        id: toSlug(entity.id + '-list', actionIds, 'entity-list'),
        heading: entity.label,
        entity: entity.id,
        columns: scalarCols.length ? scalarCols : [entity.fields[0].id],
        search: scalarCols.slice(0, 1),
        pageSize: 20,
        editable: true
      };
    }
    case 'browse-detail': {
      const entity = ensureEntity(app);
      const scalarCols = entity.fields.filter(f => f.type !== 'reference').slice(0, 3).map(f => f.id);
      if (!Array.isArray(activePage.selections)) activePage.selections = [];
      let binding = activePage.selections.find(sel => sel.entity === entity.id);
      if (!binding) {
        const selId = toSlug(entity.id + '-sel', new Set(activePage.selections.map(s => s.id)), 'selection');
        binding = { id: selId, entity: entity.id };
        activePage.selections.push(binding);
      }
      return {
        type: 'browse-detail',
        id: toSlug(entity.id + '-browser', actionIds, 'browse-detail'),
        entity: entity.id,
        selection: binding.id,
        list: {
          heading: 'Browse ' + entity.label.toLowerCase(),
          columns: scalarCols.length ? scalarCols : [entity.fields[0].id],
          search: scalarCols.slice(0, 1),
          pageSize: 20
        },
        detail: { heading: 'Selected record' }
      };
    }
    case 'workflow':
      return {
        type: 'workflow',
        id: toSlug('requests', actionIds, 'requests'),
        heading: 'Approval queue',
        fieldLabel: 'Request title',
        initial: 'submitted',
        pageSize: 25,
        queueFilters: true,
        states: [
          { id: 'submitted', label: 'Submitted', next: ['approved', 'declined'] },
          { id: 'approved', label: 'Approved', next: [] },
          { id: 'declined', label: 'Declined', next: [] }
        ]
      };
    case 'workflow-intake': {
      const { block: wf } = ensureWorkflow(app, activePage.id);
      return {
        type: 'workflow-intake',
        heading: 'New ' + wf.heading.toLowerCase(),
        source: wf.id
      };
    }
    case 'records': {
      const { block: wf } = ensureWorkflow(app, activePage.id);
      const detailPage = ensureRecordDetailPage(app, wf);
      return {
        type: 'records',
        heading: 'All ' + wf.heading.toLowerCase(),
        source: wf.id,
        detailPage
      };
    }
    case 'operations-overview': {
      const firstPage = getPages(app).find(p => !p.recordSource) || { id: 'home', title: 'Home' };
      const defaultLinks = [{ page: firstPage.id, label: 'Open ' + firstPage.title }];
      const workflows = collectWorkflows(app);
      if (workflows.length) {
        const wf = workflows[0].block;
        return {
          type: 'operations-overview',
          eyebrow: 'Operations summary',
          heading: 'Live queue overview',
          body: 'Monitor active submissions and completed approvals across the team.',
          source: wf.id,
          links: defaultLinks,
          metrics: [
            { label: 'Active', states: [wf.initial] },
            { label: 'Total requests' }
          ]
        };
      }
      const entity = ensureEntity(app);
      return {
        type: 'operations-overview',
        eyebrow: 'Directory summary',
        heading: 'Records overview',
        body: 'Track active records in ' + entity.label + '.',
        entitySource: entity.id,
        links: defaultLinks,
        metrics: [
          { label: 'Total ' + entity.label.toLowerCase() }
        ]
      };
    }
    case 'kanban-board': {
      const { block: wf } = ensureWorkflow(app, activePage.id);
      return {
        type: 'kanban-board',
        heading: wf.heading + ' board',
        source: wf.id
      };
    }
    case 'schedule-view': {
      const entity = ensureEntity(app);
      const dateField = (entity.fields ?? []).find(f => f.type === 'date')?.id;
      if (!dateField) entity.fields.push({ id: 'date', label: 'Scheduled date', type: 'date', required: true });
      return {
        type: 'schedule-view',
        heading: entity.label + ' schedule',
        entity: entity.id,
        titleField: entity.fields[0].id,
        dateField: dateField || 'date',
        zoom: 'day'
      };
    }
    case 'calendar-view': {
      const entity = ensureEntity(app);
      const dateField = (entity.fields ?? []).find(f => f.type === 'date')?.id;
      if (!dateField) entity.fields.push({ id: 'date', label: 'Event date', type: 'date', required: true });
      return {
        type: 'calendar-view',
        heading: entity.label + ' calendar',
        entity: entity.id,
        titleField: entity.fields[0].id,
        dateField: dateField || 'date',
        view: 'month'
      };
    }
    case 'tree-view': {
      const entity = ensureEntity(app);
      const groupField = entity.fields[1]?.id || entity.fields[0].id;
      return {
        type: 'tree-view',
        heading: entity.label + ' tree',
        entity: entity.id,
        labelField: entity.fields[0].id,
        groupBy: groupField,
        expandedByDefault: true
      };
    }
    case 'timeline-view': {
      const workflows = collectWorkflows(app);
      if (workflows.length) {
        const wf = workflows[0].block;
        return {
          type: 'timeline-view',
          heading: wf.heading + ' timeline',
          source: wf.id,
          groupByDate: true
        };
      }
      const entity = ensureEntity(app);
      const dateField = (entity.fields ?? []).find(f => f.type === 'date')?.id;
      if (!dateField) entity.fields.push({ id: 'date', label: 'Activity date', type: 'date', required: true });
      return {
        type: 'timeline-view',
        heading: entity.label + ' timeline',
        entitySource: entity.id,
        titleField: entity.fields[0].id,
        dateField: dateField || 'date',
        groupByDate: true
      };
    }
    case 'command-palette':
      return {
        type: 'command-palette',
        heading: 'Quick navigation',
        triggerLabel: 'Quick jump (Cmd+K)',
        includePages: true
      };
    case 'chart-panel': {
      const workflows = collectWorkflows(app);
      if (workflows.length) {
        const wf = workflows[0].block;
        return { type: 'chart-panel', heading: wf.heading + ' chart', source: wf.id, kind: 'bar' };
      }
      const entity = ensureEntity(app);
      return { type: 'chart-panel', heading: entity.label + ' chart', entitySource: entity.id, kind: 'bar' };
    }
    case 'deck-panel': {
      const { block: wf } = ensureWorkflow(app, activePage.id);
      return {
        type: 'deck-panel',
        id: toSlug('ops-deck', actionIds, 'ops-deck'),
        heading: 'Operations deck',
        widgets: [
          { id: 'status-mix', type: 'chart', title: 'By status', source: wf.id, kind: 'donut' },
          { id: 'status-table', type: 'table', title: 'Summary table', source: wf.id }
        ]
      };
    }
    case 'query-builder': {
      const workflows = collectWorkflows(app);
      if (workflows.length) {
        const wf = workflows[0].block;
        return { type: 'query-builder', id: toSlug('query-view', actionIds, 'query-view'), heading: 'Filter ' + wf.heading.toLowerCase(), source: wf.id };
      }
      const entity = ensureEntity(app);
      return { type: 'query-builder', id: toSlug('query-view', actionIds, 'query-view'), heading: 'Query ' + entity.label.toLowerCase(), entitySource: entity.id };
    }
    case 'data-ingest': {
      const entity = ensureEntity(app);
      return { type: 'data-ingest', id: toSlug('bulk-import', actionIds, 'bulk-import'), heading: 'Import ' + entity.label.toLowerCase(), entity: entity.id };
    }
    case 'chart': {
      const { block: wf } = ensureWorkflow(app, activePage.id);
      return {
        type: 'chart',
        heading: wf.heading + ' by status',
        data: wf.id,
        kind: 'bar'
      };
    }
    case 'table': {
      const { block: wf } = ensureWorkflow(app, activePage.id);
      return {
        type: 'table',
        heading: wf.heading + ' table',
        data: wf.id,
        columns: [
          { key: 'text', label: 'Request' },
          { key: 'state', label: 'Status' }
        ]
      };
    }
    case 'dashboard': {
      const { block: wf } = ensureWorkflow(app, activePage.id);
      return {
        type: 'dashboard',
        id: toSlug('ops-dashboard', actionIds, 'ops-dashboard'),
        heading: 'Operations dashboard',
        datasets: [{ id: 'primary', workflow: wf.id }],
        widgets: [
          { id: 'status-chart', type: 'chart', title: 'By status', dataset: 'primary', kind: 'donut' },
          { id: 'recent-rows', type: 'table', title: 'Recent items', dataset: 'primary' }
        ]
      };
    }
    case 'connector-table':
      return {
        type: 'connector-table',
        heading: 'External catalog',
        connector: 'demo-catalog',
        operation: 'list',
        input: { catalog: 'equipment' },
        columns: ['item', 'units', 'available']
      };
    default:
      return {
        type: 'text',
        heading: 'New block',
        body: 'Configure this block from the inspector.'
      };
  }
}

export function validateDraft(app, installedCapabilities = null) {
  const errors = [];
  if (!app || typeof app !== 'object' || Array.isArray(app)) {
    return { errors: ['Blueprint must be a JSON object.'], bytes: 0 };
  }
  const core = clone(app);
  delete core.translations;
  const bytes = textEncoder.encode(JSON.stringify(core, null, 2)).length;
  if (bytes > MAX_CORE_BYTES) {
    errors.push('Core blueprint exceeds 128 KiB (' + bytes + ' bytes).');
  }
  if (app.version !== 1) errors.push('Top-level "version" must be 1.');
  if (typeof app.id !== 'string' || !SLUG_RE.test(app.id)) {
    errors.push('App "id" must be a lowercase slug matching ^[a-z][a-z0-9-]{0,47}$.');
  }
  if (typeof app.title !== 'string' || !app.title.trim() || app.title.length > 200) {
    errors.push('App "title" must be nonblank text up to 200 characters.');
  }

  const hasBlocks = Array.isArray(app.blocks);
  const hasPages = Array.isArray(app.pages);
  if (hasBlocks === hasPages) {
    errors.push('Blueprint must define exactly one of "blocks" or "pages".');
  }

  const entityIds = new Set();
  for (const entity of app.entities ?? []) {
    if (!entity || typeof entity.id !== 'string' || !SLUG_RE.test(entity.id)) {
      errors.push('Entity ID must be a valid lowercase slug.');
      continue;
    }
    if (entityIds.has(entity.id)) errors.push('Duplicate entity ID: ' + entity.id);
    entityIds.add(entity.id);
    if (!Array.isArray(entity.fields) || !entity.fields.length) {
      errors.push('Entity "' + entity.id + '" must have at least one field.');
    }
  }
  for (const entity of app.entities ?? []) {
    const fieldIds = new Set();
    for (const field of entity.fields ?? []) {
      if (!field?.id || fieldIds.has(field.id)) {
        errors.push('Duplicate or missing field ID on entity "' + entity.id + '".');
      }
      if (field?.id) fieldIds.add(field.id);
      if (field?.type === 'reference' && !entityIds.has(field.target)) {
        errors.push('Field "' + entity.id + '.' + field.id + '" targets unknown entity "' + field.target + '".');
      }
    }
  }

  const pageMap = new Map();
  const pages = getBlueprintPages(app);
  if (hasPages) {
    if (!pages.some(p => p.id === 'home')) {
      errors.push('Multi-page apps require a "home" page.');
    }
    for (const page of pages) {
      if (!page?.id || !SLUG_RE.test(page.id)) {
        errors.push('Page ID must be a valid lowercase slug.');
      } else if (pageMap.has(page.id)) {
        errors.push('Duplicate page ID: ' + page.id);
      } else {
        pageMap.set(page.id, page);
      }
      if (!Array.isArray(page.blocks) || !page.blocks.length) {
        errors.push('Page "' + (page?.id || '?') + '" must contain at least one block.');
      }
    }
  } else if (hasBlocks && !app.blocks.length) {
    errors.push('Single-page app must contain at least one block.');
  }

  const workflowMap = new Map();
  const actionIds = new Set();
  const installedSet = Array.isArray(installedCapabilities) ? new Set(installedCapabilities) : null;
  for (const page of pages) {
    for (const { block } of walkBlockEntries(page.blocks)) {
      if (!block || typeof block.type !== 'string') {
        errors.push('Every block must declare a string "type".');
        continue;
      }
      if (installedSet && !installedSet.has(block.type)) {
        errors.push('Block "' + block.type + '" requires an optional runtime pack not currently mounted on this local Studio server (valid for JSON export).');
      }
      if (block.id) {
        if (!SLUG_RE.test(block.id)) errors.push('Invalid block ID slug: ' + block.id);
        else if (actionIds.has(block.id)) errors.push('Duplicate block ID: ' + block.id);
        actionIds.add(block.id);
      }
      if (block.type === 'workflow') {
        workflowMap.set(block.id, { block, page });
        const stateIds = new Set((block.states ?? []).map(s => s.id));
        if (!stateIds.has(block.initial)) {
          errors.push('Workflow "' + block.id + '" initial state "' + block.initial + '" is not declared.');
        }
        for (const st of block.states ?? []) {
          for (const target of st.next ?? []) {
            if (!stateIds.has(target)) {
              errors.push('Workflow "' + block.id + '" state "' + st.id + '" transitions to undeclared state "' + target + '".');
            }
          }
        }
      }
    }
  }

  const entityFieldsMap = new Map(
    (app.entities ?? []).filter(e => e?.id).map(e => [e.id, new Set((e.fields ?? []).map(f => f?.id).filter(Boolean))])
  );

  for (const page of pages) {
    const selectionIds = new Set((page.selections ?? []).map(s => s.id));
    for (const { block } of walkBlockEntries(page.blocks)) {
      if ((block.type === 'entity-form' || block.type === 'form' || block.type === 'pallattu-form' || block.type === 'entity-list') && !entityIds.has(block.entity)) {
        errors.push(block.type + ' "' + (block.heading || block.id) + '" points to unknown entity "' + block.entity + '".');
      } else if (block.type === 'entity-list' && entityFieldsMap.has(block.entity)) {
        const known = entityFieldsMap.get(block.entity);
        for (const key of ['columns', 'search', 'filters', 'sort']) {
          for (const fieldId of block[key] ?? []) {
            if (!known.has(fieldId)) {
              errors.push('entity-list "' + (block.heading || block.id) + '" ' + key + ' references missing field "' + block.entity + '.' + fieldId + '".');
            }
          }
        }
      }
      if (block.type === 'browse-detail') {
        if (!entityIds.has(block.entity)) errors.push('browse-detail points to unknown entity "' + block.entity + '".');
        if (!selectionIds.has(block.selection)) errors.push('browse-detail selection "' + block.selection + '" is missing from page selections.');
        if (entityFieldsMap.has(block.entity)) {
          const known = entityFieldsMap.get(block.entity);
          for (const key of ['columns', 'search', 'filters', 'sort']) {
            for (const fieldId of block.list?.[key] ?? []) {
              if (!known.has(fieldId)) {
                errors.push('browse-detail "' + (block.list?.heading || block.entity) + '" ' + key + ' references missing field "' + block.entity + '.' + fieldId + '".');
              }
            }
          }
          for (const fieldId of block.detail?.fields ?? []) {
            if (!known.has(fieldId)) {
              errors.push('browse-detail detail references missing field "' + block.entity + '.' + fieldId + '".');
            }
          }
        }
      }
      if (block.type === 'workflow-intake' && !workflowMap.has(block.source)) {
        errors.push('workflow-intake source "' + block.source + '" is not a declared workflow.');
      }
      if (block.type === 'records') {
        if (!workflowMap.has(block.source)) errors.push('records source "' + block.source + '" is not a declared workflow.');
        if (hasPages && pageMap.get(block.detailPage)?.recordSource !== block.source) {
          errors.push('records detailPage "' + block.detailPage + '" must have recordSource "' + block.source + '".');
        }
      }
    }
  }

  errors.push(...validatePageFlows(app, pageMap, workflowMap));
  return { errors, bytes };
}

export function pruneRemovedEntityFieldInApp(app, entityId, fieldId, fallbackFieldId) {
  for (const page of getBlueprintPages(app)) {
    for (const { block } of walkBlockEntries(page.blocks)) {
      if (block.type === 'entity-list' && block.entity === entityId) {
        block.columns = (block.columns ?? []).filter(c => c !== fieldId);
        if (!block.columns.length && fallbackFieldId) block.columns = [fallbackFieldId];
        if (block.search) {
          block.search = block.search.filter(c => c !== fieldId);
          if (!block.search.length) delete block.search;
        }
        if (block.filters) {
          block.filters = block.filters.filter(c => c !== fieldId);
          if (!block.filters.length) delete block.filters;
        }
        if (block.sort) {
          block.sort = block.sort.filter(c => c !== fieldId);
          if (!block.sort.length) delete block.sort;
        }
      } else if (block.type === 'browse-detail' && block.entity === entityId) {
        if (block.list) {
          block.list.columns = (block.list.columns ?? []).filter(c => c !== fieldId);
          if (!block.list.columns.length && fallbackFieldId) block.list.columns = [fallbackFieldId];
          if (block.list.search) {
            block.list.search = block.list.search.filter(c => c !== fieldId);
            if (!block.list.search.length) delete block.list.search;
          }
          if (block.list.filters) {
            block.list.filters = block.list.filters.filter(c => c !== fieldId);
            if (!block.list.filters.length) delete block.list.filters;
          }
          if (block.list.sort) {
            block.list.sort = block.list.sort.filter(c => c !== fieldId);
            if (!block.list.sort.length) delete block.list.sort;
          }
        }
        if (block.detail?.fields) {
          block.detail.fields = block.detail.fields.filter(c => c !== fieldId);
          if (!block.detail.fields.length) delete block.detail.fields;
        }
      } else if (block.type === 'operations-overview' && block.entitySource === entityId) {
        for (const metric of block.metrics ?? []) {
          if (metric.sum === fieldId) {
            delete metric.sum;
            delete metric.currency;
          }
          if (metric.where?.field === fieldId) delete metric.where;
        }
      }
    }
  }
}

export function pruneRemovedWorkflowStateInApp(app, workflow, stateId) {
  for (const st of workflow.states ?? []) {
    if (Array.isArray(st.next)) {
      st.next = st.next.filter(n => n !== stateId);
    }
  }
  if (Array.isArray(workflow.decisionActions)) {
    workflow.decisionActions = workflow.decisionActions.filter(a => a.from !== stateId && a.to !== stateId);
    if (!workflow.decisionActions.length) delete workflow.decisionActions;
  }
  if (Array.isArray(workflow.queuePriority)) {
    workflow.queuePriority = workflow.queuePriority.filter(s => s !== stateId);
    if (!workflow.queuePriority.length) delete workflow.queuePriority;
  }
  if (workflow.deadline && Array.isArray(workflow.deadline.activeStates)) {
    workflow.deadline.activeStates = workflow.deadline.activeStates.filter(s => s !== stateId);
    if (!workflow.deadline.activeStates.length) workflow.deadline.activeStates = [workflow.initial];
  }
  for (const page of getBlueprintPages(app)) {
    for (const { block } of walkBlockEntries(page.blocks)) {
      if (block.type === 'operations-overview' && block.source === workflow.id) {
        for (const metric of block.metrics ?? []) {
          if (Array.isArray(metric.states)) {
            metric.states = metric.states.filter(s => s !== stateId);
            if (!metric.states.length) delete metric.states;
          }
        }
      }
    }
  }
}
