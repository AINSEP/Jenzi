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
// The guide versions Jenzi was written against. There are no digests: a different version still loads (it is logged),
// and the lockfile already covers a tampered @jini-ai/agent-plugins. Owner 12-14: hand-rolled digest pins broke on every Jini update.
// CI checks out the sibling Jini guides at the commit named in .github/workflows/ci.yml.
const jiniPins = [
  { pluginId: 'software-engineering', version: '0.4.2' },
  { pluginId: 'react', version: '0.1.1' },
  { pluginId: 'expo-rn', version: '0.1.0' },
  { pluginId: 'design-taste', version: '0.3.0' },
  { pluginId: 'database', version: '0.1.0' },
  { pluginId: 'operations', version: '0.1.0' },
  { pluginId: 'ai-engineering', version: '0.1.0' },
] as const;
const design = {
  pluginId: 'ui-ux-design', version: '0.7.2',
  // Only the manifest, licenses and Markdown skills: no MCP or host entry points.
  allowPaths: ['plugin.json', 'skills', 'LICENSE', 'NOTICE'],
} as const;
const guide = { pluginId: 'how-jenzi-works', version: '1.12.9' } as const;
export const bundledGuidanceIds = [guide, ...jiniPins, design].map(({ pluginId }) => pluginId);
const require = createRequire(import.meta.url);

const navigation: Partial<Record<string, string>> = {
  agent_plugin_how_jenzi_works: 'How Jenzi works. Read the guide to Jenzi pages and tools, where to land when you finish, Preview by app kind, revisions and owner approval.',
  agent_plugin_software_engineering: 'Software engineering skills for implementation, architecture, debugging, testing, and review. Omit skill for the router or request a named skill and optional supporting file.',
  agent_plugin_operations: 'Operations skills for deployment, infrastructure, incident response, and observability. Use jini-observability-boundaries for observability error boundaries.',
  agent_plugin_ui_ux_design: 'Read ui-ux-design and the relevant design skills before building or restyling any screen. Use interface-design for app screens and frontend-accessibility to verify the result. Request a named skill and optional supporting file.',
};

const pointer = (pluginId: string, skill: string) =>
  `execute_readonly_delegated_tool(${JSON.stringify({ toolId: `agent_plugin_${pluginId.replaceAll('-', '_')}`, input: { skill } })})`;
// Structure guidance each app platform must read before it writes code. Only registered tools are named.
// Owner 12-10: React and Expo apps use Orc-BASH, so feature-slice-design is left out as a competing layout.
// The React-specific Orc-BASH guide is left out of an Expo-only app: it would add react-dom habits to a phone app.
const orcBashCore = [['software-engineering', 'orc-bash'], ['software-engineering', 'coding-foundations']] as const;
const orcBashReact = [['react', 'frontend-react-orcbash'], ...orcBashCore] as const;
const platformSkills: Partial<Record<string, readonly (readonly [string, string])[]>> = {
  react: [['react', 'react'], ...orcBashReact],
  expo: [['expo-rn', 'expo-rn'], ['expo-rn', 'expo-project-structure'], ...orcBashCore],
  linked: [['react', 'react'], ['expo-rn', 'expo-rn'], ['expo-rn', 'expo-project-structure'], ...orcBashReact],
  vue: [['software-engineering', 'coding-foundations']],
};

const toolIdOf = (pluginId: string) => `agent_plugin_${pluginId.replaceAll('-', '_')}`;

/** The per-platform structure brief for a workspace turn, limited to guidance tools registered this boot. */
export function platformGuidancePrompt({ platform, toolIds, expoSkills = [] }: { platform?: string; toolIds: readonly string[]; expoSkills?: readonly string[] }) {
  const registered = new Set(toolIds);
  const reads = (platformSkills[platform ?? ''] ?? [])
    .filter(([pluginId]) => registered.has(toolIdOf(pluginId)))
    .map(([pluginId, skill]) => pointer(pluginId, skill));
  return reads.length
    ? `Before you create or restructure code in this ${platform} app, read its structure guidance: ${reads.join(', ')}. Follow it over generic habits.${expoSkillMenu({ platform, toolIds, expoSkills })}`
    : '';
}

/**
 * The Expo skills a phone app may read on demand. The installed plugin supplies the whole menu; only the
 * skills a task needs are loaded. An app turn already carries the required guides, so it adds only this menu.
 */
