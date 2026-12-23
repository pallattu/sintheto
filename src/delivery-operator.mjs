import { formatRecoveryGuidance } from './connections.mjs';
import { esc } from './render.mjs';
import { fail } from './validation.mjs';

function actorLabel(actor) {
  if (!actor) return 'unknown';
  if (typeof actor === 'string') return actor.trim() || 'unknown';
  return String(actor.id ?? actor.email ?? actor.name ?? 'unknown').trim() || 'unknown';
}

function actorRoles(actor) {
  if (!actor || typeof actor === 'string') return [];
  if (Array.isArray(actor.roles)) return actor.roles.filter(role => typeof role === 'string');
  if (typeof actor.role === 'string') return [actor.role];
  return [];
}

function hasRole(actor, allowedRoles) {
  if (!allowedRoles || allowedRoles.length === 0) return true;
  const roles = actorRoles(actor);
  return roles.some(role => allowedRoles.includes(role));
}

function forbiddenError(message) {
  const error = new Error(message);
  error.statusCode = 403;
  error.code = 'forbidden';
  return error;
}

function sanitizeRequest(job, request) {
  if (!request || typeof request !== 'object') {
    return {
      appId: job.appId,
      revision: job.revision,
      recordId: job.recordId,
      summary: '',
      state: null,
      values: null
    };
  }
  const safeValues = request.values && typeof request.values === 'object'
    ? Object.fromEntries(
      Object.entries(request.values).filter(([key]) => !/secret|token|password|api[-_]?key|authorization/i.test(key))
    )
    : null;
  return {
    appId: String(request.appId ?? job.appId),
    revision: String(request.revision ?? job.revision),
    recordId: String(request.id ?? request.recordId ?? job.recordId),
    summary: typeof request.text === 'string' ? request.text : (typeof request.summary === 'string' ? request.summary : ''),
    state: typeof request.state === 'string' ? request.state : null,
    values: safeValues
  };
}

function sanitizeRelease(job, release) {
  if (!release || typeof release !== 'object') {
    return {
      releaseId: null,
      revision: job.revision,
      appId: job.appId,
      status: 'unknown'
    };
  }
  return {
    releaseId: release.releaseId ? String(release.releaseId) : null,
    revision: String(release.revision ?? job.revision),
    appId: String(release.appId ?? job.appId),
    status: String(release.status ?? 'active')
  };
}

function buildGuidance(job, connection) {
  if (job.status === 'delivered') {
    return 'Delivery succeeded' + (job.externalId ? ' (external ID: ' + job.externalId + ').' : '.');
  }
  if (job.status === 'reconciled') {
    return 'Delivery manually reconciled by ' + (job.reconciledBy || 'operator') +
      (job.externalId ? ' (external ID: ' + job.externalId + ').' : '.');
  }
  if (connection && ['expired', 'revoked', 'invalid', 'missing', 'untested'].includes(connection.status)) {
    return formatRecoveryGuidance(connection);
  }
  if (job.status === 'uncertain') {
    if (!job.idempotentProvider) {
      return 'Outcome is uncertain on a non-idempotent connector. Inspect the external system and reconcile with its externalId before taking further action.';
    }
    return 'Outcome is uncertain after dispatch. Replay with the same idempotencyKey or reconcile after verifying the external system.';
  }
  if (job.status === 'retry-wait') {
    const nextIso = Number.isFinite(job.nextAttemptAt) ? new Date(job.nextAttemptAt).toISOString() : 'scheduled backoff';
    return 'Waiting for retry after a temporary failure or rate limit. Next attempt eligible at ' + nextIso + '.';
  }
  if (job.status === 'failed') {
    return 'Delivery failed permanently. Fix the underlying issue and trigger an authorized replay or manual reconciliation.';
  }
  return 'Delivery is currently ' + job.status + '.';
}

