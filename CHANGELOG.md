# Changelog

All notable changes to Sintheto are documented in this file.

## Unreleased

### Local AI authoring and capacity benchmarks
- Added `sintheto init` workspace bootstrap (`src/init-cli.mjs`) generating `apps/`, `.vscode/settings.json`, `.agents/skills/sintheto-author/SKILL.md`, `AGENTS.md`, and portable `.mcp.json` / `.vscode/mcp.json` configs.
- Packaged the official `sintheto-author` Agent Skill (`skills/sintheto-author/SKILL.md`) in the npm tarball and release verification check.
- Added agent-friendly CLI commands (`src/agent-cli.mjs`, `src/catalog.mjs`): `validate --json`, `catalog --compact`, `starters list|show|copy`, `diff --json`, and `rehearse --json`, and brought `sintheto mcp` to full optional `--pallattu-*` pack flag parity.
- Added single-process saturation benchmark (`scripts/benchmark-saturation.mjs`, `test/saturation-benchmark.test.mjs`) comparing `file` and `sqlite` storage across dataset scale, concurrent reads, and concurrent writes, and documented observed breaking points in `docs/operational-limits.md` (`SIN-505e`).

### Planned
- External pilot, live AI provider benchmarks, real device/screen-reader matrix checks, and owner GA sign-off.

## 0.5.0 (2026-12-23)

### Authoring and pilot workflow controls
- Added multi-turn conversational authoring sessions (`src/conversational-authoring.mjs`: `analyzeBriefAmbiguities`, `createConversationalAuthoringSession`) with `gt`/`gte` threshold clarification, diffed follow-ups, rehearsal, and disconnected execution (`SIN-420`).
- Added department-scoped actor boundaries, state/global review roles, and non-terminal `intakeRouting` (`SIN-028`).
- Added reusable deduplicated notifications and 48-hour overdue deadline reminders (`src/notifications.mjs`, `SIN-029`).
- Added durable workflow-to-ERP approval delivery bridge (`src/workflow-effects.mjs`, `SIN-712`) and operator delivery trace/reconciliation controller (`src/delivery-operator.mjs`, `SIN-713`).
- Added isolated pilot backup/restore with SHA-256 verification and audit continuity (`src/pilot-recovery.mjs`, `SIN-030`) and cross-workflow reuse verification on Hospital Facilities and Meridian Ops (`SIN-031`).

### Production operations and CLI
- Added lazy-loaded built-in `node:sqlite` WAL storage adapter and bidirectional file migration (`src/storage-sqlite.mjs`, `SIN-516`).
- Documented and fault-tested multi-user transaction guarantees across coordinated file and SQLite storage (`docs/transaction-guarantees.md`, `SIN-517`).
- Added role-gated operator dashboard (`src/operator-dashboard.mjs`, `SIN-518`), connection ownership/rotation/expiry controls (`src/connections.mjs`, `SIN-519`), and privacy-safe usage metrics (`src/usage-metrics.mjs`, `SIN-520`).
- Added lockfile-backed capability pack lifecycle (`src/pack-lifecycle.mjs`, `SIN-107`), stable blueprint compatibility policy with historical v1 fixtures (`docs/blueprint-compatibility-policy.md`, `SIN-108`), and end-to-end upgrade/migration rehearsal (`src/upgrade-rehearsal.mjs`, `SIN-521`).
- Wired `--sqlite`, `--operator-dashboard`, `--operator-token`, `packs pin-install`/`pinned`/`upgrade`/`rollback`, and `rehearse-upgrade` into the `sintheto` CLI and `createAppServer({ operatorHandler })`.

## 0.4.0 (2026-12-22)

### Visual Studio Builder
- Separated Visual Builder client into cohesive modules (`studio-builder-state.mjs`, `studio-builder-api.mjs`, `studio-builder-render.mjs`, `studio-builder-inspector.mjs`) (`SIN-919`).
- Added visual entity relationship diagram with create/retarget/remove controls and broken-binding diagnostics (`SIN-909`).
- Added visual workflow business rule editor and inline threshold rehearsal matching `workflow-rules.mjs` (`SIN-910`).
- Added visual roles and permissions designer with toolbar role preview and server-enforced self-approval blocking (`SIN-911`).
- Added cross-page drag-and-drop and `Alt+Arrow` keyboard block composition with pre-mutation drop validation (`SIN-912`).
- Added structured inline validation diagnostics with `Jump to field` and undoable `Apply fix` repairs (`SIN-913`).
- Added deterministic fictional preview data generation (`Generate`/`Regenerate`/`Clear samples`) isolated from published records (`SIN-914`).
- Added `768px` tablet preview preset alongside desktop and phone across Builder and live preview (`SIN-915`).
- Added blueprint version comparison (`Compare`) reusing `summarizeAppReview` across `saved`, `revision:<n>`, and `live` baselines (`SIN-916`).
- Added persisted named draft revision history (`/history`, `/checkpoint`, `/open-draft`, `/restore-revision`) with `409` concurrency protection (`SIN-917`).
- Exposed release preflight, staging, two-person approval, direct publish, rollback, and audit trail in Builder and via `sintheto studio --release-dir` (`SIN-918`).

## 0.3.0 (2026-12-22)

