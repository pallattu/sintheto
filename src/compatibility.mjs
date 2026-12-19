import { readFileSync } from 'node:fs';
import { pallattuFormsVersion, pallattuVersion, supportedPallattuFormsVersions, supportedPallattuVersions } from './packs/pallattu-assets.mjs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const compatibilityMatrix = Object.freeze({
  runtimeVersion: pkg.version,
  blueprintVersion: 1,
  connectorContract: 'v1',
  pallattuDefaultVersion: pallattuVersion,
  supportedPallattuVersions,
  packs: Object.freeze({
    'mock-catalog': Object.freeze({
      id: 'mock-catalog',
      supportedVersions: Object.freeze(['1.0.0']),
      capabilities: Object.freeze(['connector-table']),
      connectors: Object.freeze({ 'demo-catalog': Object.freeze(['list']) }),
      permissions: Object.freeze(['fixtures:read']),
      configuration: 'Install with registry.installPack(mockCatalogPack, ["fixtures:read"]) or installCatalogRehearsal(registry).',
      dataAccess: 'Read-only fixture rows declared by pack code; zero network calls or secret exposure.',
      upgradeBehavior: 'Additive connector operations and optional inputs stay compatible across 1.x.',
      fallback: 'Renders an accessible status notice ("Catalog data is unavailable. Refresh to try again.") when unavailable.'
    }),
    '@pallattu/table': Object.freeze({
      id: '@pallattu/table',
      supportedVersions: supportedPallattuVersions,
      capabilities: Object.freeze(['table']),
      connectors: Object.freeze({}),
      permissions: Object.freeze([]),
      configuration: 'Install a supported @pallattu/table version (0.4.0 through 1.6.0) and call registerPallattuTable(registry) on host startup.',
      dataAccess: 'Receives only projected workflow keys (id, text, state) with editing and export disabled.',
      upgradeBehavior: '0.4.0 through 1.6.0 preserves PallattuTable(mount, config) while requiring verified exact dependency manifests.',
      fallback: 'Server-rendered HTML table inside [data-table-fallback] stays interactive without enhancement scripts.'
    }),
    '@pallattu/charts': Object.freeze({
      id: '@pallattu/charts',
      supportedVersions: supportedPallattuVersions,
      capabilities: Object.freeze(['chart']),
      connectors: Object.freeze({}),
      permissions: Object.freeze([]),
      configuration: 'Install a supported @pallattu/charts version (0.4.0 through 1.6.0) and call registerPallattuChart(registry) on host startup.',
      dataAccess: 'Receives only aggregated workflow counts ({ state, count }); raw records are never serialized.',
      upgradeBehavior: '0.4.0 through 1.6.0 preserves PallattuChart(mount, config) and bar/line/pie chart kinds.',
      fallback: 'Accessible HTML counts table (countsTable) renders state totals even when client scripts fail or are absent.'
    }),
    '@pallattu/deck': Object.freeze({
      id: '@pallattu/deck',
      supportedVersions: supportedPallattuVersions,
      capabilities: Object.freeze(['dashboard']),
      connectors: Object.freeze({}),
      permissions: Object.freeze([]),
      configuration: 'Install matching versions of @pallattu/deck and sibling @pallattu/{data,layout,charts,table} packages and call registerPallattuDeck(registry).',
      dataAccess: 'Receives aggregated workflow count datasets in locked view-only mode (showToolbar: false, allowEdit/Export/Share: false).',
      upgradeBehavior: 'Requires identical exact version across @pallattu/deck and all four sibling @pallattu/* packages.',
      fallback: 'Server-rendered HTML counts tables below [data-deck-mount] remain visible when deck enhancement is inactive.'
    }),
    '@pallattu/forms': Object.freeze({
      id: '@pallattu/forms',
      supportedVersions: supportedPallattuFormsVersions,
      capabilities: Object.freeze(['pallattu-form']),
      connectors: Object.freeze({}),
      permissions: Object.freeze([]),
      configuration: `Install @pallattu/forms (${pallattuFormsVersion}) and call registerPallattuForms(registry) on host startup.`,
      dataAccess: 'Receives only declared entity field metadata and non-archived reference labels; submits through standard POST actions with server validation.',
      upgradeBehavior: 'Enhances [data-form-mount] with PallattuForm while preserving fallback HTML form inside [data-form-fallback].',
      fallback: 'Server-rendered HTML form inside [data-form-fallback] stays usable when client enhancement is inactive.'
    }),
    '@pallattu/schedule': Object.freeze({
      id: '@pallattu/schedule',
      supportedVersions: supportedPallattuVersions,
      capabilities: Object.freeze(['schedule-view']),
      connectors: Object.freeze({}),
      permissions: Object.freeze([]),
      configuration: 'Install @pallattu/schedule (1.5.0 or 1.6.0) and call registerPallattuSchedule(registry) on host startup.',
      dataAccess: 'Receives only projected dated entity fields (title, timestamps, resource label) declared on schedule-view.',
      upgradeBehavior: 'Enhances [data-schedule-mount] with PallattuSchedule while preserving SSR lanes inside [data-schedule-fallback].',
      fallback: 'Server-rendered HTML resource lanes inside [data-schedule-fallback] remain visible without client enhancement.'
    }),
    '@pallattu/query': Object.freeze({
      id: '@pallattu/query',
      supportedVersions: supportedPallattuVersions,
      capabilities: Object.freeze(['query-builder']),
      connectors: Object.freeze({}),
      permissions: Object.freeze([]),
      configuration: 'Install @pallattu/query (1.5.0 or 1.6.0) and call registerPallattuQuery(registry) on host startup.',
      dataAccess: 'Evaluates client-side rules strictly against the declared source columns serialized into the block.',
      upgradeBehavior: 'Enhances [data-query-mount] with PallattuQuery and live client result filtering.',
      fallback: 'Server-rendered results table below [data-query-mount] stays readable when client scripts are absent.'
    }),
    '@pallattu/ingest': Object.freeze({
      id: '@pallattu/ingest',
      supportedVersions: supportedPallattuVersions,
      capabilities: Object.freeze(['data-ingest']),
      connectors: Object.freeze({}),
      permissions: Object.freeze([]),
      configuration: 'Install @pallattu/ingest (1.5.0 or 1.6.0) and call registerPallattuIngest(registry) on host startup.',
      dataAccess: 'Parses and validates CSV/XLSX rows client-side against declared entity field metadata.',
      upgradeBehavior: 'Enhances [data-ingest-mount] with PallattuIngest schema mapping wizard and sample CSV loader.',
      fallback: 'Declared schema badges and sample CSV disclosure inside [data-ingest-fallback] remain usable without scripts.'
    }),
    '@pallattu/ui': Object.freeze({
      id: '@pallattu/ui',
      supportedVersions: Object.freeze(['1.6.0']),
      capabilities: Object.freeze(['kanban-board', 'calendar-view', 'timeline-view', 'tabs-panel', 'accordion-panel', 'stepper-panel', 'tree-view', 'command-palette', 'dialog-panel', 'action-menu', 'split-pane', 'entity-form', 'form', 'workflow-intake', 'workflow']),
      connectors: Object.freeze({}),
      permissions: Object.freeze([]),
      configuration: 'Install @pallattu/ui (1.6.0) and call registerPallattuUi(registry) or enablePallattuShowcasePacks(registry).',
      dataAccess: 'Receives projected block content and form choices while inheriting app brand palette tokens via --pd-* CSS custom properties.',
      upgradeBehavior: 'Progressively enhances Kanban, calendar, timeline, navigation, disclosure, overlay, date/combobox form inputs, and workflow toast blocks with all 14 interactive controllers.',
      fallback: 'Zero-dependency server-rendered HTML fallbacks inside [data-*-fallback], native <input type="date">/<select>, and #workflow-action-confirmation stay interactive without scripts.'
    })
  })
});

