export function makeFieldRow(labelText, inputEl) {
  const wrap = document.createElement('div');
  wrap.className = 'field-row';
  const label = document.createElement('label');
  label.textContent = labelText;
  label.htmlFor = inputEl.id;
  wrap.append(label, inputEl);
  return wrap;
}

let inspCounter = 0;
const nextId = prefix => prefix + '-' + (++inspCounter);

export function makeTextInputRow(labelText, value, onCommit, { multiline = false, type = 'text', min, max } = {}) {
  const el = document.createElement(multiline ? 'textarea' : 'input');
  el.id = nextId('insp');
  if (!multiline) el.type = type;
  if (min !== undefined) el.min = String(min);
  if (max !== undefined) el.max = String(max);
  el.value = value ?? '';
  el.addEventListener('change', () => onCommit(el.value));
  return makeFieldRow(labelText, el);
}

export function makeSelectRow(labelText, choices, current, onCommit) {
  const sel = document.createElement('select');
  sel.id = nextId('insp');
  for (const choice of choices) {
    const [val, textLabel] = Array.isArray(choice) ? choice : [choice, choice];
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = textLabel;
    if (String(current ?? '') === String(val)) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.addEventListener('change', () => onCommit(sel.value));
  return makeFieldRow(labelText, sel);
}

export function makeCheckRow(labelText, checked, onCommit) {
  const label = document.createElement('label');
  label.className = 'check-row';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = Boolean(checked);
  box.addEventListener('change', () => onCommit(box.checked));
  const span = document.createElement('span');
  span.textContent = labelText;
  label.append(box, span);
  return label;
}

export function makeCheckGridRow(labelText, options, selectedValues, onCommit, { minSelected = 0 } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'field-row';
  const heading = document.createElement('label');
  heading.textContent = labelText;
  const grid = document.createElement('div');
  grid.className = 'check-grid';
  const selected = new Set(selectedValues ?? []);

  for (const item of options) {
    const [val, itemLabel] = Array.isArray(item) ? item : [item.id, item.label || item.id];
    const row = document.createElement('label');
    row.className = 'check-row';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = selected.has(val);
    box.addEventListener('change', () => {
      const next = new Set(selected);
      if (box.checked) next.add(val);
      else if (next.size > minSelected) next.delete(val);
      else {
        box.checked = true;
        return;
      }
      onCommit(options.map(o => (Array.isArray(o) ? o[0] : o.id)).filter(id => next.has(id)));
    });
    const textSpan = document.createElement('span');
    textSpan.textContent = itemLabel;
    row.append(box, textSpan);
    grid.appendChild(row);
  }
  wrap.append(heading, grid);
  return wrap;
}

export function makeDivider() {
  const hr = document.createElement('hr');
  hr.className = 'inspector-divider';
  return hr;
}

export function makeSectionHead(title, actionLabel, onAction) {
  const row = document.createElement('div');
  row.className = 'inspector-section-head';
  const span = document.createElement('span');
  span.textContent = title;
  row.appendChild(span);
  if (actionLabel && onAction) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm';
    btn.textContent = actionLabel;
    btn.addEventListener('click', onAction);
    row.appendChild(btn);
  }
  return row;
}

export function appendEntityListFields(card, target, fields, { allowEditable = true } = {}) {
  const scalarFields = fields.filter(f => f.type !== 'reference');
  card.appendChild(makeTextInputRow('Heading', target.heading || '', val => {
    const next = val.trim();
    if (next) commitMutation(() => { target.heading = next; });
  }));
  card.appendChild(makeTextInputRow('Description', target.description || '', val => {
    const next = val.trim();
    commitMutation(() => {
      if (next) target.description = next;
      else delete target.description;
    });
  }));
  card.appendChild(makeCheckGridRow('Visible columns', fields, target.columns || [], next => {
    commitMutation(() => { target.columns = next; });
  }, { minSelected: 1 }));
  card.appendChild(makeCheckGridRow('Search fields', scalarFields, target.search || [], next => {
    commitMutation(() => {
      if (next.length) target.search = next;
      else delete target.search;
    });
  }));
  card.appendChild(makeCheckGridRow('Filter fields', fields, target.filters || [], next => {
    commitMutation(() => {
      if (next.length) target.filters = next;
      else delete target.filters;
    });
  }));
  card.appendChild(makeCheckGridRow('Sortable fields', scalarFields, target.sort || [], next => {
    commitMutation(() => {
      if (next.length) target.sort = next;
      else delete target.sort;
    });
  }));
  card.appendChild(makeTextInputRow('Page size (1 to 100)', String(target.pageSize ?? 20), val => {
    const num = Number.parseInt(val, 10);
    if (!Number.isInteger(num) || num < 1 || num > 100) return;
    commitMutation(() => { target.pageSize = num; });
  }, { type: 'number', min: 1, max: 100 }));
  card.appendChild(makeCheckRow('Compact secondary filters', Boolean(target.compactFilters), checked => {
    commitMutation(() => {
      if (checked) target.compactFilters = true;
      else delete target.compactFilters;
    });
  }));
  if (allowEditable) {
    card.appendChild(makeSelectRow('Presentation', [['', 'Default table'], ['adaptive', 'Adaptive cards on phone']], target.presentation || '', val => {
      commitMutation(() => {
        if (val) target.presentation = val;
        else delete target.presentation;
      });
    }));
    card.appendChild(makeCheckRow('Allow inline editing', Boolean(target.editable), checked => {
      commitMutation(() => {
        if (checked) target.editable = true;
        else {
          delete target.editable;
          delete target.lifecycle;
        }
      });
    }));
    card.appendChild(makeCheckRow('Enable archive/restore lifecycle', Boolean(target.lifecycle), checked => {
      commitMutation(() => {
        if (checked) {
          target.editable = true;
          target.lifecycle = true;
        } else {
          delete target.lifecycle;
        }
      });
    }));
    card.appendChild(makeCheckRow('Enable CSV import/export', Boolean(target.portability), checked => {
      commitMutation(() => {
        if (checked) target.portability = true;
        else delete target.portability;
      });
    }));
  }
}

