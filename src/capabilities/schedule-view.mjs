import { computeEntityValues } from '../data-semantics.mjs';
import { allEntityFields, recordLabel } from '../entities.mjs';
import { esc } from '../render.mjs';
import { fail, id, shape, text } from '../validation.mjs';
import { entityDisplayText } from './entity-form.mjs';

const zoomLevels = new Set(['hour', 'day', 'week', 'month']);
const defaultHours = 2;

function toIsoRange(dateValue, timeValue, durationHours) {
  const hhmm = typeof timeValue === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(timeValue) ? timeValue : '09:00';
  const startMs = Date.parse(dateValue + 'T' + hhmm + ':00Z');
  if (!Number.isFinite(startMs)) return null;
  const hours = Number.isFinite(durationHours) && durationHours > 0 ? Math.min(durationHours, 168) : defaultHours;
  const endMs = startMs + hours * 3600 * 1000;
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
    timeLabel: dateValue + ' · ' + hhmm
  };
}

function buildScheduleModel(block, context) {
  const { entities, readEntity, locale } = context;
  const entity = entities.get(block.entity);
  const fields = allEntityFields(entity);
  const fieldById = new Map(fields.map(field => [field.id, field]));
  const rows = readEntity(entity.id).filter(row => !row.archivedAt)
    .map(row => entity.computed?.length ? { ...row, values: computeEntityValues(entity, row) } : row);
  const resField = block.resourceField ? fieldById.get(block.resourceField) : null;
  const resourcesMap = new Map();
  const tasks = [];

  for (const row of rows) {
    const dateVal = row.values?.[block.dateField];
    if (typeof dateVal !== 'string') continue;
    const startVal = block.startField ? row.values?.[block.startField] : undefined;
    const durationVal = block.durationField ? Number(row.values?.[block.durationField]) : NaN;
    const range = toIsoRange(dateVal, startVal, durationVal);
    if (!range) continue;

    let resourceId = 'default';
    let resourceLabel = locale.t(entity.label);
    if (resField) {
      const rawRes = row.values?.[resField.id];
      const textLabel = entityDisplayText(resField, rawRes, context);
      resourceId = rawRes === undefined || rawRes === '' ? '__unassigned' : String(rawRes);
      resourceLabel = textLabel || locale.msg('entity.unassigned');
    }
    if (!resourcesMap.has(resourceId)) resourcesMap.set(resourceId, { id: resourceId, label: resourceLabel });

    const titleField = fieldById.get(block.titleField);
    const title = titleField ? entityDisplayText(titleField, row.values?.[block.titleField], context) : recordLabel(row, entity);
    tasks.push({
      id: row.id,
      resourceId,
      title: String(title || row.id),
      start: range.start,
      end: range.end,
      timeLabel: range.timeLabel
    });
  }
  return {
    resources: [...resourcesMap.values()],
    tasks,
    zoom: block.zoom ?? 'day',
    showCriticalPath: Boolean(block.showCriticalPath)
  };
}

export const scheduleViewCapability = {
  validate(block, at) {
    shape(block, ['type', 'heading', 'entity', 'titleField', 'dateField', 'startField', 'durationField', 'resourceField', 'zoom', 'showCriticalPath'], at);
    text(block.heading, at + '.heading');
    id(block.entity, at + '.entity');
    id(block.titleField, at + '.titleField');
    id(block.dateField, at + '.dateField');
    if (Object.hasOwn(block, 'startField')) id(block.startField, at + '.startField');
    if (Object.hasOwn(block, 'durationField')) id(block.durationField, at + '.durationField');
    if (Object.hasOwn(block, 'resourceField')) id(block.resourceField, at + '.resourceField');
    if (Object.hasOwn(block, 'zoom') && !zoomLevels.has(block.zoom)) fail(at + ': unsupported schedule zoom');
    if (Object.hasOwn(block, 'showCriticalPath') && typeof block.showCriticalPath !== 'boolean') {
      fail(at + ': showCriticalPath must be true or false');
    }
  },
  validateLinks(block, { entities, at }) {
    const entity = entities.get(block.entity);
    if (!entity) fail(at + ': entity must be declared in this app');
    const fields = new Map(allEntityFields(entity).map(field => [field.id, field]));
    if (!fields.has(block.titleField)) fail(at + ': titleField must refer to a declared field');
    if (fields.get(block.dateField)?.type !== 'date') fail(at + ': dateField must refer to a date field');
    if (block.startField && fields.get(block.startField)?.type !== 'time') fail(at + ': startField must refer to a time field');
    if (block.durationField && fields.get(block.durationField)?.type !== 'number') fail(at + ': durationField must refer to a number field');
    if (block.resourceField && !fields.has(block.resourceField)) fail(at + ': resourceField must refer to a declared field');
  },
  render(block, context) {
    const { locale: { t, msg, number } } = context;
    const model = buildScheduleModel(block, context);
    const payload = {
      resources: model.resources,
      tasks: model.tasks.map(({ timeLabel, ...rest }) => rest),
      zoom: model.zoom,
      showCriticalPath: model.showCriticalPath
    };
    const lanes = model.resources.map(resource => {
      const bars = model.tasks.filter(task => task.resourceId === resource.id).map(task =>
        '<div class="schedule-bar"><span class="schedule-bar-title">' + esc(task.title) + '</span>' +
        '<span class="schedule-bar-time">' + esc(task.timeLabel) + '</span></div>'
      ).join('');
      return '<div class="schedule-lane"><div class="schedule-resource">' + esc(resource.label) + '</div>' +
        '<div class="schedule-track">' + bars + '</div></div>';
    }).join('');
    const fallback = model.tasks.length
      ? '<div class="schedule-grid" data-schedule-fallback>' + lanes + '</div>'
      : '<p class="empty-state" data-schedule-fallback>' + esc(msg('entity.noRecords')) + '</p>';
    return '<section class="schedule-view" data-sintheto-schedule="' + esc(JSON.stringify(payload)) + '">' +
      '<div class="schedule-head"><h2>' + esc(t(block.heading)) + '</h2>' +
      '<span class="schedule-meta">' + esc(number(model.tasks.length)) + ' ' + esc(block.zoom ?? 'day') + '</span></div>' +
      '<div class="pallattu-schedule-mount" data-schedule-mount hidden></div>' + fallback + '</section>';
  }
};
