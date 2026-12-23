import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fingerprint } from './fingerprint.mjs';
import { validatePackManifest } from './pack-registry.mjs';
import { computePackTreeDigest, verifyPackSignature } from './pack-signing.mjs';
import { isSemverCompatible } from './semver.mjs';
import { fail, text } from './validation.mjs';

const lockFormat = 'sintheto-packs-lock/1';

function writeJsonAtomic(filePath, value) {
  const temp = filePath + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temp, filePath);
  } finally {
    try { unlinkSync(temp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function loadManifest(packOrDir) {
  if (typeof packOrDir === 'string') {
    const manifestPath = join(resolve(packOrDir), 'pack.json');
    if (!existsSync(manifestPath)) fail('Pack manifest not found: ' + manifestPath);
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
    return validatePackManifest(parsed, manifestPath);
  }
  if (packOrDir && typeof packOrDir === 'object') {
    const raw = packOrDir.manifest ?? packOrDir;
    return validatePackManifest(raw, 'pack manifest');
  }
  fail('Expected a pack directory path or manifest object.');
}

function checkDependentApps(dependentApps, providedCapabilities) {
  const provided = new Set(providedCapabilities ?? []);
  const issues = [];
  for (const app of dependentApps ?? []) {
    if (!app || typeof app !== 'object') continue;
    const required = Array.isArray(app.requiresCapabilities) ? app.requiresCapabilities : [];
    for (const cap of required) {
      if (!provided.has(cap)) {
        issues.push({
          appId: String(app.id ?? 'unknown'),
          missingCapability: cap,
          message: 'App "' + String(app.id ?? 'unknown') + '" requires capability "' + cap + '" which is missing in the candidate pack.'
        });
      }
    }
  }
  return issues;
}

function diffPermissions(oldPermissions = [], newPermissions = []) {
  const before = new Set(oldPermissions);
  const after = new Set(newPermissions);
  return {
    addedPermissions: [...after].filter(perm => !before.has(perm)).sort(),
    removedPermissions: [...before].filter(perm => !after.has(perm)).sort()
  };
}

export function createPackInstallManager({
  directory,
  runtimeVersion,
  trustedPublicKeys = null,
  requireSigned = false,
  now = () => Date.now()
} = {}) {
  if (!directory || typeof directory !== 'string') {
    throw new TypeError('createPackInstallManager requires a directory');
  }
  if (!runtimeVersion || typeof runtimeVersion !== 'string') {
    throw new TypeError('createPackInstallManager requires a runtimeVersion');
  }

  const rootDir = resolve(directory);
  mkdirSync(rootDir, { recursive: true, mode: 0o700 });
  const lockPath = join(rootDir, 'packs-lock.json');

  function readLock() {
    if (!existsSync(lockPath)) return { format: lockFormat, packs: {} };
    const saved = JSON.parse(readFileSync(lockPath, 'utf8'));
    if (saved?.format !== lockFormat || typeof saved.packs !== 'object' || saved.packs === null) {
      fail('Invalid packs lockfile format: ' + lockPath);
    }
    return saved;
  }

  function saveLock(lock) {
    writeJsonAtomic(lockPath, lock);
  }

  function toEntryView(entry) {
    if (!entry) return null;
    return Object.freeze({
      id: entry.id,
      version: entry.version,
      fingerprint: entry.fingerprint,
      contentDigest: entry.contentDigest ?? null,
      runtimeVersion: entry.runtimeVersion,
      permissions: Object.freeze([...(entry.permissions ?? [])]),
      provides: Object.freeze([...(entry.provides ?? [])]),
      installedAt: entry.installedAt,
      installedBy: entry.installedBy,
      history: Object.freeze((entry.history ?? []).map(item => Object.freeze({ ...item })))
    });
  }

  function inspectPackIntegrity(packOrDir, manifest) {
    if (typeof packOrDir !== 'string') {
      if (requireSigned) {
        fail('Pack "' + manifest.id + '" requires a directory path for signature verification.');
      }
      return null;
    }
    const dir = resolve(packOrDir);
    if (requireSigned || trustedPublicKeys) {
      const sigCheck = verifyPackSignature(dir, { trustedPublicKeys });
      if (!sigCheck.ok) {
        fail('Pack "' + manifest.id + '" failed signature verification: ' + sigCheck.reason);
      }
      return sigCheck.treeDigest;
    }
    return computePackTreeDigest(dir).digest;
  }

  return Object.freeze({
    install(packOrDir, { actor = 'operator', approvedPermissions = null } = {}) {
      text(actor, 'pack install actor', 120);
      const manifest = loadManifest(packOrDir);
      const contentDigest = inspectPackIntegrity(packOrDir, manifest);
      if (manifest.runtimeVersion && !isSemverCompatible(manifest.runtimeVersion, runtimeVersion)) {
        fail('Pack ' + manifest.id + '@' + manifest.version + ' requires runtime ' + manifest.runtimeVersion + ' (running ' + runtimeVersion + ').');
      }
      const requestedPermissions = manifest.permissions ?? [];
      if (approvedPermissions !== null) {
        const allowed = new Set(approvedPermissions);
        const denied = requestedPermissions.filter(perm => !allowed.has(perm));
        if (denied.length) {
          fail('Pack ' + manifest.id + '@' + manifest.version + ' requests unapproved permissions: ' + denied.join(', '));
        }
      }

      const lock = readLock();
      if (lock.packs[manifest.id]) {
        fail('Pack "' + manifest.id + '" is already installed at ' + lock.packs[manifest.id].version + '. Use upgrade() or rollback().');
      }
      const entry = {
        id: manifest.id,
        version: manifest.version,
        fingerprint: fingerprint(manifest),
        contentDigest,
        runtimeVersion: manifest.runtimeVersion ?? runtimeVersion,
        permissions: [...requestedPermissions],
        provides: [...(manifest.capabilities?.provides ?? [])],
        installedAt: new Date(now()).toISOString(),
        installedBy: actor,
        history: []
      };
      lock.packs[manifest.id] = entry;
      saveLock(lock);
      return toEntryView(entry);
    },

    listInstalled() {
      const lock = readLock();
      return Object.values(lock.packs)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map(toEntryView);
    },

    getInstalled(packId) {
      const lock = readLock();
      return toEntryView(lock.packs[packId]);
    },

    reviewUpgrade(packOrDir, { dependentApps = [] } = {}) {
      const manifest = loadManifest(packOrDir);
      const lock = readLock();
      const current = lock.packs[manifest.id];
      if (!current) fail('Pack "' + manifest.id + '" is not currently installed.');

      const compatible = !manifest.runtimeVersion || isSemverCompatible(manifest.runtimeVersion, runtimeVersion);
      const { addedPermissions, removedPermissions } = diffPermissions(current.permissions, manifest.permissions ?? []);
      const provided = manifest.capabilities?.provides ?? [];
      const dependentIssues = checkDependentApps(dependentApps, provided);

      let blockedReason = null;
      if (!compatible) {
        blockedReason = 'Incompatible runtime version: pack requires ' + manifest.runtimeVersion + ', runtime is ' + runtimeVersion + '.';
      } else if (dependentIssues.length) {
        blockedReason = dependentIssues[0].message;
      } else if (addedPermissions.length) {
        blockedReason = 'Candidate expands permissions without approval: ' + addedPermissions.join(', ') + '.';
      }

      return Object.freeze({
        ok: blockedReason === null,
        packId: manifest.id,
        fromVersion: current.version,
        toVersion: manifest.version,
        compatible,
        addedPermissions,
        removedPermissions,
        dependentIssues,
        blockedReason
      });
    },

    upgrade(packOrDir, { actor = 'operator', approvePermissions = false, dependentApps = [] } = {}) {
      text(actor, 'pack upgrade actor', 120);
      const manifest = loadManifest(packOrDir);
      const contentDigest = inspectPackIntegrity(packOrDir, manifest);
      const lock = readLock();
      const current = lock.packs[manifest.id];
      if (!current) fail('Pack "' + manifest.id + '" is not currently installed.');

      const review = this.reviewUpgrade(manifest, { dependentApps });
      if (!review.compatible) fail(review.blockedReason);
      if (review.dependentIssues.length) fail(review.blockedReason);
      if (review.addedPermissions.length && !approvePermissions) {
        fail('Upgrade blocked: ' + review.blockedReason + ' Pass approvePermissions: true to authorize.');
      }

      const previousSnapshot = {
        version: current.version,
        fingerprint: current.fingerprint,
        contentDigest: current.contentDigest ?? null,
        runtimeVersion: current.runtimeVersion,
        permissions: [...current.permissions],
        provides: [...current.provides],
        installedAt: current.installedAt,
        installedBy: current.installedBy
      };
      const updated = {
        id: manifest.id,
        version: manifest.version,
        fingerprint: fingerprint(manifest),
        contentDigest,
        runtimeVersion: manifest.runtimeVersion ?? runtimeVersion,
        permissions: [...(manifest.permissions ?? [])],
        provides: [...(manifest.capabilities?.provides ?? [])],
        installedAt: new Date(now()).toISOString(),
        installedBy: actor,
        history: [...(current.history ?? []), previousSnapshot]
      };
      lock.packs[manifest.id] = updated;
      saveLock(lock);
      return { pack: toEntryView(updated), review };
    },

    verifyInstalledPack(packId, packDir) {
      const lock = readLock();
      const current = lock.packs[packId];
      if (!current) return Object.freeze({ ok: false, reason: 'Pack "' + packId + '" is not installed.' });
      let tree;
      try {
        tree = computePackTreeDigest(packDir);
      } catch (error) {
        return Object.freeze({ ok: false, reason: error.message });
      }
      if (current.contentDigest && tree.digest !== current.contentDigest) {
        return Object.freeze({ ok: false, reason: 'Installed pack contents do not match locked contentDigest.' });
      }
      if (requireSigned || trustedPublicKeys) {
        const sigCheck = verifyPackSignature(packDir, { trustedPublicKeys });
        if (!sigCheck.ok) return Object.freeze({ ok: false, reason: sigCheck.reason });
      }
      return Object.freeze({ ok: true, contentDigest: tree.digest, reason: '' });
    },

    rollback(packId, { toVersion = null, actor = 'operator' } = {}) {
      text(actor, 'pack rollback actor', 120);
      const lock = readLock();
      const current = lock.packs[packId];
      if (!current) fail('Pack "' + packId + '" is not currently installed.');
      const history = Array.isArray(current.history) ? current.history : [];
      if (!history.length) fail('Pack "' + packId + '" has no previous version available for rollback.');

      const targetIndex = toVersion
        ? history.findIndex(item => item.version === toVersion)
        : history.length - 1;
      if (targetIndex === -1) fail('Version "' + toVersion + '" was not found in history for pack "' + packId + '".');
      const target = history[targetIndex];
      const remainingHistory = history.slice(0, targetIndex);
      const restored = {
        id: packId,
        version: target.version,
        fingerprint: target.fingerprint,
        contentDigest: target.contentDigest ?? null,
        runtimeVersion: target.runtimeVersion,
        permissions: [...target.permissions],
        provides: [...target.provides],
        installedAt: new Date(now()).toISOString(),
        installedBy: actor,
        history: remainingHistory
      };
      lock.packs[packId] = restored;
      saveLock(lock);
      return toEntryView(restored);
    }
  });
}
