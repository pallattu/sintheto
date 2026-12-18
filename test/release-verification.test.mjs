import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { computeCanaryVersion, computeNextVersion, isPublishVersionConflict, resolvePublishPlan } from '../scripts/next-npm-version.mjs';

test('repeatable release verification emits traceable evidence and blocks regressions', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sintheto-rel-verify-'));
  const evidencePath = join(dir, 'evidence.json');
  const brokenAppsDir = join(dir, 'broken-apps');
  const brokenEvidencePath = join(dir, 'broken-evidence.json');
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // 1. Clean release verification pass (skipping recursive npm test inside the test runner).
  const okRun = spawnSync(process.execPath, [
    'scripts/verify-release.mjs',
    '--skip-tests',
    '--output', evidencePath
  ], { encoding: 'utf8' });
  assert.equal(okRun.status, 0, okRun.stderr || okRun.stdout);

  const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
  assert.equal(evidence.ok, true);
  assert.ok(evidence.commit && evidence.nodeVersion === process.version);
  assert.deepEqual(
    evidence.checks.map(c => c.name),
    ['dependency-audit', 'validate-apps', 'validate-starters', 'validate-packs', 'catalog-export', 'compat-fixture-restore', 'pack-check']
  );
  assert.ok(evidence.checks.every(c => c.ok === true));

  // 2. Inject a broken blueprint regression -> verification exits nonzero and flags validate-apps failure.
  mkdirSync(brokenAppsDir, { recursive: true });
  writeFileSync(join(brokenAppsDir, 'broken.json'), JSON.stringify({
    version: 1,
    id: 'broken-app',
    title: 'Broken',
    blocks: [{ type: 'nonexistent-block' }]
  }));

  const badRun = spawnSync(process.execPath, [
    'scripts/verify-release.mjs',
    '--skip-tests',
    '--apps-dir', brokenAppsDir,
    '--output', brokenEvidencePath
  ], { encoding: 'utf8' });
  assert.equal(badRun.status, 1);

  const brokenEvidence = JSON.parse(readFileSync(brokenEvidencePath, 'utf8'));
  assert.equal(brokenEvidence.ok, false);
  const validateAppsCheck = brokenEvidence.checks.find(c => c.name === 'validate-apps');
  assert.equal(validateAppsCheck.ok, false);
});

test('explicit browser verification cannot silently pass without configured test tooling', () => {
  const verify = (...flags) => spawnSync(process.execPath, [
    'scripts/verify-release.mjs', '--skip-tests', ...flags
  ], { encoding: 'utf8' });
  const missing = verify('--with-browser');
  assert.equal(missing.status, 1);
  const report = JSON.parse(missing.stdout);
  assert.equal(report.ok, false);
  assert.deepEqual(report.checks.slice(-1).map(({ name, ok }) => ({ name, ok })), [{ name: 'flagship-browser', ok: false }]);
  assert.match(report.checks.at(-1).detail, /--browser-driver.*--browser-output/);
  const unused = verify('--browser-output', tmpdir());
  assert.equal(unused.status, 1);
  assert.match(unused.stderr, /require --with-browser/);
});

test('auto-publish version calculation handles first publish, patch increments, and manual bumps', () => {
  assert.equal(computeNextVersion('0.0.1', null), '0.0.1');
  assert.equal(computeNextVersion('0.0.1', '0.0.1'), '0.0.2');
  assert.equal(computeNextVersion('0.0.1', '0.0.7'), '0.0.8');
  assert.equal(computeNextVersion('0.2.0', '0.0.7'), '0.2.0');
  assert.equal(computeNextVersion('1.0.0', '0.9.4'), '1.0.0');
  assert.throws(() => computeNextVersion('0.0.1-alpha', '0.0.1'), /semantic version/);
});

