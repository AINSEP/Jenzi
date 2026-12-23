import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HarnessFactory } from './contract.ts';
import { createJiniAgentPluginStore } from '../jini-store.ts';
import { createMemoryProviderActivations } from '../memory.ts';
import { createAgentPluginsService } from '../service.ts';
import { writeFolder } from './memory-harness.ts';

async function unsealFixture(path: string) {
  await chmod(path, 0o700);
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isDirectory()) await unsealFixture(join(path, entry.name));
  }
}

export const createJiniHarness: HarnessFactory = async ({ bundled }) => {
  const scratch = await mkdtemp(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'agent-plugins-jini-'));
  const bundledDirs = await Promise.all(bundled.map((files, index) => writeFolder(join(scratch, `bundled-${index}`), files)));
  const providers = createMemoryProviderActivations();
  const store = await createJiniAgentPluginStore({ root: join(scratch, 'data'), workspaceId: 'test-workspace', productName: 'Jenzi', faceOf: providers.faceOf,
    bundled: bundledDirs.map(sourceDir => ({ sourceDir })) });
  let counter = 0;
  return { service: createAgentPluginsService({ store, providers }), providers,
    folder: files => writeFolder(join(scratch, `folder-${counter += 1}`), files),
    async dispose() {
      await unsealFixture(scratch);
      await rm(scratch, { recursive: true, force: true });
    } };
};
