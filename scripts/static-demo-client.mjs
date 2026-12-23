const STORAGE_KEY = 'sintheto-demo-sandbox:v1';

function readStore() {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(store) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

function hasAnySandboxChanges(store) {
  return Object.values(store).some(pageState =>
    pageState && ((pageState.created?.length ?? 0) > 0 ||
      Object.keys(pageState.overrides ?? {}).length > 0 ||
      (pageState.entities?.length ?? 0) > 0)
  );
}

function pageStoreKey() {
  return window.location.pathname.replace(/\/index\.html$/, '/');
}

function getPageState() {
  const store = readStore();
  const key = pageStoreKey();
  const current = store[key] ?? { created: [], overrides: {}, entities: [] };
  return { store, key, current };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showConfirmation(container, message) {
  if (!container) return;
  const existing = container.querySelector(':scope > .workflow-confirmation[data-sandbox="1"]');
  if (existing) existing.remove();
  const banner = el('p', 'workflow-confirmation', message);
  banner.setAttribute('role', 'status');
  banner.setAttribute('data-sandbox', '1');
  container.prepend(banner);
}

function showNotice(hasChanges) {
  let notice = document.getElementById('sin-static-notice');
  if (!notice) {
    notice = el('div');
    notice.id = 'sin-static-notice';
    notice.setAttribute('role', 'status');
    notice.style.cssText = 'position:fixed;bottom:1rem;left:1rem;z-index:99;max-width:min(24rem,calc(100vw - 2rem));padding:.85rem 1rem;border:1px solid var(--sin-border,#d8cfea);border-radius:.75rem;background:var(--sin-surface,#ffffff);color:var(--sin-text,#211b34);box-shadow:0 12px 28px -8px rgba(15,23,42,.28);font:600 .84rem/1.45 system-ui,-apple-system,sans-serif';
    document.body.append(notice);
  }
  notice.replaceChildren();

  const text = el('div', '', hasChanges
    ? 'Browser sandbox active (saved in this tab session). Run the full server locally:'
    : 'Interactive browser sandbox. Run the full persistent server locally:');
  const code = el('code', '', 'npx @pallattu/sintheto showcase');
  code.style.cssText = 'display:inline-block;margin-top:.35rem;padding:.2rem .45rem;border-radius:.35rem;background:var(--sin-accent-surface,#f1ebfc);color:var(--sin-accent-text,#412594);font-family:ui-monospace,monospace;font-size:.8rem';

  const actions = el('div');
  actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:.45rem;margin-top:.6rem';

  if (hasChanges) {
    const resetBtn = el('button', '', 'Reset demo session');
    resetBtn.type = 'button';
    resetBtn.style.cssText = 'padding:.3rem .65rem;border:1px solid var(--sin-accent,#412594);border-radius:.45rem;background:var(--sin-accent-surface,#fcfbfe);color:var(--sin-accent-text,#412594);font:600 .78rem system-ui,sans-serif;cursor:pointer';
    resetBtn.addEventListener('click', () => {
      try { window.sessionStorage.removeItem(STORAGE_KEY); } catch {}
      window.location.reload();
    });
    actions.append(resetBtn);
  }

  const closeBtn = el('button', '', 'Dismiss');
  closeBtn.type = 'button';
  closeBtn.style.cssText = 'padding:.3rem .65rem;border:1px solid var(--sin-border,#d8cfea);border-radius:.45rem;background:var(--sin-canvas,#fcfbfe);color:var(--sin-text,#412594);font:600 .78rem system-ui,sans-serif;cursor:pointer';
  closeBtn.addEventListener('click', () => notice.remove());
  actions.append(closeBtn);

  notice.append(text, code, actions);
}

function showFormError(form, message) {
  const prev = form.querySelector('.workflow-form-error[data-sandbox="1"]');
  if (prev) prev.remove();
  const err = el('p', 'workflow-form-error', message);
  err.setAttribute('role', 'alert');
  err.setAttribute('data-sandbox', '1');
  form.prepend(err);
}

function clearFormError(form) {
  const prev = form.querySelector('.workflow-form-error[data-sandbox="1"]');
  if (prev) prev.remove();
}

function inferInitialState(form, fields) {
  const amountRaw = fields.find(f => f.name === 'amount')?.raw;
  if (amountRaw !== undefined) {
    const amount = Number(amountRaw);
    const bodyText = (form.closest('section')?.textContent ?? '') + ' ' + document.title;
    if (bodyText.includes('2,500')) return amount >= 2500 ? 'Director review' : 'Standard review';
    if (bodyText.includes('5,000')) return amount >= 5000 ? 'Escalated review' : 'Standard review';
    if (bodyText.includes('500')) return amount >= 500 ? 'Manager review' : 'Submitted';
  }
  const riskRaw = fields.find(f => f.name === 'risk-score')?.raw;
  if (riskRaw !== undefined) {
    return Number(riskRaw) >= 7 ? 'CAB review' : 'Ready to deploy';
  }
  const firstFilterOpt = form.closest('section')?.querySelector('.workflow-filters select[name$=".state"] option:not([value=""]):not([value="*"])');
  return firstFilterOpt ? firstFilterOpt.textContent.trim() : 'Submitted';
}

function collectFormFields(form) {
  const fields = [];
  for (const control of form.elements) {
    if (!(control instanceof HTMLElement) || !('name' in control) || !control.name) continue;
    if (control.type === 'hidden' || control.type === 'submit' || control.type === 'button') continue;
    let labelText = control.closest('label')?.childNodes[0]?.textContent?.trim() ?? control.name;
    labelText = labelText.replace(/\s*\*$/, '');
    let displayValue = '';
    let raw = '';
    if (control instanceof HTMLSelectElement) {
      raw = control.value;
      displayValue = control.selectedOptions[0]?.textContent?.trim() ?? raw;
    } else if (control instanceof HTMLInputElement && control.type === 'checkbox') {
      raw = control.checked ? 'true' : 'false';
      displayValue = control.checked ? 'Yes' : 'No';
    } else if ('value' in control) {
      raw = String(control.value).trim();
      displayValue = raw;
    }
    if (!raw) continue;
    fields.push({ name: control.name, label: labelText, raw, value: displayValue });
  }
  return fields;
}

function createSandboxWorkflowItem(entry) {
  const li = el('li');
  li.setAttribute('data-sandbox-id', entry.id);

  const heading = el('div', 'workflow-record-heading');
  const titleWrap = el('strong', '', entry.title);
  const stateSpan = el('span', 'record-state', entry.stateLabel);
  heading.append(titleWrap, stateSpan);
  li.append(heading);

  const details = entry.fields.filter(f => f.name !== 'text');
  if (details.length) {
    const dl = el('dl', 'workflow-values');
    for (const item of details) {
      const wrap = el('div');
      wrap.append(el('dt', '', item.label), el('dd', '', item.value));
      dl.append(wrap);
    }
    li.append(dl);
  }
  li.append(el('p', 'workflow-run', 'Sandbox entry · stored in browser session'));
  return li;
}

function inferTargetStateLabel(form, submitter) {
  if (submitter instanceof HTMLButtonElement && submitter.name === 'next') {
    return submitter.textContent.trim();
  }
  const decisionId = form.querySelector('input[name="decision"]')?.value ?? '';
  const buttonText = submitter?.textContent?.trim() ?? form.querySelector('button[type="submit"]')?.textContent?.trim() ?? 'Updated';
  const section = form.closest('section');
  const stateOptions = [...(section?.querySelectorAll('.workflow-filters select[name$=".state"] option') ?? [])]
    .filter(opt => opt.value && opt.value !== '*')
    .map(opt => ({ id: opt.value.toLowerCase(), label: opt.textContent.trim() }));
  if (stateOptions.length) {
    const haystack = (decisionId + ' ' + buttonText).toLowerCase();
    const match = stateOptions.find(opt => {
      const stem = opt.id.replace(/-(?:review|unit|order|incident)$/, '');
      return haystack.includes(opt.id) || (stem.length >= 4 && haystack.includes(stem));
    });
    if (match) return match.label;
  }
  return buttonText;
}

function applyRowOverride(rowEl, override) {
  if (!rowEl || !override) return;
  if (override.stateLabel) {
    const badge = rowEl.querySelector('.record-state');
    if (badge) badge.textContent = override.stateLabel;
  }
  if (override.assigneeLabel) {
    const dts = rowEl.querySelectorAll('.workflow-values dt');
    for (const dt of dts) {
      if (/assignee|commander|owner|technician/i.test(dt.textContent)) {
        const dd = dt.parentElement?.querySelector('dd');
        if (dd) dd.textContent = override.assigneeLabel;
      }
    }
  }
}

function applyWorkflowFiltering(form, syncUrl = false) {
  const section = form.closest('section');
  const list = section?.querySelector('.workflow-rows');
  if (!list) return;

  const qInput = form.querySelector('input[name$=".q"]');
  const stateSelect = form.querySelector('select[name$=".state"]');
  const deadlineSelect = form.querySelector('select[name$=".deadline"]');

  const queryTerm = (qInput?.value ?? '').trim().toLowerCase();
  const stateValue = stateSelect?.value ?? '';
  const selectedStateLabel = stateValue && stateValue !== '*'
    ? (stateSelect.selectedOptions[0]?.textContent?.trim().toLowerCase() ?? '')
    : '';
  const deadlineValue = deadlineSelect?.value ?? '';

  let visibleCount = 0;
  for (const li of list.children) {
    if (!(li instanceof HTMLElement)) continue;
    const text = (li.textContent ?? '').toLowerCase();
    const rowState = (li.querySelector('.record-state')?.textContent ?? '').trim().toLowerCase();

    const matchesQuery = !queryTerm || text.includes(queryTerm);
    const matchesState = !selectedStateLabel || rowState === selectedStateLabel;
    let matchesDeadline = true;
    if (deadlineValue === 'overdue') {
      matchesDeadline = Boolean(li.querySelector('.workflow-deadline-tag[data-tone="warning"], .workflow-deadline-tag[data-tone="danger"]'));
    } else if (deadlineValue === 'escalation') {
      matchesDeadline = Boolean(li.querySelector('.workflow-deadline-tag[data-tone="danger"]'));
    }

    const show = matchesQuery && matchesState && matchesDeadline;
    li.hidden = !show;
    if (show) visibleCount++;
  }

  const counter = section.querySelector('.workflow-result-count');
  if (counter) {
    counter.textContent = visibleCount + (visibleCount === 1 ? ' matching request' : ' matching requests');
  }

  if (syncUrl) {
    const params = new URLSearchParams(window.location.search);
    for (const control of form.elements) {
      if (!(control instanceof HTMLElement) || !('name' in control) || !control.name) continue;
      if (control.type === 'submit' || control.type === 'button') continue;
      const val = 'value' in control ? String(control.value).trim() : '';
      if (val) params.set(control.name, val);
      else params.delete(control.name);
    }
    const nextUrl = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
    window.history.replaceState(null, '', nextUrl);
  }
}

function applyEntityFiltering(form, syncUrl = false) {
  const section = form.closest('section');
  if (!section) return;
  const tableRows = [...section.querySelectorAll('.entity-table tbody tr')];
  const cardItems = [...section.querySelectorAll('.entity-mobile-cards > li')];
  const headers = [...section.querySelectorAll('.entity-table thead th')].map(th => th.textContent.trim().toLowerCase());

  const qInput = form.querySelector('input[name$=".q"]');
  const queryTerm = (qInput?.value ?? '').trim().toLowerCase();
  const selects = [...form.querySelectorAll('select')];

  let visibleCount = 0;
  tableRows.forEach((tr, index) => {
    const text = (tr.textContent ?? '').toLowerCase();
    const cells = [...tr.querySelectorAll('td')];
    let show = !queryTerm || text.includes(queryTerm);

    for (const select of selects) {
      const val = select.value;
      if (!val) continue;
      const selectedLabel = select.selectedOptions[0]?.textContent?.trim().toLowerCase() ?? '';
      if (select.name.endsWith('.availability')) {
        const lastText = (cells[cells.length - 1]?.textContent ?? '').trim().toLowerCase();
        if (val === 'held' && !/hold|active/i.test(lastText)) show = false;
        if (val === 'ready' && /hold|active/i.test(lastText)) show = false;
      } else if (select.name.includes('.filter-')) {
        const fieldSlug = select.name.split('.filter-')[1]?.toLowerCase() ?? '';
        const colIdx = headers.findIndex(h => h.includes(fieldSlug.replace(/-/g, ' ')));
        if (colIdx >= 0 && cells[colIdx]) {
          const cellVal = cells[colIdx].textContent.trim().toLowerCase();
          if (val === '__unassigned') {
            if (cellVal && cellVal !== 'unassigned' && cellVal !== '—' && cellVal !== '-') show = false;
          } else if (selectedLabel && cellVal !== selectedLabel) {
            show = false;
          }
        } else if (val !== '__unassigned' && selectedLabel && !text.includes(selectedLabel)) {
          show = false;
        }
      }
    }

    tr.hidden = !show;
    if (cardItems[index]) cardItems[index].hidden = !show;
    if (show) visibleCount++;
  });

  for (const p of section.querySelectorAll(':scope > p')) {
    if (/^\d+\s+matching\s+record/i.test(p.textContent.trim())) {
      p.textContent = visibleCount + (visibleCount === 1 ? ' matching record' : ' matching records');
      break;
    }
  }

  if (syncUrl) {
    const params = new URLSearchParams(window.location.search);
    for (const control of form.elements) {
      if (!(control instanceof HTMLElement) || !('name' in control) || !control.name) continue;
      if (control.type === 'submit' || control.type === 'button') continue;
      const val = 'value' in control ? String(control.value).trim() : '';
      if (val) params.set(control.name, val);
      else params.delete(control.name);
    }
    const nextUrl = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
    window.history.replaceState(null, '', nextUrl);
  }
}

function hydrateFromStorage() {
  const { store, current } = getPageState();
  for (const entry of current.created ?? []) {
    const list = document.querySelector('.workflow-rows');
    if (list && !list.querySelector('[data-sandbox-id="' + entry.id + '"]')) {
      list.prepend(createSandboxWorkflowItem(entry));
    }
  }
  for (const [id, override] of Object.entries(current.overrides ?? {})) {
    const target = document.querySelector('.workflow-rows > li[id="' + id + '"]') ??
      document.querySelector('[data-sandbox-id="' + id + '"]');
    applyRowOverride(target, override);
  }
  for (const item of current.entities ?? []) {
    const tbody = document.querySelector('.entity-table tbody');
    if (tbody && !tbody.querySelector('[data-sandbox-id="' + item.id + '"]')) {
      const tr = el('tr');
      tr.setAttribute('data-sandbox-id', item.id);
      const colCount = tbody.closest('table')?.querySelectorAll('thead th').length ?? item.cells.length;
      for (let i = 0; i < colCount; i++) {
        tr.append(el('td', '', item.cells[i] ?? '—'));
      }
      tbody.prepend(tr);
    }
  }

  const params = new URLSearchParams(window.location.search);
  for (const form of document.querySelectorAll('.workflow-filters')) {
    let changed = false;
    for (const control of form.elements) {
      if ('name' in control && control.name && params.has(control.name)) {
        control.value = params.get(control.name) ?? '';
        changed = true;
      }
    }
    if (changed) applyWorkflowFiltering(form, false);
  }
  for (const form of document.querySelectorAll('.entity-controls')) {
    let changed = false;
    for (const control of form.elements) {
      if ('name' in control && control.name && params.has(control.name)) {
        control.value = params.get(control.name) ?? '';
        changed = true;
      }
    }
    if (changed) applyEntityFiltering(form, false);
  }

  if (hasAnySandboxChanges(store)) {
    showNotice(true);
  }
}

document.addEventListener('submit', event => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;

  if (form.method.toLowerCase() === 'get') {
    if (form.classList.contains('workflow-filters')) {
      event.preventDefault();
      applyWorkflowFiltering(form, true);
    } else if (form.classList.contains('entity-controls')) {
      event.preventDefault();
      applyEntityFiltering(form, true);
    }
    return;
  }

  if (form.method.toLowerCase() !== 'post') return;
  event.preventDefault();
  clearFormError(form);

  if (!form.reportValidity()) return;

  const confirmBox = form.querySelector('input[type="checkbox"][name="approved"]');
  if (confirmBox && !confirmBox.checked) {
    showFormError(form, 'Confirm the approval checkbox before continuing.');
    confirmBox.focus();
    return;
  }

  const reasonInput = form.querySelector('textarea[name="decisionReason"]');
  if (reasonInput && reasonInput.hasAttribute('required') && !reasonInput.value.trim()) {
    showFormError(form, 'Enter a decision reason before saving.');
    reasonInput.focus();
    return;
  }

  const { store, key, current } = getPageState();
  const fields = collectFormFields(form);

  if (form.classList.contains('workflow-entry')) {
    const title = fields.find(f => f.name === 'text')?.value ?? 'New sandbox item';
    const stateLabel = inferInitialState(form, fields);
    const entry = { id: 'sb-' + Date.now(), title, stateLabel, fields };
    current.created = [entry, ...(current.created ?? [])];
    store[key] = current;
    writeStore(store);

    const section = form.closest('section');
    const list = section?.querySelector('.workflow-rows');
    if (list) {
      list.prepend(createSandboxWorkflowItem(entry));
    }
    form.reset();
    showConfirmation(section ?? form.parentElement, 'Submitted "' + title + '" (' + stateLabel + ') in browser sandbox.');
    showNotice(true);
    return;
  }

  const rowItem = form.closest('.workflow-rows > li');
  if (rowItem) {
    const rowId = rowItem.id || rowItem.getAttribute('data-sandbox-id') || ('row-' + Date.now());
    const override = { ...(current.overrides?.[rowId] ?? {}) };
    const assigneeSelect = form.querySelector('select[name="_sintheto_assignee"], select[name="assignee"]');
    let message = 'Updated in browser sandbox.';

    if (assigneeSelect) {
      const label = assigneeSelect.selectedOptions[0]?.textContent?.trim() ?? '';
      if (label) {
        override.assigneeLabel = label;
        message = 'Assigned to ' + label + ' in browser sandbox.';
      }
    } else {
      const label = inferTargetStateLabel(form, event.submitter);
      override.stateLabel = label;
      message = 'Updated status to "' + label + '" in browser sandbox.';
    }

    current.overrides = { ...(current.overrides ?? {}), [rowId]: override };
    store[key] = current;
    writeStore(store);
    applyRowOverride(rowItem, override);
    const openDetails = rowItem.querySelector('details[open]');
    if (openDetails) openDetails.removeAttribute('open');
    showConfirmation(rowItem.closest('section') ?? rowItem, message);
    showNotice(true);
    return;
  }

  if (form.classList.contains('entity-entry') || form.closest('.entity-detail')) {
    const cells = fields.map(f => f.value);
    const item = { id: 'sb-ent-' + Date.now(), cells };
    current.entities = [item, ...(current.entities ?? [])];
    store[key] = current;
    writeStore(store);

    const section = form.closest('section');
    const tbody = document.querySelector('.entity-table tbody');
    if (tbody) {
      const tr = el('tr');
      tr.setAttribute('data-sandbox-id', item.id);
      const colCount = tbody.closest('table')?.querySelectorAll('thead th').length ?? cells.length;
      for (let i = 0; i < colCount; i++) tr.append(el('td', '', cells[i] ?? '—'));
      tbody.prepend(tr);
    }
    form.reset();
    showConfirmation(section ?? form.parentElement, 'Saved record in browser sandbox.');
    showNotice(true);
    return;
  }

  showNotice(hasAnySandboxChanges(store));
});

document.addEventListener('click', event => {
  const link = event.target instanceof Element ? event.target.closest('a') : null;
  if (!link) return;
  const filterForm = link.closest('.workflow-filters, .entity-controls');
  if (!filterForm) return;
  event.preventDefault();
  for (const control of filterForm.elements) {
    if (control instanceof HTMLInputElement && control.type === 'search') control.value = '';
    if (control instanceof HTMLSelectElement) control.selectedIndex = 0;
  }
  if (filterForm.classList.contains('workflow-filters')) applyWorkflowFiltering(filterForm, true);
  else applyEntityFiltering(filterForm, true);
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', hydrateFromStorage);
} else {
  hydrateFromStorage();
}
