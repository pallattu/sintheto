import { readFileSync } from 'node:fs';
import { builderCheckpointPath, builderComparePath, builderHistoryPath, builderOpenDraftPath, builderPath, builderReleasePath, builderRestoreRevisionPath, builderSavePath, builderScriptPath, builderValidatePath, docsPath, getStartedPath, studioPath } from './application.mjs';
import { esc } from './render.mjs';
import { hostChromeCss, renderHostHeader } from './host-chrome.mjs';
import { BUILDER_THEME_PRESETS, builderCss } from './studio-builder-styles.mjs';

export { builderPath, builderScriptPath };

function stripModuleExports(source) {
  return source
    .replace(/^import\s+[^;]*['"]\.\/studio-builder-[^'"]+\.mjs['"];?\n?/gm, '')
    .replace(/^export\s+(?=(?:const|let|var|function|class)\b)/gm, '');
}

const loadBuilderSource = file => stripModuleExports(readFileSync(new URL(file, import.meta.url), 'utf8'));

export const builderScript = [
  loadBuilderSource('./studio-builder-flow.mjs'),
  loadBuilderSource('./studio-builder-flow-ui.mjs'),
  loadBuilderSource('./studio-builder-ui-inspectors.mjs'),
  loadBuilderSource('./studio-builder-state.mjs'),
  loadBuilderSource('./studio-builder-api.mjs'),
  loadBuilderSource('./studio-builder-relations.mjs'),
  loadBuilderSource('./studio-builder-rules.mjs'),
  loadBuilderSource('./studio-builder-access.mjs'),
  loadBuilderSource('./studio-builder-compose.mjs'),
  loadBuilderSource('./studio-builder-diagnostics.mjs'),
  loadBuilderSource('./studio-builder-fixtures.mjs'),
  loadBuilderSource('./studio-builder-render.mjs'),
  loadBuilderSource('./studio-builder-inspector.mjs'),
  readFileSync(new URL('./studio-builder-client.mjs', import.meta.url), 'utf8')
].join('\n');

export const paletteGroups = [
  {
    id: 'content',
    title: 'Content & Layout',
    items: [
      { type: 'text', label: 'Text section', detail: 'Heading and body copy' },
      { type: 'content-page', label: 'Article page', detail: 'Intro and structured sections' },
      { type: 'layout', label: 'Columns / Layout', detail: 'Responsive multi-block container' },
      { type: 'tabs-panel', label: 'Tabs panel', detail: 'Accessible tabbed content sections' },
      { type: 'accordion-panel', label: 'Accordion panel', detail: 'Collapsible FAQ or policy disclosures' },
      { type: 'stepper-panel', label: 'Stepper panel', detail: 'Sequential milestone steps' },
      { type: 'dialog-panel', label: 'Dialog / Drawer', detail: 'Slide-over protocol or help drawer' },
      { type: 'split-pane', label: 'Split pane', detail: 'Resizable two-pane guidance layout' }
    ]
  },
  {
    id: 'forms',
    title: 'Forms & Inputs',
    items: [
      { type: 'entity-form', label: 'Entity form', detail: 'Validated record creation form' },
      { type: 'form', label: 'Guided form', detail: 'Intro plus typed entity inputs' },
      { type: 'pallattu-form', label: 'Pallattu form', detail: 'Progressive @pallattu/forms entity form' },
      { type: 'workflow-intake', label: 'Workflow intake', detail: 'Dedicated request submission form' }
    ]
  },
  {
    id: 'tables',
    title: 'Tables & Views',
    items: [
      { type: 'entity-list', label: 'Entity table', detail: 'Searchable, filterable, editable list' },
      { type: 'browse-detail', label: 'Master-detail', detail: 'Synchronized table and side detail' },
      { type: 'records', label: 'Workflow register', detail: 'Read-only list linking to details' },
      { type: 'schedule-view', label: 'Schedule timeline', detail: 'Resource timeline and Gantt bars' },
      { type: 'calendar-view', label: 'Calendar view', detail: 'Month, week, day, and agenda calendar' },
      { type: 'tree-view', label: 'Tree view', detail: 'Expandable hierarchy grouped by field' },
      { type: 'query-builder', label: 'Query builder', detail: 'Interactive multi-rule filter workbench' },
      { type: 'data-ingest', label: 'CSV / XLSX import', detail: 'Schema-mapped bulk data importer' }
    ]
  },
  {
    id: 'workflows',
    title: 'Workflows',
    items: [
      { type: 'workflow', label: 'Workflow queue', detail: 'States, approvals, and request intake' },
      { type: 'kanban-board', label: 'Kanban board', detail: 'Workflow items grouped into status lanes' },
      { type: 'timeline-view', label: 'Activity timeline', detail: 'Chronological record and status history' },
      { type: 'command-palette', label: 'Command palette', detail: 'Keyboard Cmd/Ctrl+K quick navigation' },
      { type: 'action-menu', label: 'Action menu', detail: 'Popup menu linking to app pages' }
    ]
  },
  {
    id: 'analytics',
    title: 'Analytics & Integrations',
    items: [
      { type: 'operations-overview', label: 'KPI overview', detail: 'Summary counts, totals, and drill-downs' },
      { type: 'chart-panel', label: 'Chart panel', detail: 'Built-in bar, horizontal bar, donut, or pie' },
      { type: 'deck-panel', label: 'Bento deck', detail: 'Multi-widget KPI, chart, and table grid' },
      { type: 'chart', label: 'Chart', detail: 'Bar, horizontal bar, or donut chart' },
      { type: 'dashboard', label: 'Dashboard', detail: 'Multi-widget chart and table board' },
      { type: 'table', label: 'Pallattu table', detail: 'Sortable workflow table widget' },
      { type: 'connector-table', label: 'External API table', detail: 'Bound external connector rows' }
    ]
  }
];

