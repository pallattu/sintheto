import { readFileSync } from 'node:fs';
import { lstat, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPackInstallManager } from './pack-lifecycle.mjs';
import {
  bundledPacksDir,
  discoverPackRegistry,
  installShareablePack,
  loadShareablePack,
  materializePackBlueprints
} from './pack-registry.mjs';

const pkgVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const disallowedOnPacks = [
  'dry-run', 'target-apps', 'expect-digest', 'base', 'theme', 'theme-file', 'plan',
  'port', 'data-dir', 'draft-dir', 'apps-dir', 'target-catalog', 'target-roles',
  'rehearse-integrations', 'release-dir', 'strict-pin', 'pallattu-table',
  'pallattu-charts', 'pallattu-deck', 'pallattu-forms', 'pallattu-schedule',
  'pallattu-query', 'pallattu-ingest', 'pallattu-ui', 'mock-catalog', 'pack',
  'sqlite', 'operator-dashboard', 'operator-token', 'queue-dir', 'audit-dir',
  'connections-dir', 'connections-key', 'simulate-interrupt',
  'compact', 'starter', 'ai', 'id', 'title', 'modular', 'fixtures', 'preset', 'cases'
];

export async function installCliPacks(registry, packDirs = [], grants = []) {
  for (const dir of packDirs) {
    if (typeof dir !== 'string' || !dir.trim()) {
      throw new Error('--pack requires a pack directory path.');
    }
    await installShareablePack(resolve(dir), {
      registry,
      allowExtensions: true,
      grantPermissions: grants
    });
  }
}

async function resolvePackDirectory(target, packsDir) {
  const directPath = resolve(target);
  const directManifest = await lstat(join(directPath, 'pack.json')).catch(() => null);
  if (directManifest?.isFile()) return directPath;
  const searchDir = resolve(packsDir ?? bundledPacksDir);
  const candidate = join(searchDir, target);
  const candidateManifest = await lstat(join(candidate, 'pack.json')).catch(() => null);
  if (candidateManifest?.isFile()) return candidate;
  const discovered = await discoverPackRegistry(searchDir, { validateBlueprints: false });
  const match = discovered.packs.get(target);
  if (match) return match.rootDir;
  throw new Error('Pack not found: ' + target);
}

function assertAllowedPacksFlags(subcommand, values, usage) {
  if (disallowedOnPacks.some(key => values[key] !== undefined)) throw new Error(usage);
  if (values.overwrite !== undefined && subcommand !== 'install') throw new Error(usage);
  if (values.output !== undefined && subcommand !== 'install') throw new Error(usage);
  if ((values.kind !== undefined || values.tag !== undefined || values.query !== undefined) && subcommand !== 'list') {
    throw new Error(usage);
  }
  if (values['packs-dir'] !== undefined && !values['packs-dir'].trim()) throw new Error(usage);
  const pinnedCommands = ['pin-install', 'pinned', 'upgrade', 'rollback'];
  if (values['lock-dir'] !== undefined && (!pinnedCommands.includes(subcommand) || !values['lock-dir'].trim())) {
    throw new Error(usage);
  }
  if (values['approve-permissions'] !== undefined && subcommand !== 'upgrade') throw new Error(usage);
  if (values['to-version'] !== undefined && (subcommand !== 'rollback' || !values['to-version'].trim())) {
    throw new Error(usage);
  }
}

