/**
 * Size limit for one assistant workspace.write_files call. The model generates a whole call before the
 * engine reports anything, so one huge call looks like a stalled run (the three-minute inactivity limit
 * ended the first Stillwave build). A limit with a clear message teaches the assistant to save in steps.
 */
export const maxAgentBatchBytes = 48_000;
export const maxAgentBatchFiles = 10;

export function agentWriteBatchError(entries: readonly unknown[]): string | undefined {
  let bytes = 0;
  for (const entry of entries) {
    const content = (entry as { content?: unknown } | null)?.content;
    if (typeof content === 'string') bytes += Buffer.byteLength(content);
  }
  if (bytes <= maxAgentBatchBytes && entries.length <= maxAgentBatchFiles) return undefined;
  return `This save has ${entries.length} files and ${Math.ceil(bytes / 1000)} KB, over the limit of ${maxAgentBatchFiles} files and ` +
    `${Math.round(maxAgentBatchBytes / 1000)} KB for one workspace.write_files call. Nothing was saved. Save in steps instead: first core/ ` +
    'and the smallest screen that builds, then add more files in further calls (each call keeps the files already saved). Small calls ' +
    'also show progress, while one huge call can run out the engine inactivity limit.';
}
