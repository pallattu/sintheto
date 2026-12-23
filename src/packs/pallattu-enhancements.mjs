import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pallattuVersion, readPallattuPackage, supportedPallattuVersions, usesUmdCharts } from './pallattu-assets.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const defaultSearchDirs = () => [
  process.env.SINTHETO_PALLATTU_DIR,
  process.cwd(),
  resolve(repoRoot, '../pallattu-deck/packages')
].filter(Boolean);

const chartPanelMountPath = '/__sintheto/pallattu-chart-panel-client.mjs';
const deckPanelMountPath = '/__sintheto/pallattu-deck-panel-client.mjs';
const registerTableMountPath = '/__sintheto/pallattu-register-table-client.mjs';
const scheduleMountPath = '/__sintheto/pallattu-schedule-client.mjs';
const queryMountPath = '/__sintheto/pallattu-query-client.mjs';
const ingestMountPath = '/__sintheto/pallattu-ingest-client.mjs';
const uiMountPath = '/__sintheto/pallattu-ui-client.mjs';

const deckSiblings = ['data', 'layout', 'charts', 'table'];
const deckStylePath = version => '/__sintheto/pallattu-deck-' + version + '.css';
const deckSourcePath = (name, version) => '/__sintheto/pallattu-deck-' + name + '-' + version + '.mjs';

function assertVersion(name, version) {
  if (!supportedPallattuVersions.includes(version)) {
    throw new Error('Unsupported @pallattu/' + name + ' version: ' + version + '.');
  }
}

function buildChartPanelScript(vendorPath, version) {
  const importLine = usesUmdCharts(version)
    ? `import "${vendorPath}";\nconst { PallattuChart } = globalThis.PallattuCharts;`
    : `import { PallattuChart } from "${vendorPath}";`;
  return `${importLine}
function readChartColors(data) {
  const styles = getComputedStyle(document.body);
  const series = [1, 2, 3, 4, 5, 6, 7, 8]
    .map(idx => styles.getPropertyValue("--sin-chart-" + idx).trim())
    .filter(Boolean);
  const toneMap = {
    success: styles.getPropertyValue("--sin-success-text").trim(),
    warning: styles.getPropertyValue("--sin-warning-text").trim(),
    danger: styles.getPropertyValue("--sin-danger-text").trim()
  };
  return data.map((row, idx) => (row.tone && toneMap[row.tone]) || series[idx % series.length]).filter(Boolean);
}
for (const panel of document.querySelectorAll("[data-sintheto-chart-panel]")) {
  const mount = panel.querySelector("[data-chart-mount]");
  const fallback = panel.querySelector("[data-chart-fallback]");
  if (!mount) continue;
  try {
    const cfg = JSON.parse(panel.dataset.sinthetoChartPanel);
    if (!Array.isArray(cfg.data) || !cfg.data.length) continue;
    const colors = readChartColors(cfg.data);
    mount.hidden = false;
    new PallattuChart(mount, {
      type: cfg.type,
      xField: cfg.xField,
      yField: cfg.yField,
      data: cfg.data,
      ...(colors.length === cfg.data.length ? { colors } : {})
    });
    if (fallback) fallback.hidden = true;
  } catch (error) {
    mount.replaceChildren();
    mount.hidden = true;
    if (fallback) fallback.hidden = false;
    console.error("Sintheto could not enhance chart panel:", error);
  }
}
`;
}

