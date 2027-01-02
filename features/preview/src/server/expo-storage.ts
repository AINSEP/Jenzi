// jini-first: glue — which files under <workspace>/expo Jenzi made itself and may delete again
import { lstat, readdir, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { waitForExpoLock } from './expo-cache.ts';

/** How long cleanup waits for a running install before it leaves the work to the next pass. */
const busyMs = 2000;
const startDelayMs = 10_000;
export const sdkInstallLock = 'sdk-install.lock';

function missing(error: NodeJS.ErrnoException) {
  if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
  return undefined;
}

/** A real folder directly inside `parent`. A link is not one, so cleanup never leaves <workspace>/expo through it. */
export async function ownFolder(parent: string, name: string) {
  const path = join(parent, name);
  const entry = await lstat(path).catch(missing);
  return Boolean(entry?.isDirectory()) && await realpath(path) === join(await realpath(parent), name);
}

export const folderNames = async (path: string) => await readdir(path).catch(missing) ?? [];

/** Runs while no Jenzi on this profile installs Expo. Every version of Jenzi takes these same locks to install. */
export async function whileNoInstall(work: string, signal: AbortSignal, run: () => Promise<void>) {
  const linked = (await folderNames(work)).filter(name => /^linked-sdk-\d+\.\d+\.\d+\.lock$/.test(name));
  const next = (names: string[]): Promise<void> => names.length
    ? waitForExpoLock({ lockPath: join(work, names[0]!), signal, timeoutMs: busyMs, run: () => next(names.slice(1)) })
    : run();
  return next([sdkInstallLock, ...linked]);
}

/** Frees what earlier runs left in <workspace>/expo. Each step stands alone, so one that fails does not stop the others. */
export function createExpoTidy({ work, reporter }: { work: string; reporter?: Pick<ErrorReporter, 'record'> }) {
  const shutdown = new AbortController();
  const { signal } = shutdown;
  let running: Promise<void> | undefined;

  const steps: [string, () => Promise<unknown>][] = [
    // Before 2027-01 both installs shared one cache and nothing removed it.
    ['Remove the old npm cache', async () => {
      if (await ownFolder(work, 'npm-cache')) {
        await whileNoInstall(work, signal, () => rm(join(work, 'npm-cache'), { recursive: true, force: true }));
      }
    }],
  ];

  async function pass() {
    if (!(await folderNames(work)).length) return;
    for (const [step, run] of steps) {
      if (signal.aborted) return;
      try { await run(); }
      catch (error) {
        // An install or another Jenzi is busy with these files. The next pass does this step.
        if (signal.aborted || (error as Error).name === 'FileLockTimeoutError') continue;
        reporter?.record({ error, step, operation: 'jenzi.preview' });
      }
    }
  }

  const run = () => running ??= pass().finally(() => { running = undefined; });
  return {
    /** One pass at a time. A caller during a pass waits for that one. */
    run,
    /** The pass after startup. It waits until the shell has opened, and the shell does not wait for it. */
    start() { void sleep(startDelayMs, undefined, { signal, ref: false }).then(run, () => {}); },
    async close() { shutdown.abort(); await running; },
  };
}
