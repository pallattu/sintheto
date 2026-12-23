import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createCoordinatedStorage, StorageConflictError, WorkerLeaseError } from './storage-coordinated.mjs';
import { CollectionLimitError } from './storage.mjs';
import { fail, id, text } from './validation.mjs';

const require = createRequire(import.meta.url);
let cachedDatabaseSync = null;
function loadDatabaseSync() {
  if (!cachedDatabaseSync) ({ DatabaseSync: cachedDatabaseSync } = require('node:sqlite'));
  return cachedDatabaseSync;
}

const slugPattern = /^[a-z][a-z0-9-]{0,47}$/;

function checkCollectionArgs(scope, app, collection) {
  if (scope !== 'workflow' && scope !== 'entity') fail('Unsupported storage scope: ' + scope);
  id(app, 'app storage id');
  id(collection, 'collection storage id');
}

function initSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS collections (
      scope TEXT NOT NULL,
      app TEXT NOT NULL,
      collection TEXT NOT NULL,
      version INTEGER NOT NULL,
      rows_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (scope, app, collection)
    );
    CREATE TABLE IF NOT EXISTS worker_leases (
      lease_key TEXT PRIMARY KEY,
      worker_id TEXT NOT NULL,
      token TEXT NOT NULL,
      acquired_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS receipts (
      id TEXT PRIMARY KEY,
      app TEXT NOT NULL,
      collection TEXT NOT NULL,
      body_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore rollback errors if already aborted */ }
    throw error;
  }
}