function buildDeckPanelScript(version) {
  const imports = [...deckSiblings, 'deck'].map(name => 'import "' + deckSourcePath(name, version) + '";').join('\n');
  return `${imports}
const link = document.createElement("link");
link.rel = "stylesheet";
link.href = new URL("${deckStylePath(version)}", import.meta.url).href;
document.head.append(link);
const { PallattuDeck, createDefaultConfig } = globalThis.PallattuDeck;
const theme = document.body.style.colorScheme === "dark" ? "dark" : "light";
for (const panel of document.querySelectorAll("[data-sintheto-deck-panel]")) {
  const mount = panel.querySelector("[data-deck-mount]");
  const fallback = panel.querySelector("[data-deck-fallback]");
  if (!mount) continue;
  try {
    const { config, datasets } = JSON.parse(panel.dataset.sinthetoDeckPanel);
    mount.hidden = false;
    new PallattuDeck({
      config: createDefaultConfig({ ...config, theme }),
      datasets,
      mode: "view",
      showToolbar: false,
      capabilities: { allowEdit: false, allowExport: false, allowShare: false }
    }).mount(mount);
    if (fallback) fallback.hidden = true;
  } catch (error) {
    mount.replaceChildren();
    mount.hidden = true;
    if (fallback) fallback.hidden = false;
    console.error("Sintheto could not enhance deck panel:", error);
  }
}
`;
}

function buildRegisterTableScript(vendorPath) {
  return `import { PallattuTable } from "${vendorPath}";
for (const panel of document.querySelectorAll("[data-sintheto-register-table]")) {
  const mount = panel.querySelector("[data-table-mount]");
  const fallback = panel.querySelector("[data-table-fallback]");
  if (!mount) continue;
  try {
    const cfg = JSON.parse(panel.dataset.sinthetoRegisterTable);
    if (!Array.isArray(cfg.rows) || !cfg.rows.length) continue;
    mount.hidden = false;
    new PallattuTable(mount, cfg);
    if (fallback) fallback.hidden = true;
  } catch (error) {
    mount.replaceChildren();
    mount.hidden = true;
    if (fallback) fallback.hidden = false;
    console.error("Sintheto could not enhance register table:", error);
  }
}
`;
}

function buildScheduleScript(vendorPath) {
  return `import { PallattuSchedule } from "${vendorPath}";
const theme = document.body.style.colorScheme === "dark" ? "dark" : "light";
for (const panel of document.querySelectorAll("[data-sintheto-schedule]")) {
  const mount = panel.querySelector("[data-schedule-mount]");
  const fallback = panel.querySelector("[data-schedule-fallback]");
  if (!mount) continue;
  try {
    const cfg = JSON.parse(panel.dataset.sinthetoSchedule);
    if (!Array.isArray(cfg.tasks) || !cfg.tasks.length) continue;
    mount.hidden = false;
    new PallattuSchedule(mount, {
      resources: cfg.resources,
      tasks: cfg.tasks,
      zoom: cfg.zoom || "day",
      theme,
      editable: false,
      showToolbar: true,
      showConflicts: true,
      showCriticalPath: Boolean(cfg.showCriticalPath)
    });
    if (fallback) fallback.hidden = true;
  } catch (error) {
    mount.replaceChildren();
    mount.hidden = true;
    if (fallback) fallback.hidden = false;
    console.error("Sintheto could not enhance schedule:", error);
  }
}
`;
}

