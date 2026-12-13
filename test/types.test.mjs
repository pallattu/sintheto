import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
