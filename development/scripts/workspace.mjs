import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export const sourceExtension = /\.[cm]?[jt]sx?$/;
const ignoredDirectories = new Set(['node_modules', 'dist', 'build', 'coverage', 'vendor']);

export function contains(directory, path) {
  const child = relative(directory, path);
  return child !== '..' && !child.startsWith('..' + sep) && !isAbsolute(child);
}

// Jenzi uses a top-level packages list with explicit paths or a final single-level '*'.
function workspacePatterns(source) {
  const patterns = [];
  let inList = false;
  for (const [index, line] of source.split(/\r?\n/).entries()) {
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    // Recognize only the reviewed release policy above packages. Keep rejecting unknown YAML.
    if (!inList && (line === 'minimumReleaseAge: 20160' || line === "minimumReleaseAgeExclude: ['@jini-ai/*']")) continue;
    if (!inList && /^packages:\s*(?:#.*)?$/.test(line)) {
      inList = true;
      continue;
    }
    const value = /^ +-[ \t]+(?:"([^"]+)"|'([^']+)'|([^\s#]+))\s*(?:#.*)?$/.exec(line);
    const pattern = value?.slice(1).find(Boolean);
    if (!inList || !pattern || !/^(?:[\w.-]+\/)*(?:[\w.-]+|\*)$/.test(pattern)
      || pattern.split('/').some(part => part === '.' || part === '..')) {
      throw new Error(`Unsupported pnpm-workspace.yaml syntax on line ${index + 1}`);
    }
    patterns.push(pattern);
  }
  if (!patterns.length) throw new Error('pnpm-workspace.yaml has no package patterns');
  return patterns;
}

export function workspacePackages(root) {
  const directories = new Set();
  const patterns = workspacePatterns(readFileSync(resolve(root, 'pnpm-workspace.yaml'), 'utf8'));
  // Package placement is the policy. Removing the workspace glob cannot hide a feature.
  for (const pattern of new Set([...patterns, 'features/*'])) {
    if (!pattern.endsWith('*')) {
      directories.add(resolve(root, pattern));
      continue;
    }
    const parent = resolve(root, pattern.slice(0, -1));
    if (!existsSync(parent)) continue;
    if (!contains(root, realpathSync(parent))) throw new Error(`Workspace glob points outside Jenzi: ${pattern}`);
    for (const entry of readdirSync(parent, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || ignoredDirectories.has(entry.name)) continue;
      const path = resolve(parent, entry.name);
      if ((entry.isDirectory() || (entry.isSymbolicLink() && existsSync(path) && statSync(path).isDirectory()))
        && existsSync(resolve(path, 'package.json'))) directories.add(path);
    }
  }
  const packages = new Map();
  for (const directory of [...directories].sort()) {
    const path = realpathSync(directory);
    const manifestPath = realpathSync(resolve(path, 'package.json'));
    if (!contains(root, path) || !contains(root, manifestPath)) throw new Error(`Workspace package points outside Jenzi: ${directory}`);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (typeof manifest.name !== 'string' || !manifest.name) throw new Error(`Missing workspace package name: ${directory}`);
    if (packages.has(manifest.name)) throw new Error(`Duplicate workspace package name: ${manifest.name}`);
    const kind = contains(resolve(root, 'features'), directory) ? 'feature'
      : contains(resolve(root, 'apps'), directory) ? 'app' : manifest.jenzi?.kind;
    packages.set(manifest.name, { name: manifest.name, kind, path, manifest });
  }
  return [...packages.values()].sort((a, b) => b.path.length - a.path.length);
}

export function* sourceFiles(directory) {
  if (!existsSync(directory)) return;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory() && !entry.name.startsWith('.') && !ignoredDirectories.has(entry.name)) yield* sourceFiles(path);
    if (entry.isFile() && sourceExtension.test(entry.name)) yield path;
  }
}
