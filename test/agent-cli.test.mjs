import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const cliPath = join(process.cwd(), 'src', 'cli.mjs');
const run = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

function northlineWithThreshold(base, threshold) {
  const edited = structuredClone(base);
  const requestsPage = edited.pages.find(page => page.id === 'requests');
  const workflow = requestsPage.blocks.find(block => block.type === 'workflow');
  const branchRule = workflow.events.created.find(rule => rule.type === 'if');
  branchRule.when.value = threshold;
  return edited;
}

test('catalog --compact returns a smaller summary with requiredFields and fields for built-in and mock-catalog packs', () => {
  const fullRes = run('catalog', '--mock-catalog');
  assert.equal(fullRes.status, 0, fullRes.stderr);
  const compactRes = run('catalog', '--compact', '--mock-catalog');
  assert.equal(compactRes.status, 0, compactRes.stderr);
  assert.ok(compactRes.stdout.length < fullRes.stdout.length);

  const compact = JSON.parse(compactRes.stdout);
  assert.equal(compact.catalogVersion, 1);
  assert.equal(compact.definitionVersion, 1);
  assert.equal(Object.hasOwn(compact, 'schema'), false);
  assert.ok(compact.presentations.includes('portal'));
  assert.ok(compact.limits.definitionBytes > 0);
  assert.ok(Array.isArray(compact.connectors) && compact.connectors.length > 0);

  const workflow = compact.capabilities.find(cap => cap.type === 'workflow');
  assert.ok(workflow);
  assert.ok(workflow.requiredFields.includes('states'));
  assert.ok(workflow.fields.includes('numberFields'));

  const connectorTable = compact.capabilities.find(cap => cap.type === 'connector-table');
  assert.ok(connectorTable);
  assert.ok(connectorTable.requiredFields.includes('connector'));
  assert.ok(connectorTable.requiredFields.includes('operation'));
  assert.ok(connectorTable.fields.includes('columns'));
});

test('validate --json handles directories, single files, modular folders, empty dirs, and invalid blueprints with repair hints', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-validate-json-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const dirRes = run('validate', './apps', '--json');
  assert.equal(dirRes.status, 0, dirRes.stderr);
  const dirJson = JSON.parse(dirRes.stdout);
  assert.equal(dirJson.ok, true);
  assert.equal(dirJson.validated, 12);
  assert.equal(dirJson.errors.length, 0);
  assert.ok(dirJson.apps.every(app => /^[a-f0-9]{64}$/.test(app.fingerprint)));

  const fileRes = run('validate', './apps/requests.json', '--json');
  assert.equal(fileRes.status, 0, fileRes.stderr);
  const fileJson = JSON.parse(fileRes.stdout);
  assert.equal(fileJson.ok, true);
  assert.equal(fileJson.validated, 1);
  assert.equal(fileJson.apps[0].id, 'requests');
  assert.equal(fileJson.apps[0].layout, 'file');

  const folderRes = run('validate', './apps/meridian-ops', '--json');
  assert.equal(folderRes.status, 0, folderRes.stderr);
  const folderJson = JSON.parse(folderRes.stdout);
  assert.equal(folderJson.ok, true);
  assert.equal(folderJson.validated, 1);
  assert.equal(folderJson.apps[0].id, 'meridian-ops');
  assert.equal(folderJson.apps[0].layout, 'folder');

  const emptyDir = join(scratch, 'empty');
  await mkdir(emptyDir, { recursive: true });
  const emptyRes = run('validate', emptyDir, '--json');
  assert.equal(emptyRes.status, 1);
  const emptyJson = JSON.parse(emptyRes.stdout);
  assert.equal(emptyJson.ok, false);
  assert.equal(emptyJson.errors[0].code, 'no-apps');

  const badDir = join(scratch, 'bad');
  await mkdir(badDir, { recursive: true });
  await writeFile(join(badDir, 'broken.json'), JSON.stringify({
    version: 1,
    id: 'broken-app',
    title: 'Broken App',
    blocks: [{ type: 'connector-table', heading: 'Items', connector: 'demo', operation: 'list', input: {}, columns: ['a'] }]
  }));
  const badRes = run('validate', badDir, '--json');
  assert.equal(badRes.status, 1);
  const badJson = JSON.parse(badRes.stdout);
  assert.equal(badJson.ok, false);
  assert.equal(badJson.errors.length, 1);
  assert.equal(badJson.errors[0].path, 'blocks[0].type');
  assert.equal(badJson.errors[0].code, 'unsupported-capability');
  assert.equal(badJson.errors[0].repair.mode, 'replace-block');
});

