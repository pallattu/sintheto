import { pagePath } from '../application.mjs';
import { computeEntityValues } from '../data-semantics.mjs';
import { allEntityFields, recordLabel } from '../entities.mjs';
import { esc } from '../render.mjs';
import { semanticTone } from '../ui-design.mjs';
import { fail, id, list, shape, text } from '../validation.mjs';
import { workflowFields, workflowValue } from '../workflow-fields.mjs';
import { entityDisplayText } from './entity-form.mjs';

function buildWorkflowTimelineItems(block, context) {
  const { appId, appPrefix, readRecords, workflowDefinition, entities, readEntity, locale: { t, dateLabel } } = context;
  const workflow = workflowDefinition?.(block.source);
  if (!workflow) return [];
  const allFields = workflowFields(workflow);
  const selectedFields = (block.fields ?? []).map(key => allFields.find(field => field.id === key)).filter(Boolean);
  const statesById = new Map(workflow.states.map(state => [state.id, state]));
  const rows = (readRecords(workflow.id) ?? []).slice().reverse();

  const assignmentField = workflow.assignment?.field
    ? allFields.find(field => field.id === workflow.assignment.field)
    : null;
  const entityNames = new Map();
  if (assignmentField?.target) {
    const targetEntity = entities?.get(assignmentField.target);
    for (const row of readEntity?.(assignmentField.target) ?? []) {
      entityNames.set(row.id, targetEntity ? recordLabel(row, targetEntity) : row.id);
    }
  }

  const entries = rows.map(row => {
    const state = statesById.get(row.state);
    const stateLabel = t(state?.label ?? row.state);
    const step = row.history?.at(-1);
    const rawStamp = (typeof step?.at === 'string' && step.at.trim()) ||
      (typeof row.updatedAt === 'string' && row.updatedAt.trim()) ||
      (typeof row.createdAt === 'string' && row.createdAt.trim()) ||
      stateLabel;
    const sortMs = Date.parse(rawStamp);
    const stamp = Number.isFinite(sortMs) && typeof dateLabel === 'function' ? dateLabel(sortMs) : rawStamp;
    const tone = semanticTone(row.state);
    const href = block.detailPage ? pagePath(appId, block.detailPage, row.id, appPrefix) : undefined;
    const assignedRaw = assignmentField ? row.values?.[assignmentField.id] : undefined;
    const actor = (typeof step?.actorId === 'string' && step.actorId.trim()) ||
      (assignedRaw ? String(entityNames.get(assignedRaw) ?? workflowValue(assignmentField, assignedRaw, context)) : '');
    const descriptionParts = [];
    if (step?.from && step?.to) {
      const fromLabel = t(statesById.get(step.from)?.label ?? step.from);
      const toLabel = t(statesById.get(step.to)?.label ?? step.to);
      descriptionParts.push(fromLabel + ' \u2192 ' + toLabel);
    }
    if (step?.reason) descriptionParts.push(String(step.reason));
    const metadata = selectedFields
      .map(field => ({ label: t(field.label), value: workflowValue(field, row.values?.[field.id], context) }))
      .filter(entry => Boolean(entry.value));

    return {
      sortMs,
      item: {
        id: row.id,
        title: String(row.text || row.id),
        timestamp: stamp,
        ...(descriptionParts.length ? { description: descriptionParts.join(': ') } : {}),
        ...(actor ? { actor } : {}),
        category: stateLabel,
        ...(tone ? { tone } : {}),
        ...(href ? { href } : {}),
        ...(metadata.length ? { metadata: metadata.map(m => ({ label: m.label, value: String(m.value) })) } : {})
      }
    };
  });

  entries.sort((a, b) => {
    if (Number.isFinite(a.sortMs) && Number.isFinite(b.sortMs)) return b.sortMs - a.sortMs;
    return 0;
  });
  return entries.map(entry => entry.item);
}

function buildEntityTimelineItems(block, context) {
  const { entities, readEntity, locale: { t } } = context;
  const entity = entities.get(block.entitySource);
  if (!entity) return [];
  const allFields = allEntityFields(entity);
  const fieldById = new Map(allFields.map(field => [field.id, field]));
  const titleField = block.titleField ? fieldById.get(block.titleField) : null;
  const actorField = block.actorField ? fieldById.get(block.actorField) : null;
  const selectedFields = (block.fields ?? []).map(key => fieldById.get(key)).filter(Boolean);
  const rows = readEntity(entity.id).filter(row => !row.archivedAt)
    .map(row => entity.computed?.length ? { ...row, values: computeEntityValues(entity, row) } : row);

  const items = [];
  for (const row of rows) {
    const rawDate = row.values?.[block.dateField];
    if (typeof rawDate !== 'string' || !rawDate.trim()) continue;
    const dateStr = rawDate.trim();
    const title = titleField ? entityDisplayText(titleField, row.values?.[block.titleField], context) : recordLabel(row, entity);
    const actor = actorField ? entityDisplayText(actorField, row.values?.[block.actorField], context) : '';
    const metadata = selectedFields
      .map(field => ({ label: t(field.label), value: entityDisplayText(field, row.values?.[field.id], context) }))
      .filter(entry => Boolean(entry.value));
    items.push({
      id: row.id,
      title: String(title || row.id),
      timestamp: dateStr,
      dateGroup: dateStr.slice(0, 10),
      ...(actor ? { actor: String(actor) } : {}),
      ...(metadata.length ? { metadata: metadata.map(m => ({ label: m.label, value: String(m.value) })) } : {})
    });
  }

  items.sort((a, b) => b.timestamp.localeCompare(a.timestamp) || a.title.localeCompare(b.title));
  return items;
}

