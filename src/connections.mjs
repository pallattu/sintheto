import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { connectorError, ConnectorError } from './connectors.mjs';
import { esc } from './render.mjs';
import { assertSafeOutboundUrl, readBoundedResponse, safeFetch } from './safe-fetch.mjs';
import { fail, id, text } from './validation.mjs';

const authTypes = new Set(['bearer', 'header', 'none']);
const safeHeaderPattern = /^[a-z][a-z0-9-]{1,63}$/i;
const forbiddenHeaders = new Set(['host', 'content-length', 'transfer-encoding', 'cookie', 'connection']);

const maskSecret = value => value ? (value.length >= 4 ? '••••' + value.slice(-4) : '••••') : 'None';

function ownedDirectory(path) {
  try { mkdirSync(path, { recursive: true, mode: 0o700 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const stat = lstatSync(path);
  if (!stat.isDirectory()) throw new Error('Connection storage path must be a directory: ' + path);
  return path;
}

function writeJsonAtomic(filePath, value) {
  const temp = filePath + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temp, filePath);
  } finally {
    try { unlinkSync(temp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function readJsonOptional(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function toRawKey(secretKey, label = 'secretKey') {
  if (secretKey === undefined || secretKey === null) return null;
  if (Buffer.isBuffer(secretKey)) {
    if (!secretKey.length) throw new TypeError(label + ' must be a non-empty string or Buffer');
    return secretKey;
  }
  if (typeof secretKey === 'string') {
    if (!secretKey.length) throw new TypeError(label + ' must be a non-empty string or Buffer');
    return Buffer.from(secretKey, 'utf8');
  }
  throw new TypeError(label + ' must be a non-empty string or Buffer');
}

function legacySha256Key(rawBuf) {
  return createHash('sha256').update(rawBuf).digest();
}

function deriveV2Key(rawBuf, salt, kid) {
  return Buffer.from(hkdfSync('sha256', rawBuf, salt, 'sintheto-connection-secret-v2:' + kid, 32));
}

function encryptSecret(secret, rawKey, kid, scopeKey, allowPlaintext) {
  if (!rawKey) {
    if (!allowPlaintext) {
      throw new Error('A secretKey is required for disk-backed connection storage (pass allowPlaintext: true only for local testing).');
    }
    return { alg: 'plain', value: secret };
  }
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const derived = deriveV2Key(rawKey, salt, kid);
  const cipher = createCipheriv('aes-256-gcm', derived, iv);
  cipher.setAAD(Buffer.from(scopeKey + '\0' + kid, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return {
    v: 2,
    alg: 'aes-256-gcm',
    kid,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64')
  };
}

function decryptSecret(entry, scopeKey, keyring, activeKeyId) {
  if (!entry) return '';
  if (entry.alg === 'plain') return String(entry.value ?? '');
  if (entry.alg === 'aes-256-gcm') {
    if (entry.v === 2) {
      const kid = typeof entry.kid === 'string' && entry.kid ? entry.kid : activeKeyId;
      const rawKey = keyring.get(kid);
      if (!rawKey) throw new Error('No key available for connection secret keyId: ' + kid);
      const salt = Buffer.from(String(entry.salt ?? ''), 'base64');
      const derived = deriveV2Key(rawKey, salt, kid);
      const decipher = createDecipheriv('aes-256-gcm', derived, Buffer.from(entry.iv, 'base64'));
      decipher.setAAD(Buffer.from(scopeKey + '\0' + kid, 'utf8'));
      decipher.setAuthTag(Buffer.from(entry.tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(entry.data, 'base64')), decipher.final()]).toString('utf8');
    }
    const legacyKey = keyring.get(activeKeyId);
    if (!legacyKey) throw new Error('A secretKey is required to decrypt stored connection credentials.');
    const decipher = createDecipheriv('aes-256-gcm', legacySha256Key(legacyKey), Buffer.from(entry.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(entry.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(entry.data, 'base64')), decipher.final()]).toString('utf8');
  }
  throw new Error('Unsupported encrypted secret format.');
}

function normalizeEndpoint(rawUrl, { allowLoopback = true, allowedHosts = null } = {}) {
  try {
    const parsed = assertSafeOutboundUrl(rawUrl, {
      allowLoopback,
      allowedHosts,
      allowQuery: false,
      label: 'connection endpoint URL'
    });
    return parsed.toString().replace(/\/+$/, '');
  } catch (error) {
    fail(error.message);
  }
}

function normalizeSecret(authType, headerName, rawSecret, existingSecret = '') {
  if (!authTypes.has(authType)) fail('Unsupported connection authType: ' + authType);
  let header = null;
  if (authType === 'header') {
    if (typeof headerName !== 'string' || !safeHeaderPattern.test(headerName.trim()) ||
        forbiddenHeaders.has(headerName.trim().toLowerCase())) {
      fail('Specify a valid custom auth header name (for example x-api-key).');
    }
    header = headerName.trim().toLowerCase();
  }
  if (authType === 'none') return { header: null, secret: '' };
  const supplied = typeof rawSecret === 'string' ? rawSecret.trim() : '';
  if (supplied) {
    if (supplied.length > 500 || /[\x00-\x1f\x7f]/.test(supplied)) {
      fail('Connection credentials must not exceed 500 characters or contain control characters.');
    }
    return { header, secret: supplied };
  }
  if (existingSecret) return { header, secret: existingSecret };
  fail('Enter a credential for this external connection.');
}

function parseExpiry(expiresAt) {
  if (expiresAt === null || expiresAt === undefined || expiresAt === '') return null;
  const ms = typeof expiresAt === 'number' ? expiresAt : Date.parse(expiresAt);
  if (!Number.isFinite(ms)) fail('Connection expiresAt must be a valid timestamp.');
  return new Date(ms).toISOString();
}

function buildAuthHeaders(record, secret) {
  const headers = Object.create(null);
  if (!secret || record.authType === 'none') return headers;
  if (record.authType === 'bearer') headers.authorization = 'Bearer ' + secret;
  else if (record.authType === 'header' && record.headerName) headers[record.headerName] = secret;
  return headers;
}

export function formatRecoveryGuidance(connection) {
  const scopeLabel = [connection.workspaceId, connection.appId, connection.environment, connection.connectorId].join('/');
  const owner = connection.ownerRole || 'integrations-admin';
  const status = connection.status ?? 'missing';
  if (status === 'connected') {
    return 'Connection ' + scopeLabel + ' is active and verified.';
  }
  if (status === 'missing') {
    return 'No connection is configured for ' + scopeLabel + '. Ask an operator with role "' + owner +
      '" to connect and test credentials for this workspace, app, and environment.';
  }
  if (status === 'revoked') {
    return 'Connection ' + scopeLabel + ' was revoked' +
      (connection.revokeReason ? ' (' + connection.revokeReason + ')' : '') +
      '. Stored credentials were cleared. Ask an operator with role "' + owner +
      '" to reconnect with new credentials and run Test connection.';
  }
  if (status === 'expired') {
    return 'Connection ' + scopeLabel + ' has expired or its credentials were rejected. Ask an operator with role "' + owner +
      '" to reconnect with refreshed credentials and re-test before retrying.';
  }
  if (status === 'invalid') {
    return 'Connection ' + scopeLabel + ' failed verification' +
      (connection.lastError ? ' (' + connection.lastError + ')' : '') +
      '. Ask an operator with role "' + owner + '" to check the endpoint URL and credentials and re-test.';
  }
  return 'Connection ' + scopeLabel + ' has not been verified yet. Ask an operator with role "' + owner +
    '" to run Test connection before executing external operations.';
}

export function renderConnectionBanner(connection) {
  const guidance = formatRecoveryGuidance(connection);
  const scopeLabel = [connection.workspaceId, connection.appId, connection.environment, connection.connectorId].join('/');
  return '<aside class="notice" role="status" data-connection-status="' + esc(connection.status ?? 'missing') + '">' +
    '<strong>Connection status: ' + esc(connection.status ?? 'missing') + '</strong> (' + esc(scopeLabel) + '). ' +
    esc(guidance) + '</aside>';
}

export function createConnectionStore({
  directory,
  allowedEnvironments = ['development', 'staging', 'production'],
  secretKey,
  keyId = 'default',
  previousKeys = {},
  allowPlaintext = false,
  allowLoopback = true,
  allowedHosts = null
} = {}) {
  const endpointPolicy = { allowLoopback, allowedHosts };
  const envSet = new Set(allowedEnvironments);
  if (typeof keyId !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(keyId)) {
    throw new TypeError('keyId must be 1 to 64 letters, digits, dots, underscores, or hyphens.');
  }
  let activeKeyId = keyId;
  let activeRawKey = toRawKey(secretKey);
  if (directory && !activeRawKey && !allowPlaintext) {
    throw new Error('A secretKey is required for disk-backed connection storage (pass allowPlaintext: true only for local testing).');
  }
  const keyring = new Map();
  if (activeRawKey) keyring.set(activeKeyId, activeRawKey);
  if (previousKeys && typeof previousKeys === 'object' && !Array.isArray(previousKeys)) {
    for (const [prevId, prevSecret] of Object.entries(previousKeys)) {
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(prevId)) throw new TypeError('Invalid previousKeys keyId: ' + prevId);
      const prevBuf = toRawKey(prevSecret, 'previousKeys.' + prevId);
      if (prevBuf && !keyring.has(prevId)) keyring.set(prevId, prevBuf);
    }
  }
  const metaPath = directory ? join(ownedDirectory(resolve(directory)), 'connections.json') : null;
  const secretPath = directory ? join(resolve(directory), 'secrets.json') : null;

  const records = new Map();
  const secrets = new Map();

  if (metaPath) {
    const savedMeta = readJsonOptional(metaPath);
    if (savedMeta && typeof savedMeta === 'object') {
      for (const [scopeKey, entry] of Object.entries(savedMeta)) records.set(scopeKey, entry);
    }
    const savedSecrets = readJsonOptional(secretPath);
    if (savedSecrets && typeof savedSecrets === 'object') {
      for (const [scopeKey, entry] of Object.entries(savedSecrets)) {
        secrets.set(scopeKey, decryptSecret(entry, scopeKey, keyring, activeKeyId));
      }
    }
  }

  function persist() {
    if (!metaPath) return;
    const metaObject = Object.fromEntries([...records.entries()]);
    const secretObject = Object.fromEntries(
      [...secrets.entries()].map(([scopeKey, value]) => [
        scopeKey,
        encryptSecret(value, activeRawKey, activeKeyId, scopeKey, allowPlaintext)
      ])
    );
    writeJsonAtomic(metaPath, metaObject);
    writeJsonAtomic(secretPath, secretObject);
  }

  function validateScope(scope) {
    if (!scope || typeof scope !== 'object') fail('Connection scope is required.');
    id(scope.workspaceId, 'connection workspaceId');
    id(scope.appId, 'connection appId');
    id(scope.environment, 'connection environment');
    id(scope.connectorId, 'connection connectorId');
    if (!envSet.has(scope.environment)) {
      fail('Unsupported connection environment: ' + scope.environment);
    }
    return {
      workspaceId: scope.workspaceId,
      appId: scope.appId,
      environment: scope.environment,
      connectorId: scope.connectorId,
      scopeKey: [scope.workspaceId, scope.appId, scope.environment, scope.connectorId].join('/')
    };
  }

  function publicView(record) {
    if (!record) return null;
    return Object.freeze({
      scopeKey: record.scopeKey,
      workspaceId: record.workspaceId,
      appId: record.appId,
      environment: record.environment,
      connectorId: record.connectorId,
      endpoint: record.endpoint,
      authType: record.authType,
      headerName: record.headerName,
      keyHint: record.keyHint,
      ownerRole: record.ownerRole,
      owner: record.owner ?? record.ownerRole,
      status: record.status,
      expiresAt: record.expiresAt,
      updatedAt: record.updatedAt,
      testedAt: record.testedAt,
      rotatedAt: record.rotatedAt ?? null,
      rotatedBy: record.rotatedBy ?? null,
      revokedAt: record.revokedAt,
      revokedBy: record.revokedBy,
      revokeReason: record.revokeReason,
      lastError: record.lastError
    });
  }

  return Object.freeze({
    connect({ workspaceId, appId, environment, connectorId, endpoint, authType = 'bearer', headerName = null, secret, ownerRole = 'integrations-admin', owner = null, expiresAt = null } = {}) {
      const scope = validateScope({ workspaceId, appId, environment, connectorId });
      id(ownerRole, 'connection ownerRole');
      const normalizedOwner = owner ? (text(owner, 'connection owner', 120), owner.trim()) : ownerRole;
      const normalizedEndpoint = normalizeEndpoint(endpoint, endpointPolicy);
      const auth = normalizeSecret(authType, headerName, secret);
      const parsedExpiry = parseExpiry(expiresAt);
      const record = {
        ...scope,
        endpoint: normalizedEndpoint,
        authType,
        headerName: auth.header,
        keyHint: maskSecret(auth.secret),
        ownerRole,
        owner: normalizedOwner,
        status: 'untested',
        expiresAt: parsedExpiry,
        updatedAt: new Date().toISOString(),
        testedAt: null,
        rotatedAt: null,
        rotatedBy: null,
        revokedAt: null,
        revokedBy: null,
        revokeReason: '',
        lastError: ''
      };
      records.set(scope.scopeKey, record);
      if (auth.secret) secrets.set(scope.scopeKey, auth.secret);
      else secrets.delete(scope.scopeKey);
      persist();
      return publicView(record);
    },

    reconnect(scopeInput, { endpoint, authType, headerName, secret, expiresAt, ownerRole } = {}) {
      const scope = validateScope(scopeInput);
      const existing = records.get(scope.scopeKey);
      if (!existing) fail('Cannot reconnect an unconfigured connection: ' + scope.scopeKey);
      const nextOwnerRole = ownerRole ?? existing.ownerRole;
      id(nextOwnerRole, 'connection ownerRole');
      const nextAuthType = authType ?? existing.authType;
      const nextHeaderName = headerName !== undefined ? headerName : existing.headerName;
      const existingSecret = secrets.get(scope.scopeKey) ?? '';
      const auth = normalizeSecret(nextAuthType, nextHeaderName, secret, existingSecret);
      const nextRecord = {
        ...existing,
        endpoint: endpoint !== undefined ? normalizeEndpoint(endpoint, endpointPolicy) : existing.endpoint,
        authType: nextAuthType,
        headerName: auth.header,
        keyHint: maskSecret(auth.secret),
        ownerRole: nextOwnerRole,
        status: 'untested',
        expiresAt: expiresAt !== undefined ? parseExpiry(expiresAt) : existing.expiresAt,
        updatedAt: new Date().toISOString(),
        testedAt: null,
        revokedAt: null,
        revokedBy: null,
        revokeReason: '',
        lastError: ''
      };
      records.set(scope.scopeKey, nextRecord);
      if (auth.secret) secrets.set(scope.scopeKey, auth.secret);
      else secrets.delete(scope.scopeKey);
      persist();
      return publicView(nextRecord);
    },

    revoke(scopeInput, { actor = 'operator', reason = '' } = {}) {
      const scope = validateScope(scopeInput);
      const existing = records.get(scope.scopeKey);
      if (!existing) fail('Cannot revoke an unconfigured connection: ' + scope.scopeKey);
      text(actor, 'revoke actor', 120);
      if (typeof reason !== 'string' || reason.length > 240) fail('Revoke reason must be at most 240 characters.');
      secrets.delete(scope.scopeKey);
      const revoked = {
        ...existing,
        keyHint: 'None',
        status: 'revoked',
        updatedAt: new Date().toISOString(),
        revokedAt: new Date().toISOString(),
        revokedBy: actor,
        revokeReason: reason.trim(),
        lastError: 'Connection revoked by ' + actor + '.'
      };
      records.set(scope.scopeKey, revoked);
      persist();
      return publicView(revoked);
    },

    async testConnection(scopeInput, { probe, timeoutMs = 5000, now = Date.now() } = {}) {
      const scope = validateScope(scopeInput);
      const existing = records.get(scope.scopeKey);
      if (!existing) {
        const missing = { ...scope, status: 'missing', ownerRole: 'integrations-admin' };
        return { ok: false, status: 'missing', message: 'Connection is not configured.', guidance: formatRecoveryGuidance(missing), connection: null };
      }
      if (existing.status === 'revoked') {
        const view = publicView(existing);
        return { ok: false, status: 'revoked', message: 'Connection has been revoked.', guidance: formatRecoveryGuidance(view), connection: view };
      }
      const testedAt = new Date(now).toISOString();
      if (existing.expiresAt && Date.parse(existing.expiresAt) <= now) {
        const expired = { ...existing, status: 'expired', testedAt, lastError: 'Credential expired at ' + existing.expiresAt + '.' };
        records.set(scope.scopeKey, expired);
        persist();
        const view = publicView(expired);
        return { ok: false, status: 'expired', message: expired.lastError, guidance: formatRecoveryGuidance(view), connection: view };
      }
      const headers = { accept: 'application/json', ...buildAuthHeaders(existing, secrets.get(scope.scopeKey) ?? '') };
      const signal = AbortSignal.timeout(timeoutMs);
      try {
        let statusCode = 200;
        if (probe) {
          const result = await probe({ endpoint: existing.endpoint, headers, signal, connection: publicView(existing) });
          statusCode = result?.status ?? 200;
        } else {
          const response = await safeFetch(existing.endpoint, {
            method: 'GET',
            headers,
            signal,
            timeoutMs,
            maxBytes: 64 * 1024,
            allowLoopback,
            allowedHosts,
            allowQuery: false
          });
          statusCode = response.status;
          await readBoundedResponse(response, { maxBytes: 64 * 1024 }).catch(() => {});
        }
        if (statusCode === 401 || statusCode === 403) {
          const expired = { ...existing, status: 'expired', testedAt, lastError: 'Endpoint rejected credential (HTTP ' + statusCode + ').' };
          records.set(scope.scopeKey, expired);
          persist();
          const view = publicView(expired);
          return { ok: false, status: 'expired', message: expired.lastError, guidance: formatRecoveryGuidance(view), connection: view };
        }
        if (statusCode < 200 || statusCode >= 300) {
          const invalid = { ...existing, status: 'invalid', testedAt, lastError: 'Endpoint returned HTTP ' + statusCode + '.' };
          records.set(scope.scopeKey, invalid);
          persist();
          const view = publicView(invalid);
          return { ok: false, status: 'invalid', message: invalid.lastError, guidance: formatRecoveryGuidance(view), connection: view };
        }
        const connected = { ...existing, status: 'connected', testedAt, lastError: '' };
        records.set(scope.scopeKey, connected);
        persist();
        const view = publicView(connected);
        return { ok: true, status: 'connected', message: 'Connection verified.', guidance: formatRecoveryGuidance(view), connection: view };
      } catch (error) {
        if (error instanceof ConnectorError && error.kind === 'permission-denied') {
          const expired = { ...existing, status: 'expired', testedAt, lastError: error.message };
          records.set(scope.scopeKey, expired);
          persist();
          const view = publicView(expired);
          return { ok: false, status: 'expired', message: error.message, guidance: formatRecoveryGuidance(view), connection: view };
        }
        const invalid = { ...existing, status: 'invalid', testedAt, lastError: error?.message || 'Connection probe failed.' };
        records.set(scope.scopeKey, invalid);
        persist();
        const view = publicView(invalid);
        return { ok: false, status: 'invalid', message: invalid.lastError, guidance: formatRecoveryGuidance(view), connection: view };
      }
    },

    resolveForExecution(scopeInput, { now = Date.now(), allowUntested = false } = {}) {
      const scope = validateScope(scopeInput);
      const existing = records.get(scope.scopeKey);
      if (!existing) {
        const missing = { ...scope, status: 'missing', ownerRole: 'integrations-admin' };
        throw connectorError('permission-denied', formatRecoveryGuidance(missing), { code: 'connection-missing', status: 403 });
      }
      if (existing.status !== 'revoked' && existing.expiresAt && Date.parse(existing.expiresAt) <= now) {
        const expired = { ...existing, status: 'expired', lastError: 'Credential expired at ' + existing.expiresAt + '.' };
        records.set(scope.scopeKey, expired);
        persist();
        throw connectorError('permission-denied', formatRecoveryGuidance(publicView(expired)), { code: 'connection-expired', status: 401 });
      }
      if (existing.status !== 'connected' && !(allowUntested && existing.status === 'untested')) {
        throw connectorError('permission-denied', formatRecoveryGuidance(publicView(existing)), {
          code: 'connection-' + existing.status,
          status: existing.status === 'expired' ? 401 : 403
        });
      }
      const secret = secrets.get(scope.scopeKey) ?? '';
      return {
        endpoint: existing.endpoint,
        headers: Object.freeze(buildAuthHeaders(existing, secret)),
        connection: publicView(existing)
      };
    },

    getConnection(scopeInput) {
      const scope = validateScope(scopeInput);
      return publicView(records.get(scope.scopeKey));
    },

    listConnections(filter = {}) {
      return [...records.values()]
        .filter(record =>
          (!filter.workspaceId || record.workspaceId === filter.workspaceId) &&
          (!filter.appId || record.appId === filter.appId) &&
          (!filter.environment || record.environment === filter.environment) &&
          (!filter.connectorId || record.connectorId === filter.connectorId) &&
          (!filter.status || record.status === filter.status))
        .map(publicView);
    },

    isExpired(scopeInput, now = Date.now()) {
      const scope = validateScope(scopeInput);
      const existing = records.get(scope.scopeKey);
      if (!existing) return false;
      if (existing.status === 'expired') return true;
      return Boolean(existing.expiresAt && Date.parse(existing.expiresAt) <= now);
    },

    listExpiring({ withinMs = 7 * 86_400_000, now = Date.now() } = {}) {
      if (!Number.isFinite(withinMs) || withinMs < 0) fail('withinMs must be a non-negative number.');
      const cutoff = now + withinMs;
      return [...records.values()]
        .filter(record => record.status !== 'revoked' && record.expiresAt && Date.parse(record.expiresAt) <= cutoff)
        .map(publicView);
    },

    rotateSecret(scopeInput, { secret, expiresAt, actor = 'operator', audit = null } = {}) {
      const scope = validateScope(scopeInput);
      const existing = records.get(scope.scopeKey);
      if (!existing) fail('Cannot rotate secret for an unconfigured connection: ' + scope.scopeKey);
      if (existing.status === 'revoked') fail('Cannot rotate secret for a revoked connection. Use reconnect() instead.');
      if (existing.authType === 'none') fail('Cannot rotate secret for a connection with authType "none".');
      text(actor, 'rotation actor', 120);
      if (typeof secret !== 'string' || !secret.trim()) fail('New credential secret is required for rotation.');
      const auth = normalizeSecret(existing.authType, existing.headerName, secret);
      const at = new Date().toISOString();
      const updated = {
        ...existing,
        keyHint: maskSecret(auth.secret),
        expiresAt: expiresAt !== undefined ? parseExpiry(expiresAt) : existing.expiresAt,
        status: 'untested',
        updatedAt: at,
        testedAt: null,
        rotatedAt: at,
        rotatedBy: actor,
        lastError: ''
      };
      records.set(scope.scopeKey, updated);
      secrets.set(scope.scopeKey, auth.secret);
      persist();
      if (audit && typeof audit.record === 'function') {
        audit.record({
          eventType: 'connection.secret-rotated',
          actor,
          appId: scope.appId,
          action: 'rotate-secret',
          correlationId: scope.scopeKey
        });
      }
      return publicView(updated);
    },

    transferOwner(scopeInput, { owner, ownerRole, actor = 'operator', audit = null } = {}) {
      const scope = validateScope(scopeInput);
      const existing = records.get(scope.scopeKey);
      if (!existing) fail('Cannot transfer owner for an unconfigured connection: ' + scope.scopeKey);
      text(actor, 'transfer actor', 120);
      const nextRole = ownerRole !== undefined ? (id(ownerRole, 'connection ownerRole'), ownerRole) : existing.ownerRole;
      const nextOwner = owner !== undefined ? (text(owner, 'connection owner', 120), owner.trim()) : nextRole;
      const updated = {
        ...existing,
        ownerRole: nextRole,
        owner: nextOwner,
        updatedAt: new Date().toISOString()
      };
      records.set(scope.scopeKey, updated);
      persist();
      if (audit && typeof audit.record === 'function') {
        audit.record({
          eventType: 'connection.owner-transferred',
          actor,
          appId: scope.appId,
          action: 'transfer-owner',
          correlationId: scope.scopeKey
        });
      }
      return publicView(updated);
    },

    reencryptSecrets({ secretKey: nextSecretKey, keyId: nextKeyId, actor = 'operator', audit = null } = {}) {
      text(actor, 'KEK rotation actor', 120);
      const nextBuf = toRawKey(nextSecretKey, 'next secretKey');
      if (!nextBuf) throw new TypeError('A non-empty secretKey is required for reencryptSecrets.');
      if (typeof nextKeyId !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(nextKeyId)) {
        throw new TypeError('keyId must be 1 to 64 letters, digits, dots, underscores, or hyphens.');
      }
      const previousKeyId = activeKeyId;
      activeKeyId = nextKeyId;
      activeRawKey = nextBuf;
      keyring.set(nextKeyId, nextBuf);
      persist();
      if (audit && typeof audit.record === 'function') {
        audit.record({
          eventType: 'connection.kek-rotated',
          actor,
          action: 'reencrypt-secrets',
          correlationId: previousKeyId + '->' + nextKeyId
        });
      }
      return Object.freeze({
        keyId: activeKeyId,
        previousKeyId,
        reencryptedCount: secrets.size
      });
    },

    exportSafeMetadata() {
      return Object.freeze([...records.values()].map(publicView));
    }
  });
}
