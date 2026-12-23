export function summarizeBlock(block) {
  if (!block) return '';
  if (block.type === 'text') return (block.body || '').slice(0, 120);
  if (block.type === 'content-page') return (block.sections?.length || 0) + ' sections';
  if (block.type === 'layout') return 'Mode: ' + (block.mode || 'regions') + ' · ' + (block.blocks?.length || 0) + ' nested blocks';
  if (block.type === 'entity-form' || block.type === 'form' || block.type === 'pallattu-form') return 'Entity: ' + block.entity;
  if (block.type === 'entity-list') return 'Entity: ' + block.entity + ' · Columns: ' + (block.columns || []).join(', ');
  if (block.type === 'browse-detail') return 'Entity: ' + block.entity + ' · Columns: ' + (block.list?.columns || []).join(', ');
  if (block.type === 'workflow') return (block.states?.length || 0) + ' states · Initial: ' + block.initial;
  if (block.type === 'workflow-intake') return 'Submits to workflow: ' + block.source;
  if (block.type === 'records') return 'Workflow: ' + block.source + ' -> Detail page: ' + block.detailPage;
  if (block.type === 'operations-overview') return (block.metrics?.length || 0) + ' KPI metrics';
  if (block.type === 'chart') return 'Workflow: ' + block.data + ' · Kind: ' + (block.kind || 'bar');
  if (block.type === 'table') return 'Workflow: ' + block.data;
  if (block.type === 'dashboard') return (block.widgets?.length || 0) + ' dashboard widgets';
  if (block.type === 'connector-table') return 'Connector: ' + block.connector + '.' + block.operation;
  return '';
}

export const CHART_COLORS = ['#6138d1', '#0d9488', '#d97706', '#2563eb', '#be185d', '#475569'];

