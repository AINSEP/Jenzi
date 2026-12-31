import { mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { writeFileAtomicAsync } from '@jini-ai/platform/fs';
import { checkPhoneBundles } from './expo-phone-lan.ts';

type Files = Record<string, string>;

/** The stage also has symlinks to shared installs. Never write through those or an app-created alias. */
async function target(root: string, path: string) {
  const parts = path.split('/');
  if (parts.some(part => !part || part.startsWith('.') || part.includes('\\') || /^(?:node_modules|app_modules)$/i.test(part))) {
    throw new Error('Invalid phone source path.');
  }
  const file = parts.pop()!;
  let directory = root;
  for (const part of parts) {
    directory = join(directory, part);
    await mkdir(directory, { recursive: true });
    if (await realpath(directory) !== directory) throw new Error('Invalid phone source directory.');
  }
  return join(directory, file);
}

/** Keep Metro's watched directories and untouched file timestamps stable, including on rollback. */
export function phoneMirror(root: string) {
  const current: Record<string, string | Uint8Array> = {};
  let initial = true;
  async function apply(next: Record<string, string | Uint8Array>, signal: AbortSignal) {
    const changed = Object.keys(next).filter(path => {
      const before = current[path];
      const after = next[path];
      if (before instanceof Uint8Array && after instanceof Uint8Array) return Buffer.compare(before, after) !== 0;
      return before !== after;
    });
    // Create new modules before updating screens that may now import them.
    changed.sort((a, b) => Number(Object.hasOwn(current, a)) - Number(Object.hasOwn(current, b)));
    for (const path of changed) {
      signal.throwIfAborted();
      const content = next[path]!;
      const filePath = await target(root, path);
      // Metro hasn't started during initial staging. Only watched edits need an atomic replacement.
      if (initial) await writeFile(filePath, content, { flag: 'wx', signal });
      else await writeFileAtomicAsync({ filePath, content }, { refuseSymlink: true });
      current[path] = content;
    }
    for (const path of Object.keys(current)) {
      if (Object.hasOwn(next, path)) continue;
      signal.throwIfAborted();
      await rm(await target(root, path), { force: true });
      delete current[path];
    }
    initial = false;
  }
  return apply;
}

// A process change is required for native dependencies or startup configuration. Metro can
// pick up ordinary edits, including additions, removals and shared modules, through its watcher.
export function needsPhoneRestart(previous: Files, next: Files, face: string) {
  for (const path of new Set(['package.json', face + 'package.json'])) {
    if (previous[path] === next[path]) continue;
    const before = JSON.parse(previous[path] ?? '{}');
    const after = JSON.parse(next[path] ?? '{}');
    // Changing a script, title or development tool doesn't change the running app's module graph.
    for (const key of ['main', 'dependencies', 'peerDependencies', 'optionalDependencies']) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) return true;
    }
  }
  return previous[face + 'babel.config.js'] !== next[face + 'babel.config.js'];
}

/** Keep only the latest pending revision. Drain writes before the session directory is removed. */
export function phoneRefreshQueue(signal: AbortSignal, refresh: () => Promise<void>, failed: (error: unknown) => void) {
  let dirty = false;
  let pending: Promise<void> | undefined;
  async function drain() {
    try {
      while (dirty && !signal.aborted) {
        dirty = false;
        try { await refresh(); }
        catch (error) { if (!signal.aborted) failed(error); }
      }
    } finally { pending = undefined; }
  }
  return {
    request() {
      if (signal.aborted) return;
      dirty = true;
      pending ??= drain();
    },
    settled: () => pending,
  };
}

/** Metro batches changes before invalidating its graph. Probe the original listener after the batch. */
export async function recheckPhone(metroOrigin: string, signal: AbortSignal, metroFetch?: typeof fetch) {
  await sleep(150, undefined, { signal });
  await checkPhoneBundles({ metroFetch, metroOrigin, recheck: true, signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]) });
}
