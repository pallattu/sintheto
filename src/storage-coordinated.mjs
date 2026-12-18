import { randomUUID } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createFileStorage } from './storage.mjs';
import { id, text } from './validation.mjs';

export class StorageConflictError extends Error {
  constructor(scope, app, collection, expectedVersion, actualVersion, detail = '') {
    super(
      'Storage conflict on ' + scope + '/' + app + '/' + collection +
      ': expected version ' + expectedVersion + ', current version is ' + actualVersion + '.' +
      (detail ? ' ' + detail : '')
    );
    this.name = 'StorageConflictError';
    this.code = 'STORAGE_CONFLICT';
    this.expectedVersion = expectedVersion;
    this.actualVersion = actualVersion;
  }
}

export class WorkerLeaseError extends Error {
  constructor(message, { holder = null } = {}) {
    super(message);
    this.name = 'WorkerLeaseError';
    this.code = 'WORKER_LEASE_ERROR';
    this.holder = holder;
  }
}

function ownedDirectory(path) {
  try { mkdirSync(path, { recursive: true, mode: 0o700 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  if (!lstatSync(path).isDirectory()) throw new Error('Storage path must be a directory: ' + path);
  return path;
}

function writeJsonAtomic(filePath, value) {
  const temp = filePath + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temp, filePath);
  } finally {
    try { unlinkSync(temp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function writeExclusiveFile(filePath, value) {
  const temp = filePath + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
    try {
      linkSync(temp, filePath);
      return true;
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      throw error;
    }
  } finally {
    try { unlinkSync(temp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function readJsonOptional(filePath) {
  try { return JSON.parse(readFileSync(filePath, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms));

export function createCoordinatedStorage(
  directory,
  { leaseMs = 5000, lockTimeoutMs = 2000, now = () => Date.now(), maxRows, maxBytes, maxReceipts, maxReceiptBytes } = {}
) {
  if (!Number.isInteger(leaseMs) || leaseMs < 10 || leaseMs > 300_000) {
    throw new RangeError('leaseMs must be an integer between 10 and 300000');
  }
  if (!Number.isInteger(lockTimeoutMs) || lockTimeoutMs < 10 || lockTimeoutMs > 60_000) {
    throw new RangeError('lockTimeoutMs must be an integer between 10 and 60000');
  }

  const rootDir = resolve(directory);
  const base = createFileStorage(rootDir, { maxRows, maxBytes, maxReceipts, maxReceiptBytes });
  const locksDir = ownedDirectory(join(rootDir, '.locks'));
  const versionsDir = ownedDirectory(join(rootDir, '.versions'));

  function checkCollectionArgs(scope, app, collection) {
    if (scope !== 'workflow' && scope !== 'entity') throw new Error('Unsupported storage scope: ' + scope);
    id(app, 'app storage id');
    id(collection, 'collection storage id');
    return scope + '.' + app + '.' + collection;
  }

  function versionPath(key) { return join(versionsDir, key + '.ver.json'); }
  function commitSlotPath(key, version) { return join(versionsDir, key + '.v' + version + '.commit'); }
  function lockPath(key) { return join(locksDir, key + '.lock'); }

  function readCurrentVersion(key) {
    const entry = readJsonOptional(versionPath(key));
    return Number.isInteger(entry?.version) ? entry.version : 0;
  }

  function writeNextVersion(key, version) {
    writeJsonAtomic(versionPath(key), { version, updatedAt: new Date(now()).toISOString() });
  }

  function isLockExpired(entry, currentMs) {
    if (!entry) return false;
    if (Number.isFinite(entry.expiresAt)) return entry.expiresAt <= currentMs;
    return Number.isFinite(entry.acquiredAt) && entry.acquiredAt + leaseMs <= currentMs;
  }

  function unlinkIfMatchingToken(filePath, expectedToken) {
    const existing = readJsonOptional(filePath);
    if (existing && existing.token === expectedToken) {
      try { unlinkSync(filePath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }

  function tryAcquireFileLock(filePath, owner) {
    const token = randomUUID();
    const currentMs = now();
    const lockRecord = { owner, token, acquiredAt: currentMs, expiresAt: currentMs + leaseMs };
    if (writeExclusiveFile(filePath, lockRecord)) return lockRecord;

    const existing = readJsonOptional(filePath);
    if (!existing) {
      return writeExclusiveFile(filePath, lockRecord) ? lockRecord : null;
    }
    if (!isLockExpired(existing, currentMs)) return null;

    const reclaimTag = typeof existing.token === 'string' && existing.token ? existing.token : 'unknown';
    const reclaimFile = filePath + '.reclaim.' + reclaimTag;
    const reclaimRecord = {
      owner,
      token,
      reclaiming: reclaimTag,
      acquiredAt: currentMs,
      expiresAt: currentMs + leaseMs
    };
    if (!writeExclusiveFile(reclaimFile, reclaimRecord)) {
      const reclaimEntry = readJsonOptional(reclaimFile);
      if (isLockExpired(reclaimEntry, currentMs)) {
        try { unlinkSync(reclaimFile); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      return null;
    }

    try {
      const current = readJsonOptional(filePath);
      if (current && current.token === existing.token && isLockExpired(current, now())) {
        try { unlinkSync(filePath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      const retryMs = now();
      const retryRecord = { owner, token, acquiredAt: retryMs, expiresAt: retryMs + leaseMs };
      return writeExclusiveFile(filePath, retryRecord) ? retryRecord : null;
    } finally {
      try { unlinkSync(reclaimFile); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }

  function hasValidLock(filePath, lock) {
    const currentMs = now();
    if (!lock || currentMs >= lock.expiresAt) return false;
    const existing = readJsonOptional(filePath);
    return Boolean(existing && existing.token === lock.token && !isLockExpired(existing, currentMs));
  }

  function releaseFileLock(filePath, lock) {
    if (!lock || now() >= lock.expiresAt) return;
    unlinkIfMatchingToken(filePath, lock.token);
  }

  async function acquireFileLockAsync(filePath, owner) {
    const deadline = Date.now() + lockTimeoutMs;
    while (true) {
      const lock = tryAcquireFileLock(filePath, owner);
      if (lock) return lock;
      if (Date.now() >= deadline) {
        throw new WorkerLeaseError('Timed out acquiring exclusive lock for ' + owner);
      }
      await delay(3);
    }
  }

  function cleanupCommitSlot(slotFile, token) {
    unlinkIfMatchingToken(slotFile, token);
  }

  function claimCommitSlot(key, lockFile, lock, expectedVersion, nextVersion) {
    const slotFile = commitSlotPath(key, nextVersion);
    const slotRecord = {
      owner: lock.owner,
      token: lock.token,
      version: nextVersion,
      acquiredAt: now(),
      expiresAt: lock.expiresAt
    };
    if (writeExclusiveFile(slotFile, slotRecord)) return true;

    const existingSlot = readJsonOptional(slotFile);
    const currentMs = now();
    if (
      existingSlot &&
      isLockExpired(existingSlot, currentMs) &&
      readCurrentVersion(key) === expectedVersion &&
      hasValidLock(lockFile, lock)
    ) {
      unlinkIfMatchingToken(slotFile, existingSlot.token);
      return writeExclusiveFile(slotFile, { ...slotRecord, acquiredAt: now() });
    }
    return false;
  }

  function commitLockedWrite(scope, app, collection, key, lockFile, lock, expectedVersion, rows) {
    if (!hasValidLock(lockFile, lock)) {
      throw new StorageConflictError(
        scope,
        app,
        collection,
        expectedVersion,
        readCurrentVersion(key),
        'Lock ownership expired or was lost before commit.'
      );
    }
    const actualVersion = readCurrentVersion(key);
    if (actualVersion !== expectedVersion) {
      throw new StorageConflictError(scope, app, collection, expectedVersion, actualVersion);
    }

    const nextVersion = expectedVersion + 1;
    const slotFile = commitSlotPath(key, nextVersion);
    if (!claimCommitSlot(key, lockFile, lock, expectedVersion, nextVersion)) {
      throw new StorageConflictError(
        scope,
        app,
        collection,
        expectedVersion,
        Math.max(readCurrentVersion(key), nextVersion),
        'Version ' + nextVersion + ' was already claimed by another writer.'
      );
    }

    const postClaimVersion = readCurrentVersion(key);
    if (postClaimVersion !== expectedVersion || !hasValidLock(lockFile, lock)) {
      cleanupCommitSlot(slotFile, lock.token);
      throw new StorageConflictError(
        scope,
        app,
        collection,
        expectedVersion,
        postClaimVersion,
        'Lock ownership expired or version changed before commit.'
      );
    }

    try {
      base.save(scope, app, collection, rows);
      writeNextVersion(key, nextVersion);
    } catch (error) {
      if (readCurrentVersion(key) === expectedVersion) cleanupCommitSlot(slotFile, lock.token);
      throw error;
    }

    if (expectedVersion > 0) {
      try { unlinkSync(commitSlotPath(key, expectedVersion)); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return nextVersion;
  }

  function readVersioned(scope, app, collection) {
    const key = checkCollectionArgs(scope, app, collection);
    for (let attempt = 0; attempt < 5; attempt++) {
      const v1 = readCurrentVersion(key);
      const rows = base.read(scope, app, collection);
      const v2 = readCurrentVersion(key);
      if (v1 === v2) return { version: v2, rows };
    }
    return { version: readCurrentVersion(key), rows: base.read(scope, app, collection) };
  }

  function saveVersioned(scope, app, collection, rows, expectedVersion) {
    const key = checkCollectionArgs(scope, app, collection);
    if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
      throw new TypeError('expectedVersion must be a non-negative integer');
    }
    const lockFile = lockPath(key);
    const lock = tryAcquireFileLock(lockFile, 'saveVersioned');
    if (!lock) {
      const current = readCurrentVersion(key);
      throw new StorageConflictError(scope, app, collection, expectedVersion, current);
    }
    try {
      return commitLockedWrite(scope, app, collection, key, lockFile, lock, expectedVersion, rows);
    } finally {
      releaseFileLock(lockFile, lock);
    }
  }

  async function updateAtomic(scope, app, collection, mutator) {
    if (typeof mutator !== 'function') throw new TypeError('updateAtomic requires a mutator function');
    const key = checkCollectionArgs(scope, app, collection);
    const lockFile = lockPath(key);
    const lock = await acquireFileLockAsync(lockFile, 'updateAtomic');
    try {
      const currentVersion = readCurrentVersion(key);
      const currentRows = base.read(scope, app, collection);
      const nextRows = await mutator(currentRows);
      if (!Array.isArray(nextRows)) throw new TypeError('updateAtomic mutator must return a row array');
      const nextVersion = commitLockedWrite(scope, app, collection, key, lockFile, lock, currentVersion, nextRows);
      return { version: nextVersion, rows: nextRows };
    } finally {
      releaseFileLock(lockFile, lock);
    }
  }

  function leaseFileFor(task) {
    id(task, 'worker task');
    return {
      leaseFile: join(locksDir, task + '.lease.json'),
      mutexFile: join(locksDir, task + '.lease.mutex')
    };
  }

  function withLeaseMutex(mutexFile, owner, fn) {
    const lock = tryAcquireFileLock(mutexFile, owner);
    if (!lock) throw new WorkerLeaseError('Worker lease coordination mutex is busy for ' + owner);
    try { return fn(); }
    finally { releaseFileLock(mutexFile, lock); }
  }

  return Object.freeze({
    read: base.read,
    save(scope, app, collection, rows) {
      const key = checkCollectionArgs(scope, app, collection);
      const lockFile = lockPath(key);
      const lock = tryAcquireFileLock(lockFile, 'save');
      if (!lock) {
        const current = readCurrentVersion(key);
        throw new StorageConflictError(
          scope,
          app,
          collection,
          current,
          current,
          'Collection is currently locked by another writer.'
        );
      }
      try {
        const currentVersion = readCurrentVersion(key);
        commitLockedWrite(scope, app, collection, key, lockFile, lock, currentVersion, rows);
      } finally {
        releaseFileLock(lockFile, lock);
      }
    },
    writeReceipt: base.writeReceipt,
    readVersioned,
    saveVersioned,
    updateAtomic,

    acquireWorkerLease(workerId, { task = 'workflow-worker', strict = false } = {}) {
      text(workerId, 'workerId', 120);
      const { leaseFile, mutexFile } = leaseFileFor(task);
      return withLeaseMutex(mutexFile, workerId, () => {
        const currentMs = now();
        const existing = readJsonOptional(leaseFile);
        let reclaimedFrom = null;
        if (existing && Number.isFinite(existing.expiresAt)) {
          if (existing.expiresAt > currentMs && existing.workerId !== workerId) {
            if (strict) {
              throw new WorkerLeaseError('Worker lease for ' + task + ' is currently held by ' + existing.workerId, {
                holder: existing.workerId
              });
            }
            return { acquired: false, holder: existing.workerId, expiresAt: existing.expiresAt };
          }
          if (existing.expiresAt <= currentMs) {
            reclaimedFrom = existing.workerId;
          }
        }
        const token = randomUUID();
        const expiresAt = currentMs + leaseMs;
        writeJsonAtomic(leaseFile, { workerId, task, token, acquiredAt: currentMs, expiresAt });
        return { acquired: true, workerId, task, token, acquiredAt: currentMs, expiresAt, reclaimedFrom };
      });
    },

    renewWorkerLease(workerId, token, { task = 'workflow-worker' } = {}) {
      text(workerId, 'workerId', 120);
      text(token, 'lease token', 120);
      const { leaseFile, mutexFile } = leaseFileFor(task);
      return withLeaseMutex(mutexFile, workerId, () => {
        const existing = readJsonOptional(leaseFile);
        if (!existing || existing.workerId !== workerId || existing.token !== token) {
          throw new WorkerLeaseError('Worker lease for ' + task + ' is not held by ' + workerId, {
            holder: existing?.workerId ?? null
          });
        }
        const currentMs = now();
        if (Number.isFinite(existing.expiresAt) && existing.expiresAt <= currentMs) {
          throw new WorkerLeaseError('Worker lease for ' + task + ' has expired for ' + workerId, {
            holder: null
          });
        }
        const expiresAt = currentMs + leaseMs;
        writeJsonAtomic(leaseFile, { ...existing, expiresAt });
        return { renewed: true, workerId, task, token, expiresAt };
      });
    },

    releaseWorkerLease(workerId, token, { task = 'workflow-worker' } = {}) {
      text(workerId, 'workerId', 120);
      text(token, 'lease token', 120);
      const { leaseFile, mutexFile } = leaseFileFor(task);
      return withLeaseMutex(mutexFile, workerId, () => {
        const existing = readJsonOptional(leaseFile);
        if (!existing || existing.workerId !== workerId || existing.token !== token) {
          return { released: false };
        }
        try { unlinkSync(leaseFile); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        return { released: true };
      });
    }
  });
}
