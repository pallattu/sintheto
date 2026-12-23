import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createNotificationDispatcher } from '../src/notifications.mjs';
import { createFileStorage } from '../src/storage.mjs';

test('SIN-029: dispatches submission, escalation, 48h overdue, and decision notifications once and stops after resolution', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sintheto-sin029-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const HOUR = 60 * 60 * 1000;
  let clock = Date.parse('2026-06-01T12:00:00.000Z');
  const sent = [];
  const storage = createFileStorage(dir);

  const workflow = {
    id: 'spend',
    deadline: { hours: 48, escalationHours: 24, activeStates: ['standard-review', 'escalated-review'] }
  };
  const record = {
    id: 'req-1',
    text: 'HVAC pump',
    state: 'standard-review',
    dueAt: clock + 48 * HOUR
  };
  const escRecord = {
    id: 'req-2',
    text: 'Server rack',
    state: 'escalated-review',
    dueAt: clock + 48 * HOUR
  };

  let dispatcher = createNotificationDispatcher({
    storage,
    now: () => clock,
    send: async msg => { sent.push(msg); }
  });

  // 1. Submission and escalation notified once each
  await dispatcher.notifySubmission({ appId: 'northline', workflow, record, recipients: ['dept-mgr'] });
  await dispatcher.notifySubmission({ appId: 'northline', workflow, record, recipients: ['dept-mgr'] });
  await dispatcher.notifySubmission({ appId: 'northline', workflow, record: escRecord, recipients: ['finance-mgr'] });
  assert.equal(sent.length, 2);
  assert.equal(sent[0].kind, 'submitted');
  assert.equal(sent[1].kind, 'escalated');

  // 2. Before 48h deadline -> no overdue reminders
  clock += 47 * HOUR;
  await dispatcher.scanOverdueReminders({
    appId: 'northline',
    workflow,
    records: [record, escRecord],
    resolveRecipients: () => ['dept-mgr']
  });
  assert.equal(sent.length, 2);

  // 3. At 48h deadline -> overdue reminder sent once, restart-safe
  clock += HOUR;
  await dispatcher.scanOverdueReminders({
    appId: 'northline',
    workflow,
    records: [record],
    resolveRecipients: () => ['dept-mgr']
  });
  assert.equal(sent.length, 3);
  assert.equal(sent[2].kind, 'overdue');

  // Simulate restart with fresh dispatcher instance against same storage
  dispatcher = createNotificationDispatcher({
    storage: createFileStorage(dir),
    now: () => clock,
    send: async msg => { sent.push(msg); }
  });
  await dispatcher.scanOverdueReminders({
    appId: 'northline',
    workflow,
    records: [record],
    resolveRecipients: () => ['dept-mgr']
  });
  assert.equal(sent.length, 3);

  // 4. Resolve req-1 -> final decision sent once; advancing clock past escalation generates NO reminder for req-1
  const resolved = { ...record, state: 'approved' };
  await dispatcher.notifyDecision({ appId: 'northline', workflow, record: resolved, decision: 'approve', recipients: ['requester-1'] });
  clock += 30 * HOUR;
  await dispatcher.scanOverdueReminders({
    appId: 'northline',
    workflow,
    records: [resolved, escRecord],
    resolveRecipients: ({ record: r }) => [r.id === 'req-1' ? 'dept-mgr' : 'finance-mgr']
  });
  assert.equal(sent.length, 5);
  assert.equal(sent[3].kind, 'decided');
  assert.equal(sent[4].recordId, 'req-2');
  assert.equal(sent[4].kind, 'escalation');
});