export const timelineViewCapability = {
  validate(block, at) {
    shape(block, ['type', 'heading', 'source', 'entitySource', 'dateField', 'titleField', 'actorField', 'fields', 'detailPage', 'groupByDate'], at);
    text(block.heading, at + '.heading');
    const isWf = Object.hasOwn(block, 'source');
    if (isWf === Object.hasOwn(block, 'entitySource')) fail(at + ': choose exactly one source or entitySource');
    if (isWf) {
      id(block.source, at + '.source');
      for (const key of ['dateField', 'titleField', 'actorField']) {
        if (Object.hasOwn(block, key)) fail(at + ': workflow timeline does not support ' + key);
      }
      if (Object.hasOwn(block, 'detailPage')) id(block.detailPage, at + '.detailPage');
    } else {
      id(block.entitySource, at + '.entitySource');
      if (Object.hasOwn(block, 'detailPage')) fail(at + ': entity timeline does not support detailPage');
      id(block.dateField, at + '.dateField');
      if (Object.hasOwn(block, 'titleField')) id(block.titleField, at + '.titleField');
      if (Object.hasOwn(block, 'actorField')) id(block.actorField, at + '.actorField');
    }
    if (Object.hasOwn(block, 'fields')) {
      list(block.fields, at + '.fields');
      if (block.fields.length > 6 || new Set(block.fields).size !== block.fields.length) {
        fail(at + '.fields: must contain at most 6 unique slugs');
      }
      for (const entry of block.fields) id(entry, at + '.fields');
    }
    if (Object.hasOwn(block, 'groupByDate') && typeof block.groupByDate !== 'boolean') {
      fail(at + ': groupByDate must be true or false');
    }
  },
  validateLinks(block, { entities, pages, workflows, at }) {
    if (block.source) {
      const workflow = workflows.get(block.source);
      if (!workflow) fail(at + ': source must refer to a workflow in this app');
      const wfFields = workflowFields(workflow);
      if (block.fields?.some(fieldId => !wfFields.some(field => field.id === fieldId))) {
        fail(at + ': fields must refer to declared workflow fields');
      }
      if (block.detailPage && pages.get(block.detailPage)?.recordSource !== block.source) {
        fail(at + ': detailPage must point to a record page with the same source');
      }
      return;
    }
    const entity = entities.get(block.entitySource);
    if (!entity) fail(at + ': entitySource must refer to an entity in this app');
    const fields = new Map(allEntityFields(entity).map(field => [field.id, field]));
    if (fields.get(block.dateField)?.type !== 'date') fail(at + ': dateField must refer to a date field');
    if (block.titleField && !fields.has(block.titleField)) fail(at + ': titleField must refer to a declared field');
    if (block.actorField && !fields.has(block.actorField)) fail(at + ': actorField must refer to a declared field');
    if (block.fields?.some(fieldId => !fields.has(fieldId))) {
      fail(at + ': fields must refer to declared entity fields');
    }
  },
  render(block, context) {
    const { locale: { t, msg, number } } = context;
    const items = block.source ? buildWorkflowTimelineItems(block, context) : buildEntityTimelineItems(block, context);
    const payload = {
      ariaLabel: t(block.heading),
      groupByDate: block.groupByDate !== false,
      emptyTitle: msg(block.source ? 'workflow.noRecords' : 'entity.noRecords'),
      items
    };
    const fallback = items.length
      ? '<ol class="timeline-list" data-timeline-fallback>' + items.map(item => {
          const titleNode = item.href
            ? '<a class="timeline-item-title" data-ui-href-id="' + esc(item.id) + '" href="' + esc(item.href) + '">' + esc(item.title) + '</a>'
            : '<span class="timeline-item-title">' + esc(item.title) + '</span>';
          const metaParts = [
            item.category ? '<span class="timeline-badge"' + (item.tone ? ' data-tone="' + esc(item.tone) + '"' : '') + '>' + esc(item.category) + '</span>' : '',
            item.actor ? '<span class="timeline-actor">' + esc(item.actor) + '</span>' : '',
            '<time class="timeline-stamp">' + esc(item.timestamp) + '</time>'
          ].filter(Boolean).join('');
          const desc = item.description ? '<p class="timeline-item-desc">' + esc(item.description) + '</p>' : '';
          return '<li class="timeline-item"><div class="timeline-item-head">' + titleNode +
            '<div class="timeline-item-meta">' + metaParts + '</div></div>' + desc + '</li>';
        }).join('') + '</ol>'
      : '<p class="empty-state" data-timeline-fallback>' + esc(msg(block.source ? 'workflow.noRecords' : 'entity.noRecords')) + '</p>';

    return '<section class="timeline-view" data-sintheto-timeline="' + esc(JSON.stringify(payload)) + '">' +
      '<div class="timeline-head"><h2>' + esc(t(block.heading)) + '</h2>' +
      '<span class="timeline-meta">' + esc(number(items.length)) + '</span></div>' +
      '<div class="pallattu-timeline-mount" data-timeline-mount hidden></div>' + fallback + '</section>';
  }
};
