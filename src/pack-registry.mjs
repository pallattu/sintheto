import { lstat, mkdir, open, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertSafeInsideRoot, loadBlueprintSource } from './blueprint-files.mjs';
import { createBuiltinRegistry } from './capabilities/builtins.mjs';
import { diagnoseCompatibility } from './compatibility.mjs';
import { validate } from './definition.mjs';
import { fingerprint } from './fingerprint.mjs';
import { computePackTreeDigest, verifyPackSignature } from './pack-signing.mjs';
import { isSemverCompatible, parseSemver } from './semver.mjs';
import { assertBlueprintSize, fail, id, list, shape, text } from './validation.mjs';

const pkgVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export const bundledPacksDir = fileURLToPath(new URL('../examples/packs', import.meta.url));

const maxManifestBytes = 64 * 1024;
const maxFixtureBytes = 512 * 1024;
const exactSemverPattern = /^\d+\.\d+\.\d+$/;
const permissionPattern = /^[a-z0-9][a-z0-9:._-]{0,63}$/;
const exportNamePattern = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const packKinds = ['workflow-pack', 'capability-pack', 'hybrid-pack'];
const manifestKeys = [
  'manifestVersion', 'id', 'version', 'name', 'summary', 'kind',
  'runtimeVersion', 'tags', 'author', 'license', 'capabilities', 'permissions', 'blueprints', 'extension'
];

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function deepFreeze(value) {
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
    return Object.freeze(value);
  }
  if (isPlainObject(value)) {
    for (const entry of Object.values(value)) deepFreeze(entry);
    return Object.freeze(value);
  }
  return value;
}

