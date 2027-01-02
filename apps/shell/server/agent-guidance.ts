import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isReadOnlyTool, type ToolRegistration } from '@jini-ai/core';
import { createAgentPluginLayout, createAgentPluginLifecycle } from '@jini-ai/agent-plugins/lifecycle';
import { buildAgentPluginToolRegistrations, createAgentPluginToolGate, loadInstalledAgentPluginToolSources,
  type AgentPluginHostToolPorts, type AgentPluginScopeResolver } from '@jini-ai/agent-plugins/lifecycle/host-tools';
import { createNodeAgentPluginEffects } from '@jini-ai/node-adapters/agent-plugins';
import { writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { readBootIdentity, withFileLock } from '@jini-ai/platform/fs/file-lock';
import { installLimits, pluginArchiveNetwork } from './composition/agent-plugin-network.ts';

export const guidanceWorkspaceId = 'jenzi-guidance';
export const guidanceRoot = (dataDir: string) => join(dataDir, 'agent', 'guidance');
const workspaceId = guidanceWorkspaceId;
// The guide versions Jenzi was written against. There are no digests: a different version still loads (it is logged),
// and the lockfile already covers a tampered @jini-ai/agent-plugins. Owner 12-14: hand-rolled digest pins broke on every Jini update.
// CI verifies the installed payload against the matching published @jini-ai/plugin-catalog.
export const jiniPins = [
  { pluginId: 'software-engineering', version: '0.4.5' },
  { pluginId: 'react', version: '0.1.3' },
  { pluginId: 'expo-rn', version: '0.1.7' },
  { pluginId: 'design-taste', version: '0.3.0' },
  { pluginId: 'database', version: '0.1.0' },
  { pluginId: 'operations', version: '0.1.2' },
  { pluginId: 'ai-engineering', version: '0.1.0' },
] as const;
const design = {
  pluginId: 'ui-ux-design', version: '0.7.2',
  // Only the manifest, licenses and Markdown skills: no MCP or host entry points.
  allowPaths: ['plugin.json', 'skills', 'LICENSE', 'NOTICE'],
} as const;
const guide = { pluginId: 'how-jenzi-works', version: '1.12.30' } as const;
const github = { pluginId: 'github', version: '0.1.0', enabled: true } as const;
const cloudflare = { pluginId: 'cloudflare-pages', version: '0.1.0', enabled: true } as const;
export const jiniGuidanceIds = [...jiniPins, design].map(({ pluginId }) => pluginId);
export const bundledGuidanceIds = [guide.pluginId, github.pluginId, cloudflare.pluginId, ...jiniGuidanceIds];
const require = createRequire(import.meta.url);

const navigation: Partial<Record<string, string>> = {
  agent_plugin_github: 'GitHub in Jenzi. Read push-code for a private source backup or github-pages for a public website. Skills only.',
  agent_plugin_cloudflare_pages: 'Read cloudflare-pages for Cloudflare Pages setup, review, deployment limits and live verification in Jenzi.',
  agent_plugin_how_jenzi_works: 'How Jenzi works. Find pages, tools, result links, Preview by app kind, revisions and owner approval.',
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
const mobileUi = [['expo-rn', 'expo-ui'], ['expo-rn', 'expo-native-ui']] as const;
const phoneSkills = [['expo-rn', 'expo-rn'], ['expo-rn', 'expo-project-structure'], ...mobileUi] as const;
const platformSkills: Partial<Record<string, readonly (readonly [string, string])[]>> = {
  react: [['react', 'react'], ...orcBashReact],
  expo: [...phoneSkills, ...orcBashCore],
  linked: [['react', 'react'], ...phoneSkills, ...orcBashReact],
  'mobile-ui': mobileUi,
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
  // A restricted Preview repair cannot use the general tool catalog or follow its navigation.
  if (platform === 'mobile-ui') return [...mobileUi];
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
  // The native UI guide's first component rule fills an entire paragraph. Cutting back
  // to the preceding line can drop that rule and leave only the navigation preamble.
  if (excerpt.length <= 800) return excerpt;
  const first = excerpt.slice(0, 800);
  if (skill === 'expo-native-ui') return first + '…';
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

export const ownerApprovalInstruction = [
  'Ask the owner before you post, send, spend, or delete, including with native tools. Ask for consent before tracking and keep secrets private.',
  'For a requested action with its own approval card, call the tool directly once you know the details. The card is the question. Do not ask for permission in plain text first, even when the owner says “ask me first”.',
  'If the owner asks to approve a change first and any part of it has no card, make no part of the change before they answer: state the whole change and wait for their answer in chat. A card shown later does not cover files already saved.',
  'Use one workspace.add_package call with the packages array for all requested packages. Adding, updating and removing an app’s packages, changing AI agent settings and downloading the Expo SDK have no card: do them directly, then tell the owner what you did. Turning on an Agent permissions switch that is off, or changing the deletion approval setting, does show a card. shipping.push and shipping.publish present their own cards.',
  'Before deleting any files, gather every path into one workspace.delete_files call. Use that card for all file deletions, including files you created this turn and requests that mention shell deletion. Report any danger returned by the tool to the owner.',
  'A chat message cannot approve a card. If the card fails or expires, report what happened. Only an explicit Deny means the owner denied the request.',
  'For any other post, send, spend or delete without a card, state the exact action, source or destination, scope, and expected cost if relevant. Wait for explicit approval of those details. If denied, unanswered, or the details change, do not act.',
  'Proceed without asking for free local work, such as starting an already-installed phone preview, making ordinary edits, or building. Follow any approval card required by the tool.',
].join(' ');
// Owner 12-10: one-off landing and Preview rules live in the how-jenzi-works guide; the prompt only points to it.
export const guideInstruction = 'For Jenzi pages and tools, how to offer result links, and Preview for Web, Mobile and Both apps, read the Jenzi guide with agent_plugin_how_jenzi_works.';

export function frontmatterField({ markdown, key }: { markdown: string; key: string }) {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1];
  return block?.split(/\r?\n/).find(line => line.startsWith(`${key}:`))?.slice(key.length + 1).trim().replace(/^['"]|['"]$/g, '');
}


type GuidanceLayout = ReturnType<typeof createAgentPluginLayout>;
export type GuidanceSeed = {
  layout: GuidanceLayout;
  workspaceLayout: ReturnType<GuidanceLayout['forWorkspace']>;
  lifecycle: ReturnType<typeof createAgentPluginLifecycle>;
  pinned: Map<string, { version: string; digest: string }>;
};

// Resolve each published entry independently so an absent export affects only that guide.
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

export type GuideDirectory = (pluginId: keyof typeof guideExports) => string;
const packagedGuide: GuideDirectory = pluginId => dirname(guideExports[pluginId]());

/** Seed reviewed skills before the management screen or assistant can read this store. */
export async function seedJenziGuidance({ dataDir, guideDirectory = packagedGuide, reporter }: {
  reporter?: Pick<ErrorReporter, 'record'>;
  dataDir: string; guideDirectory?: GuideDirectory;
}): Promise<GuidanceSeed> {
  const layout = createAgentPluginLayout({ root: guidanceRoot(dataDir) });
  const workspaceLayout = layout.forWorkspace({ workspaceId });
  const effects = createNodeAgentPluginEffects({ withFileLock, writeJsonFileAtomicAsync, readBootIdentity });
  const lifecycle = createAgentPluginLifecycle({ ...effects, layout, productName: 'Jenzi', extensionNamespace: 'jini',
    deliveryMode: 'pointer',
    formatPluginToolPointer: ({ pluginId, skill, file }) =>
      `execute_readonly_delegated_tool(${JSON.stringify({ toolId: `agent_plugin_${pluginId.replaceAll('-', '_')}`, input: { skill, file } })})`,
    seededEnabledPluginIds: new Set(), retiredBundledPlugins: new Map(), bundledArchiveMagic: 'JENZIGUIDANCE1\n',
    ...pluginArchiveNetwork(),
    // Boot only seeds packages. The shared plugin store publishes the active MCP roster after seeding.
    mcpProvisioning: { async provision() {}, async setEnabled() {}, async remove() {}, async notifyRosterChanged() {} },
  });
  const pinned = new Map<string, { version: string; digest: string }>();

  async function install(sourceDir: string, pin: { pluginId: string; version: string; enabled?: boolean; allowPaths?: readonly string[] }) {
    const packed = await lifecycle.packAgentPluginDirectory({ sourceDir }, {
      digestEncoding: 'canonical-files-v1', symlinkPolicy: 'reject', specialFilePolicy: 'reject',
      ...(pin.allowPaths ? { allowPaths: pin.allowPaths, excludeNames: ['mcp.json'] } : {}),
      limits: installLimits,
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
  await install(fileURLToPath(new URL('./guides/github/', import.meta.url)), github);
  await install(fileURLToPath(new URL('./guides/cloudflare-pages/', import.meta.url)), cloudflare);
  for (const pin of jiniPins) {
    try {
      await install(guideDirectory(pin.pluginId), { ...pin, enabled: true });
    } catch (error) {
      console.error(`[Jenzi] Guidance ${pin.pluginId} v${pin.version} is unavailable (${error instanceof Error ? error.message : 'unknown error'}). Check the installed @jini-ai/agent-plugins package.`);
    }
  }
  try {
    await install(guideDirectory(design.pluginId), design);
  } catch (error) {
    console.error(`[Jenzi] Guidance ${design.pluginId} v${design.version} is unavailable (${error instanceof Error ? error.message : 'unknown error'}). Check the installed @jini-ai/agent-plugins package.`);
  }
  await lifecycle.recordBundledAgentPluginDigests({ workspaceRoot: workspaceLayout.root,
    seeded: [...pinned].map(([pluginId, { digest }]) => ({ pluginId, archiveDigest: digest })),
  }).catch((error: unknown) => {
    console.warn('[Jenzi] Could not save guidance digests. Only this boot’s explicitly pinned tools can be used.');
    reporter?.record({ error: new Error('Guidance digests could not be saved.', { cause: error }), step: 'Save guidance digests', operation: 'jenzi.plugins' });
  });

  return { layout, workspaceLayout, lifecycle, pinned };
}

/** Bind reviewed skills-only packages. No network, binary contributions or MCP servers. */
export async function loadJenziGuidance({ seed, ownerId, scopeFor }: {
  seed: GuidanceSeed; ownerId: string; scopeFor?: AgentPluginScopeResolver;
}) {
  const { layout, lifecycle, pinned } = seed;
  const ports: AgentPluginHostToolPorts = {
    layout, activations: lifecycle,
    lifecycle: { ...lifecycle, listInstalledPlugins: async input => (await lifecycle.listInstalledPlugins(input))
      .filter(plugin => pinned.get(plugin.pluginId)?.digest === plugin.archiveDigest) },
    permissions: { use: 'jenzi.guidance.read', enable: 'jenzi.guidance.manage' },
    readFrontmatterField: frontmatterField,
    memory: { pluginMemory: lifecycle.pluginMemory, appendNotes: async ({ guidance }) => guidance },
  };
  const sources = await loadInstalledAgentPluginToolSources({ workspaceId, ports });
  const gate = createAgentPluginToolGate({ workspaceId, ports }, { scopeFor });
  const registrations = buildAgentPluginToolRegistrations({ sources, ports, gate,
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
  const byToolId = new Map(registrations.map(registration => [registration.descriptor.id, registration]));
  async function scopeAllowsGuide(pluginId: string, pluginScope?: string) {
    if (!pluginScope) return true;
    const source = sources.find(item => item.id === toolIdOf(pluginId));
    return source ? gate.isCallable(source, { pluginScope }) : false;
  }
  /** Read the required guides through the same gate and handler the model's own read would use, so a disabled plugin stays off. */
  async function readRequiredGuides({ platform, creating = false, hidden, pluginScope }: {
    platform?: string; creating?: boolean; hidden?: ReadonlySet<string>; pluginScope?: string;
  }) {
    const principal = { id: ownerId, roles: ['owner'] };
    // Lobby turns already have the common guides. Only the selected platform becomes known at apps.create.
    const reads = creating ? platformSkills[platform ?? ''] ?? [] : requiredGuideReads({ platform });
    const visible = reads.filter(([pluginId]) => !hidden?.has(toolIdOf(pluginId)));
    const results = await Promise.all(visible.map(async ([pluginId, skill]) => {
      const registration = byToolId.get(toolIdOf(pluginId));
      const context = { executionId: `guidance-${pluginId}-${skill}`, principal, run: { id: 'required-guidance' }, input: { skill }, signal: AbortSignal.timeout(5_000) };
      try {
        if (!registration || !isReadOnlyTool({ descriptor: registration.descriptor })) throw new Error('unavailable');
        if (!await scopeAllowsGuide(pluginId, pluginScope)) throw new Error('unavailable');
        if (await registration.policy.authorize({ principal, run: context.run, tool: registration.descriptor, input: context.input }) !== 'allow') throw new Error('unavailable');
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
  type ScopeOptions = { hidden?: ReadonlySet<string>; pluginScope?: string };
  async function requiredGuidance({ platform, onLoaded, hidden, pluginScope }: ScopeOptions & {
    platform?: string; onLoaded?: (ids: readonly string[]) => void;
  }) {
    const key = platform ?? '';
    const cached = pluginScope ? undefined : formatted.get(key);
    const guides = cached ?? await readRequiredGuides({ platform, hidden, pluginScope });
    if (!pluginScope && guides.complete) formatted.set(key, guides);
    onLoaded?.(guides.plugins);
    return guides.text;
  }
  const available = (hidden?: ReadonlySet<string>) => toolIds.filter(id => !hidden?.has(id));
  function prompt(hidden?: ReadonlySet<string>) {
    const ids = available(hidden);
    if (!ids.length) return '';
    const special = [
      ids.includes('agent_plugin_ui_ux_design') && 'Before building or restyling any screen, read ui-ux-design and the relevant skills from agent_plugin_ui_ux_design.',
      ids.includes('agent_plugin_software_engineering') && 'For a software engineering task, use the engineering router or a relevant named skill.',
      ids.includes('agent_plugin_how_jenzi_works') && 'For work inside Jenzi, use the Jenzi guide.',
    ];
    // Jini's resolver marks plugins the owner pinned. Jenzi's own guides are only offered, so they are listed by tool ID.
    const navigationHint = `Available guidance tool IDs: ${ids.join(', ')}.`;
    return ['Use execute_readonly_delegated_tool to load guidance when it applies.', ...special, navigationHint].filter(Boolean).join(' ');
  }
  return { registrations, sources, toolIds, requiredGuidance, prompt,
    skillMenu: (platform?: string, hidden?: ReadonlySet<string>) => expoSkillMenu({ platform, toolIds: available(hidden), expoSkills }),
    async platformPrompt(platform: string, { hidden, pluginScope }: ScopeOptions = {}) {
      const { text } = await readRequiredGuides({ platform, creating: true, hidden, pluginScope });
      return [text, platformGuidancePrompt({ platform, toolIds: available(hidden), expoSkills })].filter(Boolean).join('\n\n');
    },
  };
}
