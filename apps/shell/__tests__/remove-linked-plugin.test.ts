import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createAgentPluginsService, createMemoryAgentPluginStore } from '@jenzi/agent-plugins';
import { pluginFiles } from '@jenzi/agent-plugins/testing';
import { createMemoryPluginRegistry, createPluginsService } from '@jenzi/plugins';
import { samplePackage } from '@jenzi/plugins/testing';
import { followPluginActivation, providerActivations } from '../server/composition/bridges/plugins-agent-plugins';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

/** An agent plugin claiming the sample plugin, installed and on; `agentPlugin` is what that plugin names back. */
async function linked(agentPlugin?: string) {
  const sourceDir = await mkdtemp(join(tmpdir(), 'jenzi-face-'));
  dirs.push(sourceDir);
  await writeFile(join(sourceDir, 'plugin.json'), 
    pluginFiles('probe-face', { extensions: { jini: { providerPlugin: 'hello-widget' } } })['plugin.json']!);
  const plugins = await createPluginsService({ registry: createMemoryPluginRegistry() });
  await plugins.install(samplePackage({ manifest: agentPlugin ? { agentPlugin } : {} }));
  const agentPlugins = createAgentPluginsService({ store: await createMemoryAgentPluginStore({ bundled: [{ sourceDir }] }),
    providers: providerActivations(plugins) });
  await followPluginActivation(plugins, agentPlugins);
  const faceOn = async () => (await agentPlugins.list()).find(row => row.pluginId === 'probe-face')!.enabled;
  return { plugins, faceOn };
}

it('turns off the linked agent plugin when an enabled plugin is removed', async () => {
  const { plugins, faceOn } = await linked('probe-face');
  expect(await faceOn()).toBe(true);
  await plugins.remove('hello-widget');
  expect(await faceOn()).toBe(false);
});

it('leaves an agent plugin the removed plugin never named', async () => {
  const { plugins, faceOn } = await linked();
  await plugins.remove('hello-widget');
  expect(await faceOn()).toBe(true);
});