function buildQueryScript(vendorPath) {
  return `import { PallattuQuery } from "${vendorPath}";
const theme = document.body.style.colorScheme === "dark" ? "dark" : "light";
function renderResults(container, columns, rows) {
  const countEl = container.querySelector("[data-query-count]");
  if (countEl) countEl.textContent = String(rows.length) + (rows.length === 1 ? " record" : " records");
  const oldTable = container.querySelector(".entity-table");
  const oldEmpty = container.querySelector(".empty-state");
  if (oldTable) oldTable.remove();
  if (oldEmpty) oldEmpty.remove();
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "No matching records.";
    container.appendChild(empty);
    return;
  }
  const wrap = document.createElement("div");
  wrap.className = "entity-table";
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const col of columns) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = col.label;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  const tbody = document.createElement("tbody");
  for (const row of rows.slice(0, 50)) {
    const tr = document.createElement("tr");
    columns.forEach((col, idx) => {
      const td = document.createElement("td");
      const val = row[col.key] == null ? "" : String(row[col.key]);
      if (idx === 0 && row._href) {
        const link = document.createElement("a");
        link.href = row._href;
        link.textContent = val;
        td.appendChild(link);
      } else {
        td.textContent = val;
      }
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }
  table.append(thead, tbody);
  wrap.appendChild(table);
  container.appendChild(wrap);
}
for (const panel of document.querySelectorAll("[data-sintheto-query]")) {
  const mount = panel.querySelector("[data-query-mount]");
  const results = panel.querySelector("[data-query-results]");
  if (!mount || !results) continue;
  try {
    const model = JSON.parse(panel.dataset.sinthetoQuery);
    mount.hidden = false;
    const query = new PallattuQuery(mount, {
      schema: model.schema,
      theme,
      viewMode: "builder",
      showSummary: true,
      onChange: () => {
        const matched = query.evaluate(model.rows);
        renderResults(results, model.columns, matched);
      }
    });
  } catch (error) {
    mount.replaceChildren();
    mount.hidden = true;
    console.error("Sintheto could not enhance query builder:", error);
  }
}
`;
}

function buildIngestScript(vendorPath) {
  return `import { PallattuIngest } from "${vendorPath}";
const theme = document.body.style.colorScheme === "dark" ? "dark" : "light";
for (const panel of document.querySelectorAll("[data-sintheto-ingest]")) {
  const mount = panel.querySelector("[data-ingest-mount]");
  const fallback = panel.querySelector("[data-ingest-fallback]");
  if (!mount) continue;
  try {
    const cfg = JSON.parse(panel.dataset.sinthetoIngest);
    mount.hidden = false;
    const toolbar = document.createElement("div");
    toolbar.className = "ingest-toolbar";
    const wizardHost = document.createElement("div");
    mount.append(toolbar, wizardHost);
    const wizard = new PallattuIngest(wizardHost, {
      schema: cfg.schema,
      theme,
      allowPaste: true,
      allowPresetExport: true,
      onCommit: async payload => ({ accepted: payload.rows.length, rejected: [] })
    });
    if (cfg.sampleCsv) {
      const sampleBtn = document.createElement("button");
      sampleBtn.type = "button";
      sampleBtn.textContent = "Load sample CSV";
      sampleBtn.addEventListener("click", () => {
        wizard.loadText(cfg.sampleCsv, { fileName: "sample.csv" });
      });
      toolbar.appendChild(sampleBtn);
    }
    if (fallback) fallback.hidden = true;
  } catch (error) {
    mount.replaceChildren();
    mount.hidden = true;
    if (fallback) fallback.hidden = false;
    console.error("Sintheto could not enhance data ingest:", error);
  }
}
`;
}

export function registerScheduleWithModule(registry, moduleSource, { version = pallattuVersion } = {}) {
  assertVersion('schedule', version);
  const vendorPath = '/__sintheto/pallattu-schedule-' + version + '.mjs';
  registry.addScript('schedule-view', scheduleMountPath);
  return new Map([[vendorPath, moduleSource], [scheduleMountPath, buildScheduleScript(vendorPath)]]);
}

export function registerPallattuSchedule(registry, options = {}) {
  const pkg = readPallattuPackage('schedule', options);
  return registerScheduleWithModule(registry, pkg.esm(), { version: pkg.version });
}

export function registerQueryWithModule(registry, moduleSource, { version = pallattuVersion } = {}) {
  assertVersion('query', version);
  const vendorPath = '/__sintheto/pallattu-query-' + version + '.mjs';
  registry.addScript('query-builder', queryMountPath);
  return new Map([[vendorPath, moduleSource], [queryMountPath, buildQueryScript(vendorPath)]]);
}

export function registerPallattuQuery(registry, options = {}) {
  const pkg = readPallattuPackage('query', options);
  return registerQueryWithModule(registry, pkg.esm(), { version: pkg.version });
}

