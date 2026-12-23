# Launch readiness scorecard (`SIN-805`, `SIN-509b`)

One summary for the owner to review completed engineering gates alongside the remaining human, device, pilot, and legal decisions before wider customer adoption.

## 1. Automated engineering & operations evidence (verified)

| Gate | Ticket | Latest evidence | Status |
| --- | --- | --- | --- |
| Runtime test suite & CI release verification | `SIN-804`, `SIN-806`, `SIN-810` | `npm test` (`277/277` pass), `npm run verify:release` (`ok: true`, zero runtime deps at `0.5.0`, compat fixture restore, tarball pack check), bounded `E409` conflict retries, and exact tarball smoke/SHA-256 verification via `scripts/verify-npm-candidate.mjs` | Verified |
| Visual Studio Builder lifecycle & modules | `SIN-909`–`SIN-919` | Cohesive client modules, relationship diagram, business rule editor, role designer/preview, cross-page composition, inline repairs, fictional preview data, tablet preset, version compare, revision history, and release/rollback controls | Verified |
| Conversational authoring, pilot controls & reuse | `SIN-420`, `SIN-028`–`SIN-031`, `SIN-712`–`SIN-713` | Multi-turn offline/mocked authoring, department-scoped access, 48h overdue notifications, durable ERP approval bridge, operator delivery tracing/reconciliation, SHA-256 backup/restore, and reuse across Facilities & Meridian Ops | Verified |
| SQLite storage, transactions, operator dashboard & lifecycle | `SIN-516`–`SIN-521`, `SIN-107`, `SIN-108` | Built-in `node:sqlite` WAL adapter and file migration, commit-boundary fault tests, role-gated operator dashboard, connection rotation/expiry, privacy-safe usage metrics, pinned pack lifecycle, v1 compatibility policy/fixtures, upgrade rehearsal, and CLI integration (`--sqlite`, `--operator-dashboard`, `packs`, `rehearse-upgrade`) | Verified |
| Flagship functional, keyboard & Builder lifecycle browser checks | `SIN-009`, `SIN-304`, `SIN-308`, `SIN-807`, `SIN-808` | Verified on `v0.5.0` in live Chromium `159.0.8154.113` (`scripts/verify-release.mjs --with-browser`, `10/10` checks `ok: true`): all 4 desktop/phone flagship scenarios (`check-flagships-browser.mjs`, including `aria-hidden` nav badges, single-row mobile nav above-the-fold fix, and cross-platform `ControlOrMeta+A`) plus full Visual Builder lifecycle (`check-builder-browser.mjs`: edit, validate, save, reopen, preview, publish, execute) | Verified |
| Pallattu packs & zero-JS HTML fallback parity | `SIN-313`, `SIN-809` | Chromium parity check (`scripts/check-pallattu-packs-browser.mjs`) across real local `@pallattu/*@1.6.0` packs, enhancements disabled, and failed mount modes producing identical normalized saved records plus associated `<label for>` restoration | Verified |
| Data integrity, lifecycle & CSV portability | `SIN-027`, `SIN-217`, `SIN-218`, `SIN-908` | Currency minor-unit math, USD scale enforcement across Northline/starter/Builder inspector, time zones, computed fields, revision conflicts, archive/restore, RFC 4180 CSV preview/import | Verified |
| Integrations, connections, mapping, delivery & sync | `SIN-702`–`SIN-705`, `SIN-707`–`SIN-711` | Async contracts, AES-256-GCM scoped vault, Studio mapping/reconciliation, throttled connection-isolated queue, uncertain write timeout persistence, strict replay state guards, HMAC sync, webhook ERP reference pack ([examples/webhook-connector](../examples/webhook-connector/README.md)) | Verified |
| Storage coordination, workspace admin, observability & policy | `SIN-504b`, `SIN-509`–`SIN-515` | Fenced atomic collection locks, HTTP `409` contention checks, exclusive worker leases across multi-process failover, live role/session revocation, `x-correlation-id` health monitor, limits benchmark, governance policy | Verified |
| Modular blueprints, MCP tooling & runtime versioning | `SIN-501`, `SIN-506` | Folder-per-app blueprints (`split`/`bundle`), `$ref` includes, 12-tool MCP server (`sintheto mcp`), SemVer / `--strict-pin` release checks, `check-upgrade`, multi-version workers, and self-hosting container kit ([examples/self-hosting](../examples/self-hosting/README.md)) | Verified |
| Onboarding, operator docs & link integrity | `SIN-803` | Author & operator guides, support route, operations runbook, `CHANGELOG.md`, `test/docs-links.test.mjs` | Verified |
| Host OIDC identity-provider integration | `SIN-507b` | `createOidcHostAuth` & `verifySignedIdToken` (`PKCE S256`, `RS256`/`ES256` JWKS, role mapping, rotation, revocation) verified in [idp-integration.test.mjs](../test/idp-integration.test.mjs) | Verified |
| Hard limits for shared hosting | `SIN-503c` | `requestTimeoutMs`/`workerTimeoutMs` `AbortSignal` cancellation, supervisor `maxMemoryMb`/`maxHeapMb`/`maxCpuMs`/`cpuWindowMs` caps, and cumulative `measureReceiptUsage` under load and restart verified in [tenant-hard-limits.test.mjs](../test/tenant-hard-limits.test.mjs) | Verified |
| Local AI authoring CLI, skill & workspace init | Local AI authoring | `sintheto init`, packaged `skills/sintheto-author/SKILL.md`, `catalog --compact`, `validate --json`, `starters`, `diff --json`, `rehearse --json`, MCP pack flag parity, and regression suite [agent-cli.test.mjs](../test/agent-cli.test.mjs) | Verified |
| Single-process saturation curve & limits | `SIN-505e` | Measured `file` vs `sqlite` sweeps across 1k to 25k rows, 4 to 64 concurrent reads, and 1 to 16 concurrent writers via [benchmark-saturation.mjs](../scripts/benchmark-saturation.mjs), [saturation-benchmark.test.mjs](../test/saturation-benchmark.test.mjs), and [operational-limits.md](operational-limits.md) | Verified |

