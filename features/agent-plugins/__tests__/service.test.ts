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

it('uses the current bundled digest after a same-version update', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'agent-plugins-digest-'));
  const id = 'bundled-guide';
  const skill = `skills/${id}/SKILL.md`;
  const files = pluginFiles(id);
  const updated = files[skill] + '\nUpdated guidance.\n';
  const boot = (sourceDir: string) => createJiniAgentPluginStore({
    root: join(scratch, 'data'), workspaceId: 'test-workspace', productName: 'Jenzi', bundled: [{ sourceDir }],
  });
  try {
    const original = await writeFolder(join(scratch, 'original'), files);
    const replacement = await writeFolder(join(scratch, 'replacement'), { ...files, [skill]: updated });
    const before = await boot(original);
    const [prior] = await before.list();
    await before.setEnabled(id, false, 'owner');
    const after = await boot(replacement);
    const rows = await after.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ pluginId: id, version: prior.version, origin: 'bundled', enabled: false });
    expect(rows[0].archiveDigest).not.toBe(prior.archiveDigest);
    expect((await after.readSkill({ id })).guidance).toContain('Updated guidance.');
    expect((await after.readFile({ id, file: skill })).content).toBe(updated);
    expect((await after.readFile({ id, file: skill, archiveDigest: prior.archiveDigest })).content).toBe(files[skill]);
  } finally {
    // The lifecycle seals the installed snapshots, including their directories.
    for (const path of await readdir(scratch, { recursive: true })) await chmod(join(scratch, path), 0o700);
    await rm(scratch, { recursive: true, force: true });
  }
});