export function registerIngestWithModule(registry, moduleSource, { version = pallattuVersion } = {}) {
  assertVersion('ingest', version);
  const vendorPath = '/__sintheto/pallattu-ingest-' + version + '.mjs';
  registry.addScript('data-ingest', ingestMountPath);
  return new Map([[vendorPath, moduleSource], [ingestMountPath, buildIngestScript(vendorPath)]]);
}

export function registerPallattuIngest(registry, options = {}) {
  const pkg = readPallattuPackage('ingest', options);
  return registerIngestWithModule(registry, pkg.esm(), { version: pkg.version });
}

function buildUiScript(vendorPath) {
  return `import "${vendorPath}";
const { PallattuKanban, PallattuCalendar, PallattuTimeline, PallattuTabs, PallattuAccordion, PallattuStepper, PallattuTree, PallattuCommand, PallattuDialog, PallattuMenu, PallattuSplitPane, PallattuDatePicker, PallattuCombobox, PallattuToastRegion } = globalThis.PallattuUi;
const theme = document.body.style.colorScheme === "dark" ? "dark" : "light";
function hydrateLinks(fallback, spec) {
  if (!fallback) return spec;
  const hrefs = new Map();
  for (const anchor of fallback.querySelectorAll("a[data-ui-href-id]")) {
    const id = anchor.dataset.uiHrefId;
    const href = anchor.getAttribute("href");
    if (id && href) hrefs.set(id, href);
  }
  if (!hrefs.size) return spec;
  const patchList = list => Array.isArray(list) ? list.map(entry => entry && hrefs.has(entry.id) ? { ...entry, href: hrefs.get(entry.id) } : entry) : list;
  return {
    ...spec,
    ...(spec.primaryAction && hrefs.has("primary") ? { primaryAction: { ...spec.primaryAction, href: hrefs.get("primary") } } : {}),
    ...(Array.isArray(spec.cards) ? { cards: patchList(spec.cards) } : {}),
    ...(Array.isArray(spec.items) ? { items: patchList(spec.items) } : {}),
    ...(Array.isArray(spec.steps) ? { steps: patchList(spec.steps) } : {})
  };
}
const uiSpecs = [
  ["[data-sintheto-kanban]", "sinthetoKanban", "[data-kanban-mount]", "[data-kanban-fallback]", PallattuKanban, "kanban", null],
  ["[data-sintheto-calendar]", "sinthetoCalendar", "[data-calendar-mount]", "[data-calendar-fallback]", PallattuCalendar, "calendar", null],
  ["[data-sintheto-timeline]", "sinthetoTimeline", "[data-timeline-mount]", "[data-timeline-fallback]", PallattuTimeline, "timeline", null],
  ["[data-sintheto-tabs]", "sinthetoTabs", "[data-tabs-mount]", "[data-tabs-fallback]", PallattuTabs, "tabs", null],
  ["[data-sintheto-accordion]", "sinthetoAccordion", "[data-accordion-mount]", "[data-accordion-fallback]", PallattuAccordion, "accordion", null],
  ["[data-sintheto-stepper]", "sinthetoStepper", "[data-stepper-mount]", "[data-stepper-fallback]", PallattuStepper, "stepper", null],
  ["[data-sintheto-tree]", "sinthetoTree", "[data-tree-mount]", "[data-tree-fallback]", PallattuTree, "tree", null],
  ["[data-sintheto-command]", "sinthetoCommand", "[data-command-mount]", "[data-command-fallback]", PallattuCommand, "command", {
    globalShortcut: true,
    onSelect: ({ item }) => { if (item && item.href) window.location.assign(item.href); }
  }],
  ["[data-sintheto-dialog]", "sinthetoDialog", "[data-dialog-mount]", "[data-dialog-fallback]", PallattuDialog, "dialog", null],
  ["[data-sintheto-menu]", "sinthetoMenu", "[data-menu-mount]", "[data-menu-fallback]", PallattuMenu, "menu", null],
  ["[data-sintheto-split]", "sinthetoSplit", "[data-split-mount]", "[data-split-fallback]", PallattuSplitPane, "split-pane", null]
];
for (const [selector, dataKey, mountSel, fallbackSel, Ctor, label, extra] of uiSpecs) {
  for (const panel of document.querySelectorAll(selector)) {
    const mount = panel.querySelector(mountSel);
    const fallback = panel.querySelector(fallbackSel);
    if (!mount) continue;
    try {
      const spec = hydrateLinks(fallback, JSON.parse(panel.dataset[dataKey]));
      mount.hidden = false;
      new Ctor(mount, { ...spec, ...extra, theme });
      if (fallback) fallback.hidden = true;
    } catch (error) {
      mount.replaceChildren();
      mount.hidden = true;
      if (fallback) fallback.hidden = false;
      console.error("Sintheto could not enhance " + label + ":", error);
    }
  }
}
function findAssociatedLabel(el) {
  if (el.parentElement?.tagName === "LABEL") return { labelEl: el.parentElement, isWrapper: true };
  const linked = el.labels?.[0] || (el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]') : null);
  return linked ? { labelEl: linked, isWrapper: false } : { labelEl: null, isWrapper: false };
}
function extractLabelText(labelEl, isWrapper) {
  if (!labelEl) return "";
  if (isWrapper) {
    return Array.from(labelEl.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join(" ").trim();
  }
  return (labelEl.textContent || "").trim();
}
for (const dateInput of document.querySelectorAll('form.entity-entry input[type="date"], form.workflow-entry input[type="date"]')) {
  const mount = document.createElement("div");
  mount.className = "pallattu-input-mount";
  const { labelEl, isWrapper } = findAssociatedLabel(dateInput);
  const labelText = extractLabelText(labelEl, isWrapper);
  if (isWrapper && labelEl) labelEl.before(mount);
  else dateInput.after(mount);
  try {
    new PallattuDatePicker(mount, {
      name: dateInput.name,
      ...(labelText ? { label: labelText } : {}),
      value: dateInput.value || null,
      clearable: !dateInput.required,
      theme,
      onChange: ({ value }) => { dateInput.value = value || ""; }
    });
    dateInput.hidden = true;
    dateInput.disabled = true;
    if (labelEl) labelEl.hidden = true;
  } catch (error) {
    mount.remove();
    dateInput.hidden = false;
    dateInput.disabled = false;
    if (labelEl) labelEl.hidden = false;
    console.error("Sintheto could not enhance date picker:", error);
  }
}
for (const selectEl of document.querySelectorAll("form.entity-entry select, form.workflow-entry select")) {
  const allOptions = Array.from(selectEl.options);
  const blankOpt = allOptions.find(opt => !opt.value);
  const choices = allOptions.filter(opt => Boolean(opt.value)).map(opt => ({ value: opt.value, label: opt.textContent || opt.value }));
  const isBoolean = choices.length === 2 && choices[0].value === "true" && choices[1].value === "false";
  if (!choices.length || isBoolean) continue;
  const mount = document.createElement("div");
  mount.className = "pallattu-input-mount";
  const { labelEl, isWrapper } = findAssociatedLabel(selectEl);
  const labelText = extractLabelText(labelEl, isWrapper);
  if (isWrapper && labelEl) labelEl.before(mount);
  else selectEl.after(mount);
  try {
    new PallattuCombobox(mount, {
      name: selectEl.name,
      ...(labelText ? { label: labelText } : {}),
      value: selectEl.value || null,
      placeholder: blankOpt?.textContent?.trim() || "Select an option...",
      options: choices,
      theme,
      onChange: ({ values }) => { selectEl.value = values[0] || ""; }
    });
    selectEl.hidden = true;
    selectEl.disabled = true;
    if (labelEl) labelEl.hidden = true;
  } catch (error) {
    mount.remove();
    selectEl.hidden = false;
    selectEl.disabled = false;
    if (labelEl) labelEl.hidden = false;
    console.error("Sintheto could not enhance combobox:", error);
  }
}
const confirmBanner = document.getElementById("workflow-action-confirmation");
const confirmMessage = confirmBanner?.textContent?.trim();
if (confirmMessage && PallattuToastRegion) {
  try {
    const toastHost = document.createElement("div");
    toastHost.className = "pallattu-toast-mount";
    document.body.append(toastHost);
    new PallattuToastRegion(toastHost, {
      theme,
      position: "bottom-end",
      initialToasts: [{ id: "sintheto-confirm", message: confirmMessage, tone: "success", durationMs: 6000 }]
    });
  } catch (error) {
    console.error("Sintheto could not enhance workflow toast:", error);
  }
}
`;
}

