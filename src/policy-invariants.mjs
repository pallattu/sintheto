import { isDeepStrictEqual } from 'node:util';
import { appPages, walkBlocks } from './application.mjs';

const allowedKeys = new Set([
  'immutableAccess',
  'immutableStates',
  'maxNumericThreshold',
  'disallowThresholdRelaxation',
  'disallowNewConnectors',
  'disallowAutoApprove'
]);

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const approvalPattern = /approv/i;

function validateInvariants(invariants) {
  if (!isPlainObject(invariants)) {
    throw new TypeError('policyInvariants must be a plain object.');
  }
  for (const key of Object.keys(invariants)) {
    if (!allowedKeys.has(key)) {
      throw new TypeError('Unknown policy invariant: ' + key);
    }
  }
  for (const flag of ['immutableAccess', 'immutableStates', 'disallowThresholdRelaxation', 'disallowNewConnectors', 'disallowAutoApprove']) {
    if (Object.hasOwn(invariants, flag) && typeof invariants[flag] !== 'boolean') {
      throw new TypeError('policyInvariants.' + flag + ' must be a boolean.');
    }
  }
  if (Object.hasOwn(invariants, 'maxNumericThreshold')) {
    const caps = invariants.maxNumericThreshold;
    if (!isPlainObject(caps)) {
      throw new TypeError('policyInvariants.maxNumericThreshold must be a plain object.');
    }
    for (const [key, value] of Object.entries(caps)) {
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) throw new TypeError('policyInvariants.maxNumericThreshold.' + key + ' must be a finite number.');
      } else if (isPlainObject(value)) {
        for (const [field, inner] of Object.entries(value)) {
          if (typeof inner !== 'number' || !Number.isFinite(inner)) {
            throw new TypeError('policyInvariants.maxNumericThreshold.' + key + '.' + field + ' must be a finite number.');
          }
        }
      } else {
        throw new TypeError('policyInvariants.maxNumericThreshold.' + key + ' must be a number or field map.');
      }
    }
  }
}

function collectWorkflows(app, registry) {
  const workflows = new Map();
  if (!app) return workflows;
  for (const page of appPages(app)) {
    for (const { block } of walkBlocks(page.blocks, registry)) {
      if (block.type === 'workflow') workflows.set(block.id, block);
    }
  }
  return workflows;
}

function collectConnectors(app, registry) {
  const pairs = new Set();
  if (!app) return pairs;
  for (const page of appPages(app)) {
    for (const { block } of walkBlocks(page.blocks, registry)) {
      if (typeof block.connector === 'string' && typeof block.operation === 'string') {
        pairs.add(block.connector + '.' + block.operation);
      }
    }
  }
  return pairs;
}

function collectEntityAccess(app) {
  const map = new Map();
  for (const entity of app?.entities ?? []) {
    const fields = Object.create(null);
    for (const field of entity.fields ?? []) {
      if (Object.hasOwn(field, 'readRoles') || Object.hasOwn(field, 'sensitivity')) {
        fields[field.id] = {
          ...(Object.hasOwn(field, 'sensitivity') ? { sensitivity: field.sensitivity } : {}),
          ...(Object.hasOwn(field, 'readRoles') ? { readRoles: field.readRoles } : {})
        };
      }
    }
    map.set(entity.id, {
      access: entity.access ?? null,
      fields
    });
  }
  return map;
}

function workflowStepUp(workflow) {
  const entries = (workflow.decisionActions ?? [])
    .filter(action => Object.hasOwn(action, 'requireRecentAuthSeconds'))
    .map(action => [action.id, action.requireRecentAuthSeconds])
    .sort(([a], [b]) => a.localeCompare(b));
  return Object.fromEntries(entries);
}

