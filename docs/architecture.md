# Sintheto System Architecture and Request Flows

Sintheto executes internal tools and workflows directly from JSON blueprints without generating per-app source code. This document illustrates the runtime system architecture, workflow execution sequence, and blueprint authoring lifecycle using fenced `pallattu-flow` blocks.

## System Architecture

```pallattu-flow
architecture LR
group clients "Clients" {
  browser([Browser UI | Server-Rendered HTML])::client
  studio([Visual Studio | Blueprint Editor])::client
  mcp_client([MCP Client | Agent Tools])::client
}

group runtime "Sintheto Runtime (Node.js 22)" {
  cli_http[HTTP & CLI Host | src/cli.mjs & src/index.mjs]::service
  mcp_srv[MCP Endpoint | src/mcp.mjs]::service
}

group policy "Blueprint & Policy Layer" {
  blueprints[Blueprint Loader | blueprint-files.mjs]::transform
  validator[Schema & Access | definition.mjs & access.mjs]::transform
  audit_log[Audit Trail | audit.mjs]::audit
}

group execution "Execution & Storage" {
  workflows[Workflows & Entities | entities.mjs & receipts.mjs]::service
  connectors[Connectors & Jobs | connectors.mjs & delivery-jobs.mjs]::service
  store[(Durable Record Store | .sintheto/ State & Receipts)]::storage
  packs{{Optional Pallattu Packs | Table, Charts, Deck, Forms}}::extension
}

browser -->|HTTP / HTML| cli_http
studio -->|Edit Blueprint| cli_http
mcp_client -->|JSON-RPC| mcp_srv
mcp_srv --> cli_http
cli_http --> blueprints
cli_http --> validator
validator --> workflows
validator -.->|Log Events| audit_log
workflows -->|Persist Records| store
workflows -->|Dispatch Sync| connectors
workflows -.->|Optional Enhance| packs
```

## Workflow Submission and Approval Sequence

When an operator submits a workflow form (for example, an equipment or expense request), Sintheto validates the payload against the active JSON blueprint, checks role permissions, records an auditable state transition, and issues a durable local receipt.

```pallattu-flow
sequence
actor operator "Operator"
service browser "Browser UI"
service runtime "Sintheto Runtime"
service policy "Schema & Access"
database store ".sintheto Store"
service delivery "Connectors & Jobs"

operator ->>+ browser: Submit workflow form
browser ->>+ runtime: POST /apps/:id/submit
runtime ->>+ policy: Validate schema and role access
alt Valid submission
  policy -->> runtime: Allowed + validated payload
  runtime ->>+ store: Write record, state transition, and receipt
  store -->>- runtime: Receipt persisted
  runtime -) delivery: Queue connector delivery job
  runtime -->>- browser: 303 Redirect to receipt view
  browser -->>- operator: Render updated status and receipt
else Validation or access failure
  policy -->>- runtime: Field errors or 403 denied
  runtime -->> browser: 422 HTML with field error summary
  browser -->> operator: Preserve inputs and highlight errors
end
```

## Blueprint Authoring Lifecycle

Blueprints live in your repository as versioned `.json` files alongside optional state records kept separately on disk.

```pallattu-flow
flow LR
author([Author JSON Blueprint])::source --> validate{sintheto validate}
validate -->|Schema Error| fix[Fix Definition Fields]
fix --> validate
validate -->|Valid| preview[Preview & Visual Studio]
preview -->|Serve Directory| serve[(sintheto serve ./blueprints)]
```
