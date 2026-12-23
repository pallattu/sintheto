# Blueprint compatibility policy

Sintheto treats application blueprints as durable, declarative contracts independent of any single runtime build. This policy defines how blueprint schema versions, deprecations, breaking changes, and continuous compatibility checks are managed.

## Supported blueprint versions

| Schema version | Status | Notes |
| --- | --- | --- |
| `version: 1` | **Supported (stable)** | Current contract defined in [app-v1.schema.json](app-v1.schema.json) and [app-definition-v1.md](app-definition-v1.md). |

Only JSON blueprints matching a supported schema version are loaded by the runtime.

## Backwards compatibility rules within v1

Changes introduced within `version: 1` must be additive:

- New optional top-level properties, block types, and block options may be added without breaking older blueprints.
- Existing required properties, block types, state IDs, and action semantics keep their meaning.
- Both classic single-page blueprints (`blocks` at the root) and multi-page blueprints (`pages`) remain supported.
- Existing record storage keys (`scope`, `app.id`, `collection.id`) are never renamed automatically.

## Breaking changes

A change is considered breaking if it:

- Removes or renames an existing property, block type, or required field.
- Tightens validation so previously valid v1 blueprints are rejected.
- Changes routing, permission enforcement, or calculation semantics for existing definitions in an incompatible way.

Breaking changes require:

1. A new major blueprint version (for example, `version: 2`).
2. A documented migration path and offline dry-run verification tool.
3. Coexistence with `version: 1` during the support window.

## Deprecation notice and support window

- **Deprecation notice**: deprecated features remain functional for at least **two minor runtime releases or 90 days**, whichever is longer.
- **Release notes**: deprecations are announced in `CHANGELOG.md` with the replacement field or capability and the earliest removal version.
- **Support window**: a major blueprint version remains supported for at least **12 months** after its successor becomes generally available, with security and data-integrity fixes backported.

## Continuous compatibility checks in CI

Representative historical v1 blueprints are stored in `test/fixtures/blueprint-compat/` and verified on every test run by [blueprint-compat-policy.test.mjs](../test/blueprint-compat-policy.test.mjs):

- `minimal-v1.json`: classic single-page `blocks: [text, workflow]` app.
- `multi-page-entity-v1.json`: multi-page app with typed entities, references, lists, and a workflow.
- `protected-workflow-v1.json`: protected app with `app.access`, `workflow.access`, and `decisionActions`.

CI validates each fixture against:

1. Top-level structural requirements from [app-v1.schema.json](app-v1.schema.json).
2. Supported capability types reported by `exportCatalog()`.
3. Full runtime validation via `validate()`.
4. Live HTTP rendering via `createAppServer()` (confirming public apps render `200` and protected apps enforce authentication).

See [runtime-versioning.md](runtime-versioning.md) for runtime and capability pin compatibility rules.