function walkRuleConditions(rules, visit, pathPrefix) {
  if (!Array.isArray(rules)) return;
  for (const [idx, rule] of rules.entries()) {
    const path = pathPrefix + '[' + idx + ']';
    if (rule?.when && typeof rule.when.field === 'string' && typeof rule.when.value === 'number' && Number.isFinite(rule.when.value)) {
      visit({ field: rule.when.field, op: rule.when.op, value: rule.when.value, path: path + '.when' });
    }
    if (rule?.type === 'if') {
      walkRuleConditions(rule.then, visit, path + '.then');
      walkRuleConditions(rule.else, visit, path + '.else');
    }
  }
}

function walkRuleActions(rules, visit, pathPrefix) {
  if (!Array.isArray(rules)) return;
  for (const [idx, rule] of rules.entries()) {
    const path = pathPrefix + '[' + idx + ']';
    if (rule?.type === 'set-state' && typeof rule.state === 'string') {
      visit({ state: rule.state, path });
    }
    if (rule?.type === 'if') {
      walkRuleActions(rule.then, visit, path + '.then');
      walkRuleActions(rule.else, visit, path + '.else');
    }
  }
}

function collectThresholds(workflow) {
  const thresholds = [];
  for (const eventName of ['created', 'transitioned']) {
    walkRuleConditions(
      workflow.events?.[eventName],
      item => thresholds.push({ workflowId: workflow.id, ...item }),
      'workflow.' + workflow.id + '.events.' + eventName
    );
  }
  for (const [idx, entry] of (workflow.intakeRouting ?? []).entries()) {
    if (entry?.when && typeof entry.when.field === 'string' && typeof entry.when.value === 'number' && Number.isFinite(entry.when.value)) {
      thresholds.push({
        workflowId: workflow.id,
        field: entry.when.field,
        op: entry.when.op,
        value: entry.when.value,
        path: 'workflow.' + workflow.id + '.intakeRouting[' + idx + '].when'
      });
    }
  }
  return thresholds;
}

function thresholdCapFor(caps, workflowId, field) {
  if (Object.hasOwn(caps, workflowId) && isPlainObject(caps[workflowId]) && Object.hasOwn(caps[workflowId], field)) {
    return caps[workflowId][field];
  }
  if (Object.hasOwn(caps, field) && typeof caps[field] === 'number') {
    return caps[field];
  }
  return undefined;
}

function isApprovalOrTerminalState(workflow, stateId) {
  const state = (workflow.states ?? []).find(item => item.id === stateId);
  if (!state) return false;
  if (approvalPattern.test(state.id) || approvalPattern.test(state.label ?? '')) return true;
  return !Array.isArray(state.next) || state.next.length === 0;
}

function checkImmutableAccess(beforeApp, afterApp, beforeWorkflows, afterWorkflows, violations) {
  if (!isDeepStrictEqual(beforeApp.access ?? null, afterApp.access ?? null)) {
    violations.push({ rule: 'immutableAccess', path: 'app.access', message: 'Policy invariant forbids changing app.access.' });
  }
  const beforeEntities = collectEntityAccess(beforeApp);
  const afterEntities = collectEntityAccess(afterApp);
  for (const [entityId, prev] of beforeEntities) {
    const next = afterEntities.get(entityId);
    if (!next) continue;
    if (!isDeepStrictEqual(prev.access, next.access)) {
      violations.push({ rule: 'immutableAccess', path: 'entities.' + entityId + '.access', message: 'Policy invariant forbids changing entity access for ' + entityId + '.' });
    }
    if (!isDeepStrictEqual(prev.fields, next.fields)) {
      violations.push({ rule: 'immutableAccess', path: 'entities.' + entityId + '.fields', message: 'Policy invariant forbids changing field readRoles or sensitivity for ' + entityId + '.' });
    }
  }
  for (const [entityId, next] of afterEntities) {
    if (beforeEntities.has(entityId)) continue;
    if (next.access !== null || Object.keys(next.fields).length > 0) {
      violations.push({ rule: 'immutableAccess', path: 'entities.' + entityId + '.access', message: 'Policy invariant forbids changing entity access policy by adding protected entity ' + entityId + '.' });
    }
  }
  for (const [wfId, prevWf] of beforeWorkflows) {
    const nextWf = afterWorkflows.get(wfId);
    if (!nextWf) continue;
    if (!isDeepStrictEqual(prevWf.access ?? null, nextWf.access ?? null)) {
      violations.push({ rule: 'immutableAccess', path: 'workflow.' + wfId + '.access', message: 'Policy invariant forbids changing workflow access for ' + wfId + '.' });
    }
    if (!isDeepStrictEqual(workflowStepUp(prevWf), workflowStepUp(nextWf))) {
      violations.push({ rule: 'immutableAccess', path: 'workflow.' + wfId + '.decisionActions', message: 'Policy invariant forbids changing step-up auth requirements for ' + wfId + '.' });
    }
  }
}

