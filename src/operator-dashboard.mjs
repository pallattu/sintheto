import { releaseStatus } from './releases.mjs';
import { esc } from './render.mjs';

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

const securityHeaders = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin'
};

function isAuthorized(actor, allowedRoles) {
  if (!Array.isArray(allowedRoles) || allowedRoles.length === 0) return false;
  if (!actor) return false;
  return actorRoles(actor).some(role => allowedRoles.includes(role));
}

function sendJson(res, status, payload) {
  if (res.headersSent || res.writableEnded) return;
  const body = JSON.stringify(payload, null, 2) + '\n';
  res.writeHead(status, {
    ...securityHeaders,
    'content-type': 'application/json; charset=utf-8'
  });
  res.end(body);
}

function sendHtml(res, status, html) {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, {
    ...securityHeaders,
    'content-type': 'text/html; charset=utf-8'
  });
  res.end(html);
}

function checkOperatorCsrf(req, context) {
  const fetchSite = req.headers['sec-fetch-site'];
  if (typeof fetchSite === 'string' && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return 'Cross-site operator requests are not allowed.';
  }
  const host = typeof req.headers.host === 'string' ? req.headers.host : '';
  const proto = req.socket?.encrypted ? 'https' : 'http';
  const expectedOrigin = context?.expectedOrigin || (host ? proto + '://' + host : null);
  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string') {
    if (!expectedOrigin || originHeader !== expectedOrigin) {
      return 'Submit operator actions from the dashboard origin.';
    }
  }
  const mediaType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    if (!originHeader || !expectedOrigin || originHeader !== expectedOrigin) {
      return 'Non-JSON operator actions require a matching same-origin Origin header.';
    }
  }
  return null;
}

async function readBody(req, signal) {
  const timeout = AbortSignal.timeout(15_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  if (combined.aborted) {
    const error = new Error('Request body read timed out or was aborted.');
    error.statusCode = 408;
    throw error;
  }
  const onAbort = () => req.destroy(new Error('Request body read aborted.'));
  combined.addEventListener('abort', onAbort, { once: true });
  const chunks = [];
  let bytes = 0;
  try {
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 65_536) {
        const error = new Error('Request body exceeds 64 KiB limit.');
        error.statusCode = 413;
        throw error;
      }
      chunks.push(chunk);
    }
  } finally {
    combined.removeEventListener('abort', onAbort);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
  if (contentType.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(raw).entries());
  }
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

export async function collectOperatorSnapshot({
  deployments = [],
  releaseDir = null,
  monitor = null,
  deliveryQueue = null,
  connectionStore = null,
  workerState = null,
  audit = null,
  now = () => Date.now()
} = {}) {
  let release = null;
  if (releaseDir) {
    try {
      const status = await releaseStatus(releaseDir);
      release = {
        active: status.active,
        releaseCount: Array.isArray(status.releases) ? status.releases.length : 0,
        pendingReview: status.pendingReview ?? null
      };
    } catch {
      release = { active: null, releaseCount: 0, pendingReview: null };
    }
  }

  const health = monitor && typeof monitor.getHealth === 'function'
    ? monitor.getHealth({ deliveryQueue })
    : { status: 'healthy', openAlerts: 0 };

  const alerts = monitor && typeof monitor.listAlerts === 'function'
    ? monitor.listAlerts({ openOnly: true })
    : [];

  const deliverySummary = deliveryQueue && typeof deliveryQueue.summarize === 'function'
    ? deliveryQueue.summarize()
    : { total: 0, queued: 0, delivering: 0, 'retry-wait': 0, delivered: 0, uncertain: 0, failed: 0, reconciled: 0 };

  const attentionJobs = deliveryQueue && typeof deliveryQueue.listJobs === 'function'
    ? deliveryQueue.listJobs()
      .filter(job => ['failed', 'uncertain', 'retry-wait'].includes(job.status))
      .map(job => ({
        jobId: job.jobId,
        appId: job.appId,
        recordId: job.recordId,
        connector: job.connector,
        operation: job.operation,
        status: job.status,
        idempotentProvider: Boolean(job.idempotentProvider),
        attempts: Array.isArray(job.attempts) ? job.attempts.length : 0,
        lastError: job.lastError ? { code: job.lastError.code, message: job.lastError.message } : null
      }))
    : [];

  const connections = connectionStore && typeof connectionStore.listConnections === 'function'
    ? connectionStore.listConnections().map(conn => ({
      scopeKey: conn.scopeKey,
      workspaceId: conn.workspaceId,
      appId: conn.appId,
      environment: conn.environment,
      connectorId: conn.connectorId,
      status: conn.status,
      ownerRole: conn.ownerRole,
      expiresAt: conn.expiresAt,
      keyHint: conn.keyHint
    }))
    : [];

  const resolvedWorker = typeof workerState === 'function' ? await workerState() : (workerState ?? null);
  const auditEntries = audit && typeof audit.readEntries === 'function'
    ? audit.readEntries().slice(-25)
    : [];

  return Object.freeze({
    generatedAt: new Date(now()).toISOString(),
    deployments: (Array.isArray(deployments) ? deployments : []).map(item => ({
      id: String(item.id ?? 'default'),
      revision: String(item.revision ?? release?.active ?? 'unknown'),
      status: String(item.status ?? 'running'),
      appCount: Number.isInteger(item.appCount) ? item.appCount : 0
    })),
    release,
    health,
    worker: resolvedWorker ? {
      activeHolder: resolvedWorker.activeHolder ?? null,
      lagMs: Number.isFinite(resolvedWorker.lagMs) ? resolvedWorker.lagMs : 0,
      lastTickAt: resolvedWorker.lastTickAt ?? null
    } : { activeHolder: null, lagMs: 0, lastTickAt: null },
    delivery: {
      summary: deliverySummary,
      attention: attentionJobs
    },
    alerts,
    connections,
    recentAudit: auditEntries
  });
}

