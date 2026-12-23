import { describe, expect, it } from 'vitest';
import { createAgentPluginsController } from '../src/react/hooks';
import type { AgentPluginRow } from '../src/types';

const row = (over: Partial<AgentPluginRow>): AgentPluginRow => ({ pluginId: 'a', displayName: 'A', version: '1.0.0', description: null,
  keywords: [], skills: [], mcpServerIds: [], enabled: false, origin: 'operator-installed', archiveDigest: 'd', files: [], ...over });

function fakePort(rows: AgentPluginRow[]) {
  const calls: string[] = [];
  return { calls, port: {
    async list() { return rows.map(r => ({ ...r })); },
    async readFile(_id: string, relativePath: string) { return { relativePath, sizeBytes: 0, content: '', omitted: null }; },
    async installFolder(path: string) { calls.push('installFolder:' + path); rows.push(row({ pluginId: 'new' })); },
    async installZip(_name: string, _bytes: Uint8Array) { calls.push('installZip'); },
    async setEnabled(id: string, enabled: boolean) {
      calls.push(`setEnabled:${id}:${enabled}`);
      const target = rows.find(r => r.pluginId === id)!;
      if (target.providerPlugin) throw Object.assign(new Error('linked'), { code: 'AGENT_PLUGIN_LINKED' });
      target.enabled = enabled;
    },
    async uninstall(id: string) { calls.push('uninstall:' + id); rows.splice(rows.findIndex(r => r.pluginId === id), 1); },
  } };
}

describe('agent plugins controller (the state behind the page)', () => {
  it('loads rows and flags linked rows so the page can show a padlock instead of a switch', async () => {
    const { port } = fakePort([row({ pluginId: 'free' }), row({ pluginId: 'tied', providerPlugin: 'analytics-posthog' })]);
    const controller = createAgentPluginsController(port);
    await controller.refresh();
    const state = controller.getState();
    expect(state.rows.map(r => r.pluginId)).toEqual(['free', 'tied']);
    expect(state.rows.find(r => r.pluginId === 'tied')!.providerPlugin).toBe('analytics-posthog');
    expect(state.loading).toBe(false);
  });

  it('toggle writes through the port then reloads, never keeping a toggle the server refused', async () => {
    const { port, calls } = fakePort([row({ pluginId: 'free' }), row({ pluginId: 'tied', providerPlugin: 'x-y' })]);
    const controller = createAgentPluginsController(port);
    await controller.refresh();
    await controller.setEnabled('free', true);
    expect(controller.getState().rows[0]!.enabled).toBe(true);
    await controller.setEnabled('tied', true);
    expect(controller.getState().rows[1]!.enabled).toBe(false);
    expect(controller.getState().error).toMatch(/linked|Plugins/i);
    expect(calls).toContain('setEnabled:tied:true');
  });

  it('install and uninstall refresh the list and report errors', async () => {
    const { port } = fakePort([row({ pluginId: 'free' })]);
    const controller = createAgentPluginsController(port);
    await controller.refresh();
    await controller.installFolder('/some/folder');
    expect(controller.getState().rows.map(r => r.pluginId)).toEqual(['free', 'new']);
    await controller.uninstall('new');
    expect(controller.getState().rows.map(r => r.pluginId)).toEqual(['free']);
    const failing = createAgentPluginsController({ ...port, installFolder: async () => { throw new Error('plugin.json is missing $schema'); } });
    await failing.installFolder('/bad');
    expect(failing.getState().error).toMatch(/\$schema/);
  });

  it('notifies subscribers on every state change', async () => {
    const { port } = fakePort([row({})]);
    const controller = createAgentPluginsController(port);
    let seen = 0;
    controller.subscribe(() => { seen += 1; });
    await controller.refresh();
    expect(seen).toBeGreaterThan(0);
  });
});
