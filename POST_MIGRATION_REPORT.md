# Post-Migration Report: `sintheto`

- **Repository name:** `sintheto`
- **Previous repository URL:** `https://github.com/jacob-git/sintheto`
- **Current repository URL:** `https://github.com/pallattu/sintheto`
- **Organization:** Pallattu (`https://github.com/pallattu`, domain: `https://pallattu.dev`, email: `opensource@pallattu.dev`)
- **Maintainer:** Jacob George
- **Migration status:** **Completed** (all repository-level changes and validations succeeded; critical npm Trusted Publishing check required before pushing to `main`)

## Summary of Changes

### Git Remote Changes (**Completed**)
- Updated `origin` remote URL from `git@github.com:jacob-git/sintheto.git` to `git@github.com:pallattu/sintheto.git` (preserving SSH protocol).
- Verified connectivity via `git ls-remote origin HEAD` (`a7b4be2d4538ec763232e06c6486401f56f09fd8	HEAD`) and `git branch -vv` (`main` tracks `origin/main`, preserving pre-existing unpushed local commit `c675041` ahead by 1).
- Preserved pre-existing untracked local paths `.agents/` and `docs/architecture.md`.
- Confirmed no submodules or `.gitmodules` exist.

### Files Modified and Configuration Changes (**Completed**)
Updated repository, clone, GitHub Pages, security advisory, demo footer, docs blob base, and npm Trusted Publishing documentation references from `jacob-git/sintheto` to `pallattu/sintheto`, while preserving `@pallattu/sintheto` (`0.1.0`), Apache-2.0 license, zero third-party runtime dependencies, and Jacob George attribution:

1. `CITATION.cff`: Updated `repository-code` to `https://github.com/pallattu/sintheto`.
2. `NOTICE`: Updated URL to `https://github.com/pallattu/sintheto` while preserving `Copyright 2026 Jacob George`.
3. `README.md`: Updated live showcase URL (`https://pallattu.github.io/sintheto/`) and `git clone https://github.com/pallattu/sintheto.git`.
4. `SECURITY.md`: Updated GitHub Private Vulnerability Reporting URL to `https://github.com/pallattu/sintheto/security/advisories/new`.
5. `docs/launch-readiness-scorecard.md`: Updated security advisory, repository, and GitHub Pages showcase URLs (`pallattu/sintheto`, `https://pallattu.github.io/sintheto/`); preserved author attribution (`Jacob George <jacob.ptpm@gmail.com>`).
6. `docs/release-readiness.md`: Updated Trusted Publishing setup instructions to reference repository `pallattu/sintheto`.
7. `package.json`: Updated `repository.url`, `homepage` (`https://pallattu.github.io/sintheto/`), and `bugs.url`.
8. `scripts/build-demo.mjs`: Updated static demo topbar GitHub link to `https://github.com/pallattu/sintheto`.
9. `src/docs-site.mjs`: Updated `repoBlobBase` to `https://github.com/pallattu/sintheto/blob/main/`.

No lockfiles (`package-lock.json`) were modified; `package-lock.json` contains no GitHub repository dependencies.

## Remaining References to `jacob-git`

- `git grep -ni 'jacob-git'` returned **0 matches** in tracked repository files.

## Validation and Test Results

All validations ran after the final edit:

| Check | Status | Verified Result |
| --- | --- | --- |
| Reference re-scan (`git grep -ni 'jacob-git'`) | **Completed** | 0 matches |
| Remote connectivity (`git ls-remote origin HEAD`) | **Completed** | Resolved `a7b4be2d4538ec763232e06c6486401f56f09fd8` |
| Unit & integration tests (`npm test`) | **Completed** | 199 passed, 0 failed, 0 skipped |
| Blueprint validation (`node src/cli.mjs validate ./apps`) | **Completed** | Validated 10 app definitions |
| Release gate (`node scripts/verify-release.mjs`) | **Completed** | Passed all checks (`validate-apps`, `validate-starters` 6, `catalog-export`, `compat-fixture-restore`, `pack-check` 194 files, `runtime-tests` 199 passed) |
| npm pack dry-run (`npm pack --ignore-scripts --dry-run`) | **Completed** | `@pallattu/sintheto@0.1.0` (194 files, 415.2 kB) |
| Static demo build (`npm run build:demo`) | **Completed** | Built 249 files into gitignored `dist-demo/`; verified `https://github.com/pallattu/sintheto` in `dist-demo/index.html` |
| Live URL checks (`curl -sI`) | **Completed** | HTTP `200` for `https://github.com/pallattu/sintheto` and `https://pallattu.github.io/sintheto/` |

