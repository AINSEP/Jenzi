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

export const guidanceWorkspaceId = 'jenzi-guidance';
export const guidanceRoot = (dataDir: string) => join(dataDir, 'agent', 'guidance');
const workspaceId = guidanceWorkspaceId;
// canonical-files-v1 digests of the reviewed Jini payloads at AINSEP/Jini 2f25bd811 (branch software-engineering-plugin-0.3.0).
// CI checks out the same commit (.github/workflows/ci.yml). Move both together after reviewing the payload diff.
const jiniPins = [
  { pluginId: 'software-engineering', version: '0.4.1', digest: '34613df3c98dac205e168418d18d57738bace92694f0068ed9681095bcf748d4' },
  { pluginId: 'react', version: '0.1.0', digest: 'bdfa5a708b5758418de1c86d5de021e598c735a3c836c80664edb1352a84f543' },
  { pluginId: 'expo-rn', version: '0.1.0', digest: '5cf0513a404cc2092c43a98e5e9da6e2f3e9e4643de187edd6e41844d4ad7081' },
  { pluginId: 'design-taste', version: '0.2.0', digest: 'fc81bb5006417ef50d73c151d7e8546830424be0036d2c5ed9377792bb90b95e' },
  { pluginId: 'database', version: '0.1.0', digest: '483f370304c5c7833dd76d38fbceb35b75d08a48d7881876f3e93919eaba6170' },
  { pluginId: 'operations', version: '0.1.0', digest: '37dfa3fcba78f2301edbdf4045b500158250191f4984fe1ebd683d3b3258c59d' },
  { pluginId: 'ai-engineering', version: '0.1.0', digest: '537ca77e6b885ec0a58c2548ec101dc9fd00487508f4b4008cfe561146f191bb' },
] as const;
const design = {
  pluginId: 'ui-ux-design', version: '0.7.2',
  // Canonical digest of the manifest, licenses and Markdown skills, without MCP or host entry points.
  digest: 'b893c5fcc1a21e039dfcaa00422519e573cae9aa20d2bf637dffc48676544328',
  allowPaths: ['plugin.json', 'skills', 'LICENSE', 'NOTICE'],
} as const;
const guide = { pluginId: 'how-jenzi-works', version: '1.4.0' } as const;
export const bundledGuidanceIds = [guide, ...jiniPins, design].map(({ pluginId }) => pluginId);
const require = createRequire(import.meta.url);

const navigation: Partial<Record<string, string>> = {
  agent_plugin_how_jenzi_works: 'How Jenzi works. Read the project, preview, revision, and owner-approval guide.',
  agent_plugin_software_engineering: 'Software engineering skills for implementation, architecture, debugging, testing, and review. Omit skill for the router or request a named skill and optional supporting file.',
  agent_plugin_operations: 'Operations skills for deployment, infrastructure, incident response, and observability. Use jini-observability-boundaries for observability error boundaries.',
  agent_plugin_ui_ux_design: 'Read ui-ux-design and the relevant design skills before building or restyling any screen. Use interface-design for app screens and frontend-accessibility to verify the result. Request a named skill and optional supporting file.',
};

const pointer = (pluginId: string, skill: string) =>
  `execute_readonly_delegated_tool(${JSON.stringify({ toolId: `agent_plugin_${pluginId.replaceAll('-', '_')}`, input: { skill } })})`;
// Structure guidance each app platform must read before it writes code. Only registered tools are named.
// Owner 12-10: React and Expo apps use Orc-BASH, so feature-slice-design is left out as a competing layout.
const orcBash = [['react', 'frontend-react-orcbash'], ['software-engineering', 'orc-bash'], ['software-engineering', 'coding-foundations']] as const;
const platformSkills: Partial<Record<string, readonly (readonly [string, string])[]>> = {
  react: [['react', 'react'], ...orcBash],
  expo: [['expo-rn', 'expo-rn'], ['expo-rn', 'expo-project-structure'], ...orcBash],
  linked: [['react', 'react'], ['expo-rn', 'expo-rn'], ...orcBash],
  vue: [['software-engineering', 'coding-foundations']],
};

/** The per-platform structure brief for a workspace turn, limited to guidance tools registered this boot. */
export function platformGuidancePrompt({ platform, toolIds }: { platform?: string; toolIds: readonly string[] }) {
  const registered = new Set(toolIds);
  const reads = (platformSkills[platform ?? ''] ?? [])
    .filter(([pluginId]) => registered.has(`agent_plugin_${pluginId.replaceAll('-', '_')}`))
    .map(([pluginId, skill]) => pointer(pluginId, skill));
  return reads.length
    ? `Before you create or restructure code in this ${platform} app, read its structure guidance: ${reads.join(', ')}. Follow it over generic habits.`
    : '';
}