function renderDashboardHtml(snapshot) {
  const deploymentRows = snapshot.deployments.length
    ? snapshot.deployments.map(d =>
      '<tr><td>' + esc(d.id) + '</td><td>' + esc(d.revision) + '</td><td>' + esc(d.status) + '</td><td>' + esc(d.appCount) + '</td></tr>'
    ).join('')
    : '<tr><td colspan="4">No deployments registered.</td></tr>';

  const alertItems = snapshot.alerts.length
    ? '<ul>' + snapshot.alerts.map(alert =>
      '<li data-alert-id="' + esc(alert.id) + '"><strong>' + esc(alert.severity ?? 'warning') + '</strong>: ' +
      esc(alert.message ?? alert.summary ?? alert.id) + '</li>'
    ).join('') + '</ul>'
    : '<p>No open alerts.</p>';

  const jobRows = snapshot.delivery.attention.length
    ? snapshot.delivery.attention.map(job =>
      '<tr><td>' + esc(job.jobId) + '</td><td>' + esc(job.appId) + '/' + esc(job.recordId) + '</td><td>' +
      esc(job.status) + '</td><td>' + esc(job.attempts) + '</td><td>' + esc(job.lastError?.message ?? '') + '</td></tr>'
    ).join('')
    : '<tr><td colspan="5">No failed, uncertain, or delayed jobs.</td></tr>';

  const connectionRows = snapshot.connections.length
    ? snapshot.connections.map(conn =>
      '<tr><td>' + esc(conn.scopeKey) + '</td><td>' + esc(conn.status) + '</td><td>' +
      esc(conn.ownerRole) + '</td><td>' + esc(conn.keyHint) + '</td></tr>'
    ).join('')
    : '<tr><td colspan="4">No connections configured.</td></tr>';

  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sintheto Operator Dashboard</title></head>' +
    '<body><main data-health="' + esc(snapshot.health.status) + '">' +
    '<h1>Operator dashboard</h1>' +
    '<p role="status">Health: <strong>' + esc(snapshot.health.status) + '</strong> | Active release: ' +
    esc(snapshot.release?.active ?? 'none') + ' | Worker lag: ' + esc(snapshot.worker.lagMs) + 'ms</p>' +
    '<section><h2>Deployments</h2><table><thead><tr><th>ID</th><th>Revision</th><th>Status</th><th>Apps</th></tr></thead><tbody>' +
    deploymentRows + '</tbody></table></section>' +
    '<section><h2>Open alerts (' + esc(snapshot.alerts.length) + ')</h2>' + alertItems + '</section>' +
    '<section><h2>Delivery queue</h2><p>Pending: ' + esc(snapshot.delivery.summary.queued) +
    ', Waiting: ' + esc(snapshot.delivery.summary['retry-wait']) +
    ', Uncertain: ' + esc(snapshot.delivery.summary.uncertain) +
    ', Failed: ' + esc(snapshot.delivery.summary.failed) + '</p>' +
    '<table><thead><tr><th>Job</th><th>Record</th><th>Status</th><th>Attempts</th><th>Last error</th></tr></thead><tbody>' +
    jobRows + '</tbody></table></section>' +
    '<section><h2>Connections</h2><table><thead><tr><th>Scope</th><th>Status</th><th>Owner</th><th>Key hint</th></tr></thead><tbody>' +
    connectionRows + '</tbody></table></section>' +
    '</main></body></html>';
}

