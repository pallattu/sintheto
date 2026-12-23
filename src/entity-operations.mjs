import { randomUUID } from 'node:crypto';
import { canAccessEntityRecord, canReadEntityField, canWriteEntity, entityScopeMatches, redactEntityRecord } from './access.mjs';
import { readEntityForm } from './entities.mjs';
import { previewEntityCsvImport } from './entity-csv.mjs';
import { fingerprint } from './fingerprint.mjs';

export const entityRevisionField = '_sintheto_revision';
export const entityRevision = row => fingerprint(row);
export const copySourceField = '_sintheto_copy_from';
export const copyKeepField = '_sintheto_copy_keep';

const limit = 1000;
export const missingReference = Symbol('unassigned reference');
function uniqueConflict(entity, rows, values, except) {
  for (const key of entity.unique ?? []) {
    if (key.some(field => !Object.hasOwn(values, field))) continue;
    if (rows.some(row => !row.archivedAt && row.id !== except && key.every(field => row.values[field] === values[field]))) {
      const labels = key.map(id => entity.fields.find(field => field.id === id).label);
      return { status: 409, messageId: 'validation.uniqueConflict', messageParams: { fields: labels },
        message: 'A record already uses this combination: ' + labels.join(' and ') + '.' };
    }
  }
}

// All mutations go through the same synchronous read/validate/write path.
// Storage is scoped by app in the caller.
export function createEntityOperations({ entities, readEntity, saveEntity, actor, now = Date.now }) {
  const definition = entityId => {
    const entity = entities.get(entityId);
    if (!entity) throw new Error('Unknown entity collection: ' + entityId);
    return entity;
  };
  const denyWrite = () => ({ status: 403, message: 'This account cannot modify these records.' });
  const denyScope = () => ({ status: 403, message: 'This account cannot access records outside its scope.' });
  function create(entityId, form, copyChildren) {
    const entity = definition(entityId);
    if (!canWriteEntity(entity, actor)) return denyWrite();
    const writableFields = entity.fields.filter(field => canReadEntityField(field, actor, entity));
    const parsed = readEntityForm(entity, form, readEntity, { fields: writableFields });
    if (parsed.error) return { status: 422, message: parsed.error, messageId: parsed.messageId, messageParams: parsed.messageParams };
    if (!entityScopeMatches(entity, parsed.values, actor)) return denyScope();
    const rows = readEntity(entityId);
    if (rows.length >= limit) return { status: 409, messageId: 'validation.entityLimit', message: 'This local demo supports 1,000 records per entity.' };
    const conflict = uniqueConflict(entity, rows, parsed.values);
    if (conflict) return conflict;
    const record = { id: randomUUID(), values: parsed.values };
    const sourceId = copyChildren ? form.get(copySourceField)?.trim() : '';
    if (sourceId) {
      if (!rows.some(row => row.id === sourceId)) return { status: 422, messageId: 'validation.copySourceRequired', message: 'Choose an existing record to copy from.' };
      const childEntity = definition(copyChildren.entity);
      const childRows = readEntity(copyChildren.entity);
      const sourceChildren = childRows.filter(row => !row.archivedAt && row.values[copyChildren.referenceField] === sourceId);
      if (childRows.length + sourceChildren.length > limit) {
        return { status: 409, messageId: 'validation.entityLimit', message: 'This local demo supports 1,000 records per entity.' };
      }
      const keepOmitted = Boolean(copyChildren.optionalKeepLabel) && form.get(copyKeepField) === 'yes';
      const omitted = new Set(keepOmitted ? [] : copyChildren.omitFields ?? []);
      const copied = [];
      for (const source of sourceChildren) {
        const values = {};
        for (const field of childEntity.fields) {
          if (field.id === copyChildren.referenceField) values[field.id] = record.id;
          else if (omitted.has(field.id)) {
            if (Object.hasOwn(field, 'default')) values[field.id] = field.default;
          } else if (Object.hasOwn(source.values, field.id)) {
            if (field.type === 'reference') {
              if (readEntity(field.target).some(parent => parent.id === source.values[field.id])) {
                values[field.id] = source.values[field.id];
              } else if (field.required) {
                return { status: 422, messageId: 'validation.copyReferenceMissing', messageParams: { field: field.label },
                  message: field.label + ' must reference an existing record.' };
              }
            } else {
              values[field.id] = source.values[field.id];
            }
          }
        }
        const childConflict = uniqueConflict(childEntity, [...childRows, ...copied], values);
        if (childConflict) return childConflict;
        copied.push({ id: randomUUID(), values });
      }
      saveEntity(entityId, [...rows, record]);
      if (copied.length) saveEntity(copyChildren.entity, [...childRows, ...copied]);
      return { record, copied };
    }
    saveEntity(entityId, [...rows, record]);
    return { record };
  }
  function update(entityId, recordId, form) {
    const entity = definition(entityId);
    if (!canWriteEntity(entity, actor)) return denyWrite();
    const rows = readEntity(entityId);
    const index = rows.findIndex(row => row.id === recordId);
    if (index === -1) return { status: 404, messageId: 'validation.notFound', message: 'Record not found.' };
    if (!canAccessEntityRecord(entity, rows[index], actor)) return denyScope();
    const readableFields = entity.fields.filter(field => canReadEntityField(field, actor, entity));
    const hiddenFields = entity.fields.filter(field => !canReadEntityField(field, actor, entity));
    const parsed = readEntityForm(entity, form, readEntity, { fields: readableFields });
    const tokens = form.getAll(entityRevisionField);
    const expectedRevision = entityRevision(redactEntityRecord(entity, rows[index], actor));
    if (tokens.length !== 1 || tokens[0] !== expectedRevision) {
      return { status: 409, code: 'entity-revision-conflict',
        messageId: 'validation.entityRevisionConflict',
        message: 'This editor is out of date. Review the latest record before saving again.',
        attemptedValues: parsed.values };
    }
    if (parsed.error) return { status: 422, message: parsed.error, messageId: parsed.messageId, messageParams: parsed.messageParams };
    if (rows[index].archivedAt) {
      return { status: 409, messageId: 'validation.editArchived', message: 'Restore this archived record before editing it.' };
    }
    const mergedValues = { ...parsed.values };
    for (const field of hiddenFields) {
      if (Object.hasOwn(rows[index].values, field.id)) mergedValues[field.id] = rows[index].values[field.id];
    }
    if (!entityScopeMatches(entity, mergedValues, actor)) return denyScope();
    const conflict = uniqueConflict(entity, rows, mergedValues, recordId);
    if (conflict) return conflict;
    // Rotate even if a later edit restores all of the prior field values.
    const record = { ...rows[index], revision: randomUUID(), values: mergedValues };
    rows[index] = record;
    saveEntity(entityId, rows);
    return { record };
  }
  function archive(entityId, recordId, form) {
    const entity = definition(entityId);
    if (!canWriteEntity(entity, actor)) return denyWrite();
    const rows = readEntity(entityId);
    const index = rows.findIndex(row => row.id === recordId);
    if (index === -1) return { status: 404, messageId: 'validation.notFound', message: 'Record not found.' };
    if (!canAccessEntityRecord(entity, rows[index], actor)) return denyScope();
    const tokens = form.getAll(entityRevisionField);
    const expectedRevision = entityRevision(redactEntityRecord(entity, rows[index], actor));
    if (tokens.length !== 1 || tokens[0] !== expectedRevision) {
      return { status: 409, code: 'entity-revision-conflict',
        messageId: 'validation.entityRevisionConflict',
        message: 'This editor is out of date. Review the latest record before saving again.' };
    }
    if (rows[index].archivedAt) return { status: 409, messageId: 'validation.alreadyArchived', message: 'This record is already archived.' };
    const record = { ...rows[index], archivedAt: new Date(now()).toISOString(), revision: randomUUID() };
    rows[index] = record;
    saveEntity(entityId, rows);
    return { record };
  }
  function restore(entityId, recordId, form) {
    const entity = definition(entityId);
    if (!canWriteEntity(entity, actor)) return denyWrite();
    const rows = readEntity(entityId);
    const index = rows.findIndex(row => row.id === recordId);
    if (index === -1) return { status: 404, messageId: 'validation.notFound', message: 'Record not found.' };
    if (!canAccessEntityRecord(entity, rows[index], actor)) return denyScope();
    const tokens = form.getAll(entityRevisionField);
    const expectedRevision = entityRevision(redactEntityRecord(entity, rows[index], actor));
    if (tokens.length !== 1 || tokens[0] !== expectedRevision) {
      return { status: 409, code: 'entity-revision-conflict',
        messageId: 'validation.entityRevisionConflict',
        message: 'This editor is out of date. Review the latest record before saving again.' };
    }
    if (!rows[index].archivedAt) return { status: 409, messageId: 'validation.notArchived', message: 'This record is not archived.' };
    const conflict = uniqueConflict(entity, rows, rows[index].values, recordId);
    if (conflict) return conflict;
    const { archivedAt: _, ...rest } = rows[index];
    const record = { ...rest, revision: randomUUID() };
    rows[index] = record;
    saveEntity(entityId, rows);
    return { record };
  }
  function previewImport(entityId, csvText) {
    const entity = definition(entityId);
    if (!canWriteEntity(entity, actor)) return { parseError: 'This account cannot modify these records.' };
    return previewEntityCsvImport(entity, csvText, readEntity(entityId), { readEntity });
  }
  function commitImport(entityId, csvText, expectedDigest) {
    const entity = definition(entityId);
    if (!canWriteEntity(entity, actor)) return denyWrite();
    const rows = readEntity(entityId);
    const preview = previewEntityCsvImport(entity, csvText, rows, { readEntity });
    if (preview.parseError) return { status: 422, code: 'entity-import-error', message: preview.parseError };
    if (!expectedDigest || preview.digest !== expectedDigest) {
      return { status: 409, code: 'entity-import-stale',
        message: 'The previewed CSV or existing records changed. Preview the CSV again before importing.' };
    }
    if (!preview.valid.length) return { status: 422, code: 'entity-import-error', message: 'No valid new records were found to import.' };
    if (preview.valid.some(item => !entityScopeMatches(entity, item.values, actor))) return denyScope();
    if (preview.limitExceeded) {
      return { status: 409, code: 'entity-import-error',
        message: 'Importing ' + preview.valid.length + ' records exceeds the 1,000-record local limit.' };
    }
    const added = preview.valid.map(item => ({ id: randomUUID(), values: item.values }));
    saveEntity(entityId, [...rows, ...added]);
    return { imported: added.length };
  }
  function lookup(entityId, recordId) {
    const entity = definition(entityId);
    const row = readEntity(entityId).find(item => item.id === recordId);
    if (!row || !canAccessEntityRecord(entity, row, actor)) return undefined;
    return redactEntityRecord(entity, row, actor);
  }
  return { create, update, archive, restore, previewImport, commitImport, lookup };
}