export function buildDeliveryTrace({
  job,
  request = null,
  release = null,
  connectionStore = null,
  auditEntries = []
} = {}) {
  if (!job || typeof job !== 'object') fail('buildDeliveryTrace requires a delivery job object.');
  let connection = null;
  if (connectionStore && job.connectionScope) {
    const existing = connectionStore.getConnection(job.connectionScope);
    connection = existing ?? {
      ...job.connectionScope,
      status: 'missing',
      ownerRole: 'integrations-admin'
    };
  }
  const matchingAudit = Array.isArray(auditEntries)
    ? auditEntries.filter(entry =>
      entry && (
        entry.correlationId === job.jobId ||
        entry.correlationId === job.idempotencyKey ||
        (entry.recordId && entry.recordId === job.recordId && (!entry.appId || entry.appId === job.appId))
      ))
    : [];

  return Object.freeze({
    jobId: job.jobId,
    idempotencyKey: job.idempotencyKey,
    status: job.status,
    connector: job.connector,
    operation: job.operation,
    idempotentProvider: Boolean(job.idempotentProvider),
    request: sanitizeRequest(job, request),
    release: sanitizeRelease(job, release),
    connection: connection ? { ...connection } : { status: 'unscoped' },
    job: {
      jobId: job.jobId,
      status: job.status,
      idempotencyKey: job.idempotencyKey,
      attemptLimit: job.attemptLimit,
      attemptCount: Array.isArray(job.attempts) ? job.attempts.length : 0,
      nextAttemptAt: job.nextAttemptAt ?? null,
      createdAt: job.createdAt ?? null,
      updatedAt: job.updatedAt ?? null,
      completedAt: job.completedAt ?? null,
      replays: Array.isArray(job.replays) ? job.replays.map(entry => ({ ...entry })) : []
    },
    attempts: Array.isArray(job.attempts) ? job.attempts.map(entry => ({ ...entry })) : [],
    externalResult: {
      externalId: job.externalId ?? null,
      summary: job.summary ?? '',
      reconciledBy: job.reconciledBy ?? null,
      reconciledAt: job.reconciledAt ?? null,
      reconcileNote: job.reconcileNote ?? '',
      lastError: job.lastError ? { ...job.lastError } : null
    },
    guidance: buildGuidance(job, connection),
    auditTrail: matchingAudit.map(entry => ({ ...entry }))
  });
}

export function renderDeliveryTraceHtml(trace) {
  const attemptRows = trace.attempts.length
    ? trace.attempts.map(attempt =>
      '<tr>' +
      '<td>' + esc(attempt.attempt) + '</td>' +
      '<td>' + esc(attempt.outcome) + '</td>' +
      '<td>' + esc(attempt.status ?? '-') + '</td>' +
      '<td>' + esc(attempt.externalId ?? '-') + '</td>' +
      '<td>' + esc(attempt.message ?? attempt.summary ?? '') + '</td>' +
      '</tr>'
    ).join('')
    : '<tr><td colspan="5">No attempts recorded yet.</td></tr>';

  const auditItems = trace.auditTrail.length
    ? '<ul class="audit-trail">' + trace.auditTrail.map(entry =>
      '<li><strong>' + esc(entry.eventType ?? 'event') + '</strong> by ' + esc(entry.actor ?? 'unknown') +
      (entry.at ? ' at ' + esc(entry.at) : '') + '</li>'
    ).join('') + '</ul>'
    : '<p>No audit entries recorded.</p>';

  return '<section class="delivery-trace" data-job-id="' + esc(trace.jobId) + '" data-status="' + esc(trace.status) + '">' +
    '<h2>Delivery trace: ' + esc(trace.jobId) + '</h2>' +
    '<p class="delivery-guidance" role="status">' + esc(trace.guidance) + '</p>' +
    '<dl>' +
    '<dt>Request</dt><dd>' + esc(trace.request.appId) + ' / ' + esc(trace.request.recordId) +
    (trace.request.summary ? ' (' + esc(trace.request.summary) + ')' : '') + '</dd>' +
    '<dt>Release</dt><dd>' + esc(trace.release.releaseId ?? 'rev-' + trace.release.revision) +
    ' (' + esc(trace.release.status) + ')</dd>' +
    '<dt>Connection</dt><dd>' + esc(trace.connection.status) +
    (trace.connection.scopeKey ? ' (' + esc(trace.connection.scopeKey) + ')' : '') + '</dd>' +
    '<dt>Job status</dt><dd>' + esc(trace.status) + ' (idempotency key: ' + esc(trace.idempotencyKey) + ')</dd>' +
    '<dt>External result</dt><dd>' + esc(trace.externalResult.externalId ?? 'pending') +
    (trace.externalResult.reconciledBy ? ' (reconciled by ' + esc(trace.externalResult.reconciledBy) + ')' : '') + '</dd>' +
    '</dl>' +
    '<h3>Attempts</h3>' +
    '<table><thead><tr><th>#</th><th>Outcome</th><th>HTTP</th><th>External ID</th><th>Details</th></tr></thead>' +
    '<tbody>' + attemptRows + '</tbody></table>' +
    '<h3>Audit trail</h3>' + auditItems +
    '</section>';
}