export function registerUiWithModule(registry, moduleSource, { version = pallattuVersion } = {}) {
  assertVersion('ui', version);
  const vendorPath = '/__sintheto/pallattu-ui-' + version + '.mjs';
  for (const capability of ['kanban-board', 'calendar-view', 'timeline-view', 'tabs-panel', 'accordion-panel', 'stepper-panel', 'tree-view', 'command-palette', 'dialog-panel', 'action-menu', 'split-pane', 'entity-form', 'form', 'workflow-intake', 'workflow']) {
    registry.addScript(capability, uiMountPath);
  }
  return new Map([[vendorPath, moduleSource], [uiMountPath, buildUiScript(vendorPath)]]);
}

export function registerPallattuUi(registry, options = {}) {
  const pkg = readPallattuPackage('ui', options);
  return registerUiWithModule(registry, pkg.umd(), { version: pkg.version });
}

export function enablePallattuShowcasePacks(registry, options = {}) {
  const searchDirs = options.searchDirs ?? defaultSearchDirs();
  const opts = { ...options, searchDirs };
  const assets = new Map();

  try {
    const pkg = readPallattuPackage('charts', opts);
    const vendorPath = '/__sintheto/pallattu-charts-' + pkg.version + '.mjs';
    assets.set(vendorPath, usesUmdCharts(pkg.version) ? pkg.umd() : pkg.esm());
    assets.set(chartPanelMountPath, buildChartPanelScript(vendorPath, pkg.version));
    registry.addScript('chart-panel', chartPanelMountPath);
  } catch { /* Built-in SVG fallback stays active when @pallattu/charts is absent. */ }

  try {
    const deck = readPallattuPackage('deck', { ...opts, dependencies: deckSiblings });
    const siblingDirs = [dirname(deck.root), ...searchDirs];
    for (const name of deckSiblings) {
      const dep = readPallattuPackage(name, { fromDirectory: deck.root, version: deck.version, searchDirs: siblingDirs });
      assets.set(deckSourcePath(name, deck.version), dep.umd());
    }
    assets.set(deckSourcePath('deck', deck.version), deck.umd());
    assets.set(deckStylePath(deck.version), deck.deckCss());
    assets.set(deckPanelMountPath, buildDeckPanelScript(deck.version));
    registry.addScript('deck-panel', deckPanelMountPath);
  } catch { /* Built-in Bento deck fallback stays active when @pallattu/deck is absent. */ }

  try {
    const tbl = readPallattuPackage('table', opts);
    const vendorPath = '/__sintheto/pallattu-table-' + tbl.version + '.mjs';
    assets.set(vendorPath, tbl.esm());
    assets.set(registerTableMountPath, buildRegisterTableScript(vendorPath));
    registry.addScript('records', registerTableMountPath);
  } catch { /* Built-in table fallback stays active when @pallattu/table is absent. */ }

  for (const register of [registerPallattuSchedule, registerPallattuQuery, registerPallattuIngest, registerPallattuUi]) {
    try {
      for (const [key, value] of register(registry, opts)) assets.set(key, value);
    } catch { /* Built-in SSR fallbacks stay active when an optional package is absent. */ }
  }

  return assets;
}
