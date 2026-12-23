import { getBlueprintPages } from './studio-builder-flow.mjs';
import { pruneRemovedEntityFieldInApp, toSlug, walkBlockEntries } from './studio-builder-state.mjs';

const REL_SVG_NS = 'http://www.w3.org/2000/svg';

function makeRelSvgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS(REL_SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== undefined && value !== null) node.setAttribute(key, String(value));
  }
  if (text !== null) node.textContent = text;
  return node;
}

export function collectEntityRelationships(app) {
  const entities = Array.isArray(app?.entities) ? app.entities : [];
  const entityMap = new Map(entities.map(entity => [entity.id, entity]));
  const edges = [];
  const brokenBindings = [];

  for (const entity of entities) {
    for (const field of entity.fields ?? []) {
      if (field?.type !== 'reference') continue;
      const valid = Boolean(field.target && entityMap.has(field.target));
      edges.push({
        sourceKind: 'entity',
        sourceId: entity.id,
        sourceLabel: entity.label || entity.id,
        fieldId: field.id,
        fieldLabel: field.label || field.id,
        targetId: field.target || '',
        required: Boolean(field.required),
        broken: !valid
      });
      if (!valid) {
        brokenBindings.push({
          kind: 'missing-target-entity',
          pageId: null,
          blockPath: null,
          blockType: 'entity',
          entityId: entity.id,
          fieldId: field.id,
          targetId: field.target || '',
          message: 'Entity "' + entity.id + '" field "' + field.id + '" targets missing entity "' + (field.target || '(empty)') + '".'
        });
      }
    }
  }

  for (const page of getBlueprintPages(app)) {
    for (const { block, path } of walkBlockEntries(page.blocks)) {
      if (!block || typeof block !== 'object') continue;

      if (block.type === 'workflow') {
        for (const ref of block.referenceFields ?? []) {
          const valid = Boolean(ref?.target && entityMap.has(ref.target));
          edges.push({
            sourceKind: 'workflow',
            sourceId: block.id,
            sourceLabel: block.heading || block.id,
            pageId: page.id,
            blockPath: path,
            fieldId: ref?.id || '',
            fieldLabel: ref?.label || ref?.id || '',
            targetId: ref?.target || '',
            required: Boolean(ref?.required),
            broken: !valid
          });
          if (!valid) {
            brokenBindings.push({
              kind: 'missing-workflow-ref-target',
              pageId: page.id,
              blockPath: path,
              blockType: 'workflow',
              entityId: ref?.target || '',
              fieldId: ref?.id || '',
              message: 'Workflow "' + block.id + '" reference field "' + (ref?.id || '?') + '" targets missing entity "' + (ref?.target || '(empty)') + '".'
            });
          }
        }
        continue;
      }

      if (['entity-list', 'entity-form', 'form', 'pallattu-form', 'browse-detail', 'schedule-view', 'calendar-view', 'tree-view', 'timeline-view'].includes(block.type)) {
        const entity = entityMap.get(block.entity);
        if (!entity) {
          brokenBindings.push({
            kind: 'missing-block-entity',
            pageId: page.id,
            blockPath: path,
            blockType: block.type,
            entityId: block.entity || '',
            fieldId: null,
            message: 'Page "' + page.id + '" ' + block.type + ' references missing entity "' + (block.entity || '(empty)') + '".'
          });
          continue;
        }
        const fieldIds = new Set((entity.fields ?? []).map(f => f.id));
        const checkList = (values, role) => {
          for (const fieldId of values ?? []) {
            if (!fieldIds.has(fieldId)) {
              brokenBindings.push({
                kind: 'missing-entity-field',
                pageId: page.id,
                blockPath: path,
                blockType: block.type,
                entityId: entity.id,
                fieldId,
                message: 'Page "' + page.id + '" ' + block.type + ' ' + role + ' references missing field "' + entity.id + '.' + fieldId + '".'
              });
            }
          }
        };
        if (block.type === 'entity-list') {
          checkList(block.columns, 'column');
          checkList(block.search, 'search');
          checkList(block.filters, 'filter');
          checkList(block.sort, 'sort');
        } else if (block.type === 'browse-detail') {
          checkList(block.list?.columns, 'list column');
          checkList(block.list?.search, 'list search');
          checkList(block.list?.filters, 'list filter');
          checkList(block.list?.sort, 'list sort');
          checkList(block.detail?.fields, 'detail field');
        } else if (block.type === 'schedule-view' || block.type === 'calendar-view' || block.type === 'tree-view' || block.type === 'timeline-view') {
          for (const key of ['titleField', 'dateField', 'startField', 'durationField', 'resourceField', 'groupByField', 'parentField']) {
            if (block[key] && !fieldIds.has(block[key])) {
              brokenBindings.push({
                kind: 'missing-entity-field',
                pageId: page.id,
                blockPath: path,
                blockType: block.type,
                entityId: entity.id,
                fieldId: block[key],
                message: 'Page "' + page.id + '" ' + block.type + ' ' + key + ' references missing field "' + entity.id + '.' + block[key] + '".'
              });
            }
          }
        }
      }

      if (block.type === 'operations-overview' && block.entitySource) {
        const entity = entityMap.get(block.entitySource);
        if (!entity) {
          brokenBindings.push({
            kind: 'missing-block-entity',
            pageId: page.id,
            blockPath: path,
            blockType: block.type,
            entityId: block.entitySource,
            fieldId: null,
            message: 'Page "' + page.id + '" operations-overview references missing entity "' + block.entitySource + '".'
          });
          continue;
        }
        const fieldIds = new Set((entity.fields ?? []).map(f => f.id));
        for (const metric of block.metrics ?? []) {
          if (metric.sum && !fieldIds.has(metric.sum)) {
            brokenBindings.push({
              kind: 'missing-entity-field',
              pageId: page.id,
              blockPath: path,
              blockType: block.type,
              entityId: entity.id,
              fieldId: metric.sum,
              message: 'Page "' + page.id + '" metric "' + (metric.label || metric.sum) + '" sums missing field "' + entity.id + '.' + metric.sum + '".'
            });
          }
          if (metric.where?.field && !fieldIds.has(metric.where.field)) {
            brokenBindings.push({
              kind: 'missing-entity-field',
              pageId: page.id,
              blockPath: path,
              blockType: block.type,
              entityId: entity.id,
              fieldId: metric.where.field,
              message: 'Page "' + page.id + '" metric "' + (metric.label || metric.where.field) + '" filters on missing field "' + entity.id + '.' + metric.where.field + '".'
            });
          }
        }
      }
    }
  }

  return { entities, edges, brokenBindings };
}

