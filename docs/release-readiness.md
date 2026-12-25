# Release readiness

Engineering release checks confirm build, test, packaging, and browser behavior before publishing `@pallattu/sintheto`. Organizational pilot sign-off and production deployment approval remain separate decisions tracked in [the launch readiness scorecard](launch-readiness-scorecard.md).

## Verified automated release checks

- Check the current package version and zero-dependency manifest in `package.json` (`@pallattu/sintheto`, Apache-2.0, zero third-party runtime or dev dependencies).
- Run `npm test` (including storage coordination, connector delivery/reconciliation, Visual Builder, Pallattu pack parity, and offline tarball embed smoke tests). Run `npm ls --all` to verify an empty third-party dependency tree.
- Use `npm pack --ignore-scripts --dry-run --json` to inspect tarball contents and confirm only runtime source, types, declarative apps, schemas, and approved docs are included.
- Run `npm run verify:release` (`node scripts/verify-release.mjs --output release-evidence.json`) to execute the repeatable CI gate covering dependency auditing, app/starter/pack validation, `--mock-catalog` export, backwards-compatibility restore checks against `test/fixtures/release-compat/`, dry-run packaging, and the full test suite.
- Both PR verification ([`.github/workflows/release-verification.yml`](../.github/workflows/release-verification.yml)) and pre-publish verification ([`.github/workflows/publish-npm.yml`](../.github/workflows/publish-npm.yml)) install Playwright and `@sparticuz/chromium` into a temporary directory outside `package.json` and run:

```sh
driver=$(mktemp -d)
shots=$(mktemp -d)
npm install --prefix "$driver" --ignore-scripts --no-audit --no-fund \
  playwright@1.49.1 @sparticuz/chromium@131.0.1
npm run verify:release -- --with-browser --browser-driver "$driver" \
  --browser-output "$shots" --output release-evidence.json
```

This runs desktop and phone-width flagship checks (`scripts/check-flagships-browser.mjs`) plus the end-to-end Visual Builder edit/validate/save/reopen/preview/publish lifecycle check (`scripts/check-builder-browser.mjs`), retaining screenshots and failure metadata on failure and blocking publication if any scenario fails. Emulated phone width does not replace real iOS/Android hardware or assistive-technology sign-off (tracked separately under `SIN-311`).
- Before publishing an npm artifact, `publish-npm.yml` runs [`scripts/verify-npm-candidate.mjs`](../scripts/verify-npm-candidate.mjs) to pack the exact selected version, install the tarball offline into an isolated project, smoke-test CLI `validate` and public ESM exports (`createAppServer`, `createCoordinatedStorage`, `validateBlueprint`), and record the verified tarball SHA-256 in `npm-candidate-evidence.json`. If an npm `E409` conflict triggers a version bump, verification re-runs on the newly packed tarball before retrying.
- Review [CONTRIBUTING.md](../CONTRIBUTING.md) and [SECURITY.md](../SECURITY.md).

## Before customer adoption or production rollout

1. Audit any new release commit, tarball contents, and Git refs before promotion.
2. Finish external pilot sessions (`SIN-801`/`SIN-802`), live authoring provider benchmark (`SIN-406`/`SIN-412`), and physical device/screen-reader accessibility checks (`SIN-311`).
3. Verify the target host configuration and security reporting channel for the deployment team.
4. Record explicit GA launch sign-off in [the launch readiness scorecard](launch-readiness-scorecard.md) (`SIN-805`).

## Automated npm publishing and channels

[Publish to npm](../.github/workflows/publish-npm.yml) publishes verified builds of public package `@pallattu/sintheto`:

1. Runs `npm run verify:release -- --with-browser ...` with Playwright in a temporary directory outside the repository so failing checks block publication and upload failure screenshots/metadata.
2. Runs [`scripts/next-npm-version.mjs`](../scripts/next-npm-version.mjs) (`--apply --json`):
   - Pushes to `main` publish auto-incremented patch versions directly to the `@latest` dist-tag.
   - Pushing a `vX.Y.Z` Git tag publishes `X.Y.Z` to `@latest`.
   - Manual `workflow_dispatch` with `channel: canary` publishes `X.Y.Z-canary.N` to `@canary`.
3. Runs `node scripts/verify-npm-candidate.mjs --expected-version "<version>" --out-dir ... --evidence ...` and publishes that exact verified tarball via `npm publish "<tarball>" --tag <dist-tag> --access public --provenance` (retrying only `E409` conflicts up to 5 times, re-packing and re-verifying the candidate tarball each attempt). See [hosted runtime versioning](runtime-versioning.md).

Repository authentication for publishing uses either:

- Granular npm publish token secret `NPM_TOKEN` in GitHub Settings (`Settings -> Secrets and variables -> Actions`), OR
- npm OIDC Trusted Publishing (`id-token: write`) linked to `pallattu/sintheto` and `publish-npm.yml`.

## Legal, licensing, and governance checklist

- Preserve Apache-2.0 `LICENSE` and `NOTICE` verbatim and verify zero unapproved runtime dependencies (`npm ls --all`).
- Verify self-hosted vs. hosted responsibility notices and external AI/connector disclosures remain accurate.
- Complete `RELEASE-CHECKLIST.md` in `pallattu/pallattu-governance` prior to publishing releases.