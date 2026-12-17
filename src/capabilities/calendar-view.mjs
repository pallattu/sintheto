import { computeEntityValues } from '../data-semantics.mjs';
import { allEntityFields, recordLabel } from '../entities.mjs';
import { esc } from '../render.mjs';
import { fail, id, shape, text } from '../validation.mjs';
import { entityDisplayText } from './entity-form.mjs';

const views = new Set(['month', 'week', 'day', 'agenda']);
const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
const hhmmRe = /^([01]\d|2[0-3]):([0-5]\d)$/;

function computeEndTime(startTime, durationHours) {
  if (!startTime || !Number.isFinite(durationHours) || durationHours <= 0) return undefined;
  const match = hhmmRe.exec(startTime);
  if (!match) return undefined;
  const startMinutes = Number(match[1]) * 60 + Number(match[2]);
  const endMinutes = Math.min(23 * 60 + 59, startMinutes + Math.round(durationHours * 60));
  if (endMinutes <= startMinutes) return undefined;
  const hh = String(Math.floor(endMinutes / 60)).padStart(2, '0');
  const mm = String(endMinutes % 60).padStart(2, '0');
  return hh + ':' + mm;
}

function buildCalendarModel(block, context) {
  const { entities, readEntity, locale: { t } } = context;
  const entity = entities.get(block.entity);
  const fields = allEntityFields(entity);
  const fieldById = new Map(fields.map(field => [field.id, field]));
  const rows = readEntity(entity.id).filter(row => !row.archivedAt)
    .map(row => entity.computed?.length ? { ...row, values: computeEntityValues(entity, row) } : row);
  const titleField = fieldById.get(block.titleField);
  const locationField = block.locationField ? fieldById.get(block.locationField) : null;
  const events = [];

  for (const row of rows) {
    const rawDate = row.values?.[block.dateField];
    if (typeof rawDate !== 'string' || !isoDateRe.test(rawDate.trim())) continue;
    const dateIso = rawDate.trim();
    const rawStart = block.startField ? row.values?.[block.startField] : undefined;
    const startTime = typeof rawStart === 'string' && hhmmRe.test(rawStart.trim()) ? rawStart.trim() : undefined;
    const durationVal = block.durationField ? Number(row.values?.[block.durationField]) : NaN;
    const endTime = computeEndTime(startTime, durationVal);
    const title = titleField ? entityDisplayText(titleField, row.values?.[block.titleField], context) : recordLabel(row, entity);
    const location = locationField ? entityDisplayText(locationField, row.values?.[block.locationField], context) : '';
    events.push({
      id: row.id,
      title: String(title || row.id),
      start: dateIso,
      ...(startTime ? { startTime } : { allDay: true }),
      ...(endTime ? { endTime } : {}),
      ...(location ? { location: String(location) } : {})
    });
  }

  events.sort((a, b) => a.start.localeCompare(b.start) ||
    (a.startTime ?? '').localeCompare(b.startTime ?? '') ||
    a.title.localeCompare(b.title));

  return {
    ariaLabel: t(block.heading),
    view: block.view ?? 'month',
    ...(events.length ? { focusDate: events[0].start } : {}),
    events
  };
}

export const calendarViewCapability = {
  validate(block, at) {
    shape(block, ['type', 'heading', 'entity', 'titleField', 'dateField', 'startField', 'durationField', 'locationField', 'view'], at);
    text(block.heading, at + '.heading');
    id(block.entity, at + '.entity');
    id(block.titleField, at + '.titleField');
    id(block.dateField, at + '.dateField');
    if (Object.hasOwn(block, 'startField')) id(block.startField, at + '.startField');
    if (Object.hasOwn(block, 'durationField')) id(block.durationField, at + '.durationField');
    if (Object.hasOwn(block, 'locationField')) id(block.locationField, at + '.locationField');
    if (Object.hasOwn(block, 'view') && !views.has(block.view)) fail(at + ': unsupported calendar view');
  },
  validateLinks(block, { entities, at }) {
    const entity = entities.get(block.entity);
    if (!entity) fail(at + ': entity must be declared in this app');
    const fields = new Map(allEntityFields(entity).map(field => [field.id, field]));
    if (!fields.has(block.titleField)) fail(at + ': titleField must refer to a declared field');
    if (fields.get(block.dateField)?.type !== 'date') fail(at + ': dateField must refer to a date field');
    if (block.startField && fields.get(block.startField)?.type !== 'time') fail(at + ': startField must refer to a time field');
    if (block.durationField && fields.get(block.durationField)?.type !== 'number') fail(at + ': durationField must refer to a number field');
    if (block.locationField && !fields.has(block.locationField)) fail(at + ': locationField must refer to a declared field');
  },
  render(block, context) {
    const { locale: { t, msg, number } } = context;
    const payload = buildCalendarModel(block, context);
    const groups = new Map();
    for (const event of payload.events) {
      const bucket = groups.get(event.start);
      if (bucket) bucket.push(event);
      else groups.set(event.start, [event]);
    }
    const fallback = payload.events.length
      ? '<div class="calendar-fallback" data-calendar-fallback>' +
        [...groups.entries()].map(([date, items]) =>
          '<div class="calendar-day-group"><h3>' + esc(date) + '</h3><ul>' +
          items.map(item => {
            const time = item.startTime ? (item.endTime ? item.startTime + '-' + item.endTime : item.startTime) : 'All day';
            return '<li class="calendar-event-row"><span class="calendar-event-title">' + esc(item.title) + '</span>' +
              '<span class="calendar-event-meta">' + esc(time + (item.location ? ' · ' + item.location : '')) + '</span></li>';
          }).join('') +
          '</ul></div>'
        ).join('') +
        '</div>'
      : '<p class="empty-state" data-calendar-fallback>' + esc(msg('entity.noRecords')) + '</p>';

    return '<section class="calendar-view" data-sintheto-calendar="' + esc(JSON.stringify(payload)) + '">' +
      '<div class="calendar-head"><h2>' + esc(t(block.heading)) + '</h2>' +
      '<span class="calendar-meta">' + esc(number(payload.events.length)) + ' ' + esc(payload.view) + '</span></div>' +
      '<div class="pallattu-calendar-mount" data-calendar-mount hidden></div>' + fallback + '</section>';
  }
};
