# Operational limits and capacity verification

Use `node scripts/benchmark-limits.mjs` to measure request response latency, workflow timer lag, CSV dry-run and bulk import throughput, offline snapshot backup/migration/restore speed, and storage growth on representative data.

## Measured baseline (`Node.js v22.23.2`, `darwin/arm64`)

| Operation | Workload | Target ceiling | Observed result |
| --- | --- | --- | --- |
| Paginated workflow read (`pageSize: 25`) | 1,000 workflow rows, 30 sequential requests | `p95 <= 100 ms` | `p50: 2.47 ms`, `p95: 4.06 ms` |
| Background workflow worker scan | 1,000 workflow rows with 500 due timers | `<= 500 ms` | `13.35 ms` |
| Typed CSV dry-run preview | 500 entity rows (`previewImport`) | `<= 500 ms` | `2.58 ms` |
| Typed CSV bulk commit | 500 entity rows (`commitImport`) | `<= 500 ms` | `2.48 ms` |
| Snapshot backup + migrate + restore | 1,000 workflow rows + 500 entity rows | `<= 1,000 ms` combined | `4.19 ms` backup, `9.01 ms` migrate, `1.90 ms` restore |
| Storage footprint | JSON local collection persistence | Linear bounded growth | `218 B` / workflow row, `106 B` / entity row |

## Configured runtime and tenant defaults

- **Blueprint definition size**: `128 KiB` maximum for core structure (`maxBlueprintBytes`), `128 KiB` per translation locale (`maxTranslationLocaleBytes`) up to `512 KiB` total translations (`maxTranslationsTotalBytes`), capped at `100` fields/states/entries per list and up to `500` managed releases (`50` snapshots / `32 MiB` history in `releases.json`). See [modular JSON blueprints](modular-blueprints.md) for splitting large apps across files.
- **Tenant & file collection caps** (`createTenantServer` / `createFileStorage`): default `maxRows = 1,000` (configurable up to `50,000`), `maxBytes = 1 MiB` (configurable up to `16 MiB`), `activeRequests = 16` (up to `256`), `maxReceipts = 2,000` (up to `20,000`), `maxReceiptBytes = 8 MiB` (up to `64 MiB`).
- **Scaling guidance**:
  - Always set `pageSize` on `workflow` and `entity-list` queues expected to grow past 100 rows so HTML responses stay bounded around ~6 KiB.
  - Keep entity CSV batches within 1,000 rows per import pass and pause live workers before taking offline backups or running schema migrations.
  - Run `node scripts/benchmark-limits.mjs --json` alongside `node scripts/benchmark-mixed.mjs` whenever changing parsers, validators, or storage formats, and shard tenants across separate directories/processes once per-collection JSON sizes exceed tenant `bytesPerCollection` targets.

## Single-process saturation curve and breaking points (`SIN-505e`)

Run `node scripts/benchmark-saturation.mjs` (or add `--json`) to sweep dataset scale, concurrent reads, and concurrent writes across both coordinated file storage (`createCoordinatedStorage`) and SQLite WAL storage (`createSqliteStorage`).

### Pilot workload targets

| Metric | Target ceiling |
| --- | --- |
| Paginated workflow read (`pageSize: 25`) | `p95 <= 100 ms` |
| Single-collection HTTP write | `p95 <= 150 ms` |
| Write conflict or error rate | `<= 5%` |
| Background worker scan (10% due timers) | `<= 500 ms` |
| Default tenant collection cap | `1 MiB` (`16 MiB` configurable max) |
| Built-in workflow intake cap | `1,000` records per workflow (`src/capabilities/workflow.mjs`) |

### Dataset scale sweep (`Node.js v22.23.2`, `darwin/arm64`)

