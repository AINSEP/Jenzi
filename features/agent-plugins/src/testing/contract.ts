import JSZip from 'jszip';
import { agentPluginSchemaUrl } from '../manifest.ts';
import type { AgentPluginsService } from '../types.ts';
import type { MemoryProviderActivations } from '../memory.ts';

/** What a store must hand a contract run: the service built on it, plus ways to make folders and ZIPs on disk. */
export interface ContractHarness {
  service: AgentPluginsService;
  providers: MemoryProviderActivations;
  /** Writes a folder under the harness scratch directory and returns its path. */
  folder(files: Record<string, string>): Promise<string>;
  dispose(): Promise<void>;
}
export type HarnessFactory = (options: { bundled: Record<string, string>[] }) => Promise<ContractHarness>;
type Runner = { describe: (name: string, body: () => void) => void; it: (name: string, body: () => Promise<void>) => void; expect: (value: unknown) => any };

export function pluginFiles(name: string, manifest: Record<string, unknown> = {}): Record<string, string> {
  return {
    'plugin.json': JSON.stringify({ $schema: agentPluginSchemaUrl, name, version: '1.0.0', description: `The ${name} plugin.`, ...manifest }),
    [`skills/${name}/SKILL.md`]: `---\nname: ${name}\ndescription: Use ${name} when asked.\n---\n\n# ${name}\n`,
  };
}

export async function zipOf(files: Record<string, string>, symlinks: Record<string, string> = {}): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(files)) zip.file(path, text);
  for (const [path, target] of Object.entries(symlinks)) zip.file(path, target, { unixPermissions: 0o120777 });
  return zip.generateAsync({ type: 'uint8array', platform: 'UNIX' });
}

async function code(promise: Promise<unknown>) {
  try { await promise; } catch (error) { return (error as { code?: string }).code ?? 'NO_CODE'; }
  return 'RESOLVED';
}

/** The same behaviour is asserted for the memory double and the real Jini lifecycle adapter. */
export function runAgentPluginsContract({ describe, it, expect }: Runner, label: string, create: HarnessFactory) {
  const bundled = pluginFiles('bundled-guide');
  async function withHarness(body: (h: ContractHarness) => Promise<void>) {
    const harness = await create({ bundled: [bundled] });
    try { await body(harness); } finally { await harness.dispose(); }
  }

  describe(`Agent plugins service against the ${label}`, () => {
    it('lists bundled plugins that cannot be removed', () => withHarness(async ({ service }) => {
      const rows = await service.list();
      expect(rows.map(row => [row.pluginId, row.origin])).toEqual([['bundled-guide', 'bundled']]);
      expect(await code(service.uninstall('bundled-guide'))).toBe('AGENT_PLUGIN_NOT_UNINSTALLABLE');
      expect((await service.list()).length).toBe(1);
    }));

    it('installs from a ZIP, then enables, disables and uninstalls', () => withHarness(async ({ service }) => {
      await service.installZip(await zipOf(pluginFiles('demo-plugin')));
      const row = (await service.list()).find(item => item.pluginId === 'demo-plugin')!;
      expect(row.origin).toBe('operator-installed');
      expect(row.enabled).toBe(true);
      expect(row.version).toBe('1.0.0');
      expect(row.skills.map(skill => skill.name)).toEqual(['demo-plugin']);
      await service.setEnabled('demo-plugin', false);
      expect((await service.list()).find(item => item.pluginId === 'demo-plugin')!.enabled).toBe(false);
      await service.setEnabled('demo-plugin', true);
      expect((await service.list()).find(item => item.pluginId === 'demo-plugin')!.enabled).toBe(true);
      await service.uninstall('demo-plugin');
      expect((await service.list()).some(item => item.pluginId === 'demo-plugin')).toBe(false);
    }));

    it('installs from a folder', () => withHarness(async ({ service, folder }) => {
      const path = await folder(pluginFiles('from-folder'));
      await service.installFolder(path);
      expect((await service.list()).some(item => item.pluginId === 'from-folder')).toBe(true);
    }));

    it('refuses an invalid manifest and installs nothing', () => withHarness(async ({ service }) => {
      const files = pluginFiles('Bad_Name');
      expect(await code(service.installZip(await zipOf(files)))).toBe('AGENT_PLUGIN_INVALID_MANIFEST');
      expect(await code(service.installZip(await zipOf({ 'skills/x/SKILL.md': 'x' })))).toBe('AGENT_PLUGIN_INVALID_MANIFEST');
      expect((await service.list()).length).toBe(1);
    }));

    it('refuses a path-escaping ZIP and a ZIP holding a symlink', () => withHarness(async ({ service }) => {
      expect(await code(service.installZip(await zipOf({ ...pluginFiles('escape-me'), '../evil.txt': 'x' })))).toBe('AGENT_PLUGIN_UNSAFE_ARCHIVE');
      expect(await code(service.installZip(await zipOf(pluginFiles('link-me'), { 'skills/link': '/etc/passwd' })))).toBe('AGENT_PLUGIN_UNSAFE_ARCHIVE');
      expect((await service.list()).length).toBe(1);
    }));

    it('refuses to enable or remove what is not installed', () => withHarness(async ({ service }) => {
      expect(await code(service.setEnabled('ghost', true))).toBe('AGENT_PLUGIN_NOT_INSTALLED');
      expect(await code(service.uninstall('ghost'))).toBe('AGENT_PLUGIN_NOT_INSTALLED');
    }));

    it('a linked plugin shares one switch with its regular plugin', () => withHarness(async ({ service, providers }) => {
      providers.link('analytics-posthog', 'posthog');
      await service.installZip(await zipOf(pluginFiles('posthog', { extensions: { jini: { providerPlugin: 'analytics-posthog' } } })));
      const row = () => service.list().then(rows => rows.find(item => item.pluginId === 'posthog')!);
      expect((await row()).providerPlugin).toBe('analytics-posthog');
      expect(await service.isLinked('posthog')).toBe(true);
      expect(await service.isLinked('bundled-guide')).toBe(false);
      await service.setEnabled('posthog', true);
      expect(await providers.isEnabled('analytics-posthog')).toBe(true);
      expect((await row()).enabled).toBe(true);
      await providers.setEnabled('analytics-posthog', false);
      await service.syncLinked();
      expect((await row()).enabled).toBe(false);
      await service.setEnabled('posthog', true);
      await service.setEnabled('posthog', false);
      expect(await providers.isEnabled('analytics-posthog')).toBe(false);
      expect((await row()).enabled).toBe(false);
    }));

    it('a face its regular plugin does not name switches only itself', () => withHarness(async ({ service, providers }) => {
      await providers.setEnabled('analytics-posthog', true);
      await service.installZip(await zipOf(pluginFiles('impostor', { extensions: { jini: { providerPlugin: 'analytics-posthog' } } })));
      await service.setEnabled('impostor', false);
      const row = (await service.list()).find(item => item.pluginId === 'impostor')!;
      expect([row.enabled, row.providerPlugin]).toEqual([false, undefined]);
      expect(await providers.isEnabled('analytics-posthog')).toBe(true);
    }));
  });
}
