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

type SkippedFile = { path: string; reason: string };

function checkedFiles(source: Record<string, string>, assets: AssetBytes = {}, metadata: AssetMetadata = {},
  initial: SkippedFile[] = [], strict = false) {
  const aliases = new Map<string, string>();
  const files = new Set<string>();
  const skipped = [...initial];
  const omitted = new Set(initial.map(({ path }) => path));
  const entries = [...new Set([...Object.keys(source), ...Object.keys(assets)])].sort().flatMap<{ path: string; bytes: Uint8Array; sha256?: string }>(path => {
    if (omitted.has(path)) return [];
    const skip = (reason: string) => {
      skipped.push({ path, reason });
      return [];
    };
    try {
      if (filePolicy.secretSharePath({ path })) return skip('The name looks like a credential file.');
      if (path.split('/').some(part => part.startsWith('.')) || filePolicy.excludedSharePath({ path })) {
        return skip('The export policy excludes this private or generated path.');
      }
      const bytes = assets[path] ?? Buffer.from(source[path]!);
      const credentialWarnings: { path: string; kind: string }[] = [];
      filePolicy.requireShareSecretFree({ path, bytes }, { credentialWarnings });
      if (credentialWarnings.length) throw new Error('The export policy detected credential material.');
      filePolicy.claimSharePath({ path, directory: false, aliases, files });
      return [{ path, bytes, sha256: metadata[path]?.sha256 }];
    } catch (error) {
      if (strict) throw new ToolInputError({ message: 'Shipping blocked by the export file or credential policy.' });
      return skip(error instanceof Error ? error.message : 'The export policy could not validate this path.');
    }
  });
  return { entries, skipped };
}

/** The same stem is used inside a Content-Disposition header and as an npm name. */
export function sourceStem(name: string, id: string) {
  const slug = toSlug({ text: name }).slice(0, 80).replace(/-+$/, '');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) return 'jenzi-' + id.slice(0, 8);
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|node-modules|favicon)$/i.test(slug) ? 'jenzi-' + slug : slug;
}

// jini-first: glue — the exported workflow selects npm's install command based on whether the app has its own lockfile.
const generatedWorkflow = `name: App checks
on: [push, pull_request]
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: '24'
      - name: Install dependencies
        run: |
          # Use the app's lockfile when it has one. Fresh exports have no lockfile.
          if [ -f package-lock.json ]; then
            npm ci --ignore-scripts
          else
            npm install --ignore-scripts
          fi
      - if: \${{ !cancelled() }}
        run: npm --ignore-scripts run check
      - if: \${{ !cancelled() }}
        run: npm --ignore-scripts run check:generated
      - if: \${{ !cancelled() }}
        run: npm --ignore-scripts test
      - if: \${{ !cancelled() }}
        run: npm --ignore-scripts run build
`;

export async function packageSource(source: Record<string, string>, name: string, assets?: AssetBytes, omissions?: SkippedFile[],
  check?: (skipped: SkippedFile[], included: ReadonlySet<string>) => Promise<void>, generatedCi = false) {
  const { entries, skipped } = checkedFiles(source, assets, undefined, omissions);
  await check?.(skipped, new Set(entries.map(({ path }) => path)));
  // The workflow is fixed download metadata. Saved project dotfiles still go through the export filter.
  if (generatedCi) entries.push({ path: '.github/workflows/checks.yml', bytes: Buffer.from(generatedWorkflow) });
  const files = entries.map(({ path, bytes }) => Object.defineProperty(new File([bytes as Uint8Array<ArrayBuffer>], path), 'webkitRelativePath', {
    value: name + '/' + path,
  }));
  return { archive: await zipFolderFiles({ files, maxBytes: zip32MaxBytes }), skipped };
}

export const sourceManifestPath = 'jenzi-source.json';
const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

/** Same allowed files as the ZIP. Retain the reviewed byte buffers for the uploader. */
export function sourceInventory(source: Record<string, string>, appId: string, revision: string,
  assets?: AssetBytes, assetMetadata?: AssetMetadata, omissions?: SkippedFile[]) {
  if (Object.keys(assets ?? {}).some(path => !assetMetadata?.[path]?.sha256)) {
    throw new ToolInputError({ message: 'A saved asset is missing its revision digest.' });
  }
  const checked = checkedFiles(source, assets, assetMetadata, omissions, assets === undefined && omissions === undefined);
  const { skipped } = checked;
  const entries = checked.entries.filter(({ path, bytes }) => {
    if (bytes.length <= githubFileBytes) return true;
    skipped.push({ path, reason: 'GitHub accepts files up to 100 MiB each.' });
    return false;
  });
  const bytesTotal = entries.reduce((total, { bytes }) => total + bytes.length, 0);
  const metadata = entries.map(entry => ({ path: entry.path, bytes: entry.bytes.length, sha256: entry.sha256 ?? sha256(entry.bytes) }));
  const digest = sha256(JSON.stringify(metadata));
  const manifest = JSON.stringify({ format: 'jenzi-source-v1', appId, revision, digest, files: metadata }, null, 2) + '\n';
  const files = Object.freeze(entries.map(({ path, bytes }) => Object.freeze({ path, async load() {
    return { ok: true as const, bytes };
  } })));
  return Object.freeze({ revision, digest, bytesTotal, files, manifest, skipped });
}