export function createOperatorDashboardHandler({
  deployments = [],
  releaseDir = null,
  monitor = null,
  deliveryQueue = null,
  deliveryController = null,
  connectionStore = null,
  workerState = null,
  audit = null,
  authenticate = null,
  allowedRoles = ['operator', 'integrations-admin'],
  now = () => Date.now()
} = {}) {
  function recordAudit(event) {
    if (audit && typeof audit.record === 'function') audit.record(event);
  }

  return async function handleOperatorRequest(req, res, context = {}) {
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = parsedUrl.pathname;
    if (!pathname.startsWith('/__sintheto/operator')) return false;

    if (typeof authenticate !== 'function') {
      sendJson(res, 401, { error: 'Operator dashboard authentication is not configured.' });
      return true;
    }
    const actor = await authenticate(req);
    if (!actor) {
      sendJson(res, 401, { error: 'Authentication required.' });
      return true;
    }
    if (!isAuthorized(actor, allowedRoles)) {
      recordAudit({
        eventType: 'operator.access-denied',
        actor: actorLabel(actor),
        action: req.method + ' ' + pathname
      });
      sendJson(res, 403, { error: 'Actor is not authorized to access the operator dashboard.' });
      return true;
    }

    if (req.method === 'GET' && pathname === '/__sintheto/operator/status') {
      const snapshot = await collectOperatorSnapshot({
        deployments, releaseDir, monitor, deliveryQueue, connectionStore, workerState, audit, now
      });
      sendJson(res, 200, snapshot);
      return true;
    }

    if (req.method === 'GET' && pathname === '/__sintheto/operator') {
      const snapshot = await collectOperatorSnapshot({
        deployments, releaseDir, monitor, deliveryQueue, connectionStore, workerState, audit, now
      });
      sendHtml(res, 200, renderDashboardHtml(snapshot));
      return true;
    }

    if (req.method === 'POST' && pathname === '/__sintheto/operator/actions') {
      const csrfError = checkOperatorCsrf(req, context);
      if (csrfError) {
        recordAudit({
          eventType: 'operator.csrf-rejected',
          actor: actorLabel(actor),
          action: req.method + ' ' + pathname
        });
        sendJson(res, 403, { error: csrfError });
        return true;
      }
      let body;
      try { body = await readBody(req, context?.signal); }
      catch (error) {
        sendJson(res, error.statusCode ?? 400, { error: error.message });
        return true;
      }
      const action = String(body.action ?? '').trim();
      try {
        if (action === 'acknowledge-alert') {
          if (!monitor || typeof monitor.acknowledgeAlert !== 'function') {
            sendJson(res, 400, { error: 'Alert monitor is not configured.' });
            return true;
          }
          const alert = monitor.acknowledgeAlert(String(body.alertId ?? ''), {
            actor: actorLabel(actor),
            note: String(body.note ?? '')
          });
          recordAudit({
            eventType: 'operator.acknowledge-alert',
            actor: actorLabel(actor),
            action: 'acknowledge-alert',
            correlationId: String(body.alertId ?? '')
          });
          sendJson(res, 200, { ok: true, alert });
          return true;
        }
        if (action === 'replay-job') {
          const jobId = String(body.jobId ?? '');
          const reason = String(body.reason ?? 'Operator dashboard replay');
          const job = deliveryController
            ? deliveryController.replay(jobId, { actor, reason })
            : deliveryQueue.replay(jobId, { actor: actorLabel(actor), reason });
          if (!deliveryController) {
            recordAudit({
              eventType: 'operator.replay-job',
              actor: actorLabel(actor),
              appId: job.appId,
              recordId: job.recordId,
              action: 'replay-job',
              correlationId: job.jobId
            });
          }
          sendJson(res, 200, { ok: true, job });
          return true;
        }
        if (action === 'reconcile-job') {
          const jobId = String(body.jobId ?? '');
          const externalId = String(body.externalId ?? '');
          const note = String(body.note ?? '');
          const job = deliveryController
            ? deliveryController.reconcile(jobId, { actor, externalId, note })
            : deliveryQueue.reconcile(jobId, { actor: actorLabel(actor), externalId, note });
          if (!deliveryController) {
            recordAudit({
              eventType: 'operator.reconcile-job',
              actor: actorLabel(actor),
              appId: job.appId,
              recordId: job.recordId,
              action: 'reconcile-job',
              correlationId: job.jobId
            });
          }
          sendJson(res, 200, { ok: true, job });
          return true;
        }
        sendJson(res, 400, { error: 'Unsupported operator action: ' + action });
        return true;
      } catch (error) {
        sendJson(res, error.statusCode ?? 400, { error: error.message });
        return true;
      }
    }

    sendJson(res, 404, { error: 'Not found.' });
    return true;
  };
}
