import { readFileSync } from 'node:fs';
import { maxBlueprintBytes, maxBlueprintLabelLength, maxTranslationLocaleBytes, maxTranslationsTotalBytes } from './validation.mjs';

const appSchema = JSON.parse(readFileSync(new URL('../docs/app-v1.schema.json', import.meta.url), 'utf8'));
const release = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const id = { $ref: '#/$defs/id' };
const label = { type: 'string', minLength: 1, maxLength: maxBlueprintLabelLength, pattern: '\\S' };
const shape = (properties, required = Object.keys(properties)) =>
  ({ type: 'object', additionalProperties: false, properties, required });
const list = (items, maxItems = 100) => ({ type: 'array', minItems: 1, maxItems, items, uniqueItems: true });
const kind = { enum: ['bar', 'horizontalBar', 'donut'] };
const stock = {
  text: ['Static heading and text.', { heading: 'About', body: 'Welcome to this workspace.' }],
  'content-page': ['Content with an introduction and optional sections.', { heading: 'Help', body: 'Start here.' }],
  form: ['An introduction and an entity creation form.', { id: 'add-item', heading: 'Add an item', entity: 'items' }],
  'browse-detail': ['Desktop table and mobile cards sharing one detail selection.',
    { id: 'browse', entity: 'items', selection: 'item', list: { heading: 'Items', columns: ['name'] }, detail: { heading: 'Details', fields: ['name'] } }],
  'operations-overview': ['Summarize workflow counts and totals with shortcuts to app pages.',
    { eyebrow: 'Spend operations', heading: 'Review the queue', body: 'See what needs a decision.', source: 'requests',
      links: [{ page: 'home', label: 'Overview' }], metrics: [{ label: 'All requests' }] }],
  workflow: ['Save submissions in a declared state machine.',
    { id: 'requests', heading: 'Requests', fieldLabel: 'Request', initial: 'new', states: [{ id: 'new', label: 'New', next: ['done'] }, { id: 'done', label: 'Done' }] }],
  'workflow-intake': ['Show a workflow submission form on a separate page.',
    { heading: 'Submit a request', source: 'requests' }],
  'entity-form': ['Create a row in a declared entity.', { id: 'add-item', heading: 'Add an item', entity: 'items' }],
  'entity-list': ['List, filter and select rows in a declared entity.',
    { id: 'browse', heading: 'Items', entity: 'items', columns: ['name'] }],
  'entity-detail': ['Show a row from this page’s declared selection.', { heading: 'Item', selection: 'item' }],
  layout: ['Group nested blocks into a stack, regions, or section.',
    { mode: 'stack', blocks: [{ type: 'text', heading: 'About', body: 'Welcome.' }] }],
  records: ['Link workflow records to a declared detail route.',
    { heading: 'Requests', source: 'requests', detailPage: 'request' }],
  record: ['Show the record on a route that declares a workflow source.', { heading: 'Request details' }],
  'kanban-board': ['Group workflow records into status columns with field chips and deadline badges.',
    { heading: 'Workflow board', source: 'requests' }],
  'schedule-view': ['Render dated entity rows on a resource timeline schedule.',
    { heading: 'Schedule', entity: 'jobs', titleField: 'name', dateField: 'date', zoom: 'day' }],
  'calendar-view': ['Display dated entity records across month, week, day, and agenda calendar views.',
    { heading: 'Calendar', entity: 'events', titleField: 'name', dateField: 'date', view: 'month' }],
  'timeline-view': ['Display chronological workflow or dated entity activity in a grouped timeline.',
    { heading: 'Activity timeline', source: 'requests', groupByDate: true }],
  'tabs-panel': ['Organize operational guidance or sections into keyboard-accessible tabs.',
    { heading: 'Playbooks', items: [{ id: 'overview', label: 'Overview', content: 'Standard review procedure.' }, { id: 'escalation', label: 'Escalation', content: 'Contact the duty lead when overdue.' }] }],
  'accordion-panel': ['Present collapsible FAQ or policy sections with optional expand/collapse controls.',
    { heading: 'Working agreements', showToggleAll: true, items: [{ id: 'sla', summary: 'Response SLA', content: 'Acknowledge urgent requests within four hours.', open: true }] }],
  'stepper-panel': ['Show sequential onboarding or workflow milestones with page shortcuts.',
    { heading: 'Onboarding steps', activeId: 'step-one', steps: [{ id: 'step-one', label: 'Set up workspace', status: 'current', page: 'home' }] }],
  'tree-view': ['Group declared entity records into a two-level expandable tree by category.',
    { heading: 'Catalog tree', entity: 'items', labelField: 'name', groupBy: 'category', expandedByDefault: true }],
  'command-palette': ['Provide fuzzy keyboard-accessible page navigation and Cmd/Ctrl+K shortcuts.',
    { heading: 'Quick jump', triggerLabel: 'Quick jump (Cmd+K)', includePages: true }],
  'dialog-panel': ['Open a slide-over drawer or modal guidance dialog with optional page action.',
    { heading: 'Protocol', triggerLabel: 'View protocol', title: 'Standard protocol', body: 'Review checklist before approving.', variant: 'drawer-end' }],
  'action-menu': ['Provide a keyboard-accessible popup action menu linking to regular app pages.',
    { heading: 'Quick actions', triggerLabel: 'Actions', items: [{ id: 'open-home', label: 'Open overview', page: 'home' }] }],
  'split-pane': ['Compare two policy or summary panels side by side with an adjustable divider.',
    { id: 'policy-split', heading: 'Policy comparison', primaryTitle: 'Standard', primaryText: 'Under $5,000.', secondaryTitle: 'Escalated', secondaryText: '$5,000 or more.' }],
  'chart-panel': ['Chart workflow or entity counts and totals as bar, horizontal bar, donut, or pie.',
    { heading: 'Status chart', source: 'requests', kind: 'bar' }],
  'deck-panel': ['Combine multiple chart, KPI, and table widgets in one Bento dashboard grid.',
    { id: 'ops-deck', heading: 'Operations deck', widgets: [{ id: 'by-status', type: 'chart', title: 'By status', source: 'requests', kind: 'donut' }] }],
  'query-builder': ['Filter workflow or entity rows interactively with structured rules.',
    { id: 'request-query', heading: 'Filter requests', source: 'requests' }],
  'data-ingest': ['Import CSV or spreadsheet rows mapped to a declared entity schema.',
    { id: 'import-items', heading: 'Bulk import', entity: 'items' }]
};
const optional = {
  'connector-table': [
    'Display rows returned by an installed connector operation.',
    { heading: 'Equipment', connector: 'demo-catalog', operation: 'list', input: { catalog: 'equipment' }, columns: ['item', 'units'] },
    shape({ type: { const: 'connector-table' }, heading: label, connector: id, operation: id, input: { type: 'object' }, columns: list(id) })
  ],
  table: [
    'Render selected workflow row fields with the optional Pallattu table.',
    { heading: 'Requests', data: 'requests', columns: [{ key: 'text', label: 'Request' }] },
    shape({ type: { const: 'table' }, heading: label, data: id, columns: list(shape({ key: { enum: ['id', 'text', 'state'] }, label }), 3) })
  ],
  chart: [
    'Chart aggregate counts by workflow state.',
    { heading: 'Request counts', data: 'requests', kind: 'bar' },
    shape({ type: { const: 'chart' }, heading: label, data: id, kind }, ['type', 'heading', 'data'])
  ],
  dashboard: [
    'Show a view-only dashboard of aggregate workflow counts.',
    { id: 'review-dashboard', heading: 'Review dashboard', datasets: [{ id: 'requests', workflow: 'requests' }],
      widgets: [{ id: 'counts', type: 'chart', title: 'Request counts', dataset: 'requests' }] },
    shape({ type: { const: 'dashboard' }, id, heading: label, datasets: list(shape({ id, workflow: id }), 8),
      widgets: list(shape({ id, type: { enum: ['chart', 'table'] }, title: label, dataset: id, kind }, ['id', 'type', 'title', 'dataset']), 12) })
  ],
  'pallattu-form': [
    'Enhance an entity creation form on the client with @pallattu/forms.',
    { id: 'add-item', heading: 'Add an item', entity: 'items' },
    shape({ type: { const: 'pallattu-form' }, id, heading: label, entity: id, intro: label }, ['type', 'id', 'heading', 'entity'])
  ]
};