export const ownerApprovalInstruction = 'Ask the owner before you download, publish, send, spend, or delete, including with native tools. State the exact action, source or destination, scope, and expected cost if relevant. Wait for explicit approval of those details. If denied, unanswered, or the details change, do not act. Ordinary local edits and builds that do not need downloads may proceed.';
// Owner 12-06 (97c2c14): an Expo-only app's Preview is the phone QR panel, with no running app to check.
export const expoLandingInstruction = 'This is an Expo app, so Preview shows only the phone QR code. When you open Preview for it, tell the user to scan the QR code with Expo Go on their phone to try the app. Do not tell them to check the app in Preview.';
export const resultLandingInstruction = 'When you finish visible work from chat or the dock, make apps.open your last tool call. For Settings, Appearance, Secrets, Trash, Plugins, Agent plugins, Skills or Integrations use shell.open_page. For an explicit history request use shell.back or shell.forward instead. Open the result once, after saving and verifying, with the changed item selected when supported. Use Preview for visual changes or linked sample app tasks, Code with file for code edits, Diff for a successful source undo, Phone for phone controls, or Design with boardId and screenId for a design screen. Skip navigation when the owner asks to stay or the answer is chat-only. Only when apps.open queues the destination, tell the user where they landed, for example “Opened Code on src/App.tsx.” Use shell.page_context for the user’s starting page and typed Jenzi commands for fields. Do not click Jenzi’s UI.';

export function frontmatterField({ markdown, key }: { markdown: string; key: string }) {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1];
  return block?.split(/\r?\n/).find(line => line.startsWith(`${key}:`))?.slice(key.length + 1).trim().replace(/^['"]|['"]$/g, '');
}

function unavailable(): never { throw new Error('Jenzi guidance is loaded only from reviewed local assets.'); }

type GuidanceLayout = ReturnType<typeof createAgentPluginLayout>;
export type GuidanceSeed = {
  layout: GuidanceLayout;
  workspaceLayout: ReturnType<GuidanceLayout['forWorkspace']>;
  lifecycle: ReturnType<typeof createAgentPluginLifecycle>;
  pinned: Map<string, { version: string; digest: string }>;
};

/** Seed reviewed skills before the management screen or assistant can read this store. */
export async function seedJenziGuidance({ dataDir, repoRoot }: { dataDir: string; repoRoot: string }): Promise<GuidanceSeed> {
  const layout = createAgentPluginLayout({ root: guidanceRoot(dataDir) });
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

  async function install(sourceDir: string, pin: { pluginId: string; version: string; digest?: string; enabled?: boolean; allowPaths?: readonly string[] }) {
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
    if (pin.enabled !== undefined) {
      await lifecycle.recordBundledAgentPluginIfAbsent({ workspaceRoot: workspaceLayout.root, pluginId: pin.pluginId }, { enabled: pin.enabled });
    }
    pinned.set(pin.pluginId, { version: pin.version, digest: packed.sha256 });
  }

  await install(fileURLToPath(new URL('./guides/how-jenzi-works/', import.meta.url)), guide);
  const pluginsDir = resolve(process.env.JENZI_AGENT_PLUGINS_DIR || resolve(repoRoot, '..', 'jini-se-plugin', 'packages', 'agent-plugins'));
  for (const pin of jiniPins) {
    try {
      await install(join(pluginsDir, pin.pluginId), { ...pin, enabled: pin.pluginId !== 'design-taste' });
    } catch (error) {
      console.warn(`[Jenzi] Pinned ${pin.pluginId} v${pin.version} guidance is unavailable (${error instanceof Error ? error.message : 'unknown error'}). Check out AINSEP/Jini at the commit named above jiniPins, or set JENZI_AGENT_PLUGINS_DIR to its packages/agent-plugins folder.`);
    }
  }
  try {
    await install(dirname(require.resolve('@jini-ai/agent-plugins/ui-ux-design')), design);
  } catch {
    console.warn('[Jenzi] Pinned ui-ux-design guidance is unavailable. Check the installed @jini-ai/agent-plugins package.');
  }
  await lifecycle.recordBundledAgentPluginDigests({ workspaceRoot: workspaceLayout.root,
    seeded: [...pinned].map(([pluginId, { digest }]) => ({ pluginId, archiveDigest: digest })),
  }).catch(() => console.warn('[Jenzi] Could not save guidance digests. Only this boot’s explicitly pinned tools can be used.'));

  return { layout, workspaceLayout, lifecycle, pinned };
}

/** Bind reviewed skills-only packages. No network, binary contributions or MCP servers. */
export async function loadJenziGuidance({ seed, ownerId }: { seed: GuidanceSeed; ownerId: string }) {
  const { layout, workspaceLayout, lifecycle, pinned } = seed;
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
    const id = registration.descriptor.id;
    const source = sources.find(entry => entry.id === id)!;
    const { version } = pinned.get(source.pluginId)!;
    return {
      ...registration,
      descriptor: { ...registration.descriptor, description: navigation[id] ?? registration.descriptor.description },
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
  return { registrations, toolIds, platformPrompt: (platform?: string) => platformGuidancePrompt({ platform, toolIds }), prompt: toolIds.length
    ? `Use execute_readonly_delegated_tool to load guidance when it applies. Before building or restyling any screen, read ui-ux-design and the relevant skills from agent_plugin_ui_ux_design. For a software engineering task, use the engineering router or a relevant named skill. For work inside Jenzi, use the Jenzi guide. ${navigationHint}`
    : '' };
}
