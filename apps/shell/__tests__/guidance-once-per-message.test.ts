import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { seedJenziGuidance } from '../server/agent-guidance.ts';
import { attachInstalledSkills } from '../server/composition/installed-extension-tools.ts';

it('refreshes guidance once per chat message and drops a plugin switched off before the next one', async () => {
  const seeded = await seedJenziGuidance({ dataDir: mkdtempSync(join(tmpdir(), 'jenzi-once-')) });
  // Jini resolves the plugin references exactly once in each guidance load, so this counts refreshes.
  const refreshes = vi.fn(seeded.lifecycle.resolveAgentPluginRefs);
  const seed = { ...seeded, lifecycle: { ...seeded.lifecycle, resolveAgentPluginRefs: refreshes } };
  type Parameters_ = Parameters<typeof attachInstalledSkills>;
  const service = { context: {}, withExtensionApprovalPolicy: () => undefined } as unknown as Parameters_[0];
  const store = { repo: {}, configs: async () => ({ configs: [], failures: [] }) } as unknown as Parameters_[3]['store'];
  const installed = attachInstalledSkills(service, 'jenzi-operator', { record: vi.fn() } as unknown as Parameters_[2], { store }, seed);
  const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  async function send() {
    const message = {};
    const { descriptors } = await installed.prepare({ message });
    return { tools: descriptors.map(({ id }) => id), prompt: await installed.guidancePrompt('react', undefined, message) };
  }
  try {
    await installed.federation.awaitFederation({ timeoutMs: 5_000 });
    refreshes.mockClear();
    const first = await send();
    expect(refreshes).toHaveBeenCalledTimes(1);
    expect(first.tools).toContain('agent_plugin_react');
    expect(first.prompt).toContain('### react / react');

    await seed.lifecycle.setAgentPluginActivation({ workspaceRoot: seed.workspaceLayout.root, pluginId: 'react', enabled: false, actor: 'owner' });
    const second = await send();
    expect(refreshes).toHaveBeenCalledTimes(2);
    expect(second.tools).not.toContain('agent_plugin_react');
    expect(second.prompt).not.toContain('### react / react');
  } finally {
    info.mockRestore();
    await installed.federation.close();
  }
}, 60_000);
