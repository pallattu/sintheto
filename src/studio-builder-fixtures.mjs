import { collectWorkflows } from './studio-builder-state.mjs';

const FICTIONAL_ORGS = [
  'Northwind Depot',
  'Oakridge Supply',
  'Cedar Grove Lab',
  'Redwood Fabrication',
  'Bluebell Logistics',
  'Harborview Parts',
  'Meadowbrook Clinic',
  'Summit Workshop'
];

const FICTIONAL_PEOPLE = [
  'Alex Rivera',
  'Jordan Patel',
  'Sam Chen',
  'Taylor Brooks',
  'Morgan Ellis',
  'Casey Lin',
  'Riley Novak',
  'Jamie Morales'
];

const FICTIONAL_ITEMS = [
  'Torque wrench kit',
  'Thermal sensor pack',
  'Safety valve assembly',
  'Calibration unit',
  'Backup battery module',
  'Steel storage rack',
  'HVAC damper actuator',
  'Portable air monitor'
];

function seededPick(list, seed, offset) {
  const idx = Math.abs((seed * 17 + offset * 31) % list.length);
  return list[idx];
}

function roundToCents(value) {
  return Math.round(value * 100) / 100;
}

function formatCalendarDate(dayOffset) {
  const base = new Date(Date.UTC(2026, 5, 1 + dayOffset));
  return base.toISOString().slice(0, 10);
}

function formatClockTime(index) {
  const hour = String(8 + (index % 9)).padStart(2, '0');
  const minute = index % 2 === 0 ? '00' : '30';
  return hour + ':' + minute;
}

function orderEntitiesTopologically(entities) {
  const byId = new Map(entities.map(e => [e.id, e]));
  const ordered = [];
  const visited = new Set();
  const visiting = new Set();
  const visit = entity => {
    if (!entity || visited.has(entity.id) || visiting.has(entity.id)) return;
    visiting.add(entity.id);
    for (const field of entity.fields ?? []) {
      if (field?.type === 'reference' && field.target && byId.has(field.target)) {
        visit(byId.get(field.target));
      }
    }
    visiting.delete(entity.id);
    visited.add(entity.id);
    ordered.push(entity);
  };
  for (const entity of entities) visit(entity);
  return ordered;
}

function buildFieldSample(field, rowIndex, seed, generatedEntities) {
  if (!field || field.type === 'computed') return undefined;
  const label = String(field.label || field.id).toLowerCase();
  if (field.type === 'reference') {
    const parents = generatedEntities[field.target] ?? [];
    if (!parents.length) return undefined;
    return parents[(rowIndex + seed) % parents.length].id;
  }
  if (field.type === 'boolean') {
    return (rowIndex + seed) % 2 === 0;
  }
  if (field.type === 'date') {
    return formatCalendarDate((seed * 3) + rowIndex * 5);
  }
  if (field.type === 'time') {
    return formatClockTime(rowIndex + seed);
  }
  if (field.type === 'number') {
    const min = typeof field.min === 'number' ? field.min : 1;
    const max = typeof field.max === 'number' ? field.max : (field.currency ? 12000 : 250);
    if (field.currency) {
      const edgeAmounts = [4999.99, 5000.00, 1250.50, 8420.25];
      const base = edgeAmounts[(rowIndex + seed) % edgeAmounts.length];
      return roundToCents(Math.max(min, Math.min(max, base)));
    }
    const raw = min + ((seed * 13 + rowIndex * 29) % Math.max(1, Math.floor(max - min)));
    return Math.min(max, raw);
  }
  if (field.choices?.length) {
    return field.choices[(rowIndex + seed) % field.choices.length];
  }
  if (label.includes('email')) {
    const name = seededPick(FICTIONAL_PEOPLE, seed, rowIndex).toLowerCase().replace(/\s+/g, '.');
    return name + '@example.test';
  }
  if (label.includes('vendor') || label.includes('supplier') || label.includes('org') || label.includes('company')) {
    return seededPick(FICTIONAL_ORGS, seed, rowIndex);
  }
  if (label.includes('owner') || label.includes('person') || label.includes('name') || label.includes('requester')) {
    return seededPick(FICTIONAL_PEOPLE, seed, rowIndex);
  }
  return seededPick(FICTIONAL_ITEMS, seed, rowIndex) + ' #' + (seed * 10 + rowIndex + 1);
}

export function clearPreviewData() {
  return { seed: 0, generated: false, ephemeral: true, entities: {}, workflows: {} };
}

export function generateFictionalPreviewData(app, { seed = 1, rowsPerEntity = 4 } = {}) {
  const safeSeed = Number.isInteger(seed) && seed >= 1 ? seed : 1;
  const safeRows = Number.isInteger(rowsPerEntity) && rowsPerEntity >= 1 ? Math.min(rowsPerEntity, 12) : 4;
  const entities = {};
  const ordered = orderEntitiesTopologically(Array.isArray(app?.entities) ? app.entities : []);

  for (const entity of ordered) {
    const rows = [];
    for (let i = 0; i < safeRows; i++) {
      const id = 'sample-' + entity.id + '-' + safeSeed + '-' + (i + 1);
      const values = {};
      for (const field of entity.fields ?? []) {
        if (!field?.id || field.type === 'computed') continue;
        // Include an intentional blank on an optional field in row 3 for edge-case testing
        if (i === 2 && !field.required && field.type === 'text') continue;
        let sample = buildFieldSample(field, i, safeSeed, entities);
        if (sample === undefined) continue;
        if (typeof sample === 'string' && entity.unique?.some(group => group.includes(field.id))) {
          sample = sample + ' (' + safeSeed + '-' + (i + 1) + ')';
        }
        values[field.id] = sample;
      }
      rows.push({ id, values, fictional: true });
    }
    entities[entity.id] = rows;
  }

  const workflows = {};
  for (const { block: wf } of collectWorkflows(app)) {
    const states = Array.isArray(wf.states) && wf.states.length ? wf.states : [{ id: wf.initial || 'open', label: 'Open' }];
    const count = Math.max(states.length, 4);
    const rows = [];
    for (let i = 0; i < count; i++) {
      const state = states[i % states.length].id;
      const values = {};
      for (const tf of wf.textFields ?? []) {
        values[tf.id] = tf.choices?.length
          ? tf.choices[(i + safeSeed) % tf.choices.length]
          : seededPick(FICTIONAL_ORGS, safeSeed, i);
      }
      for (const nf of wf.numberFields ?? []) {
        if (nf.currency) {
          const edgeValues = [4999.99, 5000.00, 120.00, 9750.75];
          values[nf.id] = edgeValues[(i + safeSeed - 1) % edgeValues.length];
        } else {
          values[nf.id] = (i + 1) * 100 + safeSeed;
        }
      }
      for (const rf of wf.referenceFields ?? []) {
        const targets = entities[rf.target] ?? [];
        if (targets.length) values[rf.id] = targets[(i + safeSeed) % targets.length].id;
      }
      const createdAt = new Date(Date.UTC(2026, 5, 10 - (i === 0 ? 5 : i), 12, 0, 0)).toISOString();
      rows.push({
        id: 'sample-' + wf.id + '-' + safeSeed + '-' + (i + 1),
        text: seededPick(FICTIONAL_ITEMS, safeSeed, i),
        state,
        values,
        createdAt,
        overdue: Boolean(wf.deadline && i === 0),
        fictional: true
      });
    }
    workflows[wf.id] = rows;
  }

  return {
    seed: safeSeed,
    generated: true,
    ephemeral: true,
    entities,
    workflows
  };
}
