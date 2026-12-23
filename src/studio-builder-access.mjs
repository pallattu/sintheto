import { collectWorkflows } from './studio-builder-state.mjs';

const ROLE_SLUG_RE = /^[a-z][a-z0-9-]{0,47}$/;

export function normalizeRoleList(input) {
  const raw = Array.isArray(input) ? input : String(input ?? '').split(',');
  const roles = [];
  const seen = new Set();
  for (const item of raw) {
    const clean = String(item ?? '').trim().toLowerCase();
    if (!clean || !ROLE_SLUG_RE.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    roles.push(clean);
    if (roles.length >= 16) break;
  }
  return roles;
}

export function collectBlueprintRoles(app) {
  const roles = new Set();
  for (const r of app?.access?.readRoles ?? []) roles.add(r);
  for (const r of app?.access?.writeRoles ?? []) roles.add(r);
  for (const { block } of collectWorkflows(app)) {
    for (const r of block?.access?.submitRoles ?? []) roles.add(r);
    for (const r of block?.access?.reviewRoles ?? []) roles.add(r);
  }
  return [...roles].sort();
}

export function setAppAccess(app, { readRoles, writeRoles } = {}) {
  const writes = normalizeRoleList(writeRoles);
  const reads = normalizeRoleList([...(Array.isArray(readRoles) ? readRoles : String(readRoles ?? '').split(',')), ...writes]);
  if (!reads.length && !writes.length) {
    delete app.access;
    return { ok: true, access: null };
  }
  app.access = { readRoles: reads, writeRoles: writes };
  return { ok: true, access: app.access };
}

function stripSetStateActions(actions) {
  if (!Array.isArray(actions)) return { actions: [], removed: 0 };
  let removed = 0;
  const kept = [];
  for (const action of actions) {
    if (action?.type === 'set-state') {
      removed++;
      continue;
    }
    if (action?.type === 'if') {
      const thenRes = stripSetStateActions(action.then);
      const elseRes = action.else ? stripSetStateActions(action.else) : { actions: [], removed: 0 };
      removed += thenRes.removed + elseRes.removed;
      if (!thenRes.actions.length && !elseRes.actions.length) continue;
      kept.push({
        ...action,
        then: thenRes.actions,
        ...(elseRes.actions.length ? { else: elseRes.actions } : {})
      });
      continue;
    }
    kept.push(action);
  }
  return { actions: kept, removed };
}

export function setWorkflowAccess(app, workflow, { submitRoles, reviewRoles } = {}) {
  const warnings = [];
  const submits = normalizeRoleList(submitRoles);
  const reviews = normalizeRoleList(reviewRoles);
  if (!submits.length && !reviews.length) {
    delete workflow.access;
    return { ok: true, access: null, warnings };
  }
  workflow.access = { submitRoles: submits, reviewRoles: reviews };
  // Ensure app.access grants read and write to every workflow role so the blueprint remains valid.
  const existingReads = app.access?.readRoles ?? [];
  const existingWrites = app.access?.writeRoles ?? [];
  const mergedWrites = normalizeRoleList([...existingWrites, ...submits, ...reviews]);
  const mergedReads = normalizeRoleList([...existingReads, ...mergedWrites]);
  app.access = { readRoles: mergedReads, writeRoles: mergedWrites };

  if (workflow.durable?.timers) {
    delete workflow.durable.timers;
    warnings.push('Removed automatic timers because protected workflows require human decisions.');
  }
  if (workflow.events) {
    let removedTotal = 0;
    for (const ev of ['created', 'transitioned']) {
      if (!Array.isArray(workflow.events[ev])) continue;
      const res = stripSetStateActions(workflow.events[ev]);
      removedTotal += res.removed;
      if (res.actions.length) workflow.events[ev] = res.actions;
      else delete workflow.events[ev];
    }
    if (!Object.keys(workflow.events).length) delete workflow.events;
    if (removedTotal > 0) {
      warnings.push('Removed ' + removedTotal + ' automatic set-state rule(s) incompatible with protected workflows.');
    }
  }
  return { ok: true, access: workflow.access, warnings };
}

export function evaluateRolePreview(app, role) {
  if (!role) {
    return { role: '', active: false, canReadApp: true, canWriteApp: true, workflows: [] };
  }
  const hasAppAccess = Boolean(app?.access);
  const canReadApp = !hasAppAccess || (app.access.readRoles ?? []).includes(role);
  const canWriteApp = !hasAppAccess || (app.access.writeRoles ?? []).includes(role);
  const workflows = collectWorkflows(app).map(({ block }) => {
    const wfAccess = block?.access;
    const canSubmit = canWriteApp && (!wfAccess || (wfAccess.submitRoles ?? []).includes(role));
    const canReview = canWriteApp && (!wfAccess || (wfAccess.reviewRoles ?? []).includes(role));
    return {
      id: block.id,
      heading: block.heading || block.id,
      protected: Boolean(wfAccess),
      canSubmit,
      canReview,
      preventSelfApproval: Boolean(wfAccess),
      hidden: !canReadApp || (Boolean(wfAccess) && !canSubmit && !canReview)
    };
  });
  return { role, active: true, canReadApp, canWriteApp, workflows };
}

export function renderRolePreviewBanner(preview) {
  if (!preview?.active) return null;
  const bar = document.createElement('div');
  bar.className = 'role-preview-banner ' + (preview.canReadApp ? 'is-allowed' : 'is-denied');
  bar.setAttribute('role', 'status');
  const title = document.createElement('strong');
  title.textContent = 'Previewing as role "' + preview.role + '": ';
  const detail = document.createElement('span');
  if (!preview.canReadApp) {
    detail.textContent = 'App access denied (HTTP 403). This role is not in readRoles.';
  } else {
    const parts = [preview.canWriteApp ? 'Can write app' : 'Read-only app access'];
    for (const wf of preview.workflows) {
      if (wf.hidden) parts.push(wf.heading + ': hidden');
      else {
        const caps = [];
        if (wf.canSubmit) caps.push('submit');
        if (wf.canReview) caps.push('review (no self-approval)');
        parts.push(wf.heading + ': ' + (caps.join(', ') || 'view'));
      }
    }
    detail.textContent = parts.join(' · ');
  }
  bar.append(title, detail);
  return bar;
}

export function renderRolesEditor(container, app, wf, ctx) {
  const { commitMutation, setStatus, makeTextInputRow, makeSectionHead } = ctx;
  const card = document.createElement('section');
  card.className = 'model-card';
  card.appendChild(makeSectionHead('Roles & permissions'));

  const note = document.createElement('p');
  note.className = 'inspector-note';
  note.textContent = 'Use lowercase role slugs separated by commas. Protected workflows automatically block self-approval.';
  card.appendChild(note);

  card.appendChild(makeTextInputRow(
    'App read roles',
    (app.access?.readRoles ?? []).join(', '),
    val => {
      commitMutation(() => { setAppAccess(app, { readRoles: val, writeRoles: app.access?.writeRoles ?? [] }); });
      setStatus?.('Updated app read roles.');
    }
  ));
  card.appendChild(makeTextInputRow(
    'App write roles',
    (app.access?.writeRoles ?? []).join(', '),
    val => {
      commitMutation(() => { setAppAccess(app, { readRoles: app.access?.readRoles ?? [], writeRoles: val }); });
      setStatus?.('Updated app write roles.');
    }
  ));

  if (wf) {
    card.appendChild(makeTextInputRow(
      'Workflow submit roles',
      (wf.access?.submitRoles ?? []).join(', '),
      val => {
        let warnings = [];
        commitMutation(() => {
          warnings = setWorkflowAccess(app, wf, { submitRoles: val, reviewRoles: wf.access?.reviewRoles ?? [] }).warnings;
        });
        setStatus?.(warnings.length ? warnings.join(' ') : 'Updated workflow submit roles.');
      }
    ));
    card.appendChild(makeTextInputRow(
      'Workflow review roles',
      (wf.access?.reviewRoles ?? []).join(', '),
      val => {
        let warnings = [];
        commitMutation(() => {
          warnings = setWorkflowAccess(app, wf, { submitRoles: wf.access?.submitRoles ?? [], reviewRoles: val }).warnings;
        });
        setStatus?.(warnings.length ? warnings.join(' ') : 'Updated workflow review roles.');
      }
    ));
  }

  container.appendChild(card);
}