export function addEntityRelationship(app, { sourceEntityId, fieldId, label, targetEntityId, required = false }) {
  const entities = Array.isArray(app?.entities) ? app.entities : [];
  const source = entities.find(e => e.id === sourceEntityId);
  const target = entities.find(e => e.id === targetEntityId);
  if (!source) return { ok: false, error: 'Source entity "' + sourceEntityId + '" was not found.' };
  if (!target) return { ok: false, error: 'Target entity "' + targetEntityId + '" was not found.' };
  if (!Array.isArray(source.fields)) source.fields = [];
  const existingIds = new Set(source.fields.map(f => f.id));
  const nextLabel = String(label || target.label || target.id).trim();
  const nextId = fieldId && !existingIds.has(fieldId) ? fieldId : toSlug(fieldId || nextLabel, existingIds, 'ref');
  const field = {
    id: nextId,
    label: nextLabel,
    type: 'reference',
    target: target.id,
    ...(required ? { required: true } : {})
  };
  source.fields.push(field);
  return { ok: true, field, brokenBindings: collectEntityRelationships(app).brokenBindings };
}

export function updateEntityRelationship(app, { sourceEntityId, fieldId, targetEntityId, label, required }) {
  const entities = Array.isArray(app?.entities) ? app.entities : [];
  const source = entities.find(e => e.id === sourceEntityId);
  if (!source) return { ok: false, error: 'Source entity "' + sourceEntityId + '" was not found.' };
  const field = (source.fields ?? []).find(f => f.id === fieldId && f.type === 'reference');
  if (!field) return { ok: false, error: 'Reference field "' + sourceEntityId + '.' + fieldId + '" was not found.' };
  if (targetEntityId !== undefined) {
    if (!entities.some(e => e.id === targetEntityId)) {
      return { ok: false, error: 'Target entity "' + targetEntityId + '" was not found.' };
    }
    field.target = targetEntityId;
  }
  if (label !== undefined && String(label).trim()) field.label = String(label).trim();
  if (required !== undefined) {
    if (required) field.required = true;
    else delete field.required;
  }
  return { ok: true, field, brokenBindings: collectEntityRelationships(app).brokenBindings };
}

