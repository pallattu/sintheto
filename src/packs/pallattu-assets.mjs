import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

export const pallattuVersion = '0.4.0';
export const supportedPallattuVersions = Object.freeze(['0.4.0', '0.5.0', '1.4.0', '1.5.0', '1.6.0']);
export const pallattuFormsVersion = '1.4.0';
export const supportedPallattuFormsVersions = Object.freeze(['1.4.0', '1.5.0', '1.6.0']);
export const usesUmdCharts = version => version === '1.5.0' || version === '1.6.0';

function resolvePackageRoot(name, fromDirectory, searchDirs = []) {
  const require = createRequire(join(fromDirectory, 'package.json'));
  try {
    return dirname(dirname(require.resolve('@pallattu/' + name)));
  } catch {
    for (const dir of searchDirs) {
      if (typeof dir !== 'string' || !dir.trim()) continue;
      const base = resolve(dir);
      for (const candidate of [join(base, 'node_modules', '@pallattu', name), join(base, name)]) {
        const pkgPath = join(candidate, 'package.json');
        if (!existsSync(pkgPath)) continue;
        try {
          if (JSON.parse(readFileSync(pkgPath, 'utf8')).name === '@pallattu/' + name) return candidate;
        } catch { /* Continue checking other search directories. */ }
      }
    }
    return null;
  }
}

// The host chooses fixed, reviewed packages. An app definition never supplies a package or file name.
export function readPallattuPackage(name, { fromDirectory = process.cwd(), dependencies = [], version, searchDirs = [] } = {}) {
  if (version !== undefined && !supportedPallattuVersions.includes(version)) {
    throw new Error('Unsupported @pallattu/' + name + ' version: ' + version + '. Supported versions: ' + supportedPallattuVersions.join(', ') + '.');
  }
  const root = resolvePackageRoot(name, fromDirectory, searchDirs);
  if (!root) {
    const label = version ?? pallattuVersion;
    throw new Error('Install @pallattu/' + name + '@' + label + ' before enabling this pack.');
  }
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const installedVersion = manifest.version;
  const imported = manifest.dependencies ?? {};
  const expected = dependencies.map(dependency => '@pallattu/' + dependency);
  const validVersion = version ? installedVersion === version : supportedPallattuVersions.includes(installedVersion);
  if (manifest.name !== '@pallattu/' + name || !validVersion ||
      Object.keys(imported).length !== expected.length || expected.some(key => imported[key] !== installedVersion) ||
      ['optionalDependencies', 'peerDependencies'].some(key => Object.keys(manifest[key] ?? {}).length) ||
      manifest.bundleDependencies?.length || manifest.bundledDependencies?.length) {
    const label = version ?? supportedPallattuVersions.join(' or ');
    throw new Error('Expected the verified first-party dependency graph for @pallattu/' + name + '@' + label + '.');
  }
  return {
    root,
    version: installedVersion,
    esm: () => readFileSync(join(root, 'dist', 'index.es.js')),
    umd: () => readFileSync(join(root, 'dist', 'index.umd.cjs')),
    deckCss: () => readFileSync(join(root, 'dist', 'pallattu-deck.css'))
  };
}
