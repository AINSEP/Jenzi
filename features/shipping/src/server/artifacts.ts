import { createHash } from 'node:crypto';
import { ToolInputError } from '@jini-ai/core';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';
import { zipFolderFiles } from '@jini-ai/agent-plugins/folder-zip';
import { createShareFilePolicy } from '@jini-ai/devops/backup/site/share-file-policy';
import { checkTreePath } from '@jini-ai/cms/publish/content/file-tree-policy';
import { toSlug } from '@jini-ai/cms/html/site/slug';

const maxBytes = 4 * 1024 * 1024;
const filePolicy = createShareFilePolicy({
  checkTreePath, maxPathSegments: 32,
  redactSecretShapes: ({ text }, options) => redactSecretShapes({ text, policy: options ?? {} }),
});

function checkedFiles(source: Record<string, string>) {
  const aliases = new Map<string, string>();
  const files = new Set<string>();
  try {
    return Object.entries(source).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).flatMap(([path, text]) => {
      if (path.split('/').some(part => part.startsWith('.')) ||
          filePolicy.secretSharePath({ path }) || filePolicy.excludedSharePath({ path })) return [];
      filePolicy.claimSharePath({ path, directory: false, aliases, files });
      const bytes = Buffer.from(text);
      const credentialWarnings: { path: string; kind: string }[] = [];
      filePolicy.requireShareSecretFree({ path, bytes }, { credentialWarnings });
      if (credentialWarnings.length) throw new Error('Credential material in export.');
      return [{ path, bytes }];
    });
  } catch {
    throw new ToolInputError({ message: 'Shipping blocked by the export file or credential policy.' });
  }
}

/** The same stem is used inside a Content-Disposition header and as an npm name. */
export function sourceStem(name: string, id: string) {
  const slug = toSlug({ text: name }).slice(0, 80).replace(/-+$/, '');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) return 'jenzi-' + id.slice(0, 8);
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|node-modules|favicon)$/i.test(slug) ? 'jenzi-' + slug : slug;
}

export function packageSource(source: Record<string, string>, name: string) {
  const entries = checkedFiles(source);
  const files = entries.map(({ path, bytes }) => Object.defineProperty(new File([bytes], path), 'webkitRelativePath', {
    value: name + '/' + path,
  }));
  return zipFolderFiles({ files, maxBytes });
}

export const sourceManifestPath = 'jenzi-source.json';
const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

/** Same allowed files as the ZIP. File copies own the immutable bytes exposed to the uploader. */
export function sourceInventory(source: Record<string, string>, appId: string, revision: string) {
  const entries = checkedFiles(source);
  const bytesTotal = entries.reduce((total, { bytes }) => total + bytes.length, 0);
  if (bytesTotal > maxBytes) throw new ToolInputError({ message: 'The source exceeds the 4 MiB Ship limit.' });
  const metadata = entries.map(({ path, bytes }) => ({ path, bytes: bytes.length, sha256: sha256(bytes) }));
  const digest = sha256(JSON.stringify(metadata));
  const manifest = JSON.stringify({ format: 'jenzi-source-v1', appId, revision, digest, files: metadata }, null, 2) + '\n';
  const files = Object.freeze(entries.map(({ path, bytes }) => {
    const content = new File([bytes], path);
    return Object.freeze({ path, async load() {
      return { ok: true as const, bytes: new Uint8Array(await content.arrayBuffer()) };
    } });
  }));
  return Object.freeze({ revision, digest, bytesTotal, files, manifest });
}
