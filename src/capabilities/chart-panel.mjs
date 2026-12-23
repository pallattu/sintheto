import { computeEntityValues, formatCurrency, sumCurrency } from '../data-semantics.mjs';
import { allEntityFields } from '../entities.mjs';
import { esc } from '../render.mjs';
import { semanticTone } from '../ui-design.mjs';
import { fail, id, shape, text } from '../validation.mjs';
import { workflowFields, workflowValue } from '../workflow-fields.mjs';
import { entityDisplayText } from './entity-form.mjs';

export const chartKinds = new Set(['bar', 'horizontalBar', 'donut', 'pie']);
const seriesColors = [
  'var(--sin-chart-1)', 'var(--sin-chart-2)', 'var(--sin-chart-3)', 'var(--sin-chart-4)',
  'var(--sin-chart-5)', 'var(--sin-chart-6)', 'var(--sin-chart-7)', 'var(--sin-chart-8)'
];
const toneColors = {
  success: 'var(--sin-success-text)',
  warning: 'var(--sin-warning-text)',
  danger: 'var(--sin-danger-text)'
};

function rowValueSum(rows, spec) {
  if (!spec.sum) return rows.length;
  if (spec.currency) return sumCurrency(rows.map(row => row.values?.[spec.sum]), spec.currency);
  return rows.reduce((total, row) => total + (Number.isFinite(row.values?.[spec.sum]) ? row.values[spec.sum] : 0), 0);
}

export function validateChartSource(spec, at) {
  const isWorkflow = Object.hasOwn(spec, 'source');
  if (isWorkflow === Object.hasOwn(spec, 'entitySource')) fail(at + ': choose exactly one source or entitySource');
  if (isWorkflow) id(spec.source, at + '.source');
  else id(spec.entitySource, at + '.entitySource');
  if (Object.hasOwn(spec, 'groupBy')) id(spec.groupBy, at + '.groupBy');
  if (Object.hasOwn(spec, 'sum')) id(spec.sum, at + '.sum');
  if (Object.hasOwn(spec, 'currency') && (!spec.sum || !['USD', 'EUR', 'GBP'].includes(spec.currency))) {
    fail(at + ': currency requires a sum and must be USD, EUR or GBP');
  }
  if (Object.hasOwn(spec, 'kind') && !chartKinds.has(spec.kind)) fail(at + ': unsupported chart kind');
}

export function validateChartSourceLinks(spec, { workflows, entities, at }) {
  if (spec.source) {
    const wf = workflows.get(spec.source);
    if (!wf) fail(at + ': source must refer to a workflow in this app');
    if (spec.groupBy && !workflowFields(wf).some(field => field.id === spec.groupBy)) {
      fail(at + ': groupBy must refer to a declared workflow field');
    }
    if (spec.sum && !wf.numberFields?.some(field => field.id === spec.sum)) {
      fail(at + ': sum must refer to a workflow number field');
    }
    return;
  }
  const entity = entities.get(spec.entitySource);
  if (!entity) fail(at + ': entitySource must refer to a declared entity in this app');
  const fields = allEntityFields(entity);
  if (spec.groupBy && !fields.some(field => field.id === spec.groupBy)) {
    fail(at + ': groupBy must refer to a declared entity field');
  }
  if (spec.sum && !fields.some(field => field.id === spec.sum && field.type === 'number')) {
    fail(at + ': sum must refer to a numeric entity field');
  }
}

export function aggregateSeries(spec, context) {
  const { readRecords, readEntity, entities, workflowDefinition, locale: { t, msg } } = context;
  if (spec.source) {
    const wf = workflowDefinition?.(spec.source);
    const rows = readRecords(spec.source) ?? [];
    if (!wf || !rows.length) return [];
    if (!spec.groupBy) {
      return wf.states.map(state => {
        const matching = rows.filter(row => row.state === state.id);
        return { label: t(state.label), value: rowValueSum(matching, spec), count: matching.length, tone: semanticTone(state.id) };
      }).filter(item => item.count > 0);
    }
    const field = workflowFields(wf).find(item => item.id === spec.groupBy);
    const groups = new Map();
    for (const row of rows) {
      const label = workflowValue(field, row.values?.[spec.groupBy], context) || msg('entity.unassigned');
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(row);
    }
    return [...groups.entries()].map(([label, matching]) => ({
      label, value: rowValueSum(matching, spec), count: matching.length, tone: semanticTone(label)
    })).sort((a, b) => b.value - a.value);
  }
  const entity = entities?.get(spec.entitySource);
  if (!entity) return [];
  const rows = readEntity(entity.id).filter(row => !row.archivedAt)
    .map(row => entity.computed?.length ? { ...row, values: computeEntityValues(entity, row) } : row);
  if (!rows.length) return [];
  const groupField = spec.groupBy ? allEntityFields(entity).find(field => field.id === spec.groupBy) : null;
  if (!groupField) {
    return [{ label: t(entity.label), value: rowValueSum(rows, spec), count: rows.length, tone: '' }];
  }
  const groups = new Map();
  for (const row of rows) {
    const label = entityDisplayText(groupField, row.values?.[groupField.id], context) || msg('entity.unassigned');
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(row);
  }
  return [...groups.entries()].map(([label, matching]) => ({
    label, value: rowValueSum(matching, spec), count: matching.length, tone: semanticTone(label)
  })).sort((a, b) => b.value - a.value);
}

export function formatSeriesValue(value, spec, locale) {
  return spec.currency ? formatCurrency(value, spec.currency, locale.lang) : locale.number(value);
}

