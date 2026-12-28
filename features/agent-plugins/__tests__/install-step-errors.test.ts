import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createJiniAgentPluginStore } from '../src/jini-store.ts';
import { pluginFiles } from '../src/testing/contract.ts';
import { writeFolder } from '../src/testing/memory-harness.ts';

it('names the install step and keeps the original reason when saving the plugin files fails', async () => {
  const scratch = await mkdtemp(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'agent-plugins-step-'));
  try {
    const store = await createJiniAgentPluginStore({ root: join(scratch, 'data'), workspaceId: 'test-workspace', productName: 'Jenzi' });
    // A file where the staging folder belongs makes the save fail for any user, root included.
    await mkdir(join(scratch, 'data', 'ws', 'test-workspace'), { recursive: true });
    await writeFile(join(scratch, 'data', 'ws', 'test-workspace', 'staging'), 'not a folder');
    const source = await writeFolder(join(scratch, 'alpha'), pluginFiles('alpha'));
    await expect(store.installFolder(source)).rejects.toMatchObject({
      code: 'AGENT_PLUGIN_INSTALL_FAILED', message: expect.stringMatching(/^Could not save the plugin files\. .*staging/),
    });
  } finally { await rm(scratch, { recursive: true, force: true }); }
});
