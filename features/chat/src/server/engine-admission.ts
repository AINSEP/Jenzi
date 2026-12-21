import { lstat, mkdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { withFileLock } from '@jini-ai/platform/fs';
import { opencodeEngineId, opencodeEvalModel } from '../contract.ts';

export { opencodeEngineId, opencodeEvalModel };

/** The eval shell keeps its existing, stricter HTTP authentication. */
export function isOpenCodeEvalProfile(profile: string) {
  const configured = process.env.JENZI_EVAL_PROFILE_ROOT;
  return Boolean(configured && resolve(configured) === resolve(profile));
}

/** Only profile-owned directories supply OpenCode config or session data. */
export async function openCodeHome(profile: string) {
  await mkdir(profile, { recursive: true, mode: 0o700 });
  const root = await realpath(profile);
  async function privateDirectory(name: string) {
    const path = join(root, name);
    await mkdir(path, { recursive: true, mode: 0o700 });
    const stat = await lstat(path);
    const uid = process.getuid?.();
    if (!stat.isDirectory() || stat.isSymbolicLink() || (uid !== undefined && stat.uid !== uid)) {
      throw new Error('OpenCode config and data must be real directories owned by the local user.');
    }
    return path;
  }
  const [XDG_DATA_HOME, XDG_CONFIG_HOME] = await Promise.all([privateDirectory('opencode-data'), privateDirectory('opencode-config')]);
  return { XDG_DATA_HOME, XDG_CONFIG_HOME, OPENCODE_DISABLE_PROJECT_CONFIG: 'true' };
}

export function opencodeChildEnv(base: Record<string, string | undefined>, credential: string | undefined,
  isolated: Awaited<ReturnType<typeof openCodeHome>>) {
  return { ...base, ...isolated, ...(credential ? { SUBQ_API_KEY: credential } : {}) };
}

/** Use Jini's file lock across Jenzi profiles, with cancellation as the only waiting deadline. */
export function queueOpenCode<T>({ signal, onWaiting, lockPath = join(homedir(), '.jenzi', 'opencode.lock') }: {
  signal: AbortSignal; onWaiting?: () => void; lockPath?: string;
}, run: () => Promise<T>) {
  signal.throwIfAborted();
  return withFileLock({ lockPath, run: () => {
    signal.throwIfAborted();
    return run();
  } }, {
    timeoutMs: Infinity, staleMs: Infinity, pollMs: 250,
    async sleep({ durationMs }) {
      onWaiting?.();
      await delay(durationMs, undefined, { signal });
    },
  });
}
