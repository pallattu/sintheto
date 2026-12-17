import { pagePath } from '../application.mjs';
import { computeEntityValues } from '../data-semantics.mjs';
import { allEntityFields, recordLabel } from '../entities.mjs';
import { esc } from '../render.mjs';
import { fail, id, list, shape, text } from '../validation.mjs';
import { workflowFields, workflowValue } from '../workflow-fields.mjs';
import { entityDisplayText } from './entity-form.mjs';

function buildWorkflowQueryModel(block, context) {
  const { appId, appPrefix, readRecords, workflowDefinition, entities, readEntity, locale: { t } } = context;
  const wf = workflowDefinition(block.source);
  const allFields = workflowFields(wf);
  const filterIds = block.fields ?? ['state', ...allFields.map(f => f.id)];
  const displayIds = block.columns ?? allFields.map(f => f.id).slice(0, 5);
  const schema = [];
  for (const key of filterIds) {
    if (key === 'text') {
      schema.push({ name: 'text', label: t(wf.fieldLabel), type: 'string' });
      continue;
    }
    if (key === 'state') {
      schema.push({ name: 'state', label: 'Status', type: 'enum', options: wf.states.map(s => ({ value: t(s.label), label: t(s.label) })) });
      continue;
    }
    const field = allFields.find(f => f.id === key);
    if (!field) continue;
    if (field.kind === 'number') schema.push({ name: field.id, label: t(field.label), type: 'number' });
    else if (field.choices) schema.push({ name: field.id, label: t(field.label), type: 'enum', options: field.choices.map(c => ({ value: t(c), label: t(c) })) });
    else if (field.target) {
      const target = entities.get(field.target);
      schema.push({ name: field.id, label: t(field.label), type: 'enum', options: readEntity(field.target).filter(r => !r.archivedAt).map(r => { const lbl = String(recordLabel(r, target)); return { value: lbl, label: lbl }; }) });
    } else schema.push({ name: field.id, label: t(field.label), type: 'string' });
  }
  const statesById = new Map(wf.states.map(s => [s.id, t(s.label)]));
  const displayFields = displayIds.map(key => allFields.find(f => f.id === key)).filter(Boolean);
  const rows = (readRecords(wf.id) ?? []).slice().reverse().map(row => {
    const out = {
      id: row.id,
      text: row.text,
      state: statesById.get(row.state) ?? row.state,
      ...(block.detailPage ? { _href: pagePath(appId, block.detailPage, row.id, appPrefix) } : {})
    };
    for (const field of allFields) {
      out[field.id] = field.kind === 'number'
        ? (row.values?.[field.id] ?? null)
        : workflowValue(field, row.values?.[field.id], context);
    }
    return out;
  });
  const columns = [{ key: 'text', label: t(wf.fieldLabel) }, { key: 'state', label: 'Status' },
    ...displayFields.map(f => ({ key: f.id, label: t(f.label) }))];
  return { schema, rows, columns };
}

function buildEntityQueryModel(block, context) {
  const { entities, readEntity, locale: { t } } = context;
  const entity = entities.get(block.entitySource);
  const allFields = allEntityFields(entity);
  const filterIds = block.fields ?? allFields.map(f => f.id);
  const displayIds = block.columns ?? allFields.map(f => f.id).slice(0, 5);
  const schema = filterIds.map(key => allFields.find(f => f.id === key)).filter(Boolean).map(field => {
    if (field.type === 'number') return { name: field.id, label: t(field.label), type: 'number' };
    if (field.type === 'boolean') return { name: field.id, label: t(field.label), type: 'boolean' };
    if (field.type === 'date') return { name: field.id, label: t(field.label), type: 'date' };
    if (field.type === 'reference') {
      const target = entities.get(field.target);
      return { name: field.id, label: t(field.label), type: 'enum',
        options: readEntity(field.target).filter(r => !r.archivedAt).map(r => { const lbl = String(recordLabel(r, target)); return { value: lbl, label: lbl }; }) };
    }
    return { name: field.id, label: t(field.label), type: 'string' };
  });
  const rawRows = readEntity(entity.id).filter(r => !r.archivedAt)
    .map(r => entity.computed?.length ? { ...r, values: computeEntityValues(entity, r) } : r);
  const rows = rawRows.map(row => {
    const out = { id: row.id };
    for (const field of allFields) {
      out[field.id] = field.type === 'number' || field.type === 'boolean'
        ? (row.values?.[field.id] ?? null)
        : entityDisplayText(field, row.values?.[field.id], context);
    }
    return out;
  });
  const columns = displayIds.map(key => allFields.find(f => f.id === key)).filter(Boolean).map(f => ({ key: f.id, label: t(f.label) }));
  return { schema, rows, columns };
}

