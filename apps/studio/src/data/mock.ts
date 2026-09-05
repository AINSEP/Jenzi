import type { AgentEvent, ChatMessage } from '@jini-ai/chat/core';
import type { ComposerDiscoveryGroup, ComposerDiscoveryItem, ConversationListItem } from '@jini-ai/chat/react';
import { VIBECODING_TOOL_IDS, type VibecodingToolRunner } from '@jini-ai/vibecoding/react';
import { PROPOSE_EDITS_MACROS } from './vibecodingDocument';

export const PROJECT_TITLE = 'Glassmorphic Landing Page';

export const ACTIONS = [
  'src/components/Navbar.tsx',
  'src/components/Hero.tsx',
  'src/components/InteractiveDashboard.tsx',
  'src/components/GlassPlayground.tsx',
  'src/components/Features.tsx',
  'src/components/Pricing.tsx',
  'src/components/Testimonials.tsx',
  'src/components/FAQ.tsx',
  'src/components/CTA.tsx',
  'src/components/Footer.tsx',
  'src/components/DemoModal.tsx',
  'src/App.tsx',
];

export const RUN_COMMAND = 'npm install && npm run dev';

export type TreeNode = {
  name: string;
  kind: 'folder' | 'file';
  depth: number;
  add?: number;
  del?: number;
  dirty?: boolean;
  children?: TreeNode[];
};

export const TREE: TreeNode[] = [
  {
    name: 'src',
    kind: 'folder',
    depth: 0,
    children: [
      {
        name: 'components',
        kind: 'folder',
        depth: 1,
        children: [
          { name: 'CTA.tsx', kind: 'file', depth: 2 },
          { name: 'DemoModal.tsx', kind: 'file', depth: 2 },
          { name: 'FAQ.tsx', kind: 'file', depth: 2 },
          { name: 'Features.tsx', kind: 'file', depth: 2 },
          { name: 'Footer.tsx', kind: 'file', depth: 2, add: 33, del: 3 },
          { name: 'GlassPlayground.tsx', kind: 'file', depth: 2 },
          { name: 'Hero.tsx', kind: 'file', depth: 2 },
          { name: 'InteractiveDashboard.tsx', kind: 'file', depth: 2, add: 80, del: 3, dirty: true },
          { name: 'Navbar.tsx', kind: 'file', depth: 2 },
          { name: 'Pricing.tsx', kind: 'file', depth: 2, add: 76, del: 3, dirty: true },
          { name: 'Testimonials.tsx', kind: 'file', depth: 2 },
        ],
      },
      { name: 'App.tsx', kind: 'file', depth: 1, add: 47, del: 11 },
      { name: 'index.css', kind: 'file', depth: 1, add: 102 },
      { name: 'main.tsx', kind: 'file', depth: 1 },
      { name: 'vite-env.d.ts', kind: 'file', depth: 1 },
    ],
  },
];

export const CODE = `import React, { useState } from 'react';
import { Navbar } from './components/Navbar';
import { Hero } from './components/Hero';
import { InteractiveDashboard } from './components/InteractiveDashboard';
import { GlassPlayground } from './components/GlassPlayground';
import { Features } from './components/Features';
import { Pricing } from './components/Pricing';
import { Testimonials } from './components/Testimonials';
import { FAQ } from './components/FAQ';
import { CTA } from './components/CTA';
import { Footer } from './components/Footer';
import { DemoModal } from './components/DemoModal';

export function App() {
  const [isDemoModalOpen, setIsDemoModalOpen] = useState(false);

  return (
    <div className="min-h-screen bg-[#171717] text-white font-sans antialiased">

      {/* Top Navbar */}
      <Navbar onOpenDemoModal={() => setIsDemoModalOpen(true)} />

      {/* Main Sections */}
      <main>
        <Hero onOpenDemoModal={() => setIsDemoModalOpen(true)} />
        <InteractiveDashboard />
        <GlassPlayground />
        <Features />
        <Pricing />
        <Testimonials />
        <FAQ />
        <CTA onOpenDemoModal={() => setIsDemoModalOpen(true)} />
      </main>

      <Footer />

      <DemoModal open={isDemoModalOpen} onClose={() => setIsDemoModalOpen(false)} />
    </div>
  );
}`;

