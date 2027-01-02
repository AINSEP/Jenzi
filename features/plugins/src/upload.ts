import { z } from 'zod';
import { PluginError } from './errors.ts';
import { fileTooLarge, installableFiles, MANIFEST_FILENAME, notText, packageLimits, parseManifest, validatePackage } from './manifest.ts';
import type { PluginPackage } from './types.ts';

const picked = z.object({ confirmed: z.literal(true), upload: z.object({
  manifestRaw: z.string(), files: z.record(z.string(), z.string()),
}).strict() }).strict();

/** Read only declared text assets. Other files in the picker never enter the request. */
export async function preparePluginUpload(files: readonly File[]) {
  const root = files[0]?.webkitRelativePath.split('/')[0] + '/';
  const selected = new Map(files.filter(file => file.webkitRelativePath.startsWith(root))
    .map(file => [file.webkitRelativePath.slice(root.length), file]));
  async function read(path: string) {
    const file = selected.get(path);
    if (!file) throw new PluginError('missing-file', `Missing required file ${path}.`);
    if (file.size > packageLimits.maxFileBytes) throw fileTooLarge(path);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
    catch { throw notText(path); }
  }
  const manifestRaw = await read(MANIFEST_FILENAME);
  const manifest = parseManifest(manifestRaw);
  const assets: Record<string, string> = Object.create(null);
  for (const path of installableFiles(manifest)) assets[path] = await read(path);
  const upload = { manifestRaw, files: assets };
  validatePackage(upload);
  return { name: manifest.name, version: manifest.version, upload };
}

/** Browser input is untrusted. The registry also validates before writing the plugin. */
export function confirmedPluginUpload(input: unknown): PluginPackage {
  const parsed = picked.safeParse(input);
  if (!parsed.success) throw new PluginError('invalid-input', 'Review and confirm a plugin folder before uploading.');
  const { upload } = parsed.data;
  const { files } = validatePackage(upload);
  if (Object.keys(files).length !== Object.keys(upload.files).length) {
    throw new PluginError('missing-file', 'The upload must contain exactly the required plugin files.');
  }
  return upload;
}
