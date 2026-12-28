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

/**
 * Owner chats run side by side. Only eval turns share Jini's file lock across Jenzi profiles, because one eval
 * spend slot covers them; `settle` runs before that slot is released. Cancellation is the only waiting deadline.
 */
export function queueOpenCode<T>({ signal, onWaiting, profile, settle, lockPath = join(homedir(), '.jenzi', 'opencode.lock') }: {
  signal: AbortSignal; onWaiting?: () => void; profile?: string; settle?: () => Promise<void>; lockPath?: string;
}, run: () => Promise<T>) {
  signal.throwIfAborted();
  if (profile !== undefined && !isOpenCodeEvalProfile(profile)) return run();
  return withFileLock({ lockPath, run: async () => {
    signal.throwIfAborted();
    try { return await run(); }
    finally { await settle?.(); }
  } }, {
    timeoutMs: Infinity, staleMs: Infinity, pollMs: 250,
    async sleep({ durationMs }) {
      onWaiting?.();
      await delay(durationMs, undefined, { signal });
    },
  });
}