function fallbackForPack(id) {
  return compatibilityMatrix.packs[id]?.fallback ??
    'Disable blocks requiring this pack, install an exact supported version, or render a built-in fallback block.';
}

export function diagnoseCompatibility({ registry, requirements = {} } = {}) {
  if (!registry || typeof registry.catalogEntries !== 'function' || typeof registry.catalogConnectors !== 'function') {
    throw new TypeError('diagnoseCompatibility requires a capability registry instance.');
  }

  const installedPacks = typeof registry.installedPacks === 'function' ? registry.installedPacks() : [];
  const capabilities = registry.catalogEntries();
  const connectors = registry.catalogConnectors();

  const packVersions = new Map(installedPacks.map(pack => [pack.id, pack.version]));
  const capabilityMap = new Map(capabilities.map(entry => [entry.type, entry]));
  for (const entry of capabilities) {
    const provider = entry.metadata?.provider;
    const version = entry.metadata?.version;
    if (provider && version && !packVersions.has(provider)) {
      packVersions.set(provider, version);
    }
  }
  const connectorMap = new Map(connectors.map(entry => [entry.name, entry]));

  const issues = [];

  for (const req of requirements.packs ?? []) {
    const actualVersion = packVersions.get(req.id) ?? null;
    const spec = compatibilityMatrix.packs[req.id];
    if (!actualVersion) {
      issues.push({
        code: 'missing-pack',
        target: req.id,
        expectedVersion: req.version ?? spec?.supportedVersions.join(' | ') ?? null,
        actualVersion: null,
        message: 'Pack "' + req.id + '" is not installed on this host.',
        fallback: fallbackForPack(req.id)
      });
      continue;
    }
    const supported = spec ? spec.supportedVersions.includes(actualVersion) : true;
    const matchesRequested = req.version ? actualVersion === req.version : true;
    if (!supported || !matchesRequested) {
      issues.push({
        code: 'version-mismatch',
        target: req.id,
        expectedVersion: req.version ?? spec.supportedVersions.join(' | '),
        actualVersion,
        message: 'Pack "' + req.id + '" is at version ' + actualVersion + ', expected ' + (req.version ?? spec.supportedVersions.join(' or ')) + '.',
        fallback: fallbackForPack(req.id)
      });
    }
  }

  for (const req of requirements.capabilities ?? []) {
    const cap = capabilityMap.get(req.type);
    if (!cap) {
      issues.push({
        code: 'missing-capability',
        target: req.type,
        expectedVersion: req.version ?? null,
        actualVersion: null,
        message: 'Capability "' + req.type + '" is not registered on this host.',
        fallback: 'Install the pack providing "' + req.type + '" or replace the block with a built-in table/text block.'
      });
      continue;
    }
    const actualVersion = cap.metadata?.version ?? null;
    if (req.version && actualVersion !== req.version) {
      issues.push({
        code: 'version-mismatch',
        target: req.type,
        expectedVersion: req.version,
        actualVersion,
        message: 'Capability "' + req.type + '" is registered at version ' + (actualVersion ?? 'unversioned') + ', expected ' + req.version + '.',
        fallback: fallbackForPack(cap.metadata?.provider ?? '')
      });
    }
  }

  for (const req of requirements.connectors ?? []) {
    const conn = connectorMap.get(req.name);
    if (!conn) {
      issues.push({
        code: 'missing-connector',
        target: req.name,
        expectedVersion: null,
        actualVersion: null,
        message: 'Connector "' + req.name + '" is not installed or granted for this host/app.',
        fallback: 'Grant "' + req.name + '" on host startup or render cached local entities with a stale-data notice.'
      });
      continue;
    }
    for (const opId of req.operations ?? []) {
      if (!Object.hasOwn(conn.operations, opId)) {
        issues.push({
          code: 'missing-operation',
          target: req.name + '.' + opId,
          expectedVersion: null,
          actualVersion: null,
          message: 'Connector operation "' + req.name + '.' + opId + '" is unavailable on this host.',
          fallback: 'Upgrade the "' + req.name + '" pack or verify tenant connectorGrants include "' + req.name + '.' + opId + '".'
        });
      }
    }
  }

  return Object.freeze({
    ok: issues.length === 0,
    runtimeVersion: compatibilityMatrix.runtimeVersion,
    installed: Object.freeze({
      packs: [...packVersions.entries()].map(([id, version]) => ({ id, version })),
      capabilities: capabilities.map(entry => ({
        type: entry.type,
        provider: entry.metadata?.provider ?? 'builtin',
        version: entry.metadata?.version ?? compatibilityMatrix.runtimeVersion
      })),
      connectors: connectors.map(entry => ({
        name: entry.name,
        operations: Object.keys(entry.operations)
      }))
    }),
    issues: Object.freeze(issues)
  });
}
