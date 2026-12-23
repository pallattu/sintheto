import { fail, id, list, shape } from './validation.mjs';

const rolePattern = /^[a-z][a-z0-9-]{0,47}$/;
const actorPattern = /^[A-Za-z0-9][A-Za-z0-9_.:@|-]{0,119}$/;

export function checkedActor(value) {
  if (!value || typeof value.id !== 'string' || !actorPattern.test(value.id) ||
      !Array.isArray(value.roles) || value.roles.length > 32 ||
      value.roles.some(role => typeof role !== 'string' || !rolePattern.test(role))) return null;
  let scopes;
  if (value.scopes !== undefined) {
    if (!value.scopes || typeof value.scopes !== 'object' || Array.isArray(value.scopes)) return null;
    const entries = Object.entries(value.scopes);
    if (entries.length > 16) return null;
    const clean = {};
    for (const [k, v] of entries) {
      if (!rolePattern.test(k) || typeof v !== 'string' || !v.trim() || v.length > 120) return null;
      clean[k] = v.trim();
    }
    scopes = Object.freeze(clean);
  }
  let authTime;
  if (value.authTime !== undefined) {
    if (typeof value.authTime !== 'number' || !Number.isFinite(value.authTime) || value.authTime < 0) return null;
    authTime = Math.floor(value.authTime);
  }
  return Object.freeze({
    id: value.id,
    roles: Object.freeze([...new Set(value.roles)]),
    ...(scopes ? { scopes } : {}),
    ...(authTime !== undefined ? { authTime } : {})
  });
}
export const fieldSensitivities = Object.freeze(['public', 'internal', 'confidential', 'restricted']);

