import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

/**
 * Every package the SDK's own expo/bundledNativeModules.json lists, at the versions it lists (what `npx expo install`
 * picks). `core` names are already installed by Jenzi at their own pins. All of them are offered from the start, and
 * expo-sdk.ts fetches one when an app needs it. An app adds anything else with workspace.add_package, and Metro decides
 * what resolves.
 */
export function expoGoDependencies(bundled: unknown, core: readonly string[]): Record<string, string> {
  const known = bundled && typeof bundled === 'object' && !Array.isArray(bundled) ? bundled as Record<string, unknown> : undefined;
  if (!known) throw new Error('Expo SDK has no readable bundledNativeModules.json.');
  const versions: Record<string, string> = {};
  for (const [name, version] of Object.entries(known)) {
    if (typeof version === 'string' && !core.includes(name)) versions[name] = version;
  }
  return versions;
}

/** The staged SDK's bundledNativeModules.json, or undefined before the SDK is installed. */
export async function readBundledModules(nodeModules: string): Promise<unknown> {
  try { return JSON.parse(await readFile(join(nodeModules, 'expo', 'bundledNativeModules.json'), 'utf8')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return undefined;
    throw error;
  }
}

async function readOfflineCatalog() {
  try {
    return (await import('./assets/expo/bundledNativeModules.json', { with: { type: 'json' } })).default;
  } catch (cause) {
    throw new Error('Offline Expo SDK catalog could not be loaded.', { cause });
  }
}

/** A phone may add packages before the owner downloads Expo. The linked-starter CI job checks
 * the offline copy against the exact expo package. After setup the SDK's own catalog wins. */
export async function sdkPackages(nodeModules: string, core: Readonly<Record<string, string>> = {}): Promise<Record<string, string>> {
  const bundled = await readBundledModules(nodeModules) ?? await readOfflineCatalog();
  return { ...expoGoDependencies(bundled, Object.keys(core)), ...core };
}

/** `names` plus the peers their installed copies require, as far as the SDK has them. npm would otherwise pick the newest
 * peer in range, not the SDK's. Before the SDK is installed there is no copy to read, so no peers are added.
 * `optional` adds the optional peers too: a package then works with them as it does when they are there. */
export async function withSdkPeers(nodeModules: string, names: readonly string[], sdk: Readonly<Record<string, string>>, optional = false) {
  const wanted = new Set(names.filter(name => Object.hasOwn(sdk, name)));
  // A Set also visits what is added while iterating, so peers of peers are included.
  for (const name of wanted) {
    let manifest;
    try { manifest = JSON.parse(await readFile(join(nodeModules, name, 'package.json'), 'utf8')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    for (const peer of Object.keys(manifest.peerDependencies ?? {})) {
      if ((optional || !manifest.peerDependenciesMeta?.[peer]?.optional) && Object.hasOwn(sdk, peer)) wanted.add(peer);
    }
  }
  return [...wanted];
}

async function configPluginEntry(nodeModules: string, name: string): Promise<boolean> {
  const dir = join(nodeModules, name);
  try {
    const plugin = await readFile(join(dir, 'app.plugin.js'), 'utf8');
    const target = /^\s*module\.exports\s*=\s*require\(['"](\.\/[^'"]+)['"]\);?\s*$/.exec(plugin)?.[1];
    if (!target) return false;
    const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
    if (typeof manifest.main !== 'string' || manifest['react-native'] || manifest.browser) return false;
    const entry = (path: string) => normalize(extname(path) ? path : path + '.js');
    return entry(target) === entry(manifest.main);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** Expo's compatibility catalog includes build tooling. A package whose app.plugin.js just
 * re-exports its main entry supplies a config plugin at the package root. Read that metadata
 * without running either entry. Packages with a separate runtime entry stay available.
 */
export async function sdkConfigPlugins(nodeModules: string, names: readonly string[]): Promise<string[]> {
  const checks = await Promise.all(names.map(name => configPluginEntry(nodeModules, name)));
  return names.filter((_, index) => checks[index]);
}

/**
 * Empty since 2026-12-16 (owner: no hand-written package lists). Kept only so development/phone-qa/gate.mts, which
 * another session owns, still loads; it now reports no package as excluded.
 */
export const expoGoExcluded: ReadonlySet<string> = new Set();
