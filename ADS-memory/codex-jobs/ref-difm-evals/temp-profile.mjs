import { chmod, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

/** Remove only a run-owned mkdtemp tree. Installed package directories are read-only. */
export async function removeTempProfile(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  for (const entry of entries.filter((item) => item.isDirectory())) {
    await chmod(path.join(entry.parentPath, entry.name), 0o700);
  }
  await rm(root, { recursive: true, force: true });
}