test('starters list, show, and copy support overrides, modular output, overwrite protection, and symlink refusal', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-starters-cli-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const listRes = run('starters', 'list', '--json');
  assert.equal(listRes.status, 0, listRes.stderr);
  const listJson = JSON.parse(listRes.stdout);
  assert.ok(listJson.starters.some(item => item.id === 'purchase-approvals'));

  const showRes = run('starters', 'show', 'purchase-approvals', '--fixtures', '--preset', 'blank');
  assert.equal(showRes.status, 0, showRes.stderr);
  const showJson = JSON.parse(showRes.stdout);
  assert.equal(showJson.manifest.id, 'purchase-approvals');
  assert.equal(showJson.preset, 'blank');
  assert.ok(Array.isArray(showJson.fixtures));
  assert.ok(showJson.fixtures.every(item => item.rows.length === 0));

  const outFile = join(scratch, 'spend.json');
  const copyRes = run(
    'starters', 'copy', 'purchase-approvals',
    '--output', outFile, '--id', 'team-spend', '--title', 'Team Spend', '--json'
  );
  assert.equal(copyRes.status, 0, copyRes.stderr);
  const copyJson = JSON.parse(copyRes.stdout);
  assert.equal(copyJson.appId, 'team-spend');
  assert.equal(copyJson.title, 'Team Spend');
  assert.equal(copyJson.layout, 'file');
  assert.equal(run('validate', outFile, '--json').status, 0);

  const blockedOverwrite = run('starters', 'copy', 'purchase-approvals', '--output', outFile);
  assert.notEqual(blockedOverwrite.status, 0);
  assert.match(blockedOverwrite.stderr, /--overwrite/);

  const overwriteRes = run('starters', 'copy', 'purchase-approvals', '--output', outFile, '--id', 'team-spend-v2', '--overwrite', '--json');
  assert.equal(overwriteRes.status, 0, overwriteRes.stderr);
  assert.equal(JSON.parse(overwriteRes.stdout).appId, 'team-spend-v2');

  const modularDir = join(scratch, 'spend-mod');
  const modRes = run('starters', 'copy', 'purchase-approvals', '--output', modularDir, '--id', 'spend-mod', '--modular', '--json');
  assert.equal(modRes.status, 0, modRes.stderr);
  assert.equal(JSON.parse(modRes.stdout).layout, 'folder');
  assert.equal(run('validate', modularDir, '--json').status, 0);

  const symTarget = join(scratch, 'real.json');
  const symPath = join(scratch, 'link.json');
  await writeFile(symTarget, '{}');
  await symlink(symTarget, symPath);
  const symRes = run('starters', 'copy', 'purchase-approvals', '--output', symPath, '--overwrite');
  assert.notEqual(symRes.status, 0);
  assert.match(symRes.stderr, /symbolic link/i);
});

