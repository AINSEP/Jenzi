import { open } from 'node:fs/promises';
import { AgentPluginError } from './errors.ts';
import yauzl from 'yauzl';
import { AgentPluginArchiveAdmissionError, createYauzlAgentPluginArchiveReader,
  type ArchiveAdmissionError, type ValidatedPluginArchive } from '@jini-ai/agent-plugins/lifecycle/yauzl';
import type { AgentPluginErrorCode } from './errors.ts';

/** Jini's own install limits (@jini-ai/agent-plugins/lifecycle refuses anything larger). The ZIP reader needs
 * bounds so a small archive cannot expand without end; Jenzi adds none of its own. */
export const zipLimits = { maxArchiveBytes: 32 * 1024 * 1024, maxEntries: 4096,
  maxEntryBytes: 16 * 1024 * 1024, maxTotalEntryBytes: 64 * 1024 * 1024 };
export const maxZipBytes = zipLimits.maxArchiveBytes;
export const zipSizeError = () => new AgentPluginError('AGENT_PLUGIN_TOO_LARGE', 'Agent plugin ZIP files must be 32 MiB or smaller.');

export async function readLocalZip(path: string) {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new AgentPluginError('AGENT_PLUGIN_INVALID_MANIFEST', 'Pass a plugin folder or a .zip file.');
    if (info.size > maxZipBytes) throw zipSizeError();
    // One byte past the reported size, to notice a file that grew.
    const buffer = Buffer.allocUnsafe(info.size + 1);
    let size = 0;
    while (size <= info.size) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
      if (!bytesRead) return buffer.subarray(0, size);
      size += bytesRead;
    }
    throw zipSizeError();
  } finally { await file.close(); }
}

const archiveReader = createYauzlAgentPluginArchiveReader({ yauzl }, {
  ...zipLimits, maxNameBytes: 4096, maxManifestBytes: 128_000,
});
const admissionCodes: Record<ArchiveAdmissionError, AgentPluginErrorCode> = {
  'unsafe-entry': 'AGENT_PLUGIN_UNSAFE_ARCHIVE',
  'invalid-archive': 'AGENT_PLUGIN_INVALID_MANIFEST',
  'missing-manifest': 'AGENT_PLUGIN_INVALID_MANIFEST',
  'limit-exceeded': 'AGENT_PLUGIN_TOO_LARGE',
};

export async function withValidatedZip<T>(bytes: Uint8Array, run: (archive: ValidatedPluginArchive) => Promise<T>): Promise<T> {
  if (bytes.byteLength > maxZipBytes) throw zipSizeError();
  try {
    const archive = await archiveReader.open({ archive: bytes });
    try { return await run(archive); }
    finally { archive.close(); }
  } catch (error) {
    if (!(error instanceof AgentPluginArchiveAdmissionError)) throw error;
    throw new AgentPluginError(admissionCodes[error.code], error.message, { cause: error });
  }
}
