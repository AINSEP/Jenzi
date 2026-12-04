import { existsSync, mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';

import type { ProjectRegistry } from './project-registry.js';

export const LEGACY_DESKTOP_NAME = '@zana/desktop';
const LEGACY_DESKTOP_DATA_DIR = '.zana-desktop-data';
const LEGACY_SERVER_DATA_DIR = '.zana-data';

/** Adopt existing data once so that new writes use the renamed directory. */
export function migrateDataDirectory(directory: string, legacy: string): void {
  if (existsSync(directory) || !existsSync(legacy)) return;
  mkdirSync(path.dirname(directory), { recursive: true });
  try {
    renameSync(legacy, directory);
  } catch (error) {
    // Another launch may have completed the move while this process was starting.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || !existsSync(directory)) throw error;
  }
}

export function resolveDesktopDataDir(repoRoot: string): string {
  const configured = (process.env.JENZI_DESKTOP_DATA_DIR ?? '').trim();
  if (configured.length > 0) return path.resolve(configured);
  const directory = path.join(repoRoot, '.jenzi-desktop-data');
  // Preserve the registry, vault and runtime pin when the checkout is upgraded.
  migrateDataDirectory(directory, path.join(repoRoot, LEGACY_DESKTOP_DATA_DIR));
  return directory;
}

export function resolveDefaultServerDataDir(repoRoot: string): string {
  return path.join(repoRoot, 'apps', 'server', '.jenzi-data');
}

export function resolveExistingServerDataDir(repoRoot: string): string {
  const directory = resolveDefaultServerDataDir(repoRoot);
  const legacy = path.join(path.dirname(directory), LEGACY_SERVER_DATA_DIR);
  // Existing standalone daemons and the adoption script may read before the server migrates.
  return !existsSync(directory) && existsSync(legacy) ? legacy : directory;
}

export async function rebaseProjectDirectories(
  registry: ProjectRegistry, repoRoot: string, sitesRoot: string,
): Promise<void> {
  if (sitesRoot !== path.join(repoRoot, 'sites')) return;
  const legacySitesRoot = path.join(path.dirname(repoRoot), 'Zana', 'sites');
  for (const row of registry.list()) {
    const projectDir = path.join(sitesRoot, row.id);
    // Registry rows recorded absolute paths before the checkout moved. Only follow an
    // existing project from the old default root, and leave external locations alone.
    if (
      row.projectDir === path.join(legacySitesRoot, row.id) &&
      path.dirname(projectDir) === sitesRoot &&
      !existsSync(row.projectDir) &&
      existsSync(projectDir) &&
      !registry.isDirTaken(projectDir, row.id)
    ) {
      await registry.update(row.id, { projectDir });
    }
  }
}
