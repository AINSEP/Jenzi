import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ToolRegistration } from '@jini-ai/core';
import { createAgentPluginLayout, createAgentPluginLifecycle } from '@jini-ai/agent-plugins/lifecycle';
import { buildAgentPluginToolRegistrations, createAgentPluginToolGate, loadInstalledAgentPluginToolSources,
  type AgentPluginHostToolPorts } from '@jini-ai/agent-plugins/lifecycle/host-tools';
import { createNodeAgentPluginEffects } from '@jini-ai/node-adapters/agent-plugins';
import { writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { readBootIdentity, withFileLock } from '@jini-ai/platform/fs/file-lock';

const workspaceId = 'jenzi-guidance';
const engineering = {
  pluginId: 'software-engineering', version: '0.3.0',
  // Canonical archive digest of the reviewed candidate whose files match the Jini catalog row.
  digest: '9e7f4b787523354e81c4e9e2b60d312527be0684e7ad5fdb79b5c9d33eeda996',
} as const;
const design = {
  pluginId: 'ui-ux-design', version: '0.7.1',
  // Canonical digest of the manifest, licenses and Markdown skills, without MCP or host entry points.
  digest: '65cfc52fe83aba22f5806d8d07a0767e9958fd56da963875f5656e1e0891093f',
  allowPaths: ['plugin.json', 'skills', 'LICENSE', 'NOTICE'],
} as const;
const guide = { pluginId: 'how-jenzi-works', version: '1.4.0' } as const;
const require = createRequire(import.meta.url);

const navigation = {
  agent_plugin_how_jenzi_works: 'How Jenzi works. Read the project, preview, revision, and owner-approval guide.',
  agent_plugin_software_engineering: 'Software engineering skills for implementation, architecture, Expo and React Native, routing, debugging, testing, review, and observability error boundaries. Omit skill for the router or request a named skill and optional supporting file.',
  agent_plugin_ui_ux_design: 'Read ui-ux-design and the relevant design skills before building or restyling any screen. Use interface-design for app screens and frontend-accessibility to verify the result. Request a named skill and optional supporting file.',
};

export const ownerApprovalInstruction = 'Ask the owner before you download, publish, send, spend, or delete, including with native tools. State the exact action, source or destination, scope, and expected cost if relevant. Wait for explicit approval of those details. If denied, unanswered, or the details change, do not act. Ordinary local edits and builds that do not need downloads may proceed.';
export const resultLandingInstruction = 'When you finish visible work from chat or the dock, make apps.open your last tool call. For Settings, Appearance, Secrets, Trash, Plugins or Integrations use shell.open_page. For an explicit history request use shell.back or shell.forward instead. Open the result once, after saving and verifying, with the changed item selected when supported. Use Preview for visual changes or linked sample app tasks, Code with file for code edits, Diff for a successful source undo, Phone for phone controls, or Design with boardId and screenId for a design screen. Skip navigation when the owner asks to stay or the answer is chat-only. Only when apps.open queues the destination, tell the user where they landed, for example “Opened Code on src/App.tsx.” Use shell.page_context for the user’s starting page and typed Jenzi commands for fields. Do not click Jenzi’s UI.';

function frontmatterField({ markdown, key }: { markdown: string; key: string }) {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1];
  return block?.split(/\r?\n/).find(line => line.startsWith(`${key}:`))?.slice(key.length + 1).trim().replace(/^['"]|['"]$/g, '');
}

function localCandidate(repoRoot: string) {
  return resolve(repoRoot, '..', 'jini-se-plugin', 'packages', 'agent-plugins', engineering.pluginId);
}

function unavailable(): never { throw new Error('Jenzi guidance is loaded only from reviewed local assets.'); }

/** Bind reviewed skills-only packages. No network, binary contributions or MCP servers. */
export async function loadJenziGuidance({ dataDir, repoRoot, ownerId }: { dataDir: string; repoRoot: string; ownerId: string }) {
  const layout = createAgentPluginLayout({ root: join(dataDir, 'agent', 'guidance') });
  const workspaceLayout = layout.forWorkspace({ workspaceId });
  const effects = createNodeAgentPluginEffects({ withFileLock, writeJsonFileAtomicAsync, readBootIdentity });
  const lifecycle = createAgentPluginLifecycle({ ...effects, layout, productName: 'Jenzi', extensionNamespace: 'jini',
    deliveryMode: 'pointer',
    formatPluginToolPointer: ({ pluginId, skill, file }) =>
      `execute_readonly_delegated_tool(${JSON.stringify({ toolId: `agent_plugin_${pluginId.replaceAll('-', '_')}`, input: { skill, file } })})`,
    seededEnabledPluginIds: new Set(), retiredBundledPlugins: new Map(), bundledArchiveMagic: 'JENZIGUIDANCE1\n',
    fetch: unavailable, outboundGuard: { assertAllowed: unavailable },
    mcpProvisioning: { provision: unavailable, setEnabled: unavailable, remove: unavailable, notifyRosterChanged: unavailable },
  });
  const pinned = new Map<string, { version: string; digest: string }>();

  async function install(sourceDir: string, pin: { pluginId: string; version: string; digest?: string; allowPaths?: readonly string[] }) {
    const packed = await lifecycle.packAgentPluginDirectory({ sourceDir }, {
      digestEncoding: 'canonical-files-v1', symlinkPolicy: 'reject', specialFilePolicy: 'reject',
      ...(pin.allowPaths ? { allowPaths: pin.allowPaths, excludeNames: ['mcp.json'] } : {}),
      limits: { maxEntries: 1500, maxDepth: 16, maxFiles: 1000, maxFileBytes: 1_210_000, maxTotalBytes: 7_200_000, maxArchiveBytes: 7_200_000 },
    });
    if (pin.digest !== undefined && packed.sha256 !== pin.digest) throw new Error('Guidance does not match the reviewed archive.');
    const manifest = JSON.parse(await readFile(join(sourceDir, 'plugin.json'), 'utf8'));
    if (manifest.name !== pin.pluginId || manifest.version !== pin.version) throw new Error('Unexpected guidance identity.');
    if (!packed.archiveReader) throw new Error('Jini did not supply a snapshot reader.');
    await lifecycle.installAgentPlugin({ archive: packed.bytes, expectedSha256: packed.sha256,
      archiveReader: packed.archiveReader, layout, workspaceId }, { pruneSupersededRevisions: false });
    pinned.set(pin.pluginId, { version: pin.version, digest: packed.sha256 });
  }

  await install(fileURLToPath(new URL('./guides/how-jenzi-works/', import.meta.url)), guide);
  const override = process.env.JENZI_ENGINEERING_PLUGIN_DIR;
  try {
    const candidate = override ? resolve(override) : localCandidate(repoRoot);
    const source = !override && !(await readFile(join(candidate, 'plugin.json')).then(() => true, () => false))
      ? dirname(require.resolve('@jini-ai/agent-plugins/software-engineering')) : candidate;
    await install(source, engineering);
  } catch {
    console.warn('[Jenzi] Pinned software-engineering guidance is unavailable. Set JENZI_ENGINEERING_PLUGIN_DIR to the reviewed local v0.3.0 payload.');
  }
  try {
    await install(dirname(require.resolve('@jini-ai/agent-plugins/ui-ux-design')), design);
  } catch {
    console.warn('[Jenzi] Pinned ui-ux-design guidance is unavailable. Check the installed @jini-ai/agent-plugins package.');
  }
  await lifecycle.recordBundledAgentPluginDigests({ workspaceRoot: workspaceLayout.root,
    seeded: [...pinned].map(([pluginId, { digest }]) => ({ pluginId, archiveDigest: digest })),
  }).catch(() => console.warn('[Jenzi] Could not save guidance digests. Only this boot’s explicitly pinned tools can be used.'));

  const ports: AgentPluginHostToolPorts = {
    layout, activations: lifecycle,
    lifecycle: { ...lifecycle, listInstalledPlugins: async input => (await lifecycle.listInstalledPlugins(input))
      .filter(plugin => pinned.get(plugin.pluginId)?.digest === plugin.archiveDigest) },
    permissions: { use: 'jenzi.guidance.read', enable: 'jenzi.guidance.manage' },
    readFrontmatterField: frontmatterField,
    memory: { pluginMemory: lifecycle.pluginMemory, appendNotes: async ({ guidance }) => guidance },
  };
  const sources = await loadInstalledAgentPluginToolSources({ workspaceId, ports });
  const registrations = buildAgentPluginToolRegistrations({ sources, ports,
    gate: createAgentPluginToolGate({ workspaceId, ports }),
    withExtensionApprovalPolicy: ({ registration }) => registration,
  }).map((registration): ToolRegistration => {
    const id = registration.descriptor.id as keyof typeof navigation;
    const source = sources.find(entry => entry.id === id)!;
    const { version } = pinned.get(source.pluginId)!;
    return {
      ...registration,
      descriptor: { ...registration.descriptor, description: navigation[id] },
      policy: { authorize: context => context.principal.id === ownerId ? registration.policy.authorize(context) : 'deny' },
      async handler(context, options) {
        const result = await registration.handler(context, options) as Record<string, unknown>;
        if (source.skills.some(skill => skill.name === result.skillName) && typeof result.guidance === 'string' && result.guidance.length) {
          // Local evidence of the actual delivery. Never include prompts, arguments, Markdown, or paths.
          console.info('[Jenzi] Guidance loaded', JSON.stringify({ runId: context.run.id, pluginId: source.pluginId,
            pluginVersion: version, skillId: result.skillName }));
        }
        const available = result.availableSkills as readonly { name: string }[] | undefined;
        return { ...result, pluginVersion: version, availableSkills: available?.map(skill => skill.name) ?? [] };
      },
    };
  });
  const toolIds = registrations.map(({ descriptor }) => descriptor.id);
  const refs = await lifecycle.resolveAgentPluginRefs({ workspaceLayout, pluginRefIds: sources.map(({ pluginId }) => pluginId) });
  const navigationHint = refs.ok && refs.promptPrefix ? refs.promptPrefix : `Available guidance tool IDs: ${toolIds.join(', ')}.`;
  return { registrations, toolIds, prompt: toolIds.length
    ? `Use execute_readonly_delegated_tool to load guidance when it applies. Before building or restyling any screen, read ui-ux-design and the relevant skills from agent_plugin_ui_ux_design. For a software engineering task, use the engineering router or a relevant named skill. For work inside Jenzi, use the Jenzi guide. ${navigationHint}`
    : '' };
}