export function createSqliteStorage(
  filePath,
  {
    leaseMs = 5000,
    now = () => Date.now(),
    maxRows = Infinity,
    maxBytes = Infinity,
    maxReceipts = Infinity,
    maxReceiptBytes = Infinity
  } = {}
) {
  if (!filePath || typeof filePath !== 'string') throw new TypeError('createSqliteStorage requires a filePath');
  if (!Number.isInteger(leaseMs) || leaseMs < 10 || leaseMs > 300_000) {
    throw new RangeError('leaseMs must be an integer between 10 and 300000');
  }

  const dbPath = resolve(filePath);
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const DatabaseSync = loadDatabaseSync();
  let db = new DatabaseSync(dbPath);
  initSchema(db);

  function validateRows(rows) {
    if (!Array.isArray(rows)) throw new TypeError('Collection rows must be an array');
    if (rows.length > maxRows) throw new CollectionLimitError();
    const serialized = JSON.stringify(rows);
    if (Buffer.byteLength(serialized) > maxBytes) throw new CollectionLimitError();
    return serialized;
  }

  function readVersionedInternal(scope, app, collection) {
    const row = db
      .prepare('SELECT version, rows_json FROM collections WHERE scope = ? AND app = ? AND collection = ?')
      .get(scope, app, collection);
    if (!row) return { version: 0, rows: [] };
    if (maxBytes !== Infinity && Buffer.byteLength(row.rows_json) > maxBytes) throw new CollectionLimitError();
    const rows = JSON.parse(row.rows_json);
    if (rows.length > maxRows) throw new CollectionLimitError();
    return { version: row.version, rows };
  }

  function saveVersionedInternal(scope, app, collection, rows, expectedVersion) {
    const serialized = validateRows(rows);
    const updatedAt = new Date(now()).toISOString();
    return withTransaction(db, () => {
      const current = db
        .prepare('SELECT version FROM collections WHERE scope = ? AND app = ? AND collection = ?')
        .get(scope, app, collection);
      const actualVersion = current ? current.version : 0;
      if (actualVersion !== expectedVersion) {
        throw new StorageConflictError(scope, app, collection, expectedVersion, actualVersion);
      }
      const nextVersion = actualVersion + 1;
      db.prepare(`
        INSERT INTO collections (scope, app, collection, version, rows_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (scope, app, collection) DO UPDATE SET
          version = excluded.version,
          rows_json = excluded.rows_json,
          updated_at = excluded.updated_at
      `).run(scope, app, collection, nextVersion, serialized, updatedAt);
      return nextVersion;
    });
  }

  return Object.freeze({
    read(scope, app, collection) {
      checkCollectionArgs(scope, app, collection);
      return readVersionedInternal(scope, app, collection).rows;
    },

    save(scope, app, collection, rows) {
      checkCollectionArgs(scope, app, collection);
      const serialized = validateRows(rows);
      const updatedAt = new Date(now()).toISOString();
      withTransaction(db, () => {
        const current = db
          .prepare('SELECT version FROM collections WHERE scope = ? AND app = ? AND collection = ?')
          .get(scope, app, collection);
        const nextVersion = (current ? current.version : 0) + 1;
        db.prepare(`
          INSERT INTO collections (scope, app, collection, version, rows_json, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (scope, app, collection) DO UPDATE SET
            version = excluded.version,
            rows_json = excluded.rows_json,
            updated_at = excluded.updated_at
        `).run(scope, app, collection, nextVersion, serialized, updatedAt);
      });
    },

    readVersioned(scope, app, collection) {
      checkCollectionArgs(scope, app, collection);
      return readVersionedInternal(scope, app, collection);
    },

    saveVersioned(scope, app, collection, rows, expectedVersion) {
      checkCollectionArgs(scope, app, collection);
      if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
        throw new TypeError('expectedVersion must be a non-negative integer');
      }
      return saveVersionedInternal(scope, app, collection, rows, expectedVersion);
    },

    async updateAtomic(scope, app, collection, mutator) {
      if (typeof mutator !== 'function') throw new TypeError('updateAtomic requires a mutator function');
      checkCollectionArgs(scope, app, collection);
      const snapshot = readVersionedInternal(scope, app, collection);
      const nextRows = await mutator(snapshot.rows);
      if (!Array.isArray(nextRows)) throw new TypeError('updateAtomic mutator must return a row array');
      const nextVersion = saveVersionedInternal(scope, app, collection, nextRows, snapshot.version);
      return { version: nextVersion, rows: nextRows };
    },

    acquireWorkerLease(workerId, { task = 'workflow-worker', strict = false } = {}) {
      text(workerId, 'workerId', 120);
      id(task, 'worker task');
      return withTransaction(db, () => {
        const currentMs = now();
        const existing = db
          .prepare('SELECT worker_id, token, acquired_at, expires_at FROM worker_leases WHERE lease_key = ?')
          .get(task);
        let reclaimedFrom = null;
        if (existing) {
          if (existing.expires_at > currentMs && existing.worker_id !== workerId) {
            if (strict) {
              throw new WorkerLeaseError('Worker lease for ' + task + ' is currently held by ' + existing.worker_id, {
                holder: existing.worker_id
              });
            }
            return { acquired: false, holder: existing.worker_id, expiresAt: existing.expires_at };
          }
          if (existing.expires_at <= currentMs) {
            reclaimedFrom = existing.worker_id;
          }
        }
        const token = randomUUID();
        const expiresAt = currentMs + leaseMs;
        db.prepare(`
          INSERT INTO worker_leases (lease_key, worker_id, token, acquired_at, expires_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (lease_key) DO UPDATE SET
            worker_id = excluded.worker_id,
            token = excluded.token,
            acquired_at = excluded.acquired_at,
            expires_at = excluded.expires_at
        `).run(task, workerId, token, currentMs, expiresAt);
        return { acquired: true, workerId, task, token, acquiredAt: currentMs, expiresAt, reclaimedFrom };
      });
    },

    renewWorkerLease(workerId, token, { task = 'workflow-worker' } = {}) {
      text(workerId, 'workerId', 120);
      text(token, 'lease token', 120);
      id(task, 'worker task');
      return withTransaction(db, () => {
        const existing = db
          .prepare('SELECT worker_id, token, expires_at FROM worker_leases WHERE lease_key = ?')
          .get(task);
        if (!existing || existing.worker_id !== workerId || existing.token !== token) {
          throw new WorkerLeaseError('Worker lease for ' + task + ' is not held by ' + workerId, {
            holder: existing?.worker_id ?? null
          });
        }
        const currentMs = now();
        if (existing.expires_at <= currentMs) {
          throw new WorkerLeaseError('Worker lease for ' + task + ' has expired for ' + workerId, { holder: null });
        }
        const expiresAt = currentMs + leaseMs;
        db.prepare('UPDATE worker_leases SET expires_at = ? WHERE lease_key = ?').run(expiresAt, task);
        return { renewed: true, workerId, task, token, expiresAt };
      });
    },

    releaseWorkerLease(workerId, token, { task = 'workflow-worker' } = {}) {
      text(workerId, 'workerId', 120);
      text(token, 'lease token', 120);
      id(task, 'worker task');
      return withTransaction(db, () => {
        const existing = db
          .prepare('SELECT worker_id, token FROM worker_leases WHERE lease_key = ?')
          .get(task);
        if (!existing || existing.worker_id !== workerId || existing.token !== token) {
          return { released: false };
        }
        db.prepare('DELETE FROM worker_leases WHERE lease_key = ?').run(task);
        return { released: true };
      });
    },

    writeReceipt(app, collection, receipt) {
      id(app, 'receipt app id');
      id(collection, 'receipt collection id');
      if (!receipt || typeof receipt !== 'object' || typeof receipt.id !== 'string' || !receipt.id) {
        fail('Receipt must include a non-empty string id.');
      }
      const body = JSON.stringify(receipt);
      const bodyBytes = Buffer.byteLength(body);
      const createdAt = new Date(now()).toISOString();
      return withTransaction(db, () => {
        if (maxReceipts !== Infinity || maxReceiptBytes !== Infinity) {
          const stats = db.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(LENGTH(body_json)), 0) AS bytes FROM receipts').get();
          if (stats.cnt + 1 > maxReceipts || stats.bytes + bodyBytes > maxReceiptBytes) {
            throw new CollectionLimitError();
          }
        }
        const existing = db.prepare('SELECT id FROM receipts WHERE id = ?').get(receipt.id);
        if (existing) return { written: false, duplicate: true, id: receipt.id };
        db.prepare('INSERT INTO receipts (id, app, collection, body_json, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(receipt.id, app, collection, body, createdAt);
        return { written: true, duplicate: false, id: receipt.id };
      });
    },

    listReceipts({ app = null, collection = null } = {}) {
      let query = 'SELECT id, app, collection, body_json, created_at FROM receipts';
      const params = [];
      const clauses = [];
      if (app) { clauses.push('app = ?'); params.push(app); }
      if (collection) { clauses.push('collection = ?'); params.push(collection); }
      if (clauses.length) query += ' WHERE ' + clauses.join(' AND ');
      query += ' ORDER BY created_at ASC, id ASC';
      return db.prepare(query).all(...params).map(row => ({
        id: row.id,
        app: row.app,
        collection: row.collection,
        body: JSON.parse(row.body_json),
        createdAt: row.created_at
      }));
    },

    listCollections() {
      return db.prepare('SELECT scope, app, collection, version, updated_at FROM collections ORDER BY scope, app, collection')
        .all()
        .map(row => ({
          scope: row.scope,
          app: row.app,
          collection: row.collection,
          version: row.version,
          updatedAt: row.updated_at
        }));
    },

    backupTo(destFilePath) {
      if (!destFilePath || typeof destFilePath !== 'string' || destFilePath.includes('\0')) {
        throw new TypeError('backupTo requires a valid destFilePath');
      }
      const target = resolve(destFilePath);
      if (existsSync(target) && lstatSync(target).isSymbolicLink()) {
        fail('SQLite backup destination cannot be a symbolic link.');
      }
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      if (existsSync(target)) unlinkSync(target);
      const escaped = target.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escaped}'`);
      return target;
    },

    restoreFrom(srcFilePath) {
      if (!srcFilePath || typeof srcFilePath !== 'string' || srcFilePath.includes('\0')) {
        throw new TypeError('restoreFrom requires a valid srcFilePath');
      }
      const source = resolve(srcFilePath);
      if (!existsSync(source)) fail('SQLite backup file not found: ' + source);
      const info = lstatSync(source);
      if (info.isSymbolicLink() || !info.isFile()) {
        fail('SQLite backup file must be a regular file, not a symbolic link.');
      }
      let checkDb;
      try {
        checkDb = new DatabaseSync(source, { readOnly: true });
        const integrity = checkDb.prepare('PRAGMA integrity_check').get();
        if (integrity?.integrity_check !== 'ok') {
          fail('SQLite backup failed integrity check.');
        }
        const tables = new Set(
          checkDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => row.name)
        );
        for (const required of ['collections', 'worker_leases', 'receipts']) {
          if (!tables.has(required)) {
            fail('SQLite backup is missing required table: ' + required);
          }
        }
      } catch (error) {
        if (error instanceof Error && /^SQLite backup/.test(error.message)) throw error;
        fail('SQLite backup file is corrupt or invalid: ' + error.message);
      } finally {
        try { checkDb?.close(); } catch { /* ignore close errors */ }
      }
      db.close();
      for (const suffix of ['', '-wal', '-shm']) {
        rmSync(dbPath + suffix, { force: true });
      }
      copyFileSync(source, dbPath);
      db = new DatabaseSync(dbPath);
      initSchema(db);
      return dbPath;
    },

    close() {
      db.close();
    }
  });
}