test('diff --json reports compatible edits, migration-required edits, and supports modular folders', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-diff-cli-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const northline = JSON.parse(await readFile('apps/northline.json', 'utf8'));
  const compatible = northlineWithThreshold(northline, 10000);
  const compatPath = join(scratch, 'northline-10k.json');
  await writeFile(compatPath, JSON.stringify(compatible, null, 2));

  const compatRes = run('diff', 'apps/northline.json', compatPath, '--json');
  assert.equal(compatRes.status, 0, compatRes.stderr);
  const compatJson = JSON.parse(compatRes.stdout);
  assert.equal(compatJson.compatible, true);
  assert.equal(compatJson.migrationRequired, false);
  assert.ok(compatJson.diff.entries.length >= 1);

  const entityBase = {
    version: 1,
    id: 'assets-diff',
    title: 'Assets',
    entities: [{ id: 'items', label: 'Items', fields: [{ id: 'tag', label: 'Tag', type: 'text' }] }],
    blocks: [{ type: 'entity-form', id: 'add-item', heading: 'Add item', entity: 'items' }]
  };
  const entityBreaking = structuredClone(entityBase);
  entityBreaking.entities[0].fields[0].type = 'number';
  const basePath = join(scratch, 'entity-base.json');
  const breakingPath = join(scratch, 'entity-breaking.json');
  await writeFile(basePath, JSON.stringify(entityBase, null, 2));
  await writeFile(breakingPath, JSON.stringify(entityBreaking, null, 2));

  const breakRes = run('diff', basePath, breakingPath, '--json');
  assert.equal(breakRes.status, 0, breakRes.stderr);
  const breakJson = JSON.parse(breakRes.stdout);
  assert.equal(breakJson.compatible, false);
  assert.equal(breakJson.migrationRequired, true);
  assert.ok(breakJson.migration);

  const modRes = run('diff', 'apps/meridian-ops', 'apps/meridian-ops', '--json');
  assert.equal(modRes.status, 0, modRes.stderr);
  const modJson = JSON.parse(modRes.stdout);
  assert.equal(modJson.compatible, true);
  assert.equal(modJson.diff.entries.length, 0);
});

test('rehearse --json runs auto-planned --base boundary checks and explicit --cases', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-rehearse-cli-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const northline = JSON.parse(await readFile('apps/northline.json', 'utf8'));
  const updated = northlineWithThreshold(northline, 10000);
  const updatedPath = join(scratch, 'northline-10k.json');
  await writeFile(updatedPath, JSON.stringify(updated, null, 2));

  const baseRes = run('rehearse', updatedPath, '--base', 'apps/northline.json', '--json');
  assert.equal(baseRes.status, 0, baseRes.stderr);
  const baseJson = JSON.parse(baseRes.stdout);
  assert.equal(baseJson.allMatched, true);
  assert.equal(baseJson.cases.length, 2);

  const passCases = join(scratch, 'pass-cases.json');
  await writeFile(passCases, JSON.stringify([
    { workflow: 'spend', field: 'amount', amount: 9999, expected: 'standard-review' },
    { workflow: 'spend', field: 'amount', amount: 10000, expected: 'escalated-review' }
  ]));
  const passRes = run('rehearse', updatedPath, '--cases', passCases, '--json');
  assert.equal(passRes.status, 0, passRes.stderr);
  assert.equal(JSON.parse(passRes.stdout).allMatched, true);

  const failCases = join(scratch, 'fail-cases.json');
  await writeFile(failCases, JSON.stringify([
    { workflow: 'spend', field: 'amount', amount: 10000, expected: 'standard-review' }
  ]));
  const failRes = run('rehearse', updatedPath, '--cases', failCases, '--json');
  assert.equal(failRes.status, 1);
  assert.equal(JSON.parse(failRes.stdout).allMatched, false);
});