export function exportCatalog(registry) {
  const schema = structuredClone(appSchema);
  const refs = new Map(schema.$defs.block.oneOf.map(({ $ref }) => {
    const definition = schema.$defs[$ref.split('/').at(-1)];
    return [definition.properties.type.const, $ref];
  }));
  schema.$defs.block.oneOf = [];
  const capabilities = registry.catalogEntries().map(({ type, action, nested, metadata }) => {
    const builtin = metadata?.builtin === true ? refs.get(type) : undefined;
    const known = { 'connector-table': 'mock-catalog', table: '@pallattu/table', chart: '@pallattu/charts', dashboard: '@pallattu/deck', 'pallattu-form': '@pallattu/forms' };
    const source = Object.hasOwn(known, type) && metadata?.provider === known[type] ? optional[type] : null;
    const documented = builtin && Object.hasOwn(stock, type) ? stock[type] : source;
    let ref = builtin;
    if (!ref) {
      ref = '#/$defs/installed-' + type;
      schema.$defs['installed-' + type] = {
        allOf: [{ type: 'object', properties: { type: { const: type } }, required: ['type'] },
          structuredClone(metadata?.schema ?? source?.[2] ?? {})]
      };
    }
    schema.$defs.block.oneOf.push({ $ref: ref });
    const summary = metadata?.summary ?? documented?.[0] ?? null;
    const example = metadata?.example ?? (documented ? { type, ...documented[1] } : null);
    return { type, summary, action, nested, provider: metadata?.provider ?? (builtin ? 'sintheto' : 'host'),
      version: metadata?.version ?? (builtin ? release : null), schemaRef: ref,
      signature: metadata?.schema || builtin || source ? 'declared' : 'runtime-only', example };
  });
  if (!capabilities.length) schema.$defs.block = { not: {} };
  return { catalogVersion: 1, runtimeVersion: release, definitionVersion: 1, capabilities, schema,
    limits: { definitionBytes: maxBlueprintBytes, translationLocaleBytes: maxTranslationLocaleBytes, translationsTotalBytes: maxTranslationsTotalBytes, blocksPerApp: 500, itemsPerList: 100 },
    packs: registry.installedPacks().sort((a, b) => a.id.localeCompare(b.id)),
    connectors: registry.catalogConnectors() };
}

