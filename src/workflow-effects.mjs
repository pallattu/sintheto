import { roundDecimal } from './data-semantics.mjs';

export function amountToCents(amount, currency = 'USD') {
  const numeric = typeof amount === 'number' ? amount : Number(amount);
  if (!Number.isFinite(numeric)) {
    throw new RangeError('Amount must be a finite number for ' + currency + ' conversion.');
  }
  const rounded = roundDecimal(numeric, 2);
  return Math.round(rounded * 100);
}

export function createWorkflowDeliveryBridge({
  deliveryQueue,
  connector,
  operation,
  connectionScope = null,
  permissions = null,
  approveStates = ['approved'],
  mapRecord,
  idempotentProvider = true
} = {}) {
  if (!deliveryQueue || typeof deliveryQueue.enqueue !== 'function') {
    throw new TypeError('deliveryQueue with enqueue() is required.');
  }
  if (typeof connector !== 'string' || !connector.trim()) {
    throw new TypeError('connector ID is required.');
  }
  if (typeof operation !== 'string' || !operation.trim()) {
    throw new TypeError('operation ID is required.');
  }
  if (typeof mapRecord !== 'function') {
    throw new TypeError('mapRecord function is required.');
  }
  const approvedSet = new Set(approveStates);

  return {
    handleTransition({ appId, workflowId, releaseId = '1', from, to, record, actor = null } = {}) {
      if (!approvedSet.has(to)) {
        return { enqueued: false, reason: 'non-approval-transition', to };
      }
      if (!record?.id) {
        return { enqueued: false, reason: 'missing-record' };
      }
      const ws = connectionScope?.workspaceId ?? 'default';
      const idempotencyKey = [ws, appId, workflowId, record.id, to].join(':').slice(0, 128);
      const input = mapRecord(record, { appId, workflowId, releaseId, from, to, actor });
      const result = deliveryQueue.enqueue({
        idempotencyKey,
        appId,
        revision: releaseId || '1',
        recordId: record.id,
        connector,
        operation,
        connectionScope,
        permissions,
        input,
        idempotentProvider
      });
      return { enqueued: true, duplicate: result.duplicate, job: result.job };
    }
  };
}
