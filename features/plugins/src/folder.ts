import { dirname, resolve } from 'node:path';
import { PluginPackagePathError, readPluginPackageFiles } from '@jini-ai/plugins/host/node';
import { PluginError } from './errors.ts';
import { MANIFEST_FILENAME, declaredFiles, parseManifest } from './manifest.ts';
import type { PluginPackage } from './types.ts';

/** Project Jini's bounded, no-symlink listing onto Jenzi's manifest and declared HTML assets. */
export async function readPluginFolder(dir: string): Promise<PluginPackage> {
  const rootDir = resolve(dir);
  const listing = await readPluginPackageFiles({ input: { rootDir, containerDir: dirname(rootDir) } }).catch(error => {
    if (error instanceof PluginPackagePathError) throw new PluginError('path-escape', 'Use a plain plugin folder.');
    throw error;
  });
  if (listing.truncated) throw new PluginError('install-failed', 'The plugin folder is too large to read.');
  const entries = new Map(listing.files.map(file => [file.relativePath, file]));
  const linked = listing.files.filter(file => file.omitted === 'symlink').map(file => file.relativePath);
  const read = (path: string) => {
    if (linked.some(link => path === link || path.startsWith(`${link}/`))) {
      throw new PluginError('path-escape', `'${path}' uses a symbolic link.`);
    }
    return entries.get(path)?.content;
  };
  const manifestRaw = read(MANIFEST_FILENAME);
  if (manifestRaw == null) throw new PluginError('invalid-manifest', `No readable ${MANIFEST_FILENAME} in that folder.`);
  const manifest = parseManifest(manifestRaw);
  const files = Object.fromEntries(declaredFiles(manifest).map(path => {
    const content = read(path);
    if (content == null) throw new PluginError('missing-file', `Declared file '${path}' is missing or could not be read.`);
    return [path, content];
  }));
  return { manifestRaw, files };
}
