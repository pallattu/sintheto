import { pagePath } from '../application.mjs';
import { esc } from '../render.mjs';
import { semanticTone } from '../ui-design.mjs';
import { fail, id, list, shape, text } from '../validation.mjs';
import { deadlineStatus } from '../workflow-deadline.mjs';
import { workflowFields, workflowValue } from '../workflow-fields.mjs';

function cardMarkup(row, workflow, fields, context) {
  const { appId, appPrefix, renderedAt = Date.now(), locale: { t, msg } } = context;
  const href = workflow.detailPage
    ? pagePath(appId, workflow.detailPage, row.id, appPrefix)
    : context.queueHref ? context.queueHref + '#workflow-' + encodeURIComponent(workflow.id + '.' + row.id) : null;
  const titleNode = href
    ? '<a class="kanban-card-title" href="' + esc(href) + '">' + esc(row.text) + '</a>'
    : '<span class="kanban-card-title">' + esc(row.text) + '</span>';
  const dlStatus = deadlineStatus(workflow, row, renderedAt);
  const badge = dlStatus === 'escalation' || dlStatus === 'overdue'
    ? '<span class="workflow-deadline-tag" data-tone="' + (dlStatus === 'escalation' ? 'danger' : 'warning') + '">' +
      esc(msg(dlStatus === 'escalation' ? 'workflow.needsEscalation' : 'workflow.overdue')) + '</span>'
    : '';
  const chips = fields.map(field => {
    const val = workflowValue(field, row.values?.[field.id], context);
    return val ? '<span class="kanban-chip">' + esc(val) + '</span>' : '';
  }).filter(Boolean).join('');
  return '<li class="kanban-card">' + titleNode +
    (badge || chips ? '<div class="kanban-card-chips">' + badge + chips + '</div>' : '') + '</li>';
}

export const kanbanBoardCapability = {
  validate(block, at) {
    shape(block, ['type', 'heading', 'source', 'columns', 'fields', 'detailPage', 'queuePage'], at);
    text(block.heading, at + '.heading');
    id(block.source, at + '.source');
    for (const key of ['columns', 'fields']) {
      if (!Object.hasOwn(block, key)) continue;
      list(block[key], at + '.' + key);
      if (block[key].length > 12 || new Set(block[key]).size !== block[key].length) {
        fail(at + '.' + key + ': must contain unique slugs');
      }
      for (const entry of block[key]) id(entry, at + '.' + key);
    }
    if (Object.hasOwn(block, 'detailPage')) id(block.detailPage, at + '.detailPage');
    if (Object.hasOwn(block, 'queuePage')) id(block.queuePage, at + '.queuePage');
  },
  validateLinks(block, { pages, workflows, at }) {
    const workflow = workflows.get(block.source);
    if (!workflow) fail(at + ': source must refer to a workflow in this app');
    if (block.columns?.some(stateId => !workflow.states.some(state => state.id === stateId))) {
      fail(at + ': columns must refer to declared workflow states');
    }
    const fields = workflowFields(workflow);
    if (block.fields?.some(fieldId => !fields.some(field => field.id === fieldId))) {
      fail(at + ': fields must refer to declared workflow fields');
    }
    if (block.detailPage && pages.get(block.detailPage)?.recordSource !== block.source) {
      fail(at + ': detailPage must point to a record page with the same source');
    }
    if (block.queuePage) {
      const page = pages.get(block.queuePage);
      if (!page || page.recordSource) fail(at + ': queuePage must point to a regular app page');
    }
  },
  render(block, context) {
    const { appId, appPrefix, readRecords, workflowDefinition, locale: { t, msg, number } } = context;
    const workflow = workflowDefinition?.(block.source);
    if (!workflow) return '';
    const rows = readRecords(block.source) ?? [];
    const columnIds = block.columns ?? workflow.states.map(state => state.id);
    const statesById = new Map(workflow.states.map(state => [state.id, state]));
    const allFields = workflowFields(workflow);
    const selectedFields = (block.fields ?? []).map(key => allFields.find(field => field.id === key)).filter(Boolean);
    const queueHref = block.queuePage ? pagePath(appId, block.queuePage, undefined, appPrefix) : null;
    const cardContext = { ...context, queueHref };

    const lanes = columnIds.map(stateId => {
      const state = statesById.get(stateId);
      const tone = semanticTone(stateId);
      const laneRows = rows.filter(row => row.state === stateId).slice().reverse();
      const cards = laneRows.length
        ? '<ul class="kanban-cards">' + laneRows.map(row => cardMarkup(row, workflow, selectedFields, cardContext)).join('') + '</ul>'
        : '<p class="kanban-empty">' + esc(msg('workflow.noRecords')) + '</p>';
      return '<div class="kanban-lane"' + (tone ? ' data-tone="' + tone + '"' : '') + '>' +
        '<div class="kanban-lane-head"><h3>' + esc(t(state?.label ?? stateId)) + '</h3>' +
        '<span class="kanban-lane-count">' + esc(number(laneRows.length)) + '</span></div>' + cards + '</div>';
    }).join('');

    return '<section class="kanban-board"><div class="kanban-head"><h2>' + esc(t(block.heading)) + '</h2>' +
      (queueHref ? '<a class="kanban-queue-link" href="' + esc(queueHref) + '">' + esc(msg('overview.viewAll')) + '<span aria-hidden="true">&nbsp;→</span></a>' : '') +
      '</div><div class="kanban-lanes">' + lanes + '</div></section>';
  }
};