function safeRelativePackPath(value, expectedExt, at) {
  text(value, at, 240);
  if (value.includes('\0') || value.includes('\\') || isAbsolute(value) || /^[A-Za-z]:/.test(value)) {
    fail(at + ' must be a relative path inside the pack');
  }
  const normalized = posix.normalize(value.replace(/^\.\//, ''));
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../') || !normalized.endsWith(expectedExt)) {
    fail(at + ' must stay inside the pack and end with ' + expectedExt);
  }
  return './' + normalized;
}

function validateUniqueIdList(value, maxItems, at) {
  list(value, at);
  if (value.length > maxItems) fail(at + ' allows at most ' + maxItems + ' entries');
  for (const [i, entry] of value.entries()) id(entry, at + '[' + i + ']');
  if (new Set(value).size !== value.length) fail(at + ' must not contain duplicates');
  return [...value];
}

function validateCapabilitiesSpec(spec, at) {
  shape(spec, ['provides', 'requires'], at);
  const out = {};
  if (Object.hasOwn(spec, 'provides')) out.provides = validateUniqueIdList(spec.provides, 20, at + '.provides');
  if (Object.hasOwn(spec, 'requires')) out.requires = validateUniqueIdList(spec.requires, 30, at + '.requires');
  return out;
}

function validatePermissionsList(permissions, at) {
  if (!Array.isArray(permissions) || permissions.length > 20) {
    fail(at + ' must be an array of at most 20 permissions');
  }
  for (const [i, perm] of permissions.entries()) {
    if (typeof perm !== 'string' || !permissionPattern.test(perm)) {
      fail(at + '[' + i + '] must be a valid permission identifier');
    }
  }
  if (new Set(permissions).size !== permissions.length) fail(at + ' must not contain duplicates');
  return [...permissions];
}

function validateBlueprintEntries(entries, at) {
  list(entries, at);
  if (entries.length > 20) fail(at + ' allows at most 20 blueprints');
  const seenIds = new Set();
  return entries.map((entry, i) => {
    const itemAt = at + '[' + i + ']';
    shape(entry, ['id', 'title', 'path', 'summary', 'fixtures'], itemAt);
    id(entry.id, itemAt + '.id');
    if (seenIds.has(entry.id)) fail(itemAt + ': duplicate blueprint id ' + entry.id);
    seenIds.add(entry.id);
    text(entry.title, itemAt + '.title');
    const path = safeRelativePackPath(entry.path, '.json', itemAt + '.path');
    const normalized = { id: entry.id, title: entry.title.trim(), path };
    if (Object.hasOwn(entry, 'summary')) {
      text(entry.summary, itemAt + '.summary', 400);
      normalized.summary = entry.summary.trim();
    }
    if (Object.hasOwn(entry, 'fixtures')) {
      normalized.fixtures = safeRelativePackPath(entry.fixtures, '.json', itemAt + '.fixtures');
    }
    return normalized;
  });
}

function validateExtensionSpec(ext, at) {
  shape(ext, ['module', 'exportName'], at);
  const out = { module: safeRelativePackPath(ext.module, '.mjs', at + '.module') };
  if (Object.hasOwn(ext, 'exportName')) {
    if (typeof ext.exportName !== 'string' || !exportNamePattern.test(ext.exportName)) {
      fail(at + '.exportName must be a valid JavaScript export identifier');
    }
    out.exportName = ext.exportName;
  }
  return out;
}

export function validatePackManifest(manifest, sourceLabel = 'pack.json') {
  shape(manifest, manifestKeys, sourceLabel);
  if (manifest.manifestVersion !== 1) fail(sourceLabel + '.manifestVersion must be 1');
  id(manifest.id, sourceLabel + '.id');
  if (typeof manifest.version !== 'string' || !exactSemverPattern.test(manifest.version)) {
    fail(sourceLabel + '.version must be an exact X.Y.Z semantic version');
  }
  text(manifest.name, sourceLabel + '.name');
  text(manifest.summary, sourceLabel + '.summary', 400);
  if (!packKinds.includes(manifest.kind)) {
    fail(sourceLabel + '.kind must be workflow-pack, capability-pack, or hybrid-pack');
  }

  const normalized = {
    manifestVersion: 1,
    id: manifest.id,
    version: manifest.version,
    name: manifest.name.trim(),
    summary: manifest.summary.trim(),
    kind: manifest.kind
  };
  if (Object.hasOwn(manifest, 'runtimeVersion')) {
    if (typeof manifest.runtimeVersion !== 'string' || !parseSemver(manifest.runtimeVersion)) {
      fail(sourceLabel + '.runtimeVersion must be a valid semantic version');
    }
    normalized.runtimeVersion = manifest.runtimeVersion.trim();
  }
  if (Object.hasOwn(manifest, 'tags')) {
    normalized.tags = validateUniqueIdList(manifest.tags, 10, sourceLabel + '.tags');
  }
  if (Object.hasOwn(manifest, 'author')) {
    text(manifest.author, sourceLabel + '.author', 120);
    normalized.author = manifest.author.trim();
  }
  if (Object.hasOwn(manifest, 'license')) {
    text(manifest.license, sourceLabel + '.license', 120);
    normalized.license = manifest.license.trim();
  }
  if (Object.hasOwn(manifest, 'capabilities')) {
    normalized.capabilities = validateCapabilitiesSpec(manifest.capabilities, sourceLabel + '.capabilities');
  }
  if (Object.hasOwn(manifest, 'permissions')) {
    normalized.permissions = validatePermissionsList(manifest.permissions, sourceLabel + '.permissions');
  }
  if (Object.hasOwn(manifest, 'blueprints')) {
    normalized.blueprints = validateBlueprintEntries(manifest.blueprints, sourceLabel + '.blueprints');
  }
  if (Object.hasOwn(manifest, 'extension')) {
    normalized.extension = validateExtensionSpec(manifest.extension, sourceLabel + '.extension');
  }

  const hasBlueprints = Array.isArray(normalized.blueprints) && normalized.blueprints.length > 0;
  const hasExtension = Boolean(normalized.extension);
  const hasPermissions = Array.isArray(normalized.permissions) && normalized.permissions.length > 0;
  if (normalized.kind === 'workflow-pack' && (!hasBlueprints || hasExtension || hasPermissions)) {
    fail(sourceLabel + ': workflow-pack requires blueprints and cannot declare extension or permissions');
  }
  if (normalized.kind === 'capability-pack' && (!hasExtension || hasBlueprints)) {
    fail(sourceLabel + ': capability-pack requires extension and cannot declare blueprints');
  }
  if (normalized.kind === 'hybrid-pack' && (!hasBlueprints || !hasExtension)) {
    fail(sourceLabel + ': hybrid-pack requires both blueprints and extension');
  }
  return deepFreeze(normalized);
}

async function readSafeJson(targetPath, canonicalRoot, maxBytes, label) {
  const canonicalFile = await assertSafeInsideRoot(targetPath, canonicalRoot);
  const info = await lstat(canonicalFile);
  if (!info.isFile()) fail(label + ' must be a regular file');
  if (info.size > maxBytes) fail(label + ' exceeds ' + Math.round(maxBytes / 1024) + ' KiB');
  const handle = await open(canonicalFile, 'r');
  try {
    const raw = await handle.readFile();
    if (raw.length > maxBytes) fail(label + ' exceeds ' + Math.round(maxBytes / 1024) + ' KiB');
    return JSON.parse(raw.toString('utf8'));
  } finally {
    await handle.close();
  }
}

async function loadExtensionModule(manifest, canonicalRoot, grantPermissions) {
  const canonicalModule = await assertSafeInsideRoot(join(canonicalRoot, manifest.extension.module), canonicalRoot);
  const mod = await import(pathToFileURL(canonicalModule).href);
  const exportName = manifest.extension.exportName;
  const pack = exportName ? mod[exportName] : (mod.default ?? mod.pack);
  if (!isPlainObject(pack)) {
    fail(manifest.id + ': extension module did not export a pack object');
  }
  if (pack.id !== manifest.id || pack.version !== manifest.version) {
    fail(manifest.id + ': extension pack id/version must match pack.json');
  }
  const declared = new Set(manifest.permissions ?? []);
  const granted = new Set(grantPermissions);
  for (const perm of declared) {
    if (!granted.has(perm)) {
      throw new Error('Permission not granted to ' + manifest.id + ': ' + perm);
    }
  }
  for (const connector of Object.values(pack.connectors ?? {})) {
    for (const perm of connector?.permissions ?? []) {
      if (!declared.has(perm)) {
        throw new Error(manifest.id + ': connector permission "' + perm + '" must be declared in pack.json');
      }
      if (!granted.has(perm)) {
        throw new Error('Permission not granted to ' + manifest.id + ': ' + perm);
      }
    }
  }
  const validationRegistry = createBuiltinRegistry();
  validationRegistry.installPack(pack, [...granted]);
  return { extensionPack: pack, validationRegistry };
}

function registryProvidesPack(registry, manifest) {
  const provided = manifest.capabilities?.provides ?? [];
  return provided.every(type => Boolean(registry?.get?.(type)));
}

export async function loadShareablePack(packDir, {
  registry = createBuiltinRegistry(),
  allowExtensions = false,
  grantPermissions = [],
  validateBlueprints = true,
  trustedPublicKeys = null,
  requireSigned = false
} = {}) {
  const canonicalRoot = await realpath(resolve(packDir));
  const rawManifest = await readSafeJson(join(canonicalRoot, 'pack.json'), canonicalRoot, maxManifestBytes, 'pack.json');
  const manifest = validatePackManifest(rawManifest, 'pack.json');
  const tree = computePackTreeDigest(canonicalRoot);
  if (requireSigned || (trustedPublicKeys && manifest.extension)) {
    const sigCheck = verifyPackSignature(canonicalRoot, { trustedPublicKeys });
    if (!sigCheck.ok) {
      throw new Error('Pack "' + manifest.id + '" failed signature verification: ' + sigCheck.reason);
    }
  }
  const warnings = [];
  const runtimeCompatible = manifest.runtimeVersion
    ? isSemverCompatible(manifest.runtimeVersion, pkgVersion)
    : true;
  if (!runtimeCompatible) {
    warnings.push('Pack targets runtime ' + manifest.runtimeVersion + ', host is ' + pkgVersion + '.');
  }

  let extensionLoaded = false;
  let extensionPack = null;
  let effectiveRegistry = registry;
  if (manifest.extension) {
    if (allowExtensions) {
      const loaded = await loadExtensionModule(manifest, canonicalRoot, grantPermissions);
      extensionLoaded = true;
      extensionPack = loaded.extensionPack;
      effectiveRegistry = loaded.validationRegistry;
    } else if (!registryProvidesPack(registry, manifest)) {
      warnings.push('Extension not loaded (pass allowExtensions: true to load and validate extension blocks).');
    }
  }

  const blueprints = [];
  const fixtures = {};
  for (const entry of manifest.blueprints ?? []) {
    const bpPath = await assertSafeInsideRoot(join(canonicalRoot, entry.path), canonicalRoot);
    const loadedSource = await loadBlueprintSource(bpPath, { rootDir: canonicalRoot });
    const definition = loadedSource.definition;
    if (definition.id !== entry.id) {
      fail('Blueprint "' + entry.path + '" id "' + definition.id + '" must match manifest id "' + entry.id + '"');
    }
    assertBlueprintSize(definition);
    const shouldValidate = validateBlueprints &&
      (!manifest.extension || extensionLoaded || registryProvidesPack(registry, manifest));
    if (shouldValidate) {
      validate(structuredClone(definition), effectiveRegistry);
    }
    let entryFixtures = null;
    if (entry.fixtures) {
      entryFixtures = await readSafeJson(join(canonicalRoot, entry.fixtures), canonicalRoot, maxFixtureBytes, entry.fixtures);
      if (!Array.isArray(entryFixtures)) fail(entry.fixtures + ' must be a JSON array');
      fixtures[entry.id] = entryFixtures;
    }
    blueprints.push(Object.freeze({
      id: entry.id,
      title: entry.title,
      path: entry.path,
      summary: entry.summary ?? null,
      definition: deepFreeze(definition)
    }));
  }

  const digest = fingerprint({ manifest, blueprints, fixtures });
  return Object.freeze({
    manifest,
    rootDir: canonicalRoot,
    digest,
    contentDigest: tree.digest,
    runtimeCompatible,
    extensionLoaded,
    extensionPack,
    blueprints: Object.freeze(blueprints),
    fixtures: deepFreeze(fixtures),
    warnings: Object.freeze(warnings)
  });
}

export async function discoverPackRegistry(packsDir = bundledPacksDir, {
  registry = createBuiltinRegistry(),
  allowExtensions = false,
  grantPermissions = [],
  validateBlueprints = true,
  kind,
  tag,
  query
} = {}) {
  const canonicalDir = await realpath(resolve(packsDir));
  const dirEntries = await readdir(canonicalDir, { withFileTypes: true });
  const packs = new Map();
  const entries = [];
  const errors = [];
  const normalizedQuery = typeof query === 'string' ? query.trim().toLowerCase() : '';

  for (const dirEntry of dirEntries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!dirEntry.isDirectory()) continue;
    const candidateDir = join(canonicalDir, dirEntry.name);
    const manifestStat = await lstat(join(candidateDir, 'pack.json')).catch(() => null);
    if (!manifestStat) continue;
    try {
      const loaded = await loadShareablePack(candidateDir, {
        registry,
        allowExtensions,
        grantPermissions,
        validateBlueprints
      });
      if (packs.has(loaded.manifest.id)) {
        errors.push(dirEntry.name + ': duplicate pack id ' + loaded.manifest.id);
        continue;
      }
      if (kind && loaded.manifest.kind !== kind) continue;
      if (tag && !(loaded.manifest.tags ?? []).includes(tag)) continue;
      if (normalizedQuery) {
        const haystack = [
          loaded.manifest.id,
          loaded.manifest.name,
          loaded.manifest.summary,
          ...(loaded.manifest.tags ?? [])
        ].join(' ').toLowerCase();
        if (!haystack.includes(normalizedQuery)) continue;
      }
      packs.set(loaded.manifest.id, loaded);
      entries.push(Object.freeze({
        id: loaded.manifest.id,
        version: loaded.manifest.version,
        name: loaded.manifest.name,
        summary: loaded.manifest.summary,
        kind: loaded.manifest.kind,
        tags: loaded.manifest.tags ?? Object.freeze([]),
        permissions: loaded.manifest.permissions ?? Object.freeze([]),
        blueprints: loaded.blueprints.map(bp => bp.id),
        hasExtension: Boolean(loaded.manifest.extension),
        extensionLoaded: loaded.extensionLoaded,
        runtimeCompatible: loaded.runtimeCompatible,
        digest: loaded.digest,
        rootDir: loaded.rootDir,
        warnings: loaded.warnings
      }));
    } catch (error) {
      errors.push(dirEntry.name + ': ' + error.message);
    }
  }

  return Object.freeze({
    packs,
    entries: Object.freeze(entries),
    errors: Object.freeze(errors),
    digest: fingerprint(entries.map(entry => ({ id: entry.id, version: entry.version, digest: entry.digest })))
  });
}

