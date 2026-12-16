import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as publicApi from '../src/index.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const manifestPath = join(repo, 'package.json');
const declarationPath = join(repo, 'types', 'index.d.ts');

function runtimeKind(value) {
  if (typeof value !== 'function') return 'const';
  return /^class\s/.test(Function.prototype.toString.call(value)) ? 'class' : 'function';
}

function stripCommentsAndStrings(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch;
      i++;
      while (i < source.length) {
        if (source[i] === '\\') { i += 2; continue; }
        if (source[i] === quote) { i++; break; }
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

test('package.json exposes types/index.d.ts cleanly', async () => {
  const pkg = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.equal(pkg.types, './types/index.d.ts');
  assert.deepEqual(pkg.exports, {
    '.': {
      types: './types/index.d.ts',
      import: './src/index.mjs'
    }
  });
  assert.equal(Object.keys(pkg.exports['.'])[0], 'types');
  assert.ok(Array.isArray(pkg.files) && pkg.files.includes('types/'));
  assert.ok(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0);
  assert.ok(!pkg.devDependencies || Object.keys(pkg.devDependencies).length === 0);
});

test('types/index.d.ts matches every runtime export from src/index.mjs', async () => {
  const source = await readFile(declarationPath, 'utf8');
  const declared = new Map();
  const pattern = /^export\s+declare\s+(function|const|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/gm;
  for (const match of source.matchAll(pattern)) {
    const [, kind, name] = match;
    if (!declared.has(name)) declared.set(name, new Set());
    declared.get(name).add(kind);
  }

  const runtimeNames = Object.keys(publicApi).sort();
  const declaredNames = [...declared.keys()].sort();
  assert.deepEqual(declaredNames, runtimeNames);

  for (const name of runtimeNames) {
    const kinds = [...declared.get(name)];
    assert.equal(kinds.length, 1, `Expected single declaration kind for ${name}, got ${kinds.join(', ')}`);
    assert.equal(kinds[0], runtimeKind(publicApi[name]), `Kind mismatch for ${name}`);
  }
});

test('types/index.d.ts stays self-contained and syntactically well-formed', async () => {
  const source = await readFile(declarationPath, 'utf8');
  const importModules = [...source.matchAll(/^\s*import(?:\s+type)?[\s\S]*?from\s+['"]([^'"]+)['"]/gm)].map(m => m[1]);
  assert.ok(importModules.length > 0);
  for (const specifier of importModules) {
    assert.match(specifier, /^node:/, `Unexpected non-Node import in types/index.d.ts: ${specifier}`);
  }

  const stripped = stripCommentsAndStrings(source);
  const pairs = new Map([['}', '{'], [')', '('], [']', '[']]);
  const stack = [];
  for (const ch of stripped) {
    if (ch === '{' || ch === '(' || ch === '[') {
      stack.push(ch);
    } else if (pairs.has(ch)) {
      const opener = stack.pop();
      assert.equal(opener, pairs.get(ch), `Mismatched delimiter ${ch}`);
    }
  }
  assert.equal(stack.length, 0, `Unclosed delimiters: ${stack.join(' ')}`);
});

test('EntityDefinition unique contract and runtime validation require key groups (Issue #1)', async () => {
  const source = await readFile(declarationPath, 'utf8');
  assert.match(source, /export interface EntityDefinition\s*\{[\s\S]*?unique\?:\s*string\[\]\[\];/);

  const registry = publicApi.createBuiltinRegistry();
  const makeBlueprint = unique => ({
    version: 1,
    id: 'seating',
    title: 'Seating',
    entities: [
      {
        id: 'seats',
        label: 'Seats',
        fields: [
          { id: 'office', label: 'Office', type: 'text', required: true },
          { id: 'seat', label: 'Seat', type: 'text', required: true }
        ],
        unique
      }
    ],
    blocks: [{ type: 'text', heading: 'Seating', body: 'Assigned seats.' }]
  });

  assert.doesNotThrow(() => publicApi.validateBlueprint(makeBlueprint([['office']]), registry));
  assert.doesNotThrow(() => publicApi.validateBlueprint(makeBlueprint([['office', 'seat']]), registry));
  assert.throws(() => publicApi.validateBlueprint(makeBlueprint(['office', 'seat']), registry), /unique key/);
});

test('AppServerOptions types and createAppServer/attachAppRuntime enforce required sources (Issue #2)', async t => {
  const source = await readFile(declarationPath, 'utf8');
  assert.match(source, /export type AppServerDefinitionsSource\s*=/);
  assert.match(source, /export type AppServerStorageSource\s*=/);
  assert.match(
    source,
    /export type AppServerOptions\s*=\s*AppServerBaseOptions\s*&\s*AppServerDefinitionsSource\s*&\s*AppServerStorageSource;/
  );

  const root = await mkdtemp(join(tmpdir(), 'sintheto-server-opts-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const missingDataDir = join(root, 'never-created-data');
  const getDefinitions = () => ({ apps: new Map(), errors: [] });
  const storage = { read: () => [], save: () => {}, writeReceipt: () => {} };

  for (const bad of [undefined, null, [], {}, { directory: './apps' }, { dataDirectory: missingDataDir }]) {
    assert.throws(() => publicApi.createAppServer(bad), TypeError);
    assert.throws(() => publicApi.attachAppRuntime(createServer(), bad), TypeError);
  }
  assert.equal(existsSync(missingDataDir), false);

  for (const bad of [
    { directory: '   ', dataDirectory: missingDataDir },
    { directory: './apps', dataDirectory: '   ' },
    { directory: './apps', storage: null },
    { dataDirectory: missingDataDir, getDefinitions: 'not-a-function' }
  ]) {
    assert.throws(() => publicApi.createAppServer(bad), TypeError);
    assert.throws(() => publicApi.attachAppRuntime(createServer(), bad), TypeError);
  }
  assert.equal(existsSync(missingDataDir), false);

  const validDataDir = join(root, 'valid-data');
  const validCombinations = [
    { directory: join(repo, 'apps'), dataDirectory: validDataDir },
    { directory: join(repo, 'apps'), storage },
    { getDefinitions, dataDirectory: validDataDir },
    { getDefinitions, storage }
  ];
  for (const opts of validCombinations) {
    const server = publicApi.createAppServer(opts);
    assert.equal(typeof server.close, 'function');
    server.close();
    const listener = publicApi.attachAppRuntime(createServer(), opts);
    assert.equal(typeof listener, 'function');
  }
});

test('scripts/check-types.mjs requires explicit type tooling and passes when SINTHETO_TYPES_DIR is provided', () => {
  const missing = spawnSync(process.execPath, ['scripts/check-types.mjs'], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, SINTHETO_TYPES_DIR: '' }
  });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /--types-dir|SINTHETO_TYPES_DIR/);

  if (process.env.SINTHETO_TYPES_DIR) {
    const run = spawnSync(process.execPath, ['scripts/check-types.mjs', '--types-dir', process.env.SINTHETO_TYPES_DIR], {
      cwd: repo,
      encoding: 'utf8'
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
  }
});
