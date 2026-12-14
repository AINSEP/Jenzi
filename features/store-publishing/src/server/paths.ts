import * as filesystem from 'node:fs/promises';
import { join } from 'node:path';
import { assertPluginStatePath, createPluginMemory, pluginStatePaths } from '@jini-ai/agent-plugins/persistent-state';
import { resolvePathWithin, withFileLock } from '@jini-ai/platform/fs';
import type { Store } from '../index.ts';

async function contain({ root, entryPath }: { root: string; entryPath: string }) {
  const path = resolvePathWithin({ root, segment: entryPath });
  if (!path) throw new Error('Invalid store path.');
  return path;
}

/** The shell supplies apps.location(id), never the writable project files tree. */
export async function storePaths(location: string, pluginId: Store) {
  if (!(await filesystem.lstat(location)).isDirectory()) throw new Error('Invalid app directory.');
  const workspaceRoot = await filesystem.realpath(location);
  const options = { filesystem, contain, workspaceRoot, pluginId, withLock: withFileLock };
  const { data } = pluginStatePaths(options);
  const filePath = await assertPluginStatePath({ ...options, entryPath: join(pluginId, 'data', 'store-state.json') });
  // Jini's memory lock lives in workspace staging, outside the per-plugin data directory.
  const staging = await assertPluginStatePath({ ...options, entryPath: 'staging' });
  await filesystem.mkdir(staging, { recursive: true, mode: 0o700 });
  await filesystem.mkdir(data, { recursive: true, mode: 0o700 });
  return { filePath, memory: createPluginMemory(options) };
}
