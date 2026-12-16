import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export function sanitizedAppEnv(cwd: string): Record<string, string> {
  return { HOME: cwd, TMPDIR: cwd, TEMP: cwd, TMP: cwd, CI: '1', NO_COLOR: '1', ELECTRON_RUN_AS_NODE: '1' };
}

/** Copy a guarded text snapshot to a fresh tree. The task never receives the owner's working directory as cwd. */
export async function withAppTaskStage<T>({ files, signal }: { files: Record<string, string>; signal: AbortSignal },
  work: (cwd: string) => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  const cwd = await mkdtemp(join(await realpath(tmpdir()), 'jenzi-task-'));
  try {
    for (const [path, content] of Object.entries(files)) {
      signal.throwIfAborted();
      // Expo Router groups, parameters and special files are literal path components here.
      if (path.split('/').some(part => !/^(?!\.)[\w@.()+[\]-]+$/.test(part) || /^node_modules$/i.test(part))) {
        throw new Error('Unsafe app task path.');
      }
      const target = join(cwd, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, { flag: 'wx', signal });
    }
    signal.throwIfAborted();
    return await work(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
