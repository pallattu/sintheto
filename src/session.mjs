import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { checkedActor } from './access.mjs';
import { id } from './validation.mjs';

const require = createRequire(import.meta.url);
let cachedDatabaseSync = null;
function loadDatabaseSync() {
  if (!cachedDatabaseSync) ({ DatabaseSync: cachedDatabaseSync } = require('node:sqlite'));
  return cachedDatabaseSync;
}

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const digest = token => createHash('sha256').update(token).digest('hex');

function validateSessionOptions({ name, ttlSeconds, idleTtlSeconds, capacity, maxSessionsPerActor, now }) {
  if (typeof name !== 'string' || !/^__Host-[A-Za-z0-9-]{1,48}$/.test(name)) {
    throw new TypeError('Use a __Host- session cookie name');
  }
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 86_400) {
    throw new RangeError('Session TTL must be between 1 and 86400 seconds');
  }
  if (idleTtlSeconds !== undefined && (!Number.isSafeInteger(idleTtlSeconds) || idleTtlSeconds < 1 || idleTtlSeconds > ttlSeconds)) {
    throw new RangeError('idleTtlSeconds must be an integer between 1 and ttlSeconds');
  }
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 100_000) {
    throw new RangeError('Session capacity must be between 1 and 100000');
  }
  if (!Number.isSafeInteger(maxSessionsPerActor) || maxSessionsPerActor < 1 || maxSessionsPerActor > capacity) {
    throw new RangeError('maxSessionsPerActor must be between 1 and capacity');
  }
  if (typeof now !== 'function') throw new TypeError('Session clock must be a function');
}

function makeCookieLookup(name) {
  const prefix = name + '=';
  return req => {
    const header = req?.headers?.cookie;
    if (typeof header !== 'string' || header.length > 8192) return null;
    let found;
    for (const part of header.split(';')) {
      const pair = part.trim();
      if (!pair.startsWith(prefix)) continue;
      if (found !== undefined) return null;
      found = pair.slice(prefix.length);
    }
    return found && tokenPattern.test(found) ? digest(found) : null;
  };
}

export function createHostSessions({
  name = '__Host-sintheto',
  ttlSeconds = 1800,
  idleTtlSeconds,
  capacity = 1000,
  maxSessionsPerActor = Math.min(20, capacity),
  now = Date.now
} = {}) {
  validateSessionOptions({ name, ttlSeconds, idleTtlSeconds, capacity, maxSessionsPerActor, now });
  const store = new Map();
  const cookie = (token, seconds) => name + '=' + token + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + seconds;
  const lookup = makeCookieLookup(name);
  const clock = () => {
    const time = now();
    if (!Number.isSafeInteger(time)) throw new Error('Invalid session clock');
    return time;
  };
  const read = req => {
    const key = lookup(req);
    const entry = key && store.get(key);
    if (!entry) return null;
    const time = clock();
    if (entry.expiresAt <= time || (idleTtlSeconds !== undefined && entry.lastSeenAt + idleTtlSeconds * 1000 <= time)) {
      store.delete(key);
      return null;
    }
    if (idleTtlSeconds !== undefined) {
      store.set(key, Object.freeze({ ...entry, lastSeenAt: time }));
    }
    return entry;
  };

  return Object.freeze({
    issue({ actor, tenantId = null, replace } = {}) {
      const checked = checkedActor(actor);
      if (!checked) throw new TypeError('Use a host-verified actor to issue a session');
      if (tenantId !== null) id(tenantId, 'session tenant ID');
      const time = clock();
      const old = lookup(replace);
      const replacing = old && store.get(old);
      const replacesSameScope = replacing && replacing.tenantId === tenantId;
      for (const [key, entry] of store) {
        if (entry.expiresAt <= time || (idleTtlSeconds !== undefined && entry.lastSeenAt + idleTtlSeconds * 1000 <= time)) {
          store.delete(key);
        }
      }
      if (store.size >= capacity && !(replacesSameScope && store.has(old))) {
        throw new Error('Session capacity reached');
      }
      const actorKeys = [];
      for (const [key, entry] of store) {
        if (key === old && replacesSameScope) continue;
        if (entry.actor.id === checked.id && entry.tenantId === tenantId) actorKeys.push([key, entry.createdAt]);
      }
      if (actorKeys.length >= maxSessionsPerActor) {
        actorKeys.sort((a, b) => a[1] - b[1]);
        const excess = actorKeys.length - maxSessionsPerActor + 1;
        for (let i = 0; i < excess; i++) store.delete(actorKeys[i][0]);
      }
      const token = randomBytes(32).toString('base64url');
      if (replacesSameScope) store.delete(old);
      store.set(digest(token), Object.freeze({
        actor: checked,
        tenantId,
        createdAt: time,
        lastSeenAt: time,
        expiresAt: time + ttlSeconds * 1000
      }));
      return cookie(token, ttlSeconds);
    },
    authenticate(req) {
      const entry = read(req);
      return entry?.tenantId === null ? entry.actor : null;
    },
    authenticateMembership(req, tenantId) {
      if (typeof tenantId !== 'string') return null;
      const entry = read(req);
      return entry?.tenantId === tenantId ? { tenantId, actor: entry.actor } : null;
    },
    revoke(req) {
      const key = lookup(req);
      if (key) store.delete(key);
      return cookie('', 0);
    },
    revokeActor(actorId, tenantId = null) {
      let count = 0;
      for (const [key, entry] of store) {
        if (entry.actor.id === actorId && entry.tenantId === tenantId) { store.delete(key); count++; }
      }
      return count;
    }
  });
}