export function expoSkillMenu({ platform, toolIds, expoSkills = [] }: { platform?: string; toolIds: readonly string[]; expoSkills?: readonly string[] }) {
  const mobile = (platform === 'expo' || platform === 'linked') && toolIds.includes('agent_plugin_expo_rn');
  return mobile && expoSkills.length ? ` Read the relevant skills with agent_plugin_expo_rn. Available Expo skills: ${expoSkills.join(', ')}.` : '';
}

// Owner 12-14 ("Why would opening those be optional?"): the Stillwave build read only ui-ux-design and never saw the
// core/ and faces layout. Every app turn now gets the Jenzi guide, the software-engineering router and the platform's
// structure skills in its system prompt, so reading them is not something the model can skip.
const requiredEverywhere = [['how-jenzi-works', 'how-jenzi-works'], ['software-engineering', 'software-engineering']] as const;

/** The [plugin, skill] guides an app turn must carry: the Jenzi guide, the engineering router, then the platform's structure skills. */
export function requiredGuideReads({ platform }: { platform?: string }): (readonly [string, string])[] {
  const all = [...requiredEverywhere, ...(platformSkills[platform ?? ''] ?? [])];
  return all.filter(([plugin, skill], index) => all.findIndex(([otherPlugin, otherSkill]) => otherPlugin === plugin && otherSkill === skill) === index);
}

/**
 * The part of the Jenzi guide an app turn needs: the app kinds and faces layout, then the routing table. The rest
 * (sidebar, admin, local access, pitfalls) stays one `agent_plugin_how_jenzi_works` read away. Falls back to the whole guide
 * if the headings move, so a reworded guide never leaves a turn with nothing.
 */