export function validateRoleList(roles, at) {
  list(roles, at);
  if (roles.length > 16 || new Set(roles).size !== roles.length) fail(at + ': use up to 16 distinct roles');
  for (const role of roles) id(role, at);
}
const roleList = validateRoleList;
export function validateAppAccess(app) {
  if (!Object.hasOwn(app, 'access')) return;
  shape(app.access, ['readRoles', 'writeRoles'], 'app.access');
  roleList(app.access.readRoles, 'app.access.readRoles');
  roleList(app.access.writeRoles, 'app.access.writeRoles');
  if (app.access.writeRoles.some(role => !app.access.readRoles.includes(role))) fail('app.access write roles must also have read access');
}
export function validateWorkflowAccess(block, at) {
  if (!Object.hasOwn(block, 'access')) return;
  shape(block.access, ['submitRoles', 'reviewRoles', 'scopeField', 'globalReviewRoles', 'stateReviewRoles', 'requireRecentAuthSeconds'], at + '.access');
  roleList(block.access.submitRoles, at + '.access.submitRoles');
  roleList(block.access.reviewRoles, at + '.access.reviewRoles');
  if (Object.hasOwn(block.access, 'requireRecentAuthSeconds')) {
    const secs = block.access.requireRecentAuthSeconds;
    if (!Number.isSafeInteger(secs) || secs < 1 || secs > 86_400) {
      fail(at + '.access.requireRecentAuthSeconds: must be an integer from 1 to 86400');
    }
  }
  if (Object.hasOwn(block.access, 'scopeField')) {
    id(block.access.scopeField, at + '.access.scopeField');
    if (!Array.isArray(block.textFields) || !block.textFields.some(f => f?.id === block.access.scopeField)) {
      fail(at + '.access.scopeField: must reference a declared workflow text field');
    }
  }
  if (Object.hasOwn(block.access, 'globalReviewRoles')) {
    roleList(block.access.globalReviewRoles, at + '.access.globalReviewRoles');
  }
  if (Object.hasOwn(block.access, 'stateReviewRoles')) {
    if (!block.access.stateReviewRoles || typeof block.access.stateReviewRoles !== 'object' || Array.isArray(block.access.stateReviewRoles)) {
      fail(at + '.access.stateReviewRoles: must be an object mapping state IDs to role lists');
    }
    const stateIds = new Set((block.states ?? []).map(s => s.id));
    for (const [stateId, roles] of Object.entries(block.access.stateReviewRoles)) {
      if (!stateIds.has(stateId)) fail(at + '.access.stateReviewRoles.' + stateId + ': unknown workflow state');
      roleList(roles, at + '.access.stateReviewRoles.' + stateId);
    }
  }
  if (block.durable?.timers) fail(at + ': protected workflows do not support automatic state changes');
}
function collectAllReviewRoles(access) {
  const roles = new Set(access.reviewRoles ?? []);
  for (const r of access.globalReviewRoles ?? []) roles.add(r);
  for (const listRoles of Object.values(access.stateReviewRoles ?? {})) {
    for (const r of listRoles) roles.add(r);
  }
  return [...roles];
}
export function validateAccessLinks(block, app, at) {
  if (!block.access) return;
  if (!app.access) fail(at + ': protected workflow requires app-level access');
  const allRoles = [...block.access.submitRoles, ...collectAllReviewRoles(block.access)];
  if (allRoles.some(role => !app.access.writeRoles.includes(role))) {
    fail(at + ': workflow roles must be allowed to write this app');
  }
}
export const hasRole = (actor, roles) => Boolean(actor && roles.some(role => actor.roles.includes(role)));
export function hasRecentAuth(actor, maxAgeSeconds, nowMs = Date.now()) {
  if (!maxAgeSeconds) return true;
  if (!actor || typeof actor.authTime !== 'number' || !Number.isFinite(actor.authTime)) return false;
  const nowSec = Math.floor(nowMs / 1000);
  return actor.authTime <= nowSec + 60 && (nowSec - actor.authTime) <= maxAgeSeconds;
}
export const canReadApp = (app, actor) => !app.access || hasRole(actor, app.access.readRoles);
export const canWriteApp = (app, actor) => !app.access || hasRole(actor, app.access.writeRoles);
export const canSubmit = (block, actor) => !block.access || hasRole(actor, block.access.submitRoles);
function matchesScope(block, actor, row) {
  const field = block.access?.scopeField;
  if (!field) return true;
  if (block.access.globalReviewRoles && hasRole(actor, block.access.globalReviewRoles)) return true;
  const actorScope = actor?.scopes?.[field];
  const rowScope = row?.values?.[field];
  return Boolean(actorScope && rowScope && actorScope === rowScope);
}
export function canReview(block, actor, row) {
  if (!block.access) return true;
  if (!actor || typeof row?.createdBy !== 'string' || !actorPattern.test(row.createdBy) || actor.id === row.createdBy) {
    return false;
  }
  const stateRoles = block.access.stateReviewRoles?.[row.state] ?? block.access.reviewRoles;
  if (!hasRole(actor, stateRoles)) return false;
  return matchesScope(block, actor, row);
}
export function canAnyReview(block, actor) {
  if (!block?.access) return true;
  return hasRole(actor, collectAllReviewRoles(block.access));
}
export function filterWorkflowRecords(block, rows, actor) {
  if (!block?.access) return rows;
  if (!actor) return [];
  const isGlobal = Boolean(block.access.globalReviewRoles && hasRole(actor, block.access.globalReviewRoles));
  if (isGlobal) return rows;
  const isReviewer = canAnyReview(block, actor);
  const isSubmitter = hasRole(actor, block.access.submitRoles);
  if (!isReviewer && !isSubmitter) return [];
  return rows.filter(row => {
    if (isSubmitter && row.createdBy === actor.id) return true;
    if (isReviewer) return matchesScope(block, actor, row);
    return false;
  });
}

