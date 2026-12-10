import { chmod, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** The guidance store inside a shell profile, where startShell installs the default agent plugins.
 * @param {{ profile: string }} required
 * @returns {string} */
export function profileGuidance({ profile }) {
  return join(profile, 'agent', 'guidance');
}

/** Jini seals installed plugin trees read-only on purpose, so deleting a test profile fails with
 * EACCES until their directories are writable again. Call this in teardown on a directory the
 * test itself created, just before rm. It makes every directory under root owner-writable, never
 * follows links out of the tree, leaves file modes alone, and does nothing when root is missing.
 * @param {{ root: string }} required
 * @returns {Promise<void>} rejects on any error other than a missing directory.
 * @complexity O(n) time over the directories under root; O(depth) space. */
export async function unsealDirs({ root }) {
  const entries = await readdir(root, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  await chmod(root, 0o700).catch(error => { if (error.code !== 'ENOENT') throw error; });
  for (const entry of entries) if (entry.isDirectory()) await unsealDirs({ root: join(root, entry.name) });
}