test('split npm channel planner separates @canary main builds from tagged @latest releases', () => {
  assert.equal(computeCanaryVersion('0.0.1', '0.0.1', null), '0.0.2-canary.1');
  assert.equal(computeCanaryVersion('0.0.1', '0.0.1', '0.0.2-canary.1'), '0.0.2-canary.2');
  assert.equal(computeCanaryVersion('0.0.1', '0.0.1', '0.0.2-canary.1', ['0.0.2-canary.1', '0.0.2-canary.3']), '0.0.2-canary.4');
  assert.equal(computeCanaryVersion('0.1.0', '0.0.1', '0.0.2-canary.3'), '0.1.0-canary.1');

  assert.deepEqual(
    resolvePublishPlan({ channel: 'canary', localVersion: '0.0.1', publishedLatest: '0.0.1', publishedCanary: '0.0.2-canary.4' }),
    { version: '0.0.2-canary.5', distTag: 'canary' }
  );
  assert.deepEqual(
    resolvePublishPlan({ channel: 'latest', tagName: 'v0.1.0', localVersion: '0.0.1', publishedLatest: '0.0.1', publishedCanary: '0.0.2-canary.5' }),
    { version: '0.1.0', distTag: 'latest' }
  );
  assert.throws(
    () => resolvePublishPlan({ channel: 'latest', tagName: 'v0.0.1', localVersion: '0.0.1', publishedLatest: '0.0.1' }),
    /greater than published latest/
  );
  assert.deepEqual(
    resolvePublishPlan({
      channel: 'canary',
      localVersion: '0.1.0',
      publishedLatest: '0.1.0',
      publishedCanary: '0.1.1-canary.8',
      excludeVersions: ['0.1.1-canary.9']
    }),
    { version: '0.1.1-canary.10', distTag: 'canary' }
  );
  assert.deepEqual(
    resolvePublishPlan({
      channel: 'latest',
      localVersion: '0.2.0',
      publishedLatest: '0.2.0',
      publishedVersions: ['0.2.0', '0.2.1'],
      excludeVersions: ['0.2.2']
    }),
    { version: '0.2.3', distTag: 'latest' }
  );
});

test('publish conflict detector identifies npm E409 version collisions without masking other errors', () => {
  assert.equal(
    isPublishVersionConflict('npm error code E409\nnpm error 409 Conflict - PUT https://registry.npmjs.org/@pallattu%2fsintheto - Cannot publish over previously staged version "0.1.1-canary.9".'),
    true
  );
  assert.equal(
    isPublishVersionConflict('npm error You cannot publish over the previously published versions: 0.1.1-canary.9.'),
    true
  );
  assert.equal(isPublishVersionConflict('npm error code E401\n401 Unauthorized'), false);
  assert.equal(isPublishVersionConflict('npm error code E404\n404 Not Found'), false);
  assert.equal(isPublishVersionConflict('npm error code ETIMEDOUT'), false);
  assert.equal(isPublishVersionConflict(''), false);
});

function extractPublishScript() {
  const workflow = readFileSync('.github/workflows/publish-npm.yml', 'utf8');
  const marker = '      - name: Determine npm publish version and publish package';
  const start = workflow.indexOf(marker);
  assert.notEqual(start, -1, 'Missing publish step in workflow');
  const runLine = workflow.indexOf('        run: |', start);
  assert.notEqual(runLine, -1, 'Missing run block in publish step');
  const bodyLines = workflow
    .slice(runLine + '        run: |'.length)
    .replace(/^\r?\n/, '')
    .split(/\r?\n/);
  const scriptLines = [];
  for (const line of bodyLines) {
    if (line.length > 0 && !line.startsWith('          ')) break;
    scriptLines.push(line.startsWith('          ') ? line.slice(10) : '');
  }
  return scriptLines.join('\n');
}