export function renderInspector() {
  inspectorEl.textContent = '';
  const selectedBlock = getBlockByPath(state.selectedPath);
  const entities = blueprint.entities ?? [];
  const workflows = collectWorkflows(blueprint).map(entry => entry.block);
  const pages = getPages(blueprint);
  const regularPages = pages.filter(p => !p.recordSource);

  if (!selectedBlock) {
    const card = document.createElement('section');
    card.className = 'inspector-card';
    const h2 = document.createElement('h2');
    h2.textContent = 'App settings';

    const activePage = getActivePage();
    const hint = document.createElement('p');
    hint.className = 'inspector-note';
    hint.textContent = 'Click any component on the canvas to configure it, or drag new components from the left palette.';

    card.append(
      h2,
      makeTextInputRow('App ID slug', blueprint.id || '', val => {
        const nextId = val.trim();
        if (nextId) commitMutation(() => { blueprint.id = nextId; });
      }),
      makeTextInputRow('App title', blueprint.title || '', val => {
        const nextTitle = val.trim();
        if (nextTitle) commitMutation(() => { blueprint.title = nextTitle; });
      }),
      makeTextInputRow('Active page title', activePage.title || '', val => {
        const nextPageTitle = val.trim();
        if (!nextPageTitle) return;
        commitMutation(() => {
          if (Array.isArray(blueprint.pages)) activePage.title = nextPageTitle;
          else blueprint.title = nextPageTitle;
        });
      }),
      makeSelectRow('Presentation layout', [
        ['', 'Standard'],
        ['workspace', 'Operations workspace'],
        ['editorial', 'Editorial site'],
        ['portal', 'Command portal'],
        ['board', 'Kanban board'],
        ['console', 'Triage console'],
        ['command', 'Command center']
      ], blueprint.presentation || '', val => {
        commitMutation(() => {
          if (val) blueprint.presentation = val;
          else delete blueprint.presentation;
        });
      })
    );
    renderPageSettingsExtras(card, blueprint, activePage, pages, commitMutation, {
      clone,
      makeTextInputRow,
      setStatus,
      onRenamed: nextId => { state.activePageId = nextId; renderAll(); },
      renderInspector
    });
    card.appendChild(hint);
    inspectorEl.appendChild(card);
    return;
  }

  const card = document.createElement('section');
  card.className = 'inspector-card';
  const h2 = document.createElement('h2');
  h2.textContent = 'Component: ' + selectedBlock.type;
  card.appendChild(h2);

  switch (selectedBlock.type) {
    case 'text': {
      card.appendChild(makeTextInputRow('Heading', selectedBlock.heading, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.heading = next; });
      }));
      card.appendChild(makeTextInputRow('Body copy', selectedBlock.body, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.body = next; });
      }, { multiline: true }));
      renderTextLinksInspector(card, selectedBlock, regularPages, commitMutation, { makeDivider, makeSectionHead, makeTextInputRow, makeSelectRow });
      break;
    }

    case 'content-page': {
      card.appendChild(makeTextInputRow('Heading', selectedBlock.heading, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.heading = next; });
      }));
      card.appendChild(makeTextInputRow('Intro body', selectedBlock.body, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.body = next; });
      }, { multiline: true }));
      card.appendChild(makeDivider());
      const sections = selectedBlock.sections ?? [];
      card.appendChild(makeSectionHead('Article sections (' + sections.length + ')', '+ Add section', () => {
        commitMutation(() => {
          selectedBlock.sections ??= [];
          selectedBlock.sections.push({ heading: 'New section', body: 'Add details for readers.' });
        });
      }));
      const listWrap = document.createElement('div');
      listWrap.className = 'sub-list';
      sections.forEach((sec, idx) => {
        const box = document.createElement('div');
        box.className = 'sub-card';
        const head = makeSectionHead('Section ' + (idx + 1), 'Remove', () => {
          commitMutation(() => { selectedBlock.sections.splice(idx, 1); });
        });
        box.append(
          head,
          makeTextInputRow('Heading', sec.heading, val => {
            const next = val.trim();
            if (next) commitMutation(() => { sec.heading = next; });
          }),
          makeTextInputRow('Body', sec.body, val => {
            const next = val.trim();
            if (next) commitMutation(() => { sec.body = next; });
          }, { multiline: true })
        );
        listWrap.appendChild(box);
      });
      card.appendChild(listWrap);
      break;
    }

    case 'layout': {
      card.appendChild(makeTextInputRow('Heading', selectedBlock.heading || '', val => {
        const next = val.trim();
        commitMutation(() => {
          if (next) selectedBlock.heading = next;
          else delete selectedBlock.heading;
        });
      }));
      card.appendChild(makeSelectRow('Layout mode', ['regions', 'stack', 'section'], selectedBlock.mode, val => {
        commitMutation(() => { selectedBlock.mode = val; });
      }));
      card.appendChild(makeDivider());
      card.appendChild(makeSectionHead('Add nested block'));
      const quickBar = document.createElement('div');
      quickBar.className = 'toolbar-group';
      for (const [type, label] of [['text', '+ Text'], ['entity-form', '+ Form'], ['entity-list', '+ Table']]) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-sm';
        btn.textContent = label;
        btn.addEventListener('click', () => insertNewComponent(type, state.selectedPath));
        quickBar.appendChild(btn);
      }
      card.appendChild(quickBar);
      break;
    }

    case 'entity-form': case 'form': case 'pallattu-form': {
      card.appendChild(makeTextInputRow('Block ID slug', selectedBlock.id, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.id = next; });
      }));
      card.appendChild(makeTextInputRow('Heading', selectedBlock.heading, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.heading = next; });
      }));
      if (selectedBlock.type === 'form' || selectedBlock.type === 'pallattu-form') {
        card.appendChild(makeTextInputRow('Intro text', selectedBlock.intro || '', val => {
          const next = val.trim();
          commitMutation(() => {
            if (next) selectedBlock.intro = next;
            else delete selectedBlock.intro;
          });
        }, { multiline: true }));
      }
      if (entities.length) {
        card.appendChild(makeSelectRow('Target entity', entities.map(e => [e.id, e.label + ' (' + e.id + ')']), selectedBlock.entity, val => {
          commitMutation(() => { selectedBlock.entity = val; });
        }));
      }
      break;
    }

    case 'entity-list': {
      card.appendChild(makeTextInputRow('Block ID slug', selectedBlock.id, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.id = next; });
      }));
      if (entities.length) {
        card.appendChild(makeSelectRow('Entity', entities.map(e => [e.id, e.label + ' (' + e.id + ')']), selectedBlock.entity, val => {
          const targetEntity = entities.find(e => e.id === val);
          if (!targetEntity) return;
          const nextCols = targetEntity.fields.slice(0, 3).map(f => f.id);
          commitMutation(() => {
            selectedBlock.entity = val;
            selectedBlock.columns = nextCols.length ? nextCols : [targetEntity.fields[0].id];
            delete selectedBlock.search;
            delete selectedBlock.filters;
            delete selectedBlock.sort;
          });
        }));
      }
      const entity = entities.find(e => e.id === selectedBlock.entity);
      appendEntityListFields(card, selectedBlock, entity?.fields ?? [], { allowEditable: true });
      break;
    }

    case 'browse-detail': {
      card.appendChild(makeTextInputRow('Block ID slug', selectedBlock.id, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.id = next; });
      }));
      if (entities.length) {
        card.appendChild(makeSelectRow('Entity', entities.map(e => [e.id, e.label + ' (' + e.id + ')']), selectedBlock.entity, val => {
          const targetEntity = entities.find(e => e.id === val);
          if (!targetEntity) return;
          const nextCols = targetEntity.fields.slice(0, 3).map(f => f.id);
          commitMutation(() => {
            selectedBlock.entity = val;
            const activePage = getActivePage();
            activePage.selections ??= [];
            let sel = activePage.selections.find(s => s.id === selectedBlock.selection);
            if (sel) sel.entity = val;
            selectedBlock.list ??= {};
            selectedBlock.list.columns = nextCols.length ? nextCols : [targetEntity.fields[0].id];
            delete selectedBlock.list.search;
            delete selectedBlock.list.filters;
            delete selectedBlock.list.sort;
            if (selectedBlock.detail) delete selectedBlock.detail.fields;
          });
        }));
      }
      const entity = entities.find(e => e.id === selectedBlock.entity);
      const fields = entity?.fields ?? [];
      selectedBlock.list ??= {};
      card.appendChild(makeDivider());
      card.appendChild(makeSectionHead('List panel'));
      appendEntityListFields(card, selectedBlock.list, fields, { allowEditable: false });
      card.appendChild(makeDivider());
      card.appendChild(makeSectionHead('Detail panel'));
      selectedBlock.detail ??= { heading: 'Details' };
      card.appendChild(makeTextInputRow('Detail heading', selectedBlock.detail.heading, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.detail.heading = next; });
      }));
      card.appendChild(makeCheckGridRow('Detail fields (all if empty)', fields, selectedBlock.detail.fields || [], next => {
        commitMutation(() => {
          if (next.length && next.length < fields.length) selectedBlock.detail.fields = next;
          else delete selectedBlock.detail.fields;
        });
      }));
      break;
    }

    case 'workflow': {
      card.appendChild(makeTextInputRow('Workflow ID slug', selectedBlock.id, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.id = next; });
      }));
      card.appendChild(makeTextInputRow('Heading', selectedBlock.heading, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.heading = next; });
      }));
      card.appendChild(makeTextInputRow('Primary field label', selectedBlock.fieldLabel, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.fieldLabel = next; });
      }));
      card.appendChild(makeSelectRow('Initial state', (selectedBlock.states ?? []).map(s => [s.id, s.label + ' (' + s.id + ')']), selectedBlock.initial, val => {
        commitMutation(() => { selectedBlock.initial = val; });
      }));
      card.appendChild(makeTextInputRow('Queue page size (1 to 100)', selectedBlock.pageSize ? String(selectedBlock.pageSize) : '', val => {
        const trimmed = val.trim();
        if (!trimmed) {
          commitMutation(() => { delete selectedBlock.pageSize; });
          return;
        }
        const num = Number.parseInt(trimmed, 10);
        if (Number.isInteger(num) && num >= 1 && num <= 100) {
          commitMutation(() => { selectedBlock.pageSize = num; });
        }
      }, { type: 'number', min: 1, max: 100 }));
      card.appendChild(makeCheckRow('Show queue search and status filters', Boolean(selectedBlock.queueFilters), checked => {
        commitMutation(() => {
          if (checked) selectedBlock.queueFilters = true;
          else {
            delete selectedBlock.queueFilters;
            delete selectedBlock.queuePriority;
          }
        });
      }));
      card.appendChild(makeCheckRow('Compact decision menus', Boolean(selectedBlock.compactDecisions), checked => {
        commitMutation(() => {
          if (checked) selectedBlock.compactDecisions = true;
          else delete selectedBlock.compactDecisions;
        });
      }));
      card.appendChild(makeDivider());
      card.appendChild(makeSectionHead('SLA deadline'));
      card.appendChild(makeCheckRow('Track elapsed hours deadline', Boolean(selectedBlock.deadline), checked => {
        commitMutation(() => {
          if (checked) {
            selectedBlock.deadline = {
              hours: 48,
              activeStates: [selectedBlock.initial]
            };
          } else {
            delete selectedBlock.deadline;
          }
        });
      }));
      if (selectedBlock.deadline) {
        card.appendChild(makeTextInputRow('Due after (hours)', String(selectedBlock.deadline.hours ?? 48), val => {
          const num = Number.parseInt(val, 10);
          if (Number.isInteger(num) && num >= 1 && num <= 8760) {
            commitMutation(() => { selectedBlock.deadline.hours = num; });
          }
        }, { type: 'number', min: 1, max: 8760 }));
        card.appendChild(makeTextInputRow('Escalation hours (optional)', selectedBlock.deadline.escalationHours ? String(selectedBlock.deadline.escalationHours) : '', val => {
          const trimmed = val.trim();
          if (!trimmed) {
            commitMutation(() => { delete selectedBlock.deadline.escalationHours; });
            return;
          }
          const num = Number.parseInt(trimmed, 10);
          if (Number.isInteger(num) && num >= 1 && num <= 8760) {
            commitMutation(() => { selectedBlock.deadline.escalationHours = num; });
          }
        }, { type: 'number', min: 1, max: 8760 }));
        card.appendChild(makeCheckGridRow('Active deadline states', selectedBlock.states ?? [], selectedBlock.deadline.activeStates ?? [], next => {
          commitMutation(() => { selectedBlock.deadline.activeStates = next; });
        }, { minSelected: 1 }));
      }
      const manageBtn = document.createElement('button');
      manageBtn.type = 'button';
      manageBtn.className = 'btn';
      manageBtn.textContent = 'Edit states, decisions & rules';
      manageBtn.addEventListener('click', () => {
        if (typeof state.selectedWorkflowId !== 'undefined') state.selectedWorkflowId = selectedBlock.id;
        if (typeof state.railTab !== 'undefined') state.railTab = 'workflows';
        renderAll();
      });
      card.appendChild(manageBtn);
      renderWorkflowFlowInspector(
        card,
        selectedBlock,
        getActivePage(),
        pages,
        commitMutation,
        wf => ensureRecordDetailPage(blueprint, wf),
        wf => createSplitIntakePage(blueprint, wf),
        { makeDivider, makeSectionHead, makeSelectRow }
      );
      break;
    }

    case 'workflow-intake': {
      card.appendChild(makeTextInputRow('Heading', selectedBlock.heading, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.heading = next; });
      }));
      if (workflows.length) {
        card.appendChild(makeSelectRow('Workflow source', workflows.map(w => [w.id, w.heading + ' (' + w.id + ')']), selectedBlock.source, val => {
          commitMutation(() => { selectedBlock.source = val; });
        }));
      }
      break;
    }

    case 'records': {
      card.appendChild(makeTextInputRow('Heading', selectedBlock.heading, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.heading = next; });
      }));
      if (workflows.length) {
        card.appendChild(makeSelectRow('Workflow source', workflows.map(w => [w.id, w.heading + ' (' + w.id + ')']), selectedBlock.source, val => {
          commitMutation(() => { selectedBlock.source = val; });
        }));
      }
      const matchingDetails = pages.filter(p => p.recordSource === selectedBlock.source);
      if (matchingDetails.length) {
        card.appendChild(makeSelectRow('Detail page', matchingDetails.map(p => [p.id, p.title + ' (' + p.id + ')']), selectedBlock.detailPage, val => {
          commitMutation(() => { selectedBlock.detailPage = val; });
        }));
      } else if (selectedBlock.source) {
        const createDetailBtn = document.createElement('button');
        createDetailBtn.type = 'button';
        createDetailBtn.className = 'btn btn-sm';
        createDetailBtn.textContent = '+ Create matching detail page';
        createDetailBtn.addEventListener('click', () => {
          const wf = workflows.find(w => w.id === selectedBlock.source);
          if (!wf) return;
          commitMutation(() => { selectedBlock.detailPage = ensureRecordDetailPage(blueprint, wf); });
        });
        card.appendChild(createDetailBtn);
      }
      break;
    }

    case 'operations-overview': {
      card.appendChild(makeTextInputRow('Eyebrow', selectedBlock.eyebrow || '', val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.eyebrow = next; });
      }));
      card.appendChild(makeTextInputRow('Heading', selectedBlock.heading || '', val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.heading = next; });
      }));
      card.appendChild(makeTextInputRow('Summary text', selectedBlock.body || '', val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.body = next; });
      }, { multiline: true }));

      const sourceChoices = [
        ...workflows.map(w => ['wf:' + w.id, 'Workflow: ' + w.heading]),
        ...entities.map(e => ['ent:' + e.id, 'Entity: ' + e.label])
      ];
      const currentSource = selectedBlock.source ? 'wf:' + selectedBlock.source : (selectedBlock.entitySource ? 'ent:' + selectedBlock.entitySource : '');
      if (sourceChoices.length) {
        card.appendChild(makeSelectRow('Data source', sourceChoices, currentSource, val => {
          commitMutation(() => {
            if (val.startsWith('wf:')) {
              selectedBlock.source = val.slice(3);
              delete selectedBlock.entitySource;
              for (const m of selectedBlock.metrics ?? []) delete m.where;
            } else if (val.startsWith('ent:')) {
              selectedBlock.entitySource = val.slice(4);
              delete selectedBlock.source;
              for (const m of selectedBlock.metrics ?? []) delete m.states;
            }
          });
        }));
      }

      const isWorkflowOverview = Boolean(selectedBlock.source);
      const sourceWf = isWorkflowOverview ? workflows.find(w => w.id === selectedBlock.source) : null;
      const sourceEnt = !isWorkflowOverview ? entities.find(e => e.id === selectedBlock.entitySource) : null;
      const numericFields = isWorkflowOverview
        ? (sourceWf?.numberFields ?? [])
        : (sourceEnt?.fields ?? []).filter(f => f.type === 'number');

      card.appendChild(makeDivider());
      const metrics = selectedBlock.metrics ?? [];
      card.appendChild(makeSectionHead('KPI metrics (' + metrics.length + '/6)', metrics.length < 6 ? '+ Add metric' : null, () => {
        commitMutation(() => {
          selectedBlock.metrics ??= [];
          selectedBlock.metrics.push({ label: 'New metric' });
        });
      }));
      const metricsList = document.createElement('div');
      metricsList.className = 'sub-list';
      metrics.forEach((m, idx) => {
        const box = document.createElement('div');
        box.className = 'sub-card';
        box.appendChild(makeSectionHead('Metric ' + (idx + 1), metrics.length > 1 ? 'Remove' : null, () => {
          commitMutation(() => { selectedBlock.metrics.splice(idx, 1); });
        }));
        box.appendChild(makeTextInputRow('Label', m.label, val => {
          const next = val.trim();
          if (next) commitMutation(() => { m.label = next; });
        }));
        if (isWorkflowOverview && sourceWf) {
          box.appendChild(makeCheckGridRow('Filter states', sourceWf.states ?? [], m.states || [], next => {
            commitMutation(() => {
              if (next.length) m.states = next;
              else delete m.states;
            });
          }));
        }
        if (numericFields.length) {
          box.appendChild(makeSelectRow('Sum field', [['', 'Count records'], ...numericFields.map(f => [f.id, f.label || f.id])], m.sum || '', val => {
            commitMutation(() => {
              if (val) m.sum = val;
              else {
                delete m.sum;
                delete m.currency;
              }
            });
          }));
          if (m.sum) {
            box.appendChild(makeSelectRow('Currency format', [['', 'Plain number'], ['USD', 'USD'], ['EUR', 'EUR'], ['GBP', 'GBP']], m.currency || '', val => {
              commitMutation(() => {
                if (val) m.currency = val;
                else delete m.currency;
              });
            }));
          }
        }
        box.appendChild(makeSelectRow('Drill-down page', [['', 'None'], ...regularPages.map(p => [p.id, p.title])], m.page || '', val => {
          commitMutation(() => {
            if (val) m.page = val;
            else delete m.page;
          });
        }));
        metricsList.appendChild(box);
      });
      card.appendChild(metricsList);

      card.appendChild(makeDivider());
      const links = selectedBlock.links ?? [];
      card.appendChild(makeSectionHead('Shortcuts (' + links.length + '/3)', links.length < 3 && regularPages.length ? '+ Add shortcut' : null, () => {
        commitMutation(() => {
          selectedBlock.links ??= [];
          selectedBlock.links.push({ page: regularPages[0].id, label: 'Open view' });
        });
      }));
      const linkList = document.createElement('div');
      linkList.className = 'sub-list';
      links.forEach((lnk, idx) => {
        const box = document.createElement('div');
        box.className = 'sub-card';
        box.appendChild(makeSectionHead('Shortcut ' + (idx + 1), 'Remove', () => {
          commitMutation(() => { selectedBlock.links.splice(idx, 1); });
        }));
        box.appendChild(makeTextInputRow('Button label', lnk.label, val => {
          const next = val.trim();
          if (next) commitMutation(() => { lnk.label = next; });
        }));
        box.appendChild(makeSelectRow('Destination page', regularPages.map(p => [p.id, p.title]), lnk.page, val => {
          commitMutation(() => { lnk.page = val; });
        }));
        linkList.appendChild(box);
      });
      card.appendChild(linkList);
      break;
    }

    case 'chart': {
      card.appendChild(makeTextInputRow('Heading', selectedBlock.heading, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.heading = next; });
      }));
      if (workflows.length) {
        card.appendChild(makeSelectRow('Workflow dataset', workflows.map(w => [w.id, w.heading + ' (' + w.id + ')']), selectedBlock.data, val => {
          commitMutation(() => { selectedBlock.data = val; });
        }));
      }
      card.appendChild(makeSelectRow('Chart type', [['bar', 'Bar'], ['horizontalBar', 'Horizontal bar'], ['donut', 'Donut']], selectedBlock.kind || 'bar', val => {
        commitMutation(() => { selectedBlock.kind = val; });
      }));
      break;
    }

    case 'table': {
      card.appendChild(makeTextInputRow('Heading', selectedBlock.heading, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.heading = next; });
      }));
      if (workflows.length) {
        card.appendChild(makeSelectRow('Workflow dataset', workflows.map(w => [w.id, w.heading + ' (' + w.id + ')']), selectedBlock.data, val => {
          commitMutation(() => { selectedBlock.data = val; });
        }));
      }
      card.appendChild(makeDivider());
      card.appendChild(makeSectionHead('Visible columns'));
      const currentCols = new Map((selectedBlock.columns ?? []).map(c => [c.key, c.label]));
      const colWrap = document.createElement('div');
      colWrap.className = 'sub-list';
      for (const [key, defaultLabel] of [['id', 'ID'], ['text', 'Request'], ['state', 'Status']]) {
        const enabled = currentCols.has(key);
        const box = document.createElement('div');
        box.className = 'sub-card';
        box.appendChild(makeCheckRow('Include "' + key + '" column', enabled, checked => {
          commitMutation(() => {
            const cols = selectedBlock.columns ?? [];
            if (checked) {
              if (!cols.some(c => c.key === key)) cols.push({ key, label: defaultLabel });
            } else if (cols.length > 1) {
              selectedBlock.columns = cols.filter(c => c.key !== key);
            }
          });
        }));
        if (enabled) {
          box.appendChild(makeTextInputRow('Column label', currentCols.get(key), val => {
            const next = val.trim();
            if (!next) return;
            commitMutation(() => {
              const col = selectedBlock.columns.find(c => c.key === key);
              if (col) col.label = next;
            });
          }));
        }
        colWrap.appendChild(box);
      }
      card.appendChild(colWrap);
      break;
    }

    case 'dashboard': {
      card.appendChild(makeTextInputRow('Dashboard ID slug', selectedBlock.id, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.id = next; });
      }));
      card.appendChild(makeTextInputRow('Heading', selectedBlock.heading, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.heading = next; });
      }));
      card.appendChild(makeDivider());
      const datasets = selectedBlock.datasets ?? [];
      card.appendChild(makeSectionHead('Datasets (' + datasets.length + '/8)', datasets.length < 8 && workflows.length ? '+ Add dataset' : null, () => {
        commitMutation(() => {
          selectedBlock.datasets ??= [];
          const dsId = toSlug('dataset-' + (datasets.length + 1), new Set(datasets.map(d => d.id)), 'dataset');
          selectedBlock.datasets.push({ id: dsId, workflow: workflows[0].id });
        });
      }));
      const dsList = document.createElement('div');
      dsList.className = 'sub-list';
      datasets.forEach((ds, idx) => {
        const box = document.createElement('div');
        box.className = 'sub-card';
        box.appendChild(makeSectionHead(ds.id, datasets.length > 1 ? 'Remove' : null, () => {
          commitMutation(() => {
            const removedId = ds.id;
            selectedBlock.datasets.splice(idx, 1);
            const fallbackId = selectedBlock.datasets[0]?.id;
            if (fallbackId) {
              for (const w of selectedBlock.widgets ?? []) {
                if (w.dataset === removedId) w.dataset = fallbackId;
              }
            }
          });
        }));
        if (workflows.length) {
          box.appendChild(makeSelectRow('Workflow', workflows.map(w => [w.id, w.heading]), ds.workflow, val => {
            commitMutation(() => { ds.workflow = val; });
          }));
        }
        dsList.appendChild(box);
      });
      card.appendChild(dsList);

      card.appendChild(makeDivider());
      const widgets = selectedBlock.widgets ?? [];
      card.appendChild(makeSectionHead('Widgets (' + widgets.length + '/12)', widgets.length < 12 && datasets.length ? '+ Add widget' : null, () => {
        commitMutation(() => {
          selectedBlock.widgets ??= [];
          const wid = toSlug('widget-' + (widgets.length + 1), new Set(widgets.map(w => w.id)), 'widget');
          selectedBlock.widgets.push({ id: wid, type: 'chart', title: 'New widget', dataset: datasets[0].id, kind: 'bar' });
        });
      }));
      const wList = document.createElement('div');
      wList.className = 'sub-list';
      widgets.forEach((w, idx) => {
        const box = document.createElement('div');
        box.className = 'sub-card';
        box.appendChild(makeSectionHead('Widget ' + (idx + 1), widgets.length > 1 ? 'Remove' : null, () => {
          commitMutation(() => { selectedBlock.widgets.splice(idx, 1); });
        }));
        box.appendChild(makeTextInputRow('Title', w.title, val => {
          const next = val.trim();
          if (next) commitMutation(() => { w.title = next; });
        }));
        box.appendChild(makeSelectRow('Type', [['chart', 'Chart'], ['table', 'Table']], w.type, val => {
          commitMutation(() => {
            w.type = val;
            if (val === 'chart') w.kind ||= 'bar';
            else delete w.kind;
          });
        }));
        if (w.type === 'chart') {
          box.appendChild(makeSelectRow('Chart style', [['bar', 'Bar'], ['horizontalBar', 'Horizontal bar'], ['donut', 'Donut']], w.kind || 'bar', val => {
            commitMutation(() => { w.kind = val; });
          }));
        }
        box.appendChild(makeSelectRow('Dataset', datasets.map(d => [d.id, d.id]), w.dataset, val => {
          commitMutation(() => { w.dataset = val; });
        }));
        wList.appendChild(box);
      });
      card.appendChild(wList);
      break;
    }

    case 'connector-table': {
      card.appendChild(makeTextInputRow('Heading', selectedBlock.heading, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.heading = next; });
      }));
      card.appendChild(makeTextInputRow('Connector ID', selectedBlock.connector, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.connector = next; });
      }));
      card.appendChild(makeTextInputRow('Operation ID', selectedBlock.operation, val => {
        const next = val.trim();
        if (next) commitMutation(() => { selectedBlock.operation = next; });
      }));
      card.appendChild(makeTextInputRow('Input JSON object', JSON.stringify(selectedBlock.input ?? {}, null, 2), val => {
        try {
          const parsed = JSON.parse(val);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            setStatus('Connector input must be a JSON object.');
            return;
          }
          commitMutation(() => { selectedBlock.input = parsed; });
        } catch {
          setStatus('Invalid JSON in connector input.');
        }
      }, { multiline: true }));
      card.appendChild(makeTextInputRow('Output columns (comma-separated)', (selectedBlock.columns ?? []).join(', '), val => {
        const cols = val.split(',').map(s => s.trim()).filter(Boolean);
        if (cols.length) commitMutation(() => { selectedBlock.columns = cols; });
      }));
      break;
    }

    default: {
      if (!renderVisualUiInspector(card, selectedBlock, {
        entities,
        workflows,
        pages,
        regularPages,
        commitMutation,
        toSlug,
        makeTextInputRow,
        makeSelectRow,
        makeCheckRow,
        makeCheckGridRow,
        makeDivider,
        makeSectionHead
      })) {
        if (Object.hasOwn(selectedBlock, 'heading')) {
          card.appendChild(makeTextInputRow('Heading', selectedBlock.heading, val => {
            const next = val.trim();
            if (next) commitMutation(() => { selectedBlock.heading = next; });
          }));
        }
      }
      break;
    }
  }

  card.appendChild(makeDivider());
  const rowActions = document.createElement('div');
  rowActions.className = 'toolbar-group';
  const deselectBtn = document.createElement('button');
  deselectBtn.type = 'button';
  deselectBtn.className = 'btn';
  deselectBtn.textContent = 'App settings';
  deselectBtn.addEventListener('click', () => {
    state.selectedPath = null;
    renderAll();
  });

  const dupBtn = document.createElement('button');
  dupBtn.type = 'button';
  dupBtn.className = 'btn';
  dupBtn.textContent = 'Duplicate';
  dupBtn.addEventListener('click', () => duplicateBlock(state.selectedPath));

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'btn';
  delBtn.textContent = 'Delete';
  delBtn.addEventListener('click', () => deleteBlock(state.selectedPath));

  rowActions.append(deselectBtn, dupBtn, delBtn);
  card.appendChild(rowActions);
  inspectorEl.appendChild(card);
}

