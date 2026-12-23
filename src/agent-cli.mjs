import { lstat, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { appPages, walkBlocks } from './application.mjs';
import { checkEditCompatibility } from './authoring.mjs';
import { inspectWorkspaceEntries, loadBlueprintSource, splitBlueprint } from './blueprint-files.mjs';
import { validate } from './definition.mjs';
import { fingerprint } from './fingerprint.mjs';
import { compareBlueprints } from './preview.mjs';
import { loadStarter, loadStarterBlueprint, loadStarterCatalog, loadStarterManifest } from './starter-templates.mjs';
import { describeStudioRepair } from './studio-repair.mjs';
import { id as validateId, maxBlueprintBytes, text as validateText } from './validation.mjs';
import { planWorkflowRehearsal, runWorkflowRehearsal } from './workflow-rehearsal.mjs';

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

async function isRegularFile(filePath) {
  return stat(filePath).then(info => info.isFile(), () => false);
}

async function resolveValidationTargets(target) {
  const info = await stat(target).catch(() => null);
  if (!info) throw new Error('Apps path not found: ' + target);
  if (info.isFile()) {
    return { mode: 'single', entries: [{ name: target, kind: 'file', path: target, rootDir: dirname(target) }] };
  }
  if (!info.isDirectory()) throw new Error('Apps path must be a JSON file or directory: ' + target);
  if (await isRegularFile(join(target, 'app.json'))) {
    return { mode: 'single', entries: [{ name: target, kind: 'folder', path: target, rootDir: target }] };
  }
  const entries = await inspectWorkspaceEntries(target);
  return {
    mode: 'directory',
    entries: entries.map(entry => ({ ...entry, rootDir: target }))
  };
}

function formatValidationIssue(source, error, candidate) {
  const issue = {
    message: error.message,
    ...(error.path ? { path: error.path } : {}),
    ...(error.code ? { code: error.code } : {}),
    ...(error.capability ? { capability: error.capability } : {})
  };
  const repair = isPlainObject(candidate) ? describeStudioRepair(candidate, issue) : null;
  return { source, ...issue, ...(repair ? { repair } : {}) };
}

export async function runValidateCommand({ target, registry, json = false }) {
  const { entries } = await resolveValidationTargets(target);
  const groups = new Map();
  const errors = [];

  for (const entry of entries) {
    let candidate = null;
    try {
      const loaded = await loadBlueprintSource(entry.path, { rootDir: entry.rootDir });
      candidate = loaded.definition;
      const app = validate(structuredClone(candidate), registry);
      if (!groups.has(app.id)) groups.set(app.id, []);
      groups.get(app.id).push({ app, source: entry.name, layout: entry.kind });
    } catch (error) {
      errors.push(formatValidationIssue(entry.name, error, candidate));
    }
  }

  const apps = [];
  for (const [appId, items] of groups) {
    if (items.length === 1) {
      const [{ app, source, layout }] = items;
      apps.push({ id: appId, title: app.title, source, layout, fingerprint: fingerprint(app) });
    } else {
      errors.push({
        source: items.map(item => item.source).join(', '),
        code: 'duplicate-app-id',
        message: 'Duplicate app id: ' + appId
      });
    }
  }

  if (json) {
    if (!apps.length && !errors.length) {
      errors.push({
        source: target,
        code: 'no-apps',
        message: 'No JSON app definitions found in ' + target
      });
    }
    const ok = errors.length === 0 && apps.length > 0;
    console.log(JSON.stringify({ ok, validated: apps.length, apps, errors }, null, 2));
    if (!ok) process.exitCode = 1;
    return;
  }

  if (errors.length) {
    for (const err of errors) console.error(err.source + ': ' + err.message);
    process.exitCode = 1;
  } else if (!apps.length) {
    throw new Error('No JSON app definitions found in ' + target);
  } else {
    console.log('Validated ' + apps.length + ' app definition' + (apps.length === 1 ? '' : 's') + '.');
  }
}

async function loadValidatedBlueprint(sourcePath, registry, label = sourcePath) {
  const resolved = resolve(sourcePath);
  const info = await stat(resolved).catch(() => null);
  if (!info) throw new Error('Blueprint not found: ' + label);
  const rootDir = info.isDirectory() ? resolved : dirname(resolved);
  const loaded = await loadBlueprintSource(resolved, { rootDir });
  return validate(structuredClone(loaded.definition), registry);
}

async function writeSingleBlueprintFile(outputPath, definition, { overwrite = false } = {}) {
  const target = resolve(outputPath);
  const existing = await lstat(target).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing) {
    if (existing.isSymbolicLink() || !existing.isFile()) {
      throw new Error('Output path must be a regular file, not a symbolic link or directory.');
    }
    if (!overwrite) {
      throw new Error('Output file already exists: ' + target + '. Pass --overwrite to replace.');
    }
  } else {
    await mkdir(dirname(target), { recursive: true });
  }
  await writeFile(target, JSON.stringify(definition, null, 2) + '\n', 'utf8');
  return target;
}

