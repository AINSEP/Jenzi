import { createHash } from 'node:crypto';
import { ToolInputError } from '@jini-ai/core';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';
import { zipFolderFiles } from '@jini-ai/agent-plugins/folder-zip';
import { createShareFilePolicy } from '@jini-ai/devops/backup/site/share-file-policy';
import { checkTreePath } from '@jini-ai/cms/publish/content/file-tree-policy';
import { toSlug } from '@jini-ai/cms/html/site/slug';

// Jini's folder ZIP writes 32-bit sizes and offsets.
const zip32MaxBytes = 0xffffffff;
const githubFileBytes = 100 * 1024 * 1024;
type AssetBytes = Readonly<Record<string, Uint8Array>>;
type AssetMetadata = Readonly<Record<string, { sha256: string }>>;
const filePolicy = createShareFilePolicy({
  checkTreePath, maxPathSegments: 32,
  redactSecretShapes: ({ text }, options) => redactSecretShapes({ text, policy: options ?? {} }),
});

function checkedFiles(source: Record<string, string>, assets: AssetBytes = {}, metadata: AssetMetadata = {}) {
  const aliases = new Map<string, string>();
  const files = new Set<string>();
  try {
    return [...new Set([...Object.keys(source), ...Object.keys(assets)])].sort().flatMap(path => {
      if (path.split('/').some(part => part.startsWith('.')) ||
          filePolicy.secretSharePath({ path }) || filePolicy.excludedSharePath({ path })) {
        if (Object.hasOwn(assets, path)) throw new ToolInputError({ message: `Cannot export ${path}: excluded by the export file or credential policy.` });
        return [];
      }
      const bytes = assets[path] ?? Buffer.from(source[path]!);
      try {
        filePolicy.claimSharePath({ path, directory: false, aliases, files });
        const credentialWarnings: { path: string; kind: string }[] = [];
        filePolicy.requireShareSecretFree({ path, bytes }, { credentialWarnings });
        if (credentialWarnings.length) throw new Error('Credential material in export.');
      } catch (error) {
        if (Object.hasOwn(assets, path)) throw new ToolInputError({ message: `Cannot export ${path}: ${(error as Error).message}` });
        throw error;
      }
      return [{ path, bytes, sha256: metadata[path]?.sha256 }];
    });
  } catch (error) {
    if (error instanceof ToolInputError) throw error;
    throw new ToolInputError({ message: 'Shipping blocked by the export file or credential policy.' });
  }
}

/** The same stem is used inside a Content-Disposition header and as an npm name. */
export function sourceStem(name: string, id: string) {
  const slug = toSlug({ text: name }).slice(0, 80).replace(/-+$/, '');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) return 'jenzi-' + id.slice(0, 8);
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|node-modules|favicon)$/i.test(slug) ? 'jenzi-' + slug : slug;
}

export function packageSource(source: Record<string, string>, name: string, assets?: AssetBytes) {
  const entries = checkedFiles(source, assets);
  const files = entries.map(({ path, bytes }) => Object.defineProperty(new File([bytes as Uint8Array<ArrayBuffer>], path), 'webkitRelativePath', {
    value: name + '/' + path,
  }));
  return zipFolderFiles({ files, maxBytes: zip32MaxBytes });
}

export const sourceManifestPath = 'jenzi-source.json';
const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

/** Same allowed files as the ZIP. Retain the reviewed byte buffers for the uploader. */
export function sourceInventory(source: Record<string, string>, appId: string, revision: string,
  assets?: AssetBytes, assetMetadata?: AssetMetadata) {
  if (Object.keys(assets ?? {}).some(path => !assetMetadata?.[path]?.sha256)) {
    throw new ToolInputError({ message: 'A saved asset is missing its revision digest.' });
  }
  if (Object.values(assets ?? {}).some(bytes => bytes.length > githubFileBytes)) {
    throw new ToolInputError({ message: 'GitHub accepts files up to 100 MiB each.' });
  }
  const entries = checkedFiles(source, assets, assetMetadata);
  const bytesTotal = entries.reduce((total, { bytes }) => total + bytes.length, 0);
  const metadata = entries.map(entry => ({ path: entry.path, bytes: entry.bytes.length, sha256: entry.sha256 ?? sha256(entry.bytes) }));
  const digest = sha256(JSON.stringify(metadata));
  const manifest = JSON.stringify({ format: 'jenzi-source-v1', appId, revision, digest, files: metadata }, null, 2) + '\n';
  const files = Object.freeze(entries.map(({ path, bytes }) => Object.freeze({ path, async load() {
    return { ok: true as const, bytes };
  } })));
  return Object.freeze({ revision, digest, bytesTotal, files, manifest });
}