export function renderDataPanel() {
  if (!dataPanelEl) return;
  dataPanelEl.textContent = '';

  const entities = blueprint.entities ?? [];
  const head = document.createElement('div');
  head.className = 'rail-header';
  const title = document.createElement('h2');
  title.className = 'rail-title';
  title.textContent = 'Entities (' + entities.length + ')';
  const addEntBtn = document.createElement('button');
  addEntBtn.type = 'button';
  addEntBtn.className = 'btn btn-sm';
  addEntBtn.textContent = '+ Add entity';
  addEntBtn.addEventListener('click', () => {
    let createdId = null;
    commitMutation(() => {
      blueprint.entities ??= [];
      createdId = toSlug('entity-' + (blueprint.entities.length + 1), new Set(blueprint.entities.map(e => e.id)), 'items');
      blueprint.entities.push({
        id: createdId,
        label: 'New Entity ' + (blueprint.entities.length + 1),
        fields: [{ id: 'name', label: 'Name', type: 'text', required: true }]
      });
    });
    if (createdId) {
      state.selectedEntityId = createdId;
      renderAll();
      setStatus('Added entity ' + createdId + '.');
    }
  });
  head.append(title, addEntBtn);
  dataPanelEl.appendChild(head);

  if (!entities.length) {
    const empty = document.createElement('p');
    empty.className = 'inspector-note';
    empty.textContent = 'No data entities yet. Click + Add entity to define records and fields.';
    dataPanelEl.appendChild(empty);
    return;
  }

  let selected = entities.find(e => e.id === state.selectedEntityId) ?? entities[0];
  state.selectedEntityId = selected.id;

  const list = document.createElement('ul');
  list.className = 'page-list';
  for (const ent of entities) {
    const li = document.createElement('li');
    li.className = 'page-row';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'page-btn';
    if (ent.id === selected.id) btn.setAttribute('aria-current', 'page');
    const nameSpan = document.createElement('span');
    nameSpan.textContent = ent.label;
    const countSpan = document.createElement('span');
    countSpan.className = 'page-count';
    countSpan.textContent = String((ent.fields ?? []).length);
    btn.append(nameSpan, countSpan);
    btn.addEventListener('click', () => {
      state.selectedEntityId = ent.id;
      renderDataPanel();
    });
    li.appendChild(btn);
    list.appendChild(li);
  }
  dataPanelEl.appendChild(list);

  const card = document.createElement('section');
  card.className = 'model-card';
  card.appendChild(makeSectionHead('Entity: ' + selected.id, 'Delete', () => {
    const inUseByBlock = getPages(blueprint).some(page =>
      [...walkBlockEntries(page.blocks)].some(({ block }) =>
        block.entity === selected.id || block.entitySource === selected.id
      )
    );
    const inUseByRef = entities.some(e => e.id !== selected.id && (e.fields ?? []).some(f => f.type === 'reference' && f.target === selected.id));
    if (inUseByBlock || inUseByRef) {
      setStatus('Remove blocks or reference fields targeting "' + selected.id + '" before deleting it.');
      return;
    }
    commitMutation(() => {
      blueprint.entities = (blueprint.entities ?? []).filter(e => e.id !== selected.id);
      if (!blueprint.entities.length) delete blueprint.entities;
    });
    state.selectedEntityId = null;
    renderAll();
    setStatus('Removed entity.');
  }));

  card.appendChild(makeTextInputRow('Display label', selected.label, val => {
    const next = val.trim();
    if (next) commitMutation(() => { selected.label = next; });
  }));

  card.appendChild(makeDivider());
  card.appendChild(makeSectionHead('Fields (' + (selected.fields ?? []).length + ')'));

  for (let i = 0; i < (selected.fields ?? []).length; i++) {
    const f = selected.fields[i];
    const row = document.createElement('div');
    row.className = 'rule-row';
    const typeLabel = f.type + (f.currency ? ' (' + f.currency + ')' : '') + (f.target ? ' -> ' + f.target : '');
    const rowHead = makeSectionHead(f.id + ' · ' + typeLabel, selected.fields.length > 1 ? 'Remove' : null, () => {
      commitMutation(() => {
        selected.fields.splice(i, 1);
        pruneRemovedEntityField(selected.id, f.id, selected.fields[0]?.id);
      });
      setStatus('Removed field ' + f.id + '.');
    });
    row.append(
      rowHead,
      makeTextInputRow('Label', f.label, val => {
        const next = val.trim();
        if (next) commitMutation(() => { f.label = next; });
      }),
      makeCheckRow('Required', Boolean(f.required), checked => {
        commitMutation(() => {
          if (checked) f.required = true;
          else delete f.required;
        });
      })
    );
    card.appendChild(row);
  }

  card.appendChild(makeDivider());
  card.appendChild(makeSectionHead('Add field'));
  const addBox = document.createElement('div');
  addBox.className = 'sub-card';

  const newLabel = document.createElement('input');
  newLabel.id = 'new-field-label';
  newLabel.placeholder = 'Field label (e.g. Budget)';

  const newType = document.createElement('select');
  newType.id = 'new-field-type';
  for (const [val, label] of [
    ['text', 'Text'],
    ['number', 'Number'],
    ['currency', 'Currency (USD/EUR/GBP)'],
    ['boolean', 'Yes/No (Boolean)'],
    ['date', 'Date'],
    ['time', 'Time'],
    ['reference', 'Reference to entity']
  ]) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    newType.appendChild(opt);
  }

  const curSelect = document.createElement('select');
  curSelect.id = 'new-field-currency';
  for (const c of ['USD', 'EUR', 'GBP']) {
    const opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    curSelect.appendChild(opt);
  }
  const curRow = makeFieldRow('Currency', curSelect);
  curRow.hidden = true;

  const targetSelect = document.createElement('select');
  targetSelect.id = 'new-field-target';
  for (const ent of entities) {
    const opt = document.createElement('option');
    opt.value = ent.id;
    opt.textContent = ent.label + ' (' + ent.id + ')';
    targetSelect.appendChild(opt);
  }
  const targetRow = makeFieldRow('Target entity', targetSelect);
  targetRow.hidden = true;

  newType.addEventListener('change', () => {
    curRow.hidden = newType.value !== 'currency';
    targetRow.hidden = newType.value !== 'reference';
  });

  let newReq = false;
  const reqToggle = makeCheckRow('Required field', false, checked => { newReq = checked; });

  const addFieldBtn = document.createElement('button');
  addFieldBtn.type = 'button';
  addFieldBtn.className = 'btn btn-primary btn-sm';
  addFieldBtn.textContent = '+ Add field';
  addFieldBtn.addEventListener('click', () => {
    const labelText = newLabel.value.trim();
    if (!labelText) {
      setStatus('Enter a field label first.');
      return;
    }
    const kind = newType.value;
    commitMutation(() => {
      const existingIds = new Set((selected.fields ?? []).map(x => x.id));
      const fieldId = toSlug(labelText, existingIds, 'field');
      const nextField = {
        id: fieldId,
        label: labelText,
        type: kind === 'currency' ? 'number' : kind,
        ...(kind === 'currency' ? { currency: curSelect.value } : {}),
        ...(kind === 'reference' ? { target: targetSelect.value } : {}),
        ...(newReq ? { required: true } : {})
      };
      selected.fields.push(nextField);
    });
    setStatus('Added field ' + labelText + '.');
  });

  addBox.append(
    makeFieldRow('Label', newLabel),
    makeFieldRow('Field type', newType),
    curRow,
    targetRow,
    reqToggle,
    addFieldBtn
  );
  card.appendChild(addBox);
  dataPanelEl.appendChild(card);

  if (typeof renderEntityRelationshipDiagram === 'function') {
    renderEntityRelationshipDiagram(dataPanelEl, blueprint, {
      commitMutation,
      setStatus,
      makeFieldRow,
      onJumpToBlock: (pageId, blockPath) => {
        state.activePageId = pageId;
        state.selectedPath = blockPath;
        state.railTab = 'build';
        renderAll();
      }
    });
  }
}

