import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function readFlagValue(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  return argv[index + 1];
}

function runCommand(command, args, { cwd, errorLabel }) {
  const res = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32' && command.endsWith('.cmd')
  });
  if (res.status !== 0) {
    throw new Error(
      errorLabel + ': ' + ((res.stderr || res.stdout || '').trim() || 'exit ' + res.status)
    );
  }
  return res.stdout ?? '';
}

export function verifyNpmCandidate({
  cwd = process.cwd(),
  outDir,
  evidencePath = null,
  expectedVersion = null
} = {}) {
  const projectDir = resolve(cwd);
  if (!outDir) {
    throw new Error('outDir is required to pack and verify the npm candidate.');
  }
  const destDir = resolve(outDir);
  mkdirSync(destDir, { recursive: true });

  const pkg = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf8'));
  if (!pkg?.name || !pkg?.version) {
    throw new Error('package.json must declare both name and version.');
  }
  if (expectedVersion !== null && expectedVersion !== undefined && pkg.version !== expectedVersion) {
    throw new Error('Expected package.json version ' + expectedVersion + ', found ' + pkg.version + '.');
  }

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const packJson = runCommand(
    npmCmd,
    ['pack', '--ignore-scripts', '--pack-destination', destDir, '--json'],
    { cwd: projectDir, errorLabel: 'npm pack candidate failed' }
  );
  const packList = JSON.parse(packJson);
  const filename = packList?.[0]?.filename;
  if (!filename) {
    throw new Error('npm pack did not report a tarball filename.');
  }
  const tarballPath = resolve(destDir, filename);
  const sha256 = createHash('sha256').update(readFileSync(tarballPath)).digest('hex');
  const bytes = statSync(tarballPath).size;

  const smokeDir = mkdtempSync(join(tmpdir(), 'sintheto-npm-smoke-'));
  try {
    runCommand(
      npmCmd,
      ['install', '--prefix', smokeDir, '--ignore-scripts', '--no-audit', '--no-fund', '--offline', tarballPath],
      { cwd: projectDir, errorLabel: 'Installing packed candidate tarball failed' }
    );

    const pkgParts = pkg.name.split('/');
    const installedRoot = join(smokeDir, 'node_modules', ...pkgParts);
    const installedPkg = JSON.parse(readFileSync(join(installedRoot, 'package.json'), 'utf8'));
    if (installedPkg.version !== pkg.version) {
      throw new Error(
        'Installed tarball version ' + installedPkg.version + ' did not match ' + pkg.version + '.'
      );
    }

    const validateOut = runCommand(
      process.execPath,
      [join(installedRoot, 'src/cli.mjs'), 'validate', join(installedRoot, 'apps')],
      { cwd: smokeDir, errorLabel: 'Installed CLI validate smoke test failed' }
    );
    if (!/Validated/.test(validateOut)) {
      throw new Error('Installed CLI validate did not report validated apps: ' + validateOut.trim());
    }

    runCommand(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import { createAppServer, createCoordinatedStorage, validateBlueprint } from '@pallattu/sintheto'; if (typeof createAppServer !== 'function' || typeof createCoordinatedStorage !== 'function' || typeof validateBlueprint !== 'function') process.exit(1);"
      ],
      { cwd: smokeDir, errorLabel: 'Installed ESM API smoke test failed' }
    );
  } finally {
    rmSync(smokeDir, { recursive: true, force: true });
  }

  const evidence = {
    name: pkg.name,
    version: pkg.version,
    filename,
    tarball: tarballPath,
    sha256,
    bytes,
    smokePassed: true,
    verifiedAt: new Date().toISOString()
  };

  if (evidencePath) {
    const resolvedEvidence = resolve(evidencePath);
    mkdirSync(dirname(resolvedEvidence), { recursive: true });
    writeFileSync(resolvedEvidence, JSON.stringify(evidence, null, 2) + '\n', 'utf8');
  }
  return evidence;
}

function runCli(argv = process.argv.slice(2)) {
  const outDir = readFlagValue(argv, '--out-dir');
  const evidencePath = readFlagValue(argv, '--evidence') ?? null;
  const expectedVersion = readFlagValue(argv, '--expected-version') ?? null;
  const jsonOutput = argv.includes('--json');
  const evidence = verifyNpmCandidate({ outDir, evidencePath, expectedVersion });
  console.log(
    jsonOutput
      ? JSON.stringify(evidence)
      : evidence.name + '@' + evidence.version + ' (' + evidence.filename + ', sha256:' + evidence.sha256 + ')'
  );
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  runCli();
}