function checkImmutableStates(beforeWorkflows, afterWorkflows, violations) {
  for (const [wfId, prevWf] of beforeWorkflows) {
    const nextWf = afterWorkflows.get(wfId);
    if (!nextWf) {
      violations.push({ rule: 'immutableStates', path: 'workflow.' + wfId, message: 'Policy invariant forbids removing workflow ' + wfId + '.' });
      continue;
    }
    const prevGraph = (prevWf.states ?? []).map(s => ({ id: s.id, next: [...(s.next ?? [])] }));
    const nextGraph = (nextWf.states ?? []).map(s => ({ id: s.id, next: [...(s.next ?? [])] }));
    if (prevWf.initial !== nextWf.initial || !isDeepStrictEqual(prevGraph, nextGraph)) {
      violations.push({ rule: 'immutableStates', path: 'workflow.' + wfId + '.states', message: 'Policy invariant forbids modifying states or transitions on workflow ' + wfId + '.' });
    }
  }
}

function checkThresholdRelaxation(beforeWorkflows, afterWorkflows, violations) {
  for (const [wfId, prevWf] of beforeWorkflows) {
    const nextWf = afterWorkflows.get(wfId);
    const prevGrouped = new Map();
    for (const item of collectThresholds(prevWf)) {
      const key = item.field + ':' + item.op;
      if (!prevGrouped.has(key)) prevGrouped.set(key, []);
      prevGrouped.get(key).push(item.value);
    }
    const nextGrouped = new Map();
    if (nextWf) {
      for (const item of collectThresholds(nextWf)) {
        const key = item.field + ':' + item.op;
        if (!nextGrouped.has(key)) nextGrouped.set(key, []);
        nextGrouped.get(key).push(item.value);
      }
    }
    for (const [key, prevValues] of prevGrouped) {
      const [field, op] = key.split(':');
      const nextValues = nextGrouped.get(key);
      if (!nextValues || !nextValues.length) {
        violations.push({
          rule: 'disallowThresholdRelaxation',
          path: 'workflow.' + wfId + '.' + field,
          message: 'Policy invariant forbids removing threshold rule ' + field + ' ' + op + ' on workflow ' + wfId + '.'
        });
        continue;
      }
      if (op === 'gt' || op === 'gte') {
        const prevMin = Math.min(...prevValues);
        const nextMin = Math.min(...nextValues);
        if (nextMin > prevMin) {
          violations.push({
            rule: 'disallowThresholdRelaxation',
            path: 'workflow.' + wfId + '.' + field,
            message: 'Policy invariant forbids raising ' + field + ' ' + op + ' threshold from ' + prevMin + ' to ' + nextMin + '.'
          });
        }
      } else if (op === 'lt' || op === 'lte') {
        const prevMax = Math.max(...prevValues);
        const nextMax = Math.max(...nextValues);
        if (nextMax < prevMax) {
          violations.push({
            rule: 'disallowThresholdRelaxation',
            path: 'workflow.' + wfId + '.' + field,
            message: 'Policy invariant forbids lowering ' + field + ' ' + op + ' threshold from ' + prevMax + ' to ' + nextMax + '.'
          });
        }
      }
    }
  }
}