function runWorkflowPublishScenario(t, { scenario, refType = 'branch', refName = 'main', eventName = 'push' }) {
  const workDir = mkdtempSync(join(tmpdir(), 'sintheto-sin806-'));
  t.after(() => rmSync(workDir, { recursive: true, force: true }));

  const binDir = join(workDir, 'bin');
  const homeDir = join(workDir, 'home');
  const scriptsDir = join(workDir, 'scripts');
  mkdirSync(binDir, { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(scriptsDir, { recursive: true });

  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  pkg.version = '0.2.0';
  writeFileSync(join(workDir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  writeFileSync(join(scriptsDir, 'next-npm-version.mjs'), readFileSync('scripts/next-npm-version.mjs', 'utf8'));

  const attemptsFile = join(workDir, 'publish-attempts.log');
  const stubNpmPath = join(binDir, 'npm');
  writeFileSync(stubNpmPath, `#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (args[0] === 'view') {
  if (args[2] === 'dist-tags') {
    process.stdout.write(JSON.stringify({ latest: '0.2.0' }));
    process.exit(0);
  }
  if (args[2] === 'versions') {
    process.stdout.write(JSON.stringify(['0.2.0']));
    process.exit(0);
  }
}

if (args[0] === 'publish') {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  appendFileSync(process.env.STUB_ATTEMPTS_FILE, pkg.version + '\\n');
  const scenario = process.env.STUB_SCENARIO;
  if (scenario === 'conflict-then-success') {
    if (pkg.version === '0.2.1') {
      process.stderr.write('npm error code E409\\nnpm error 409 Conflict - Cannot publish over previously published version "0.2.1".\\n');
      process.exit(1);
    }
    process.stdout.write('+ @pallattu/sintheto@' + pkg.version + '\\n');
    process.exit(0);
  }
  if (scenario === 'always-conflict') {
    process.stderr.write('npm error code E409\\nnpm error 409 Conflict - Cannot publish over previously published version "' + pkg.version + '".\\n');
    process.exit(1);
  }
  if (scenario === 'unrelated-error') {
    process.stderr.write('npm error code E403\\nnpm error Two-factor authentication required.\\n');
    process.exit(2);
  }
  if (scenario === 'tag-error') {
    process.stderr.write('npm error code E500\\nnpm error Registry unavailable.\\n');
    process.exit(1);
  }
}

process.stderr.write('Unexpected stub npm call: ' + args.join(' ') + '\\n');
process.exit(9);
`);
  chmodSync(stubNpmPath, 0o755);

  const script = extractPublishScript();
  const result = spawnSync('bash', ['-c', script], {
    cwd: workDir,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: homeDir,
      PATH: binDir + ':' + (process.env.PATH || ''),
      NPM_TOKEN: 'stub-token',
      EVENT_NAME: eventName,
      REF_TYPE: refType,
      REF_NAME: refName,
      INPUT_CHANNEL: 'latest',
      PUBLISH_RETRY_DELAY_SECONDS: '0',
      STUB_SCENARIO: scenario,
      STUB_ATTEMPTS_FILE: attemptsFile
    }
  });

  let attempts = [];
  try {
    attempts = readFileSync(attemptsFile, 'utf8').trim().split('\n').filter(Boolean);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const updatedPkg = JSON.parse(readFileSync(join(workDir, 'package.json'), 'utf8'));
  return { result, attempts, updatedVersion: updatedPkg.version };
}

test('SIN-806: publish workflow retries npm version conflicts with bounded attempts and fails immediately on unrelated errors', t => {
  // 1. Version conflict followed by success.
  const recovered = runWorkflowPublishScenario(t, { scenario: 'conflict-then-success' });
  assert.equal(recovered.result.status, 0, recovered.result.stderr || recovered.result.stdout);
  assert.deepEqual(recovered.attempts, ['0.2.1', '0.2.2']);
  assert.equal(recovered.updatedVersion, '0.2.2');
  assert.match(recovered.result.stdout, /Version 0\.2\.1 collided on npm registry/);

  // 2. Repeated collisions stop after 5 bounded attempts and fail CI.
  const exhausted = runWorkflowPublishScenario(t, { scenario: 'always-conflict' });
  assert.equal(exhausted.result.status, 1);
  assert.deepEqual(exhausted.attempts, ['0.2.1', '0.2.2', '0.2.3', '0.2.4', '0.2.5']);
  assert.match(exhausted.result.stdout + exhausted.result.stderr, /409 Conflict/);

  // 3. Unrelated failure does not retry and propagates exact non-zero exit code.
  const unrelated = runWorkflowPublishScenario(t, { scenario: 'unrelated-error' });
  assert.equal(unrelated.result.status, 2);
  assert.deepEqual(unrelated.attempts, ['0.2.1']);
  assert.match(unrelated.result.stdout + unrelated.result.stderr, /E403/);

  // 4. Tag release publish failure propagates to CI.
  const tagFail = runWorkflowPublishScenario(t, {
    scenario: 'tag-error',
    refType: 'tag',
    refName: 'v0.3.0'
  });
  assert.equal(tagFail.result.status, 1);
  assert.deepEqual(tagFail.attempts, ['0.3.0']);
  assert.match(tagFail.result.stdout + tagFail.result.stderr, /E500/);
});

test('SIN-807: CI workflows run browser checks without runtime dependencies and block release with retained failure evidence', t => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0);
  assert.equal(Object.keys(pkg.optionalDependencies ?? {}).length, 0);
  assert.equal(Object.keys(pkg.peerDependencies ?? {}).length, 0);
  assert.equal(Object.keys(pkg.devDependencies ?? {}).length, 0);

  const releaseWorkflow = readFileSync('.github/workflows/release-verification.yml', 'utf8');
  assert.match(releaseWorkflow, /pull_request:/);
  assert.match(releaseWorkflow, /mktemp -d/);
  assert.match(releaseWorkflow, /--with-browser --browser-driver "\$browser_dir" --browser-output browser-evidence/);
  assert.match(releaseWorkflow, /if: always\(\)/);
  assert.match(releaseWorkflow, /browser-evidence/);

  const publishWorkflow = readFileSync('.github/workflows/publish-npm.yml', 'utf8');
  assert.match(publishWorkflow, /--with-browser --browser-driver "\$browser_dir" --browser-output browser-evidence/);
  assert.match(publishWorkflow, /if: always\(\)/);
  assert.match(publishWorkflow, /browser-evidence/);

  const workDir = mkdtempSync(join(tmpdir(), 'sintheto-sin807-'));
  t.after(() => rmSync(workDir, { recursive: true, force: true }));

  const driverDir = join(workDir, 'driver');
  const playwrightDir = join(driverDir, 'node_modules', 'playwright');
  const browserOut = join(workDir, 'browser-evidence');
  const evidencePath = join(workDir, 'release-evidence.json');
  mkdirSync(playwrightDir, { recursive: true });

  writeFileSync(join(driverDir, 'package.json'), JSON.stringify({ name: 'stub-driver', private: true }, null, 2));
  writeFileSync(join(playwrightDir, 'package.json'), JSON.stringify({ name: 'playwright', main: 'index.js' }, null, 2));
  writeFileSync(join(playwrightDir, 'index.js'), `
const { writeFileSync } = require('node:fs');
exports.chromium = {
  async launch() {
    return {
      version: () => 'stub-130.0',
      async close() {},
      async newContext() {
        return {
          async newPage() {
            return {
              setDefaultTimeout() {},
              url() { return 'http://127.0.0.1:0/northline'; },
              async goto() { throw new Error('Simulated flagship browser failure'); },
              async screenshot({ path }) { writeFileSync(path, 'PNG_FAILURE_STUB'); }
            };
          }
        };
      }
    };
  }
};
`);

  const run = spawnSync(process.execPath, [
    'scripts/verify-release.mjs',
    '--skip-tests',
    '--with-browser',
    '--browser-driver', driverDir,
    '--browser-output', browserOut,
    '--output', evidencePath
  ], { encoding: 'utf8' });

  assert.equal(run.status, 1);
  const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
  assert.equal(evidence.ok, false);
  const browserCheck = evidence.checks.find(c => c.name === 'flagship-browser');
  assert.equal(browserCheck.ok, false);
  assert.match(browserCheck.detail, /Simulated flagship browser failure/);

  const failurePng = readFileSync(join(browserOut, 'failure-desktop.png'), 'utf8');
  assert.equal(failurePng, 'PNG_FAILURE_STUB');
  const failureMeta = JSON.parse(readFileSync(join(browserOut, 'failure-desktop.json'), 'utf8'));
  assert.equal(failureMeta.mode, 'desktop');
  assert.match(failureMeta.error, /Simulated flagship browser failure/);
});
