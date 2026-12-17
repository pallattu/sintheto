import { recordLabel } from '../entities.mjs';
import { esc } from '../render.mjs';
import { fail, id, shape, text } from '../validation.mjs';

function mapIngestField(field, { entities, readEntity, locale: { t } }) {
  const base = { key: field.id, label: t(field.label), required: Boolean(field.required && !Object.hasOwn(field, 'default')) };
  if (field.type === 'number') return { ...base, type: 'number' };
  if (field.type === 'boolean') return { ...base, type: 'boolean' };
  if (field.type === 'date') return { ...base, type: 'date' };
  if (field.type === 'reference') {
    const target = entities.get(field.target);
    const enumValues = readEntity(field.target).filter(row => !row.archivedAt).map(row => String(recordLabel(row, target)));
    return { ...base, type: 'string', ...(enumValues.length ? { enumValues } : {}) };
  }
  return { ...base, type: 'string' };
}

export const dataIngestCapability = {
  validate(block, at) {
    shape(block, ['type', 'id', 'heading', 'entity', 'intro', 'sampleCsv'], at);
    id(block.id, at + '.id');
    text(block.heading, at + '.heading');
    id(block.entity, at + '.entity');
    if (Object.hasOwn(block, 'intro')) text(block.intro, at + '.intro', 1000);
    if (Object.hasOwn(block, 'sampleCsv')) text(block.sampleCsv, at + '.sampleCsv', 4000);
  },
  validateLinks(block, { entities, at }) {
    if (!entities.has(block.entity)) fail(at + ': entity must be declared in this app');
  },
  render(block, context) {
    const { appId, appPrefix = '', entities, locale: { t } } = context;
    const entity = entities.get(block.entity);
    const schema = {
      schemaVersion: 1,
      fields: entity.fields.map(field => mapIngestField(field, context))
    };
    const payload = {
      schema,
      entity: entity.id,
      action: appPrefix + '/' + appId + '/' + block.id,
      sampleCsv: block.sampleCsv ?? ''
    };
    const intro = block.intro ? '<p>' + esc(t(block.intro)) + '</p>' : '';
    const badges = schema.fields.map(f =>
      '<li>' + esc(f.label) + ' <span>' + esc(f.type + (f.required ? ' · required' : '')) + '</span></li>'
    ).join('');
    const sample = block.sampleCsv
      ? '<details class="ingest-sample"><summary>Sample CSV template</summary><pre>' + esc(block.sampleCsv) + '</pre></details>'
      : '';
    return '<section class="data-ingest-panel" data-sintheto-ingest="' + esc(JSON.stringify(payload)) + '">' +
      '<h2>' + esc(t(block.heading)) + '</h2>' + intro +
      '<div class="pallattu-ingest-mount" data-ingest-mount hidden></div>' +
      '<div class="ingest-fallback" data-ingest-fallback><ul class="ingest-schema-list">' + badges + '</ul>' + sample + '</div></section>';
  }
};