| Backend | Rows | Size | B/row | Read p50 / p95 | Write probe | Worker (10% due) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `file` | 1,000 | 233 KiB | 239 | 3.08 / 5.04 ms | 6.72 ms (`409` cap) | 13.11 ms (100 due) |
| `file` | 5,000 | 1,174 KiB | 240 | 5.10 / 6.18 ms | 9.14 ms (`409` cap) | 15.13 ms (500 due) |
| `file` | 10,000 | 2,350 KiB | 241 | 8.41 / 9.52 ms | 14.96 ms (`409` cap) | 27.35 ms (1,000 due) |
| `file` | 25,000 | 5,908 KiB | 242 | 18.69 / 22.69 ms | 35.83 ms (`409` cap) | 73.72 ms (2,500 due) |
| `sqlite` | 1,000 | 326 KiB | 334 | 2.60 / 3.48 ms | 3.64 ms (`409` cap) | 11.60 ms (100 due) |
| `sqlite` | 5,000 | 1,271 KiB | 260 | 5.20 / 5.65 ms | 8.14 ms (`409` cap) | 15.93 ms (500 due) |
| `sqlite` | 10,000 | 2,458 KiB | 252 | 8.52 / 9.39 ms | 14.42 ms (`409` cap) | 34.79 ms (1,000 due) |
| `sqlite` | 25,000 | 11,967 KiB | 490 | 19.29 / 24.04 ms | 36.04 ms (`409` cap) | 93.77 ms (2,500 due) |

SQLite sizes include `-wal` and `-shm` files before checkpointing.

### Concurrent read and write contention sweeps

Reads ran 32 requests against 1,000 seeded rows. Writes ran 4 POSTs per worker against 500 seeded rows (below the 1,000-record workflow intake cap).

| Backend | Read concurrency | Read p50 / p95 | Throughput | Errors |
| --- | ---: | ---: | ---: | ---: |
| `file` | 4 / 16 / 32 / 64 | 5.48/6.82, 18.07/21.92, 23.34/36.10, 34.68/36.60 ms | 696 / 793 / 847 / 861 rps | 0 |
| `sqlite` | 4 / 16 / 32 / 64 | 5.52/6.64, 17.21/21.52, 23.98/36.56, 34.20/35.03 ms | 714 / 824 / 860 / 901 rps | 0 |

| Backend | Write concurrency (total POSTs) | Write p50 / p95 | Throughput | Conflicts / Errors |
| --- | ---: | ---: | ---: | ---: |
| `file` | 1 (4) / 4 (16) / 8 (32) / 16 (64) | 3.67/7.57, 9.29/14.25, 17.05/19.87, 34.67/38.67 ms | 221 / 385 / 429 / 443 rps | 0 / 0 |
| `sqlite` | 1 (4) / 4 (16) / 8 (32) / 16 (64) | 2.34/4.90, 4.55/6.84, 9.05/10.56, 17.02/18.88 ms | 338 / 787 / 829 / 893 rps | 0 / 0 |

### Observed breaking points and guidance

- **First ceiling hit (intake cap): 1,000 rows.** Both backends hit the built-in `workflow` capability limit of 1,000 records (`409 This local demo supports 1,000 records per workflow.`) well before latency degrades. Archive closed records or split long-lived queues before approaching 1,000 rows.
- **Second ceiling hit (default tenant storage cap): between 1,000 and 5,000 rows.** At ~240 B/row (file) and ~260 B/row (SQLite), a single collection crosses the default `1 MiB` tenant cap at around 4,200 rows.
- **Latency and worker ceilings: above max tested.** Within a single Node.js process, read p95, write p95, conflict rate (0%), and worker scans (10% due timers) stayed under target ceilings through 25,000 rows, 64 concurrent reads, and 16 concurrent writers.
- **When to switch to `--sqlite`:** Under 16 concurrent writers to one collection, `--sqlite` delivers roughly 2x higher throughput (`893` vs `443` rps) and half the p95 write latency (`18.88` vs `38.67` ms). Prefer `--sqlite` for write-heavy single-node deployments, and shard tenants across separate directories or processes when total storage or multi-node availability exceeds a single host.
