function wfFieldsOf(wf) {
  return [...(wf?.textFields ?? []), ...(wf?.numberFields ?? []), ...(wf?.referenceFields ?? [])];
}

function appendHeadingField(card, block, commitMutation, makeTextInputRow, optional = false) {
  card.appendChild(makeTextInputRow('Heading', block.heading || '', val => {
    const next = val.trim();
    commitMutation(() => {
      if (next) block.heading = next;
      else if (optional) delete block.heading;
    });
  }));
}

function appendEntityFieldSelectors(card, block, entities, fieldsConfig, commitMutation, makeSelectRow) {
  const ent = entities.find(e => e.id === block.entity);
  if (!ent) return;
  const allFields = ent.fields ?? [];
  for (const cfg of fieldsConfig) {
    const filtered = cfg.filter ? allFields.filter(cfg.filter) : allFields;
    const choices = cfg.optional
      ? [['', 'None'], ...filtered.map(f => [f.id, f.label || f.id])]
      : filtered.map(f => [f.id, f.label || f.id]);
    if (!choices.length) continue;
    card.appendChild(makeSelectRow(cfg.label, choices, block[cfg.key] || '', val => {
      commitMutation(() => {
        if (val) block[cfg.key] = val;
        else if (cfg.optional) delete block[cfg.key];
      });
    }));
  }
}