export function createOperatorDeliveryController({
  deliveryQueue,
  connectionStore = null,
  audit = null,
  allowedRoles = ['operator', 'integrations-admin'],
  releaseLookup = null,
  requestLookup = null
} = {}) {
  if (!deliveryQueue || typeof deliveryQueue.getJob !== 'function') {
    throw new TypeError('createOperatorDeliveryController requires a deliveryQueue');
  }

  function recordAudit(event) {
    if (audit && typeof audit.record === 'function') {
      return audit.record(event);
    }
    return null;
  }

  function assertAuthorized(actor, action, job = null) {
    if (hasRole(actor, allowedRoles)) return;
    recordAudit({
      eventType: 'delivery.access-denied',
      actor: actorLabel(actor),
      appId: job?.appId ?? null,
      recordId: job?.recordId ?? null,
      action,
      correlationId: job?.jobId ?? null
    });
    throw forbiddenError('Actor is not authorized to perform delivery action: ' + action);
  }

  function loadAuditEntries() {
    if (audit && typeof audit.readEntries === 'function') return audit.readEntries();
    if (audit && typeof audit.listEntries === 'function') return audit.listEntries();
    if (audit && typeof audit.list === 'function') return audit.list();
    return [];
  }

  function buildTraceForJob(job, options = {}) {
    const request = options.request ?? (typeof requestLookup === 'function' ? requestLookup(job) : null);
    const release = options.release ?? (typeof releaseLookup === 'function' ? releaseLookup(job) : null);
    const auditEntries = options.auditEntries ?? loadAuditEntries();
    return buildDeliveryTrace({ job, request, release, connectionStore, auditEntries });
  }

  return Object.freeze({
    inspect(jobId, options = {}) {
      const job = deliveryQueue.getJob(jobId);
      assertAuthorized(options.actor, 'delivery.inspect', job);
      if (!job) fail('Unknown delivery job: ' + jobId);
      return buildTraceForJob(job, options);
    },

    listTraces(filter = {}, options = {}) {
      assertAuthorized(options.actor, 'delivery.list');
      return deliveryQueue.listJobs(filter).map(job => buildTraceForJob(job, options));
    },

    replay(jobId, { actor, reason = 'Operator requested manual replay' } = {}) {
      const existing = deliveryQueue.getJob(jobId);
      assertAuthorized(actor, 'delivery.replay', existing);
      if (!existing) fail('Unknown delivery job: ' + jobId);
      const updated = deliveryQueue.replay(jobId, { actor: actorLabel(actor), reason });
      recordAudit({
        eventType: 'delivery.replay',
        actor: actorLabel(actor),
        appId: updated.appId,
        recordId: updated.recordId,
        action: updated.operation,
        correlationId: updated.jobId,
        checksPassed: ['authorized', 'replayable-status']
      });
      return updated;
    },

    reconcile(jobId, { actor, externalId, note = '' } = {}) {
      const existing = deliveryQueue.getJob(jobId);
      assertAuthorized(actor, 'delivery.reconcile', existing);
      if (!existing) fail('Unknown delivery job: ' + jobId);
      const updated = deliveryQueue.reconcile(jobId, { actor: actorLabel(actor), externalId, note });
      recordAudit({
        eventType: 'delivery.reconcile',
        actor: actorLabel(actor),
        appId: updated.appId,
        recordId: updated.recordId,
        action: updated.operation,
        correlationId: updated.jobId,
        checksPassed: ['authorized', 'manual-reconciliation']
      });
      return updated;
    },

    async reconnectAndReplay(jobId, {
      actor,
      connectionUpdate = {},
      probe,
      reason = 'Reconnected expired credentials and replayed delivery'
    } = {}) {
      const existing = deliveryQueue.getJob(jobId);
      assertAuthorized(actor, 'delivery.reconnect-and-replay', existing);
      if (!existing) fail('Unknown delivery job: ' + jobId);
      if (!connectionStore || !existing.connectionScope) {
        fail('Delivery job does not have a scoped connection to reconnect.');
      }
      connectionStore.reconnect(existing.connectionScope, connectionUpdate);
      const testResult = await connectionStore.testConnection(
        existing.connectionScope,
        probe ? { probe } : undefined
      );
      if (!testResult.ok) {
        recordAudit({
          eventType: 'delivery.reconnect-failed',
          actor: actorLabel(actor),
          appId: existing.appId,
          recordId: existing.recordId,
          action: existing.operation,
          correlationId: existing.jobId
        });
        const error = new Error('Connection verification failed after reconnect: ' + testResult.message);
        error.statusCode = 409;
        error.code = 'reconnect-failed';
        throw error;
      }
      const updated = deliveryQueue.replay(jobId, { actor: actorLabel(actor), reason });
      recordAudit({
        eventType: 'delivery.reconnect-and-replay',
        actor: actorLabel(actor),
        appId: updated.appId,
        recordId: updated.recordId,
        action: updated.operation,
        correlationId: updated.jobId,
        checksPassed: ['authorized', 'connection-verified', 'replayed']
      });
      return { job: updated, connection: testResult.connection };
    }
  });
}
