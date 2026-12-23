import { appCss, boardCss, commandCss, consoleCss, editorialCss, portalCss, workspaceCss } from './workspace-ui.mjs';
import { appMonogram, navIcon } from './ui-design.mjs';
import { appPages, pagePath, walkBlocks } from './application.mjs';
import { deadlineStatus } from './workflow-deadline.mjs';

import { createPageState } from './page-state.mjs';
import { defaultPresentation } from './presentation.mjs';
import { localize } from './localization.mjs';
import { defaultTheme, tokenCss } from './theme.mjs';
import { homeContent, homeCss } from './home.mjs';

const symbols = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (value) => String(value).replace(/[&<>"']/g, (x) => symbols[x]);
const confirmationId = 'workflow-action-confirmation'; // One confirmation per navigation.
export const confirmationDescription = ' aria-describedby="' + confirmationId + '"';
export const confirmationMarkup = message => '<p class="workflow-confirmation" id="' + confirmationId +
  '" role="status">' + esc(message) + '</p>';
const shellClasses = {
  workspace: ' workspace-app',
  editorial: ' editorial-app',
  portal: ' portal-app',
  board: ' board-app',
  console: ' console-app',
  command: ' command-app'
};
const shellStyles = {
  workspace: workspaceCss,
  editorial: editorialCss,
  portal: portalCss,
  board: boardCss,
  console: consoleCss,
  command: commandCss
};
export function page(title, content, scripts = [], theme = defaultTheme, locale = localize({}), shell, navigation = '', options = {}) {
  const { msg } = locale;
  const { nonce, strictCsp = false, extraCss = '' } = options;
  const nonceAttr = nonce ? ' nonce="' + esc(nonce) + '"' : '';
  const layout = shellClasses[shell] ?? '';
  const bodyTokenRule = strictCsp
    ? 'body.app-body{color-scheme:' + theme.scheme + ';' + tokenCss(theme.tokens) + '}'
    : '';
  const stylesheet = appCss + (shellStyles[shell] ?? '') + bodyTokenRule + extraCss;
  const bodyStyleAttr = strictCsp ? '' : ' style="color-scheme:' + theme.scheme + ';' + tokenCss(theme.tokens) + '"';
  const fallbackTarget = navigation ? '' : ' id="main-content" tabindex="-1"';
  return '<!doctype html><html lang="' + esc(locale.lang) + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) +
    '</title><style' + nonceAttr + '>' + stylesheet + '</style></head><body class="app-body' + layout + '" data-typography="' + theme.typography +
    '" data-density="' + theme.density + '"' + bodyStyleAttr +
    ' data-scheme="' + theme.scheme + '"><a class="skip-link" href="#main-content">' + esc(msg('chrome.skipToContent')) + '</a>' + navigation +
    '<main' + fallbackTarget + '>' + content + '</main>' + scripts.map(path => '<script type="module" src="' + esc(path) + '"' + nonceAttr + '></script>').join('') + '</body></html>';
}
export function index(definitions, options = {}) {
  const nonceAttr = options.nonce ? ' nonce="' + esc(options.nonce) + '"' : '';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="description" content="Build apps from blueprints and run them with one shared Sintheto runtime.">' +
    '<title>Sintheto | App workspace</title><style' + nonceAttr + '>' + homeCss + '</style></head>' +
    '<body class="home">' + homeContent(definitions, esc) + '</body></html>';
}
export function render(app, current, registry, readRecords, record, entityAccess, theme = defaultTheme, locale = localize(app), presentation = defaultPresentation, renderOptions = {}) {
  const { nonce, strictCsp = false } = renderOptions;
  const { t, msg } = locale;
  const { formIssue, confirmation, appPrefix = '', ...dataAccess } = entityAccess ?? {};
  const detailConfirmation = record?.id && record.id === confirmation?.recordId && current.recordSource === confirmation.blockId;
  const renderedAt = entityAccess?.renderedAt ?? Date.now();
  const extraCssRules = [];
  const styleClasses = new Map();
  const componentTokenClasses = new Map();
  const registerStyle = strictCsp ? decls => {
    let cls = styleClasses.get(decls);
    if (!cls) {
      cls = 'sin-s' + styleClasses.size;
      styleClasses.set(decls, cls);
      extraCssRules.push('.' + cls + '{' + decls + '}');
    }
    return cls;
  } : undefined;
  const workflows = new Map();
  const fieldCurrencies = new Map();
  for (const appPage of appPages(app)) {
    for (const { block } of walkBlocks(appPage.blocks, registry)) {
      if (block.type === 'workflow') workflows.set(block.id, block);
      if (block.type === 'operations-overview' && block.source) {
        const cur = fieldCurrencies.get(block.source) ?? new Map();
        for (const metric of block.metrics ?? []) {
          if (metric.sum && metric.currency) cur.set(metric.sum, metric.currency);
        }
        fieldCurrencies.set(block.source, cur);
      }
    }
  }
  const context = {
    locale, presentation, strictCsp, registerStyle,
    workflowStates: id => workflows.get(id)?.states ?? [],
    workflowDefinition: id => workflows.get(id),
    workflowFieldCurrency: (workflowId, fieldId) => fieldCurrencies.get(workflowId)?.get(fieldId) ?? null,
    recordSource: current.recordSource,
    confirmation: detailConfirmation ? undefined : confirmation,
    appId: app.id, appPrefix, pageId: current.id,
    navPages: appPages(app).filter(p => !p.recordSource).map(p => ({ id: p.id, title: p.title })),
    readRecords, record, registry, ...dataAccess,
    pageBlocks: id => appPages(app).find(p => p.id === id)?.blocks ?? [],
    pageTitle: id => appPages(app).find(p => p.id === id)?.title,
    pageState: createPageState({ appId: app.id, appPrefix, page: current, query: entityAccess?.query ?? new URLSearchParams(), readEntity: entityAccess?.readEntity }),
    renderBlocks: blocks => blocks.map(block => {
      const target = formIssue && ((block.type === 'workflow' || block.type === 'entity-list') && block.id === formIssue.blockId ||
        block.type === 'workflow-intake' && block.source === formIssue.blockId);
      const markup = registry.get(block.type).render(block, target ? { ...context, formIssue } : context);
      const tokens = theme.componentTokens(block.type);
      if (!tokens) return markup;
      if (strictCsp) {
        let cls = componentTokenClasses.get(block.type);
        if (!cls) {
          cls = 'sin-tc-' + block.type;
          componentTokenClasses.set(block.type, cls);
          extraCssRules.push('.' + cls + '{' + tokenCss(tokens) + '}');
        }
        return '<div class="theme-component ' + cls + '">' + markup + '</div>';
      }
      return '<div class="theme-component" style="' + tokenCss(tokens) + '">' + markup + '</div>';
    }).join('')
  };
  function pageBadge(appPage) {
    if (!['workspace', 'portal', 'board', 'console', 'command'].includes(app.presentation) || typeof readRecords !== 'function') return '';
    const blocks = [...walkBlocks(appPage.blocks, registry)].map(({ block }) => block);
    const workflow = blocks.find(b => b.type === 'workflow');
    if (workflow) {
      let rows;
      try { rows = readRecords(workflow.id) ?? []; } catch { return ''; }
      const activeStates = new Set(workflow.queuePriority?.length
        ? workflow.queuePriority
        : workflow.states.filter(s => s.next?.length).map(s => s.id));
      const activeRows = rows.filter(row => activeStates.has(row.state));
      if (!activeRows.length) return '';
      const hasAlert = workflow.deadline && activeRows.some(row => ['overdue', 'escalation'].includes(deadlineStatus(workflow, row, renderedAt)));
      return '<span aria-hidden="true" class="app-nav-count"' + (hasAlert ? ' data-alert="true"' : '') + '>' + esc(locale.number(activeRows.length)) + '</span>';
    }
    const entityBlock = blocks.find(b => b.type === 'entity-list' || b.type === 'browse-detail');
    if (entityBlock && typeof entityAccess?.readEntity === 'function') {
      try {
        const count = entityAccess.readEntity(entityBlock.entity).filter(r => !r.archivedAt).length;
        return count > 0 ? '<span aria-hidden="true" class="app-nav-count app-nav-count-muted">' + esc(locale.number(count)) + '</span>' : '';
      } catch { return ''; }
    }
    const recordsBlock = blocks.find(b => b.type === 'records');
    if (recordsBlock) {
      try {
        const count = (readRecords(recordsBlock.source) ?? []).length;
        return count > 0 ? '<span aria-hidden="true" class="app-nav-count app-nav-count-muted">' + esc(locale.number(count)) + '</span>' : '';
      } catch { return ''; }
    }
    return '';
  }
  const localLinks = appPages(app).filter(p => !p.recordSource).map(p =>
    '<a href="' + esc(pagePath(app.id, p.id, undefined, appPrefix)) + '"' +
    (p.id === current.id ? ' aria-current="page"' : '') + '>' + navIcon(p) + '<span>' + esc(t(p.title)) + '</span>' + pageBadge(p) + '</a>'
  );
  const appTitle = t(app.title);
  const identity = '<a class="app-identity" href="' + esc(pagePath(app.id, 'home', undefined, appPrefix)) + '">' +
    '<span class="app-monogram" aria-hidden="true">' + esc(appMonogram(appTitle)) + '</span><span>' + esc(appTitle) + '</span></a>';
  const appLinks = (app.pages ? localLinks.join('') : '') +
    (appPrefix ? '' : '<a class="back-to-apps" href="/">' + esc(msg('chrome.allApps')) + '</a>');
  const nav = appLinks ? '<nav class="app-nav" aria-label="' + esc(msg('chrome.applicationNav')) + '">' + appLinks + '</nav>' : '';
  const navigation = app.presentation === 'workspace'
    ? '<aside class="workspace-rail">' + identity + nav + '</aside>'
    : ['portal', 'board', 'console', 'command'].includes(app.presentation)
      ? '<header class="' + app.presentation + '-bar"><div class="' + app.presentation + '-bar-inner">' + identity + nav + '</div></header>'
      : '<header class="app-masthead"><div class="app-masthead-inner">' + identity + nav + '</div></header>';
  const scripts = new Set();
  for (const { capability } of walkBlocks(current.blocks, registry)) {
    for (const script of capability.scripts) scripts.add(script);
  }
  const previewBanner = entityAccess?.preview ?
    '<p class="preview-note" role="note"><strong>' + esc(msg('chrome.draftPreview')) + '</strong> ' + esc(msg('chrome.draftPreviewNote')) + '</p>' : '';
  const content = '<header class="app-page-heading">' + previewBanner + '<h1 id="main-content" tabindex="-1"' +
    (detailConfirmation ? confirmationDescription : '') + '>' + esc(t(current.title)) + '</h1>' +
    (detailConfirmation ? confirmationMarkup(t(confirmation.message)) : '') +
    '</header><div class="app-panels">' + context.renderBlocks(current.blocks) + '</div>';
  return page(t(current.title), content, [...scripts], theme, locale, app.presentation, navigation, {
    nonce, strictCsp, extraCss: extraCssRules.join('')
  });
}
