# Multi-user transaction guarantees

Sintheto guarantees safe concurrent edits, approvals, background timer advancement, and external delivery recovery across both built-in coordinated storage adapters:

- `createCoordinatedStorage` ([storage-coordinated.mjs](../src/storage-coordinated.mjs)): local filesystem JSON collections with `.locks/` exclusive lockfiles and `.versions/` optimistic version slots.
- `createSqliteStorage` ([storage-sqlite.mjs](../src/storage-sqlite.mjs)): built-in `node:sqlite` (`DatabaseSync`) using `WAL` journaling, `synchronous = FULL`, and `BEGIN IMMEDIATE` transactions.

No third-party database driver or runtime dependency is required.

## Atomicity and optimistic concurrency

Every collection carries a monotonically increasing integer version (starting at `0` before the first write).

| Operation | Behavior on contention or stale writer |
| --- | --- |
| `readVersioned(scope, app, collection)` | Returns `{ version, rows }` from a consistent snapshot. Coordinated file storage retries torn reads up to 5 times. |
| `saveVersioned(scope, app, collection, rows, expectedVersion)` | Succeeds only if the live version equals `expectedVersion`. Otherwise throws `StorageConflictError` without modifying stored rows. |
| `updateAtomic(scope, app, collection, mutator)` | Applies `mutator` to the current snapshot and commits under lock or `BEGIN IMMEDIATE`. If a mutator throws, no rows or version updates are written. |
| `save(scope, app, collection, rows)` | Acquires the collection lock or transaction before updating rows and bumping the version. Fails closed with `StorageConflictError` if another writer holds the lock. |

## Lock fencing and stale writers

If writer A pauses past `leaseMs` in `createCoordinatedStorage`, writer B may reclaim the expired lock and commit a newer version. When writer A resumes, the commit-slot check and live version comparison fail closed with `StorageConflictError`, and writer A cannot remove writer B's lockfile.

In `createSqliteStorage`, `updateAtomic` checks the snapshot version inside `BEGIN IMMEDIATE` before writing. If another writer committed while an async mutator was awaiting external work, SQLite rejects the stale commit with `StorageConflictError` and rolls back the transaction.

## Worker leases and crash takeover

Background workflow scans use exclusive leases keyed by task name (default: `workflow-worker`):

1. A worker calls `acquireWorkerLease(workerId, { task })`. Only one active worker can hold the lease before `expiresAt`.
2. While executing, the worker calls `renewWorkerLease(workerId, token, { task })`. Expired or stolen leases throw `WorkerLeaseError`.
3. If a worker exits normally, it calls `releaseWorkerLease(workerId, token, { task })`. Stale tokens cannot release a lease held by another worker.
4. If a worker crashes or stalls past `leaseMs`, a standby or restarted worker reclaims the expired lease (`reclaimedFrom` identifies the prior holder) and resumes pending work.

## Receipts and external delivery boundaries

- Local workflow receipts (`writeReceipt`) are deduplicated by `receipt.id`. Writing the same receipt twice returns `{ duplicate: true }` (SQLite) or leaves the existing file unchanged (file storage).
- Outbound external effects are persisted in the delivery queue ([delivery-jobs.mjs](../src/delivery-jobs.mjs)) with stable `jobId` and `idempotencyKey` before dispatch.
- Timed-out or interrupted write attempts transition to `uncertain` instead of being blindly retried. Non-idempotent uncertain jobs reject `replay()` and require explicit operator verification via `reconcile()`.
- Safe idempotent retries retain the original `idempotencyKey` so downstream providers deduplicate repeat requests.

## Verification

Run the fault-injection suite covering both adapters:

```sh
node --test test/transaction-guarantees.test.mjs
```

It verifies rejected stale concurrent edits, rolled-back mutator failures at the commit boundary, worker crash takeover with stale lease fencing, duplicate receipt suppression, and uncertain delivery reconciliation without duplicate external records.

See [storage.md](storage.md) for offline backups and migrations, and [connectors.md](connectors.md) for outbound delivery recovery details.
