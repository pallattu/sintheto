import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createAppServer, createBuiltinRegistry } from '../src/index.mjs';
import { validate } from '../src/definition.mjs';
import { createMemoryStorage } from '../src/preview.mjs';
import {
  collectBlueprintRoles,
  evaluateRolePreview,
  setAppAccess,
  setWorkflowAccess
} from '../src/studio-builder-access.mjs';
import { builderScript } from '../src/studio-builder.mjs';

test('SIN-911: roles designer updates app/workflow access, previews roles, and enforces server auth & self-approval block', async t => {
  const wf = {
    type: 'workflow',
    id: 'approvals',
    heading: 'Approvals',
    fieldLabel: 'Request title',
    initial: 'open',
    states: [
      { id: 'open', label: 'Open', next: ['approved'] },
      { id: 'approved', label: 'Approved', next: [] }
    ],
    events: {
      created: [
        { type: 'if', when: { op: 'state-is', state: 'open' }, then: [{ type: 'set-state', state: 'approved' }] }
      ]
    }
  };
  const app = {
    version: 1,
    id: 'role-app',
    title: 'Protected Approvals',
    blocks: [wf]
  };

  setAppAccess(app, { readRoles: ['viewer'], writeRoles: ['editor'] });
  assert.deepEqual(app.access.readRoles, ['viewer', 'editor']);
  assert.deepEqual(app.access.writeRoles, ['editor']);

  const wfRes = setWorkflowAccess(app, wf, { submitRoles: ['requester'], reviewRoles: ['reviewer'] });
  assert.equal(wfRes.ok, true);
  assert.equal(wfRes.warnings.length, 1);
  assert.equal(wf.events, undefined);
  assert.deepEqual(collectBlueprintRoles(app), ['editor', 'requester', 'reviewer', 'viewer']);

  const viewerPreview = evaluateRolePreview(app, 'viewer');
  assert.equal(viewerPreview.canReadApp, true);
  assert.equal(viewerPreview.canWriteApp, false);
  assert.equal(viewerPreview.workflows[0].hidden, true);

  const reqPreview = evaluateRolePreview(app, 'requester');
  assert.equal(reqPreview.workflows[0].canSubmit, true);
  assert.equal(reqPreview.workflows[0].canReview, false);

  const revPreview = evaluateRolePreview(app, 'reviewer');
  assert.equal(revPreview.workflows[0].canReview, true);
  assert.equal(revPreview.workflows[0].preventSelfApproval, true);

  const outsiderPreview = evaluateRolePreview(app, 'outsider');
  assert.equal(outsiderPreview.canReadApp, false);

  const registry = createBuiltinRegistry();
  const validated = validate(app, registry);
  const apps = new Map([[validated.id, validated]]);

  const server = createAppServer({
    registry,
    storage: createMemoryStorage(),
    getDefinitions: () => ({ apps, errors: [] }),
    authenticate: req => {
      const who = req.headers['x-test-user'];
      if (who === 'alice') return { id: 'alice', roles: ['requester', 'reviewer'] };
      if (who === 'bob') return { id: 'bob', roles: ['reviewer'] };
      if (who === 'eve') return { id: 'eve', roles: ['viewer'] };
      return null;
    }
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;

  // Alice submits a request via the real workflow form endpoint
  const submitRes = await fetch(origin + '/role-app/approvals', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-test-user': 'alice' },
    body: new URLSearchParams({ text: 'Buy laptop' }),
    redirect: 'manual'
  });
  assert.equal(submitRes.status, 303);

  // Extract real transition action URL and hidden inputs from Bob's reviewer queue
  const listHtml = await (await fetch(origin + '/role-app', { headers: { 'x-test-user': 'bob' } })).text();
  const formMatch = /<form[^>]*action="(\/role-app\/approvals\/[^"]+)"[^>]*>([\s\S]*?)<\/form>/.exec(listHtml);
  assert.ok(formMatch, 'Expected transition form in Bob queue');
  const actionUrl = origin + formMatch[1];
  const formBody = { next: 'approved' };
  for (const [, name, value] of formMatch[2].matchAll(/<input\s+type="hidden"\s+name="([^"]+)"\s+value="([^"]*)"/g)) {
    formBody[name] = value;
  }

  // Self-approval by Alice must be rejected (403)
  const selfRes = await fetch(actionUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-test-user': 'alice' },
    body: new URLSearchParams(formBody)
  });
  assert.equal(selfRes.status, 403);

  // Unauthorized viewer Eve must be rejected (403)
  const eveRes = await fetch(actionUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-test-user': 'eve' },
    body: new URLSearchParams(formBody)
  });
  assert.equal(eveRes.status, 403);

  // Authorized reviewer Bob succeeds (303)
  const bobRes = await fetch(actionUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-test-user': 'bob' },
    body: new URLSearchParams(formBody),
    redirect: 'manual'
  });
  assert.equal(bobRes.status, 303);

  assert.match(builderScript, /evaluateRolePreview/);
  assert.match(builderScript, /renderRolesEditor/);
});