export function validateEntityAccess(entity, at) {
  if (!Object.hasOwn(entity, 'access')) return;
  shape(entity.access, ['readRoles', 'writeRoles', 'exportRoles', 'scopeField', 'globalRoles'], at + '.access');
  roleList(entity.access.readRoles, at + '.access.readRoles');
  for (const key of ['writeRoles', 'exportRoles', 'globalRoles']) {
    if (!Object.hasOwn(entity.access, key)) continue;
    roleList(entity.access[key], at + '.access.' + key);
    if (entity.access[key].some(role => !entity.access.readRoles.includes(role))) {
      fail(at + '.access.' + key + ': roles must also have entity read access');
    }
  }
  if (Object.hasOwn(entity.access, 'scopeField')) {
    id(entity.access.scopeField, at + '.access.scopeField');
    if (!Array.isArray(entity.fields) || !entity.fields.some(f => f?.id === entity.access.scopeField && f.type === 'text')) {
      fail(at + '.access.scopeField: must reference a declared entity text field');
    }
  }
}

export function validateEntityAccessLinks(entity, app, at) {
  if (entity.access) {
    if (!app.access) fail(at + ': protected entity requires app-level access');
    if (entity.access.readRoles.some(role => !app.access.readRoles.includes(role))) {
      fail(at + ': entity read roles must be allowed to read this app');
    }
    if ((entity.access.writeRoles ?? []).some(role => !app.access.writeRoles.includes(role))) {
      fail(at + ': entity write roles must be allowed to write this app');
    }
  }
  for (const field of entity.fields ?? []) {
    if (!Object.hasOwn(field, 'readRoles')) continue;
    if (!app.access) fail(at + '.fields.' + field.id + ': field readRoles requires app-level access');
    if (field.readRoles.some(role => !app.access.readRoles.includes(role))) {
      fail(at + '.fields.' + field.id + ': field read roles must be allowed to read this app');
    }
    if (entity.access && field.readRoles.some(role => !entity.access.readRoles.includes(role))) {
      fail(at + '.fields.' + field.id + ': field read roles must be allowed to read this entity');
    }
  }
}

export const canReadEntity = (entity, actor) =>
  !entity?.access || hasRole(actor, entity.access.readRoles);

export const canWriteEntity = (entity, actor) =>
  !entity?.access || (Array.isArray(entity.access.writeRoles) && hasRole(actor, entity.access.writeRoles));

export const canExportEntity = (entity, actor) => {
  if (!entity?.access) return true;
  if (Object.hasOwn(entity.access, 'exportRoles')) return hasRole(actor, entity.access.exportRoles);
  return canReadEntity(entity, actor);
};

export function entityScopeMatches(entity, rowOrValues, actor) {
  const field = entity?.access?.scopeField;
  if (!field) return true;
  if (entity.access.globalRoles && hasRole(actor, entity.access.globalRoles)) return true;
  const actorScope = actor?.scopes?.[field];
  const values = rowOrValues?.values ?? rowOrValues;
  const rowScope = values?.[field];
  return Boolean(actorScope && rowScope && actorScope === rowScope);
}

export const canAccessEntityRecord = (entity, row, actor) =>
  canReadEntity(entity, actor) && entityScopeMatches(entity, row, actor);

export function filterEntityRecords(entity, rows, actor) {
  if (!entity?.access) return rows;
  if (!canReadEntity(entity, actor)) return [];
  if (!entity.access.scopeField || (entity.access.globalRoles && hasRole(actor, entity.access.globalRoles))) {
    return rows;
  }
  return rows.filter(row => entityScopeMatches(entity, row, actor));
}

export function canReadEntityField(field, actor, entity) {
  if (!field) return false;
  if (field.computed && entity) {
    const stored = new Map((entity.fields ?? []).map(item => [item.id, item]));
    return (field.fields ?? []).every(sourceId => canReadEntityField(stored.get(sourceId), actor, entity));
  }
  if (!Object.hasOwn(field, 'readRoles')) return true;
  return hasRole(actor, field.readRoles);
}

export function redactEntityRecord(entity, row, actor) {
  if (!row || !entity) return row;
  const restricted = (entity.fields ?? []).filter(field => !canReadEntityField(field, actor, entity));
  if (!restricted.length) return row;
  const values = { ...(row.values ?? {}) };
  for (const field of restricted) delete values[field.id];
  return { ...row, values };
}
