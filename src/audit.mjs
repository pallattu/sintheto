import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fingerprint } from './fingerprint.mjs';
import { fail, text } from './validation.mjs';

const genesisHash = '0'.repeat(64);
const hashPattern = /^[0-9a-f]{64}$/;
const staleLockMs = 5_000;

export function createLocalAudit(directory) {
  const file = join(directory, 'actions.audit.jsonl');
  return event => appendFileSync(file, JSON.stringify(event) + '\n', { mode: 0o600 });
}

function ownedDirectory(path) {
  try { mkdirSync(path, { recursive: true, mode: 0o700 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  if (!lstatSync(path).isDirectory()) throw new Error('Audit directory path must be a directory: ' + path);
  return path;
}

function writeAtomic(filePath, body) {
  const temp = filePath + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, body, { flag: 'wx', mode: 0o600 });
    renameSync(temp, filePath);
  } finally {
    try { unlinkSync(temp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function computeEntryHash(core) {
  return createHash('sha256').update(JSON.stringify(core)).digest('hex');
}

function computeSignature(digestHex, signingSecret) {
  return createHmac('sha256', signingSecret).update(digestHex).digest('hex');
}

function computeMetaSignature(metaCore, signingSecret) {
  return createHmac('sha256', signingSecret).update(JSON.stringify(metaCore)).digest('hex');
}

function safeHexEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (!hashPattern.test(provided) || !hashPattern.test(expected)) return false;
  return timingSafeEqual(Buffer.from(provided, 'hex'), Buffer.from(expected, 'hex'));
}

function sanitizeAuditInput(input = {}) {
  return {
    eventType: String(input.eventType ?? 'runtime.action').slice(0, 80),
    actor: input.actor ? String(input.actor).slice(0, 128) : 'system',
    appId: input.appId ? String(input.appId).slice(0, 64) : null,
    releaseId: input.releaseId ? String(input.releaseId).slice(0, 64) : null,
    definitionHash: input.definitionHash ? String(input.definitionHash).slice(0, 64) : null,
    action: input.action ? String(input.action).slice(0, 80) : null,
    recordId: input.recordId ? String(input.recordId).slice(0, 128) : null,
    checksPassed: Array.isArray(input.checksPassed) ? input.checksPassed.slice(0, 30).map(item => String(item).slice(0, 80)) : [],
    capabilities: Array.isArray(input.capabilities) ? input.capabilities.slice(0, 100).map(item => String(item).slice(0, 80)) : [],
    correlationId: input.correlationId ? String(input.correlationId).slice(0, 64) : null
  };
}

function withAuditLock(lockPath, fn) {
  const deadline = Date.now() + 2_000;
  let fd;
  while (true) {
    try {
      fd = openSync(lockPath, 'wx', 0o600);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const ageMs = Date.now() - statSync(lockPath).mtimeMs;
        if (ageMs > staleLockMs) {
          unlinkSync(lockPath);
          continue;
        }
      } catch (statError) {
        if (statError.code === 'ENOENT') continue;
      }
      if (Date.now() >= deadline) {
        fail('Timed out acquiring production audit log lock.');
      }
      // Short synchronous backoff using Atomics.wait without adding dependencies.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
  try {
    return fn();
  } finally {
    try { closeSync(fd); } finally {
      try { unlinkSync(lockPath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
}

export function createProductionAudit({
  directory,
  retentionDays = 90,
  maxEntries = 10_000,
  signingSecret = null,
  now = () => Date.now()
} = {}) {
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) {
    throw new RangeError('retentionDays must be an integer between 1 and 3650');
  }
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 200_000) {
    throw new RangeError('maxEntries must be an integer between 1 and 200000');
  }
  if (signingSecret !== null && (typeof signingSecret !== 'string' || !signingSecret.length)) {
    throw new TypeError('signingSecret must be a non-empty string or null');
  }

  const dir = directory ? ownedDirectory(resolve(directory)) : null;
  const logPath = dir ? join(dir, 'production.audit.jsonl') : null;
  const metaPath = dir ? join(dir, 'production.audit.meta.json') : null;
  const lockPath = dir ? join(dir, '.production.audit.lock') : null;

  function makeMetaCore({ initialPrevHash, nextSeq, lastHash, entryCount }) {
    return { initialPrevHash, nextSeq, lastHash, entryCount };
  }

  function serializeMeta(metaCore) {
    const payload = signingSecret
      ? { ...metaCore, metaSignature: computeMetaSignature(metaCore, signingSecret) }
      : metaCore;
    return JSON.stringify(payload) + '\n';
  }

  function loadMeta() {
    if (!metaPath) return { initialPrevHash: genesisHash, nextSeq: 1, lastHash: null, entryCount: null, metaSignature: null, exists: false };
    try {
      const parsed = JSON.parse(readFileSync(metaPath, 'utf8'));
      return {
        initialPrevHash: hashPattern.test(parsed?.initialPrevHash) ? parsed.initialPrevHash : genesisHash,
        nextSeq: Number.isInteger(parsed?.nextSeq) ? parsed.nextSeq : 1,
        lastHash: hashPattern.test(parsed?.lastHash) ? parsed.lastHash : null,
        entryCount: Number.isInteger(parsed?.entryCount) && parsed.entryCount >= 0 ? parsed.entryCount : null,
        metaSignature: typeof parsed?.metaSignature === 'string' ? parsed.metaSignature : null,
        exists: true
      };
    } catch (error) {
      if (error.code === 'ENOENT') {
        return { initialPrevHash: genesisHash, nextSeq: 1, lastHash: null, entryCount: null, metaSignature: null, exists: false };
      }
      throw error;
    }
  }

  function loadRawLines() {
    if (!logPath) return [];
    let body;
    try { body = readFileSync(logPath, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    return body.split('\n').filter(line => line.trim().length > 0);
  }

  const memoryEntries = [];
  let memoryMeta = { initialPrevHash: genesisHash, nextSeq: 1, lastHash: genesisHash, entryCount: 0, metaSignature: null, exists: false };

  function getState() {
    if (!logPath) return { meta: memoryMeta, entries: memoryEntries };
    const lines = loadRawLines();
    const entries = lines.map(line => JSON.parse(line));
    return { meta: loadMeta(), entries };
  }

  function runLocked(fn) {
    return lockPath ? withAuditLock(lockPath, fn) : fn();
  }

  function buildCheckpoint(meta, entries) {
    const lastEntry = entries.length ? entries[entries.length - 1] : null;
    const core = {
      format: 'sintheto-audit-checkpoint/1',
      at: new Date(now()).toISOString(),
      initialPrevHash: meta.initialPrevHash,
      nextSeq: meta.nextSeq,
      entryCount: entries.length,
      lastSeq: lastEntry?.seq ?? 0,
      lastHash: lastEntry?.entryHash ?? meta.initialPrevHash
    };
    return Object.freeze({
      ...core,
      ...(signingSecret ? { signature: computeMetaSignature(core, signingSecret) } : {})
    });
  }

  return Object.freeze({
    record(event) {
      return runLocked(() => {
        const clean = sanitizeAuditInput(event);
        text(clean.eventType, 'audit eventType', 80);
        const { meta, entries } = getState();
        if (entries.length >= maxEntries) fail('Production audit log reached its configured maxEntries limit.');
        const seq = Math.max(meta.nextSeq, entries.length ? entries[entries.length - 1].seq + 1 : 1);
        const prevHash = entries.length ? entries[entries.length - 1].entryHash : meta.initialPrevHash;
        const at = new Date(now()).toISOString();
        const core = { seq, at, ...clean, prevHash };
        const entryHash = computeEntryHash(core);
        const entry = {
          ...core,
          entryHash,
          ...(signingSecret ? { signature: computeSignature(entryHash, signingSecret) } : {})
        };
        const nextCore = makeMetaCore({
          initialPrevHash: meta.initialPrevHash,
          nextSeq: seq + 1,
          lastHash: entryHash,
          entryCount: entries.length + 1
        });
        if (logPath) {
          appendFileSync(logPath, JSON.stringify(entry) + '\n', { mode: 0o600 });
          writeAtomic(metaPath, serializeMeta(nextCore));
        } else {
          memoryEntries.push(entry);
          memoryMeta = { ...nextCore, metaSignature: signingSecret ? computeMetaSignature(nextCore, signingSecret) : null, exists: true };
        }
        return entry;
      });
    },

    verifyChain() {
      const meta = logPath ? loadMeta() : memoryMeta;
      const rawEntries = [];
      if (logPath) {
        for (const [index, line] of loadRawLines().entries()) {
          try { rawEntries.push(JSON.parse(line)); }
          catch { return { ok: false, count: rawEntries.length, brokenAt: index + 1, reason: 'Malformed JSONL audit line.' }; }
        }
      } else {
        rawEntries.push(...memoryEntries);
      }

      if (signingSecret && meta.exists && meta.lastHash !== null && meta.entryCount !== null) {
        const metaCore = makeMetaCore(meta);
        if (!safeHexEqual(meta.metaSignature, computeMetaSignature(metaCore, signingSecret))) {
          return { ok: false, count: rawEntries.length, brokenAt: null, reason: 'Audit metadata checkpoint signature verification failed.' };
        }
      }

      let expectedPrev = meta.initialPrevHash;
      for (const entry of rawEntries) {
        if (entry.prevHash !== expectedPrev) {
          return { ok: false, count: rawEntries.length, brokenAt: entry.seq ?? null, reason: 'Hash chain prevHash mismatch.' };
        }
        const { entryHash, signature, ...core } = entry;
        const recomputed = computeEntryHash(core);
        if (recomputed !== entryHash) {
          return { ok: false, count: rawEntries.length, brokenAt: entry.seq ?? null, reason: 'Entry digest tamper detected.' };
        }
        if (signingSecret && !safeHexEqual(signature, computeSignature(entryHash, signingSecret))) {
          return { ok: false, count: rawEntries.length, brokenAt: entry.seq ?? null, reason: 'HMAC signature verification failed.' };
        }
        expectedPrev = entryHash;
      }

      if (meta.entryCount !== null && rawEntries.length !== meta.entryCount) {
        return { ok: false, count: rawEntries.length, brokenAt: null, reason: 'Audit log entry count mismatch (possible truncation).' };
      }
      if (meta.lastHash !== null && expectedPrev !== meta.lastHash) {
        return { ok: false, count: rawEntries.length, brokenAt: null, reason: 'Audit log tail hash mismatch (possible truncation).' };
      }
      return { ok: true, count: rawEntries.length, brokenAt: null, reason: '' };
    },

    exportCheckpoint() {
      const { meta, entries } = getState();
      return buildCheckpoint(meta, entries);
    },

    verifyCheckpoint(checkpoint) {
      if (!checkpoint || checkpoint.format !== 'sintheto-audit-checkpoint/1') {
        return { ok: false, reason: 'Invalid audit checkpoint format.' };
      }
      const { signature, ...core } = checkpoint;
      if (signingSecret) {
        if (!safeHexEqual(signature, computeMetaSignature(core, signingSecret))) {
          return { ok: false, reason: 'Audit checkpoint signature verification failed.' };
        }
      }
      const chain = this.verifyChain();
      if (!chain.ok) return { ok: false, reason: chain.reason };
      const { meta, entries } = getState();
      const lastEntry = entries.length ? entries[entries.length - 1] : null;
      const actualLastHash = lastEntry?.entryHash ?? meta.initialPrevHash;
      if (entries.length !== core.entryCount || actualLastHash !== core.lastHash) {
        return { ok: false, reason: 'Audit log does not match checkpoint head.' };
      }
      return { ok: true, reason: '' };
    },

    readEntries(filter = {}) {
      const { entries } = getState();
      return entries.filter(entry =>
        (!filter.releaseId || entry.releaseId === filter.releaseId) &&
        (!filter.appId || entry.appId === filter.appId) &&
        (!filter.actor || entry.actor === filter.actor) &&
        (!filter.recordId || entry.recordId === filter.recordId) &&
        (!filter.eventType || entry.eventType === filter.eventType) &&
        (!filter.correlationId || entry.correlationId === filter.correlationId) &&
        (!filter.action || entry.action === filter.action)
      );
    },

    pruneExpired({ retentionDays: overrideDays = retentionDays, now: overrideNow = now } = {}) {
      return runLocked(() => {
        const days = overrideDays;
        if (!Number.isInteger(days) || days < 1) throw new RangeError('retentionDays must be a positive integer');
        const cutoffMs = overrideNow() - days * 86_400_000;
        const { entries } = getState();
        const expired = [];
        const active = [];
        for (const entry of entries) {
          if (Date.parse(entry.at) < cutoffMs && active.length === 0) expired.push(entry);
          else active.push(entry);
        }
        if (!expired.length) return { archivedCount: 0, remainingCount: entries.length, archivePath: null };

        const nextInitialPrev = expired[expired.length - 1].entryHash;
        const nextSeq = entries[entries.length - 1].seq + 1;
        const lastHash = active.length ? active[active.length - 1].entryHash : nextInitialPrev;
        const nextCore = makeMetaCore({
          initialPrevHash: nextInitialPrev,
          nextSeq,
          lastHash,
          entryCount: active.length
        });
        let archivePath = null;
        if (dir) {
          archivePath = join(dir, 'production.audit.archive.' + overrideNow() + '.jsonl');
          writeAtomic(archivePath, expired.map(item => JSON.stringify(item)).join('\n') + '\n');
          writeAtomic(logPath, active.map(item => JSON.stringify(item)).join('\n') + (active.length ? '\n' : ''));
          writeAtomic(metaPath, serializeMeta(nextCore));
        } else {
          memoryEntries.splice(0, memoryEntries.length, ...active);
          memoryMeta = { ...nextCore, metaSignature: signingSecret ? computeMetaSignature(nextCore, signingSecret) : null, exists: true };
        }
        return { archivedCount: expired.length, remainingCount: active.length, archivePath };
      });
    }
  });
}

export function traceReleaseAndActions({
  releaseDirectory,
  auditDirectory,
  releaseId,
  recordId,
  actionId,
  signingSecret = null
} = {}) {
  if (!releaseDirectory || !auditDirectory) {
    throw new TypeError('traceReleaseAndActions requires both releaseDirectory and auditDirectory.');
  }
  const ledger = JSON.parse(readFileSync(join(resolve(releaseDirectory), 'releases.json'), 'utf8'));
  const targetReleaseId = releaseId ?? ledger.active;
  const snapshot = (ledger.releases ?? []).find(entry => entry.id === targetReleaseId) ?? null;
  if (!snapshot) fail('Release not found in ledger: ' + targetReleaseId);

  const operations = (ledger.operations ?? []).filter(op => op.release === targetReleaseId);
  const apps = (snapshot.definitions ?? []).map(def => ({
    appId: def.id,
    title: def.title,
    definitionHash: fingerprint(def),
    access: def.access ?? null,
    entities: (def.entities ?? []).map(ent => ent.id),
    pages: (def.pages ?? []).map(page => page.id)
  }));

  const audit = createProductionAudit({ directory: auditDirectory, signingSecret });
  const chainStatus = audit.verifyChain();
  const auditEntries = audit.readEntries({
    releaseId: targetReleaseId,
    ...(recordId ? { recordId } : {}),
    ...(actionId ? { action: actionId } : {})
  });

  return Object.freeze({
    releaseId: snapshot.id,
    active: ledger.active === snapshot.id,
    pin: snapshot.pin,
    apps,
    operations,
    chainVerified: chainStatus.ok,
    chainReport: chainStatus,
    auditEntries
  });
}