const disallowedOnStarters = [
  'dry-run', 'target-apps', 'expect-digest', 'base', 'theme', 'theme-file', 'plan',
  'port', 'data-dir', 'draft-dir', 'apps-dir', 'target-catalog', 'target-roles',
  'rehearse-integrations', 'release-dir', 'strict-pin', 'sqlite', 'operator-dashboard',
  'operator-token', 'queue-dir', 'audit-dir', 'connections-dir', 'connections-key',
  'packs-dir', 'allow-extensions', 'kind', 'tag', 'query', 'lock-dir',
  'approve-permissions', 'to-version', 'simulate-interrupt', 'compact', 'starter',
  'ai', 'cases'
];

export async function runStartersCommand(positionals, values, usage, registry) {
  const [, subcommand, starterId] = positionals;
  if (!['list', 'show', 'copy'].includes(subcommand)) throw new Error(usage);
  if (disallowedOnStarters.some(key => values[key] !== undefined)) throw new Error(usage);

  if (subcommand === 'list') {
    if (positionals.length !== 2) throw new Error(usage);
    if (['fixtures', 'preset', 'output', 'id', 'title', 'modular', 'overwrite'].some(key => values[key] !== undefined)) {
      throw new Error(usage);
    }
    const starters = await loadStarterCatalog(registry);
    if (values.json) {
      console.log(JSON.stringify({ starters }, null, 2));
      return;
    }
    for (const item of starters) {
      console.log(item.id + ' - ' + item.name + ' (' + item.kind + '): ' + item.job);
    }
    return;
  }

  if (!starterId || positionals.length !== 3) throw new Error(usage);

  if (subcommand === 'show') {
    if (['output', 'id', 'title', 'modular', 'overwrite'].some(key => values[key] !== undefined)) {
      throw new Error(usage);
    }
    const preset = values.preset ?? 'sample';
    if (!['sample', 'blank'].includes(preset)) throw new Error('Starter preset must be sample or blank.');
    const manifest = await loadStarterManifest(starterId, registry);
    const loaded = manifest && await loadStarter(starterId, Date.now(), { preset });
    if (!manifest || !loaded) {
      const available = (await loadStarterCatalog(registry)).map(item => item.id).join(', ');
      throw new Error('Unknown starter ID: ' + starterId + '. Available: ' + available);
    }
    const validated = validate(structuredClone(loaded.definition), registry);
    console.log(JSON.stringify({
      manifest,
      definition: validated,
      fingerprint: fingerprint(validated),
      ...(values.fixtures ? { preset, fixtures: loaded.fixtures } : {})
    }, null, 2));
    return;
  }

  if (values.fixtures !== undefined || values.preset !== undefined || !values.output || !values.output.trim()) {
    throw new Error(usage);
  }
  const source = await loadStarterBlueprint(starterId);
  if (!source) {
    const available = (await loadStarterCatalog(registry)).map(item => item.id).join(', ');
    throw new Error('Unknown starter ID: ' + starterId + '. Available: ' + available);
  }
  const definition = structuredClone(source);
  if (values.id !== undefined) {
    validateId(values.id, '--id');
    definition.id = values.id;
  }
  if (values.title !== undefined) {
    validateText(values.title, '--title');
    definition.title = values.title;
  }
  const validated = validate(definition, registry);
  const outputPath = resolve(values.output);
  if (values.modular) {
    await splitBlueprint(validated, outputPath, { registry, overwrite: Boolean(values.overwrite) });
  } else {
    await writeSingleBlueprintFile(outputPath, validated, { overwrite: Boolean(values.overwrite) });
  }
  const result = {
    starterId,
    appId: validated.id,
    title: validated.title,
    output: outputPath,
    layout: values.modular ? 'folder' : 'file',
    fingerprint: fingerprint(validated)
  };
  if (values.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log('Copied starter "' + starterId + '" (' + result.layout + ') to ' + outputPath);
  }
}

