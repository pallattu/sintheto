const NUMBER_RULE_OPS = {
  gt: (a, b) => a > b,
  gte: (a, b) => a >= b,
  lt: (a, b) => a < b,
  lte: (a, b) => a <= b,
  eq: (a, b) => a === b
};

export const RULE_OP_LABELS = Object.freeze({
  gte: 'At least (>=)',
  gt: 'Greater than (>)',
  lte: 'At most (<=)',
  lt: 'Less than (<)',
  eq: 'Equals (=)',
  'state-is': 'State is',
  'reference-present': 'Reference exists',
  'reference-is': 'Reference equals'
});

function ensureEventList(wf, eventName) {
  wf.events ??= {};
  wf.events[eventName] ??= [];
  return wf.events[eventName];
}

function cleanEmptyEvents(wf, eventName) {
  if (wf.events?.[eventName] && !wf.events[eventName].length) delete wf.events[eventName];
  if (wf.events && !Object.keys(wf.events).length) delete wf.events;
}

export function addWorkflowRule(wf, eventName, rule) {
  if (!wf || (eventName !== 'created' && eventName !== 'transitioned')) {
    return { ok: false, error: 'Unsupported workflow event "' + eventName + '".' };
  }
  const list = ensureEventList(wf, eventName);
  list.push(rule);
  return { ok: true, index: list.length - 1 };
}

export function updateWorkflowRule(wf, eventName, index, patch) {
  const list = wf?.events?.[eventName];
  if (!Array.isArray(list) || index < 0 || index >= list.length) {
    return { ok: false, error: 'Rule not found.' };
  }
  const rule = list[index];
  if (patch.when) rule.when = { ...patch.when };
  if (rule.type === 'require' && patch.message !== undefined) {
    rule.message = String(patch.message);
  }
  if (rule.type === 'if') {
    if (patch.thenState !== undefined) {
      rule.then = [{ type: 'set-state', state: patch.thenState }];
    }
    if (patch.elseState !== undefined) {
      if (patch.elseState) rule.else = [{ type: 'set-state', state: patch.elseState }];
      else delete rule.else;
    }
  }
  if (rule.type === 'set-state' && patch.state !== undefined) {
    rule.state = patch.state;
  }
  return { ok: true, rule };
}

export function removeWorkflowRule(wf, eventName, index) {
  const list = wf?.events?.[eventName];
  if (!Array.isArray(list) || index < 0 || index >= list.length) return false;
  list.splice(index, 1);
  cleanEmptyEvents(wf, eventName);
  return true;
}

export function moveWorkflowRule(wf, eventName, index, delta) {
  const list = wf?.events?.[eventName];
  if (!Array.isArray(list)) return false;
  const target = index + delta;
  if (index < 0 || target < 0 || index >= list.length || target >= list.length) return false;
  const [item] = list.splice(index, 1);
  list.splice(target, 0, item);
  return true;
}

