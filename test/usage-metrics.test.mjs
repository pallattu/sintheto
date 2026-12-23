import assert from 'node:assert/strict';
import test from 'node:test';
import { createUsageTracker } from '../src/usage-metrics.mjs';

test('SIN-520: tracks privacy-safe per-app counts, latency percentiles, retention pruning, and role gating', () => {
  let clock = Date.parse('2026-10-10T12:00:00.000Z');
  const tracker = createUsageTracker({
    retentionDays: 7,
    allowedRoles: ['operator', 'analytics-viewer'],
    now: () => clock
  });

  const secret = 'TOP_SECRET_CREDENTIAL_999';
  const bodyValue = 'Confidential purchase justification text';

  // Day 1 fictional session (will be pruned after 8 days)
  tracker.record({ appId: 'northline', kind: 'submission', actorId: 'alice', values: { note: bodyValue }, secret });
  tracker.record({ appId: 'northline', kind: 'decision', actorId: 'bob', durationMs: 1000 });
  tracker.record({ appId: 'northline', kind: 'completion', actorId: 'bob' });

  // Advance 2 days (still within 7-day retention)
  clock += 2 * 86_400_000;
  tracker.record({ appId: 'northline', kind: 'submission', actorId: 'alice' });
  tracker.record({ appId: 'northline', kind: 'decision', actorId: 'bob', durationMs: 2000 });
  tracker.record({ appId: 'northline', kind: 'decision', actorId: 'carol', durationMs: 5000 });
  tracker.record({ appId: 'northline', kind: 'failure', actorId: 'carol' });
  tracker.record({ appId: 'hospital-facilities', kind: 'submission', actorId: 'nurse-1' });

  // Unauthorized actor rejected with 403
  assert.throws(
    () => tracker.summarize({ actor: { id: 'req-1', roles: ['requester'] } }),
    err => err.statusCode === 403
  );

  // Authorized summary matches fictional session totals and leaks no raw PII or secrets
  const analyst = { id: 'analyst-1', roles: ['analytics-viewer'] };
  const summary = tracker.summarize({ actor: analyst });
  const serialized = JSON.stringify(summary);
  assert.ok(!serialized.includes(secret));
  assert.ok(!serialized.includes(bodyValue));
  assert.ok(!serialized.includes('alice'));
  assert.ok(!serialized.includes('bob'));

  const northline = summary.apps.find(app => app.appId === 'northline');
  assert.equal(northline.submissions, 2);
  assert.equal(northline.completions, 1);
  assert.equal(northline.failures, 1);
  assert.equal(northline.decisions, 3);
  assert.deepEqual(northline.decisionLatency, {
    count: 3,
    minMs: 1000,
    p50Ms: 2000,
    p95Ms: 5000,
    avgMs: 2666.67
  });

  // Retention policy & pruning removes day-1 bucket after 8 days
  const policy = tracker.policy();
  assert.equal(policy.retentionDays, 7);
  assert.ok(policy.excludedData.includes('record-contents'));

  clock += 6 * 86_400_000;
  const pruned = tracker.pruneExpired();
  assert.equal(pruned, 1);
  const afterPrune = tracker.summarize({ actor: analyst, appId: 'northline' });
  assert.equal(afterPrune.apps[0].submissions, 1);
  assert.equal(afterPrune.apps[0].decisions, 2);
  assert.equal(afterPrune.apps[0].completions, 0);
});