export const queryBuilderCapability = {
  validate(block, at) {
    shape(block, ['type', 'id', 'heading', 'source', 'entitySource', 'fields', 'columns', 'detailPage'], at);
    id(block.id, at + '.id');
    text(block.heading, at + '.heading');
    const isWf = Object.hasOwn(block, 'source');
    if (isWf === Object.hasOwn(block, 'entitySource')) fail(at + ': choose exactly one source or entitySource');
    if (isWf) id(block.source, at + '.source');
    else id(block.entitySource, at + '.entitySource');
    for (const key of ['fields', 'columns']) {
      if (!Object.hasOwn(block, key)) continue;
      list(block[key], at + '.' + key);
      if (block[key].length > 12 || new Set(block[key]).size !== block[key].length) fail(at + '.' + key + ': must contain unique slugs');
      for (const entry of block[key]) id(entry, at + '.' + key);
    }
    if (Object.hasOwn(block, 'detailPage')) {
      if (!isWf) fail(at + ': detailPage requires a workflow source');
      id(block.detailPage, at + '.detailPage');
    }
  },
  validateLinks(block, { pages, workflows, entities, at }) {
    if (block.source) {
      const wf = workflows.get(block.source);
      if (!wf) fail(at + ': source must refer to a workflow in this app');
      const allowedFilter = new Set(['text', 'state', ...workflowFields(wf).map(f => f.id)]);
      const allowedCols = new Set(workflowFields(wf).map(f => f.id));
      if (block.fields?.some(k => !allowedFilter.has(k))) fail(at + ': fields must refer to declared workflow fields');
      if (block.columns?.some(k => !allowedCols.has(k))) fail(at + ': columns must refer to declared workflow fields');
      if (block.detailPage && pages.get(block.detailPage)?.recordSource !== block.source) {
        fail(at + ': detailPage must point to a record page with the same source');
      }
      return;
    }
    const entity = entities.get(block.entitySource);
    if (!entity) fail(at + ': entitySource must refer to a declared entity in this app');
    const allowed = new Set(allEntityFields(entity).map(f => f.id));
    if (block.fields?.some(k => !allowed.has(k))) fail(at + ': fields must refer to declared entity fields');
    if (block.columns?.some(k => !allowed.has(k))) fail(at + ': columns must refer to declared entity fields');
  },
  render(block, context) {
    const { locale: { t, msg, number } } = context;
    const model = block.source ? buildWorkflowQueryModel(block, context) : buildEntityQueryModel(block, context);
    const th = model.columns.map(col => '<th scope="col">' + esc(col.label) + '</th>').join('');
    const tr = model.rows.slice(0, 20).map(row => '<tr>' + model.columns.map((col, idx) => {
      const val = row[col.key] ?? '';
      return idx === 0 && row._href ? '<td><a href="' + esc(row._href) + '">' + esc(val) + '</a></td>' : '<td>' + esc(val) + '</td>';
    }).join('') + '</tr>').join('');
    const table = model.rows.length
      ? '<div class="entity-table"><table><thead><tr>' + th + '</tr></thead><tbody>' + tr + '</tbody></table></div>'
      : '<p class="empty-state">' + esc(msg('entity.noRecords')) + '</p>';
    return '<section class="query-builder-panel" data-sintheto-query="' + esc(JSON.stringify(model)) + '">' +
      '<h2>' + esc(t(block.heading)) + '</h2>' +
      '<div class="pallattu-query-mount" data-query-mount hidden></div>' +
      '<div class="query-results" data-query-results>' +
      '<div class="query-results-head"><span class="query-results-count" data-query-count>' +
      esc(number(model.rows.length)) + ' records</span></div>' + table + '</div></section>';
  }
};