export async function installShareablePack(packOrDir, {
  registry,
  allowExtensions = false,
  grantPermissions = [],
  trustedPublicKeys = null,
  requireSigned = false
} = {}) {
  if (!registry || typeof registry.installPack !== 'function' || typeof registry.get !== 'function') {
    throw new TypeError('installShareablePack requires a capability registry.');
  }
  const pack = typeof packOrDir === 'string'
    ? await loadShareablePack(packOrDir, { registry, allowExtensions, grantPermissions, validateBlueprints: false, trustedPublicKeys, requireSigned })
    : packOrDir;
  if (!pack || !pack.manifest) {
    throw new TypeError('installShareablePack requires a pack directory path or loaded pack.');
  }

  let installedExtension = false;
  if (pack.manifest.extension) {
    if (!allowExtensions) {
      throw new Error('Pack "' + pack.manifest.id + '" includes an executable extension. Pass allowExtensions: true to install it.');
    }
    if (requireSigned || trustedPublicKeys) {
      const sigCheck = verifyPackSignature(pack.rootDir, { trustedPublicKeys });
      if (!sigCheck.ok) {
        throw new Error('Pack "' + pack.manifest.id + '" failed signature verification: ' + sigCheck.reason);
      }
    }
    const resolvedPack = pack.extensionPack
      ? pack
      : await loadShareablePack(pack.rootDir, { registry, allowExtensions: true, grantPermissions, validateBlueprints: false, trustedPublicKeys, requireSigned });
    registry.installPack(resolvedPack.extensionPack, grantPermissions);
    installedExtension = true;
  }

  const blueprints = [];
  for (const bp of pack.blueprints) {
    const validated = validate(structuredClone(bp.definition), registry);
    blueprints.push(validated);
  }

  const diagnosis = diagnoseCompatibility({
    registry,
    requirements: {
      capabilities: (pack.manifest.capabilities?.requires ?? []).map(type => ({ type }))
    }
  });

  return Object.freeze({
    pack,
    installedExtension,
    blueprints: Object.freeze(blueprints),
    diagnosis
  });
}