### Reliability and coordinated transactions
- Fenced version commit slots, atomic exclusive collection locks (`linkSync`), lock-ownership checks across coordinated mutations, and expired-lease rejection in `src/storage-coordinated.mjs` (`SIN-514`).
- Defaulted `createAppServer({ dataDirectory })` to coordinated storage with HTTP `409` contention detection on writes and exclusive worker lease gating across processes (`SIN-515`).
- Added connection-scoped throttling, persisted permissions, ambiguous write-timeout preservation (`uncertain: true`), and strict replay state guards in `src/connectors.mjs`, `src/delivery-jobs.mjs`, and `examples/webhook-connector/` (`SIN-709`, `SIN-710`, `SIN-711`).
- Enforced `USD` decimal precision on Northline and `purchase-approvals` (`SIN-027`), cleared stale chart `currency` settings when changing source in the Builder inspector (`SIN-908`), and aligned Kanban card destination overrides (`SIN-313`).
- Fixed `@pallattu/ui` progressive-enhancement label lookup (`findAssociatedLabel`) so `PallattuCombobox` and `PallattuDatePicker` preserve sibling `<label for="...">` associations on `workflow-entry` forms and restore them on mount failure (`SIN-809`).

### Release verification and publishing
- Fixed `set -euo pipefail` conflict-retry exit handling in `.github/workflows/publish-npm.yml` (`SIN-806`) and clarified dist-tag channels (`main` pushes and `v*.*.*` tags publish to `@latest`; manual dispatch supports `@canary`).
- Added PR and pre-publish CI Chromium checks (`--with-browser`) running desktop/phone flagship scenarios (`SIN-807`) plus end-to-end Visual Builder lifecycle verification (`scripts/check-builder-browser.mjs`, `SIN-808`) without adding runtime or dev dependencies.
- Added exact candidate tarball packing, isolated offline install smoke tests, and SHA-256 verification (`scripts/verify-npm-candidate.mjs`, `SIN-810`), plus real `@pallattu/*@1.6.0` vs HTML fallback parity browser verification (`scripts/check-pallattu-packs-browser.mjs`, `SIN-809`).

## 0.2.0 (2026-12-15)

### Visual Studio Builder and forms
- Added Visual Studio Builder (`/__sintheto/studio/builder`) with a three-pane workspace, drag-and-drop block palette, live property inspector, Data and Workflows drawers, inline SVG charts, theme presets, Flow view, page controls, and local Studio validation and save round-trip.
- Added the optional `@pallattu/forms` progressive enhancement pack (`--pallattu-forms`) with Visual Builder support.
- Added declarative `links` on `text` blocks for page-to-page navigation.

### Documentation and embedding API
- Added a built-in documentation site and Docs navigation links with mobile guide filtering, plus system architecture documentation (`docs/architecture.md`) and connector integration guidance.
- Added TypeScript declarations (`types/index.d.ts`) for the public embedding API, strict consumer type checks in CI (`scripts/check-types.mjs`), and startup option validation in `createAppServer` and `attachAppRuntime`.

### Packaging and operations
- Completed the repository migration to `pallattu/sintheto` and added canary npm publish conflict retry handling.

## 0.1.0 (2026-12-08)

First public milestone release of `@pallattu/sintheto`.

### Core runtime and workflows
- Zero third-party runtime dependencies on Node.js 22+ executing declarative version 1 JSON blueprints without generated per-app source code.
- Built-in capabilities for content pages, typed entities (`text`, `number`, `boolean`, `reference`, `computed` fields), browse/detail views, workflow state machines, split intake, named decision actions, deadlines, assignments, receipts, timers, and operations overview dashboards with drill-down metrics.
- Localization across shared runtime messages, validation errors, dates, numbers, and record histories (`app.translations`), with separated structural (`128 KiB`) and translation (`128 KiB` per locale, `512 KiB` total) size budgets.
- Data portability and lifecycle management (`archive`/`restore`, RFC 4180 CSV dry-run preview, digest-verified bulk import, and export).
- Hard shared-hosting bounds (`requestTimeoutMs`, `workerTimeoutMs`, `AbortSignal` propagation, process supervisor `maxMemoryMb`, `maxHeapMb`, `maxCpuMs`, `cpuWindowMs`, and `measureReceiptUsage`).

### Modular blueprints and editor tooling
- Folder-per-app blueprint layouts (`app.json` plus optional `entities/`, `pages/`, and `translations/`) alongside single-file apps, plus root-confined local JSON `$ref` includes (`sintheto split` and `sintheto bundle`).
- Built-in zero-dependency Model Context Protocol server (`sintheto mcp`) with workspace slice inspection and editing tools (`sintheto_get_workspace_app`, `sintheto_get_blueprint_slice`, `sintheto_update_blueprint_slice`) plus VS Code `.vscode/mcp.json` and JSON Schema association.
- Browser-based Studio editor and showcase demos (Northline Spend Desk, Hospital Facilities Desk, Service Desk, and Customer Onboarding) with responsive desktop and mobile layouts and an interactive static demo build (`npm run build:demo`).

### Hosted runtime versioning and operations
- Managed releases (`releases.json`) with two-person review gates, SemVer-compatible upgrade checks by default, opt-in `--strict-pin` mode, and read-only preflight `sintheto check-upgrade`.
- Multi-version side-by-side tenant processes via `runtimeWorker` and `runtimeChannel` options on `startTenantProcess`.
- Production self-hosting starter kit (`examples/self-hosting/`) with `publicOrigin` reverse-proxy support, `Dockerfile`, `compose.yaml`, `Caddyfile`, `/healthz`, hash-chained production audit logging, and upgrade preflight script.
- Reference HTTP webhook/ERP connector pack (`examples/webhook-connector/`) wiring `defineConnector`, `createConnectionStore`, and `createDeliveryQueue` with idempotency, `401` expiry recovery, `429` rate limits, and uncertain delivery reconciliation.
- Automated npm publishing workflow separating `@canary` builds on `main` from tagged `@latest` releases (`v*.*.*`).