function itemColor(item, idx) {
  return (item.tone && toneColors[item.tone]) || seriesColors[idx % seriesColors.length];
}

export function renderChartMarkup(series, spec, locale, registerStyle) {
  if (!series.length) return '<p class="empty-state">' + esc(locale.msg('workflow.noRecords')) + '</p>';
  const kind = spec.kind ?? 'bar';
  const max = Math.max(1, ...series.map(item => item.value));
  const total = Math.max(1, series.reduce((sum, item) => sum + item.value, 0));
  let svg = '';
  if (kind === 'donut' || kind === 'pie') {
    const inner = kind === 'donut' ? 32 : 0;
    const radius = 52;
    const circ = 2 * Math.PI * 42;
    let offset = 0;
    const slices = series.map((item, idx) => {
      const len = (item.value / total) * circ;
      const strokeDash = len.toFixed(2) + ' ' + circ.toFixed(2);
      const circle = '<circle cx="64" cy="64" r="42" fill="none" stroke="' + itemColor(item, idx) +
        '" stroke-width="' + (radius - inner) + '" stroke-dasharray="' + strokeDash +
        '" stroke-dashoffset="' + (-offset).toFixed(2) + '" transform="rotate(-90 64 64)"/>';
      offset += len;
      return circle;
    }).join('');
    svg = '<svg class="sin-chart-svg" viewBox="0 0 128 128" role="img" aria-label="' + esc(locale.t(spec.heading ?? spec.title ?? 'Chart')) + '">' +
      slices + (kind === 'donut' ? '<text x="64" y="68" text-anchor="middle" fill="var(--sin-text)" font-size="14" font-weight="700">' +
        esc(formatSeriesValue(series.reduce((s, x) => s + x.value, 0), spec, locale)) + '</text>' : '') + '</svg>';
  } else if (kind === 'horizontalBar') {
    const rowH = 30;
    const height = Math.max(40, series.length * rowH + 10);
    const bars = series.map((item, idx) => {
      const y = idx * rowH + 6;
      const w = Math.max(4, Math.round((item.value / max) * 180));
      return '<text x="4" y="' + (y + 13) + '" fill="var(--sin-text)" font-size="11" font-weight="600">' + esc(item.label.slice(0, 18)) + '</text>' +
        '<rect x="130" y="' + (y + 2) + '" width="' + w + '" height="14" rx="4" fill="' + itemColor(item, idx) + '"/>';
    }).join('');
    svg = '<svg class="sin-chart-svg" viewBox="0 0 320 ' + height + '" role="img" aria-label="' + esc(locale.t(spec.heading ?? spec.title ?? 'Chart')) + '">' + bars + '</svg>';
  } else {
    const slot = 300 / Math.max(series.length, 1);
    const barW = Math.max(14, Math.min(44, slot - 10));
    const bars = series.map((item, idx) => {
      const h = Math.max(4, Math.round((item.value / max) * 86));
      const x = Math.round(idx * slot + (slot - barW) / 2 + 10);
      const y = 96 - h;
      return '<rect x="' + x + '" y="' + y + '" width="' + barW + '" height="' + h + '" rx="4" fill="' + itemColor(item, idx) + '"/>' +
        '<text x="' + (x + barW / 2) + '" y="112" text-anchor="middle" fill="var(--sin-muted)" font-size="9.5">' +
        esc(item.label.slice(0, 10)) + '</text>';
    }).join('');
    svg = '<svg class="sin-chart-svg" viewBox="0 0 320 120" role="img" aria-label="' + esc(locale.t(spec.heading ?? spec.title ?? 'Chart')) + '">' + bars + '</svg>';
  }
  const legend = '<ul class="sin-chart-legend">' + series.map((item, idx) => {
    const bgDecl = 'background:' + itemColor(item, idx);
    const swatchAttr = registerStyle
      ? ' class="sin-chart-swatch ' + registerStyle(bgDecl) + '"'
      : ' class="sin-chart-swatch" style="' + bgDecl + '"';
    return '<li><span' + swatchAttr + ' aria-hidden="true"></span>' +
      '<span class="sin-chart-label">' + esc(item.label) + '</span>' +
      '<span class="sin-chart-val">' + esc(formatSeriesValue(item.value, spec, locale)) + '</span></li>';
  }).join('') + '</ul>';
  return '<div class="chart-fallback" data-chart-fallback data-kind="' + esc(kind) + '">' + svg + legend + '</div>';
}

export const chartPanelCapability = {
  validate(block, at) {
    shape(block, ['type', 'heading', 'source', 'entitySource', 'groupBy', 'sum', 'currency', 'kind'], at);
    text(block.heading, at + '.heading');
    validateChartSource(block, at);
  },
  validateLinks: validateChartSourceLinks,
  render(block, context) {
    const { locale } = context;
    const series = aggregateSeries(block, context);
    const config = {
      type: block.kind ?? 'bar',
      xField: 'label',
      yField: 'value',
      currency: block.currency ?? null,
      data: series.map(({ label, value, count, tone }) => ({ label, value, count, ...(tone ? { tone } : {}) }))
    };
    return '<section class="chart-panel" data-sintheto-chart-panel="' + esc(JSON.stringify(config)) + '">' +
      '<h2>' + esc(locale.t(block.heading)) + '</h2>' +
      '<div class="pallattu-chart-mount" data-chart-mount hidden></div>' +
      renderChartMarkup(series, block, locale, context.registerStyle) + '</section>';
  }
};