export function renderVisualUiInspector(card, block, ctx) {
  const {
    entities, workflows, pages, regularPages, commitMutation, toSlug,
    makeTextInputRow, makeSelectRow, makeCheckRow, makeCheckGridRow, makeDivider, makeSectionHead
  } = ctx;

  switch (block.type) {
    case 'kanban-board': {
      appendHeadingField(card, block, commitMutation, makeTextInputRow);
      if (workflows.length) {
        card.appendChild(makeSelectRow('Workflow source', workflows.map(w => [w.id, w.heading || w.id]), block.source, val => {
          commitMutation(() => {
            block.source = val;
            delete block.columns;
            delete block.fields;
            delete block.detailPage;
          });
        }));
      }
      const wf = workflows.find(w => w.id === block.source);
      if (wf) {
        if (wf.states?.length) {
          card.appendChild(makeCheckGridRow('Board columns (all if empty)', wf.states.map(s => [s.id, s.label || s.id]), block.columns || [], next => {
            commitMutation(() => {
              if (next.length) block.columns = next;
              else delete block.columns;
            });
          }));
        }
        const wfFields = wfFieldsOf(wf);
        if (wfFields.length) {
          card.appendChild(makeCheckGridRow('Card chip fields', wfFields, block.fields || [], next => {
            commitMutation(() => {
              if (next.length) block.fields = next;
              else delete block.fields;
            });
          }));
        }
        const detailPages = pages.filter(p => p.recordSource === wf.id);
        card.appendChild(makeSelectRow('Card detail page', [['', 'None'], ...detailPages.map(p => [p.id, p.title || p.id])], block.detailPage || '', val => {
          commitMutation(() => {
            if (val) block.detailPage = val;
            else delete block.detailPage;
          });
        }));
      }
      card.appendChild(makeSelectRow('Queue link page', [['', 'None'], ...regularPages.map(p => [p.id, p.title || p.id])], block.queuePage || '', val => {
        commitMutation(() => {
          if (val) block.queuePage = val;
          else delete block.queuePage;
        });
      }));
      return true;
    }

    case 'schedule-view': {
      appendHeadingField(card, block, commitMutation, makeTextInputRow);
      if (entities.length) {
        card.appendChild(makeSelectRow('Entity', entities.map(e => [e.id, e.label || e.id]), block.entity, val => {
          const nextEnt = entities.find(e => e.id === val);
          const dateF = nextEnt?.fields?.find(f => f.type === 'date')?.id;
          commitMutation(() => {
            block.entity = val;
            if (nextEnt?.fields?.length) {
              block.titleField = nextEnt.fields[0].id;
              if (dateF) block.dateField = dateF;
            }
            delete block.startField;
            delete block.durationField;
            delete block.resourceField;
          });
        }));
      }
      appendEntityFieldSelectors(card, block, entities, [
        { key: 'titleField', label: 'Title field' },
        { key: 'dateField', label: 'Date field', filter: f => f.type === 'date' },
        { key: 'startField', label: 'Start time field', filter: f => f.type === 'time', optional: true },
        { key: 'durationField', label: 'Duration hours field', filter: f => f.type === 'number', optional: true },
        { key: 'resourceField', label: 'Resource lane field', optional: true }
      ], commitMutation, makeSelectRow);
      card.appendChild(makeSelectRow('Zoom scale', ['hour', 'day', 'week', 'month'], block.zoom || 'day', val => {
        commitMutation(() => { block.zoom = val; });
      }));
      card.appendChild(makeCheckRow('Highlight critical path', Boolean(block.showCriticalPath), checked => {
        commitMutation(() => {
          if (checked) block.showCriticalPath = true;
          else delete block.showCriticalPath;
        });
      }));
      return true;
    }

    case 'calendar-view': {
      appendHeadingField(card, block, commitMutation, makeTextInputRow);
      if (entities.length) {
        card.appendChild(makeSelectRow('Entity', entities.map(e => [e.id, e.label || e.id]), block.entity, val => {
          const nextEnt = entities.find(e => e.id === val);
          const dateF = nextEnt?.fields?.find(f => f.type === 'date')?.id;
          commitMutation(() => {
            block.entity = val;
            if (nextEnt?.fields?.length) {
              block.titleField = nextEnt.fields[0].id;
              if (dateF) block.dateField = dateF;
            }
            delete block.startField;
            delete block.durationField;
            delete block.locationField;
          });
        }));
      }
      appendEntityFieldSelectors(card, block, entities, [
        { key: 'titleField', label: 'Title field' },
        { key: 'dateField', label: 'Date field', filter: f => f.type === 'date' },
        { key: 'startField', label: 'Start time field', filter: f => f.type === 'time', optional: true },
        { key: 'durationField', label: 'Duration hours field', filter: f => f.type === 'number', optional: true },
        { key: 'locationField', label: 'Location field', optional: true }
      ], commitMutation, makeSelectRow);
      card.appendChild(makeSelectRow('Default view', ['month', 'week', 'day', 'agenda'], block.view || 'month', val => {
        commitMutation(() => { block.view = val; });
      }));
      return true;
    }

    case 'timeline-view': {
      appendHeadingField(card, block, commitMutation, makeTextInputRow);
      const isWf = Boolean(block.source);
      const modeChoices = [...(workflows.length ? [['workflow', 'Workflow activity']] : []), ...(entities.length ? [['entity', 'Entity date records']] : [])];
      if (modeChoices.length > 1) {
        card.appendChild(makeSelectRow('Source type', modeChoices, isWf ? 'workflow' : 'entity', val => {
          commitMutation(() => {
            delete block.fields;
            delete block.detailPage;
            delete block.dateField;
            delete block.titleField;
            delete block.actorField;
            if (val === 'workflow' && workflows.length) {
              delete block.entitySource;
              block.source = workflows[0].id;
            } else if (entities.length) {
              delete block.source;
              const ent = entities[0];
              block.entitySource = ent.id;
              const dateF = ent.fields?.find(f => f.type === 'date')?.id;
              if (dateF) block.dateField = dateF;
            }
          });
        }));
      }
      if (block.source && workflows.length) {
        card.appendChild(makeSelectRow('Workflow', workflows.map(w => [w.id, w.heading || w.id]), block.source, val => {
          commitMutation(() => { block.source = val; delete block.fields; delete block.detailPage; });
        }));
        const wf = workflows.find(w => w.id === block.source);
        const wfFields = wfFieldsOf(wf);
        if (wfFields.length) {
          card.appendChild(makeCheckGridRow('Metadata fields (max 6)', wfFields, block.fields || [], next => {
            commitMutation(() => {
              if (next.length) block.fields = next.slice(0, 6);
              else delete block.fields;
            });
          }));
        }
        const detailPages = pages.filter(p => p.recordSource === block.source);
        card.appendChild(makeSelectRow('Record detail page', [['', 'None'], ...detailPages.map(p => [p.id, p.title || p.id])], block.detailPage || '', val => {
          commitMutation(() => {
            if (val) block.detailPage = val;
            else delete block.detailPage;
          });
        }));
      } else if (block.entitySource && entities.length) {
        card.appendChild(makeSelectRow('Entity', entities.map(e => [e.id, e.label || e.id]), block.entitySource, val => {
          const nextEnt = entities.find(e => e.id === val);
          const dateF = nextEnt?.fields?.find(f => f.type === 'date')?.id;
          commitMutation(() => {
            block.entitySource = val;
            if (dateF) block.dateField = dateF;
            delete block.titleField;
            delete block.actorField;
            delete block.fields;
          });
        }));
        const ent = entities.find(e => e.id === block.entitySource);
        const entFields = ent?.fields ?? [];
        const dateChoices = entFields.filter(f => f.type === 'date').map(f => [f.id, f.label || f.id]);
        if (dateChoices.length) {
          card.appendChild(makeSelectRow('Date field', dateChoices, block.dateField || dateChoices[0][0], val => {
            commitMutation(() => { block.dateField = val; });
          }));
        }
        card.appendChild(makeSelectRow('Title field', [['', 'Record label'], ...entFields.map(f => [f.id, f.label || f.id])], block.titleField || '', val => {
          commitMutation(() => {
            if (val) block.titleField = val;
            else delete block.titleField;
          });
        }));
        card.appendChild(makeSelectRow('Actor field', [['', 'None'], ...entFields.map(f => [f.id, f.label || f.id])], block.actorField || '', val => {
          commitMutation(() => {
            if (val) block.actorField = val;
            else delete block.actorField;
          });
        }));
      }
      card.appendChild(makeCheckRow('Group entries by date', block.groupByDate !== false, checked => {
        commitMutation(() => { block.groupByDate = checked; });
      }));
      return true;
    }

    case 'chart-panel': {
      appendHeadingField(card, block, commitMutation, makeTextInputRow);
      if (block.source && workflows.length) {
        card.appendChild(makeSelectRow('Workflow source', workflows.map(w => [w.id, w.heading || w.id]), block.source, val => {
          commitMutation(() => { block.source = val; delete block.groupBy; delete block.sum; delete block.currency; });
        }));
      } else if (block.entitySource && entities.length) {
        card.appendChild(makeSelectRow('Entity source', entities.map(e => [e.id, e.label || e.id]), block.entitySource, val => {
          commitMutation(() => { block.entitySource = val; delete block.groupBy; delete block.sum; delete block.currency; });
        }));
      }
      const wf = block.source ? workflows.find(w => w.id === block.source) : null;
      const ent = block.entitySource ? entities.find(e => e.id === block.entitySource) : null;
      const sourceFields = wf ? wfFieldsOf(wf) : (ent?.fields ?? []);
      const numFields = wf ? (wf.numberFields ?? []) : (ent?.fields?.filter(f => f.type === 'number') ?? []);
      card.appendChild(makeSelectRow('Group by field', [['', wf ? 'Workflow status' : 'First field'], ...sourceFields.map(f => [f.id, f.label || f.id])], block.groupBy || '', val => {
        commitMutation(() => {
          if (val) block.groupBy = val;
          else delete block.groupBy;
        });
      }));
      if (numFields.length) {
        card.appendChild(makeSelectRow('Metric', [['', 'Record count'], ...numFields.map(f => [f.id, 'Sum ' + (f.label || f.id)])], block.sum || '', val => {
          commitMutation(() => {
            if (val) block.sum = val;
            else { delete block.sum; delete block.currency; }
          });
        }));
        if (block.sum) {
          card.appendChild(makeSelectRow('Currency format', [['', 'Plain number'], ['USD', 'USD'], ['EUR', 'EUR'], ['GBP', 'GBP']], block.currency || '', val => {
            commitMutation(() => {
              if (val) block.currency = val;
              else delete block.currency;
            });
          }));
        }
      }
      card.appendChild(makeSelectRow('Chart style', [['bar', 'Bar'], ['horizontalBar', 'Horizontal bar'], ['donut', 'Donut'], ['pie', 'Pie']], block.kind || 'bar', val => {
        commitMutation(() => { block.kind = val; });
      }));
      return true;
    }

    case 'deck-panel': {
      card.appendChild(makeTextInputRow('Deck ID', block.id, val => {
        const next = val.trim();
        if (next) commitMutation(() => { block.id = next; });
      }));
      appendHeadingField(card, block, commitMutation, makeTextInputRow);
      card.appendChild(makeDivider());
      const widgets = block.widgets ?? [];
      card.appendChild(makeSectionHead('Widgets (' + widgets.length + '/8)', widgets.length < 8 && (workflows.length || entities.length) ? '+ Add widget' : null, () => {
        commitMutation(() => {
          block.widgets ??= [];
          const wid = toSlug('widget-' + (widgets.length + 1), new Set(widgets.map(w => w.id)), 'widget');
          const srcProp = workflows.length ? { source: workflows[0].id } : { entitySource: entities[0].id };
          block.widgets.push({ id: wid, type: 'chart', title: 'New widget', ...srcProp, kind: 'bar' });
        });
      }));
      const list = document.createElement('div');
      list.className = 'sub-list';
      widgets.forEach((w, idx) => {
        const box = document.createElement('div');
        box.className = 'sub-card';
        box.appendChild(makeSectionHead('Widget ' + (idx + 1), widgets.length > 1 ? 'Remove' : null, () => {
          commitMutation(() => { block.widgets.splice(idx, 1); });
        }));
        box.appendChild(makeTextInputRow('Title', w.title, val => {
          const next = val.trim();
          if (next) commitMutation(() => { w.title = next; });
        }));
        box.appendChild(makeSelectRow('Widget type', [['chart', 'Chart'], ['table', 'Table'], ['kpi', 'KPI']], w.type, val => {
          commitMutation(() => {
            w.type = val;
            if (val === 'chart') w.kind ||= 'bar';
            else delete w.kind;
          });
        }));
        if (w.type === 'chart') {
          box.appendChild(makeSelectRow('Chart style', [['bar', 'Bar'], ['horizontalBar', 'Horizontal bar'], ['donut', 'Donut'], ['pie', 'Pie']], w.kind || 'bar', val => {
            commitMutation(() => { w.kind = val; });
          }));
        }
        list.appendChild(box);
      });
      card.appendChild(list);
      return true;
    }

    case 'query-builder': {
      card.appendChild(makeTextInputRow('Query ID', block.id, val => {
        const next = val.trim();
        if (next) commitMutation(() => { block.id = next; });
      }));
      appendHeadingField(card, block, commitMutation, makeTextInputRow);
      if (block.source && workflows.length) {
        card.appendChild(makeSelectRow('Workflow', workflows.map(w => [w.id, w.heading || w.id]), block.source, val => {
          commitMutation(() => { block.source = val; delete block.fields; delete block.columns; delete block.detailPage; });
        }));
        const wf = workflows.find(w => w.id === block.source);
        const wfFields = wfFieldsOf(wf);
        if (wfFields.length) {
          card.appendChild(makeCheckGridRow('Filter fields', [{ id: 'text', label: wf.fieldLabel || 'Title' }, { id: 'state', label: 'Status' }, ...wfFields], block.fields || [], next => {
            commitMutation(() => { if (next.length) block.fields = next; else delete block.fields; });
          }));
          card.appendChild(makeCheckGridRow('Result columns', wfFields, block.columns || [], next => {
            commitMutation(() => { if (next.length) block.columns = next; else delete block.columns; });
          }));
        }
        const detailPages = pages.filter(p => p.recordSource === block.source);
        card.appendChild(makeSelectRow('Detail page', [['', 'None'], ...detailPages.map(p => [p.id, p.title || p.id])], block.detailPage || '', val => {
          commitMutation(() => { if (val) block.detailPage = val; else delete block.detailPage; });
        }));
      } else if (block.entitySource && entities.length) {
        card.appendChild(makeSelectRow('Entity', entities.map(e => [e.id, e.label || e.id]), block.entitySource, val => {
          commitMutation(() => { block.entitySource = val; delete block.fields; delete block.columns; });
        }));
        const ent = entities.find(e => e.id === block.entitySource);
        if (ent?.fields?.length) {
          card.appendChild(makeCheckGridRow('Filter fields', ent.fields, block.fields || [], next => {
            commitMutation(() => { if (next.length) block.fields = next; else delete block.fields; });
          }));
          card.appendChild(makeCheckGridRow('Result columns', ent.fields, block.columns || [], next => {
            commitMutation(() => { if (next.length) block.columns = next; else delete block.columns; });
          }));
        }
      }
      return true;
    }

    case 'data-ingest': {
      card.appendChild(makeTextInputRow('Action ID', block.id, val => {
        const next = val.trim();
        if (next) commitMutation(() => { block.id = next; });
      }));
      appendHeadingField(card, block, commitMutation, makeTextInputRow);
      if (entities.length) {
        card.appendChild(makeSelectRow('Target entity', entities.map(e => [e.id, e.label || e.id]), block.entity, val => {
          commitMutation(() => { block.entity = val; });
        }));
      }
      card.appendChild(makeTextInputRow('Intro note', block.intro || '', val => {
        const next = val.trim();
        commitMutation(() => { if (next) block.intro = next; else delete block.intro; });
      }));
      card.appendChild(makeTextInputRow('Sample CSV', block.sampleCsv || '', val => {
        const next = val.trim();
        commitMutation(() => { if (next) block.sampleCsv = next; else delete block.sampleCsv; });
      }, { multiline: true }));
      return true;
    }

    case 'tabs-panel': {
      appendHeadingField(card, block, commitMutation, makeTextInputRow, true);
      const items = block.items ?? [];
      if (items.length) {
        card.appendChild(makeSelectRow('Initial active tab', [['', 'First tab'], ...items.map(i => [i.id, i.label || i.id])], block.activeId || '', val => {
          commitMutation(() => { if (val) block.activeId = val; else delete block.activeId; });
        }));
      }
      card.appendChild(makeSelectRow('Keyboard activation', [['automatic', 'Automatic on arrow keys'], ['manual', 'Manual (Enter/Space)']], block.activation || 'automatic', val => {
        commitMutation(() => { block.activation = val; });
      }));
      card.appendChild(makeDivider());
      card.appendChild(makeSectionHead('Tabs (' + items.length + '/12)', items.length < 12 ? '+ Add tab' : null, () => {
        commitMutation(() => {
          block.items ??= [];
          const tid = toSlug('tab-' + (items.length + 1), new Set(items.map(i => i.id)), 'tab');
          block.items.push({ id: tid, label: 'New tab', content: 'Add section details.' });
        });
      }));
      const list = document.createElement('div');
      list.className = 'sub-list';
      items.forEach((item, idx) => {
        const box = document.createElement('div');
        box.className = 'sub-card';
        box.appendChild(makeSectionHead('Tab ' + (idx + 1), items.length > 1 ? 'Remove' : null, () => {
          commitMutation(() => {
            if (block.activeId === item.id) delete block.activeId;
            block.items.splice(idx, 1);
          });
        }));
        box.appendChild(makeTextInputRow('Label', item.label, val => {
          const next = val.trim();
          if (next) commitMutation(() => { item.label = next; });
        }));
        box.appendChild(makeTextInputRow('Badge', item.badge || '', val => {
          const next = val.trim();
          commitMutation(() => { if (next) item.badge = next; else delete item.badge; });
        }));
        box.appendChild(makeTextInputRow('Content', item.content, val => {
          const next = val.trim();
          if (next) commitMutation(() => { item.content = next; });
        }, { multiline: true }));
        list.appendChild(box);
      });
      card.appendChild(list);
      return true;
    }

    case 'accordion-panel': {
      appendHeadingField(card, block, commitMutation, makeTextInputRow);
      card.appendChild(makeCheckRow('Allow one open panel at a time (exclusive)', Boolean(block.exclusive), checked => {
        commitMutation(() => { block.exclusive = checked; });
      }));
      card.appendChild(makeCheckRow('Show expand/collapse all button', Boolean(block.showToggleAll), checked => {
        commitMutation(() => { block.showToggleAll = checked; });
      }));
      card.appendChild(makeDivider());
      const items = block.items ?? [];
      card.appendChild(makeSectionHead('Items (' + items.length + '/20)', items.length < 20 ? '+ Add item' : null, () => {
        commitMutation(() => {
          block.items ??= [];
          const aid = toSlug('item-' + (items.length + 1), new Set(items.map(i => i.id)), 'item');
          block.items.push({ id: aid, summary: 'New question', content: 'Add guidance details.' });
        });
      }));
      const list = document.createElement('div');
      list.className = 'sub-list';
      items.forEach((item, idx) => {
        const box = document.createElement('div');
        box.className = 'sub-card';
        box.appendChild(makeSectionHead('Item ' + (idx + 1), items.length > 1 ? 'Remove' : null, () => {
          commitMutation(() => { block.items.splice(idx, 1); });
        }));
        box.appendChild(makeTextInputRow('Summary', item.summary, val => {
          const next = val.trim();
          if (next) commitMutation(() => { item.summary = next; });
        }));
        box.appendChild(makeTextInputRow('Content', item.content, val => {
          const next = val.trim();
          if (next) commitMutation(() => { item.content = next; });
        }, { multiline: true }));
        box.appendChild(makeCheckRow('Open initially', Boolean(item.open), checked => {
          commitMutation(() => {
            if (checked) item.open = true;
            else delete item.open;
          });
        }));
        list.appendChild(box);
      });
      card.appendChild(list);
      return true;
    }

    case 'stepper-panel': {
      appendHeadingField(card, block, commitMutation, makeTextInputRow, true);
      card.appendChild(makeSelectRow('Orientation', ['horizontal', 'vertical'], block.orientation || 'horizontal', val => {
        commitMutation(() => { block.orientation = val; });
      }));
      const steps = block.steps ?? [];
      if (steps.length) {
        card.appendChild(makeSelectRow('Current step', [['', 'Auto'], ...steps.map(s => [s.id, s.label || s.id])], block.activeId || '', val => {
          commitMutation(() => { if (val) block.activeId = val; else delete block.activeId; });
        }));
      }
      card.appendChild(makeDivider());
      card.appendChild(makeSectionHead('Steps (' + steps.length + '/10)', steps.length < 10 ? '+ Add step' : null, () => {
        commitMutation(() => {
          block.steps ??= [];
          const sid = toSlug('step-' + (steps.length + 1), new Set(steps.map(s => s.id)), 'step');
          block.steps.push({ id: sid, label: 'Next step', status: 'upcoming' });
        });
      }));
      const list = document.createElement('div');
      list.className = 'sub-list';
      steps.forEach((step, idx) => {
        const box = document.createElement('div');
        box.className = 'sub-card';
        box.appendChild(makeSectionHead('Step ' + (idx + 1), steps.length > 1 ? 'Remove' : null, () => {
          commitMutation(() => {
            if (block.activeId === step.id) delete block.activeId;
            block.steps.splice(idx, 1);
          });
        }));
        box.appendChild(makeTextInputRow('Label', step.label, val => {
          const next = val.trim();
          if (next) commitMutation(() => { step.label = next; });
        }));
        box.appendChild(makeTextInputRow('Description', step.description || '', val => {
          const next = val.trim();
          commitMutation(() => { if (next) step.description = next; else delete step.description; });
        }));
        box.appendChild(makeSelectRow('Status', ['completed', 'current', 'upcoming', 'error'], step.status || 'upcoming', val => {
          commitMutation(() => { step.status = val; });
        }));
        box.appendChild(makeSelectRow('Link page', [['', 'None'], ...regularPages.map(p => [p.id, p.title || p.id])], step.page || '', val => {
          commitMutation(() => { if (val) step.page = val; else delete step.page; });
        }));
        list.appendChild(box);
      });
      card.appendChild(list);
      return true;
    }

    case 'tree-view': {
      appendHeadingField(card, block, commitMutation, makeTextInputRow);
      if (entities.length) {
        card.appendChild(makeSelectRow('Entity', entities.map(e => [e.id, e.label || e.id]), block.entity, val => {
          const nextEnt = entities.find(e => e.id === val);
          commitMutation(() => {
            block.entity = val;
            if (nextEnt?.fields?.length) {
              block.labelField = nextEnt.fields[0].id;
              block.groupBy = nextEnt.fields[1]?.id || nextEnt.fields[0].id;
            }
            delete block.badgeField;
          });
        }));
      }
      appendEntityFieldSelectors(card, block, entities, [
        { key: 'groupBy', label: 'Group by field' },
        { key: 'labelField', label: 'Leaf label field' },
        { key: 'badgeField', label: 'Badge field', optional: true }
      ], commitMutation, makeSelectRow);
      card.appendChild(makeCheckRow('Expand groups by default', block.expandedByDefault !== false, checked => {
        commitMutation(() => { block.expandedByDefault = checked; });
      }));
      return true;
    }

    case 'command-palette': {
      appendHeadingField(card, block, commitMutation, makeTextInputRow, true);
      card.appendChild(makeTextInputRow('Trigger button label', block.triggerLabel || '', val => {
        const next = val.trim();
        commitMutation(() => { if (next) block.triggerLabel = next; else delete block.triggerLabel; });
      }));
      card.appendChild(makeTextInputRow('Search placeholder', block.placeholder || '', val => {
        const next = val.trim();
        commitMutation(() => { if (next) block.placeholder = next; else delete block.placeholder; });
      }));
      card.appendChild(makeCheckRow('Include all app navigation pages', block.includePages !== false, checked => {
        commitMutation(() => { block.includePages = checked; });
      }));
      card.appendChild(makeDivider());
      const items = block.items ?? [];
      card.appendChild(makeSectionHead('Custom shortcuts (' + items.length + '/24)', items.length < 24 && regularPages.length ? '+ Add shortcut' : null, () => {
        commitMutation(() => {
          block.items ??= [];
          const cid = toSlug('cmd-' + (items.length + 1), new Set(items.map(i => i.id)), 'cmd');
          block.items.push({ id: cid, label: 'Open ' + regularPages[0].title, page: regularPages[0].id });
        });
      }));
      const list = document.createElement('div');
      list.className = 'sub-list';
      items.forEach((item, idx) => {
        const box = document.createElement('div');
        box.className = 'sub-card';
        box.appendChild(makeSectionHead('Shortcut ' + (idx + 1), 'Remove', () => {
          commitMutation(() => {
            block.items.splice(idx, 1);
            if (!block.items.length) delete block.items;
          });
        }));
        box.appendChild(makeTextInputRow('Label', item.label, val => {
          const next = val.trim();
          if (next) commitMutation(() => { item.label = next; });
        }));
        box.appendChild(makeSelectRow('Page', regularPages.map(p => [p.id, p.title || p.id]), item.page, val => {
          commitMutation(() => { item.page = val; });
        }));
        box.appendChild(makeTextInputRow('Key hint', item.shortcut || '', val => {
          const next = val.trim();
          commitMutation(() => { if (next) item.shortcut = next; else delete item.shortcut; });
        }));
        list.appendChild(box);
      });
      card.appendChild(list);
      return true;
    }

    case 'dialog-panel': {
      appendHeadingField(card, block, commitMutation, makeTextInputRow, true);
      card.appendChild(makeTextInputRow('Trigger button label', block.triggerLabel, val => {
        const next = val.trim();
        if (next) commitMutation(() => { block.triggerLabel = next; });
      }));
      card.appendChild(makeSelectRow('Overlay variant', ['drawer-end', 'drawer-start', 'modal'], block.variant || 'drawer-end', val => {
        commitMutation(() => { block.variant = val; });
      }));
      card.appendChild(makeTextInputRow('Dialog title', block.title, val => {
        const next = val.trim();
        if (next) commitMutation(() => { block.title = next; });
      }));
      card.appendChild(makeTextInputRow('Body copy', block.body, val => {
        const next = val.trim();
        if (next) commitMutation(() => { block.body = next; });
      }, { multiline: true }));
      if (regularPages.length) {
        card.appendChild(makeSelectRow('Primary action page', [['', 'None'], ...regularPages.map(p => [p.id, p.title || p.id])], block.primaryAction?.page || '', val => {
          commitMutation(() => {
            if (!val) delete block.primaryAction;
            else block.primaryAction = { label: block.primaryAction?.label || 'Open page', page: val };
          });
        }));
        if (block.primaryAction) {
          card.appendChild(makeTextInputRow('Primary action label', block.primaryAction.label, val => {
            const next = val.trim();
            if (next) commitMutation(() => { block.primaryAction.label = next; });
          }));
        }
      }
      return true;
    }

    case 'action-menu': {
      appendHeadingField(card, block, commitMutation, makeTextInputRow, true);
      card.appendChild(makeTextInputRow('Trigger label', block.triggerLabel, val => {
        const next = val.trim();
        if (next) commitMutation(() => { block.triggerLabel = next; });
      }));
      card.appendChild(makeDivider());
      const items = block.items ?? [];
      card.appendChild(makeSectionHead('Menu items (' + items.length + '/16)', items.length < 16 && regularPages.length ? '+ Add item' : null, () => {
        commitMutation(() => {
          block.items ??= [];
          const mid = toSlug('item-' + (items.length + 1), new Set(items.map(i => i.id)), 'item');
          block.items.push({ id: mid, label: 'Open ' + regularPages[0].title, page: regularPages[0].id });
        });
      }));
      const list = document.createElement('div');
      list.className = 'sub-list';
      items.forEach((item, idx) => {
        const box = document.createElement('div');
        box.className = 'sub-card';
        box.appendChild(makeSectionHead('Item ' + (idx + 1), items.length > 1 ? 'Remove' : null, () => {
          commitMutation(() => { block.items.splice(idx, 1); });
        }));
        box.appendChild(makeTextInputRow('Label', item.label, val => {
          const next = val.trim();
          if (next) commitMutation(() => { item.label = next; });
        }));
        box.appendChild(makeSelectRow('Target page', regularPages.map(p => [p.id, p.title || p.id]), item.page, val => {
          commitMutation(() => { item.page = val; });
        }));
        box.appendChild(makeTextInputRow('Shortcut', item.shortcut || '', val => {
          const next = val.trim();
          commitMutation(() => { if (next) item.shortcut = next; else delete item.shortcut; });
        }));
        box.appendChild(makeCheckRow('Danger highlight', Boolean(item.danger), checked => {
          commitMutation(() => {
            if (checked) item.danger = true;
            else delete item.danger;
          });
        }));
        list.appendChild(box);
      });
      card.appendChild(list);
      return true;
    }

    case 'split-pane': {
      card.appendChild(makeTextInputRow('Split ID', block.id, val => {
        const next = val.trim();
        if (next) commitMutation(() => { block.id = next; });
      }));
      appendHeadingField(card, block, commitMutation, makeTextInputRow, true);
      card.appendChild(makeSelectRow('Orientation', ['horizontal', 'vertical'], block.orientation || 'horizontal', val => {
        commitMutation(() => { block.orientation = val; });
      }));
      card.appendChild(makeTextInputRow('Initial ratio (0.2 to 0.8)', String(block.initialRatio ?? 0.5), val => {
        const num = Number.parseFloat(val);
        if (Number.isFinite(num) && num >= 0.2 && num <= 0.8) {
          commitMutation(() => { block.initialRatio = Math.round(num * 100) / 100; });
        }
      }, { type: 'number', min: 0.2, max: 0.8 }));
      card.appendChild(makeTextInputRow('Primary pane title', block.primaryTitle, val => {
        const next = val.trim();
        if (next) commitMutation(() => { block.primaryTitle = next; });
      }));
      card.appendChild(makeTextInputRow('Primary pane text', block.primaryText, val => {
        const next = val.trim();
        if (next) commitMutation(() => { block.primaryText = next; });
      }, { multiline: true }));
      card.appendChild(makeTextInputRow('Secondary pane title', block.secondaryTitle, val => {
        const next = val.trim();
        if (next) commitMutation(() => { block.secondaryTitle = next; });
      }));
      card.appendChild(makeTextInputRow('Secondary pane text', block.secondaryText, val => {
        const next = val.trim();
        if (next) commitMutation(() => { block.secondaryText = next; });
      }, { multiline: true }));
      return true;
    }

    default:
      return false;
  }
}
