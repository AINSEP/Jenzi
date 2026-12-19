import { open } from 'node:fs/promises';
import { AgentPluginError } from './errors.ts';
import yauzl from 'yauzl';
import { AgentPluginArchiveAdmissionError, createYauzlAgentPluginArchiveReader,
  type ArchiveAdmissionError, type ValidatedPluginArchive } from '@jini-ai/agent-plugins/lifecycle/yauzl';
import type { AgentPluginErrorCode } from './errors.ts';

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

const archiveReader = createYauzlAgentPluginArchiveReader({ yauzl }, {
  maxArchiveBytes: maxZipBytes, maxEntries: 1500, maxNameBytes: 4096,
  maxManifestBytes: 128_000, maxEntryBytes: 1_210_000, maxTotalEntryBytes: 7_200_000,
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
