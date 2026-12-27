import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { loadJenziGuidance, seedJenziGuidance } from '../server/agent-guidance.ts';
import { attachInstalledSkills } from '../server/composition/installed-extension-tools.ts';

vi.mock('../server/agent-guidance.ts', async importOriginal => {
  const actual = await importOriginal<typeof import('../server/agent-guidance.ts')>();
  return { ...actual, loadJenziGuidance: vi.fn(actual.loadJenziGuidance) };
});

it('refreshes guidance once per chat message and drops a plugin switched off before the next one', async () => {
  const seed = await seedJenziGuidance({ dataDir: mkdtempSync(join(tmpdir(), 'jenzi-once-')) });
  // Each refresh is one load of the guidance snapshot.
  const refreshes = vi.mocked(loadJenziGuidance);
  type Parameters_ = Parameters<typeof attachInstalledSkills>;
  const service = { context: {}, withExtensionApprovalPolicy: () => undefined } as unknown as Parameters_[0];
  const store = { repo: {}, configs: async () => ({ configs: [], failures: [] }) } as unknown as Parameters_[3]['store'];
  const installed = attachInstalledSkills(service, 'jenzi-operator', { record: vi.fn() } as unknown as Parameters_[2], { store }, seed);
  const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  async function send(pluginScope?: string) {
    const message = {};
    const { descriptors } = await installed.prepare({ message, pluginScope });
    return { tools: descriptors.map(({ id }) => id),
      prompt: await installed.guidancePrompt('react', undefined, message, pluginScope) };
  }
  try {
    await installed.federation.awaitFederation({ timeoutMs: 5_000 });
    refreshes.mockClear();
    const first = await send();
    expect(refreshes).toHaveBeenCalledTimes(1);
    expect(first.tools).toContain('agent_plugin_react');
    expect(first.prompt).toContain('### react / react');

    const pluginScope = randomUUID();
    await seed.lifecycle.setScopeAgentPluginEnabled({ workspaceRoot: seed.workspaceLayout.root, pluginScope,
      pluginId: 'react', enabled: false, actor: 'owner' });
    const disabled = await send(pluginScope);
    const sibling = await send(randomUUID());
    expect(disabled.tools).not.toContain('agent_plugin_react');
    expect(disabled.prompt).not.toContain('### react / react');
    expect(sibling.tools).toContain('agent_plugin_react');
    expect(sibling.prompt).toContain('### react / react');
    await seed.lifecycle.setAgentPluginActivation({ workspaceRoot: seed.workspaceLayout.root, pluginId: 'react', enabled: false, actor: 'owner' });
    const second = await send();
    expect(refreshes).toHaveBeenCalledTimes(4);
    expect(second.tools).not.toContain('agent_plugin_react');
    expect(second.prompt).not.toContain('### react / react');
  } finally {
    info.mockRestore();
    await installed.federation.close();
  }
}, 60_000);