export async function runPacksCommand(positionals, values, usage) {
  const [, subcommand, target] = positionals;
  if (!['list', 'inspect', 'validate', 'install', 'pin-install', 'pinned', 'upgrade', 'rollback'].includes(subcommand)) {
    throw new Error(usage);
  }
  assertAllowedPacksFlags(subcommand, values, usage);

  const allowExtensions = Boolean(values['allow-extensions']);
  const grantPermissions = values.grant ?? [];

  if (['pin-install', 'pinned', 'upgrade', 'rollback'].includes(subcommand)) {
    if (!values['lock-dir']) throw new Error(usage);
    const manager = createPackInstallManager({ directory: resolve(values['lock-dir']), runtimeVersion: pkgVersion });
    if (subcommand === 'pinned') {
      if (positionals.length !== 2) throw new Error(usage);
      const installed = manager.listInstalled();
      if (values.json) {
        console.log(JSON.stringify(installed, null, 2));
      } else if (!installed.length) {
        console.log('No pinned packs installed.');
      } else {
        for (const entry of installed) {
          console.log(entry.id + '@' + entry.version + ' [' + entry.permissions.join(', ') + ']');
        }
      }
      return;
    }
    if (!target || positionals.length !== 3) throw new Error(usage);
    if (subcommand === 'pin-install') {
      const packDir = await resolvePackDirectory(target, values['packs-dir']);
      const entry = manager.install(packDir, {
        actor: 'cli-operator',
        approvedPermissions: grantPermissions.length ? grantPermissions : null
      });
      console.log(JSON.stringify(entry, null, 2));
      return;
    }
    if (subcommand === 'upgrade') {
      const packDir = await resolvePackDirectory(target, values['packs-dir']);
      const result = manager.upgrade(packDir, {
        actor: 'cli-operator',
        approvePermissions: Boolean(values['approve-permissions'])
      });
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    const restored = manager.rollback(target, {
      toVersion: values['to-version'] ?? null,
      actor: 'cli-operator'
    });
    console.log(JSON.stringify(restored, null, 2));
    return;
  }

  if (subcommand === 'list') {
    if (positionals.length > 3) throw new Error(usage);
    const dir = resolve(target ?? values['packs-dir'] ?? bundledPacksDir);
    const result = await discoverPackRegistry(dir, {
      allowExtensions,
      grantPermissions,
      kind: values.kind,
      tag: values.tag,
      query: values.query
    });
    if (values.json) {
      console.log(JSON.stringify({ entries: result.entries, errors: result.errors, digest: result.digest }, null, 2));
    } else if (!result.entries.length) {
      console.log('No packs found in ' + dir);
    } else {
      for (const entry of result.entries) {
        console.log(entry.id + '@' + entry.version + ' [' + entry.kind + '] - ' + entry.summary);
      }
    }
    if (result.errors.length) {
      for (const error of result.errors) console.error(error);
      process.exitCode = 1;
    }
    return;
  }

  if (subcommand === 'inspect') {
    if (!target || positionals.length !== 3) throw new Error(usage);
    const packDir = await resolvePackDirectory(target, values['packs-dir']);
    const loaded = await loadShareablePack(packDir, { allowExtensions, grantPermissions });
    console.log(JSON.stringify({
      manifest: loaded.manifest,
      rootDir: loaded.rootDir,
      digest: loaded.digest,
      runtimeCompatible: loaded.runtimeCompatible,
      extensionLoaded: loaded.extensionLoaded,
      blueprints: loaded.blueprints.map(({ id, title, path, summary }) => ({ id, title, path, summary })),
      warnings: loaded.warnings
    }, null, 2));
    return;
  }

  if (subcommand === 'validate') {
    if (positionals.length > 3) throw new Error(usage);
    const dir = resolve(target ?? values['packs-dir'] ?? bundledPacksDir);
    const singleManifest = await stat(join(dir, 'pack.json')).catch(() => null);
    if (singleManifest?.isFile()) {
      const loaded = await loadShareablePack(dir, { allowExtensions, grantPermissions });
      console.log(values.json
        ? JSON.stringify({ id: loaded.manifest.id, version: loaded.manifest.version, digest: loaded.digest, warnings: loaded.warnings }, null, 2)
        : 'Validated pack ' + loaded.manifest.id + '@' + loaded.manifest.version + '.');
      return;
    }
    const result = await discoverPackRegistry(dir, { allowExtensions, grantPermissions });
    if (result.errors.length) {
      for (const error of result.errors) console.error(error);
      process.exitCode = 1;
      return;
    }
    if (!result.entries.length) {
      throw new Error('No shareable packs found in ' + dir);
    }
    console.log(values.json
      ? JSON.stringify({ validated: result.entries.length, entries: result.entries, digest: result.digest }, null, 2)
      : 'Validated ' + result.entries.length + ' pack(s).');
    return;
  }

  if (!target || positionals.length !== 3 || !values.output || !values.output.trim()) throw new Error(usage);
  const packDir = await resolvePackDirectory(target, values['packs-dir']);
  const installed = await materializePackBlueprints(packDir, resolve(values.output), {
    overwrite: Boolean(values.overwrite),
    allowExtensions,
    grantPermissions
  });
  console.log(JSON.stringify(installed, null, 2));
}
