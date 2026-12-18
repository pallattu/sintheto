import { createHash } from 'node:crypto';

async function loadSintheto() {
  try {
    return await import('@pallattu/sintheto');
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' && error.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') {
      throw error;
    }
    return await import(new URL('../../src/index.mjs', import.meta.url).href);
  }
}

const { connectorError, defineConnector, invokeConnectorAsync } = await loadSintheto();

function parseRetryAfterMs(headerValue) {
  if (!headerValue) return 1000;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.max(50, Math.round(seconds * 1000));
  const at = Date.parse(headerValue);
  if (Number.isFinite(at)) return Math.max(50, at - Date.now());
  return 1000;
}

function normalizeScope(rawScope) {
  if (!rawScope || typeof rawScope !== 'object' || Array.isArray(rawScope)) {
    throw new TypeError('Connection scope object is required.');
  }
  const fields = ['workspaceId', 'appId', 'environment', 'connectorId'];
  const normalized = {};
  for (const field of fields) {
    const value = rawScope[field];
    if (typeof value !== 'string' || !value.trim()) {
      throw new TypeError('Connection scope requires a non-empty ' + field + '.');
    }
    normalized[field] = value.trim();
  }
  normalized.scopeKey = [
    normalized.workspaceId,
    normalized.appId,
    normalized.environment,
    normalized.connectorId
  ].join('/');
  return normalized;
}

function buildScopedIdempotencyKey(jobScope, revision, recordId, operationId) {
  const raw = [
    jobScope.workspaceId,
    jobScope.environment,
    jobScope.appId,
    String(revision),
    String(recordId),
    jobScope.connectorId,
    operationId
  ].join(':');
  if (raw.length <= 128) return raw;
  return jobScope.workspaceId.slice(0, 32) + ':' + createHash('sha256').update(raw).digest('hex');
}

function resolveExecution(connectionStore, defaultScope, suppliedConnection) {
  if (suppliedConnection) {
    const activeScope = suppliedConnection.connection
      ? normalizeScope(suppliedConnection.connection)
      : defaultScope;
    return { active: suppliedConnection, activeScope };
  }
  if (!defaultScope) {
    throw connectorError(
      'permission-denied',
      'Connection scope is required to execute ERP connector operation.',
      { code: 'connection-missing', status: 403 }
    );
  }
  return {
    active: connectionStore.resolveForExecution(defaultScope),
    activeScope: defaultScope
  };
}