export function renderWorkflowsPanel() {
  if (!workflowsPanelEl) return;
  workflowsPanelEl.textContent = '';

  const workflows = collectWorkflows(blueprint);
  const head = document.createElement('div');
  head.className = 'rail-header';
  const title = document.createElement('h2');
  title.className = 'rail-title';
  title.textContent = 'Workflows (' + workflows.length + ')';
  const addWfBtn = document.createElement('button');
  addWfBtn.type = 'button';
  addWfBtn.className = 'btn btn-sm';
  addWfBtn.textContent = '+ Add workflow';
  addWfBtn.addEventListener('click', () => {
    insertNewComponent('workflow', []);
    const updated = collectWorkflows(blueprint);
    state.selectedWorkflowId = updated[updated.length - 1]?.block.id ?? null;
    renderWorkflowsPanel();
  });
  head.append(title, addWfBtn);
  workflowsPanelEl.appendChild(head);

  if (!workflows.length) {
    const empty = document.createElement('p');
    empty.className = 'inspector-note';
    empty.textContent = 'No workflows yet. Click + Add workflow to create states and approvals.';
    workflowsPanelEl.appendChild(empty);
    return;
  }

  let selectedEntry = workflows.find(w => w.block.id === state.selectedWorkflowId) ?? workflows[0];
  const wf = selectedEntry.block;
  state.selectedWorkflowId = wf.id;

  const wfList = document.createElement('ul');
  wfList.className = 'page-list';
  for (const item of workflows) {
    const li = document.createElement('li');
    li.className = 'page-row';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'page-btn';
    if (item.block.id === wf.id) btn.setAttribute('aria-current', 'page');
    const lbl = document.createElement('span');
    lbl.textContent = item.block.heading || item.block.id;
    const cnt = document.createElement('span');
    cnt.className = 'page-count';
    cnt.textContent = String((item.block.states ?? []).length);
    btn.append(lbl, cnt);
    btn.addEventListener('click', () => {
      state.selectedWorkflowId = item.block.id;
      renderWorkflowsPanel();
    });
    li.appendChild(btn);
    wfList.appendChild(li);
  }
  workflowsPanelEl.appendChild(wfList);

  // States & transitions card
  const statesCard = document.createElement('section');
  statesCard.className = 'model-card';
  statesCard.appendChild(makeSectionHead('States & transitions'));
  statesCard.appendChild(makeSelectRow(
    'Initial state',
    (wf.states ?? []).map(s => [s.id, s.label + ' (' + s.id + ')']),
    wf.initial,
    val => commitMutation(() => { wf.initial = val; })
  ));

  for (let i = 0; i < (wf.states ?? []).length; i++) {
    const st = wf.states[i];
    const box = document.createElement('div');
    box.className = 'rule-row';
    const canRemove = wf.states.length > 1 && wf.initial !== st.id;
    box.appendChild(makeSectionHead(st.id, canRemove ? 'Remove' : null, () => {
      commitMutation(() => {
        wf.states.splice(i, 1);
        pruneRemovedWorkflowState(wf, st.id);
      });
      setStatus('Removed state ' + st.id + '.');
    }));
    box.appendChild(makeTextInputRow('Label', st.label, val => {
      const next = val.trim();
      if (next) commitMutation(() => { st.label = next; });
    }));
    const otherStates = wf.states.filter(other => other.id !== st.id);
    if (otherStates.length) {
      box.appendChild(makeCheckGridRow('Next allowed states', otherStates, st.next ?? [], nextIds => {
        commitMutation(() => {
          if (nextIds.length) st.next = nextIds;
          else delete st.next;
        });
      }));
    }
    statesCard.appendChild(box);
  }

  const addStateWrap = document.createElement('div');
  addStateWrap.className = 'toolbar-group';
  const newStateInput = document.createElement('input');
  newStateInput.className = 'palette-filter';
  newStateInput.placeholder = 'New state label...';
  const addStateBtn = document.createElement('button');
  addStateBtn.type = 'button';
  addStateBtn.className = 'btn btn-primary btn-sm';
  addStateBtn.textContent = '+ Add state';
  addStateBtn.addEventListener('click', () => {
    const labelText = newStateInput.value.trim();
    if (!labelText) return;
    commitMutation(() => {
      const existing = new Set((wf.states ?? []).map(s => s.id));
      wf.states.push({ id: toSlug(labelText, existing, 'state'), label: labelText });
    });
    setStatus('Added state ' + labelText + '.');
  });
  addStateWrap.append(newStateInput, addStateBtn);
  statesCard.appendChild(addStateWrap);
  workflowsPanelEl.appendChild(statesCard);

  // Named decision actions card
  const decCard = document.createElement('section');
  decCard.className = 'model-card';
  const decisions = wf.decisionActions ?? [];
  decCard.appendChild(makeSectionHead('Decision buttons (' + decisions.length + ')'));

  decisions.forEach((act, idx) => {
    const box = document.createElement('div');
    box.className = 'rule-row';
    box.appendChild(makeSectionHead(act.from + ' -> ' + act.to, 'Remove', () => {
      commitMutation(() => {
        wf.decisionActions.splice(idx, 1);
        if (!wf.decisionActions.length) delete wf.decisionActions;
      });
    }));
    box.appendChild(makeTextInputRow('Button label', act.label, val => {
      const next = val.trim();
      if (next) commitMutation(() => { act.label = next; });
    }));
    box.appendChild(makeTextInputRow('Reason prompt (optional)', act.reasonLabel || '', val => {
      const next = val.trim();
      commitMutation(() => {
        if (next) act.reasonLabel = next;
        else delete act.reasonLabel;
      });
    }));
    decCard.appendChild(box);
  });

  const usedEdges = new Set(decisions.map(a => a.from + ':' + a.to));
  const availableEdges = [];
  for (const st of wf.states ?? []) {
    for (const targetId of st.next ?? []) {
      const key = st.id + ':' + targetId;
      if (!usedEdges.has(key)) {
        availableEdges.push([key, st.label + ' -> ' + targetId]);
      }
    }
  }
  if (availableEdges.length) {
    const addDecBox = document.createElement('div');
    addDecBox.className = 'sub-card';
    const edgeSel = document.createElement('select');
    edgeSel.id = 'new-decision-edge';
    for (const [val, textLabel] of availableEdges) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = textLabel;
      edgeSel.appendChild(opt);
    }
    const decLabel = document.createElement('input');
    decLabel.id = 'new-decision-label';
    decLabel.placeholder = 'Button text (e.g. Approve)';
    const decReason = document.createElement('input');
    decReason.id = 'new-decision-reason';
    decReason.placeholder = 'Reason prompt (optional)';
    const addDecBtn = document.createElement('button');
    addDecBtn.type = 'button';
    addDecBtn.className = 'btn btn-primary btn-sm';
    addDecBtn.textContent = '+ Add decision';
    addDecBtn.addEventListener('click', () => {
      const labelText = decLabel.value.trim();
      if (!labelText) return;
      const [from, to] = edgeSel.value.split(':');
      const reason = decReason.value.trim();
      commitMutation(() => {
        wf.decisionActions ??= [];
        const existing = new Set(wf.decisionActions.map(a => a.id));
        wf.decisionActions.push({
          id: toSlug(labelText, existing, 'decision'),
          label: labelText,
          from,
          to,
          ...(reason ? { reasonLabel: reason } : {})
        });
      });
      setStatus('Added decision ' + labelText + '.');
    });
    addDecBox.append(
      makeFieldRow('Transition edge', edgeSel),
      makeFieldRow('Button label', decLabel),
      makeFieldRow('Reason prompt', decReason),
      addDecBtn
    );
    decCard.appendChild(addDecBox);
  }
  workflowsPanelEl.appendChild(decCard);

  // Numeric fields & intake routing rules card
  const numCard = document.createElement('section');
  numCard.className = 'model-card';
  const numFields = wf.numberFields ?? [];
  numCard.appendChild(makeSectionHead('Numeric fields & routing rules'));

  numFields.forEach((nf, idx) => {
    const box = document.createElement('div');
    box.className = 'rule-row';
    box.appendChild(makeSectionHead(nf.id, 'Remove', () => {
      commitMutation(() => {
        wf.numberFields.splice(idx, 1);
        if (!wf.numberFields.length) delete wf.numberFields;
        if (wf.events?.created) {
          wf.events.created = wf.events.created.filter(r => r.if?.field !== nf.id);
          if (!wf.events.created.length) delete wf.events.created;
          if (!Object.keys(wf.events).length) delete wf.events;
        }
      });
    }));
    box.appendChild(makeTextInputRow('Label', nf.label, val => {
      const next = val.trim();
      if (next) commitMutation(() => { nf.label = next; });
    }));
    box.appendChild(makeCheckRow('Required', Boolean(nf.required), checked => {
      commitMutation(() => {
        if (checked) nf.required = true;
        else delete nf.required;
      });
    }));
    numCard.appendChild(box);
  });

  const addNumWrap = document.createElement('div');
  addNumWrap.className = 'toolbar-group';
  const numInput = document.createElement('input');
  numInput.className = 'palette-filter';
  numInput.placeholder = 'Numeric field (e.g. Amount)';
  const addNumBtn = document.createElement('button');
  addNumBtn.type = 'button';
  addNumBtn.className = 'btn btn-sm';
  addNumBtn.textContent = '+ Add field';
  addNumBtn.addEventListener('click', () => {
    const labelText = numInput.value.trim();
    if (!labelText) return;
    commitMutation(() => {
      wf.numberFields ??= [];
      const existing = new Set(wf.numberFields.map(f => f.id));
      wf.numberFields.push({ id: toSlug(labelText, existing, 'amount'), label: labelText, required: true });
    });
    setStatus('Added numeric field ' + labelText + '.');
  });
  addNumWrap.append(numInput, addNumBtn);
  numCard.appendChild(addNumWrap);

  const createdRules = wf.events?.created ?? [];
  if (createdRules.length) {
    numCard.appendChild(makeDivider());
    numCard.appendChild(makeSectionHead('On create routing rules (' + createdRules.length + ')'));
    createdRules.forEach((rule, idx) => {
      if (!rule?.if) return;
      const box = document.createElement('div');
      box.className = 'rule-row';
      const targetState = rule.then?.[0]?.state ?? '?';
      box.appendChild(makeSectionHead(
        rule.if.field + ' ' + rule.if.op + ' ' + rule.if.value + ' -> ' + targetState,
        'Remove',
        () => commitMutation(() => {
          wf.events.created.splice(idx, 1);
          if (!wf.events.created.length) delete wf.events.created;
          if (!Object.keys(wf.events).length) delete wf.events;
        })
      ));
      numCard.appendChild(box);
    });
  }

  if (numFields.length && (wf.states ?? []).length > 1) {
    const ruleBox = document.createElement('div');
    ruleBox.className = 'sub-card';
    const rField = document.createElement('select');
    rField.id = 'new-rule-field';
    for (const nf of numFields) {
      const opt = document.createElement('option');
      opt.value = nf.id;
      opt.textContent = nf.label;
      rField.appendChild(opt);
    }
    const rOp = document.createElement('select');
    rOp.id = 'new-rule-op';
    for (const [op, txt] of [['gte', 'At least (>=)'], ['gt', 'Greater than (>)'], ['lte', 'At most (<=)'], ['lt', 'Less than (<)'], ['eq', 'Equals (=)']]) {
      const opt = document.createElement('option');
      opt.value = op;
      opt.textContent = txt;
      rOp.appendChild(opt);
    }
    const rVal = document.createElement('input');
    rVal.id = 'new-rule-val';
    rVal.type = 'number';
    rVal.value = '500';
    const rTarget = document.createElement('select');
    rTarget.id = 'new-rule-target';
    for (const st of wf.states) {
      const opt = document.createElement('option');
      opt.value = st.id;
      opt.textContent = st.label + ' (' + st.id + ')';
      rTarget.appendChild(opt);
    }
    const addRuleBtn = document.createElement('button');
    addRuleBtn.type = 'button';
    addRuleBtn.className = 'btn btn-primary btn-sm';
    addRuleBtn.textContent = '+ Add routing rule';
    addRuleBtn.addEventListener('click', () => {
      const numVal = Number(rVal.value);
      if (!Number.isFinite(numVal)) return;
      commitMutation(() => {
        wf.events ??= {};
        wf.events.created ??= [];
        wf.events.created.push({
          if: { field: rField.value, op: rOp.value, value: numVal },
          then: [{ action: 'set-state', state: rTarget.value }]
        });
      });
      setStatus('Added routing rule.');
    });
    ruleBox.append(
      makeFieldRow('If field', rField),
      makeFieldRow('Condition', rOp),
      makeFieldRow('Threshold number', rVal),
      makeFieldRow('Set initial state', rTarget),
      addRuleBtn
    );
    numCard.appendChild(ruleBox);
  }
  workflowsPanelEl.appendChild(numCard);
}
