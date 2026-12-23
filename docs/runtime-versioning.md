# Hosted runtime versioning and safe upgrades

Hosts running Sintheto across multiple teams or tenants need predictable runtime updates that protect existing published releases and live record stores.

## Separate version layers

Sintheto separates three independent versions:

1. **Blueprint schema version (`app.version`)**: currently `1`. New optional properties remain backwards compatible within v1.
2. **Capability contract version**: each built-in and optional block declares a semantic version (recorded in `sintheto catalog` and each release's `pin`).
3. **Runtime engine version (`@pallattu/sintheto`)**: packaged separately on npm (`latest` for commits on `main` and versioned tags such as `v1.0.0`, with optional manual `canary` dispatch).

## Compatibility checking for managed releases

Every snapshot in `releases.json` records a `pin` (`runtimeVersion`, capability types, providers, and versions). When serving or evaluating a release, Sintheto supports two modes:

- **SemVer compatibility (default)**: allows patch and minor runtime upgrades (for `1.x`+, same major version and `current >= pinned`; for `0.x`, same `0.minor` line and `current >= pinned`). Missing pinned capabilities, provider changes, version downgrades, major version mismatches, or unexpected optional pack drift still fail closed.
- **Strict pin mode (`--strict-pin` / `{ strictPin: true }`)**: requires an exact SHA-256 match of the full runtime and capability pin, matching strict regulated hosting requirements.

## Preflight upgrade verification (`sintheto check-upgrade`)

Before switching traffic or upgrading a host runtime binary, inspect an existing release ledger against the candidate runtime and optional record store:

```sh
npx sintheto check-upgrade --release-dir ./releases --data-dir ./.sintheto
```

Add `--strict-pin` if your deployment policy requires an exact pin match. The command runs read-only compatibility checks on the release pin, validates every released blueprint definition against the new runtime registry, and checks record storage contracts without modifying `releases.json` or stored records. It exits `0` when safe and `1` if any check fails.

The programmatic API exposes `checkRuntimeUpgrade`, `evaluateReleasePin`, `parseSemver`, `compareSemver`, and `isSemverCompatible` from `@pallattu/sintheto`.

## Side-by-side multi-version tenant processes

When using [process-isolated tenant runtimes](tenant-isolation.md), each tenant runs in a supervised Node child process. A host platform can run multiple Sintheto versions side by side by passing explicit trusted `runtimeWorker` and `runtimeChannel` options to `startTenantProcess`:

```js
import { startTenantProcess } from '@pallattu/sintheto';

const tenant = startTenantProcess({
  root: './tenant-data',
  tenantId: 'acme',
  hostModule: './trusted-tenant-host.mjs',
  runtimeChannel: 'canary',
  runtimeWorker: '/opt/sintheto-canary/node_modules/@pallattu/sintheto/src/tenant-process-worker.mjs'
});
const { url, runtimeVersion, runtimeChannel } = await tenant.ready;
```

This lets hosts upgrade staging or opt-in tenants first, monitor diagnostics, and switch back immediately without disturbing other tenants.

## npm release channels (`@latest` vs `@canary`)

[Publish to npm](../.github/workflows/publish-npm.yml) publishes verified builds from `main` directly to `@latest` and supports explicit tags and optional pre-release testing:

- Pushes to `main` verify the release candidate and publish the next semantic patch version to the `@latest` npm dist-tag.
- Pushing a `vX.Y.Z` Git tag publishes `X.Y.Z` to the `@latest` dist-tag; dispatching the workflow manually with `channel: canary` publishes to `@canary` for pre-release testing.

Production hosts should install pinned versions or track `@latest`.

See [upgrade rehearsal](upgrade-rehearsal.md) for rehearsing backups, dry-run migrations, interrupted recovery, pinned packs, and rollback in isolation before production rollout.
