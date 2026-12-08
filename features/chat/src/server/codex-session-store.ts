import type { createAgentRuntimeBindings } from '@jini-ai/agent-runtime';
import { mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';

type Bindings = ReturnType<typeof createAgentRuntimeBindings>;
const rollouts: readonly string[] = ['sessions', 'archived_sessions'];
const privateEntries = new Set([...rollouts, 'config.toml', 'auth.json', 'session_index.jsonl', 'session_index.jsonl.lock',
  'history.jsonl', 'history.jsonl.lock', 'thread-writer-locks']);

async function linkSessionStore({ runHome, sourceHome, store, inheritUserConfig }: {
  runHome: string; sourceHome: string; store: string; inheritUserConfig?: boolean;
}) {
  // DoItForMe's Codex adapter keeps native auth but scopes rollouts to the app.
  for (const name of rollouts) {
    const target = join(store, name);
    await mkdir(target, { recursive: true, mode: 0o700 });
    await symlink(target, join(runHome, name), 'junction');
  }
  await symlink(resolve(sourceHome, 'auth.json'), join(runHome, 'auth.json'), 'file');
  if (inheritUserConfig === false) return;
  // Match Jini's unlocked parity links except for session history and SQLite (including sidecars).
  const entries = await readdir(sourceHome, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []; // Let Codex report a missing native login.
    throw error;
  });
  for (const entry of entries) {
    if (privateEntries.has(entry.name) || /\.sqlite(?:$|[-.])/i.test(entry.name)) continue;
    await symlink(resolve(sourceHome, entry.name), join(runHome, entry.name), entry.isDirectory() ? 'junction' : 'file');
  }
}

/** Drop run credentials and transient files, but keep paths already recorded in SQLite usable. */
async function retainRolloutLinks(runHome: string) {
  await rm(join(runHome, 'config.toml'), { force: true });
  const names = await readdir(runHome);
  await Promise.all(names.filter((name) => !rollouts.includes(name))
    .map((name) => rm(join(runHome, name), { recursive: true, force: true })));
}

/** Stage Codex with a fresh bridge and one private, profile-wide SQLite and rollout store. */
export function bindCodexSessionStore(bindings: Bindings, dataDir: string, sourceHomeOverride?: string): Bindings {
  const store = resolve(dataDir, 'codex-state');
  const sqlite = join(store, 'sqlite');
  const homes = join(store, 'run-homes');
  const { defs, strategies } = bindings;
  return {
    ...bindings,
    defs: { ...defs, get: (input) => {
      const def = defs.get(input);
      if (def?.id !== 'codex') return def;
      return { ...def, buildArgs: (...args) => [
        ...def.buildArgs(...args),
        // The env default would lose to an inherited or project sqlite_home setting.
        '-c', `sqlite_home=${JSON.stringify(sqlite)}`,
      ] };
    } },
    strategies: { ...strategies, for: (args) => {
      const slots = strategies.for(args);
      const home = slots.mcpHome;
      if (args.def.id !== 'codex' || !home) return slots;
      return { ...slots, mcpHome: { ...home, async stage(input, options) {
        // Jini 0.7.5 stages parity runs from the filtered child environment, which omits CODEX_HOME.
        const hostEnv = sourceHomeOverride?.trim() ? { ...input.hostEnv, CODEX_HOME: sourceHomeOverride } : input.hostEnv;
        const result = await home.stage({ ...input, hostEnv, io: {
          ...input.io,
          async mkdtemp({ prefix }) {
            await mkdir(store, { recursive: true, mode: 0o700 });
            await mkdir(homes, { recursive: true, mode: 0o700 });
            await mkdir(sqlite, { recursive: true, mode: 0o700 });
            return mkdtemp(join(homes, prefix));
          },
          linkSessionStore: (paths, settings) => linkSessionStore({ ...paths, ...settings, store }),
        } }, options);
        if (result.kind !== 'staged') return result;
        const { path } = result.home;
        // Codex 0.172 records the alias path, not the symlink target. Leave no config/auth behind.
        return { ...result, home: { path, cleanup: () => retainRolloutLinks(path) } };
      } } };
    } },
  };
}