## Findings by Classification

### Completed
- Git `origin` remote updated to `git@github.com:pallattu/sintheto.git` and verified; pre-existing local commit `c675041` and untracked `.agents/` and `docs/architecture.md` preserved.
- All 9 files updated from `jacob-git/sintheto` to `pallattu/sintheto`.
- Full test suite (199/199), blueprint validation (10 apps), release verification gate, `npm pack --dry-run`, and static demo build passed.
- GitHub Pages site verified live at `https://pallattu.github.io/sintheto/` (`https_enforced: true`, `build_type: workflow`, `github-pages` environment present).

### Manual Action Required
- **npm OIDC Trusted Publishing (IMPORTANT before pushing to `main`):** `.github/workflows/publish-npm.yml` runs on **every push to `main`** (canary) and `v*.*.*` tags (latest) with `id-token: write`, `--provenance`, and either `NPM_TOKEN` (verified present in `pallattu/sintheto` repo secrets) or npm OIDC Trusted Publishing. If Trusted Publishing is configured on `npmjs.com` for `@pallattu/sintheto`, update the linked GitHub repository from `jacob-git/sintheto` to `pallattu/sintheto` (workflow `publish-npm.yml`) before pushing to `main`. Also verify that `NPM_TOKEN` has publish permission for `@pallattu/sintheto`. (`npm view @pallattu/sintheto` currently shows `0.1.0` published with `repository.url: git+https://github.com/jacob-git/sintheto.git`.)
- **Organization profile & domain (`pallattu` / `https://pallattu.dev`):** `gh api /orgs/pallattu` shows `name`, `blog`, and `email` are `null`, and `https://pallattu.dev` returned HTTP `000`.

### Warning
- **Repository governance (verified via `gh api`):** `pallattu/sintheto` has no branch protection on `main`, `0` rulesets, and `dependabot_security_updates`, `secret_scanning`, and `secret_scanning_push_protection` are disabled.
- **Organization security (verified via `gh api /orgs/pallattu`):** `two_factor_requirement_enabled` is `false`.
- **Auto-publish on `main`:** Because `.github/workflows/publish-npm.yml` triggers canary releases on every push to `main`, verify `NPM_TOKEN` and/or Trusted Publishing on `npmjs.com` before pushing.

### Blocked / Could Not Be Inspected
- **npmjs.com Trusted Publishing configuration & `NPM_TOKEN` validity:** External registry UI and secret values cannot be inspected from the local workspace.
- **Org Actions policies, org rulesets, and org GitHub Packages:** `gh api` returned HTTP `403`/`404` because the token lacks `admin:org` and `read:packages` scopes.

### Not Applicable
- **Cloudflare / Vercel / Netlify:** Showcase hosting uses GitHub Pages directly (`https://pallattu.github.io/sintheto/`).
- **Git submodules:** None present.

## Recommended Next Steps

1. Review the local diff (`git diff`) and existing unpushed commit `c675041`, then commit the migration changes (excluding `.agents/` and `docs/architecture.md` unless intended separately):
   ```bash
   git add CITATION.cff NOTICE README.md SECURITY.md docs/launch-readiness-scorecard.md docs/release-readiness.md package.json scripts/build-demo.mjs src/docs-site.mjs POST_MIGRATION_REPORT.md
   git commit -m "chore: complete post-migration cleanup for pallattu organization"
   ```
2. Update `@pallattu/sintheto` Trusted Publishing on `npmjs.com` to `pallattu/sintheto` (`publish-npm.yml`) and verify `NPM_TOKEN` before pushing to `origin main`.
3. Enable branch protection, Dependabot, and secret scanning push protection on `pallattu/sintheto`, plus 2FA and org metadata on `pallattu`.