export function createSqliteHostSessions({
  filePath,
  name = '__Host-sintheto',
  ttlSeconds = 1800,
  idleTtlSeconds,
  capacity = 10_000,
  maxSessionsPerActor = Math.min(20, capacity),
  now = Date.now
} = {}) {
  if (typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0')) {
    throw new TypeError('createSqliteHostSessions requires a valid filePath');
  }
  validateSessionOptions({ name, ttlSeconds, idleTtlSeconds, capacity, maxSessionsPerActor, now });
  const dbPath = resolve(filePath);
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const DatabaseSync = loadDatabaseSync();
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS host_sessions (
      token_hash TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL,
      actor_json TEXT NOT NULL,
      tenant_id TEXT,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_host_sessions_actor ON host_sessions (actor_id, tenant_id);
  `);

  const cookie = (token, seconds) => name + '=' + token + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + seconds;
  const lookup = makeCookieLookup(name);
  const clock = () => {
    const time = now();
    if (!Number.isSafeInteger(time)) throw new Error('Invalid session clock');
    return time;
  };
  const pruneExpired = time => {
    if (idleTtlSeconds !== undefined) {
      const idleCutoff = time - idleTtlSeconds * 1000;
      db.prepare('DELETE FROM host_sessions WHERE expires_at <= ? OR last_seen_at <= ?').run(time, idleCutoff);
    } else {
      db.prepare('DELETE FROM host_sessions WHERE expires_at <= ?').run(time);
    }
  };
  const read = req => {
    const key = lookup(req);
    if (!key) return null;
    const row = db.prepare('SELECT token_hash, actor_json, tenant_id, last_seen_at, expires_at FROM host_sessions WHERE token_hash = ?').get(key);
    if (!row) return null;
    const time = clock();
    if (row.expires_at <= time || (idleTtlSeconds !== undefined && row.last_seen_at + idleTtlSeconds * 1000 <= time)) {
      db.prepare('DELETE FROM host_sessions WHERE token_hash = ?').run(key);
      return null;
    }
    const actor = checkedActor(JSON.parse(row.actor_json));
    if (!actor) {
      db.prepare('DELETE FROM host_sessions WHERE token_hash = ?').run(key);
      return null;
    }
    if (idleTtlSeconds !== undefined) {
      db.prepare('UPDATE host_sessions SET last_seen_at = ? WHERE token_hash = ?').run(time, key);
    }
    return { actor, tenantId: row.tenant_id ?? null, expiresAt: row.expires_at };
  };

  return Object.freeze({
    issue({ actor, tenantId = null, replace } = {}) {
      const checked = checkedActor(actor);
      if (!checked) throw new TypeError('Use a host-verified actor to issue a session');
      if (tenantId !== null) id(tenantId, 'session tenant ID');
      const time = clock();
      const old = lookup(replace);
      db.exec('BEGIN IMMEDIATE');
      try {
        pruneExpired(time);
        const oldRow = old ? db.prepare('SELECT token_hash, tenant_id FROM host_sessions WHERE token_hash = ?').get(old) : null;
        const replacesSameScope = Boolean(oldRow && (oldRow.tenant_id ?? null) === tenantId);
        const total = db.prepare('SELECT COUNT(*) AS cnt FROM host_sessions').get().cnt;
        if (total >= capacity && !replacesSameScope) {
          throw new Error('Session capacity reached');
        }
        if (replacesSameScope) db.prepare('DELETE FROM host_sessions WHERE token_hash = ?').run(old);
        const actorRows = tenantId === null
          ? db.prepare('SELECT token_hash FROM host_sessions WHERE actor_id = ? AND tenant_id IS NULL ORDER BY created_at ASC').all(checked.id)
          : db.prepare('SELECT token_hash FROM host_sessions WHERE actor_id = ? AND tenant_id = ? ORDER BY created_at ASC').all(checked.id, tenantId);
        if (actorRows.length >= maxSessionsPerActor) {
          const excess = actorRows.length - maxSessionsPerActor + 1;
          for (let i = 0; i < excess; i++) {
            db.prepare('DELETE FROM host_sessions WHERE token_hash = ?').run(actorRows[i].token_hash);
          }
        }
        const token = randomBytes(32).toString('base64url');
        db.prepare(`
          INSERT INTO host_sessions (token_hash, actor_id, actor_json, tenant_id, created_at, last_seen_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(digest(token), checked.id, JSON.stringify(checked), tenantId, time, time, time + ttlSeconds * 1000);
        db.exec('COMMIT');
        return cookie(token, ttlSeconds);
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        throw error;
      }
    },
    authenticate(req) {
      const entry = read(req);
      return entry?.tenantId === null ? entry.actor : null;
    },
    authenticateMembership(req, tenantId) {
      if (typeof tenantId !== 'string') return null;
      const entry = read(req);
      return entry?.tenantId === tenantId ? { tenantId, actor: entry.actor } : null;
    },
    revoke(req) {
      const key = lookup(req);
      if (key) db.prepare('DELETE FROM host_sessions WHERE token_hash = ?').run(key);
      return cookie('', 0);
    },
    revokeActor(actorId, tenantId = null) {
      const result = tenantId === null
        ? db.prepare('DELETE FROM host_sessions WHERE actor_id = ? AND tenant_id IS NULL').run(actorId)
        : db.prepare('DELETE FROM host_sessions WHERE actor_id = ? AND tenant_id = ?').run(actorId, tenantId);
      return Number(result.changes ?? 0);
    },
    close() {
      db.close();
    }
  });
}
