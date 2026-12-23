import { createHash, randomBytes } from 'node:crypto';
import { fail, id } from './validation.mjs';

const supportedKinds = new Set(['submission', 'completion', 'failure', 'decision']);
const dayMs = 86_400_000;

function actorRoles(actor) {
  if (!actor || typeof actor === 'string') return [];
  if (Array.isArray(actor.roles)) return actor.roles.filter(role => typeof role === 'string');
  if (typeof actor.role === 'string') return [actor.role];
  return [];
}

function forbiddenError(message) {
  const error = new Error(message);
  error.statusCode = 403;
  error.code = 'forbidden';
  return error;
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function latencyStats(samples) {
  if (!samples.length) return { count: 0, minMs: null, p50Ms: null, p95Ms: null, avgMs: null };
  const sorted = [...samples].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    count: sorted.length,
    minMs: sorted[0],
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    avgMs: Math.round((total / sorted.length) * 100) / 100
  };
}

export function createUsageTracker({
  retentionDays = 30,
  maxBuckets = 10_000,
  allowedRoles = ['operator', 'admin', 'analytics-viewer'],
  salt = null,
  now = () => Date.now()
} = {}) {
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) {
    throw new RangeError('retentionDays must be an integer between 1 and 3650');
  }
  if (!Number.isInteger(maxBuckets) || maxBuckets < 1 || maxBuckets > 200_000) {
    throw new RangeError('maxBuckets must be an integer between 1 and 200000');
  }

  const hashSalt = typeof salt === 'string' && salt.length > 0 ? salt : randomBytes(16).toString('hex');
  const buckets = new Map();

  function hashActor(actorId, dayKey) {
    return createHash('sha256').update(hashSalt + ':' + dayKey + ':' + String(actorId)).digest('hex');
  }

  function dayKeyFor(ms) {
    return new Date(ms).toISOString().slice(0, 10);
  }

  function getOrCreateBucket(appId, dayKey, timestampMs) {
    const key = appId + '\0' + dayKey;
    let bucket = buckets.get(key);
    if (!bucket) {
      if (buckets.size >= maxBuckets) {
        pruneExpiredInternal(timestampMs);
        if (buckets.size >= maxBuckets) fail('Usage tracker reached maxBuckets limit.');
      }
      bucket = {
        appId,
        dayKey,
        dayStartMs: Date.parse(dayKey + 'T00:00:00.000Z'),
        actors: new Set(),
        submissions: 0,
        completions: 0,
        failures: 0,
        decisions: 0,
        decisionDurations: []
      };
      buckets.set(key, bucket);
    }
    return bucket;
  }

  function pruneExpiredInternal(currentMs = now()) {
    const cutoffMs = currentMs - retentionDays * dayMs;
    let pruned = 0;
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.dayStartMs + dayMs <= cutoffMs) {
        buckets.delete(key);
        pruned++;
      }
    }
    return pruned;
  }

  function assertAuthorized(actor) {
    if (!allowedRoles || allowedRoles.length === 0) return;
    const roles = actorRoles(actor);
    if (!roles.some(role => allowedRoles.includes(role))) {
      throw forbiddenError('Actor is not authorized to read usage metrics.');
    }
  }

  return Object.freeze({
    // Deliberately accepts only appId, kind, actorId, and durationMs. Any record contents or secrets are dropped.
    record({ appId, kind, actorId = null, durationMs = null } = {}) {
      id(appId, 'usage appId');
      if (!supportedKinds.has(kind)) fail('Unsupported usage metric kind: ' + kind);
      const timestampMs = now();
      const dayKey = dayKeyFor(timestampMs);
      const bucket = getOrCreateBucket(appId, dayKey, timestampMs);

      if (actorId !== null && actorId !== undefined && String(actorId).trim()) {
        bucket.actors.add(hashActor(String(actorId).trim(), dayKey));
      }
      if (kind === 'submission') bucket.submissions++;
      else if (kind === 'completion') bucket.completions++;
      else if (kind === 'failure') bucket.failures++;
      else if (kind === 'decision') {
        bucket.decisions++;
        if (Number.isFinite(durationMs) && durationMs >= 0) {
          bucket.decisionDurations.push(Math.round(durationMs));
        }
      }
      return { recorded: true, appId, dayKey, kind };
    },

    pruneExpired(currentMs = now()) {
      return pruneExpiredInternal(currentMs);
    },

    summarize({ actor, appId = null, sinceMs = null } = {}) {
      assertAuthorized(actor);
      pruneExpiredInternal(now());
      const byApp = new Map();
      for (const bucket of buckets.values()) {
        if (appId && bucket.appId !== appId) continue;
        if (Number.isFinite(sinceMs) && bucket.dayStartMs + dayMs <= sinceMs) continue;
        let agg = byApp.get(bucket.appId);
        if (!agg) {
          agg = {
            appId: bucket.appId,
            activeActors: new Set(),
            submissions: 0,
            completions: 0,
            failures: 0,
            decisions: 0,
            durations: []
          };
          byApp.set(bucket.appId, agg);
        }
        for (const h of bucket.actors) agg.activeActors.add(h);
        agg.submissions += bucket.submissions;
        agg.completions += bucket.completions;
        agg.failures += bucket.failures;
        agg.decisions += bucket.decisions;
        agg.durations.push(...bucket.decisionDurations);
      }

      const apps = [...byApp.values()]
        .sort((a, b) => a.appId.localeCompare(b.appId))
        .map(agg => ({
          appId: agg.appId,
          activeActors: agg.activeActors.size,
          submissions: agg.submissions,
          completions: agg.completions,
          failures: agg.failures,
          decisions: agg.decisions,
          decisionLatency: latencyStats(agg.durations)
        }));

      return Object.freeze({
        retentionDays,
        apps
      });
    },

    policy() {
      return Object.freeze({
        retentionDays,
        allowedRoles: Object.freeze([...allowedRoles]),
        actorStorage: 'salted-sha256-per-day',
        excludedData: Object.freeze(['record-contents', 'field-values', 'secrets', 'credentials', 'raw-actor-ids'])
      });
    }
  });
}