function scanCollectionFiles(rootDir, scope) {
  const dir = scope === 'entity' ? join(rootDir, 'entities') : rootDir;
  if (!existsSync(dir)) return [];
  const entries = [];
  for (const name of readdirSync(dir)) {
    const match = /^([a-z][a-z0-9-]{0,47})\.([a-z][a-z0-9-]{0,47})\.json$/.exec(name);
    if (!match || !slugPattern.test(match[1]) || !slugPattern.test(match[2])) continue;
    const rows = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    if (Array.isArray(rows)) entries.push({ scope, app: match[1], collection: match[2], rows });
  }
  return entries;
}

export function migrateFileStorageToSqlite(sourceDir, sqliteFilePath, options = {}) {
  const root = resolve(sourceDir);
  if (!existsSync(root)) fail('Source file storage directory not found: ' + root);
  const sqlite = createSqliteStorage(sqliteFilePath, options);
  let collectionsMigrated = 0;
  let recordsMigrated = 0;
  let receiptsMigrated = 0;
  try {
    for (const scope of ['workflow', 'entity']) {
      for (const entry of scanCollectionFiles(root, scope)) {
        sqlite.save(entry.scope, entry.app, entry.collection, entry.rows);
        collectionsMigrated++;
        recordsMigrated += entry.rows.length;
      }
    }
    const receiptsDir = join(root, 'receipts');
    if (existsSync(receiptsDir)) {
      for (const name of readdirSync(receiptsDir)) {
        const match = /^([a-z][a-z0-9-]{0,47})\.([a-z][a-z0-9-]{0,47})\.([a-f0-9-]+)\.json$/.exec(name);
        if (!match) continue;
        const body = JSON.parse(readFileSync(join(receiptsDir, name), 'utf8'));
        if (body && typeof body.id === 'string') {
          const res = sqlite.writeReceipt(match[1], match[2], body);
          if (res.written) receiptsMigrated++;
        }
      }
    }
    return { collectionsMigrated, recordsMigrated, receiptsMigrated };
  } finally {
    sqlite.close();
  }
}

export function migrateSqliteToFileStorage(sqliteFilePath, targetDir, options = {}) {
  const sqlite = createSqliteStorage(sqliteFilePath, options);
  const target = createCoordinatedStorage(targetDir, options);
  let collectionsMigrated = 0;
  let recordsMigrated = 0;
  let receiptsMigrated = 0;
  try {
    for (const col of sqlite.listCollections()) {
      const rows = sqlite.read(col.scope, col.app, col.collection);
      target.save(col.scope, col.app, col.collection, rows);
      collectionsMigrated++;
      recordsMigrated += rows.length;
    }
    for (const receipt of sqlite.listReceipts()) {
      target.writeReceipt(receipt.app, receipt.collection, receipt.body);
      receiptsMigrated++;
    }
    return { collectionsMigrated, recordsMigrated, receiptsMigrated };
  } finally {
    sqlite.close();
  }
}
