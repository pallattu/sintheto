import { createHash } from 'node:crypto';
import { deadlineStatus } from './workflow-deadline.mjs';

const META_APP = 'sintheto-meta';
const META_COLLECTION = 'notifications';

function dedupeKey(appId, workflowId, recordId, kind, recipient) {
  return createHash('sha256')
    .update([appId, workflowId, recordId, kind, recipient].join('\0'))
    .digest('hex');
}

function readSentLog(storage) {
  if (!storage || typeof storage.read !== 'function') return [];
  const rows = storage.read('entity', META_APP, META_COLLECTION);
  return Array.isArray(rows) ? rows : [];
}

function saveSentLog(storage, rows) {
  if (!storage || typeof storage.save !== 'function') return;
  storage.save('entity', META_APP, META_COLLECTION, rows);
}

export function createNotificationDispatcher({ storage = null, send, now = () => Date.now() } = {}) {
  if (typeof send !== 'function') throw new TypeError('Notification send callback must be a function.');
  const memorySeen = new Set();

  function hasSent(key) {
    if (memorySeen.has(key)) return true;
    const rows = readSentLog(storage);
    return rows.some(row => row.key === key);
  }

  function recordSent(entry) {
    memorySeen.add(entry.key);
    if (!storage) return;
    const rows = readSentLog(storage);
    if (rows.some(row => row.key === entry.key)) return;
    rows.push(entry);
    saveSentLog(storage, rows);
  }

  async function dispatchOne({ appId, workflowId, record, kind, recipient, summary }) {
    const cleanRecipient = String(recipient ?? '').trim();
    if (!cleanRecipient) return { sent: false, reason: 'missing-recipient' };
    const key = dedupeKey(appId, workflowId, record.id, kind, cleanRecipient);
    if (hasSent(key)) return { sent: false, deduplicated: true, key };
    const at = new Date(now()).toISOString();
    const message = {
      key,
      appId,
      workflowId,
      recordId: record.id,
      state: record.state,
      kind,
      recipient: cleanRecipient,
      summary,
      at
    };
    await send(message);
    recordSent({
      id: key,
      key,
      appId,
      workflowId,
      recordId: record.id,
      kind,
      recipient: cleanRecipient,
      at
    });
    return { sent: true, deduplicated: false, key, message };
  }

  return {
    async notifySubmission({ appId, workflow, record, recipients = [] }) {
      const kind = record.state === 'escalated-review' ? 'escalated' : 'submitted';
      const results = [];
      for (const recipient of recipients) {
        results.push(await dispatchOne({
          appId,
          workflowId: workflow.id,
          record,
          kind,
          recipient,
          summary: (kind === 'escalated' ? 'Escalated request' : 'New request') + ': ' + record.text
        }));
      }
      return results;
    },

    async notifyDecision({ appId, workflow, record, decision, recipients = [] }) {
      const results = [];
      for (const recipient of recipients) {
        results.push(await dispatchOne({
          appId,
          workflowId: workflow.id,
          record,
          kind: 'decided',
          recipient,
          summary: 'Decision recorded (' + (decision || record.state) + '): ' + record.text
        }));
      }
      return results;
    },

    async scanOverdueReminders({ appId, workflow, records = [], resolveRecipients }) {
      if (!workflow?.deadline || typeof resolveRecipients !== 'function') return [];
      const currentMs = now();
      const activeStates = new Set(workflow.deadline.activeStates ?? []);
      const results = [];
      for (const record of records) {
        // Resolved or inactive records never generate reminders
        if (!activeStates.has(record.state)) continue;
        const status = deadlineStatus(workflow, record, currentMs);
        if (status !== 'overdue' && status !== 'escalation') continue;
        const recipients = await resolveRecipients({ appId, workflow, record, kind: status });
        for (const recipient of recipients ?? []) {
          results.push(await dispatchOne({
            appId,
            workflowId: workflow.id,
            record,
            kind: status,
            recipient,
            summary: (status === 'escalation' ? 'Escalation reminder' : 'Overdue reminder') + ': ' + record.text
          }));
        }
      }
      return results;
    },

    sentCount() {
      return Math.max(memorySeen.size, readSentLog(storage).length);
    }
  };
}
