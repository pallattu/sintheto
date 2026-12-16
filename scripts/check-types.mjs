import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const fixturePath = join(repoRoot, 'test', 'fixtures', 'types', 'consumer.ts.txt');

function resolveTypesDir(argv) {
  const index = argv.indexOf('--types-dir');
  if (index !== -1) {
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
      throw new Error('--types-dir requires a directory path.');
    }
    return resolve(value);
  }
  const envDir = process.env.SINTHETO_TYPES_DIR;
  if (envDir && envDir.trim()) return resolve(envDir);
  throw new Error('Provide --types-dir <dir> or set SINTHETO_TYPES_DIR with typescript and @types/node installed.');
}

function locateTypeTooling(typesDir) {
  const tscBin = join(typesDir, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
  const nodeTypesDir = join(typesDir, 'node_modules', '@types', 'node');
  if (!existsSync(tscBin)) throw new Error('Missing tsc binary in ' + tscBin);
  if (!existsSync(nodeTypesDir)) throw new Error('Missing @types/node in ' + nodeTypesDir);
  return { tscBin, nodeTypesDir };
}

function createCheckWorkspace(nodeTypesDir) {
  const workspace = mkdtempSync(join(tmpdir(), 'sintheto-typecheck-'));
  const scopeDir = join(workspace, 'node_modules', '@pallattu');
  const typesScopeDir = join(workspace, 'node_modules', '@types');
  mkdirSync(scopeDir, { recursive: true });
  mkdirSync(typesScopeDir, { recursive: true });
  symlinkSync(repoRoot, join(scopeDir, 'sintheto'), 'dir');
  symlinkSync(nodeTypesDir, join(typesScopeDir, 'node'), 'dir');
  writeFileSync(join(workspace, 'package.json'), JSON.stringify({
    name: 'sintheto-type-consumer',
    private: true,
    type: 'module'
  }, null, 2));
  return workspace;
}

function runTsc(tscBin, workspace, files) {
  const tsconfigPath = join(workspace, 'tsconfig.json');
  writeFileSync(tsconfigPath, JSON.stringify({
    compilerOptions: {
      target: 'ES2022',
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      strict: true,
      noEmit: true,
      skipLibCheck: false,
      types: ['node']
    },
    files
  }, null, 2));
  return spawnSync(tscBin, ['-p', tsconfigPath], {
    cwd: workspace,
    encoding: 'utf8',
    shell: process.platform === 'win32'
  });
}

function verifyNegativeFailures(tscBin, workspace) {
  const negativeFile = join(workspace, 'negative-check.ts');
  writeFileSync(negativeFile, [
    "import { createAppServer, type EntityDefinition } from '@pallattu/sintheto';",
    "const badEntity: EntityDefinition = { id: 'x', label: 'X', fields: [], unique: ['office', 'seat'] };",
    "createAppServer({ directory: './apps' });",
    "createAppServer({ dataDirectory: './data' });",
    'void badEntity;'
  ].join('\n') + '\n');

  const res = runTsc(tscBin, workspace, ['negative-check.ts']);
  const output = (res.stdout || '') + '\n' + (res.stderr || '');
  if (res.status === 0) {
    throw new Error('Expected unannotated negative TypeScript checks to fail, but tsc exited 0.');
  }
  for (const line of ['negative-check.ts(2,', 'negative-check.ts(3,', 'negative-check.ts(4,']) {
    if (!output.includes(line) || !/error TS(?:2322|2345):/.test(output)) {
      throw new Error('Expected TS2322/TS2345 error at ' + line + ' in:\n' + output);
    }
  }
}

export function checkTypes(argv = process.argv.slice(2)) {
  const typesDir = resolveTypesDir(argv);
  const { tscBin, nodeTypesDir } = locateTypeTooling(typesDir);
  const workspace = createCheckWorkspace(nodeTypesDir);
  try {
    copyFileSync(fixturePath, join(workspace, 'consumer.ts'));
    const positiveRes = runTsc(tscBin, workspace, ['consumer.ts']);
    if (positiveRes.status !== 0) {
      const output = (positiveRes.stdout || '') + '\n' + (positiveRes.stderr || '');
      throw new Error('TypeScript consumer check failed:\n' + output.trim());
    }
    verifyNegativeFailures(tscBin, workspace);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  try {
    checkTypes();
    console.log('TypeScript checks passed.');
  } catch (error) {
    console.error(error?.message || String(error));
    process.exitCode = 1;
  }
}
