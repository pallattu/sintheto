import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createProductionAudit } from './audit.mjs';
import { backupStorage, restoreStorage } from './storage-snapshot.mjs';
import { fail } from './validation.mjs';

const backupFormat = 'sintheto-pilot-backup/1';
const sha256Hex = data => createHash('sha256').update(data).digest('hex');

function computeManifestDigest(manifestWithoutDigest) {
  return sha256Hex(JSON.stringify(manifestWithoutDigest));
}

function readOptionalFile(filePath) {
  if (!existsSync(filePath)) return null;
  return readFileSync(filePath);
}

export function capturePilotBackup({
  backupDir,
  dataDir,
  releaseDir = null,
  queueDir = null,
  auditDir = null,
  now = () => Date.now()
} = {}) {
  if (!backupDir || !dataDir) fail('capturePilotBackup requires backupDir and dataDir.');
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
    const snapshotPath = join(target, 'storage.snapshot.json');
    counts.storageFiles = backupStorage(resolve(dataDir), snapshotPath);
    const snapshotBuf = readFileSync(snapshotPath);
    const snapshotData = JSON.parse(snapshotBuf.toString('utf8'));
    artifacts.storage = {
      file: 'storage.snapshot.json',
      sha256: sha256Hex(snapshotBuf),
      bytes: snapshotBuf.length,
      snapshotDigest: snapshotData.digest,
      fileCount: counts.storageFiles
    };

    if (releaseDir) {
      const releaseBuf = readOptionalFile(join(resolve(releaseDir), 'releases.json'));
      if (releaseBuf) {
        const dest = join(target, 'releases.json');
        writeFileSync(dest, releaseBuf, { flag: 'wx', mode: 0o600 });
        const ledger = JSON.parse(releaseBuf.toString('utf8'));
        counts.releases = Array.isArray(ledger.releases) ? ledger.releases.length : 0;
        artifacts.releases = {
          file: 'releases.json',
          sha256: sha256Hex(releaseBuf),
          bytes: releaseBuf.length,
          activeReleaseId: ledger.active ?? null,
          releaseCount: counts.releases
        };
      }
    }

    if (queueDir) {
      const queueBuf = readOptionalFile(join(resolve(queueDir), 'delivery-jobs.json'));
      if (queueBuf) {
        const dest = join(target, 'delivery-jobs.json');
        writeFileSync(dest, queueBuf, { flag: 'wx', mode: 0o600 });
        const saved = JSON.parse(queueBuf.toString('utf8'));
        const jobs = Array.isArray(saved.jobs) ? saved.jobs : [];
        counts.jobs = jobs.length;
        counts.pendingJobs = jobs.filter(job => ['queued', 'retry-wait', 'uncertain', 'delivering'].includes(job.status)).length;
        artifacts.queue = {
          file: 'delivery-jobs.json',
          sha256: sha256Hex(queueBuf),
          bytes: queueBuf.length,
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
        const auditOut = join(target, 'audit');
        mkdirSync(auditOut, { mode: 0o700 });
        artifacts.audit = {};
        if (logBuf) {
          writeFileSync(join(auditOut, 'production.audit.jsonl'), logBuf, { flag: 'wx', mode: 0o600 });
          const lines = logBuf.toString('utf8').split('\n').filter(line => line.trim().length > 0);
          counts.auditEntries = lines.length;
          artifacts.audit.log = {
            file: 'audit/production.audit.jsonl',
            sha256: sha256Hex(logBuf),
            bytes: logBuf.length,
            entryCount: counts.auditEntries
          };
        }
        if (metaBuf) {
          writeFileSync(join(auditOut, 'production.audit.meta.json'), metaBuf, { flag: 'wx', mode: 0o600 });
          artifacts.audit.meta = {
            file: 'audit/production.audit.meta.json',
            sha256: sha256Hex(metaBuf),
            bytes: metaBuf.length
          };
        }
      }
    }

    const elapsedMs = Math.max(0, Math.round((performance.now() - startedMs) * 100) / 100);
    const body = {
      format: backupFormat,
      createdAt: new Date(now()).toISOString(),
      elapsedMs,
      counts,
      artifacts
    };
    const manifest = { ...body, manifestDigest: computeManifestDigest(body) };
    writeFileSync(join(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return manifest;
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    throw error;
  }
}

function verifyArtifact(backupRoot, artifact, label) {
  if (!artifact || typeof artifact.file !== 'string' || typeof artifact.sha256 !== 'string') {
    fail('Invalid backup artifact metadata for ' + label);
  }
  const fullPath = join(backupRoot, artifact.file);
  if (!existsSync(fullPath)) fail('Missing backup artifact file for ' + label + ': ' + artifact.file);
  const content = readFileSync(fullPath);
  const actual = sha256Hex(content);
  if (actual !== artifact.sha256) fail('Backup checksum mismatch for ' + label + ': ' + artifact.file);
  return { fullPath, content };
}

export function restorePilotBackup({
  backupDir,
  targetDir,
  signingSecret = null
} = {}) {
  if (!backupDir || !targetDir) fail('restorePilotBackup requires backupDir and targetDir.');
  const startedMs = performance.now();
  const backupRoot = resolve(backupDir);
  const manifestPath = join(backupRoot, 'manifest.json');
  if (!existsSync(manifestPath)) fail('Pilot backup manifest not found: ' + manifestPath);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const { manifestDigest, ...body } = manifest;
  if (manifest.format !== backupFormat) fail('Unsupported pilot backup format.');
  if (manifestDigest !== computeManifestDigest(body)) fail('Pilot backup manifest checksum mismatch.');

  const artifacts = manifest.artifacts ?? {};
  const verifiedStorage = verifyArtifact(backupRoot, artifacts.storage, 'storage');
  const verifiedReleases = artifacts.releases ? verifyArtifact(backupRoot, artifacts.releases, 'releases') : null;
  const verifiedQueue = artifacts.queue ? verifyArtifact(backupRoot, artifacts.queue, 'queue') : null;
  const verifiedAuditLog = artifacts.audit?.log ? verifyArtifact(backupRoot, artifacts.audit.log, 'audit.log') : null;
  const verifiedAuditMeta = artifacts.audit?.meta ? verifyArtifact(backupRoot, artifacts.audit.meta, 'audit.meta') : null;

  const destination = resolve(targetDir);
  mkdirSync(destination, { mode: 0o700 });
  const dataDir = join(destination, 'data');
  const releaseDir = verifiedReleases ? join(destination, 'releases') : null;
  const queueDir = verifiedQueue ? join(destination, 'queue') : null;
  const auditDir = (verifiedAuditLog || verifiedAuditMeta) ? join(destination, 'audit') : null;

  try {
    const storageFiles = restoreStorage(verifiedStorage.fullPath, dataDir);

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
