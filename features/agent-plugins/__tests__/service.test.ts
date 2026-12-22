import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createJiniAgentPluginStore } from '../src/jini-store';
import { pluginFiles } from '../src/testing/contract';
import { writeFolder } from '../src/testing/memory-harness';
import { runAgentPluginsContract } from '../src/testing/contract';
import { createMemoryHarness } from '../src/testing/memory-harness';
import { createJiniHarness } from '../src/testing/jini-harness';

runAgentPluginsContract({ describe, it, expect }, 'memory double', createMemoryHarness);
runAgentPluginsContract({ describe, it, expect }, 'real Jini lifecycle adapter', createJiniHarness);

it('records a lasting unreadable skill file once, and again after it breaks anew', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'agent-plugins-record-'));
  const entries = async () => (await readdir(scratch, { recursive: true })).map(path => join(scratch, path));
  try {
    const source = await writeFolder(join(scratch, 'source'), pluginFiles('broken'));
    const records: unknown[] = [];
    const store = await createJiniAgentPluginStore({ root: join(scratch, 'data'), workspaceId: 'test-workspace', productName: 'Jenzi',
      bundled: [{ sourceDir: source }], readSkillSummary: () => 'summary',
      reporter: { record: (input: unknown) => { records.push(input); return undefined as never; } } });
    const installed = (await entries()).filter(path => path.endsWith('SKILL.md') && !path.startsWith(source));
    const mode = (value: number) => Promise.all(installed.map(path => chmod(path, value)));
    await mode(0o000);
    await store.list();
    await store.list();
    expect(records).toHaveLength(1);
    await mode(0o400);
    await store.list();
    await mode(0o000);
    await store.list();
    expect(records).toHaveLength(2);
  } finally {
    // Installed packages are sealed read-only.
    for (const path of await entries()) await chmod(path, 0o700);
    await rm(scratch, { recursive: true, force: true });
  }
});