export async function runDiffCommand({ beforePath, afterPath, registry, json = false }) {
  const beforeApp = await loadValidatedBlueprint(beforePath, registry, beforePath);
  const afterApp = await loadValidatedBlueprint(afterPath, registry, afterPath);
  const compatibility = checkEditCompatibility(beforeApp, afterApp, registry);
  const diff = compareBlueprints(beforeApp, afterApp);
  const report = {
    beforeAppId: beforeApp.id,
    afterAppId: afterApp.id,
    beforeFingerprint: fingerprint(beforeApp),
    afterFingerprint: fingerprint(afterApp),
    ...compatibility,
    diff
  };
  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log('Diff: ' + beforeApp.id + ' -> ' + afterApp.id + ' (' + diff.entries.length + ' change' +
    (diff.entries.length === 1 ? '' : 's') + (diff.truncated ? ', truncated' : '') + ')');
  console.log('Compatible: ' + (compatibility.compatible ? 'yes' : 'no') +
    (compatibility.migrationRequired ? ' (migration required)' : ''));
  if (compatibility.issue) console.log('Issue: ' + compatibility.issue);
  for (const entry of diff.entries) {
    console.log('- [' + entry.kind + '] ' + entry.path);
  }
}

function collectWorkflows(app, registry) {
  const workflows = new Map();
  for (const page of appPages(app)) {
    for (const { block } of walkBlocks(page.blocks, registry)) {
      if (block.type === 'workflow') workflows.set(block.id, block);
    }
  }
  return workflows;
}

async function readExplicitCases(casesPath, candidateApp, registry) {
  const target = resolve(casesPath);
  const info = await stat(target).catch(() => null);
  if (!info || !info.isFile() || info.size > maxBlueprintBytes) {
    throw new Error('Cases file must be a regular JSON file no larger than 128 KiB.');
  }
  const raw = JSON.parse(await readFile(target, 'utf8'));
  if (!Array.isArray(raw) || !raw.length || raw.length > 12) {
    throw new Error('Cases file must contain a JSON array of 1 to 12 items.');
  }
  const workflows = collectWorkflows(candidateApp, registry);
  return raw.map((entry, idx) => {
    if (!isPlainObject(entry) || typeof entry.workflow !== 'string' || typeof entry.field !== 'string' ||
        typeof entry.amount !== 'number' || !Number.isFinite(entry.amount) || typeof entry.expected !== 'string') {
      throw new Error('Case #' + (idx + 1) + ' needs workflow, field, finite number amount, and expected state ID.');
    }
    const workflow = workflows.get(entry.workflow);
    if (!workflow) throw new Error('Case #' + (idx + 1) + ': unknown workflow "' + entry.workflow + '".');
    if (!workflow.numberFields?.some(field => field.id === entry.field)) {
      throw new Error('Case #' + (idx + 1) + ': unknown numeric field "' + entry.field + '" on workflow "' + entry.workflow + '".');
    }
    if (!workflow.states.some(state => state.id === entry.expected)) {
      throw new Error('Case #' + (idx + 1) + ': unknown expected state "' + entry.expected + '" on workflow "' + entry.workflow + '".');
    }
    return {
      workflow: entry.workflow,
      field: entry.field,
      amount: entry.amount,
      expected: entry.expected
    };
  });
}

export async function runRehearseCommand({ candidatePath, basePath, casesPath, registry, json = false }) {
  if (Boolean(basePath) === Boolean(casesPath)) {
    throw new Error('Provide either --base <previous.json> or --cases <cases.json> (not both).');
  }
  const candidateApp = await loadValidatedBlueprint(candidatePath, registry, candidatePath);
  let cases;
  let note = '';
  if (casesPath) {
    cases = await readExplicitCases(casesPath, candidateApp, registry);
  } else {
    const baseApp = await loadValidatedBlueprint(basePath, registry, basePath);
    const planned = planWorkflowRehearsal(baseApp, candidateApp, registry);
    cases = planned.cases;
    note = planned.note;
  }
  const results = cases.length ? runWorkflowRehearsal(candidateApp, registry, cases) : [];
  const allMatched = results.length > 0 && results.every(item => item.matched);
  if (json) {
    console.log(JSON.stringify({ appId: candidateApp.id, note, cases, results, allMatched }, null, 2));
  } else {
    if (note) console.log(note);
    for (let i = 0; i < cases.length; i++) {
      const testCase = cases[i];
      const result = results[i];
      const status = result.matched ? 'PASS' : 'FAIL';
      console.log(status + ' ' + testCase.workflow + '.' + testCase.field + '=' + testCase.amount +
        ' -> expected ' + testCase.expected + ', got ' + result.actual);
    }
    if (!cases.length && !note) console.log('No cases to rehearse.');
  }
  if (cases.length > 0 && !allMatched) process.exitCode = 1;
}
