# Shareable Workflow and Capability Packs

Shareable packs bundle validated version 1 JSON blueprints, optional fixture datasets, and optional signed-off capability or connector extensions under a single `pack.json` manifest. Packs live in the repository (`examples/packs/`) or in any directory on disk without adding third-party dependencies or requiring a separate marketplace service.

## Pack kinds

Every `pack.json` manifest declares `manifestVersion: 1` and one of three pack kinds:

- **`workflow-pack`**: One or more declarative blueprints (and optional fixture arrays) using built-in capabilities only. No `.mjs` extension code or host permissions are allowed.
- **`capability-pack`**: An `.mjs` extension module exporting new capabilities and/or connectors (`installPack` contract), with zero blueprints.
- **`hybrid-pack`**: Both an `.mjs` extension module and blueprints that combine built-in capabilities with capabilities provided by the pack.

## Manifest (`pack.json`) contract

```json
{
  "manifestVersion": 1,
  "id": "status-feed-pack",
  "version": "1.0.0",
  "name": "Service Status Feed Pack",
  "summary": "Hybrid pack combining a permissioned status-feed capability and connector with an incident tracking workflow.",
  "kind": "hybrid-pack",
  "runtimeVersion": "0.3.0",
  "tags": ["operations", "status", "connector"],
  "author": "Pallattu",
  "license": "Apache-2.0",
  "capabilities": {
    "provides": ["status-feed"],
    "requires": ["text", "workflow"]
  },
  "permissions": ["status-feed:read"],
  "blueprints": [
    {
      "id": "service-status",
      "title": "Service Status Board",
      "path": "./blueprints/service-status.json"
    }
  ],
  "extension": {
    "module": "./extension.mjs",
    "exportName": "statusFeedPack"
  }
}
```

Path fields (`blueprints[].path`, `blueprints[].fixtures`, `extension.module`) must be relative paths inside the pack directory. Symlinks and `..` traversal outside the pack root are rejected.

## Security and permission model

Sintheto fails closed when loading or installing shareable packs:

- **No silent code execution:** `loadShareablePack`, `discoverPackRegistry`, `installShareablePack`, and the `sintheto packs` CLI commands never import or execute `extension.module` unless `allowExtensions: true` (`--allow-extensions`) is explicitly passed.
- **Explicit permission grants:** Every permission declared in `pack.json` (`permissions`) and every connector permission in the extension must be explicitly granted via `grantPermissions` (`--grant <permission>`).
- **Exact identity match:** The exported extension object's `id` and `version` must match `pack.json`.

## Curated repository packs (`examples/packs/`)

| Pack ID | Kind | Capabilities / Permissions | Summary |
| --- | --- | --- | --- |
| `it-access-approvals` | `workflow-pack` | Built-in capabilities only | Multi-stage system access intake, tier routing (`access-level >= 3`), 48-hour SLA tracking, and systems catalog |
| `vendor-intake-pack` | `workflow-pack` | Built-in capabilities only | Vendor directory with `USD` spend tracking, CSV import/export, archiving, and legal review approvals |
| `status-feed-pack` | `hybrid-pack` | Provides `status-feed`; connector `service-status-feed` (`status-feed:read`) | Live connector-backed service health board paired with an incident workflow |

## CLI usage

List and filter packs (defaults to the repository packs directory):

```sh
npx sintheto packs list
npx sintheto packs list --kind workflow-pack --tag procurement --json
```

Inspect a pack manifest, blueprints, and digest without executing extension code:

```sh
npx sintheto packs inspect it-access-approvals
npx sintheto packs inspect status-feed-pack --allow-extensions --grant status-feed:read
```

Validate a pack directory or pack registry:

```sh
npx sintheto packs validate ./examples/packs --allow-extensions --grant status-feed:read
```

Materialize a pack's blueprints into an apps directory, then serve them (passing `--pack` and `--grant` for hybrid packs):

```sh
npx sintheto packs install it-access-approvals --output ./apps
npx sintheto packs install status-feed-pack --output ./apps --allow-extensions --grant status-feed:read
npx sintheto serve ./apps --pack ./examples/packs/status-feed-pack --grant status-feed:read
```

`--pack <pack-dir>` and `--grant <permission>` also work with `validate`, `catalog`, `bundle`, `split`, `mcp`, `draft`, `author-request`, `author-apply`, and release commands.

## Embedding API

```js
import {
  bundledPacksDir,
  createAppServer,
  createBuiltinRegistry,
  discoverPackRegistry,
  installShareablePack
} from '@pallattu/sintheto';

const registry = createBuiltinRegistry();
const catalog = await discoverPackRegistry(bundledPacksDir, { kind: 'workflow-pack' });

await installShareablePack(bundledPacksDir + '/status-feed-pack', {
  registry,
  allowExtensions: true,
  grantPermissions: ['status-feed:read']
});

const server = createAppServer({
  directory: './apps',
  dataDirectory: './.sintheto',
  registry
});
```

See [pack-registry.mjs](../src/pack-registry.mjs) and [compatibility.md](compatibility.md) for full contract details.