function collectSchemaFields(def, requiredSet = new Set(), fieldSet = new Set()) {
  if (!def || typeof def !== 'object') return { requiredFields: [...requiredSet], fields: [...fieldSet] };
  if (Array.isArray(def.allOf)) {
    for (const part of def.allOf) collectSchemaFields(part, requiredSet, fieldSet);
  }
  if (Array.isArray(def.required)) {
    for (const key of def.required) requiredSet.add(key);
  }
  if (def.properties && typeof def.properties === 'object') {
    for (const key of Object.keys(def.properties)) fieldSet.add(key);
  }
  return { requiredFields: [...requiredSet], fields: [...fieldSet] };
}

export function exportCompactCatalog(registry) {
  const catalog = exportCatalog(registry);
  const defs = catalog.schema.$defs ?? {};
  const capabilities = catalog.capabilities.map(cap => {
    const defName = typeof cap.schemaRef === 'string' ? cap.schemaRef.split('/').at(-1) : null;
    const { requiredFields, fields } = collectSchemaFields(defName ? defs[defName] : null);
    return {
      type: cap.type,
      summary: cap.summary,
      action: cap.action,
      nested: cap.nested,
      provider: cap.provider,
      version: cap.version,
      signature: cap.signature,
      requiredFields,
      fields,
      example: cap.example
    };
  });
  return {
    catalogVersion: catalog.catalogVersion,
    runtimeVersion: catalog.runtimeVersion,
    definitionVersion: catalog.definitionVersion,
    presentations: ['workspace', 'editorial', 'portal', 'board', 'console', 'command'],
    limits: catalog.limits,
    capabilities,
    packs: catalog.packs,
    connectors: catalog.connectors
  };
}
