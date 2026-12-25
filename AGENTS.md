# AGENTS.md

## Working in Sintheto

- Always pull the latest changes from `origin/main` before starting any work.
- Work directly on `main` unless the repository owner asks for a separate branch.
- Keep application definitions declarative: compose reusable runtime capabilities instead of generating or writing source code for individual apps.
- Run `npm test` before committing runtime changes.
- Run `node src/cli.mjs validate ./apps` after editing any blueprint in `apps/`.
- After pushing changes to `origin/main`, always check the triggered GitHub Actions runs (`gh run list` / `gh run watch`) and verify that every workflow (`Release verification`, `Publish to npm`, `Deploy Demo to GitHub Pages`) finishes with `success` before considering the work done. If any workflow fails, inspect the logs (`gh run view <id> --log-failed`), fix the cause, push the fix, and verify the new runs pass.

## Runtime dependencies

Do not add any third-party runtime dependency without explicit approval from the repository owner. This applies to direct and transitive dependencies, including vendored libraries and scripts loaded from a CDN. Prefer the Node.js standard library and existing runtime capabilities.

Before asking for approval, name the dependency, explain why existing options are insufficient, and describe any new runtime dependencies it would pull in. Do not add it to the manifest, lockfile, or runtime until approval is granted.

Sintheto currently has no third-party runtime dependencies. App definitions use JSON and Node's built-in parser.

## Code hygiene and best practices

### Modularity and cohesion

- Prioritize cohesion and clear ownership over arbitrary file line-count limits; keep tightly related code together instead of splitting files just to hit a line cap.
- Separate distinct concerns cleanly: extract sibling modules when a file mixes unrelated responsibilities (for example, HTTP routing, state management, validation, and large HTML/CSS or client script templates).
- Organize test files by module or feature area rather than splitting them by line count.

### Functions, style, and cleanup

- Keep functions small and single-purpose (aim for under 50 lines). Extract helpers when logic branches deeply or handles multiple concerns.
- Use ES modules (`.mjs`) with explicit relative extensions and `node:` prefixes for Node.js built-in imports.
- Reuse existing helpers instead of duplicating logic across modules (for example, shared validators in `src/validation.mjs` and HTML escaping in `src/render.mjs`).
- Remove dead code, unused imports or exports, commented-out blocks, and temporary debug logging before finishing.
- Keep diffs focused on the task. Do not reformat or refactor unrelated code outside the files you need to change.

### Safety and boundaries

- Escape all dynamic or untrusted values before interpolating them into HTML or attributes (`esc` in `src/render.mjs` on the server; `textContent` or an explicit escaper on the client).
- Validate external input (blueprints, request bodies, query parameters, file paths) at system boundaries with explicit error handling, and prevent path traversal on filesystem operations.
- Use only fictional data and identities in tests, fixtures, examples, and docs. Never commit secrets, credentials, tokens, or real user or production data.

### Testing and contract sync

- Cover every runtime change or bug fix with a regression test in `test/` using `node:test` and `node:assert/strict`.
- When public blueprint behavior or capabilities change, keep the schema (`docs/app-v1.schema.json`), catalog, examples, and docs in sync in the same change.

## Legal, Privacy, Security, and Release Governance

Cross-reference central governance standards in `pallattu/pallattu-governance` (private repository).

- **Assess impact on feature changes:** Whenever introducing or modifying features that affect data collection, logs, cookies, OAuth/auth, AI or external APIs, third-party dependencies, bundled fonts/icons/assets, hosted endpoints, UI legal copy, or network/system privileges, assess the privacy, security, licensing, and legal implications before merging.
- **Brand and operator accuracy:** Keep brand separation between **Pallattu** (`pallattu.dev`, open-source software and technology projects) and **Kootayma** (`kootayma.com`, Christian community applications). Both are personal, noncommercial initiatives operated by Jacob George, not registered legal entities (never describe either as an LLC, corporation, or registered nonprofit).
- **Strict constraints:** Preserve existing licenses and copyright notices verbatim. Do not introduce monetization, advertisements, or donations. Do not introduce inaccurate privacy claims. Verify legal and privacy documentation for accuracy against runtime behavior before publishing.
- **Pre-release verification:** Before cutting a release or deploying user-facing changes, verify legal, privacy, security, and licensing documentation against `RELEASE-CHECKLIST.md` in `pallattu/pallattu-governance`.
- **Repository note:** Preserve Apache-2.0 `LICENSE` and `NOTICE` verbatim. Maintain the explicit boundary between self-hosted operator responsibilities and upstream open-source maintenance.