export function jenziGuideExcerpt(markdown: string) {
  const kinds = /^\*\*App kinds and Preview\.\*\*[\s\S]*?(?=^\*\*(?!App kinds)|^## )/m.exec(markdown)?.[0];
  const routing = /^## Routing table\n[\s\S]*?(?=^## |(?![\s\S]))/m.exec(markdown)?.[0];
  if (!kinds || !routing) return markdown;
  return `${kinds.trim()}\n\n${routing.trim()}\n\n(Excerpt of the Jenzi guide. Read the rest with agent_plugin_how_jenzi_works when a task needs it.)`;
}

/** Reserve room for the new app id, instructions and guide links under Jini's 12,000-character inline result limit. */
function creationExcerpt(skill: string, text: string) {
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
  const section = skill === 'coding-foundations' ? '## Core Rules' : skill === 'frontend-react-orcbash' ? '## Core Model' : '';
  const start = section ? body.indexOf(section) : 0;
  const excerpt = body.slice(Math.max(0, start)).split(/\n(?:## |\x60\x60\x60)/, 1)[0]!.trim();
  if (excerpt.length <= 1_000) return excerpt;
  const first = excerpt.slice(0, 1_000);
  const end = first.lastIndexOf('\n');
  return (end > 200 ? first.slice(0, end) : first) + '…';
}

/** A guide that could not load is named, so the model must say so instead of guessing. */
export function formatRequiredGuides({ loaded, missing, creating = false }: {
  loaded: readonly { pluginId: string; skill: string; text: string }[]; missing: readonly (readonly [string, string])[]; creating?: boolean;
}) {
  const blocks = loaded.map(({ pluginId, skill, text }) => `### ${pluginId} / ${skill}\n${creating ? creationExcerpt(skill, text) : text.trim()}`);
  const gaps = missing.map(([pluginId, skill]) => `${pluginId} / ${skill}`);
  const intro = creating ? 'Required guide excerpts for the new app. Use the linked tools for the complete guides.'
    : 'REQUIRED GUIDES, already loaded for this turn. Follow them over generic habits and do not skip them. Shared rules and logic go in core/, never in a face.';
  return [
    blocks.length ? `${intro}\n\n${blocks.join('\n\n')}` : '',
    gaps.length ? `These required guides could not be loaded in this Jenzi install: ${gaps.join(', ')}. Tell the owner this in your first reply, and do not guess the app layout they would have described.` : '',
  ].filter(Boolean).join('\n\n');
}

export const ownerApprovalInstruction = 'Ask the owner before you download, publish, send, spend, or delete, including with native tools. State the exact action, source or destination, scope, and expected cost if relevant. Wait for explicit approval of those details. If denied, unanswered, or the details change, do not act. Ordinary local edits and builds that do not need downloads may proceed.';
// Owner 12-10: one-off landing and Preview rules live in the how-jenzi-works guide; the prompt only points to it.
export const guideInstruction = 'For Jenzi pages and tools, where to land the owner when you finish visible work, and what Preview shows for Web, Mobile and Both apps, read the Jenzi guide with agent_plugin_how_jenzi_works.';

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

// Keep every package edge visible to the boundary checker. Resolve lazily so one absent
// export can fall back to the checkout without preventing other guides from loading.
const guideExports = {
  'software-engineering': () => require.resolve('@jini-ai/agent-plugins/software-engineering'),
  react: () => require.resolve('@jini-ai/agent-plugins/react'),
  'expo-rn': () => require.resolve('@jini-ai/agent-plugins/expo-rn'),
  'design-taste': () => require.resolve('@jini-ai/agent-plugins/design-taste'),
  database: () => require.resolve('@jini-ai/agent-plugins/database'),
  operations: () => require.resolve('@jini-ai/agent-plugins/operations'),
  'ai-engineering': () => require.resolve('@jini-ai/agent-plugins/ai-engineering'),
  'ui-ux-design': () => require.resolve('@jini-ai/agent-plugins/ui-ux-design'),
};

/** The folder in the published @jini-ai/agent-plugins package, if that package ships this guide. */
function packagedGuide(pluginId: keyof typeof guideExports) {
  try { return dirname(guideExports[pluginId]()); } catch { return undefined; }
}

/**
 * Where to load a guide from: the published package first, then the sibling Jini checkout. The first folder at the version Jenzi
 * expects wins; if none match, the first one that exists is used and the version found is logged by install().
 * TODO: remove the checkout fallback once @jini-ai/agent-plugins publishes every guide (Jini was asked to).
 */
async function guideSource({ pluginId, version, checkout }: { pluginId: keyof typeof guideExports; version: string; checkout?: string }) {
  const found: { dir: string; version: unknown }[] = [];
  for (const dir of [packagedGuide(pluginId), checkout && join(checkout, pluginId)]) {
    if (!dir) continue;
    try { found.push({ dir, version: JSON.parse(await readFile(join(dir, 'plugin.json'), 'utf8')).version }); } catch { /* not there */ }
  }
  const chosen = found.find(row => row.version === version) ?? found[0];
  if (!chosen) throw new Error('no folder with this guide');
  return chosen.dir;
}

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

  async function install(sourceDir: string, pin: { pluginId: string; version: string; enabled?: boolean; allowPaths?: readonly string[] }) {
    const packed = await lifecycle.packAgentPluginDirectory({ sourceDir }, {
      digestEncoding: 'canonical-files-v1', symlinkPolicy: 'reject', specialFilePolicy: 'reject',
      ...(pin.allowPaths ? { allowPaths: pin.allowPaths, excludeNames: ['mcp.json'] } : {}),
      limits: { maxEntries: 1500, maxDepth: 16, maxFiles: 1000, maxFileBytes: 1_210_000, maxTotalBytes: 7_200_000, maxArchiveBytes: 7_200_000 },
    });
    const manifest = JSON.parse(await readFile(join(sourceDir, 'plugin.json'), 'utf8'));
    if (manifest.name !== pin.pluginId || typeof manifest.version !== 'string') throw new Error('Unexpected guidance identity.');
    if (manifest.version !== pin.version) {
      console.warn(`[Jenzi] ${pin.pluginId} guidance is version ${manifest.version}; Jenzi was written against ${pin.version}. Loading what is there.`);
    }
    if (!packed.archiveReader) throw new Error('Jini did not supply a snapshot reader.');
    await lifecycle.installAgentPlugin({ archive: packed.bytes, expectedSha256: packed.sha256,
      archiveReader: packed.archiveReader, layout, workspaceId }, { pruneSupersededRevisions: false });
    if (pin.enabled !== undefined) {
      await lifecycle.recordBundledAgentPluginIfAbsent({ workspaceRoot: workspaceLayout.root, pluginId: pin.pluginId }, { enabled: pin.enabled });
    }
    pinned.set(pin.pluginId, { version: manifest.version, digest: packed.sha256 });
  }

  await install(fileURLToPath(new URL('./guides/how-jenzi-works/', import.meta.url)), guide);
  const pluginsDir = resolve(process.env.JENZI_AGENT_PLUGINS_DIR || resolve(repoRoot, '..', 'jini-se-plugin', 'packages', 'agent-plugins'));
  for (const pin of jiniPins) {
    try {
      const sourceDir = await guideSource({ pluginId: pin.pluginId, version: pin.version, checkout: pluginsDir });
      await install(sourceDir, { ...pin, enabled: pin.pluginId !== 'design-taste' });
    } catch (error) {
      console.error(`[Jenzi] Guidance ${pin.pluginId} v${pin.version} is unavailable (${error instanceof Error ? error.message : 'unknown error'}). Add it to @jini-ai/agent-plugins, or check out AINSEP/Jini and set JENZI_AGENT_PLUGINS_DIR to its packages/agent-plugins folder.`);
    }
  }
  try {
    await install(await guideSource({ pluginId: design.pluginId, version: design.version }), design);
  } catch (error) {
    console.error(`[Jenzi] Guidance ${design.pluginId} v${design.version} is unavailable (${error instanceof Error ? error.message : 'unknown error'}). Check the installed @jini-ai/agent-plugins package.`);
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
  const expoSkills = sources.find(source => source.pluginId === 'expo-rn')?.skills.map(skill => skill.name).sort() ?? [];
  const refs = await lifecycle.resolveAgentPluginRefs({ workspaceLayout, pluginRefIds: sources.map(({ pluginId }) => pluginId) });
  const byToolId = new Map(registrations.map(registration => [registration.descriptor.id, registration]));
  /** Read the required guides through the same gate and handler the model's own read would use, so a disabled plugin stays off. */
  async function readRequiredGuides({ platform, creating = false }: { platform?: string; creating?: boolean }) {
    const principal = { id: ownerId, roles: ['owner'] };
    // Lobby turns already have the common guides. Only the selected platform becomes known at apps.create.
    const reads = creating ? platformSkills[platform ?? ''] ?? [] : requiredGuideReads({ platform });
    const results = await Promise.all(reads.map(async ([pluginId, skill]) => {
      const registration = byToolId.get(toolIdOf(pluginId));
      const context = { executionId: `guidance-${pluginId}-${skill}`, principal, run: { id: 'required-guidance' }, input: { skill }, signal: AbortSignal.timeout(5_000) };
      try {
        if (!registration || await registration.policy.authorize({ principal, run: context.run, tool: registration.descriptor, input: context.input }) !== 'allow') throw new Error('unavailable');
        const result = await registration.handler(context, {}) as { guidance?: unknown; skillName?: unknown };
        if (result.skillName !== skill || typeof result.guidance !== 'string' || !result.guidance.trim()) throw new Error('empty');
        return { pluginId, skill, text: pluginId === 'how-jenzi-works' ? jenziGuideExcerpt(result.guidance) : result.guidance };
      } catch { return [pluginId, skill] as const; }
    }));
    const loaded = results.filter((row): row is { pluginId: string; skill: string; text: string } => !Array.isArray(row));
    const missing = results.filter((row): row is readonly [string, string] => Array.isArray(row));
    if (missing.length) console.error(`[Jenzi] Required guides could not be loaded for a ${platform ?? 'no-platform'} turn: ${missing.map(([plugin, skill]) => `${plugin}/${skill}`).join(', ')}.`);
    return { text: formatRequiredGuides({ loaded, missing, creating }), complete: missing.length === 0,
      plugins: [...new Set(loaded.map(row => row.pluginId))] };
  }
  // The installed guides do not change within this snapshot, so the formatted text is read once per platform and reused. A guide
  // that failed to load is not remembered, so the next turn tries again.
  const formatted = new Map<string, Awaited<ReturnType<typeof readRequiredGuides>>>();
  async function requiredGuidance({ platform, onLoaded }: { platform?: string; runId?: string; onLoaded?: (ids: readonly string[]) => void }) {
    const key = platform ?? '';
    const guides = formatted.get(key) ?? await readRequiredGuides({ platform });
    if (guides.complete) formatted.set(key, guides);
    onLoaded?.(guides.plugins);
    return guides.text;
  }
  const navigationHint = refs.ok && refs.promptPrefix ? refs.promptPrefix : `Available guidance tool IDs: ${toolIds.join(', ')}.`;
  return { registrations, toolIds, requiredGuidance, skillMenu: (platform?: string) => expoSkillMenu({ platform, toolIds, expoSkills }),
    async platformPrompt(platform: string) {
      const { text } = await readRequiredGuides({ platform, creating: true });
      return [text, platformGuidancePrompt({ platform, toolIds, expoSkills })].filter(Boolean).join('\n\n');
    }, prompt: toolIds.length
    ? `Use execute_readonly_delegated_tool to load guidance when it applies. Before building or restyling any screen, read ui-ux-design and the relevant skills from agent_plugin_ui_ux_design. For a software engineering task, use the engineering router or a relevant named skill. For work inside Jenzi, use the Jenzi guide. ${navigationHint}`
    : '' };
}
