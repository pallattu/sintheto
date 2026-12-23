import { getBlueprintPages } from './studio-builder-flow.mjs';

const FIELD_LABEL_MAP = {
  title: 'Title',
  heading: 'Heading',
  label: 'Label',
  body: 'Body',
  detailPage: 'Detail page',
  intakePage: 'Intake page',
  entity: 'Entity',
  source: 'Workflow source',
  target: 'Target entity',
  op: 'Comparison',
  field: 'Field',
  value: 'Value'
};

function parsePathSegments(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return [];
  const cleaned = rawPath.replace(/^app\./, '');
  const parts = [];
  for (const match of cleaned.matchAll(/[a-zA-Z][a-zA-Z0-9-]*|\d+/g)) {
    const token = match[0];
    parts.push(/^\d+$/.test(token) ? Number(token) : token);
  }
  return parts;
}

function getAtPath(root, segments) {
  let node = root;
  for (const seg of segments) {
    if (!node || typeof node !== 'object' || !Object.hasOwn(node, seg)) return undefined;
    node = node[seg];
  }
  return node;
}

export function resolveDiagnosticTarget(app, diagnosticPath) {
  const segs = parsePathSegments(diagnosticPath);
  if (!segs.length) return { pageId: null, blockPath: null, railTab: 'build', entityId: null, workflowId: null, fieldKey: null };

  const pages = getBlueprintPages(app);
  let pageId = null;
  let blockPath = null;
  let railTab = 'build';
  let entityId = null;
  let workflowId = null;
  let fieldKey = null;

  if (segs[0] === 'entities') {
    railTab = 'data';
    const entity = typeof segs[1] === 'number' ? app.entities?.[segs[1]] : null;
    entityId = entity?.id ?? null;
    fieldKey = typeof segs.at(-1) === 'string' ? segs.at(-1) : null;
    return { pageId: null, blockPath: null, railTab, entityId, workflowId: null, fieldKey };
  }

  let cursor = 0;
  if (segs[0] === 'pages' && typeof segs[1] === 'number') {
    pageId = pages[segs[1]]?.id ?? null;
    cursor = 2;
  } else {
    pageId = pages[0]?.id ?? 'home';
  }

  if (segs[cursor] === 'blocks') {
    const path = [];
    while (segs[cursor] === 'blocks' && typeof segs[cursor + 1] === 'number') {
      path.push(segs[cursor + 1]);
      cursor += 2;
    }
    blockPath = path.length ? path : null;
    if (segs.includes('events') || segs.includes('numberFields') || segs.includes('states')) {
      railTab = 'workflows';
      const targetPage = pages.find(p => p.id === pageId);
      let blk = targetPage?.blocks;
      for (const idx of blockPath ?? []) {
        blk = Array.isArray(blk) ? blk[idx] : blk?.blocks?.[idx];
      }
      if (blk?.type === 'workflow') workflowId = blk.id;
    }
  }

  const last = segs.at(-1);
  if (typeof last === 'string') fieldKey = last;

  return { pageId, blockPath, railTab, entityId, workflowId, fieldKey };
}

export function buildSuggestedRepair(app, diagnostic) {
  if (!diagnostic) return null;
  const offer = diagnostic.repairOffer;
  const segs = parsePathSegments(diagnostic.path);
  const currentValue = segs.length ? getAtPath(app, segs) : undefined;

  if (offer?.mode === 'replace-block' && Array.isArray(offer.path) && offer.path.length >= 2) {
    const parentSegs = offer.path.slice(0, -1);
    const idx = offer.path.at(-1);
    return {
      label: offer.label || 'Replace with text',
      description: 'Replace unsupported component with a safe text placeholder.',
      previewBefore: typeof currentValue === 'string' ? currentValue : JSON.stringify(getAtPath(app, offer.path)?.type ?? 'block'),
      previewAfter: 'text ("Component unavailable")',
      apply(draft) {
        const parent = getAtPath(draft, parentSegs);
        if (!Array.isArray(parent) || !Number.isInteger(idx)) return false;
        parent[idx] = {
          type: 'text',
          heading: 'Component unavailable',
          body: diagnostic.capability
            ? 'This component requires the ' + String(diagnostic.capability).slice(0, 120) + ' capability.'
            : 'Replaced unsupported component.'
        };
        return true;
      }
    };
  }

  if (offer?.mode === 'select' && Array.isArray(offer.path) && Array.isArray(offer.options) && offer.options.length) {
    const [suggestedVal, suggestedLabel] = offer.options[0];
    const parentSegs = offer.path.slice(0, -1);
    const key = offer.path.at(-1);
    return {
      label: 'Set ' + (offer.label || key) + ' to "' + suggestedLabel + '"',
      description: 'Update invalid reference to an available declared option.',
      previewBefore: currentValue === undefined ? '(missing)' : String(currentValue),
      previewAfter: String(suggestedVal),
      apply(draft) {
        const parent = getAtPath(draft, parentSegs);
        if (!parent || typeof parent !== 'object') return false;
        parent[key] = suggestedVal;
        return true;
      }
    };
  }

  if (offer?.mode === 'text' && Array.isArray(offer.path)) {
    const parentSegs = offer.path.slice(0, -1);
    const key = offer.path.at(-1);
    const fallbackText = FIELD_LABEL_MAP[key] || 'Untitled';
    return {
      label: 'Set default ' + (offer.label || key),
      description: 'Fill missing required label text.',
      previewBefore: currentValue === undefined ? '(empty)' : String(currentValue),
      previewAfter: fallbackText,
      apply(draft) {
        const parent = getAtPath(draft, parentSegs);
        if (!parent || typeof parent !== 'object') return false;
        parent[key] = fallbackText;
        return true;
      }
    };
  }

  return null;
}

export function renderInlineDiagnostics(container, app, diagnostics, { onJump, onApplyRepair } = {}) {
  if (!Array.isArray(diagnostics) || !diagnostics.length) return;
  const list = document.createElement('div');
  list.className = 'diag-list';
  for (const diag of diagnostics) {
    const card = document.createElement('div');
    card.className = 'diag-card';
    const msg = document.createElement('div');
    msg.textContent = diag.message || diag.error || 'Validation issue';
    card.appendChild(msg);
    if (diag.path) {
      const code = document.createElement('code');
      code.textContent = diag.path;
      card.appendChild(code);
    }
    const target = resolveDiagnosticTarget(app, diag.path);
    const repair = buildSuggestedRepair(app, diag);
    const actions = document.createElement('div');
    actions.className = 'toolbar-group';
    if (onJump && (target.pageId || target.entityId)) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'btn btn-sm';
      jumpBtn.textContent = 'Jump to field';
      jumpBtn.addEventListener('click', () => onJump(target, diag));
      actions.appendChild(jumpBtn);
    }
    if (repair && onApplyRepair) {
      const preview = document.createElement('div');
      preview.className = 'inspector-note';
      preview.textContent = 'Suggested fix: ' + repair.previewBefore + ' -> ' + repair.previewAfter;
      card.appendChild(preview);
      const fixBtn = document.createElement('button');
      fixBtn.type = 'button';
      fixBtn.className = 'btn btn-sm btn-primary';
      fixBtn.textContent = 'Apply fix';
      fixBtn.addEventListener('click', () => onApplyRepair(repair, diag));
      actions.appendChild(fixBtn);
    }
    if (actions.childNodes.length) card.appendChild(actions);
    list.appendChild(card);
  }
  container.appendChild(list);
}