export function createWebhookErpPack({ connectionStore, scope = null, fetchImpl = fetch } = {}) {
  if (!connectionStore || typeof connectionStore.resolveForExecution !== 'function') {
    throw new TypeError('connectionStore with resolveForExecution is required.');
  }
  const defaultScope = scope === null || scope === undefined ? null : normalizeScope(scope);

  const connector = defineConnector('erp-webhook', {
    permissions: ['erp:read', 'erp:write'],
    operations: {
      'create-order': {
        mode: 'write',
        timeoutMs: 5000,
        requiredPermissions: ['erp:write'],
        input: {
          ref: { type: 'text' },
          supplier: { type: 'text' },
          'cost-center': { type: 'text' },
          'amount-cents': { type: 'number' },
          'idempotency-key': { type: 'text', required: false }
        },
        result: {
          'external-id': 'text',
          status: 'text'
        },
        async run(input, { signal, connection }) {
          const { active, activeScope } = resolveExecution(connectionStore, defaultScope, connection);
          const idempotencyKey = input['idempotency-key'] ?? input.ref;
          let response;
          try {
            response = await fetchImpl(active.endpoint + '/orders', {
              method: 'POST',
              headers: {
                ...active.headers,
                'content-type': 'application/json',
                accept: 'application/json',
                'idempotency-key': idempotencyKey
              },
              body: JSON.stringify({
                ref: input.ref,
                supplier: input.supplier,
                costCenter: input['cost-center'],
                amountCents: input['amount-cents']
              }),
              signal
            });
          } catch (error) {
            if (signal?.aborted || error?.name === 'AbortError' || error?.name === 'TimeoutError') {
              throw connectorError('temporary-failure', 'External ERP request timed out after dispatch.', {
                code: 'timeout',
                retryable: false,
                uncertain: true
              });
            }
            throw connectorError('temporary-failure', 'Network connection dropped while creating ERP order.', {
              code: 'network-interrupted',
              retryable: false,
              uncertain: true
            });
          }

          if (response.status === 401 || response.status === 403) {
            await response.arrayBuffer().catch(() => {});
            const probeResult = await connectionStore.testConnection(activeScope, {
              probe: async () => ({ status: response.status })
            });
            throw connectorError('permission-denied', probeResult.guidance, {
              code: 'connection-expired',
              status: response.status
            });
          }

          if (response.status === 429) {
            const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
            await response.arrayBuffer().catch(() => {});
            throw connectorError('temporary-failure', 'ERP endpoint rate limit reached (HTTP 429).', {
              code: 'rate-limited',
              status: 429,
              retryable: true,
              retryAfterMs
            });
          }

          if (response.status >= 500) {
            await response.arrayBuffer().catch(() => {});
            throw connectorError('temporary-failure', 'ERP endpoint returned HTTP ' + response.status + '.', {
              code: 'upstream-' + response.status,
              status: response.status,
              retryable: true
            });
          }

          if (!response.ok) {
            await response.arrayBuffer().catch(() => {});
            throw connectorError('permanent-failure', 'ERP rejected order with HTTP ' + response.status + '.', {
              code: 'rejected-' + response.status,
              status: response.status,
              retryable: false
            });
          }

          const payload = await response.json();
          return {
            'external-id': String(payload.externalId ?? ''),
            status: String(payload.status ?? 'created')
          };
        }
      },

      'list-orders': {
        mode: 'read',
        timeoutMs: 5000,
        maxRows: 100,
        requiredPermissions: ['erp:read'],
        input: {
          limit: { type: 'number', required: false }
        },
        rows: {
          'external-id': 'text',
          ref: 'text',
          supplier: 'text',
          status: 'text'
        },
        async run(input, { signal, connection }) {
          const { active, activeScope } = resolveExecution(connectionStore, defaultScope, connection);
          const query = Number.isFinite(input.limit) ? '?limit=' + encodeURIComponent(String(input.limit)) : '';
          let response;
          try {
            response = await fetchImpl(active.endpoint + '/orders' + query, {
              method: 'GET',
              headers: {
                ...active.headers,
                accept: 'application/json'
              },
              signal
            });
          } catch {
            throw connectorError('temporary-failure', 'Network error while reading ERP orders.', {
              code: 'network-error',
              retryable: true
            });
          }

          if (response.status === 401 || response.status === 403) {
            await response.arrayBuffer().catch(() => {});
            const probeResult = await connectionStore.testConnection(activeScope, {
              probe: async () => ({ status: response.status })
            });
            throw connectorError('permission-denied', probeResult.guidance, {
              code: 'connection-expired',
              status: response.status
            });
          }

          if (!response.ok) {
            await response.arrayBuffer().catch(() => {});
            const kind = response.status === 429 || response.status >= 500 ? 'temporary-failure' : 'permanent-failure';
            throw connectorError(kind, 'ERP list-orders returned HTTP ' + response.status + '.', {
              status: response.status,
              ...(response.status === 429 ? { retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')) } : {})
            });
          }

          const payload = await response.json();
          const list = Array.isArray(payload.orders) ? payload.orders : [];
          return list.map(row => ({
            'external-id': String(row['external-id'] ?? row.externalId ?? ''),
            ref: String(row.ref ?? ''),
            supplier: String(row.supplier ?? ''),
            status: String(row.status ?? '')
          }));
        }
      }
    }
  });

  return Object.freeze({
    id: 'erp-webhook-pack',
    version: '1.0.0',
    permissions: connector.permissions,
    connectors: { [connector.name]: connector }
  });
}

function normalizeGrantList(rawGrants) {
  if (!Array.isArray(rawGrants)) return [];
  return [...new Set(rawGrants.filter(item => typeof item === 'string' && item.trim()))];
}

async function resolveQueuedGrants(queued, resolvePermissions) {
  const queuedGrants = Array.isArray(queued.permissions)
    ? normalizeGrantList(queued.permissions)
    : null;
  if (typeof resolvePermissions !== 'function') {
    return queuedGrants ?? [];
  }
  const dynamicGrants = normalizeGrantList(await resolvePermissions(queued));
  if (!queuedGrants) return dynamicGrants;
  const dynamicSet = new Set(dynamicGrants);
  return queuedGrants.filter(permission => dynamicSet.has(permission));
}

export async function processQueuedErpDeliveries({
  deliveryQueue,
  pack,
  connectionStore,
  resolvePermissions,
  limit
} = {}) {
  if (!deliveryQueue || typeof deliveryQueue.processDue !== 'function') {
    throw new TypeError('deliveryQueue with processDue is required.');
  }
  if (!connectionStore || typeof connectionStore.resolveForExecution !== 'function') {
    throw new TypeError('connectionStore with resolveForExecution is required.');
  }

  return deliveryQueue.processDue({
    limit,
    execute: async queued => {
      let queuedScope;
      try {
        queuedScope = normalizeScope(queued.connectionScope);
      } catch {
        throw connectorError(
          'permission-denied',
          'Queued delivery job has a missing or mismatched connection scope.',
          { code: 'invalid-connection-scope', status: 403 }
        );
      }
      if (queuedScope.appId !== queued.appId || queuedScope.connectorId !== queued.connector) {
        throw connectorError(
          'permission-denied',
          'Queued delivery job has a missing or mismatched connection scope.',
          { code: 'invalid-connection-scope', status: 403 }
        );
      }

      const connector = pack?.connectors?.[queued.connector];
      const operation = connector?.operations?.[queued.operation];
      if (!operation) {
        throw connectorError(
          'permanent-failure',
          'Queued connector operation ' + queued.connector + '.' + queued.operation + ' is not registered.',
          { code: 'unknown-operation' }
        );
      }

      const effectivePermissions = await resolveQueuedGrants(queued, resolvePermissions);
      const active = connectionStore.resolveForExecution(queuedScope);
      const invokeInput = {
        ...queued.input,
        ...(operation.input?.['idempotency-key'] ? { 'idempotency-key': queued.idempotencyKey } : {})
      };
      const outcome = await invokeConnectorAsync(operation, invokeInput, {
        permissions: effectivePermissions,
        connection: active
      });
      return {
        externalId: outcome?.['external-id'] ?? null,
        summary: outcome && !Array.isArray(outcome)
          ? 'ERP order ' + (outcome['external-id'] ?? '') + ' (' + (outcome.status ?? 'ok') + ')'
          : 'Completed ' + queued.connector + '.' + queued.operation
      };
    }
  });
}

export async function dispatchApprovedOrder({
  deliveryQueue,
  pack,
  connectionStore,
  scope,
  appId,
  revision = '1',
  recordId,
  order,
  permissions = ['erp:read', 'erp:write'],
  resolvePermissions,
  idempotentProvider = true
}) {
  const jobScope = normalizeScope(scope);
  const effectiveAppId = appId ?? jobScope.appId;
  if (effectiveAppId !== jobScope.appId) {
    throw new Error('dispatchApprovedOrder appId must match scope.appId.');
  }
  if (!Array.isArray(permissions) || permissions.some(item => typeof item !== 'string' || !item.trim())) {
    throw new TypeError('dispatchApprovedOrder permissions must be an array of non-empty strings.');
  }

  const { job, duplicate } = deliveryQueue.enqueue({
    idempotencyKey: buildScopedIdempotencyKey(jobScope, revision, recordId, 'create-order'),
    appId: effectiveAppId,
    revision,
    recordId,
    connector: jobScope.connectorId,
    operation: 'create-order',
    connectionScope: jobScope,
    permissions: [...permissions],
    input: {
      ref: recordId,
      supplier: order.supplier,
      'cost-center': order.costCenter,
      'amount-cents': order.amountCents
    },
    idempotentProvider
  });

  const summary = await processQueuedErpDeliveries({
    deliveryQueue,
    pack,
    connectionStore,
    resolvePermissions
  });

  return { jobId: job.jobId, duplicate, summary, job: deliveryQueue.getJob(job.jobId) };
}
