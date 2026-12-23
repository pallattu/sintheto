import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createDeliveryQueue } from './delivery-jobs.mjs';
import { createPackInstallManager } from './pack-lifecycle.mjs';
import { capturePilotBackup, restorePilotBackup } from './pilot-recovery.mjs';
import { checkRelease, checkRuntimeUpgrade, publishRelease, releaseStatus, rollbackRelease } from './releases.mjs';
import { createCoordinatedStorage } from './storage-coordinated.mjs';
import { migrateStorage } from './storage-snapshot.mjs';
import { fail } from './validation.mjs';

const pkgVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

function countPendingJobs(queueDir) {
  if (!queueDir || !existsSync(join(queueDir, 'delivery-jobs.json'))) return 0;
  const queue = createDeliveryQueue({ directory: queueDir });
  const summary = queue.summarize();
  return summary.queued + summary['retry-wait'] + summary.uncertain + summary.delivering;
}

export async function rehearseUpgrade({
  currentReleaseDir,
  candidateDraftsDir,
  dataDir,
  queueDir = null,
  auditDir = null,
  packsDir = null,
  candidatePacks = [],
  dependentApps = [],
  registry,
  runtimeVersion = pkgVersion,
  storageFactory = dir => createCoordinatedStorage(dir),
  migrationPlan = null,
  simulateInterrupt = false,
  workDir = null
} = {}) {
  if (!currentReleaseDir || !candidateDraftsDir || !dataDir || !registry) {
    fail('rehearseUpgrade requires currentReleaseDir, candidateDraftsDir, dataDir, and registry.');
  }

  const startedMs = performance.now();
  const ownsWorkDir = !workDir;
  const root = workDir ? resolve(workDir) : mkdtempSync(join(tmpdir(), 'sintheto-upgrade-'));
  mkdirSync(root, { recursive: true, mode: 0o700 });

  const steps = [];
  let preflight = null;
  let dryRun = null;
  let interruptedRecovery = null;
  let previousReleaseId = null;
  let upgradedReleaseId = null;
  let rolledBackReleaseId = null;
  let pendingJobsPreserved = true;

  try {
    // 1. Capture pre-upgrade backup and restore into isolated rehearsal directory
    const backupDir = join(root, 'backup');
    const rehearsalDir = join(root, 'rehearsal');
    const manifest = capturePilotBackup({
      backupDir,
      dataDir: resolve(dataDir),
      releaseDir: resolve(currentReleaseDir),
      queueDir: queueDir ? resolve(queueDir) : null,
      auditDir: auditDir ? resolve(auditDir) : null
    });
    const restored = restorePilotBackup({ backupDir, targetDir: rehearsalDir });
    const pendingJobsBefore = countPendingJobs(restored.queueDir);
    previousReleaseId = restored.releaseDir ? (await releaseStatus(restored.releaseDir)).active : null;
    steps.push({ step: 'backup', ok: true, storageFiles: restored.counts.storageFiles, pendingJobsBefore });

    // Prepare isolated pack directory copy if packsDir provided
    let isolatedPackManager = null;
    const upgradedPackIds = [];
    if (packsDir) {
      const isolatedPacksDir = join(root, 'packs');
      mkdirSync(isolatedPacksDir, { recursive: true, mode: 0o700 });
      const lockSrc = join(resolve(packsDir), 'packs-lock.json');
      if (existsSync(lockSrc)) copyFileSync(lockSrc, join(isolatedPacksDir, 'packs-lock.json'));
      isolatedPackManager = createPackInstallManager({ directory: isolatedPacksDir, runtimeVersion });
    }

    // 2. Preflight checks (runtime upgrade, release data compatibility, and pack reviews)
    const storage = storageFactory(restored.dataDir);
    const runtimeCheck = await checkRuntimeUpgrade({
      directory: restored.releaseDir,
      registry,
      storage
    });
    const releaseCheck = await checkRelease({
      drafts: resolve(candidateDraftsDir),
      directory: restored.releaseDir,
      registry,
      storage
    });
    const packReviews = [];
    let packsBlocked = false;
    if (isolatedPackManager && candidatePacks.length) {
      for (const candidate of candidatePacks) {
        const review = isolatedPackManager.reviewUpgrade(candidate.pack ?? candidate, { dependentApps });
        packReviews.push(review);
        if (!review.compatible || review.dependentIssues.length || (review.addedPermissions.length && !candidate.approvePermissions)) {
          packsBlocked = true;
        }
      }
    }
    preflight = {
      ok: Boolean(runtimeCheck.ok && releaseCheck.contractCompatible && !releaseCheck.issues && !packsBlocked),
      runtimeCheck,
      releaseCheck,
      packReviews
    };
    steps.push({ step: 'preflight', ok: preflight.ok });
    if (!preflight.ok) {
      return Object.freeze({
        ok: false,
        steps,
        preflight,
        dryRun,
        interruptedRecovery,
        previousReleaseId,
        upgradedReleaseId,
        rolledBackReleaseId,
        pendingJobsPreserved,
        elapsedMs: Math.max(0, Math.round((performance.now() - startedMs) * 100) / 100)
      });
    }

    // 3. Dry-run migration check (if migrationPlan supplied)
    if (migrationPlan) {
      const planPath = join(root, 'migration-plan.json');
      writeFileSync(planPath, JSON.stringify(migrationPlan, null, 2), { mode: 0o600 });
      const snapshotPath = join(backupDir, 'storage.snapshot.json');
      dryRun = migrateStorage(snapshotPath, planPath, undefined, { targetApps: resolve(candidateDraftsDir) });
      steps.push({ step: 'dryRun', ok: !dryRun.blocked, blocked: dryRun.blocked });
      if (dryRun.blocked) {
        return Object.freeze({
          ok: false,
          steps,
          preflight,
          dryRun,
          interruptedRecovery,
          previousReleaseId,
          upgradedReleaseId,
          rolledBackReleaseId,
          pendingJobsPreserved,
          elapsedMs: Math.max(0, Math.round((performance.now() - startedMs) * 100) / 100)
        });
      }
    }

    // 4. Optional interrupted migration simulation and clean backup recovery
    if (simulateInterrupt) {
      const corruptDir = join(root, 'interrupted-staging');
      const recoveredDir = join(root, 'recovered-from-interrupt');
      mkdirSync(corruptDir, { recursive: true, mode: 0o700 });
      writeFileSync(join(corruptDir, 'partial-migration.tmp'), '{corrupt', { mode: 0o600 });
      const recovered = restorePilotBackup({ backupDir, targetDir: recoveredDir });
      interruptedRecovery = {
        recovered: true,
        restoredFiles: recovered.counts.storageFiles,
        auditOk: recovered.auditChain ? recovered.auditChain.ok : null,
        pendingJobsRecovered: countPendingJobs(recovered.queueDir)
      };
      rmSync(corruptDir, { recursive: true, force: true });
      steps.push({ step: 'interruptedMigration', ok: true, restoredFiles: interruptedRecovery.restoredFiles });
    }

    // 5. Activate candidate release and pack upgrades in the isolated rehearsal copy
    await publishRelease({
      drafts: resolve(candidateDraftsDir),
      directory: restored.releaseDir,
      registry,
      storage
    });
    upgradedReleaseId = (await releaseStatus(restored.releaseDir)).active;

    if (isolatedPackManager && candidatePacks.length) {
      for (const candidate of candidatePacks) {
        const res = isolatedPackManager.upgrade(candidate.pack ?? candidate, {
          actor: 'upgrade-rehearsal',
          approvePermissions: Boolean(candidate.approvePermissions),
          dependentApps
        });
        upgradedPackIds.push(res.pack.id);
      }
    }

    const pendingJobsAfter = countPendingJobs(restored.queueDir);
    pendingJobsPreserved = pendingJobsBefore === pendingJobsAfter;
    steps.push({
      step: 'activateAndVerify',
      ok: Boolean(upgradedReleaseId) && pendingJobsPreserved,
      upgradedReleaseId,
      pendingJobsAfter,
      manifestDigest: manifest.manifestDigest
    });

    // 6. Rehearse rollback back to previousReleaseId and prior pack versions
    if (previousReleaseId && upgradedReleaseId !== previousReleaseId) {
      await rollbackRelease({
        id: previousReleaseId,
        directory: restored.releaseDir,
        registry,
        storage
      });
      rolledBackReleaseId = (await releaseStatus(restored.releaseDir)).active;
    } else {
      rolledBackReleaseId = previousReleaseId;
    }
    if (isolatedPackManager && upgradedPackIds.length) {
      for (const packId of upgradedPackIds) {
        isolatedPackManager.rollback(packId, { actor: 'upgrade-rehearsal' });
      }
    }
    const rollbackOk = rolledBackReleaseId === previousReleaseId;
    steps.push({ step: 'rollback', ok: rollbackOk, rolledBackReleaseId });

    return Object.freeze({
      ok: Boolean(preflight.ok && pendingJobsPreserved && rollbackOk),
      steps,
      preflight,
      dryRun,
      interruptedRecovery,
      previousReleaseId,
      upgradedReleaseId,
      rolledBackReleaseId,
      pendingJobsPreserved,
      elapsedMs: Math.max(0, Math.round((performance.now() - startedMs) * 100) / 100)
    });
  } finally {
    if (ownsWorkDir) rmSync(root, { recursive: true, force: true });
  }
}
