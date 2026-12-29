import type { ValidatedPluginArchive } from '@jini-ai/agent-plugins/lifecycle/yauzl';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createAgentPluginLayout, createAgentPluginLifecycle, AgentPluginInstallError, AgentPluginNotInstalledError }
  from '@jini-ai/agent-plugins/lifecycle';
import { planAgentPluginMcpFederation, resolveAgentPluginMcpServers, type PlannedAgentPluginMcpUpsert } from '@jini-ai/agent-plugins/connect';
import { createSetAgentPluginEnabled } from '@jini-ai/agent-plugins/site/set-enabled';
import { PROVIDER_LINK_ACTOR } from '@jini-ai/agent-plugins/site/provider-plugin-link';
import { ToolInputError } from '@jini-ai/core';
import { createNodeAgentPluginEffects } from '@jini-ai/node-adapters/agent-plugins';
import { writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { PLUGIN_PACKAGE_FILE_LIMITS, PluginPackagePathError, readPluginPackageFiles } from '@jini-ai/plugins/host/node';
import { readBootIdentity, withFileLock } from '@jini-ai/platform/fs/file-lock';
import { AgentPluginError, type AgentPluginErrorCode } from './errors.ts';
import { readDisplayName, readProviderPlugin } from './manifest.ts';
import type { AgentPluginFile, AgentPluginFileInput, AgentPluginInstallReview, AgentPluginRow, AgentPluginSkillContent, AgentPluginSkillInput, AgentPluginStore, ProviderActivationPort } from './types.ts';
import { withValidatedZip, zipLimits } from './zip.ts';
import { pluginArchiveNetwork } from './archive-network.ts';
import type { HttpClientPort } from '@jini-ai/core/primitives';

/** A folder may hold what a ZIP may (Jini's install limits). Jini's folder packer also stops at 2,048 files and
 * takes no override. Depth follows the ZIP reader's 4,096-byte names. */
export const installLimits = { maxEntries: zipLimits.maxEntries, maxDepth: 2048, maxFiles: zipLimits.maxEntries,
  maxFileBytes: zipLimits.maxEntryBytes, maxTotalBytes: zipLimits.maxTotalEntryBytes, maxArchiveBytes: zipLimits.maxTotalEntryBytes };
// Jini's per-file limit stays; the whole-package limits cover anything that can be installed.
const viewLimits = { ...PLUGIN_PACKAGE_FILE_LIMITS, maxFiles: zipLimits.maxEntries, maxEntries: 5000, maxTotalBytes: zipLimits.maxTotalEntryBytes };

const installCodes: Record<string, AgentPluginErrorCode> = {
  MANIFEST_MISSING: 'AGENT_PLUGIN_INVALID_MANIFEST', MANIFEST_INVALID: 'AGENT_PLUGIN_INVALID_MANIFEST',
  UNSAFE_ENTRY_PATH: 'AGENT_PLUGIN_UNSAFE_ARCHIVE', SYMLINK_ENTRY_REJECTED: 'AGENT_PLUGIN_UNSAFE_ARCHIVE',
  UNSUPPORTED_ENTRY_KIND: 'AGENT_PLUGIN_UNSAFE_ARCHIVE', DUPLICATE_ENTRY: 'AGENT_PLUGIN_UNSAFE_ARCHIVE',
  ARCHIVE_TOO_LARGE: 'AGENT_PLUGIN_TOO_LARGE', TOO_MANY_ENTRIES: 'AGENT_PLUGIN_TOO_LARGE', FILE_TOO_LARGE: 'AGENT_PLUGIN_TOO_LARGE',
  DECOMPRESSION_BOMB: 'AGENT_PLUGIN_TOO_LARGE', TOTAL_SIZE_EXCEEDED: 'AGENT_PLUGIN_TOO_LARGE', PLUGIN_ID_CONFLICT: 'AGENT_PLUGIN_ID_CONFLICT',
};

export type PluginMcpRoster = {
  provision(pluginId: string, servers: readonly PlannedAgentPluginMcpUpsert[]): Promise<void>;
  refresh(): Promise<void>;
};
const detachedRoster: PluginMcpRoster = { async provision() {}, async refresh() {} };

/** `step` names what was being done, for a failure whose own reason (a disk error, say) does not. */
function mapError(error: unknown, step?: string): never {
  if (error instanceof AgentPluginError || error instanceof ToolInputError) throw error;
  if (error instanceof AgentPluginNotInstalledError) throw new AgentPluginError('AGENT_PLUGIN_NOT_INSTALLED', error.message, { cause: error });
  const code = (error instanceof AgentPluginInstallError && installCodes[error.code]) || 'AGENT_PLUGIN_INSTALL_FAILED';
  const reason = error instanceof Error ? error.message : String(error);
  // A refused package (bad manifest, unsafe or oversized archive) already says what to change.
  throw new AgentPluginError(code, step && code === 'AGENT_PLUGIN_INSTALL_FAILED' ? `Could not ${step}. ${reason}` : reason, { cause: error });
}

/**
 * The store over Jini's own lifecycle. `root`/`workspaceId` may be the folder the guidance loader already
 * uses: bundled rows are then the ones recorded in its digests ledger, and nothing here re-seeds them.
 * `bundled` is for hosts (and tests) that want this store to seed sources itself.
 */
export async function createJiniAgentPluginStore({ root, workspaceId, productName, bundled = [], readSkillSummary, mcpRoster = detachedRoster, faceOf = async () => undefined, reporter, trackClient }: {
  root: string; workspaceId: string; productName: string; bundled?: { sourceDir: string }[];
  mcpRoster?: PluginMcpRoster;
  /** The host's answer to which face a regular plugin names; without it no face is locked. */
  faceOf?: ProviderActivationPort['faceOf'];
  reporter?: Pick<ErrorReporter, 'record'>;
  readSkillSummary?: (input: { markdown: string; key: string }) => string | undefined;
  trackClient?: (client: HttpClientPort) => HttpClientPort;
}): Promise<AgentPluginStore & {
  refreshMcp(): Promise<void>;
  isEnabled(pluginId: string, options?: { pluginScope?: string }): Promise<boolean>;
  readScopeDisabledPlugins(pluginScope: string): Promise<ReadonlySet<string>>;
  setScopeEnabled(pluginId: string, pluginScope: string, enabled: boolean, actor: string): Promise<void>;
  readSkill(input: AgentPluginSkillInput): Promise<AgentPluginSkillContent>;
  readFile(input: AgentPluginFileInput): Promise<AgentPluginFile>;
}> {
  const layout = createAgentPluginLayout({ root });
  const workspaceRoot = layout.forWorkspace({ workspaceId }).root;
  const agentPluginLayout = { ...layout, workspacesDir: dirname(workspaceRoot) };
  const effects = createNodeAgentPluginEffects({ withFileLock, writeJsonFileAtomicAsync, readBootIdentity });
  const lifecycle = createAgentPluginLifecycle({ ...effects, layout, productName, extensionNamespace: 'jini', deliveryMode: 'pointer',
    formatPluginToolPointer: ({ pluginId, skill, file }) => `read ${pluginId} ${skill}${file ? ` ${file}` : ''}`,
    seededEnabledPluginIds: new Set(), retiredBundledPlugins: new Map(), bundledArchiveMagic: 'JENZIGUIDANCE1\n',
    ...pluginArchiveNetwork(trackClient),
    mcpProvisioning: {
      provision: ({ installed }) => provisionMcp(installed.pluginId),
      setEnabled: ({ pluginId, enabled }) => enabled ? provisionMcp(pluginId) : Promise.resolve(),
      // Keep owner grants on the saved row. Calls and reloads check the live plugin activation.
      async remove() {},
      notifyRosterChanged: () => mcpRoster.refresh(),
    },
  }, { includeLoginProxyServers: true });

  async function isEnabled(pluginId: string, { pluginScope }: { pluginScope?: string } = {}) {
    // The activation record can outlive a removed package during cleanup.
    if (!(await listInstalled()).some(plugin => plugin.pluginId === pluginId)) return false;
    return (await lifecycle.resolveAgentPluginActivation({ workspaceRoot, pluginId, pluginScope })).verdict === 'active';
  }

  async function provisionMcp(pluginId: string, reads: typeof lifecycle = lifecycle) {
    const servers = await resolveAgentPluginMcpServers({ agentPluginLayout, lifecycle: reads, workspaceId, pluginId });
    const plan = planAgentPluginMcpFederation({ servers,
      classifyTrust: server => lifecycle.classifyAgentPluginMcpServerTrust({ server }),
      messages: { sseTransportUnsupported: () => 'Use streamable HTTP.', headersUnsupported: () => 'Use a server without embedded headers.' },
    });
    await mcpRoster.provision(pluginId, plan.toUpsert);
  }

  async function publish(archive: Uint8Array, sha: string, reader: Parameters<typeof lifecycle.installAgentPlugin>[0]['archiveReader'],
    review?: AgentPluginInstallReview) {
    const input = { archive, expectedSha256: sha, archiveReader: reader, layout, workspaceId };
    // Stage the exact bytes for review without holding a lifecycle lock while the card is open.
    if (review) await review(await lifecycle.installAgentPlugin(input, { previewOnly: true }));
    return lifecycle.installAgentPlugin(input, { pruneSupersededRevisions: false });
  }

  for (const source of bundled) {
    try {
      const packed = await lifecycle.packAgentPluginDirectory({ sourceDir: source.sourceDir }, { digestEncoding: 'canonical-files-v1',
        symlinkPolicy: 'reject', specialFilePolicy: 'reject', limits: installLimits });
      const plugin = await publish(packed.bytes, packed.sha256, packed.archiveReader!);
      await lifecycle.recordBundledAgentPluginDigests({ workspaceRoot, seeded: [{ pluginId: plugin.pluginId, archiveDigest: packed.sha256 }] });
      await lifecycle.recordBundledAgentPluginIfAbsent({ workspaceRoot, pluginId: plugin.pluginId }, { enabled: true });
    } catch (error) { mapError(error); }
  }

  async function recordInstalled(pluginId: string) {
    await lifecycle.setAgentPluginActivation({ workspaceRoot, pluginId, enabled: true, actor: 'owner' }, { origin: 'operator-installed' });
    await provisionMcp(pluginId);
    await mcpRoster.refresh();
  }

  /** What list() last failed to read, so one lasting broken file is recorded once. Holds no plugin content. */
  const unreadable = new Set<string>();
  function tracked<T>(pluginId: string, what: string, path: string, read: Promise<T>, fallback: T): Promise<T> {
    const key = [pluginId, path].join('\n');
    return read.then(value => { unreadable.delete(key); return value; }, (error: unknown) => {
      if (!unreadable.has(key)) {
        unreadable.add(key);
        reporter?.record({ error: new Error('An installed plugin\'s ' + what + ' could not be read.', { cause: { name: (error as Error).name, code: (error as NodeJS.ErrnoException).code } }), step: 'List installed plugins', operation: 'jenzi.plugins' });
      }
      return fallback;
    });
  }
  const readBundledDigests = () => lifecycle.readBundledAgentPluginDigests({ workspaceRoot });
  async function listInstalled(pluginId?: string) {
    return lifecycle.listInstalledPlugins({ workspaceRoot }, { pluginId, bundled: await readBundledDigests() });
  }
  const readManifest = async (packageRoot: string) => JSON.parse(await readFile(join(packageRoot, 'plugin.json'), 'utf8'));
  const setAgentPluginEnabled = createSetAgentPluginEnabled({
    createLifecycle: () => lifecycle,
    bindProviderFacePorts: () => ({ links: async () => {
      const links = new Map<string, string>();
      for (const plugin of await listInstalled()) {
        const provider = readProviderPlugin(await readManifest(plugin.packageRoot));
        if (provider && await faceOf(provider) === plugin.pluginId) links.set(plugin.pluginId, provider);
      }
      return links;
    } }),
    // The installed lifecycle also owns the maturity check for the activation write.
    assertAgentPluginReady: async () => {},
    AgentPluginLinkedError: class extends AgentPluginError {
      constructor({ pluginId, providerPluginId }: { pluginId: string; providerPluginId: string }) {
        super('AGENT_PLUGIN_LINKED', `"${pluginId}" is the assistant face of "${providerPluginId}". Switch it on the Plugins screen.`);
      }
    },
  });

  return {
    isEnabled,
    readScopeDisabledPlugins: pluginScope => lifecycle.readScopeDisabledPlugins({ workspaceRoot, pluginScope }),
    async setScopeEnabled(pluginId, pluginScope, enabled, actor) {
      if (!(await listInstalled()).some(plugin => plugin.pluginId === pluginId)) {
        throw new ToolInputError({ message: 'Choose an installed Agent plugin.' });
      }
      await lifecycle.setScopeAgentPluginEnabled({ workspaceRoot, pluginId, pluginScope, enabled, actor });
    },
    async refreshMcp() {
      // One listing for the whole pass: Jini's server lookup would otherwise list every package again per plugin.
      const installed = await listInstalled();
      const activations = await lifecycle.readAgentPluginActivations({ workspaceRoot });
      const pass = { ...lifecycle, listInstalledPlugins: async () => installed };
      for (const pluginId of new Set(installed.map(plugin => plugin.pluginId))) {
        if (lifecycle.isAgentPluginActive({ activations, pluginId })) await provisionMcp(pluginId, pass);
      }
      await mcpRoster.refresh();
    },
    async readSkill({ id, skill, file }) {
      const candidates = await listInstalled(id);
      for (const plugin of candidates) {
        const selected = skill === undefined
          ? plugin.skills.find(entry => entry.name === id) ?? plugin.skills[0]
          : plugin.skills.find(entry => entry.name === skill);
        if (!selected) continue;
        const { text, files, note } = await lifecycle.readInstalledSkillFile(
          { packageRoot: plugin.packageRoot, skillPath: selected.skillPath }, file === undefined ? {} : { file });
        if (!text && note) throw new ToolInputError({ message: note });
        return { pluginId: id, skillName: selected.name, guidance: text, files, ...(note ? { note } : {}) };
      }
      throw new ToolInputError({ message: 'Choose a declared skill from agent_plugins.list.' });
    },
    async readFile({ id, file, archiveDigest }) {
      const candidates = archiveDigest === undefined ? await listInstalled(id)
        : await lifecycle.listInstalledPlugins({ workspaceRoot }, { pluginId: id });
      const plugin = candidates.find(entry => archiveDigest === undefined || entry.archiveDigest === archiveDigest);
      if (!plugin) throw new ToolInputError({ message: 'Choose a plugin from agent_plugins.list.' });
      // Jini walks the package without following links, so only a file inside it can match.
      const listing = await readPluginPackageFiles({ input: { rootDir: plugin.packageRoot, containerDir: dirname(plugin.packageRoot) } },
        { limits: viewLimits }).catch(error => {
        // Jini's message names folders on this computer.
        if (error instanceof PluginPackagePathError) throw new ToolInputError({ message: 'This plugin folder cannot be read.' });
        throw error;
      });
      const found = listing.files.find(entry => entry.relativePath === file);
      if (!found) throw new ToolInputError({ message: listing.truncated && plugin.files.includes(file)
        ? 'This plugin is too large to read this file here.' : 'Choose a file listed by agent_plugins.list.' });
      return found;
    },
    async list() {
      const [activations, digests] = await Promise.all([lifecycle.readAgentPluginActivations({ workspaceRoot }), readBundledDigests()]);
      const plugins = await lifecycle.listInstalledPlugins({ workspaceRoot }, { bundled: digests });
      const rows: AgentPluginRow[] = [];
      for (const plugin of plugins) {
        const manifest = await tracked(plugin.pluginId, 'manifest', 'plugin.json', readManifest(plugin.packageRoot), {});
        const record = activations.plugins[plugin.pluginId];
        const link = readProviderPlugin(manifest);
        const mcpServerIds = await lifecycle.readInstalledMcpServerIds({ packageRoot: plugin.packageRoot }).catch(() => []);
        const skills = await Promise.all(plugin.skills.map(async ({ name, skillPath }) => {
          const markdown = readSkillSummary && await tracked(plugin.pluginId, 'skill file', skillPath,
            lifecycle.readInstalledSkillMarkdown({ packageRoot: plugin.packageRoot, skillPath }), undefined);
          const summary = markdown ? readSkillSummary?.({ markdown, key: 'description' }) : undefined;
          return summary ? { name, summary } : { name };
        }));
        rows.push({ pluginId: plugin.pluginId, displayName: plugin.displayName ?? readDisplayName(manifest), version: plugin.version ?? null,
          description: plugin.description ?? null, keywords: [...(plugin.keywords ?? [])], skills,
          mcpServerIds: [...mcpServerIds], enabled: record ? record.enabled : true,
          origin: record?.origin === 'bundled' || digests.get(plugin.pluginId) === plugin.archiveDigest ? 'bundled' : 'operator-installed',
          archiveDigest: plugin.archiveDigest, files: [...plugin.files], ...(link ? { providerPlugin: link } : {}) });
      }
      return rows.sort((a, b) => a.pluginId.localeCompare(b.pluginId));
    },
    async installFolder(path, review) {
      let step = 'read the plugin folder';
      try {
        const packed = await lifecycle.packAgentPluginDirectory({ sourceDir: path }, { digestEncoding: 'canonical-files-v1',
          symlinkPolicy: 'reject', specialFilePolicy: 'reject', limits: installLimits });
        step = 'save the plugin files';
        const plugin = await publish(packed.bytes, packed.sha256, packed.archiveReader!, review);
        step = 'turn on the installed plugin';
        await recordInstalled(plugin.pluginId);
      } catch (error) { mapError(error, step); }
    },
    async installZip(bytes, validated, review) {
      let step = 'read the plugin ZIP';
      async function install(source: ValidatedPluginArchive) {
        const { createHash } = await import('node:crypto');
        const { archive, archiveReader } = source.installSource();
        step = 'save the plugin files';
        const plugin = await publish(archive, createHash('sha256').update(archive).digest('hex'), archiveReader, review);
        step = 'turn on the installed plugin';
        await recordInstalled(plugin.pluginId);
      }
      try {
        if (validated) await install(validated);
        else await withValidatedZip(bytes, install);
      } catch (error) { mapError(error, step); }
    },
    async setEnabled(pluginId, enabled, actor) {
      try {
        await setAgentPluginEnabled({ workspaceId, pluginId, enabled, actor, agentPluginLayout }, { lifecycle });
        if (enabled) await provisionMcp(pluginId);
        await mcpRoster.refresh();
      } catch (error) { mapError(error); }
    },
    async reconcileLinked(pluginId, resolveEnabled) {
      const enabled = await lifecycle.reconcileAgentPluginActivation({ workspaceRoot, pluginId, actor: PROVIDER_LINK_ACTOR, resolveEnabled },
        { origin: 'operator-installed' });
      if (enabled) await provisionMcp(pluginId);
      await mcpRoster.refresh();
      return enabled;
    },
    async remove(pluginId) {
      try { await lifecycle.uninstallAgentPlugin({ layout, workspaceId, pluginId }); await lifecycle.deleteAgentPluginActivation({ workspaceRoot, pluginId }); await mcpRoster.refresh(); }
      catch (error) { mapError(error); }
    },
  };
}
