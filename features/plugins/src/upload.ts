import { z } from 'zod';
import { PluginError } from './errors.ts';
import { declaredFiles, isContainedPath, MANIFEST_FILENAME, parseManifest } from './manifest.ts';
import type { PluginPackage } from './types.ts';

const requestBytes = 512_000;
const tooLarge = () => new PluginError('invalid-input', 'This upload exceeds the 512,000-byte request limit. Install from a local folder instead.');
const picked = z.object({ confirmed: z.literal(true), upload: z.object({
  manifestRaw: z.string(), files: z.record(z.string(), z.string()),
}).strict() }).strict();

function entries(manifestRaw: string) {
  const manifest = parseManifest(manifestRaw);
  const paths = declaredFiles(manifest);
  for (const path of paths) {
    if (!isContainedPath(path) || path === MANIFEST_FILENAME || path.split('/').some(part => part.startsWith('.') || part === 'node_modules')) {
      throw new PluginError('path-escape', 'A plugin asset must be a plain, visible file inside the selected folder.');
    }
  }
  return { manifest, paths };
}

/** Read only declared text assets. Other files in the picker never enter the request. */
export async function preparePluginUpload(files: readonly File[]) {
  const root = files[0]?.webkitRelativePath.split('/')[0] + '/';
  const selected = new Map(files.filter(file => file.webkitRelativePath.startsWith(root))
    .map(file => [file.webkitRelativePath.slice(root.length), file]));
  let size = 0;
  async function read(path: string) {
    const file = selected.get(path);
    if (!file) throw new PluginError('missing-file', `Missing required file ${path}.`);
    size += file.size;
    if (size > requestBytes) throw tooLarge();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
    catch { throw new PluginError('invalid-input', `Could not read ${path} as UTF-8 text.`); }
  }
  const manifestRaw = await read(MANIFEST_FILENAME);
  const { manifest, paths } = entries(manifestRaw);
  const assets: Record<string, string> = Object.create(null);
  for (const path of paths) assets[path] = await read(path);
  const upload = { manifestRaw, files: assets };
  const body = JSON.stringify({ tool: 'plugins.install', input: { confirmed: true, upload } });
  if (new TextEncoder().encode(body).length > requestBytes) throw tooLarge();
  return { name: manifest.name, version: manifest.version, upload };
}

/** Browser input is untrusted. The registry also validates before writing its disabled copy. */
export function confirmedPluginUpload(input: unknown): PluginPackage {
  const parsed = picked.safeParse(input);
  if (!parsed.success) throw new PluginError('invalid-input', 'Review and confirm a plugin folder before uploading.');
  const { upload } = parsed.data;
  const { paths } = entries(upload.manifestRaw);
  if (paths.length !== Object.keys(upload.files).length || paths.some(path => !Object.hasOwn(upload.files, path))) {
    throw new PluginError('missing-file', 'The upload must contain exactly the required plugin files.');
  }
  return upload;
}
