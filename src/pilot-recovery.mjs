import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual
} from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createProductionAudit } from './audit.mjs';
import { backupStorage, restoreStorage } from './storage-snapshot.mjs';
import { fail } from './validation.mjs';

const backupFormat = 'sintheto-pilot-backup/1';
const sha256Hex = data => createHash('sha256').update(data).digest('hex');

function computeManifestDigest(manifestWithoutDigest) {
  return sha256Hex(JSON.stringify(manifestWithoutDigest));
}

function toKeyBuffer(rawKey, label) {
  if (rawKey === null || rawKey === undefined) return null;
  if (typeof rawKey === 'string') {
    if (!rawKey.length) fail(label + ' must be a non-empty string or Buffer.');
    return Buffer.from(rawKey, 'utf8');
  }
  if (Buffer.isBuffer(rawKey)) {
    if (!rawKey.length) fail(label + ' must be a non-empty string or Buffer.');
    return rawKey;
  }
  fail(label + ' must be a non-empty string or Buffer.');
}

function computeManifestSignature(body, hmacKeyBuf) {
  return createHmac('sha256', hmacKeyBuf).update(JSON.stringify(body)).digest('hex');
}

function encryptArtifact(plainBuf, keyBuf, label, relFile) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const derived = Buffer.from(hkdfSync('sha256', keyBuf, salt, 'sintheto-pilot-backup-v1', 32));
  const cipher = createCipheriv('aes-256-gcm', derived, iv);
  cipher.setAAD(Buffer.from(label + '\0' + relFile, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.from(JSON.stringify({
    v: 1,
    alg: 'aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: ciphertext.toString('base64')
  }) + '\n', 'utf8');
}

function decryptArtifact(encBuf, keyBuf, label, relFile) {
  if (!keyBuf) fail('An encryptionKey is required to restore encrypted backup artifact: ' + label);
  let envelope;
  try { envelope = JSON.parse(encBuf.toString('utf8')); }
  catch { fail('Invalid encrypted backup envelope for ' + label); }
  if (envelope?.v !== 1 || envelope?.alg !== 'aes-256-gcm') {
    fail('Unsupported encrypted backup envelope for ' + label);
  }
  const salt = Buffer.from(String(envelope.salt ?? ''), 'base64');
  const iv = Buffer.from(String(envelope.iv ?? ''), 'base64');
  const tag = Buffer.from(String(envelope.tag ?? ''), 'base64');
  const data = Buffer.from(String(envelope.data ?? ''), 'base64');
  const derived = Buffer.from(hkdfSync('sha256', keyBuf, salt, 'sintheto-pilot-backup-v1', 32));
  const decipher = createDecipheriv('aes-256-gcm', derived, iv);
  decipher.setAAD(Buffer.from(label + '\0' + relFile, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

function resolveSafeBackupArtifact(backupRoot, relFile) {
  if (typeof relFile !== 'string' || !relFile.trim() || relFile.includes('\0') || relFile.includes('\\') || isAbsolute(relFile)) {
    fail('Invalid backup artifact path.');
  }
  const canonicalRoot = realpathSync(backupRoot);
  const candidate = resolve(canonicalRoot, relFile);
  const rel = relative(canonicalRoot, candidate);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    fail('Backup artifact path escapes backup directory: ' + relFile);
  }
  let cursor = canonicalRoot;
  for (const segment of rel.split(sep)) {
    cursor = join(cursor, segment);
    const info = lstatSync(cursor);
    if (info.isSymbolicLink()) {
      fail('Backup artifact path cannot traverse or point to a symbolic link: ' + relFile);
    }
  }
  const canonicalTarget = realpathSync(candidate);
  if (!canonicalTarget.startsWith(canonicalRoot + sep)) {
    fail('Backup artifact path resolves outside backup directory: ' + relFile);
  }
  if (!lstatSync(canonicalTarget).isFile()) {
    fail('Backup artifact must be a regular file: ' + relFile);
  }
  return canonicalTarget;
}

function readOptionalFile(filePath) {
  if (!existsSync(filePath)) return null;
  return readFileSync(filePath);
}

function writeArtifactFile(targetRoot, relFile, plainBuf, encKeyBuf, label) {
  const outBuf = encKeyBuf ? encryptArtifact(plainBuf, encKeyBuf, label, relFile) : plainBuf;
  writeFileSync(join(targetRoot, relFile), outBuf, { flag: 'wx', mode: 0o600 });
  return {
    file: relFile,
    sha256: sha256Hex(outBuf),
    bytes: outBuf.length,
    ...(encKeyBuf ? { encrypted: true } : {})
  };
}

export function capturePilotBackup({
  backupDir,
  dataDir,
  releaseDir = null,
  queueDir = null,
  auditDir = null,
  hmacKey = null,
  encryptionKey = null,
  now = () => Date.now()
} = {}) {
  if (!backupDir || !dataDir) fail('capturePilotBackup requires backupDir and dataDir.');
  const hmacKeyBuf = toKeyBuffer(hmacKey, 'hmacKey');
  const encKeyBuf = toKeyBuffer(encryptionKey, 'encryptionKey');
  const startedMs = performance.now();
  const target = resolve(backupDir);
  mkdirSync(target, { mode: 0o700 });

  const artifacts = {};
  const counts = {
    storageFiles: 0,
    releases: 0,
    jobs: 0,
    pendingJobs: 0,
    auditEntries: 0
  };

  try {
    const tempSnapshotPath = join(target, '.storage.snapshot.plain.tmp');
    counts.storageFiles = backupStorage(resolve(dataDir), tempSnapshotPath);
    const snapshotBuf = readFileSync(tempSnapshotPath);
    rmSync(tempSnapshotPath, { force: true });
    const snapshotData = JSON.parse(snapshotBuf.toString('utf8'));
    artifacts.storage = {
      ...writeArtifactFile(target, 'storage.snapshot.json', snapshotBuf, encKeyBuf, 'storage'),
      snapshotDigest: snapshotData.digest,
      fileCount: counts.storageFiles
    };

    if (releaseDir) {
      const releaseBuf = readOptionalFile(join(resolve(releaseDir), 'releases.json'));
      if (releaseBuf) {
        const ledger = JSON.parse(releaseBuf.toString('utf8'));
        counts.releases = Array.isArray(ledger.releases) ? ledger.releases.length : 0;
        artifacts.releases = {
          ...writeArtifactFile(target, 'releases.json', releaseBuf, encKeyBuf, 'releases'),
          activeReleaseId: ledger.active ?? null,
          releaseCount: counts.releases
        };
      }
    }

    if (queueDir) {
      const queueBuf = readOptionalFile(join(resolve(queueDir), 'delivery-jobs.json'));
      if (queueBuf) {
        const saved = JSON.parse(queueBuf.toString('utf8'));
        const jobs = Array.isArray(saved.jobs) ? saved.jobs : [];
        counts.jobs = jobs.length;
        counts.pendingJobs = jobs.filter(job => ['queued', 'retry-wait', 'uncertain', 'delivering'].includes(job.status)).length;
        artifacts.queue = {
          ...writeArtifactFile(target, 'delivery-jobs.json', queueBuf, encKeyBuf, 'queue'),
          jobCount: counts.jobs,
          pendingJobs: counts.pendingJobs
        };
      }
    }

    if (auditDir) {
      const resolvedAudit = resolve(auditDir);
      const logBuf = readOptionalFile(join(resolvedAudit, 'production.audit.jsonl'));
      const metaBuf = readOptionalFile(join(resolvedAudit, 'production.audit.meta.json'));
      if (logBuf || metaBuf) {
        mkdirSync(join(target, 'audit'), { mode: 0o700 });
        artifacts.audit = {};
        if (logBuf) {
          const lines = logBuf.toString('utf8').split('\n').filter(line => line.trim().length > 0);
          counts.auditEntries = lines.length;
          artifacts.audit.log = {
            ...writeArtifactFile(target, 'audit/production.audit.jsonl', logBuf, encKeyBuf, 'audit.log'),
            entryCount: counts.auditEntries
          };
        }
        if (metaBuf) {
          artifacts.audit.meta = writeArtifactFile(target, 'audit/production.audit.meta.json', metaBuf, encKeyBuf, 'audit.meta');
        }
      }
    }

    const elapsedMs = Math.max(0, Math.round((performance.now() - startedMs) * 100) / 100);
    const body = {
      format: backupFormat,
      createdAt: new Date(now()).toISOString(),
      elapsedMs,
      counts,
      artifacts,
      ...(encKeyBuf ? { encrypted: true } : {})
    };
    const manifest = {
      ...body,
      manifestDigest: computeManifestDigest(body),
      ...(hmacKeyBuf ? { manifestSignature: computeManifestSignature(body, hmacKeyBuf) } : {})
    };
    writeFileSync(join(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return manifest;
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    throw error;
  }
}

function verifyArtifact(backupRoot, artifact, label, encKeyBuf) {
  if (!artifact || typeof artifact.file !== 'string' || typeof artifact.sha256 !== 'string') {
    fail('Invalid backup artifact metadata for ' + label);
  }
  let fullPath;
  try {
    fullPath = resolveSafeBackupArtifact(backupRoot, artifact.file);
  } catch (error) {
    if (error.code === 'ENOENT') fail('Missing backup artifact file for ' + label + ': ' + artifact.file);
    throw error;
  }
  const rawContent = readFileSync(fullPath);
  const actual = sha256Hex(rawContent);
  if (actual !== artifact.sha256) fail('Backup checksum mismatch for ' + label + ': ' + artifact.file);
  const content = artifact.encrypted ? decryptArtifact(rawContent, encKeyBuf, label, artifact.file) : rawContent;
  return { fullPath, content, encrypted: Boolean(artifact.encrypted) };
}

export function restorePilotBackup({
  backupDir,
  targetDir,
  signingSecret = null,
  hmacKey = null,
  encryptionKey = null,
  requireSigned = false
} = {}) {
  if (!backupDir || !targetDir) fail('restorePilotBackup requires backupDir and targetDir.');
  const hmacKeyBuf = toKeyBuffer(hmacKey, 'hmacKey');
  const encKeyBuf = toKeyBuffer(encryptionKey, 'encryptionKey');
  const startedMs = performance.now();
  const backupRoot = resolve(backupDir);
  if (lstatSync(backupRoot).isSymbolicLink()) fail('Backup directory cannot be a symbolic link.');
  const manifestPath = resolveSafeBackupArtifact(backupRoot, 'manifest.json');
  if (!existsSync(manifestPath)) fail('Pilot backup manifest not found: ' + manifestPath);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const { manifestDigest, manifestSignature, ...body } = manifest;
  if (manifest.format !== backupFormat) fail('Unsupported pilot backup format.');
  if (manifestDigest !== computeManifestDigest(body)) fail('Pilot backup manifest checksum mismatch.');

  if (requireSigned && !manifestSignature) {
    fail('Unsigned pilot backup rejected (requireSigned is enabled).');
  }
  if (manifestSignature !== undefined) {
    if (!hmacKeyBuf) fail('An hmacKey is required to verify the signed pilot backup manifest.');
    if (typeof manifestSignature !== 'string' || !/^[0-9a-f]{64}$/.test(manifestSignature)) {
      fail('Malformed pilot backup manifest signature.');
    }
    const expected = Buffer.from(computeManifestSignature(body, hmacKeyBuf), 'hex');
    const provided = Buffer.from(manifestSignature, 'hex');
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      fail('Pilot backup manifest signature verification failed.');
    }
  } else if (hmacKeyBuf) {
    fail('Pilot backup manifest is missing required HMAC signature.');
  }

  const artifacts = manifest.artifacts ?? {};
  const verifiedStorage = verifyArtifact(backupRoot, artifacts.storage, 'storage', encKeyBuf);
  const verifiedReleases = artifacts.releases ? verifyArtifact(backupRoot, artifacts.releases, 'releases', encKeyBuf) : null;
  const verifiedQueue = artifacts.queue ? verifyArtifact(backupRoot, artifacts.queue, 'queue', encKeyBuf) : null;
  const verifiedAuditLog = artifacts.audit?.log ? verifyArtifact(backupRoot, artifacts.audit.log, 'audit.log', encKeyBuf) : null;
  const verifiedAuditMeta = artifacts.audit?.meta ? verifyArtifact(backupRoot, artifacts.audit.meta, 'audit.meta', encKeyBuf) : null;

  const destination = resolve(targetDir);
  mkdirSync(destination, { mode: 0o700 });
  const dataDir = join(destination, 'data');
  const releaseDir = verifiedReleases ? join(destination, 'releases') : null;
  const queueDir = verifiedQueue ? join(destination, 'queue') : null;
  const auditDir = (verifiedAuditLog || verifiedAuditMeta) ? join(destination, 'audit') : null;

  try {
    let storagePath = verifiedStorage.fullPath;
    let tempPlainSnapshot = null;
    if (verifiedStorage.encrypted) {
      tempPlainSnapshot = join(destination, '.storage.snapshot.restore.tmp');
      writeFileSync(tempPlainSnapshot, verifiedStorage.content, { flag: 'wx', mode: 0o600 });
      storagePath = tempPlainSnapshot;
    }
    let storageFiles;
    try {
      storageFiles = restoreStorage(storagePath, dataDir);
    } finally {
      if (tempPlainSnapshot) rmSync(tempPlainSnapshot, { force: true });
    }

    if (releaseDir) {
      mkdirSync(releaseDir, { mode: 0o700 });
      writeFileSync(join(releaseDir, 'releases.json'), verifiedReleases.content, { flag: 'wx', mode: 0o600 });
    }
    if (queueDir) {
      mkdirSync(queueDir, { mode: 0o700 });
      writeFileSync(join(queueDir, 'delivery-jobs.json'), verifiedQueue.content, { flag: 'wx', mode: 0o600 });
    }
    let auditChain = null;
    if (auditDir) {
      mkdirSync(auditDir, { mode: 0o700 });
      if (verifiedAuditLog) {
        writeFileSync(join(auditDir, 'production.audit.jsonl'), verifiedAuditLog.content, { flag: 'wx', mode: 0o600 });
      }
      if (verifiedAuditMeta) {
        writeFileSync(join(auditDir, 'production.audit.meta.json'), verifiedAuditMeta.content, { flag: 'wx', mode: 0o600 });
      }
      const audit = createProductionAudit({ directory: auditDir, signingSecret });
      auditChain = audit.verifyChain();
      if (!auditChain.ok) fail('Restored production audit chain failed verification: ' + auditChain.reason);
    }

    const elapsedMs = Math.max(0, Math.round((performance.now() - startedMs) * 100) / 100);
    return {
      targetDir: destination,
      dataDir,
      releaseDir,
      queueDir,
      auditDir,
      elapsedMs,
      counts: { ...manifest.counts, storageFiles },
      auditChain
    };
  } catch (error) {
    rmSync(destination, { recursive: true, force: true });
    throw error;
  }
}