export function removeEntityRelationship(app, { sourceEntityId, fieldId, cleanupDependents = false }) {
  const entities = Array.isArray(app?.entities) ? app.entities : [];
  const source = entities.find(e => e.id === sourceEntityId);
  if (!source || !Array.isArray(source.fields)) {
    return { removed: false, brokenBindings: collectEntityRelationships(app).brokenBindings };
  }
  const idx = source.fields.findIndex(f => f.id === fieldId && f.type === 'reference');
  if (idx < 0) {
    return { removed: false, brokenBindings: collectEntityRelationships(app).brokenBindings };
  }
  source.fields.splice(idx, 1);
  if (cleanupDependents) {
    const fallbackFieldId = source.fields[0]?.id;
    pruneRemovedEntityFieldInApp(app, sourceEntityId, fieldId, fallbackFieldId);
  }
  return { removed: true, brokenBindings: collectEntityRelationships(app).brokenBindings };
}

export function renderEntityRelationshipDiagram(container, app, { commitMutation, setStatus, onJumpToBlock, makeFieldRow } = {}) {
  const wrap = document.createElement('section');
  wrap.className = 'model-card rel-diagram-card';
  const head = document.createElement('div');
  head.className = 'inspector-section-head';
  const heading = document.createElement('span');
  heading.textContent = 'Relationship diagram';
  head.appendChild(heading);
  wrap.appendChild(head);

  const report = collectEntityRelationships(app);
  if (!report.entities.length) {
    const empty = document.createElement('p');
    empty.className = 'inspector-note';
    empty.textContent = 'Add at least two entities to connect relationships visually.';
    wrap.appendChild(empty);
    container.appendChild(wrap);
    return;
  }

  // Render SVG diagram
  const boxW = 128;
  const boxH = 44;
  const gapX = 36;
  const gapY = 34;
  const cols = Math.min(2, report.entities.length);
  const rows = Math.ceil(report.entities.length / cols);
  const svgW = cols * boxW + Math.max(0, cols - 1) * gapX + 24;
  const svgH = rows * boxH + Math.max(0, rows - 1) * gapY + 34;
  const coords = new Map();
  const svg = makeRelSvgEl('svg', {
    class: 'rel-diagram-svg',
    viewBox: '0 0 ' + svgW + ' ' + svgH,
    role: 'img',
    'aria-label': 'Entity relationship diagram'
  });
  const defs = makeRelSvgEl('defs');
  const okMarker = makeRelSvgEl('marker', { id: 'sin-rel-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto' });
  okMarker.appendChild(makeRelSvgEl('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill: '#6138d1' }));
  const badMarker = makeRelSvgEl('marker', { id: 'sin-rel-arrow-broken', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto' });
  badMarker.appendChild(makeRelSvgEl('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill: '#b91c1c' }));
  defs.append(okMarker, badMarker);
  svg.appendChild(defs);

  report.entities.forEach((entity, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = 12 + col * (boxW + gapX);
    const y = 14 + row * (boxH + gapY);
    coords.set(entity.id, { x, y, cx: x + boxW / 2, cy: y + boxH / 2 });
    const g = makeRelSvgEl('g', { class: 'rel-node' });
    g.appendChild(makeRelSvgEl('rect', { x, y, width: boxW, height: boxH, rx: 8, fill: 'var(--sin-surface,#fff)', stroke: 'var(--sin-accent,#6138d1)', 'stroke-width': 1.5 }));
    g.appendChild(makeRelSvgEl('text', { x: x + boxW / 2, y: y + 19, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700, fill: 'var(--sin-text,#211b34)' }, (entity.label || entity.id).slice(0, 16)));
    g.appendChild(makeRelSvgEl('text', { x: x + boxW / 2, y: y + 34, 'text-anchor': 'middle', 'font-size': 9.5, fill: 'var(--sin-muted,#5a5072)' }, entity.id.slice(0, 18)));
    svg.appendChild(g);
  });

  report.edges.filter(e => e.sourceKind === 'entity').forEach((edge, idx) => {
    const from = coords.get(edge.sourceId);
    const to = coords.get(edge.targetId);
    if (!from || !to) return;
    const isSelf = edge.sourceId === edge.targetId;
    const stroke = edge.broken ? '#b91c1c' : '#6138d1';
    const d = isSelf
      ? 'M ' + (from.x + boxW - 14) + ' ' + from.y + ' C ' + (from.x + boxW + 18) + ' ' + (from.y - 20) + ', ' + (from.x + boxW + 18) + ' ' + (from.y + boxH + 10) + ', ' + (from.x + boxW) + ' ' + (from.y + boxH - 12)
      : 'M ' + from.cx + ' ' + from.cy + ' Q ' + ((from.cx + to.cx) / 2) + ' ' + ((from.cy + to.cy) / 2 - 14 - (idx % 2) * 10) + ' ' + to.cx + ' ' + to.cy;
    svg.appendChild(makeRelSvgEl('path', {
      d,
      fill: 'none',
      stroke,
      'stroke-width': 1.6,
      'stroke-dasharray': edge.broken ? '4 3' : undefined,
      'marker-end': edge.broken ? 'url(#sin-rel-arrow-broken)' : 'url(#sin-rel-arrow)',
      class: edge.broken ? 'rel-edge-broken' : 'rel-edge'
    }));
  });

  wrap.appendChild(svg);

  // Active relationships list with change/remove controls
  const entityEdges = report.edges.filter(e => e.sourceKind === 'entity');
  if (entityEdges.length) {
    const list = document.createElement('div');
    list.className = 'rel-edge-list';
    for (const edge of entityEdges) {
      const row = document.createElement('div');
      row.className = 'rule-row' + (edge.broken ? ' is-broken' : '');
      const title = document.createElement('div');
      title.className = 'inspector-section-head';
      const label = document.createElement('span');
      label.textContent = edge.sourceId + '.' + edge.fieldId + ' -> ' + (edge.targetId || '?');
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn btn-sm';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', () => {
        commitMutation?.(() => {
          removeEntityRelationship(app, { sourceEntityId: edge.sourceId, fieldId: edge.fieldId, cleanupDependents: false });
        });
        setStatus?.('Removed relationship ' + edge.sourceId + '.' + edge.fieldId + '.');
      });
      title.append(label, removeBtn);

      const targetSelect = document.createElement('select');
      for (const ent of report.entities) {
        const opt = document.createElement('option');
        opt.value = ent.id;
        opt.textContent = ent.label + ' (' + ent.id + ')';
        if (ent.id === edge.targetId) opt.selected = true;
        targetSelect.appendChild(opt);
      }
      targetSelect.setAttribute('aria-label', 'Target entity for ' + edge.sourceId + '.' + edge.fieldId);
      targetSelect.addEventListener('change', () => {
        commitMutation?.(() => {
          updateEntityRelationship(app, { sourceEntityId: edge.sourceId, fieldId: edge.fieldId, targetEntityId: targetSelect.value });
        });
        setStatus?.('Updated relationship target for ' + edge.sourceId + '.' + edge.fieldId + '.');
      });

      row.append(title, targetSelect);
      list.appendChild(row);
    }
    wrap.appendChild(list);
  }

  // Inline create relationship form
  if (report.entities.length >= 1) {
    const addBox = document.createElement('div');
    addBox.className = 'rule-row';
    const srcSelect = document.createElement('select');
    const dstSelect = document.createElement('select');
    for (const ent of report.entities) {
      const o1 = document.createElement('option');
      o1.value = ent.id;
      o1.textContent = ent.label + ' (' + ent.id + ')';
      srcSelect.appendChild(o1);
      const o2 = document.createElement('option');
      o2.value = ent.id;
      o2.textContent = ent.label + ' (' + ent.id + ')';
      dstSelect.appendChild(o2);
    }
    if (report.entities.length > 1) dstSelect.selectedIndex = 1;
    const labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.placeholder = 'Reference field label';
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-sm btn-primary';
    addBtn.textContent = '+ Connect relationship';
    addBtn.addEventListener('click', () => {
      commitMutation?.(() => {
        addEntityRelationship(app, {
          sourceEntityId: srcSelect.value,
          targetEntityId: dstSelect.value,
          label: labelInput.value.trim() || undefined
        });
      });
      setStatus?.('Connected ' + srcSelect.value + ' to ' + dstSelect.value + '.');
    });
    const wrapField = (text, input) => makeFieldRow ? makeFieldRow(text, input) : input;
    addBox.append(wrapField('From entity', srcSelect), wrapField('To entity', dstSelect), wrapField('Field label', labelInput), addBtn);
    wrap.appendChild(addBox);
  }

  // Broken bindings diagnostics
  if (report.brokenBindings.length) {
    const diagBox = document.createElement('div');
    diagBox.className = 'rel-binding-list';
    const diagHead = document.createElement('strong');
    diagHead.textContent = report.brokenBindings.length + ' broken binding(s):';
    diagBox.appendChild(diagHead);
    const ul = document.createElement('ul');
    for (const issue of report.brokenBindings) {
      const li = document.createElement('li');
      li.textContent = issue.message + ' ';
      if (issue.pageId && issue.blockPath && onJumpToBlock) {
        const jump = document.createElement('button');
        jump.type = 'button';
        jump.className = 'btn btn-sm';
        jump.textContent = 'Jump';
        jump.addEventListener('click', () => onJumpToBlock(issue.pageId, issue.blockPath));
        li.appendChild(jump);
      }
      ul.appendChild(li);
    }
    diagBox.appendChild(ul);
    wrap.appendChild(diagBox);
  }

  container.appendChild(wrap);
}