export const TERMINAL_LINES = [
  { text: 'added 284 packages, and audited 285 packages in 9s', tone: 'dim' },
  { text: '', tone: 'dim' },
  { text: 'run `npm fund` for details', tone: 'dim' },
  { text: '', tone: 'dim' },
  { text: '> vite-react-typescript-starter@0.0.0 dev', tone: 'prompt' },
  { text: '> vite', tone: 'prompt' },
  { text: '', tone: 'dim' },
  { text: '  VITE v6.0.7  ready in 412 ms', tone: 'ok' },
  { text: '', tone: 'dim' },
  { text: '  ➜  Local:   http://localhost:5173/', tone: 'dim' },
  { text: '  ➜  Network: use --host to expose', tone: 'dim' },
] as const;

/**
 * A humanized label for a `vibecoding.*` tool id, e.g. `"vibecoding.list_parts"` -> `"List parts"`.
 * Used only for the generic tools group in {@link buildVibecodeDiscoveryGroups} — the id itself
 * (not this label) is what `BaseChat.tsx`'s `onDiscoverySelect` actually dispatches on.
 */
function humanizeToolId(toolId: string): string {
  const withoutPrefix = toolId.replace(/^vibecoding\./, '');
  const spaced = withoutPrefix.replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * The composer's "vibecoding" tool catalog — `@jini-ai/chat/react`'s `ComposerDiscoveryGroup[]`,
 * the same host-owned, data-only inventory shape Tovu's admin (`AssistantDock.tsx`) feeds its
 * `<ChatPane composerSlots={{ discoveryGroups }}>` from its Agent Plugins + MCP catalog. `ChatPane`
 * renders these generically (grouped "+" menu, "/" autocomplete) without knowing what a "plugin" or
 * "MCP server" is (`slots.ts`: `kind` is filtered and searched, never switched on).
 *
 * Built from `runner` rather than a hardcoded array — the "Vibecoding tools" group below maps
 * DIRECTLY over `runner.descriptors` (`@jini-ai/vibecoding/react`'s `VibecodingToolRunner`), so a
 * tool added to that package's registry surfaces here with no catalog edit. The "Design" group's
 * three items are the one deliberately hand-authored exception: `vibecoding.propose_edits` takes
 * structured `{ edits: [...] }` input a human can't type into a composer's free-text slash
 * argument, so each item pairs a friendly label with a specific, real edit
 * (`./vibecodingDocument.ts`'s `PROPOSE_EDITS_MACROS`) — the same shape a real agent's OWN decision
 * about what to write would take, just authored ahead of time instead of generated live. Selecting
 * ANY item here still writes its `insertText` into the draft as before (so the transcript reads
 * naturally and `chatTransport.ts`'s scripted reply still matches what was "asked"), but
 * `BaseChat.tsx`'s `onDiscoverySelect` ALSO now calls the real tool through `runner.run(...)` —
 * this is the one line that turns the old "theater over a fixed set of scripts" into a genuine,
 * undoable edit the file viewer and live renderer both reflect immediately.
 *
 * @param runner - the live `VibecodingToolRunner` bound to Studio's one HTML-document session.
 * @returns the composer's full discovery catalog, built fresh from `runner` and the static macros.
 * @complexity O(tool count + macro count) — both fixed and small.
 */
export function buildVibecodeDiscoveryGroups(runner: VibecodingToolRunner): ComposerDiscoveryGroup[] {
  const designItems: ComposerDiscoveryItem[] = PROPOSE_EDITS_MACROS.map((macro) => ({
    id: macro.id,
    label: macro.label,
    description: macro.description,
    kind: 'design',
    insertText: macro.description,
  }));

  const genericToolIds: readonly string[] = [VIBECODING_TOOL_IDS.UNDO, VIBECODING_TOOL_IDS.REDO, VIBECODING_TOOL_IDS.LIST_PARTS];
  const toolItems: ComposerDiscoveryItem[] = runner.descriptors
    .filter((descriptor) => genericToolIds.includes(descriptor.id))
    .map((descriptor) => ({
      id: descriptor.id,
      label: humanizeToolId(descriptor.id),
      description: descriptor.description,
      kind: 'vibecoding-tool',
      insertText: humanizeToolId(descriptor.id),
    }));

  return [
    { id: 'vibecode-design', label: 'Design', items: designItems },
    { id: 'vibecode-tools', label: 'Vibecoding tools', items: toolItems },
    {
      id: 'vibecode-components',
      label: 'Components',
      items: [
        {
          id: 'generate-pricing-table',
          label: 'Generate a new component',
          description: 'Scaffold a pricing table and wire it in',
          kind: 'component',
          insertText: 'Generate a new pricing table component and wire it into the page.',
        },
        {
          id: 'split-dashboard',
          label: 'Split into smaller components',
          description: 'Break up InteractiveDashboard.tsx',
          kind: 'component',
          insertText: 'Split the InteractiveDashboard component into smaller, focused components.',
        },
        {
          id: 'explain-hero',
          label: 'Explain this file',
          description: 'Plain-language walkthrough of Hero.tsx',
          kind: 'component',
          insertText: 'Explain what src/components/Hero.tsx does, in plain language.',
        },
      ],
    },
  ];
}

/** Stable id for the transcript seeded below — the pane's default/active conversation on load,
 *  and the key `ConversationList`'s "active" highlight and `BaseChat`'s mock chat-history map both
 *  key off of. */
export const DEFAULT_CONVERSATION_ID = 'conv-landing-page';

/** One `Write` tool call + its result, in `@jini-ai/chat/core`'s `AgentEvent` shape — the same
 *  pairing `ToolCard.tsx`'s `FileWriteCard` renders as a single checked-off row. */
function writeFileEvents(id: string, path: string): AgentEvent[] {
  return [
    { kind: 'tool_use', id, name: 'Write', input: { file_path: path } },
    { kind: 'tool_result', toolUseId: id, content: '', isError: false },
  ];
}

/** The pane's opening transcript: a build request plus the already-completed scaffold, so the
 *  chat surface reads exactly like the mock it replaces (`ACTIONS.map` in the old `BaseChat.tsx`)
 *  the moment the app loads, with no transport round-trip needed for the first paint. Reuses the
 *  same `ACTIONS`/`RUN_COMMAND` data the old static mock and the file-tree/code-view mocks above
 *  already share, so every panel in the shell keeps telling the same story. */
export const INITIAL_CHAT_MESSAGES: ChatMessage[] = [
  {
    id: 'seed-user',
    role: 'user',
    content: `Build a ${PROJECT_TITLE.toLowerCase()} — hero section, pricing, testimonials, and an FAQ.`,
  },
  {
    id: 'seed-assistant',
    role: 'assistant',
    runStatus: 'succeeded',
    content: `Done — here's your ${PROJECT_TITLE.toLowerCase()}:`,
    events: [
      ...ACTIONS.flatMap((path, i) => writeFileEvents(`seed-write-${i}`, path)),
      { kind: 'tool_use', id: 'seed-bash-0', name: 'Bash', input: { command: RUN_COMMAND, description: 'Install dependencies and start the dev server' } },
      { kind: 'tool_result', toolUseId: 'seed-bash-0', content: TERMINAL_LINES.map((line) => line.text).join('\n'), isError: false },
    ],
  },
];

/** A second, shorter seed transcript — proves the pane's `ConversationList` switcher (below) is
 *  genuinely wired to per-conversation history, not just a decorative header control that always
 *  shows the same messages. */
const PRICING_COPY_MESSAGES: ChatMessage[] = [
  {
    id: 'pricing-seed-user',
    role: 'user',
    content: 'Rename the pricing tiers to Starter / Growth / Scale.',
  },
  {
    id: 'pricing-seed-assistant',
    role: 'assistant',
    runStatus: 'succeeded',
    content: 'Done — tier names updated in Pricing.tsx.',
    events: writeFileEvents('pricing-seed-write-0', 'src/components/Pricing.tsx'),
  },
];

/**
 * Rows for `@jini-ai/chat/react`'s `<ConversationList>`, mirroring Tovu's `AssistantDock.tsx`
 * header switcher — mounted here so switching conversations, not just sending a message, is
 * demonstrably wired end to end. Backed entirely by `BaseChat`'s own local state (no persistence,
 * no backend); `messageCount`/`updatedAt` are static since nothing here actually appends live.
 */
export const INITIAL_CONVERSATIONS: ConversationListItem[] = [
  { id: DEFAULT_CONVERSATION_ID, title: PROJECT_TITLE, messageCount: INITIAL_CHAT_MESSAGES.length, updatedAt: Date.now() },
  { id: 'conv-pricing-copy', title: 'Pricing tier names', messageCount: PRICING_COPY_MESSAGES.length, updatedAt: Date.now() - 3_600_000 },
];

/** Per-conversation transcript lookup for the two seeded rows above — the mock equivalent of
 *  Tovu's server-backed `useAssistantChats` conversation store. */
export const CONVERSATION_MESSAGES: Readonly<Record<string, ChatMessage[]>> = {
  [DEFAULT_CONVERSATION_ID]: INITIAL_CHAT_MESSAGES,
  'conv-pricing-copy': PRICING_COPY_MESSAGES,
};
