import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { HarnessFactory } from './contract.ts';
import { createMemoryAgentPluginStore, createMemoryProviderActivations } from '../memory.ts';
import { createAgentPluginsService } from '../service.ts';

export async function writeFolder(root: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

export const createMemoryHarness: HarnessFactory = async ({ bundled }) => {
  const scratch = await mkdtemp(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'agent-plugins-memory-'));
  const bundledDirs = await Promise.all(bundled.map((files, index) => writeFolder(join(scratch, `bundled-${index}`), files)));
  const providers = createMemoryProviderActivations();
  const store = await createMemoryAgentPluginStore({ bundled: bundledDirs.map(sourceDir => ({ sourceDir })) });
  let counter = 0;
  return { service: createAgentPluginsService({ store, providers }), providers,
    folder: files => writeFolder(join(scratch, `folder-${counter += 1}`), files),
    dispose: () => rm(scratch, { recursive: true, force: true }) };
};