export async function materializePackBlueprints(packOrDir, targetDir, {
  overwrite = false,
  allowExtensions = false,
  grantPermissions = [],
  registry = createBuiltinRegistry()
} = {}) {
  const pack = typeof packOrDir === 'string'
    ? await loadShareablePack(packOrDir, { registry, allowExtensions, grantPermissions })
    : packOrDir;
  if (!pack || !pack.blueprints?.length) {
    throw new Error('Pack "' + (pack?.manifest?.id ?? 'unknown') + '" does not contain any blueprints to install.');
  }
  await mkdir(resolve(targetDir), { recursive: true });
  const canonicalTarget = await realpath(resolve(targetDir));
  const files = [];
  for (const bp of pack.blueprints) {
    const outPath = join(canonicalTarget, bp.id + '.json');
    const body = JSON.stringify(bp.definition, null, 2) + '\n';
    if (overwrite) {
      const tempPath = outPath + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(tempPath, body, { encoding: 'utf8', flag: 'wx' });
        await rename(tempPath, outPath);
      } finally {
        await unlink(tempPath).catch(error => { if (error.code !== 'ENOENT') throw error; });
      }
    } else {
      await writeFile(outPath, body, { encoding: 'utf8', flag: 'wx' });
    }
    files.push(outPath);
  }
  return Object.freeze({
    packId: pack.manifest.id,
    version: pack.manifest.version,
    targetDir: canonicalTarget,
    files: Object.freeze(files)
  });
}
