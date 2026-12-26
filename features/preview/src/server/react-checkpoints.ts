import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, unlink } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gzip as gzipBytes, gunzip as gunzipBytes } from 'node:zlib';
import { join, relative } from 'node:path';
import { createGuardedFileReader, createNodeGuardedReaderFilesystem, resolvePathWithin, writeFileAtomicAsync } from '@jini-ai/platform/fs';
import type { ActiveReactFrame, ReactPreviewArtifact } from '../contract.ts';

const maxFrameBytes = 8 * 1024 * 1024;
const maxRetainedBytes = 64 * 1024 * 1024;
const gzip = promisify(gzipBytes);
const gunzip = promisify(gunzipBytes);
const frameSize = (row: ActiveReactFrame) => row.expandedBytes ?? row.bytes;
const sha256 = /^[a-f0-9]{64}$/;
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const filename = ({ appId, key, digest, expandedBytes }: ActiveReactFrame) => `${appId}.${key}.${digest}.html${expandedBytes === undefined ? '' : '.gz'}`;
type Rows = Record<string, ActiveReactFrame>;

/** Last-shown HTML is private profile data, never part of the served Expo tree. Caller holds publish.lock. */
export function createReactCheckpoints(profile: string, isAppId: (id: string) => boolean, shellStaticRoot?: string) {
  const directoryName = 'react-previews';
  const root = join(profile, directoryName);
  const reader = createGuardedFileReader({ rootPath: root, denyRules: { segments: new Set(), filenamePatterns: [] },
    filesystem: createNodeGuardedReaderFilesystem({}),
    limits: { maxFileBytes: maxFrameBytes, binarySniffBytes: 1024, maxListedFiles: 1, maxWalkDepth: 1, maxWalkEntries: 1 },
  }, { descriptorRead: { exactMode: 0o600, rejectGrowth: true } });

  function valid(id: string, row: ActiveReactFrame | undefined): row is ActiveReactFrame {
    return Boolean(row?.version === 1 && isAppId(id) && row.appId === id && typeof row.key === 'string' && isAppId(row.key) &&
      typeof row.revision === 'string' && sha256.test(row.revision) && typeof row.digest === 'string' && sha256.test(row.digest) &&
      Number.isSafeInteger(row.bytes) && row.bytes > 0 && row.bytes <= maxFrameBytes &&
      (row.expandedBytes === undefined || Number.isSafeInteger(row.expandedBytes) &&
        row.expandedBytes > maxFrameBytes && row.expandedBytes <= maxRetainedBytes));
  }

  async function privateDestination() {
    const path = join(await realpath(profile), directoryName);
    if (shellStaticRoot) {
      // Vite serves public assets without applying its normal filesystem deny rules.
      for (const candidate of [shellStaticRoot, join(shellStaticRoot, 'public')]) {
        const root = await realpath(candidate).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT' || candidate === shellStaticRoot) throw error;
        });
        if (root) {
          const segment = relative(root, path);
          if (!segment || resolvePathWithin({ root, segment })) throw new Error('React preview storage is inside a served directory.');
        }
      }
    }
    return path;
  }

  async function privateDirectory() {
    return (await lstat(root)).isDirectory() && await realpath(root) === await privateDestination();
  }

  async function stage(id: string, frame: ReactPreviewArtifact, rows: Rows) {
    const size = Buffer.byteLength(frame.html);
    if (!size || size > maxRetainedBytes) throw new Error('React preview exceeds the restart frame budget.');
    const compressed = size > maxFrameBytes;
    let total = size;
    for (const [other, record] of Object.entries(rows)) if (other !== id && valid(other, record)) total += frameSize(record);
    if (total > maxRetainedBytes) throw new Error('React preview restart storage is full.');
    const text = Buffer.from(frame.html);
    const content = compressed ? await gzip(text) : text;
    if (content.byteLength > maxFrameBytes) throw new Error('React preview exceeds the restart frame budget.');
    const row: ActiveReactFrame = { version: 1, appId: id, key: frame.key, revision: frame.revision, digest: digest(content),
      bytes: content.byteLength, ...(compressed && { expandedBytes: size }) };
    if (!valid(id, row)) throw new Error('Invalid React preview identity.');
    const prior = rows[id];
    if (valid(id, prior) && prior.key === row.key && prior.revision === row.revision && prior.digest === row.digest && prior.bytes === row.bytes &&
        prior.expandedBytes === row.expandedBytes) return;
    await privateDestination();
    await mkdir(root, { mode: 0o700, recursive: true });
    if (!await privateDirectory()) throw new Error('Invalid React preview storage directory.');
    await writeFileAtomicAsync({ filePath: join(root, filename(row)), content }, { mode: 0o600, refuseSymlink: true });
    return row;
  }

  async function restore(rows: Rows, isLiveReact: (id: string) => Promise<boolean>, onFailure?: (error: unknown) => void) {
    const seeds = new Map<string, ReactPreviewArtifact | { error: string }>();
    let remaining = maxRetainedBytes;
    const available = await privateDirectory().catch(() => false);
    for (const [id, row] of Object.entries(rows)) {
      if (!isAppId(id) || !await isLiveReact(id)) continue;
      try {
        if (!available || !valid(id, row) || frameSize(row) > remaining) throw new Error('Invalid React preview record.');
        const bytes = await reader.withGuardedBinaryStream({ relativePath: filename(row), maxBytes: row.bytes,
          async consume({ length, chunks }) {
            if (length !== row.bytes) throw new Error('React preview size changed.');
            remaining -= frameSize(row);
            const content = Buffer.alloc(length);
            let offset = 0;
            for await (const chunk of chunks) { content.set(chunk, offset); offset += chunk.length; }
            return content;
          },
        });
        if (digest(bytes) !== row.digest) throw new Error('React preview digest changed.');
        const html = row.expandedBytes === undefined ? bytes : await gunzip(bytes, { maxOutputLength: row.expandedBytes });
        if (html.byteLength !== frameSize(row)) throw new Error('React preview expanded size changed.');
        seeds.set(id, { key: row.key, revision: row.revision, html: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(html) });
      } catch (error) {
        onFailure?.(new Error('A saved React preview could not be restored.', { cause: error }));
        seeds.set(id, { error: 'The saved React preview is unavailable.' });
      }
    }
    return seeds;
  }

  async function sweep(rows: Rows) {
    if (!await privateDirectory().catch(() => false)) return;
    const retained = new Set(Object.entries(rows).flatMap(([id, row]) => valid(id, row) ? [filename(row)] : []));
    for (const entry of await readdir(root, { withFileTypes: true })) {
      // The private directory is dedicated to ours and Jini's temporary blobs.
      if ((entry.isFile() || entry.isSymbolicLink()) && !retained.has(entry.name)) await unlink(join(root, entry.name));
    }
  }

  return { stage, restore, sweep };
}