export function renderSvgChart(kind, labels, values) {
  const ns = 'http://www.w3.org/2000/svg';
  const wrap = document.createElement('div');
  wrap.className = 'preview-chart';

  const items = labels.length ? labels.map((lbl, idx) => ({
    label: lbl,
    value: values[idx] ?? 2,
    color: CHART_COLORS[idx % CHART_COLORS.length]
  })) : [{ label: 'Total', value: 4, color: CHART_COLORS[0] }];
  const maxVal = Math.max(1, ...items.map(i => i.value));

  const svg = document.createElementNS(ns, 'svg');
  if (kind === 'donut') {
    svg.setAttribute('viewBox', '0 0 220 110');
    svg.setAttribute('aria-label', 'Donut chart preview');
    const total = Math.max(1, items.reduce((sum, i) => sum + i.value, 0));
    const r = 36;
    const circ = 2 * Math.PI * r;
    let offset = 0;
    for (const item of items) {
      const dash = (item.value / total) * circ;
      const circle = document.createElementNS(ns, 'circle');
      circle.setAttribute('cx', '110');
      circle.setAttribute('cy', '55');
      circle.setAttribute('r', String(r));
      circle.setAttribute('fill', 'none');
      circle.setAttribute('stroke', item.color);
      circle.setAttribute('stroke-width', '18');
      circle.setAttribute('stroke-dasharray', dash.toFixed(2) + ' ' + circ.toFixed(2));
      circle.setAttribute('stroke-dashoffset', (-offset).toFixed(2));
      circle.setAttribute('transform', 'rotate(-90 110 55)');
      svg.appendChild(circle);
      offset += dash;
    }
  } else if (kind === 'horizontalBar') {
    const h = Math.max(70, items.length * 24 + 12);
    svg.setAttribute('viewBox', '0 0 280 ' + h);
    svg.setAttribute('aria-label', 'Horizontal bar chart preview');
    items.forEach((item, idx) => {
      const y = 8 + idx * 24;
      const barW = Math.max(12, Math.round((item.value / maxVal) * 165));
      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', '90');
      rect.setAttribute('y', String(y));
      rect.setAttribute('width', String(barW));
      rect.setAttribute('height', '15');
      rect.setAttribute('rx', '3');
      rect.setAttribute('fill', item.color);
      const lbl = document.createElementNS(ns, 'text');
      lbl.setAttribute('x', '4');
      lbl.setAttribute('y', String(y + 11));
      lbl.setAttribute('font-size', '10');
      lbl.setAttribute('fill', 'currentColor');
      lbl.textContent = item.label.slice(0, 14);
      const val = document.createElementNS(ns, 'text');
      val.setAttribute('x', String(96 + barW));
      val.setAttribute('y', String(y + 11));
      val.setAttribute('font-size', '10');
      val.setAttribute('fill', 'currentColor');
      val.textContent = String(item.value);
      svg.append(rect, lbl, val);
    });
  } else {
    svg.setAttribute('viewBox', '0 0 280 112');
    svg.setAttribute('aria-label', 'Bar chart preview');
    const slotW = 240 / items.length;
    const barW = Math.min(44, Math.max(18, slotW - 14));
    items.forEach((item, idx) => {
      const x = 20 + idx * slotW + (slotW - barW) / 2;
      const barH = Math.max(10, Math.round((item.value / maxVal) * 70));
      const y = 86 - barH;
      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', String(x));
      rect.setAttribute('y', String(y));
      rect.setAttribute('width', String(barW));
      rect.setAttribute('height', String(barH));
      rect.setAttribute('rx', '4');
      rect.setAttribute('fill', item.color);
      const val = document.createElementNS(ns, 'text');
      val.setAttribute('x', String(x + barW / 2));
      val.setAttribute('y', String(y - 4));
      val.setAttribute('text-anchor', 'middle');
      val.setAttribute('font-size', '10');
      val.setAttribute('fill', 'currentColor');
      val.textContent = String(item.value);
      const lbl = document.createElementNS(ns, 'text');
      lbl.setAttribute('x', String(x + barW / 2));
      lbl.setAttribute('y', '102');
      lbl.setAttribute('text-anchor', 'middle');
      lbl.setAttribute('font-size', '9');
      lbl.setAttribute('fill', 'currentColor');
      lbl.textContent = item.label.slice(0, 10);
      svg.append(rect, val, lbl);
    });
  }
  wrap.appendChild(svg);

  const legend = document.createElement('div');
  legend.className = 'preview-chart-legend';
  for (const item of items) {
    const entry = document.createElement('span');
    const dot = document.createElement('i');
    dot.style.background = item.color;
    const txt = document.createTextNode(item.label + ' (' + item.value + ')');
    entry.append(dot, txt);
    legend.appendChild(entry);
  }
  wrap.appendChild(legend);
  return wrap;
}

export function sampleFieldValue(field, rowIndex) {
  if (!field) return 'Sample';
  const curSymbols = { USD: '$', EUR: 'EUR ', GBP: 'GBP ' };
  if (field.type === 'boolean') return rowIndex % 2 === 0 ? 'Yes' : 'No';
  if (field.type === 'number') {
    const val = (rowIndex + 1) * 1450;
    return field.currency ? (curSymbols[field.currency] || '') + val.toLocaleString('en-US') : String(val);
  }
  if (field.type === 'date') return '2026-12-1' + (rowIndex + 1);
  if (field.type === 'time') return '0' + (8 + rowIndex) + ':30';
  if (field.type === 'reference') return 'REC-00' + (rowIndex + 1);
  return (field.label || field.id) + ' ' + (rowIndex + 1);
}