export function checkPolicyInvariants(beforeApp, afterApp, invariants, registry) {
  validateInvariants(invariants);
  const violations = [];
  const beforeWorkflows = collectWorkflows(beforeApp, registry);
  const afterWorkflows = collectWorkflows(afterApp, registry);

  if (invariants.immutableAccess && beforeApp) {
    checkImmutableAccess(beforeApp, afterApp, beforeWorkflows, afterWorkflows, violations);
  }
  if (invariants.immutableStates && beforeApp) {
    checkImmutableStates(beforeWorkflows, afterWorkflows, violations);
  }
  if (invariants.maxNumericThreshold) {
    for (const wf of afterWorkflows.values()) {
      for (const item of collectThresholds(wf)) {
        const cap = thresholdCapFor(invariants.maxNumericThreshold, wf.id, item.field);
        if (cap !== undefined && item.value > cap) {
          violations.push({
            rule: 'maxNumericThreshold',
            path: item.path,
            message: 'Threshold ' + item.field + ' = ' + item.value + ' exceeds maximum allowed ' + cap + ' on workflow ' + wf.id + '.'
          });
        }
      }
    }
  }
  if (invariants.disallowThresholdRelaxation && beforeApp) {
    checkThresholdRelaxation(beforeWorkflows, afterWorkflows, violations);
  }
  if (invariants.disallowNewConnectors) {
    const allowed = collectConnectors(beforeApp, registry);
    for (const ref of collectConnectors(afterApp, registry)) {
      if (!allowed.has(ref)) {
        violations.push({
          rule: 'disallowNewConnectors',
          path: 'connector.' + ref,
          message: 'Policy invariant forbids adding connector operation ' + ref + '.'
        });
      }
    }
  }
  if (invariants.disallowAutoApprove) {
    for (const [wfId, wf] of afterWorkflows) {
      for (const [idx, timer] of (wf.durable?.timers ?? []).entries()) {
        if (isApprovalOrTerminalState(wf, timer.next)) {
          violations.push({
            rule: 'disallowAutoApprove',
            path: 'workflow.' + wfId + '.durable.timers[' + idx + ']',
            message: 'Policy invariant forbids timer auto-transition to approval or terminal state ' + timer.next + '.'
          });
        }
      }
      for (const [idx, route] of (wf.intakeRouting ?? []).entries()) {
        if (isApprovalOrTerminalState(wf, route.state)) {
          violations.push({
            rule: 'disallowAutoApprove',
            path: 'workflow.' + wfId + '.intakeRouting[' + idx + ']',
            message: 'Policy invariant forbids intake auto-routing to approval or terminal state ' + route.state + '.'
          });
        }
      }
      walkRuleActions(wf.events?.created, action => {
        if (isApprovalOrTerminalState(wf, action.state)) {
          violations.push({
            rule: 'disallowAutoApprove',
            path: action.path,
            message: 'Policy invariant forbids created rule auto-transition to approval or terminal state ' + action.state + '.'
          });
        }
      }, 'workflow.' + wfId + '.events.created');
      const prevWf = beforeWorkflows.get(wfId);
      if (prevWf?.durable?.approvalStates?.length) {
        const nextApprovals = new Set(wf.durable?.approvalStates ?? []);
        for (const stateId of prevWf.durable.approvalStates) {
          if (!nextApprovals.has(stateId)) {
            violations.push({
              rule: 'disallowAutoApprove',
              path: 'workflow.' + wfId + '.durable.approvalStates',
              message: 'Policy invariant forbids removing approval state ' + stateId + ' from durable.approvalStates.'
            });
          }
        }
      }
    }
  }

  return Object.freeze({ ok: violations.length === 0, violations });
}