const normalize = value => String(value ?? '').toLowerCase();
export function listEntityRecords(rows, { search, filters, sort, descending, page, pageSize, archived = 'active' }) {
  const term = normalize(search.term);
  const pool = rows.filter(row => archived === 'archived' ? Boolean(row.archivedAt) : archived === 'all' ? true : !row.archivedAt);
  const found = pool.filter(({ values }) =>
    (!term || search.fields.some(key => normalize(values[key]).includes(term))) &&
    [...filters].every(([key, value]) => (value === missingReference ? !Object.hasOwn(values, key) : normalize(values[key]) === normalize(value)))
  );
  if (sort) found.sort((a, b) => {
    const x = a.values[sort], y = b.values[sort];
    if (x === undefined || y === undefined) {
      if (x !== y) return x === undefined ? 1 : -1;
      return a.id.localeCompare(b.id);
    }
    const compared = typeof x === 'number' && typeof y === 'number'
      ? Math.sign(x - y)
      : normalize(x).localeCompare(normalize(y), 'en');
    return compared === 0 ? a.id.localeCompare(b.id) : descending ? -compared : compared;
  });
  const pages = Math.max(1, Math.ceil(found.length / pageSize));
  const current = Math.min(pages, Math.max(1, page));
  return { total: found.length, pages, current, rows: found.slice((current - 1) * pageSize, current * pageSize) };
}
