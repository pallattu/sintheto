---
name: sintheto-author
description: Author, edit, validate, diff, rehearse, and preview declarative Sintheto v1 JSON app blueprints locally without writing per-app source code.
---

# Author Sintheto Apps Locally

Sintheto runs applications directly from declarative JSON blueprints. Do not generate JavaScript, HTML, or CSS per app. Compose only capabilities installed in the target runtime.

## Where apps live

- Single-file blueprint: `apps/<app-id>.json`
- Modular folder-per-app blueprint: `apps/<app-id>/app.json` (with optional `$ref` fragments for pages, entities, or translations)
- Convert between layouts anytime:
  - `npx sintheto split apps/<app-id>.json --output apps/<app-id>`
  - `npx sintheto bundle apps/<app-id> --output apps/<app-id>.json`

Never put `"$schema"` inside an app blueprint JSON file. The runtime validator strictly rejects unknown top-level keys. Wire schema autocomplete externally in `.vscode/settings.json` instead.

## Standard authoring loop

Always pass the same optional pack flags (`--mock-catalog`, `--pallattu-table`, `--pallattu-charts`, `--pallattu-deck`, `--pallattu-forms`, `--pallattu-schedule`, `--pallattu-query`, `--pallattu-ingest`, `--pallattu-ui`, `--pack <dir> --grant <perm>`) across catalog, validate, diff, rehearse, and serve.

1. **Discover available capabilities and starters** (do not guess block types or field names):
   ```sh
   npx sintheto catalog --compact
   npx sintheto starters list --json
   ```
   Use full `npx sintheto catalog` only when you need detailed nested JSON Schema constraints for a specific block.

2. **Start from a starter or write minimal v1 JSON**:
   ```sh
   npx sintheto starters copy purchase-approvals --output ./apps/spend.json --id spend --title "Spend Approvals"
   ```
   Add `--modular` to scaffold a folder-per-app layout under `./apps/spend/`. Add `--fixtures` to `npx sintheto starters show <id> --fixtures --preset sample` if you want to inspect sample data shapes.

   A minimal single-page app looks like:
   ```json
   {
     "version": 1,
     "id": "hello",
     "title": "Hello Sintheto",
     "blocks": [
       {
         "type": "text",
         "heading": "Welcome",
         "body": "Edit this JSON blueprint to build your app."
       }
     ]
   }
   ```

3. **Validate in a loop until `ok` is `true`**:
   ```sh
   npx sintheto validate ./apps --json
   ```
   You can also validate a single file (`./apps/spend.json`) or a single modular folder (`./apps/spend`).
   Read each item in `errors`: inspect `source`, `path`, `code`, `message`, and any `repair` hint. Fix every error and re-run until exit code is `0`.

4. **Check compatibility and rehearse rules when editing an existing app**:
   ```sh
   npx sintheto diff ./before.json ./apps/spend.json --json
   npx sintheto rehearse ./apps/spend.json --base ./before.json --json
   ```
   If `migrationRequired` is `true`, stop and keep existing entity, field, route, action, and workflow state IDs stable, or plan an explicit offline migration. Use `--cases ./cases.json` on `rehearse` to test explicit numeric intake thresholds (`[{ "workflow", "field", "amount", "expected" }]`).

5. **Preview or serve locally**:
   ```sh
   npx sintheto preview ./apps/spend.json
   npx sintheto serve ./apps
   ```
   `preview` runs isolated in-memory storage on `127.0.0.1` so live records are untouched.

## Core v1 contract and limits

- **Top-level keys**: `version` (`1`), `id`, `title`, either `blocks` or `pages` (not both), optional `entities`, `translations`, `presentation`, `access`, `timeZone`.
- **Presentations**: `workspace`, `editorial`, `portal`, `board`, `console`, `command`.
- **Identifiers**: lowercase slugs matching `^[a-z][a-z0-9-]{0,47}$`.
- **Pages**: when using `pages`, include a page with `"id": "home"`. The `home` page cannot set `recordSource`. Action blocks (such as `workflow`, `form`, `entity-form`) must live on regular pages, not `recordSource` detail pages.
- **Limits**: 128 KiB core structure JSON, 128 KiB per locale, 512 KiB total translations, 500 blocks per app, 100 items per list.
- **Data safety**: use only fictional sample data and identities. Never add secrets, tokens, or credentials to blueprints.

## Optional MCP workflow

If the `sintheto` MCP server is connected in your editor or client, prefer its guarded tools for interactive editing without shell access:

- `sintheto_get_catalog` / `sintheto_list_starters` / `sintheto_get_starter`
- `sintheto_get_workspace_app` / `sintheto_get_blueprint_slice`
- `sintheto_validate_blueprint` / `sintheto_diff_blueprint`
- `sintheto_update_blueprint_slice` / `sintheto_save_blueprint` (requires reviewed `expectedFingerprint`)
- `sintheto_rehearse_workflow` / `sintheto_preview_blueprint`

Do not invent capabilities that are not listed in the active catalog, and never bypass migration guards or fingerprint checks.
