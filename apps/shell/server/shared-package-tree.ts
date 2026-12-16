import { realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

type Shared = Readonly<Record<string, string>>;
type Package = { name?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>; peerDependenciesMeta?: Record<string, unknown> };
type Lock = { lockfileVersion: number; packages: Record<string, Package>; dependencies?: unknown };

// Metro supplies these edges from the single SDK tree. They are not installation
// requirements in the app-local lock, even when a library declares them as peers.
function removeSharedEdges(pkg: Package, shared: Shared) {
  for (const group of [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.peerDependencies, pkg.peerDependenciesMeta]) {
    if (!group) continue;
    for (const name of Object.keys(group)) if (Object.hasOwn(shared, name)) delete group[name];
  }
}

export function appManifest(text: string, shared: Shared) {
  const pkg: Package = JSON.parse(text);
  removeSharedEdges(pkg, shared);
  return JSON.stringify(pkg);
}

/** Filter both a previous lock before reuse and npm's newly resolved tree before publishing.
 * Nested paths belong to their containing package, so removing a parent removes its subtree too. */
export function appLock(text: string, shared: Shared) {
  const lock: Lock = JSON.parse(text);
  const removed = new Set<string>();
  const discarded = new Set<string>();
  if (!lock.packages) return { text, removed };
  for (const path of Object.keys(lock.packages).sort()) {
    const entry = lock.packages[path]!;
    const parent = path.lastIndexOf('/node_modules/');
    const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
    const nested = parent >= 0 && discarded.has(path.slice(0, parent));
    if (nested || path && (Object.hasOwn(shared, name) || entry.name && Object.hasOwn(shared, entry.name))) {
      if (!nested) removed.add(path);
      discarded.add(path);
      delete lock.packages[path];
    } else {
      removeSharedEdges(entry, shared);
    }
  }
  // Version 2 repeats the graph under dependencies. Keep one authoritative v3 tree.
  if (lock.lockfileVersion === 2) {
    delete lock.dependencies;
    lock.lockfileVersion = 3;
  }
  return { text: JSON.stringify(lock, null, 2) + '\n', removed };
}

/** Work only in the unpublished npm stage. Never follow a lockfile path outside that tree. */
export async function removeSharedPackages(staging: string, lock: string, shared: Shared) {
  const { text, removed } = appLock(lock, shared);
  const root = await realpath(staging);
  for (const path of removed) {
    if (!path.startsWith('node_modules/') || path.includes('\\') || path.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new Error('Invalid package path in the app lockfile.');
    }
    const target = join(root, path);
    try {
      if (await realpath(target) !== target) throw new Error('Unexpected link in the app package tree.');
      await rm(target, { recursive: true, force: true });
    } catch (error) {
      // npm records optional packages for platforms other than the current one.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  await writeFile(join(staging, 'package-lock.json'), text);
  // npm's disposable cache describes the original, unfiltered installation.
  await rm(join(staging, 'node_modules/.package-lock.json'), { force: true });
}
