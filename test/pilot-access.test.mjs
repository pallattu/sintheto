import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createAppServer, createBuiltinRegistry } from '../src/index.mjs';
import { validate } from '../src/definition.mjs';
import { createMemoryStorage } from '../src/preview.mjs';

test('SIN-028: enforces department boundaries, standard vs escalated routing, state roles, self-approval block, and actor history', async t => {
  const registry = createBuiltinRegistry();
  const northline = JSON.parse(await readFile('apps/northline.json', 'utf8'));
  const wf = northline.pages.find(p => p.id === 'requests').blocks.find(b => b.type === 'workflow');

  // Convert Northline into a protected department-scoped procurement workflow
  delete wf.events.created[2];
  wf.events.created = wf.events.created.filter(Boolean);
  wf.intakeRouting = [
    { when: { op: 'gte', field: 'amount', value: 5000 }, state: 'escalated-review' },
    { when: { op: 'lt', field: 'amount', value: 5000 }, state: 'standard-review' }
  ];
  northline.access = {
    readRoles: ['requester', 'dept-reviewer', 'finance-approver'],
    writeRoles: ['requester', 'dept-reviewer', 'finance-approver']
  };
  wf.access = {
    submitRoles: ['requester'],
    reviewRoles: ['dept-reviewer', 'finance-approver'],
    scopeField: 'team',
    globalReviewRoles: ['finance-approver'],
    stateReviewRoles: {
      'standard-review': ['dept-reviewer', 'finance-approver'],
      'escalated-review': ['finance-approver']
    }
  };

  // Terminal state in intakeRouting must be rejected
  const bad = structuredClone(northline);
  bad.pages.find(p => p.id === 'requests').blocks.find(b => b.type === 'workflow').intakeRouting = [
    { when: { op: 'gte', field: 'amount', value: 5000 }, state: 'approved' }
  ];
  assert.throws(() => validate(bad, registry), /terminal state/);

  const validated = validate(northline, registry);
  const storage = createMemoryStorage();
  const actors = new Map([
    ['req-fac', { id: 'req-fac', roles: ['requester'], scopes: { team: 'Facilities' } }],
    ['rev-fac', { id: 'rev-fac', roles: ['dept-reviewer'], scopes: { team: 'Facilities' } }],
    ['rev-it', { id: 'rev-it', roles: ['dept-reviewer'], scopes: { team: 'IT' } }],
    ['dual-fac', { id: 'dual-fac', roles: ['requester', 'dept-reviewer'], scopes: { team: 'Facilities' } }],
    ['finance', { id: 'finance', roles: ['finance-approver'] }]
  ]);

  const server = createAppServer({
    registry,
    storage,
    getDefinitions: () => ({ apps: new Map([[validated.id, validated]]), errors: [] }),
    authenticate: req => actors.get(req.headers['x-actor']) ?? null
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;

  // 1. Standard request ($4,999.99) by Facilities requester -> standard-review
  const stdCreate = await fetch(origin + '/northline/spend', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-actor': 'dual-fac' },
    body: new URLSearchParams({ text: 'Ladder set', team: 'Facilities', supplier: 'Acme', amount: '4999.99' }),
    redirect: 'manual'
  });
  assert.equal(stdCreate.status, 303);

  // 2. Escalated request ($5,000.00) by Facilities requester -> escalated-review
  const escCreate = await fetch(origin + '/northline/spend', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-actor': 'req-fac' },
    body: new URLSearchParams({ text: 'Chiller valve', team: 'Facilities', supplier: 'Acme', amount: '5000.00' }),
    redirect: 'manual'
  });
  assert.equal(escCreate.status, 303);

  const rows = storage.read('workflow', 'northline', 'spend');
  const stdRow = rows.find(r => r.text === 'Ladder set');
  const escRow = rows.find(r => r.text === 'Chiller valve');
  assert.equal(stdRow.state, 'standard-review');
  assert.equal(escRow.state, 'escalated-review');

  // Helper to post named decision
  const decide = async (actorKey, row, decision, reason) => {
    const queueHtml = await (await fetch(origin + '/northline/requests', { headers: { 'x-actor': 'finance' } })).text();
    const match = new RegExp('<form[^>]*action="/northline/spend/' + row.id + '[^"]*"[^>]*>([\\s\\S]*?)</form>').exec(queueHtml);
    assert.ok(match, 'Expected form for ' + row.id);
    const body = { decision, decisionReason: reason, approved: 'yes' };
    for (const [, name, value] of match[1].matchAll(/<input\s+type="hidden"\s+name="([^"]+)"\s+value="([^"]*)"/g)) {
      body[name] = value;
    }
    return fetch(origin + '/northline/spend/' + row.id, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-actor': actorKey },
      body: new URLSearchParams(body),
      redirect: 'manual'
    });
  };

  // Department boundary: IT reviewer cannot see Facilities rows in queue
  const itQueue = await (await fetch(origin + '/northline/requests', { headers: { 'x-actor': 'rev-it' } })).text();
  assert.doesNotMatch(itQueue, /Ladder set/);
  assert.doesNotMatch(itQueue, /Chiller valve/);

  // Self-approval blocked (403)
  assert.equal((await decide('dual-fac', stdRow, 'approve', 'Self ok')).status, 403);
  // Cross-department reviewer blocked (403)
  assert.equal((await decide('rev-it', stdRow, 'approve', 'Wrong dept')).status, 403);
  // Same-department reviewer approves standard request (303)
  assert.equal((await decide('rev-fac', stdRow, 'approve', 'Dept approved')).status, 303);
  // Dept reviewer blocked from approving escalated $5,000 request (403)
  assert.equal((await decide('rev-fac', escRow, 'approve', 'Over limit')).status, 403);
  // Finance approver approves escalated $5,000 request (303)
  assert.equal((await decide('finance', escRow, 'approve', 'Finance signed off')).status, 303);

  // Full actor & decision history verified
  const updated = storage.read('workflow', 'northline', 'spend');
  const stdDone = updated.find(r => r.id === stdRow.id);
  const escDone = updated.find(r => r.id === escRow.id);
  assert.equal(stdDone.lastDecision.actorId, 'rev-fac');
  assert.equal(escDone.lastDecision.actorId, 'finance');
  assert.equal(stdDone.history.at(-1).actorId, 'rev-fac');
  assert.equal(escDone.history.at(-1).actorId, 'finance');
});