export function renderBuilderPage({ starters = [], initialDraft = null, localMode = false, revision = '', previewHref = '', installedCapabilities = null, draftsEnabled = false, releaseEnabled = false, showcase = false } = {}) {
  const initialPayload = {
    starters,
    initialDraft,
    localMode,
    revision,
    previewHref,
    installedCapabilities,
    draftsEnabled,
    releaseEnabled,
    themePresets: BUILDER_THEME_PRESETS,
    validatePath: builderValidatePath,
    savePath: builderSavePath,
    comparePath: builderComparePath,
    historyPath: builderHistoryPath,
    checkpointPath: builderCheckpointPath,
    openDraftPath: builderOpenDraftPath,
    restoreRevisionPath: builderRestoreRevisionPath,
    releasePath: builderReleasePath,
    showcase
  };
  const safeJson = JSON.stringify(initialPayload).replace(/</g, '\\u003c');
  const installedSet = Array.isArray(installedCapabilities) ? new Set(installedCapabilities) : null;

  const starterOptions = [
    '<option value="__blank">Blank app</option>',
    ...starters.map(item => '<option value="' + esc(item.id) + '">' + esc(item.name) + ' (starter)</option>')
  ].join('');

  const paletteHtml = paletteGroups.map(group =>
    '<div class="palette-group" data-palette-group="' + esc(group.id) + '">' +
    '<h3>' + esc(group.title) + '</h3>' +
    '<div class="palette-list">' +
    group.items.map(item => {
      const optionalNote = installedSet && !installedSet.has(item.type)
        ? '<span class="palette-item-badge">Optional pack</span>'
        : '';
      return '<button type="button" class="palette-item" draggable="true" data-palette-type="' + esc(item.type) + '">' +
        '<strong>' + esc(item.label) + '</strong><span>' + esc(item.detail) + '</span>' + optionalNote + '</button>';
    }).join('') +
    '</div></div>'
  ).join('');

  const topNavItems = [
    { href: builderPath, label: 'Visual Builder', current: true },
    { href: studioPath, label: 'Templates' },
    { href: docsPath, label: 'Docs' },
    { href: getStartedPath, label: 'Get Started' },
    { href: '/', label: 'Home' }
  ];

  const exportMoreControls = [
    '<button type="button" id="builder-gen-samples" class="btn">Generate samples</button>',
    '<button type="button" id="builder-clear-samples" class="btn" hidden>Clear samples</button>',
    '<button type="button" id="builder-copy-json" class="btn">Copy JSON</button>',
    ...(localMode ? ['<button type="button" id="builder-download-json" class="btn">Download .json</button>'] : []),
    '<button type="button" id="builder-import-btn" class="btn">Import .json</button>',
    '<input id="builder-import-input" type="file" accept=".json,application/json" hidden>'
  ].join('');

  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Visual Builder | Sintheto Studio</title>' +
    '<style>' + hostChromeCss + builderCss + '</style></head><body>' +
    '<a class="skip-link" href="#builder-canvas-region">Skip to canvas</a>' +
    renderHostHeader({
      brandHref: studioPath,
      brandLabel: 'Sintheto Studio',
      badge: 'Visual Builder',
      navItems: topNavItems,
      navLabel: 'Studio navigation',
      headerClass: 'builder-bar'
    }) +

    '<section class="builder-toolbar" aria-label="Builder controls"><div class="builder-toolbar-inner">' +
    '<div class="toolbar-group toolbar-group-start">' +
    '<label class="toolbar-label" for="builder-starter-select">Starter</label>' +
    '<select id="builder-starter-select" class="builder-select">' + starterOptions + '</select>' +
    '</div>' +
    '<div class="toolbar-group toolbar-group-center">' +
    '<div class="segmented" role="group" aria-label="Workspace view">' +
    '<button type="button" data-view-mode="canvas" aria-pressed="true">Canvas</button>' +
    '<button type="button" data-view-mode="split" aria-pressed="false">Split</button>' +
    '<button type="button" data-view-mode="flow" aria-pressed="false">Flow</button>' +
    '<button type="button" data-view-mode="compare" aria-pressed="false">Compare</button>' +
    '<button type="button" data-view-mode="history" aria-pressed="false">History</button>' +
    '<button type="button" data-view-mode="release" aria-pressed="false">Release</button>' +
    '<button type="button" data-view-mode="json" aria-pressed="false">JSON</button>' +
    '</div>' +
    '</div>' +
    '<div class="toolbar-group toolbar-group-end">' +
    '<button type="button" id="builder-undo" class="btn" disabled>Undo</button>' +
    '<button type="button" id="builder-redo" class="btn" disabled>Redo</button>' +
    '<span id="builder-validity" class="validity-pill is-valid" role="status">Valid v1</span>' +
    (localMode ? '<button type="button" id="builder-save-server" class="btn btn-primary">Save to Studio</button>' +
      '<a id="builder-open-preview" class="btn" href="' + esc(previewHref) + '"' + (initialDraft ? '' : ' hidden') + '>Open live preview</a>' :
      '<button type="button" id="builder-download-json" class="btn btn-primary">Download .json</button>') +
    '<details class="toolbar-more"><summary class="btn">More \u25be</summary><div class="toolbar-more-menu">' +
    exportMoreControls +
    '</div></details>' +
    '<span id="builder-status" class="toolbar-status" role="status" aria-live="polite"></span>' +
    '</div>' +
    '</div></section>' +

    '<div class="builder-shell">' +
    '<aside class="builder-left" aria-label="Pages, components, data and workflows">' +
    '<div class="rail-tabs" role="tablist" aria-label="Builder left panels">' +
    '<button type="button" role="tab" data-rail-tab="build" aria-selected="true">Build</button>' +
    '<button type="button" role="tab" data-rail-tab="data" aria-selected="false">Data</button>' +
    '<button type="button" role="tab" data-rail-tab="workflows" aria-selected="false">Workflows</button>' +
    '</div>' +
    '<div id="builder-build-panel" class="rail-tab-panel" role="tabpanel">' +
    '<section class="rail-section" aria-labelledby="pages-heading">' +
    '<div class="rail-header"><h2 id="pages-heading" class="rail-title">Pages</h2>' +
    '<button type="button" id="builder-add-page" class="btn btn-sm">+ Add page</button></div>' +
    '<ul id="builder-pages-list" class="page-list"></ul>' +
    '</section>' +
    '<section class="rail-section" aria-labelledby="palette-heading">' +
    '<div class="rail-header"><h2 id="palette-heading" class="rail-title">Components</h2></div>' +
    '<label class="sr-only" for="builder-palette-filter" hidden>Filter components</label>' +
    '<input id="builder-palette-filter" class="palette-filter" type="search" placeholder="Filter components..." aria-label="Filter components">' +
    '<p class="inspector-note">Drag a component onto the canvas or click to add it to the active page.</p>' +
    '<div id="builder-palette-groups">' + paletteHtml + '</div>' +
    '</section>' +
    '</div>' +
    '<div id="builder-data-panel" class="rail-tab-panel" role="tabpanel" hidden></div>' +
    '<div id="builder-workflows-panel" class="rail-tab-panel" role="tabpanel" hidden></div>' +
    '</aside>' +

    '<main id="builder-canvas-region" class="builder-center mode-canvas" tabindex="-1">' +
    '<section class="canvas-pane" aria-label="App canvas">' +
    '<div class="canvas-controls-bar" role="toolbar" aria-label="Canvas preview controls">' +
    '<div class="segmented" role="group" aria-label="Canvas device">' +
    '<button type="button" data-device-mode="desktop" aria-pressed="true">Desktop</button>' +
    '<button type="button" data-device-mode="tablet" aria-pressed="false">Tablet</button>' +
    '<button type="button" data-device-mode="phone" aria-pressed="false">Phone</button>' +
    '</div>' +
    '<div class="segmented" role="group" aria-label="Canvas theme">' +
    '<button type="button" data-theme-mode="light" aria-pressed="true">Light</button>' +
    '<button type="button" data-theme-mode="dark" aria-pressed="false">Dark</button>' +
    '</div>' +
    '<label class="canvas-bar-field"><span>Preset</span>' +
    '<select id="builder-theme-preset" class="builder-select">' +
    '<option value="default">Sintheto Violet</option>' +
    '<option value="northline">Northline Indigo</option>' +
    '<option value="facilities">Facilities Teal</option>' +
    '<option value="service-desk">Service Desk Blue</option>' +
    '<option value="editorial">Resource Editorial</option>' +
    '<option value="meridian">Meridian Field Cyan</option>' +
    '<option value="pulse">Pulse Portal Dark</option>' +
    '<option value="midnight">Midnight Dark</option>' +
    '</select></label>' +
    '<label class="canvas-bar-field"><span>Role</span>' +
    '<select id="builder-role-preview" class="builder-select"><option value="">All roles</option></select></label>' +
    '</div>' +
    '<div id="builder-canvas-frame" class="canvas-frame is-light">' +
    '<div id="builder-canvas-content"></div>' +
    '</div>' +
    '</section>' +
    '<section id="builder-flow-pane" class="flow-pane" aria-label="Page flow map"></section>' +
    '<section id="builder-compare-pane" class="compare-pane" aria-label="Blueprint version comparison">' +
    '<div class="json-pane-head"><h2>Compare blueprint versions</h2>' +
    '<select id="builder-compare-baseline" class="builder-select" aria-label="Comparison baseline">' +
    '<option value="saved">Saved draft</option>' +
    '<option value="live">Live release</option>' +
    '</select></div>' +
    '<div id="builder-compare-output" class="inspector-note">Click Compare to review data, permission, rule, and layout changes.</div>' +
    '</section>' +
    '<section id="builder-history-pane" class="history-pane" aria-label="Persisted editing history">' +
    '<div class="json-pane-head"><h2>Saved drafts & revision history</h2>' +
    '<div class="toolbar-group"><input id="builder-checkpoint-label" type="text" class="palette-filter" placeholder="Checkpoint label">' +
    '<button type="button" id="builder-save-checkpoint" class="btn btn-sm btn-primary">Save checkpoint</button></div></div>' +
    '<div id="builder-history-output" class="inspector-note">Click History to view named drafts and revisions across sessions.</div>' +
    '</section>' +
    '<section id="builder-release-pane" class="release-pane" aria-label="Release controls">' +
    '<div class="json-pane-head"><h2>Release & rollback controls</h2>' +
    '<div class="toolbar-group">' +
    '<button type="button" id="builder-release-preflight" class="btn btn-sm">Preflight</button>' +
    '<button type="button" id="builder-release-stage" class="btn btn-sm">Stage</button>' +
    '<button type="button" id="builder-release-publish" class="btn btn-sm btn-primary">Publish</button>' +
    '</div></div>' +
    '<div id="builder-release-output" class="inspector-note">Click Release to inspect active releases, pending reviews, and rollback points.</div>' +
    '</section>' +
    '<section class="json-pane" aria-label="Live JSON blueprint">' +
    '<div class="json-pane-head"><h2>Blueprint JSON source</h2>' +
    '<span id="builder-json-bytes" class="json-stats">0 B / 128 KiB</span></div>' +
    '<div id="builder-validation-box" class="validation-box is-valid"></div>' +
    '<pre class="json-pre" tabindex="0"><code id="builder-json-output"></code></pre>' +
    '</section>' +
    '</main>' +

    '<aside class="builder-right" aria-label="Property inspector">' +
    '<div id="builder-inspector"></div>' +
    '</aside>' +
    '</div>' +

    '<script type="application/json" id="sintheto-builder-data">' + safeJson + '</script>' +
    '<script type="module" src="' + esc(builderScriptPath) + '"></script>' +
    '</body></html>';
}