export function rehearseWorkflowRules(wf, eventName = 'created', sampleInput = {}, entities = []) {
  const trace = [];
  let state = sampleInput.state || wf?.initial || '';
  const values = sampleInput.values && typeof sampleInput.values === 'object' ? sampleInput.values : {};
  const entityMap = new Map((entities ?? []).map(e => [e.id, e]));

  function matches(condition) {
    if (!condition || typeof condition !== 'object') return false;
    if (condition.op === 'state-is') return state === condition.state;
    const rawVal = values[condition.field];
    if (condition.op === 'reference-present' || condition.op === 'reference-is') {
      if (typeof rawVal !== 'string' || !rawVal.trim()) return false;
      if (condition.op === 'reference-is' && rawVal !== condition.value) return false;
      const refField = (wf?.referenceFields ?? []).find(f => f.id === condition.field);
      if (!refField) return false;
      if (Array.isArray(sampleInput.existingIds?.[refField.target])) {
        return sampleInput.existingIds[refField.target].includes(rawVal);
      }
      return entityMap.has(refField.target) ? Boolean(rawVal) : false;
    }
    const opFn = NUMBER_RULE_OPS[condition.op];
    if (!opFn) return false;
    const num = typeof rawVal === 'number' ? rawVal : Number(rawVal);
    return Number.isFinite(num) && opFn(num, condition.value);
  }

  function run(actions, pathPrefix) {
    for (let i = 0; i < (actions ?? []).length; i++) {
      const action = actions[i];
      const loc = pathPrefix + '[' + i + ']';
      if (action?.type === 'require' || action?.type === 'if') {
        const matched = matches(action.when);
        trace.push({
          location: loc + '.when',
          kind: action.type,
          field: action.when?.field ?? null,
          comparison: action.when?.op ?? null,
          operand: action.when?.field ? action.when?.value : action.when?.state,
          value: action.when?.field ? values[action.when.field] : state,
          matched
        });
        if (action.type === 'require' && !matched) {
          return {
            outcome: 'rejected',
            rejected: true,
            status: 422,
            state,
            field: action.when?.field ?? null,
            message: action.message || 'Validation rule rejected this request.',
            matchedLocation: loc,
            trace
          };
        }
        if (action.type === 'if') {
          const branch = matched ? action.then : action.else;
          const res = run(branch, loc + '.' + (matched ? 'then' : 'else'));
          if (res) return res;
        }
      } else if (action?.type === 'set-state' && action.state !== state) {
        if (wf?.durable?.approvalStates?.includes(state)) {
          return {
            outcome: 'conflict',
            rejected: true,
            status: 409,
            state,
            message: 'A workflow rule cannot bypass a human approval state.',
            matchedLocation: loc,
            trace
          };
        }
        trace.push({ location: loc + '.state', kind: 'set-state', state: action.state });
        state = action.state;
      }
    }
    return null;
  }

  const actions = wf?.events?.[eventName] ?? [];
  const failure = run(actions, 'events.' + eventName);
  if (failure) return failure;
  return {
    outcome: 'ok',
    rejected: false,
    status: 200,
    state,
    message: 'Transitioned to state "' + state + '".',
    matchedLocation: null,
    trace
  };
}

function summarizeRule(rule) {
  if (!rule || typeof rule !== 'object') return 'Rule';
  const when = rule.when ?? {};
  const condText = when.op === 'state-is'
    ? 'state is ' + when.state
    : when.op === 'reference-present'
      ? when.field + ' exists'
      : (when.field ?? '?') + ' ' + (when.op ?? '?') + ' ' + (when.value ?? '');
  if (rule.type === 'require') return 'Require: ' + condText;
  if (rule.type === 'if') {
    const thenState = rule.then?.[0]?.state ?? '?';
    const elseState = rule.else?.[0]?.state;
    return 'If ' + condText + ' -> ' + thenState + (elseState ? ' (else ' + elseState + ')' : '');
  }
  if (rule.type === 'set-state') return 'Set state -> ' + rule.state;
  return rule.type || 'Rule';
}

