import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

function markdownFiles() {
  const roots = ['README.md', 'SECURITY.md', 'CONTRIBUTING.md'];
  const docFiles = readdirSync('docs')
    .filter(name => name.endsWith('.md'))
    .map(name => join('docs', name));
  return [...roots, ...docFiles];
}

test('onboarding docs, operator guides, and markdown relative links resolve to existing files', () => {
  for (const required of [
    'docs/getting-started-author.md',
    'docs/getting-started-operator.md',
    'docs/support.md',
    'docs/data-security-policy.md',
    'docs/operations-runbook.md',
    'docs/operational-limits.md',
    'docs/workspace-admin.md',
    'docs/compatibility.md'
  ]) {
    assert.equal(existsSync(required), true, 'Missing required doc file: ' + required);
  }

  const linkPattern = /\[[^\]]+\]\(([^)]+)\)/g;
  const broken = [];
  for (const file of markdownFiles()) {
    const content = readFileSync(file, 'utf8');
    // Strip fenced code blocks before matching markdown links cleanly.
    const cleanContent = content.replace(/```[\s\S]*?```/g, '');
    for (const match of cleanContent.matchAll(linkPattern)) {
      const target = match[1].trim();
      if (!target || target.startsWith('#') || /^[a-z]+:/i.test(target)) continue;
      const relativeFile = target.split('#')[0];
      if (!relativeFile) continue;
      const resolvedPath = resolve(dirname(file), relativeFile);
      if (!existsSync(resolvedPath)) {
        broken.push(file + ' -> ' + target + ' (' + resolvedPath + ')');
      }
    }
  }
  assert.deepEqual(broken, [], 'Broken relative documentation links: ' + broken.join('; '));
});

test('SIN-811: release records, compatibility versions, and backlog IDs stay reconciled without stale publish claims', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const compatibilityDoc = readFileSync('docs/compatibility.md', 'utf8');
  const readinessDoc = readFileSync('docs/release-readiness.md', 'utf8');
  const scorecardDoc = readFileSync('docs/launch-readiness-scorecard.md', 'utf8');
  const changelogDoc = readFileSync('CHANGELOG.md', 'utf8');
  const backlogDoc = readFileSync('BACKLOG.md', 'utf8');

  assert.match(compatibilityDoc, new RegExp('Runtime core \\(`@pallattu/sintheto`\\)\\s*\\|\\s*`' + pkg.version.replaceAll('.', '\\.') + '`'));
  assert.match(compatibilityDoc, /`@pallattu\/ui`\s*\|\s*`1\.6\.0`/);

  assert.doesNotMatch(readinessDoc, /Keep the npm manifest private/i);
  assert.doesNotMatch(readinessDoc, /Private release readiness/i);
  assert.match(readinessDoc, /`main`.*`@latest`/);

  assert.doesNotMatch(scorecardDoc, /@canary`? on `main`/i);
  assert.match(scorecardDoc, /https:\/\/sintheto\.pallattu\.dev\//);
  assert.match(changelogDoc, /^## Unreleased/m);

  const ids = [...backlogDoc.matchAll(/^- \[[ x]\] \*\*(SIN-\d+[a-z]?)\b/gm)].map(m => m[1]);
  const counts = new Map();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  const duplicates = [...counts.entries()].filter(([, count]) => count > 1).map(([id]) => id);
  assert.deepEqual(duplicates, [], 'Duplicate SIN ticket IDs in BACKLOG.md: ' + duplicates.join(', '));
});