export function makeSampleTable(columns, fieldsById) {
  const wrap = document.createElement('div');
  wrap.className = 'preview-table-wrap';
  const table = document.createElement('table');
  table.className = 'preview-table';
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const col of columns) {
    const th = document.createElement('th');
    th.textContent = fieldsById?.get(col)?.label || col;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  const tbody = document.createElement('tbody');
  for (let r = 0; r < 2; r++) {
    const tr = document.createElement('tr');
    for (const col of columns) {
      const td = document.createElement('td');
      td.textContent = sampleFieldValue(fieldsById?.get(col), r);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.append(thead, tbody);
  wrap.appendChild(table);
  return wrap;
}

export function renderBlockPreview(block) {
  if (!block) return null;
  const wrap = document.createElement('div');
  wrap.className = 'preview-body';
  const entities = blueprint.entities ?? [];
  const workflows = collectWorkflows(blueprint).map(entry => entry.block);

  switch (block.type) {
    case 'text': {
      const p = document.createElement('p');
      p.className = 'preview-copy';
      p.textContent = block.body || '';
      wrap.appendChild(p);
      if (block.links?.length) {
        const bar = document.createElement('div');
        bar.className = 'preview-toolbar';
        for (const lnk of block.links) {
          bar.appendChild(makeJumpBtn((lnk.label || lnk.page) + ' ->', lnk.page, 'preview-link-btn', navigateToPage));
        }
        wrap.appendChild(bar);
      }
      return wrap;
    }

    case 'content-page': {
      const p = document.createElement('p');
      p.className = 'preview-copy';
      p.textContent = block.body || '';
      wrap.appendChild(p);
      for (const sec of (block.sections ?? []).slice(0, 2)) {
        const card = document.createElement('div');
        card.className = 'preview-detail-card';
        const h4 = document.createElement('h4');
        h4.textContent = sec.heading;
        const body = document.createElement('p');
        body.className = 'preview-copy';
        body.textContent = sec.body;
        card.append(h4, body);
        wrap.appendChild(card);
      }
      return wrap;
    }

    case 'tabs-panel': {
      const bar = document.createElement('div');
      bar.className = 'preview-toolbar';
      for (const item of (block.items ?? []).slice(0, 4)) {
        const pill = document.createElement('span');
        pill.className = 'preview-pill';
        pill.textContent = item.label;
        bar.appendChild(pill);
      }
      wrap.appendChild(bar);
      if (block.items?.[0]?.content) {
        const p = document.createElement('p');
        p.className = 'preview-copy';
        p.textContent = block.items[0].content;
        wrap.appendChild(p);
      }
      return wrap;
    }

    case 'accordion-panel': {
      const list = document.createElement('div');
      list.className = 'preview-queue';
      for (const item of (block.items ?? []).slice(0, 3)) {
        const row = document.createElement('div');
        row.className = 'preview-queue-row';
        const left = document.createElement('strong');
        left.textContent = item.summary;
        const pill = document.createElement('span');
        pill.className = 'preview-pill';
        pill.textContent = item.open ? 'Open' : 'Collapsed';
        row.append(left, pill);
        list.appendChild(row);
      }
      wrap.appendChild(list);
      return wrap;
    }

    case 'stepper-panel': {
      const list = document.createElement('div');
      list.className = 'preview-toolbar';
      for (const step of (block.steps ?? []).slice(0, 4)) {
        const pill = document.createElement('span');
        pill.className = 'preview-pill';
        pill.textContent = step.label;
        list.appendChild(pill);
      }
      wrap.appendChild(list);
      return wrap;
    }

    case 'dialog-panel': {
      const pill = document.createElement('span');
      pill.className = 'preview-pill';
      pill.textContent = (block.triggerLabel || 'Open drawer') + ' (' + (block.variant || 'drawer-end') + ')';
      wrap.appendChild(pill);
      return wrap;
    }

    case 'action-menu': {
      const bar = document.createElement('div');
      bar.className = 'preview-toolbar';
      const trigger = document.createElement('span');
      trigger.className = 'preview-pill';
      trigger.textContent = block.triggerLabel || 'Actions';
      bar.appendChild(trigger);
      wrap.appendChild(bar);
      return wrap;
    }

    case 'split-pane': {
      const grid = document.createElement('div');
      grid.className = 'preview-dashboard-grid';
      for (const title of [block.primaryTitle, block.secondaryTitle]) {
        const card = document.createElement('div');
        card.className = 'preview-detail-card';
        const h4 = document.createElement('h4');
        h4.textContent = title;
        card.appendChild(h4);
        grid.appendChild(card);
      }
      wrap.appendChild(grid);
      return wrap;
    }

    case 'entity-form': case 'form': case 'pallattu-form': {
      const ent = entities.find(e => e.id === block.entity);
      if (block.intro) {
        const intro = document.createElement('p');
        intro.className = 'preview-copy';
        intro.textContent = block.intro;
        wrap.appendChild(intro);
      }
      const form = document.createElement('div');
      form.className = 'preview-form';
      for (const f of (ent?.fields ?? []).slice(0, 4)) {
        const fld = document.createElement('div');
        fld.className = 'preview-field';
        const lbl = document.createElement('span');
        lbl.textContent = f.label + (f.required ? ' *' : '');
        const inp = document.createElement('div');
        inp.className = 'preview-input';
        inp.textContent = f.type === 'boolean' ? '[ ] Yes / No'
          : f.type === 'date' ? 'YYYY-MM-DD'
          : f.type === 'reference' ? 'Select ' + f.target + '...'
          : f.currency ? f.currency + ' amount'
          : 'Enter ' + f.label.toLowerCase();
        fld.append(lbl, inp);
        form.appendChild(fld);
      }
      const btn = document.createElement('span');
      btn.className = 'preview-btn';
      btn.textContent = 'Save record';
      form.appendChild(btn);
      wrap.appendChild(form);
      return wrap;
    }

    case 'entity-list': {
      const ent = entities.find(e => e.id === block.entity);
      const fieldMap = new Map((ent?.fields ?? []).map(f => [f.id, f]));
      if (block.search?.length || block.filters?.length || block.portability) {
        const bar = document.createElement('div');
        bar.className = 'preview-toolbar';
        if (block.search?.length) {
          const search = document.createElement('div');
          search.className = 'preview-search';
          search.textContent = 'Search ' + block.search.join(', ') + '...';
          bar.appendChild(search);
        }
        if (block.filters?.length) {
          const flt = document.createElement('span');
          flt.className = 'preview-pill';
          flt.textContent = 'Filters: ' + block.filters.length;
          bar.appendChild(flt);
        }
        if (block.portability) {
          const csv = document.createElement('span');
          csv.className = 'preview-pill';
          csv.textContent = 'CSV export / import';
          bar.appendChild(csv);
        }
        wrap.appendChild(bar);
      }
      wrap.appendChild(makeSampleTable(block.columns ?? [], fieldMap));
      return wrap;
    }

    case 'browse-detail': {
      const ent = entities.find(e => e.id === block.entity);
      const fieldMap = new Map((ent?.fields ?? []).map(f => [f.id, f]));
      const split = document.createElement('div');
      split.className = 'preview-split';
      split.appendChild(makeSampleTable(block.list?.columns ?? [], fieldMap));
      const detail = document.createElement('div');
      detail.className = 'preview-detail-card';
      const h4 = document.createElement('h4');
      h4.textContent = block.detail?.heading || 'Selected record';
      const dl = document.createElement('dl');
      dl.className = 'preview-detail-dl';
      const detailIds = block.detail?.fields?.length ? block.detail.fields : (ent?.fields ?? []).slice(0, 4).map(f => f.id);
      for (const fid of detailIds) {
        const f = fieldMap.get(fid);
        const row = document.createElement('div');
        const dt = document.createElement('dt');
        dt.textContent = f?.label || fid;
        const dd = document.createElement('dd');
        dd.textContent = sampleFieldValue(f, 0);
        row.append(dt, dd);
        dl.appendChild(row);
      }
      detail.append(h4, dl);
      split.appendChild(detail);
      wrap.appendChild(split);
      return wrap;
    }

    case 'workflow': {
      if (block.queueFilters || block.deadline) {
        const bar = document.createElement('div');
        bar.className = 'preview-toolbar';
        if (block.queueFilters) {
          const search = document.createElement('div');
          search.className = 'preview-search';
          search.textContent = 'Search requests & filter status...';
          bar.appendChild(search);
        }
        if (block.deadline) {
          const sla = document.createElement('span');
          sla.className = 'preview-pill';
          sla.textContent = 'SLA: ' + block.deadline.hours + 'h';
          bar.appendChild(sla);
        }
        wrap.appendChild(bar);
      }
      const q = document.createElement('div');
      q.className = 'preview-queue';
      const states = (block.states ?? []).slice(0, 2);
      states.forEach((st, idx) => {
        const row = document.createElement('div');
        row.className = 'preview-queue-row';
        const left = document.createElement('strong');
        left.textContent = (block.fieldLabel || 'Item') + ' #' + (101 + idx);
        const right = document.createElement('div');
        right.className = 'preview-toolbar';
        const pill = document.createElement('span');
        pill.className = 'preview-pill';
        pill.textContent = st.label;
        right.appendChild(pill);
        const firstDec = (block.decisionActions ?? []).find(a => a.from === st.id);
        if (firstDec) {
          const act = document.createElement('span');
          act.className = 'preview-btn';
          act.textContent = firstDec.label;
          right.appendChild(act);
        }
        row.append(left, right);
        q.appendChild(row);
      });
      wrap.appendChild(q);
      if (block.detailPage) {
        wrap.appendChild(makeJumpBtn('Open sample detail ->', block.detailPage, 'preview-row-link', navigateToPage));
      }
      return wrap;
    }

    case 'workflow-intake': {
      const wf = workflows.find(w => w.id === block.source);
      const form = document.createElement('div');
      form.className = 'preview-form';
      const fld = document.createElement('div');
      fld.className = 'preview-field';
      const lbl = document.createElement('span');
      lbl.textContent = wf?.fieldLabel || 'Request title *';
      const inp = document.createElement('div');
      inp.className = 'preview-input';
      inp.textContent = 'Enter request details...';
      fld.append(lbl, inp);
      form.appendChild(fld);
      for (const nf of (wf?.numberFields ?? []).slice(0, 2)) {
        const nfWrap = document.createElement('div');
        nfWrap.className = 'preview-field';
        const nfLbl = document.createElement('span');
        nfLbl.textContent = nf.label;
        const nfInp = document.createElement('div');
        nfInp.className = 'preview-input';
        nfInp.textContent = '0';
        nfWrap.append(nfLbl, nfInp);
        form.appendChild(nfWrap);
      }
      const btn = document.createElement('span');
      btn.className = 'preview-btn';
      btn.textContent = 'Submit request';
      form.appendChild(btn);
      wrap.appendChild(form);
      if (wf) {
        const destId = wf.detailPage || collectWorkflows(blueprint).find(w => w.block.id === wf.id)?.page?.id;
        if (destId) {
          wrap.appendChild(makeJumpBtn(wf.detailPage ? 'After submit -> detail' : 'Open queue ->', destId, 'preview-link-btn', navigateToPage));
        }
      }
      return wrap;
    }

    case 'records': {
      wrap.appendChild(makeSampleTable(block.columns?.length ? block.columns : ['id', 'text', 'state']));
      if (block.detailPage) {
        wrap.appendChild(makeJumpBtn('Open sample detail ->', block.detailPage, 'preview-row-link', navigateToPage));
      }
      return wrap;
    }

    case 'operations-overview': {
      if (block.eyebrow) {
        const eb = document.createElement('p');
        eb.className = 'preview-eyebrow';
        eb.textContent = block.eyebrow;
        wrap.appendChild(eb);
      }
      if (block.body) {
        const body = document.createElement('p');
        body.className = 'preview-copy';
        body.textContent = block.body;
        wrap.appendChild(body);
      }
      const grid = document.createElement('div');
      grid.className = 'preview-kpi-grid';
      const curSymbols = { USD: '$', EUR: 'EUR ', GBP: 'GBP ' };
      (block.metrics ?? []).forEach((m, idx) => {
        const card = document.createElement(m.page ? 'button' : 'div');
        card.className = 'preview-kpi-card' + (m.page ? ' is-clickable' : '');
        if (m.page) {
          card.type = 'button';
          card.addEventListener('click', event => { event.stopPropagation(); navigateToPage(m.page); });
        }
        const val = document.createElement('strong');
        val.textContent = m.currency ? (curSymbols[m.currency] || '') + ((idx + 1) * 4250).toLocaleString('en-US')
          : m.sum ? String((idx + 2) * 140)
          : String((idx + 1) * 6);
        const lbl = document.createElement('span');
        lbl.textContent = m.label + (m.page ? ' ->' : '');
        card.append(val, lbl);
        grid.appendChild(card);
      });
      wrap.appendChild(grid);
      if (block.links?.length) {
        const bar = document.createElement('div');
        bar.className = 'preview-toolbar';
        for (const lnk of block.links) {
          bar.appendChild(makeJumpBtn((lnk.label || lnk.page) + ' ->', lnk.page, 'preview-link-btn', navigateToPage));
        }
        wrap.appendChild(bar);
      }
      return wrap;
    }

    case 'kanban-board': {
      const wf = workflows.find(w => w.id === block.source);
      const q = document.createElement('div');
      q.className = 'preview-queue';
      for (const st of (wf?.states ?? []).slice(0, 3)) {
        const row = document.createElement('div');
        row.className = 'preview-queue-row';
        const left = document.createElement('strong');
        left.textContent = st.label;
        const pill = document.createElement('span');
        pill.className = 'preview-pill';
        pill.textContent = 'Lane';
        row.append(left, pill);
        q.appendChild(row);
      }
      wrap.appendChild(q);
      return wrap;
    }

    case 'schedule-view': {
      wrap.appendChild(makeSampleTable([block.titleField, block.dateField, ...(block.resourceField ? [block.resourceField] : [])]));
      return wrap;
    }

    case 'calendar-view': {
      wrap.appendChild(makeSampleTable([block.titleField, block.dateField, ...(block.startField ? [block.startField] : []), ...(block.locationField ? [block.locationField] : [])]));
      return wrap;
    }

    case 'tree-view': {
      const tree = document.createElement('div');
      tree.className = 'preview-queue';
      for (const lbl of ['Group A', 'Group B']) {
        const row = document.createElement('div');
        row.className = 'preview-queue-row';
        const left = document.createElement('strong');
        left.textContent = lbl + ' (' + block.groupBy + ')';
        const pill = document.createElement('span');
        pill.className = 'preview-pill';
        pill.textContent = block.labelField;
        row.append(left, pill);
        tree.appendChild(row);
      }
      wrap.appendChild(tree);
      return wrap;
    }

    case 'command-palette': {
      const bar = document.createElement('div');
      bar.className = 'preview-toolbar';
      const search = document.createElement('div');
      search.className = 'preview-search';
      search.textContent = block.triggerLabel || 'Quick jump (Cmd+K)';
      bar.appendChild(search);
      wrap.appendChild(bar);
      return wrap;
    }

    case 'timeline-view': {
      const t = document.createElement('div');
      t.className = 'preview-queue';
      for (const label of ['Latest update', 'Prior milestone']) {
        const row = document.createElement('div');
        row.className = 'preview-queue-row';
        const left = document.createElement('strong');
        left.textContent = label;
        const pill = document.createElement('span');
        pill.className = 'preview-pill';
        pill.textContent = block.source ? 'Workflow' : 'Entity';
        row.append(left, pill);
        t.appendChild(row);
      }
      wrap.appendChild(t);
      return wrap;
    }

    case 'chart-panel': {
      const wf = block.source ? workflows.find(w => w.id === block.source) : null;
      const labels = (wf?.states ?? []).map(s => s.label);
      const safeLabels = labels.length ? labels : ['Group A', 'Group B', 'Group C'];
      wrap.appendChild(renderSvgChart(block.kind === 'pie' ? 'donut' : (block.kind || 'bar'), safeLabels, safeLabels.map((_, idx) => 8 - (idx % 4) * 2)));
      return wrap;
    }

    case 'deck-panel': {
      const grid = document.createElement('div');
      grid.className = 'preview-dashboard-grid';
      for (const w of (block.widgets ?? []).slice(0, 4)) {
        const card = document.createElement('div');
        card.className = 'preview-widget';
        const h4 = document.createElement('h4');
        h4.textContent = w.title || w.id;
        card.appendChild(h4);
        const wf = w.source ? workflows.find(item => item.id === w.source) : null;
        if (w.type === 'chart') {
          const labels = (wf?.states ?? []).map(s => s.label);
          const safeLabels = labels.length ? labels : ['Group A', 'Group B'];
          card.appendChild(renderSvgChart(w.kind === 'pie' ? 'donut' : (w.kind || 'bar'), safeLabels, safeLabels.map((_, i) => 6 - i)));
        } else {
          card.appendChild(makeSampleTable(['label', 'value']));
        }
        grid.appendChild(card);
      }
      wrap.appendChild(grid);
      return wrap;
    }

    case 'query-builder': {
      const bar = document.createElement('div');
      bar.className = 'preview-toolbar';
      const search = document.createElement('div');
      search.className = 'preview-search';
      search.textContent = 'Visual query rules...';
      bar.appendChild(search);
      wrap.appendChild(bar);
      wrap.appendChild(makeSampleTable(block.columns?.length ? block.columns : ['text', 'state']));
      return wrap;
    }

    case 'data-ingest': {
      const pill = document.createElement('span');
      pill.className = 'preview-pill';
      pill.textContent = 'CSV / XLSX import -> ' + block.entity;
      wrap.appendChild(pill);
      return wrap;
    }

    case 'chart': {
      const wf = workflows.find(w => w.id === block.data);
      const labels = (wf?.states ?? []).map(s => s.label);
      const vals = labels.map((_, idx) => 8 - (idx % 4) * 2);
      wrap.appendChild(renderSvgChart(block.kind || 'bar', labels, vals));
      return wrap;
    }

    case 'table': {
      const cols = (block.columns ?? []).map(c => c.key);
      const map = new Map((block.columns ?? []).map(c => [c.key, { label: c.label, type: 'text' }]));
      wrap.appendChild(makeSampleTable(cols.length ? cols : ['text', 'state'], map));
      return wrap;
    }

    case 'dashboard': {
      const grid = document.createElement('div');
      grid.className = 'preview-dashboard-grid';
      for (const w of (block.widgets ?? []).slice(0, 4)) {
        const card = document.createElement('div');
        card.className = 'preview-widget';
        const h4 = document.createElement('h4');
        h4.textContent = w.title || w.id;
        card.appendChild(h4);
        const ds = (block.datasets ?? []).find(d => d.id === w.dataset);
        const wf = workflows.find(item => item.id === ds?.workflow);
        if (w.type === 'chart') {
          const labels = (wf?.states ?? []).map(s => s.label);
          card.appendChild(renderSvgChart(w.kind || 'bar', labels, labels.map((_, i) => 6 - i)));
        } else {
          card.appendChild(makeSampleTable(['text', 'state']));
        }
        grid.appendChild(card);
      }
      wrap.appendChild(grid);
      return wrap;
    }

    case 'connector-table': {
      wrap.appendChild(makeSampleTable(block.columns?.length ? block.columns : ['item', 'status']));
      return wrap;
    }

    default:
      return null;
  }
}

export function applyCanvasTheme() {
  const preset = THEME_PRESETS[state.themePreset] || THEME_PRESETS.default;
  const dark = state.themeMode === 'dark' || Boolean(preset.dark);
  const activeTokens = (state.themeMode === 'dark' && !preset.dark) ? THEME_PRESETS.midnight : preset;
  const deviceClass = state.deviceMode === 'phone' ? 'is-phone ' : state.deviceMode === 'tablet' ? 'is-tablet ' : '';
  canvasFrameEl.className = 'canvas-frame ' + deviceClass + (dark ? 'is-dark' : 'is-light');
  canvasFrameEl.style.setProperty('--sin-canvas', activeTokens.canvas);
  canvasFrameEl.style.setProperty('--sin-surface', activeTokens.surface);
  canvasFrameEl.style.setProperty('--sin-text', activeTokens.text);
  canvasFrameEl.style.setProperty('--sin-muted', activeTokens.muted);
  canvasFrameEl.style.setProperty('--sin-border', activeTokens.border);
  canvasFrameEl.style.setProperty('--sin-input-border', activeTokens.inputBorder);
  canvasFrameEl.style.setProperty('--sin-accent', activeTokens.accent);
  canvasFrameEl.style.setProperty('--sin-accent-surface', activeTokens.accentSurface);
  canvasFrameEl.style.setProperty('--sin-accent-text', activeTokens.accentText);
  canvasFrameEl.style.background = activeTokens.canvas;
  canvasFrameEl.style.color = activeTokens.text;
  canvasFrameEl.style.fontFamily = preset.font;
}