export function renderWorkflowRulesEditor(container, wf, entities, ctx) {
  const { commitMutation, setStatus, makeFieldRow, makeTextInputRow, makeSelectRow, makeDivider, makeSectionHead } = ctx;
  const numFields = wf.numberFields ?? [];
  const refFields = wf.referenceFields ?? [];
  const states = wf.states ?? [];
  const stateChoices = states.map(s => [s.id, (s.label || s.id) + ' (' + s.id + ')']);
  const isProtected = Boolean(wf.access);

  const renderEventList = (eventName, titleLabel) => {
    const rules = wf.events?.[eventName] ?? [];
    if (!rules.length) return;
    container.appendChild(makeDivider());
    container.appendChild(makeSectionHead(titleLabel + ' (' + rules.length + ')'));

    rules.forEach((rule, idx) => {
      const box = document.createElement('div');
      box.className = 'rule-row';
      const head = document.createElement('div');
      head.className = 'inspector-section-head';
      const label = document.createElement('span');
      label.textContent = summarizeRule(rule);
      const btns = document.createElement('span');
      btns.className = 'toolbar-group';
      if (idx > 0) {
        const up = document.createElement('button');
        up.type = 'button';
        up.className = 'btn btn-sm';
        up.textContent = 'Up';
        up.addEventListener('click', () => commitMutation(() => moveWorkflowRule(wf, eventName, idx, -1)));
        btns.appendChild(up);
      }
      if (idx < rules.length - 1) {
        const dn = document.createElement('button');
        dn.type = 'button';
        dn.className = 'btn btn-sm';
        dn.textContent = 'Dn';
        dn.addEventListener('click', () => commitMutation(() => moveWorkflowRule(wf, eventName, idx, 1)));
        btns.appendChild(dn);
      }
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'btn btn-sm';
      rm.textContent = 'Remove';
      rm.addEventListener('click', () => {
        commitMutation(() => removeWorkflowRule(wf, eventName, idx));
        setStatus?.('Removed workflow rule.');
      });
      btns.appendChild(rm);
      head.append(label, btns);
      box.appendChild(head);

      if (rule.when && (rule.type === 'if' || rule.type === 'require')) {
        const isNum = Object.hasOwn(NUMBER_RULE_OPS, rule.when.op);
        if (isNum && numFields.length) {
          box.appendChild(makeSelectRow('Field', numFields.map(f => [f.id, f.label]), rule.when.field, val => {
            commitMutation(() => updateWorkflowRule(wf, eventName, idx, { when: { ...rule.when, field: val } }));
          }));
          box.appendChild(makeSelectRow('Comparison', Object.entries(NUMBER_RULE_OPS).map(([op]) => [op, RULE_OP_LABELS[op]]), rule.when.op, val => {
            commitMutation(() => updateWorkflowRule(wf, eventName, idx, { when: { ...rule.when, op: val } }));
          }));
          box.appendChild(makeTextInputRow('Threshold value', String(rule.when.value ?? 0), val => {
            const parsed = Number(val);
            if (Number.isFinite(parsed)) {
              commitMutation(() => updateWorkflowRule(wf, eventName, idx, { when: { ...rule.when, value: parsed } }));
            }
          }, { type: 'number' }));
        } else if (rule.when.op === 'state-is' && stateChoices.length) {
          box.appendChild(makeSelectRow('When state is', stateChoices, rule.when.state, val => {
            commitMutation(() => updateWorkflowRule(wf, eventName, idx, { when: { op: 'state-is', state: val } }));
          }));
        } else if (rule.when.op === 'reference-present' || rule.when.op === 'reference-is') {
          if (refFields.length) {
            box.appendChild(makeSelectRow('Reference field', refFields.map(f => [f.id, f.label]), rule.when.field, val => {
              commitMutation(() => updateWorkflowRule(wf, eventName, idx, { when: { ...rule.when, field: val } }));
            }));
          }
          if (rule.when.op === 'reference-is') {
            box.appendChild(makeTextInputRow('Target record ID', rule.when.value || '', val => {
              const trimmed = val.trim();
              if (trimmed) commitMutation(() => updateWorkflowRule(wf, eventName, idx, { when: { ...rule.when, value: trimmed } }));
            }));
          }
        }
      }

      if (rule.type === 'require') {
        box.appendChild(makeTextInputRow('Validation message', rule.message || '', val => {
          const next = val.trim();
          if (next) commitMutation(() => updateWorkflowRule(wf, eventName, idx, { message: next }));
        }));
      } else if (rule.type === 'if' && stateChoices.length && !isProtected) {
        box.appendChild(makeSelectRow('Then set state', stateChoices, rule.then?.[0]?.state || wf.initial, val => {
          commitMutation(() => updateWorkflowRule(wf, eventName, idx, { thenState: val }));
        }));
        box.appendChild(makeSelectRow('Else set state', [['', 'Keep current state'], ...stateChoices], rule.else?.[0]?.state || '', val => {
          commitMutation(() => updateWorkflowRule(wf, eventName, idx, { elseState: val || '' }));
        }));
      } else if (rule.type === 'set-state' && stateChoices.length && !isProtected) {
        box.appendChild(makeSelectRow('Set state', stateChoices, rule.state || wf.initial, val => {
          commitMutation(() => updateWorkflowRule(wf, eventName, idx, { state: val }));
        }));
      }

      container.appendChild(box);
    });
  };

  renderEventList('created', 'On create routing rules');
  renderEventList('transitioned', 'On transition rules');

  // Add new rule form
  if ((numFields.length || refFields.length) && states.length > 1) {
    const ruleBox = document.createElement('div');
    ruleBox.className = 'sub-card';
    const rEvent = document.createElement('select');
    for (const [val, txt] of [['created', 'On create'], ['transitioned', 'On transition']]) {
      const opt = document.createElement('option');
      opt.value = val; opt.textContent = txt; rEvent.appendChild(opt);
    }
    const rKind = document.createElement('select');
    const kindChoices = isProtected ? [['require', 'Validation rule (require)']] : [['if', 'Routing branch (if / else)'], ['require', 'Validation rule (require)']];
    for (const [val, txt] of kindChoices) {
      const opt = document.createElement('option');
      opt.value = val; opt.textContent = txt; rKind.appendChild(opt);
    }
    const rField = document.createElement('select');
    rField.id = 'new-rule-field';
    for (const nf of numFields) {
      const opt = document.createElement('option');
      opt.value = nf.id; opt.textContent = nf.label; rField.appendChild(opt);
    }
    const rOp = document.createElement('select');
    rOp.id = 'new-rule-op';
    for (const op of ['gte', 'gt', 'lte', 'lt', 'eq']) {
      const opt = document.createElement('option');
      opt.value = op; opt.textContent = RULE_OP_LABELS[op]; rOp.appendChild(opt);
    }
    const rVal = document.createElement('input');
    rVal.id = 'new-rule-val'; rVal.type = 'number'; rVal.value = '500';
    const rMsg = document.createElement('input');
    rMsg.type = 'text'; rMsg.placeholder = 'Enter a valid amount.';
    const rTarget = document.createElement('select');
    rTarget.id = 'new-rule-target';
    const rElse = document.createElement('select');
    const noneOpt = document.createElement('option');
    noneOpt.value = ''; noneOpt.textContent = 'Keep initial state'; rElse.appendChild(noneOpt);
    for (const st of states) {
      const o1 = document.createElement('option');
      o1.value = st.id; o1.textContent = st.label + ' (' + st.id + ')'; rTarget.appendChild(o1);
      const o2 = document.createElement('option');
      o2.value = st.id; o2.textContent = st.label + ' (' + st.id + ')'; rElse.appendChild(o2);
    }

    const msgRow = makeFieldRow('Validation message', rMsg);
    const thenRow = makeFieldRow('Then set state', rTarget);
    const elseRow = makeFieldRow('Else set state', rElse);
    const syncKind = () => {
      const isReq = rKind.value === 'require';
      msgRow.hidden = !isReq;
      thenRow.hidden = isReq;
      elseRow.hidden = isReq;
    };
    rKind.addEventListener('change', syncKind);
    syncKind();

    const addRuleBtn = document.createElement('button');
    addRuleBtn.type = 'button';
    addRuleBtn.className = 'btn btn-primary btn-sm';
    addRuleBtn.textContent = '+ Add routing rule';
    addRuleBtn.addEventListener('click', () => {
      const numVal = Number(rVal.value);
      if (!Number.isFinite(numVal)) return;
      const when = { op: rOp.value, field: rField.value, value: numVal };
      const nextRule = rKind.value === 'require'
        ? { type: 'require', when, message: rMsg.value.trim() || 'Value does not meet the rule.' }
        : {
            type: 'if',
            when,
            then: [{ type: 'set-state', state: rTarget.value }],
            ...(rElse.value ? { else: [{ type: 'set-state', state: rElse.value }] } : {})
          };
      commitMutation(() => addWorkflowRule(wf, rEvent.value, nextRule));
      setStatus?.('Added ' + rKind.value + ' rule.');
    });
    ruleBox.append(
      makeFieldRow('Event', rEvent),
      makeFieldRow('Rule type', rKind),
      makeFieldRow('If field', rField),
      makeFieldRow('Condition', rOp),
      makeFieldRow('Threshold number', rVal),
      msgRow,
      thenRow,
      elseRow,
      addRuleBtn
    );
    container.appendChild(ruleBox);
  }

  // Inline Rehearse rules panel
  if (numFields.length && (wf.events?.created?.length || wf.events?.transitioned?.length)) {
    const rehBox = document.createElement('div');
    rehBox.className = 'sub-card rule-rehearse-card';
    rehBox.appendChild(makeSectionHead('Rehearse rules'));
    const inputs = new Map();
    for (const nf of numFields) {
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.step = 'any';
      inp.value = '5000';
      inputs.set(nf.id, inp);
      rehBox.appendChild(makeFieldRow(nf.label + ' (sample)', inp));
    }
    const resultEl = document.createElement('div');
    resultEl.className = 'inspector-note';
    const runBtn = document.createElement('button');
    runBtn.type = 'button';
    runBtn.className = 'btn btn-sm';
    runBtn.textContent = 'Run rehearsal';
    runBtn.addEventListener('click', () => {
      const values = {};
      for (const [id, inp] of inputs) values[id] = Number(inp.value);
      const outcome = rehearseWorkflowRules(wf, 'created', { state: wf.initial, values }, entities);
      resultEl.textContent = outcome.message + (outcome.trace.length ? ' (' + outcome.trace.length + ' steps evaluated)' : '');
      resultEl.className = 'rule-rehearse-result ' + (outcome.rejected ? 'is-rejected' : 'is-ok');
    });
    rehBox.append(runBtn, resultEl);
    container.appendChild(rehBox);
  }
}
