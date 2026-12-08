import JSZip from 'jszip';
import { open } from 'node:fs/promises';
import { AgentPluginError } from './errors.ts';
import type { AgentPluginArchiveEntry, AgentPluginArchiveReaderPort } from '@jini-ai/core/contracts/site/agent-plugins-lifecycle';

export const maxZipBytes = 512_000;
export const zipSizeError = () => new AgentPluginError('AGENT_PLUGIN_TOO_LARGE', 'Agent plugin ZIP files must be 512,000 bytes or smaller.');

export async function readLocalZip(path: string) {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new AgentPluginError('AGENT_PLUGIN_INVALID_MANIFEST', 'Pass a plugin folder or a .zip file.');
    if (info.size > maxZipBytes) throw zipSizeError();
    const buffer = Buffer.allocUnsafe(maxZipBytes + 1);
    let size = 0;
    while (size <= maxZipBytes) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
      if (!bytesRead) return buffer.subarray(0, size);
      size += bytesRead;
    }
    throw zipSizeError();
  } finally { await file.close(); }
}

/** jszip stores a symlink as a file whose unix mode is S_IFLNK; the target is the file's content. */
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

/** Reads a plugin ZIP for Jini's installer. Names are the raw ones: jszip's sanitised name would hide `../`. */
export const jszipArchiveReader: AgentPluginArchiveReaderPort = {
  async *entries({ archive }) {
    const zip = await JSZip.loadAsync(archive);
    for (const file of Object.values(zip.files) as (JSZip.JSZipObject & { unsafeOriginalName?: string })[]) {
      const entryPath = file.unsafeOriginalName ?? file.name;
      if (file.dir) { yield { kind: 'directory', entryPath } satisfies AgentPluginArchiveEntry; continue; }
      if (typeof file.unixPermissions === 'number'
        && (file.unixPermissions & S_IFMT) === S_IFLNK) {
        yield { kind: 'symlink', entryPath, linkTarget: await file.async('string') };
        continue;
      }
      const bytes = await file.async('uint8array');
      yield { kind: 'file', entryPath, declaredSize: bytes.byteLength,
        executable: typeof file.unixPermissions === 'number' && (file.unixPermissions & 0o111) !== 0,
        openReadStream: () => (async function* () { yield bytes; })() };
    }
  },
};

/** Text of one file in a ZIP (for the manifest preflight), or undefined when it is absent. */
export async function readZipText(archive: Uint8Array, path: string): Promise<string | undefined> {
  const zip = await JSZip.loadAsync(archive);
  return zip.file(path)?.async('string');
}
