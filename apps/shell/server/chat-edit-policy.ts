import { lstat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';

/** Like the local-access latch, any existing file means restricted, even if its contents are damaged. */
export async function chatEditPolicy(dataDir: string) {
  const filePath = join(dataDir, 'disable-jenzi-chat-edits.json');
  const disabled = await lstat(filePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  let enabled = !disabled;
  let active = 0;
  let saving = false;
  const get = () => ({ enabled });
  return {
    get,
    // A native CLI already running with write access cannot be downgraded in place.
    begin() {
      if (saving) throw new ToolInputError({ message: 'Jenzi is saving chat permissions. Try again shortly.' });
      active++;
      return { readOnly: !enabled, release() { active--; } };
    },
    async set({ enabled: next, previous }: Record<string, unknown>) {
      if (active) throw new ToolInputError({ message: 'Wait for the current Jenzi-wide chat to finish, then try again.' });
      if (saving || previous !== enabled || typeof next !== 'boolean') {
        throw new ToolInputError({ message: 'Check the current chat permission and try again.' });
      }
      if (next === enabled) return get();
      saving = true;
      try {
        if (next) await unlink(filePath);
        else await writeJsonFileAtomicAsync({ filePath, data: { enabled: false } }, { mode: 0o600 });
        enabled = next;
        return get();
      } finally { saving = false; }
    },
  };
}
