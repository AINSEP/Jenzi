/**
 * Size limit for one assistant workspace.write_files call. The model generates a whole call before the
 * engine reports anything, so one huge call looks like a stalled run (the three-minute inactivity limit
 * ended the first Stillwave build). A limit with a clear message teaches the assistant to save in steps.
 */
export const maxAgentBatchBytes = 48_000;
export const maxAgentBatchFiles = 25;

export function agentWriteBatchError(entries: readonly unknown[]): string | undefined {
  let bytes = 0;
  for (const entry of entries) {
    const content = (entry as { content?: unknown } | null)?.content;
    if (typeof content === 'string') bytes += Buffer.byteLength(content);
  }
  if (bytes <= maxAgentBatchBytes && entries.length <= maxAgentBatchFiles) return undefined;
  return `This call has ${entries.length} files (${Math.ceil(bytes / 1000)} KB of text). One workspace.write_files call takes at most ` +
    `${maxAgentBatchFiles} files and ${Math.round(maxAgentBatchBytes / 1000)} KB of text, so nothing was saved. Save in several batches: ` +
    'first core/ and the smallest screen that builds, then more files in further calls (each call keeps the files already saved). ' +
    'Keep one component per file: never merge screens into one file to fit, add another batch instead.';
}