## 2. External pilot, live provider & device gates (open)

- [ ] **`SIN-801` / `SIN-802`**: Prospective customer confirmation and observed real-team pilot sessions ([pilot-charter.md](pilot-charter.md)).
- [x] **`SIN-505e`**: Single-process saturation curve measured and documented against default workload ceilings ([operational-limits.md](operational-limits.md#single-process-saturation-curve-and-breaking-points-sin-505e)). Confirm pilot-specific overrides during `SIN-801`.
- [ ] **`SIN-406` / `SIN-412` / `SIN-405`**: Live provider evaluation via `scripts/evaluate-authoring-live.mjs` and timed 2-minute human browser benchmark ([authoring-evaluation.md](authoring-evaluation.md)).
- [ ] **`SIN-311`**: Real iOS Safari, Android Chrome, desktop Safari/Firefox/Edge, and screen-reader sign-off ([device-accessibility-matrix.md](device-accessibility-matrix.md)).
- [ ] **`SIN-701` / `SIN-706`**: Pilot sign-off on Northline PO handoff and live staging ERP round-trip test ([pilot-integration-spec.md](pilot-integration-spec.md)).

## 3. Public-release & legal checklist (`SIN-509b`, owner completed)

- [x] Owner selects and commits software license (`Apache-2.0` in [LICENSE](../LICENSE), [NOTICE](../NOTICE), and [CITATION.cff](../CITATION.cff)).
- [x] Full Git commit history audited for private material, credentials, or oversized binaries (clean single-author history `Jacob George <jacob.ptpm@gmail.com>`).
- [x] Private vulnerability reporting channel updated in [SECURITY.md](../SECURITY.md) (`https://github.com/pallattu/sintheto/security/advisories/new`).
- [x] Public GitHub repository enabled (`https://github.com/pallattu/sintheto`) with live demo site (`https://sintheto.pallattu.dev/`).
- [x] Published to npm as public `@pallattu/sintheto` with verified CI channels (`@latest` on `main` and `v*.*.*` tags, optional `@canary` via manual `workflow_dispatch`).
- [ ] Owner records ongoing GA launch bar sign-off after external pilot (`SIN-805`).
