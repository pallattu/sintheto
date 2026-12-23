# Upgrade and migration rehearsal

Before applying a runtime upgrade, blueprint release, or capability pack change to production, rehearse the full transition against an isolated copy using `rehearseUpgrade` ([upgrade-rehearsal.mjs](../src/upgrade-rehearsal.mjs)).

## Rehearsal stages

`rehearseUpgrade` executes six steps inside an isolated temporary directory without modifying live directories:

1. **Backup and restore**: captures a checksummed snapshot via `capturePilotBackup` (records, release ledger, delivery queue, audit log) and restores it into an isolated rehearsal workspace.
2. **Preflight**: verifies runtime compatibility (`checkRuntimeUpgrade`), release data compatibility (`checkRelease`), and pinned capability pack upgrade safety (`createPackInstallManager().reviewUpgrade`, blocking silent permission expansion and missing capabilities).
3. **Dry-run migration**: when a migration plan is supplied, runs `migrateStorage` in dry-run mode against the candidate blueprints and fails closed if any incompatible or orphaned records remain.
4. **Interrupted migration recovery**: when `simulateInterrupt: true`, simulates a partial staging failure and confirms the pre-upgrade backup restores cleanly with intact records, audit chain, and pending delivery jobs.
5. **Activation and verification**: activates the candidate release and pack upgrades in the isolated copy, confirming the new active release ID, readable records, and preserved pending delivery jobs.
6. **Rollback**: rolls the isolated release ledger and upgraded packs back to their previous pinned versions and confirms the original release ID is active again.

## Recovery steps after a failed production upgrade

If a real upgrade fails midway:

1. Stop worker processes and leave the original backup directory untouched.
2. Do not overwrite or delete the pre-upgrade snapshot or audit log.
3. Restore the pre-upgrade backup into a clean target directory via `restorePilotBackup`.
4. Verify `auditChain.ok === true` and check pending delivery job counts before resuming workers.
5. Roll back the active release ledger ID to the previous known-good release (`rollbackRelease`).
6. Resume outbound delivery workers; persisted `idempotencyKey` values prevent duplicate external writes.

## Irreversible changes

The following changes cannot be undone solely by rolling back the runtime or release ledger:

- External side effects already accepted by third-party systems (for example, created purchase orders or sent emails). Handle those via compensating actions in the target system.
- Destructive offline migrations that drop or overwrite fields without preserving a pre-upgrade snapshot.
- Revoked credentials or rotated keys whose prior secret values were intentionally cleared.

See [runtime-versioning.md](runtime-versioning.md) for SemVer and strict-pin policies, and [storage.md](storage.md) for offline migration plans.