test('init scaffolds AI modes, modular starters, local vs npx MCP config, and validates cleanly', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-init-cli-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const allDir = join(scratch, 'all');
  const allRes = run('init', allDir, '--json');
  assert.equal(allRes.status, 0, allRes.stderr);
  const allJson = JSON.parse(allRes.stdout);
  assert.ok(allJson.created.includes('apps/hello.json'));
  assert.ok(allJson.created.includes('.vscode/settings.json'));
  assert.ok(allJson.created.includes('.agents/skills/sintheto-author/SKILL.md'));
  assert.ok(allJson.created.includes('AGENTS.md'));
  assert.ok(allJson.created.includes('.mcp.json'));
  assert.ok(allJson.created.includes('.vscode/mcp.json'));
  const mcpAll = JSON.parse(await readFile(join(allDir, '.mcp.json'), 'utf8'));
  assert.equal(mcpAll.mcpServers.sintheto.command, 'npx');
  const helloDef = JSON.parse(await readFile(join(allDir, 'apps', 'hello.json'), 'utf8'));
  assert.equal(Object.hasOwn(helloDef, '$schema'), false);
  assert.equal(run('validate', join(allDir, 'apps'), '--json').status, 0);

  // Re-running without --overwrite skips existing files cleanly
  const skipRes = run('init', allDir, '--json');
  assert.equal(skipRes.status, 0, skipRes.stderr);
  const skipJson = JSON.parse(skipRes.stdout);
  assert.equal(skipJson.created.length, 0);
  assert.ok(skipJson.skipped.includes('apps/hello.json'));

  // Re-running with --overwrite replaces files
  const overRes = run('init', allDir, '--overwrite', '--json');
  assert.equal(overRes.status, 0, overRes.stderr);
  assert.ok(JSON.parse(overRes.stdout).created.includes('apps/hello.json'));

  const skillDir = join(scratch, 'skill-only');
  const skillRes = run('init', skillDir, '--ai', 'skill', '--json');
  assert.equal(skillRes.status, 0, skillRes.stderr);
  const skillJson = JSON.parse(skillRes.stdout);
  assert.ok(skillJson.created.includes('.agents/skills/sintheto-author/SKILL.md'));
  assert.equal(skillJson.created.includes('.mcp.json'), false);

  const mcpDir = join(scratch, 'mcp-local');
  const fakeLocalCli = join(mcpDir, 'node_modules', '@pallattu', 'sintheto', 'src');
  await mkdir(fakeLocalCli, { recursive: true });
  await writeFile(join(fakeLocalCli, 'cli.mjs'), '// stub');
  const mcpRes = run('init', mcpDir, '--ai', 'mcp', '--starter', 'purchase-approvals', '--modular', '--json');
  assert.equal(mcpRes.status, 0, mcpRes.stderr);
  const mcpJson = JSON.parse(mcpRes.stdout);
  assert.equal(mcpJson.created.includes('AGENTS.md'), false);
  assert.ok(mcpJson.created.includes('.mcp.json'));
  assert.ok(mcpJson.created.some(file => file.endsWith('app.json')));
  const localMcpCfg = JSON.parse(await readFile(join(mcpDir, '.mcp.json'), 'utf8'));
  assert.equal(localMcpCfg.mcpServers.sintheto.command, 'node');
  assert.equal(localMcpCfg.mcpServers.sintheto.args[0], './node_modules/@pallattu/sintheto/src/cli.mjs');
  assert.equal(run('validate', join(mcpDir, 'apps'), '--json').status, 0);

  const noneDir = join(scratch, 'none');
  const noneRes = run('init', noneDir, '--ai', 'none', '--json');
  assert.equal(noneRes.status, 0, noneRes.stderr);
  const noneJson = JSON.parse(noneRes.stdout);
  assert.equal(noneJson.created.includes('.mcp.json'), false);
  assert.equal(noneJson.created.includes('AGENTS.md'), false);
  assert.ok(noneJson.created.includes('.vscode/settings.json'));
});

test('tracked .vscode/mcp.json is portable and MCP CLI accepts new enhancement pack flags without usage errors', async () => {
  const vscodeMcpConfig = JSON.parse(await readFile('.vscode/mcp.json', 'utf8'));
  assert.doesNotMatch(JSON.stringify(vscodeMcpConfig), /\/Users\//);
  assert.equal(vscodeMcpConfig.servers.sintheto.command, 'node');
  assert.deepEqual(vscodeMcpConfig.servers.sintheto.args, ['${workspaceFolder}/src/cli.mjs', 'mcp', '--apps-dir', '${workspaceFolder}/apps']);

  const localMcpRaw = await readFile('.mcp.json', 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (localMcpRaw !== null) {
    const mcpConfig = JSON.parse(localMcpRaw);
    assert.doesNotMatch(JSON.stringify(mcpConfig), /\/Users\//);
    assert.equal(mcpConfig.mcpServers.sintheto.command, 'node');
    assert.deepEqual(mcpConfig.mcpServers.sintheto.args, ['src/cli.mjs', 'mcp', '--apps-dir', './apps']);
  }

  // Passing the newer --pallattu-* flags should pass CLI flag parsing (failing only if optional package is absent, not usage)
  for (const flag of ['--pallattu-schedule', '--pallattu-query', '--pallattu-ingest', '--pallattu-ui']) {
    const res = spawnSync(process.execPath, [cliPath, 'mcp', flag], {
      input: '',
      encoding: 'utf8',
      timeout: 5000
    });
    assert.doesNotMatch(res.stderr, /^Sintheto: Usage:/m, 'Unexpected usage error for ' + flag + ': ' + res.stderr);
  }
});
