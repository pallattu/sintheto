#!/usr/bin/env node
import { timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { backupStorage, migrateStorage, restoreStorage, MigrationVerificationError } from './storage-snapshot.mjs';
import { createAppServer } from './server.mjs';
import { createLocalAudit, createProductionAudit } from './audit.mjs';
import { acceptAuthoringResponse, authorBlueprint, createAuthoringRequest } from './authoring.mjs';
import { bundleBlueprint, loadBlueprintSource, splitBlueprint } from './blueprint-files.mjs';
import { createStudioServer, mountShowcaseStudio } from './studio.mjs';
import { isShippedStarterFile, loadStarter, showcaseStarters } from './starter-templates.mjs';
import { loadSampleBlueprints } from './sample-blueprints.mjs';
import flagshipThemes from '../examples/flagship-themes.json' with { type: 'json' };
import { createDraftPreviewServer, createMemoryStorage } from './preview.mjs';
import { targetCatalogByteLimit } from './preview-target.mjs';
import { exportCatalog, exportCompactCatalog } from './catalog.mjs';
import { runDiffCommand, runRehearseCommand, runStartersCommand, runValidateCommand } from './agent-cli.mjs';
import { runInitCommand } from './init-cli.mjs';
import { createConnectionStore } from './connections.mjs';
import { createDeliveryQueue } from './delivery-jobs.mjs';
import { createOperatorDeliveryController } from './delivery-operator.mjs';
import { loadApps, validate } from './definition.mjs';
import { fingerprint } from './fingerprint.mjs';
import { createIncidentMonitor } from './observability.mjs';
import { createOperatorDashboardHandler } from './operator-dashboard.mjs';
import { createFileStorage } from './storage.mjs';
import { createSqliteStorage } from './storage-sqlite.mjs';
import { approveRelease, checkRelease, checkRuntimeUpgrade, publishRelease, releaseDefinitions, releaseStatus, rollbackRelease, stageRelease, ReleaseDataError } from './releases.mjs';
import { rehearseUpgrade } from './upgrade-rehearsal.mjs';
import { createBuiltinRegistry } from './capabilities/builtins.mjs';
import { mockCatalogPack } from './packs/mock-catalog.mjs';
import { registerPallattuDeck } from './capabilities/pallattu-deck.mjs';
import { registerPallattuChart } from './capabilities/pallattu-chart.mjs';
import { registerPallattuForms } from './capabilities/pallattu-forms.mjs';
import { registerPallattuTable } from './capabilities/pallattu-table.mjs';
import { enablePallattuShowcasePacks, registerPallattuIngest, registerPallattuQuery, registerPallattuSchedule, registerPallattuUi } from './packs/pallattu-enhancements.mjs';
import { serveMcpStdio } from './mcp.mjs';
import { installCliPacks, runPacksCommand } from './pack-cli.mjs';

const packFlags = [
  'mock-catalog', 'pallattu-table', 'pallattu-charts', 'pallattu-deck',
  'pallattu-forms', 'pallattu-schedule', 'pallattu-query', 'pallattu-ingest',
  'pallattu-ui', 'pack', 'grant'
];

async function configureCliRegistry(registry, values) {
  if (values['mock-catalog']) registry.installPack(mockCatalogPack, ['fixtures:read']);
  const assets = new Map([
    ...(values['pallattu-table'] ? registerPallattuTable(registry) : []),
    ...(values['pallattu-charts'] ? registerPallattuChart(registry) : []),
    ...(values['pallattu-deck'] ? registerPallattuDeck(registry) : []),
    ...(values['pallattu-forms'] ? registerPallattuForms(registry) : []),
    ...(values['pallattu-schedule'] ? registerPallattuSchedule(registry) : []),
    ...(values['pallattu-query'] ? registerPallattuQuery(registry) : []),
    ...(values['pallattu-ingest'] ? registerPallattuIngest(registry) : []),
    ...(values['pallattu-ui'] ? registerPallattuUi(registry) : [])
  ]);
  await installCliPacks(registry, values.pack ?? [], values.grant ?? []);
  return assets;
}

const usage = 'Usage: sintheto serve [apps-directory] [--port 3000] [--data-dir ./.sintheto | --sqlite <file>] [--theme midnight | --theme-file theme.json] [--operator-dashboard [--operator-token <tok>] [--queue-dir <dir>] [--audit-dir <dir>] [--connections-dir <dir>] [--connections-key <key>]]\n       sintheto serve --release-dir <directory> [--data-dir ./.sintheto | --sqlite <file>] [--strict-pin]\n       sintheto init [directory] [--starter <id>] [--id <slug>] [--title <title>] [--ai skill|mcp|all|none] [--modular] [--overwrite] [--json] [pack flags]\n       sintheto check-release <draft-directory> --release-dir <directory> --data-dir <directory>\n       sintheto check-upgrade --release-dir <directory> [--data-dir <directory>] [--strict-pin]\n       sintheto rehearse-upgrade <candidate-drafts-dir> --release-dir <directory> --data-dir <directory> [--queue-dir <dir>] [--audit-dir <dir>] [--packs-dir <dir>] [--plan <plan.json>] [--simulate-interrupt]\n       sintheto publish <draft-directory> --release-dir <directory>\n       sintheto stage <draft-directory> --release-dir <directory>\n       sintheto stage-rollback <release-id> --release-dir <directory> [--strict-pin]\n       sintheto approve <review-id> --release-dir <directory> [--strict-pin]\n       sintheto releases --release-dir <directory>\n       sintheto rollback <release-id> --release-dir <directory> [--strict-pin]\n       sintheto validate [apps-directory-or-file] [--json] [pack flags]\n       sintheto diff <before> <after> [--json] [pack flags]\n       sintheto rehearse <blueprint> (--base <previous> | --cases <cases.json>) [--json] [pack flags]\n       sintheto starters list [--json] [pack flags]\n       sintheto starters show <starter-id> [--fixtures] [--preset sample|blank] [pack flags]\n       sintheto starters copy <starter-id> --output <path> [--id <slug>] [--title <title>] [--modular] [--overwrite] [--json] [pack flags]\n       sintheto bundle <app-dir-or-file> [--output <blueprint.json>] [pack flags]\n       sintheto split <blueprint.json> --output <target-app-dir> [--overwrite] [pack flags]\n       sintheto catalog [--compact] [pack flags]\n       sintheto packs list [packs-dir] [--kind <kind>] [--tag <tag>] [--query <text>] [--json]\n       sintheto packs inspect <pack-dir-or-id> [--packs-dir <dir>] [--allow-extensions] [--grant <perm>]\n       sintheto packs validate [dir] [--allow-extensions] [--grant <perm>] [--json]\n       sintheto packs install <pack-dir-or-id> --output <apps-dir> [--packs-dir <dir>] [--overwrite] [--allow-extensions] [--grant <perm>]\n       sintheto packs pin-install <pack-dir-or-id> --lock-dir <dir> [--grant <perm>]\n       sintheto packs pinned --lock-dir <dir> [--json]\n       sintheto packs upgrade <pack-dir-or-id> --lock-dir <dir> [--approve-permissions]\n       sintheto packs rollback <pack-id> --lock-dir <dir> [--to-version <ver>]\n       sintheto mcp [--apps-dir <directory>] [pack flags]\n       sintheto preview <draft.json> [--base existing.json] [--port 3001]\n       sintheto studio [--port 3002] [--draft-dir ./drafts] [--release-dir <directory> [--data-dir <directory>]]\n       sintheto showcase [--port 3000] [--draft-dir ./drafts]\n       Add --target-catalog <file> [--target-roles <file>] to preview, studio, or showcase for a release target check.\n       Add --rehearse-integrations to preview, studio, or showcase for fictional demo-catalog cases.\n       sintheto draft <goal> [--base existing.json]\n       sintheto author-request <goal> [--base existing.json]\n       sintheto author-apply <response.json> [--base existing.json]\n       Add --pack <pack-dir> [--grant <permission>] to load shareable packs explicitly.\n       Add --pallattu-table to enable the optional Pallattu table pack.\n       Add --mock-catalog to enable the local mock connector.\n       Add --pallattu-charts to enable the optional chart pack.\n       Add --pallattu-deck to enable the optional view-only dashboard pack.\n       Add --pallattu-forms to enable the optional client-enhanced form pack.\n       Add --pallattu-schedule to enable the optional schedule timeline enhancement.\n       Add --pallattu-query to enable the optional visual query builder enhancement.\n       Add --pallattu-ingest to enable the optional CSV/XLSX import enhancement.\n       Add --pallattu-ui to enable the optional @pallattu/ui Kanban, calendar, and timeline enhancement.\n       sintheto backup <snapshot.json> [--data-dir ./.sintheto]\n       sintheto restore <snapshot.json> --data-dir <new-directory>\n       sintheto migrate <snapshot.json> --plan <plan.json> [--target-apps <directory>] (--dry-run | --output <new-snapshot.json> [--expect-digest <digest>])';

function matchesToken(supplied, expected) {
  if (typeof supplied !== 'string' || typeof expected !== 'string' || !expected.length) return false;
  const a = Buffer.from(supplied, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

async function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { 'dry-run': { type: 'boolean' }, 'target-apps': { type: 'string' }, 'expect-digest': { type: 'string' }, base: { type: 'string' }, theme: { type: 'string' }, 'theme-file': { type: 'string' }, plan: { type: 'string' }, output: { type: 'string' }, port: { type: 'string' }, 'data-dir': { type: 'string' }, 'draft-dir': { type: 'string' }, 'apps-dir': { type: 'string' }, 'target-catalog': { type: 'string' }, 'target-roles': { type: 'string' }, 'rehearse-integrations': { type: 'boolean' }, 'release-dir': { type: 'string' }, 'strict-pin': { type: 'boolean' }, overwrite: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, 'pallattu-table': { type: 'boolean' }, 'pallattu-charts': { type: 'boolean' }, 'pallattu-deck': { type: 'boolean' }, 'pallattu-forms': { type: 'boolean' }, 'pallattu-schedule': { type: 'boolean' }, 'pallattu-query': { type: 'boolean' }, 'pallattu-ingest': { type: 'boolean' }, 'pallattu-ui': { type: 'boolean' }, 'mock-catalog': { type: 'boolean' }, pack: { type: 'string', multiple: true }, grant: { type: 'string', multiple: true }, 'packs-dir': { type: 'string' }, 'allow-extensions': { type: 'boolean' }, kind: { type: 'string' }, tag: { type: 'string' }, query: { type: 'string' }, json: { type: 'boolean' }, compact: { type: 'boolean' }, starter: { type: 'string' }, ai: { type: 'string' }, id: { type: 'string' }, title: { type: 'string' }, modular: { type: 'boolean' }, fixtures: { type: 'boolean' }, preset: { type: 'string' }, cases: { type: 'string' }, sqlite: { type: 'string' }, 'operator-dashboard': { type: 'boolean' }, 'operator-token': { type: 'string' }, 'queue-dir': { type: 'string' }, 'audit-dir': { type: 'string' }, 'connections-dir': { type: 'string' }, 'connections-key': { type: 'string' }, 'lock-dir': { type: 'string' }, 'approve-permissions': { type: 'boolean' }, 'to-version': { type: 'string' }, 'simulate-interrupt': { type: 'boolean' } }
  });
  if (values.help) { console.log(usage); return; }
  const [command, input] = positionals;
  if (command === 'packs') {
    await runPacksCommand(positionals, values, usage);
    return;
  }
  if (['packs-dir', 'allow-extensions', 'kind', 'tag', 'query', 'lock-dir', 'approve-permissions', 'to-version'].some(key => values[key] !== undefined && !(command === 'rehearse-upgrade' && key === 'packs-dir'))) {
    throw new Error(usage);
  }
  if (values.json !== undefined && !['init', 'starters', 'validate', 'diff', 'rehearse'].includes(command)) {
    throw new Error(usage);
  }
  if (values.compact !== undefined && command !== 'catalog') throw new Error(usage);
  if ((values.starter !== undefined || values.ai !== undefined) && command !== 'init') throw new Error(usage);
  if (['id', 'title', 'modular'].some(key => values[key] !== undefined) && !['init', 'starters'].includes(command)) throw new Error(usage);
  if ((values.fixtures !== undefined || values.preset !== undefined) && command !== 'starters') throw new Error(usage);
  if (values.cases !== undefined && command !== 'rehearse') throw new Error(usage);
  if (values['simulate-interrupt'] !== undefined && command !== 'rehearse-upgrade') throw new Error(usage);
  if (['sqlite', 'operator-dashboard', 'operator-token', 'connections-dir', 'connections-key'].some(key => values[key] !== undefined) && command !== 'serve') {
    throw new Error(usage);
  }
  if (['queue-dir', 'audit-dir'].some(key => values[key] !== undefined) && !['serve', 'rehearse-upgrade'].includes(command)) {
    throw new Error(usage);
  }
  if (command !== 'migrate' && ['dry-run', 'target-apps', 'expect-digest'].some(key => values[key] !== undefined)) throw new Error(usage);
  if (values.overwrite !== undefined && !['split', 'init', 'starters'].includes(command)) throw new Error(usage);
  if (values['strict-pin'] !== undefined && !['serve', 'check-upgrade', 'rollback', 'stage-rollback', 'approve'].includes(command)) throw new Error(usage);
  if (values['draft-dir'] !== undefined && (!['studio', 'showcase'].includes(command) || !values['draft-dir'].trim())) throw new Error(usage);
  if (values['apps-dir'] !== undefined && (command !== 'mcp' || !values['apps-dir'].trim())) throw new Error(usage);
  const draftDirectory = values['draft-dir'] === undefined ? undefined : resolve(values['draft-dir']);
  const authoring = ['draft', 'author-request', 'author-apply'].includes(command);
  const preview = command === 'preview';
  const releaseCommand = ['publish', 'releases', 'rollback', 'stage', 'stage-rollback', 'approve', 'check-release', 'check-upgrade'].includes(command);
  const releaseDir = values['release-dir'] === undefined ? undefined : resolve(values['release-dir']);
  if (releaseCommand) {
    const strictPinCommands = ['check-upgrade', 'rollback', 'stage-rollback', 'approve'];
    const allowed = [
      'release-dir',
      ...(command === 'releases' ? [] : ['data-dir', 'mock-catalog', 'pallattu-table', 'pallattu-charts', 'pallattu-deck', 'pallattu-forms', 'pack', 'grant']),
      ...(strictPinCommands.includes(command) ? ['strict-pin'] : [])
    ];
    const expectedPositionals = command === 'releases' || command === 'check-upgrade' ? 1 : 2;
    if (!releaseDir || positionals.length !== expectedPositionals ||
      Object.keys(values).some(key => !allowed.includes(key))) throw new Error(usage);
    if (command === 'releases') {
      console.log(JSON.stringify(await releaseStatus(releaseDir), null, 2));
      return;
    }
  } else if (command === 'rehearse-upgrade') {
    const allowed = ['release-dir', 'data-dir', 'queue-dir', 'audit-dir', 'packs-dir', 'plan', 'simulate-interrupt', 'mock-catalog', 'pallattu-table', 'pallattu-charts', 'pallattu-deck', 'pallattu-forms', 'pack', 'grant'];
    if (!releaseDir || !values['data-dir'] || !input || positionals.length !== 2 ||
      Object.keys(values).some(key => !allowed.includes(key))) throw new Error(usage);
    const registry = createBuiltinRegistry();
    if (values['mock-catalog']) registry.installPack(mockCatalogPack, ['fixtures:read']);
    if (values['pallattu-table']) registerPallattuTable(registry);
    if (values['pallattu-charts']) registerPallattuChart(registry);
    if (values['pallattu-deck']) registerPallattuDeck(registry);
    if (values['pallattu-forms']) registerPallattuForms(registry);
    await installCliPacks(registry, values.pack ?? [], values.grant ?? []);
    const migrationPlan = values.plan ? JSON.parse(await readFile(resolve(values.plan), 'utf8')) : null;
    const report = await rehearseUpgrade({
      currentReleaseDir: releaseDir,
      candidateDraftsDir: resolve(input),
      dataDir: resolve(values['data-dir']),
      queueDir: values['queue-dir'] ? resolve(values['queue-dir']) : null,
      auditDir: values['audit-dir'] ? resolve(values['audit-dir']) : null,
      packsDir: values['packs-dir'] ? resolve(values['packs-dir']) : null,
      registry,
      migrationPlan,
      simulateInterrupt: Boolean(values['simulate-interrupt'])
    });
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
    return;
  } else if (releaseDir && (command !== 'serve' || input !== undefined)) throw new Error(usage);
  if (values['strict-pin'] && command === 'serve' && !releaseDir) throw new Error(usage);
  if ((!authoring && !preview && command !== 'rehearse' && values.base !== undefined) ||
    (authoring && (!input || values.port !== undefined || values['data-dir'] !== undefined))) throw new Error(usage);
  const [preset, themeFile] = [values.theme, values['theme-file']];
  if ((preset !== undefined || themeFile !== undefined) &&
    (command !== 'serve' || (preset !== undefined && themeFile !== undefined))) throw new Error(usage);
  const parsePort = (fallback) => {
    const value = values.port ?? fallback;
    if (!/^\d+$/.test(value) || Number(value) > 65535) throw new Error('Choose a port from 0 to 65535.');
    return Number(value);
  };
  const readInput = async (file, max = 132 * 1024) => {
    const path = resolve(file);
    const info = await stat(path);
    if (!info.isFile() || info.size > max) throw new Error('Input must be a JSON file no larger than ' + Math.round(max / 1024) + ' KiB.');
    const raw = await readFile(path);
    if (raw.length > max) throw new Error('Input exceeded the supported file size.');
    return raw.toString('utf8');
  };
  const targetFlags = ['target-catalog', 'target-roles', 'rehearse-integrations'];
  const rehearseIntegrations = values['rehearse-integrations'];
  if ((targetFlags.some(flag => values[flag] !== undefined) && !['preview', 'studio', 'showcase'].includes(command)) ||
      (values['target-roles'] !== undefined && values['target-catalog'] === undefined)) throw new Error(usage);
  const target = values['target-catalog'] === undefined ? undefined : {
    catalog: JSON.parse(await readInput(values['target-catalog'], targetCatalogByteLimit)),
    roles: values['target-roles'] === undefined ? undefined : JSON.parse(await readInput(values['target-roles'], 8 * 1024))
  };
  if (command === 'showcase') {
    if (input !== undefined || positionals.length !== 1 || Object.keys(values).some(key => !['port', 'draft-dir', ...targetFlags].includes(key))) throw new Error(usage);
    const storage = createMemoryStorage();
    const registry = createBuiltinRegistry();
    const assets = enablePallattuShowcasePacks(registry);
    const apps = new Map();
    for (const key of showcaseStarters.values()) {
      const { definition, fixtures } = await loadStarter(key);
      const app = validate(definition, registry);
      apps.set(app.id, app);
      for (const { scope, collection, rows } of fixtures) storage.save(scope, app.id, collection, rows);
    }
    const server = createAppServer({ registry, assets, storage, appThemes: flagshipThemes, getDefinitions: () => ({ apps, errors: [] }),
      mountStudio: server => mountShowcaseStudio(server, draftDirectory, target, rehearseIntegrations),
      sharedBlueprints: [...apps.values()] });
    server.once('error', error => { console.error('Sintheto:', error.message); process.exitCode = 1; });
    server.listen(parsePort('3000'), '127.0.0.1', () => {
      console.log('Sintheto showcase: http://127.0.0.1:' + server.address().port + '/');
    });
    return;
  }
  if (command === 'studio') {
    if (input !== undefined || positionals.length !== 1 || Object.keys(values).some(key => !['port', 'draft-dir', 'release-dir', 'data-dir', ...targetFlags].includes(key))) throw new Error(usage);
    const dataDirectory = values['data-dir'] === undefined ? undefined : resolve(values['data-dir']);
    const server = createStudioServer({ draftDirectory, target, rehearseIntegrations, releaseDirectory: releaseDir, dataDirectory });
    server.once('error', error => { console.error('Sintheto:', error.message); process.exitCode = 1; });
    server.listen(parsePort('3002'), '127.0.0.1', () => {
      console.log('Sintheto Studio: http://127.0.0.1:' + server.address().port + '/__sintheto/studio');
    });
    return;
  }
  if (command === 'init') {
    const allowed = ['starter', 'id', 'title', 'ai', 'modular', 'overwrite', 'json', ...packFlags];
    if (Object.keys(values).some(key => !allowed.includes(key))) throw new Error(usage);
    const registry = createBuiltinRegistry();
    await configureCliRegistry(registry, values);
    await runInitCommand(positionals, values, usage, registry);
    return;
  }
  if (command === 'starters') {
    const registry = createBuiltinRegistry();
    await configureCliRegistry(registry, values);
    await runStartersCommand(positionals, values, usage, registry);
    return;
  }
  if (command === 'diff') {
    const allowed = ['json', ...packFlags];
    if (positionals.length !== 3 || Object.keys(values).some(key => !allowed.includes(key))) throw new Error(usage);
    const registry = createBuiltinRegistry();
    await configureCliRegistry(registry, values);
    await runDiffCommand({ beforePath: positionals[1], afterPath: positionals[2], registry, json: Boolean(values.json) });
    return;
  }
  if (command === 'rehearse') {
    const allowed = ['base', 'cases', 'json', ...packFlags];
    if (!input || positionals.length !== 2 || Object.keys(values).some(key => !allowed.includes(key))) throw new Error(usage);
    const registry = createBuiltinRegistry();
    await configureCliRegistry(registry, values);
    await runRehearseCommand({
      candidatePath: input,
      basePath: values.base,
      casesPath: values.cases,
      registry,
      json: Boolean(values.json)
    });
    return;
  }
  if (command === 'mcp') {
    const allowed = ['apps-dir', ...packFlags];
    if (input !== undefined || positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key))) throw new Error(usage);
    const appsDir = values['apps-dir'] === undefined ? undefined : resolve(values['apps-dir']);
    if (appsDir !== undefined && !(await stat(appsDir).catch(() => null))?.isDirectory()) {
      throw new Error('Apps directory not found: ' + appsDir);
    }
    const registry = createBuiltinRegistry();
    await configureCliRegistry(registry, values);
    await serveMcpStdio({ registry, appsDir, rehearseIntegrations: Boolean(values['mock-catalog']) });
    return;
  }
  if (preview) {
    if (!input || positionals.length !== 2 || Object.keys(values).some(key => !['base', 'port', ...targetFlags].includes(key))) throw new Error(usage);
    const draft = JSON.parse(await readInput(input));
    const base = values.base === undefined ? undefined : JSON.parse(await readInput(values.base));
    const appThemes = await isShippedStarterFile(input) && Object.hasOwn(flagshipThemes, draft?.id)
      ? { [draft.id]: flagshipThemes[draft.id] } : undefined;
    const server = createDraftPreviewServer({ draft, base, target, rehearseIntegrations, appThemes });
    server.once('error', error => { console.error('Sintheto:', error.message); process.exitCode = 1; });
    server.listen(parsePort('3001'), '127.0.0.1', () => {
      console.log('Sintheto draft preview: http://127.0.0.1:' + server.address().port + '/__sintheto/preview');
    });
    return;
  }
  if (command === 'bundle' || command === 'split') {
    const allowed = command === 'bundle'
      ? ['output', 'mock-catalog', 'pallattu-table', 'pallattu-charts', 'pallattu-deck', 'pallattu-forms', 'pack', 'grant']
      : ['output', 'overwrite', 'mock-catalog', 'pallattu-table', 'pallattu-charts', 'pallattu-deck', 'pallattu-forms', 'pack', 'grant'];
    if (!input || positionals.length !== 2 || Object.keys(values).some(key => !allowed.includes(key))) throw new Error(usage);
    const registry = createBuiltinRegistry();
    if (values['mock-catalog']) registry.installPack(mockCatalogPack, ['fixtures:read']);
    if (values['pallattu-table']) registerPallattuTable(registry);
    if (values['pallattu-charts']) registerPallattuChart(registry);
    if (values['pallattu-deck']) registerPallattuDeck(registry);
    if (values['pallattu-forms']) registerPallattuForms(registry);
    await installCliPacks(registry, values.pack ?? [], values.grant ?? []);
    if (command === 'bundle') {
      const bundled = await bundleBlueprint(resolve(input), { registry });
      if (values.output !== undefined) {
        if (!values.output.trim()) throw new Error(usage);
        const targetOut = resolve(values.output);
        await writeFile(targetOut, bundled.json, 'utf8');
        console.log('Bundled ' + bundled.app.id + ' (' + bundled.stats.structureBytes + ' B structure, ' +
          bundled.stats.translationBytes + ' B translations) -> ' + targetOut);
      } else {
        process.stdout.write(bundled.json);
      }
      return;
    }
    if (!values.output || !values.output.trim()) throw new Error(usage);
    const { definition } = await loadBlueprintSource(resolve(input));
    const result = await splitBlueprint(definition, resolve(values.output), {
      registry,
      overwrite: Boolean(values.overwrite)
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (['backup', 'restore', 'migrate'].includes(command)) {
    if (!input || positionals.length !== 2 || values.port !== undefined || values['mock-catalog'] || values['pallattu-table'] || values['pallattu-charts'] || values['pallattu-deck'] || values['pallattu-forms'] || values['pallattu-schedule'] || values['pallattu-query'] || values['pallattu-ingest'] || values['pallattu-ui'] || values.pack || values.grant) {
      throw new Error(usage);
    }
    if (command === 'migrate') {
      const dryRun = Boolean(values['dry-run']);
      const expectedDigest = values['expect-digest'];
      if (!values.plan || dryRun === Boolean(values.output) || values['data-dir'] ||
        (expectedDigest !== undefined && (dryRun || !/^[0-9a-f]{64}$/.test(expectedDigest)))) throw new Error(usage);
      let registry, apps;
      if (values['target-apps'] !== undefined) {
        if (!values['target-apps'].trim()) throw new Error(usage);
        registry = createBuiltinRegistry();
        const target = await loadApps(resolve(values['target-apps']), registry);
        if (!target.apps.size || target.errors.length) throw new Error('Migration target validation failed: ' + target.errors.join('; '));
        apps = target.apps;
      }
      const report = migrateStorage(resolve(input), resolve(values.plan), dryRun ? undefined : resolve(values.output),
        { apps, registry, expectedDigest });
      console.log(JSON.stringify(report, null, 2));
      if (report.blocked) process.exitCode = 1;
      return;
    }
    if (values.plan || values.output || (command === 'restore' && !values['data-dir'])) throw new Error(usage);
    const location = resolve(values['data-dir'] ?? './.sintheto');
    const count = command === 'backup' ? backupStorage(location, resolve(input)) : restoreStorage(resolve(input), location);
    console.log((command === 'backup' ? 'Backed up ' : 'Restored ') + count + ' storage file(s).');
    return;
  }
  if ((!authoring && !releaseCommand && !['serve', 'validate', 'catalog'].includes(command)) || positionals.length > 2 || values.plan || values.output) throw new Error(usage);
  const directory = resolve(input ?? './apps');
  if (command === 'catalog' && (input !== undefined || values.port !== undefined || values['data-dir'] !== undefined)) throw new Error(usage);
  if (!authoring && !releaseDir && !['catalog', 'validate'].includes(command) && !(await stat(directory).catch(() => null))?.isDirectory()) throw new Error('Apps directory not found: ' + directory);
  const registry = createBuiltinRegistry();
  const assets = await configureCliRegistry(registry, values);
  if (releaseCommand) {
    const recordDir = values['data-dir'];
    if (command === 'check-release' && recordDir === undefined) throw new Error(usage);
    if (recordDir !== undefined && (!recordDir.trim() || !(await stat(resolve(recordDir)).catch(() => null))?.isDirectory())) {
      throw new Error('Choose an existing record directory for the release data check.');
    }
    const path = recordDir === undefined ? undefined : await realpath(resolve(recordDir));
    const storage = path === undefined ? undefined : {
      ...createFileStorage(path, { readOnly: true, maxRows: 50_000, maxBytes: 16 * 1024 * 1024 }),
      releaseIdentity: fingerprint(path)
    };
    const strictPin = Boolean(values['strict-pin']);
    const settings = { directory: releaseDir, registry, storage, strictPin };
    if (command === 'check-upgrade') {
      const report = await checkRuntimeUpgrade(settings);
      console.log(JSON.stringify(report, null, 2));
      if (!report.ok) process.exitCode = 1;
      return;
    }
    if (command === 'check-release') {
      const report = await checkRelease({ ...settings, drafts: directory });
      console.log(JSON.stringify(report, null, 2));
      if (report.issues || !report.contractCompatible) process.exitCode = 1;
      return;
    }
    if (command === 'stage' || command === 'stage-rollback') {
      const review = await stageRelease({ ...settings, ...(command === 'stage' ? { drafts: directory } : { rollbackId: input }) });
      console.log(JSON.stringify(review, null, 2));
      return;
    }
    const active = command === 'approve' ? await approveRelease({ ...settings, reviewId: input }) :
      command === 'publish' ? await publishRelease({ ...settings, drafts: directory }) : await rollbackRelease({ ...settings, id: input });
    console.log('Active release: ' + active);
    return;
  }
  if (authoring) {
    const existing = values.base === undefined ? undefined : JSON.parse(await readInput(values.base));
    if (command === 'author-request') {
      console.log(JSON.stringify(createAuthoringRequest({ goal: input, existing, registry }), null, 2));
      return;
    }
    const result = command === 'draft' ? await authorBlueprint({ goal: input, existing, registry })
      : acceptAuthoringResponse({ response: await readInput(input), existing, registry });
    if (result.kind === 'unsupported') { console.error('Unsupported: ' + result.reason); process.exitCode = 2; return; }
    console.log(JSON.stringify(result.definition, null, 2));
    return;
  }
  if (command === 'catalog') {
    const out = values.compact ? exportCompactCatalog(registry) : exportCatalog(registry);
    console.log(JSON.stringify(out, null, 2));
    return;
  }
  if (command === 'validate') {
    if (values.port !== undefined || values['data-dir'] !== undefined) throw new Error(usage);
    await runValidateCommand({ target: directory, registry, json: Boolean(values.json) });
    return;
  }
  const dataDirectory = resolve(values['data-dir'] ?? './.sintheto');
  const sqliteFile = values.sqlite === undefined ? undefined : resolve(values.sqlite);
  if (sqliteFile !== undefined && values['data-dir'] !== undefined) {
    throw new Error('Choose either --data-dir or --sqlite, not both.');
  }
  const theme = themeFile === undefined ? preset : JSON.parse(await readFile(resolve(themeFile), 'utf8'));
  const canonicalData = releaseDir && !sqliteFile ? await realpath(dataDirectory).catch(error => {
    if (error.code === 'ENOENT') return dataDirectory;
    throw error;
  }) : undefined;
  const getDefinitions = releaseDir ? releaseDefinitions({
    directory: releaseDir,
    registry,
    ...(canonicalData ? { recordStore: fingerprint(canonicalData) } : {}),
    strictPin: Boolean(values['strict-pin'])
  }) : undefined;
  if (getDefinitions) await getDefinitions();
  const sharedBlueprints = releaseDir ? [] : await loadSampleBlueprints(directory);
  const appThemes = theme === undefined ? Object.fromEntries(sharedBlueprints
    .filter(app => Object.hasOwn(flagshipThemes, app.id))
    .map(app => [app.id, flagshipThemes[app.id]])) : undefined;
  const sqliteStorage = sqliteFile ? createSqliteStorage(sqliteFile) : undefined;
  let monitor, operatorHandler;
  if (values['operator-dashboard']) {
    monitor = createIncidentMonitor();
    const deliveryQueue = values['queue-dir'] ? createDeliveryQueue({ directory: resolve(values['queue-dir']) }) : null;
    const audit = values['audit-dir'] ? createProductionAudit({ directory: resolve(values['audit-dir']) }) : null;
    const connectionsKey = values['connections-key'] ?? process.env.SINTHETO_CONNECTIONS_KEY;
    const connectionStore = values['connections-dir']
      ? createConnectionStore({ directory: resolve(values['connections-dir']), ...(connectionsKey ? { secretKey: connectionsKey } : {}) })
      : null;
    const operatorToken = values['operator-token'] ?? process.env.SINTHETO_OPERATOR_TOKEN ?? '';
    const allowedRoles = operatorToken ? ['operator'] : [];
    const deliveryController = deliveryQueue
      ? createOperatorDeliveryController({ deliveryQueue, connectionStore, audit, allowedRoles })
      : null;
    const authenticateOperator = operatorToken
      ? req => {
        const authHeader = String(req.headers.authorization ?? '');
        const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
        const tokenHeader = String(req.headers['x-operator-token'] ?? '').trim();
        if (matchesToken(bearer, operatorToken) || matchesToken(tokenHeader, operatorToken)) {
          return { id: 'cli-operator', roles: ['operator'] };
        }
        return null;
      }
      : null;
    operatorHandler = createOperatorDashboardHandler({
      deployments: [{ id: 'cli', status: 'running', appCount: sharedBlueprints.length }],
      releaseDir: releaseDir ?? null,
      monitor,
      deliveryQueue,
      deliveryController,
      connectionStore,
      audit,
      authenticate: authenticateOperator,
      allowedRoles
    });
  }
  const server = createAppServer({
    ...(sqliteStorage ? { storage: sqliteStorage } : { directory, dataDirectory }),
    ...(sqliteStorage && !releaseDir ? { directory } : {}),
    registry,
    assets,
    theme,
    appThemes,
    getDefinitions,
    sharedBlueprints,
    ...(operatorHandler ? { operatorHandler, onDiagnostic: event => monitor.recordEvent(event) } : {}),
    writeAudit: releaseDir && !sqliteStorage ? createLocalAudit(dataDirectory) : undefined
  });
  if (sqliteStorage) server.on('close', () => sqliteStorage.close());
  server.once('error', error => { console.error('Sintheto:', error.message); process.exitCode = 1; });
  server.listen(parsePort('3000'), '127.0.0.1', () => {
    console.log('Sintheto is running at http://127.0.0.1:' + server.address().port);
  });
}
run().catch(error => {
  console.error('Sintheto:', error.message);
  if (error instanceof ReleaseDataError || error instanceof MigrationVerificationError) console.error(JSON.stringify(error.report, null, 2));
  process.exitCode = 1;
});
