import { esc } from '../render.mjs';
import { fail, id, list, shape, text } from '../validation.mjs';
import {
  aggregateSeries,
  formatSeriesValue,
  renderChartMarkup,
  validateChartSource,
  validateChartSourceLinks
} from './chart-panel.mjs';

const widgetTypes = new Set(['chart', 'table', 'kpi']);

function renderFallbackWidget(widget, series, locale, registerStyle) {
  const title = '<h3>' + esc(locale.t(widget.title)) + '</h3>';
  if (widget.type === 'kpi') {
    const total = series.reduce((sum, item) => sum + item.value, 0);
    return '<div class="deck-widget">' + title +
      '<p class="deck-kpi-value">' + esc(formatSeriesValue(total, widget, locale)) + '</p>' +
      '<p class="deck-kpi-note">' + esc(locale.number(series.length)) + ' groups</p></div>';
  }
  if (widget.type === 'table') {
    const rows = series.map(item =>
      '<tr><td>' + esc(item.label) + '</td><td>' + esc(formatSeriesValue(item.value, widget, locale)) + '</td></tr>'
    ).join('');
    const table = series.length
      ? '<div class="entity-table"><table><thead><tr><th scope="col">Group</th><th scope="col">Value</th></tr></thead><tbody>' +
        rows + '</tbody></table></div>'
      : '<p class="empty-state">' + esc(locale.msg('workflow.noRecords')) + '</p>';
    return '<div class="deck-widget">' + title + table + '</div>';
  }
  return '<div class="deck-widget">' + title + renderChartMarkup(series, widget, locale, registerStyle) + '</div>';
}

function buildDeckWidgetConfig(widget, idx, locale) {
  const base = {
    id: widget.id,
    type: widget.type,
    title: locale.t(widget.title),
    datasetId: widget.id,
    position: { x: (idx % 2) * 6, y: Math.floor(idx / 2) * 5, w: 6, h: 5 }
  };
  if (widget.type === 'chart') {
    return { ...base, options: { chartType: widget.kind ?? 'bar', xField: 'label', yField: 'value' } };
  }
  if (widget.type === 'kpi') {
    return {
      ...base,
      query: { datasetId: widget.id, aggregations: [{ field: 'value', op: 'sum', as: 'value' }] },
      options: { yField: 'value', kpiLabel: locale.t(widget.title) }
    };
  }
  return {
    ...base,
    options: {
      columns: [{ key: 'label', label: 'Group' }, { key: 'value', label: 'Value' }],
      editable: false,
      exportable: false
    }
  };
}

export const deckPanelCapability = {
  validate(block, at) {
    shape(block, ['type', 'id', 'heading', 'widgets'], at);
    id(block.id, at + '.id');
    text(block.heading, at + '.heading');
    list(block.widgets, at + '.widgets');
    if (block.widgets.length > 8) fail(at + ': deck-panel allows at most 8 widgets');
    const seen = new Set();
    for (const [idx, widget] of block.widgets.entries()) {
      const wAt = at + '.widgets[' + idx + ']';
      shape(widget, ['id', 'type', 'title', 'source', 'entitySource', 'groupBy', 'sum', 'currency', 'kind'], wAt);
      id(widget.id, wAt + '.id');
      if (seen.has(widget.id)) fail(wAt + ': duplicate widget id');
      seen.add(widget.id);
      if (!widgetTypes.has(widget.type)) fail(wAt + ': unsupported widget type');
      text(widget.title, wAt + '.title');
      validateChartSource(widget, wAt);
      if (Object.hasOwn(widget, 'kind') && widget.type !== 'chart') fail(wAt + ': kind only applies to chart widgets');
    }
  },
  validateLinks(block, tools) {
    for (const [idx, widget] of block.widgets.entries()) {
      validateChartSourceLinks(widget, { ...tools, at: tools.at + '.widgets[' + idx + ']' });
    }
  },
  render(block, context) {
    const { locale } = context;
    const widgetRuns = block.widgets.map((widget, idx) => {
      const series = aggregateSeries(widget, context);
      return {
        widget,
        series,
        dataset: { id: widget.id, rows: series.map(({ label, value, count, tone }) => ({ label, value, count, ...(tone ? { tone } : {}) })) },
        config: buildDeckWidgetConfig(widget, idx, locale)
      };
    });
    const payload = {
      config: { id: block.id, title: locale.t(block.heading), widgets: widgetRuns.map(run => run.config) },
      datasets: widgetRuns.map(run => run.dataset)
    };
    const fallbackWidgets = widgetRuns.map(run => renderFallbackWidget(run.widget, run.series, locale, context.registerStyle)).join('');
    return '<section class="deck-panel" data-sintheto-deck-panel="' + esc(JSON.stringify(payload)) + '">' +
      '<h2>' + esc(locale.t(block.heading)) + '</h2>' +
      '<div class="pallattu-deck-mount" data-deck-mount hidden></div>' +
      '<div class="deck-grid" data-deck-fallback>' + fallbackWidgets + '</div></section>';
  }
};
