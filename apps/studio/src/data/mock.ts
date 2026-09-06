import type { ChatMessage } from '@jini-ai/chat/core';
import type { ComposerDiscoveryGroup, ComposerDiscoveryItem, ConversationListItem } from '@jini-ai/chat/react';
import { VIBECODING_TOOL_IDS, type VibecodingToolRunner } from '@jini-ai/vibecoding/react';
import { PROPOSE_EDITS_MACROS } from './vibecodingDocument';

export const PROJECT_TITLE = 'Glassmorphic Landing Page';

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

/** Stable id for the one conversation Studio starts with before any real session has been
 *  persisted — see `../components/BaseChat.hooks.ts`'s `readStoredChatHistory`, which takes over
 *  from here the moment a real session exists. `ConversationList`'s "active" highlight and the
 *  chat-history map below both key off of it. */
export const DEFAULT_CONVERSATION_ID = 'conv-default';

/**
 * Studio's first-ever landing state: one empty, untitled conversation, no messages.
 *
 * This used to seed a whole finished build — a user request plus a completed multi-file scaffold
 * and an `npm install && npm run dev` transcript, as if the agent had already built something.
 * Nothing had. That was fiction rendered as history, and it was not just cosmetic:
 * `../data/chatTransport.ts`'s `composeRunPrompt` sends the pane's full history as prior turns to
 * the real agent, so the first real message typed into that seeded conversation reached the model
 * with a fabricated project already "done" in front of it. Same problem, smaller copy, existed for
 * the second seeded conversation this file used to carry (a fake "renamed the pricing tiers" turn),
 * kept only to prove the conversation switcher was wired to per-conversation history — a real test
 * for that belongs in a test file, not in data the agent can read.
 *
 * `null` here matches `Diff`'s own rule (`../components/Workbench.tsx`'s `DiffView`): an honest
 * empty state beats an invented one. `ConversationList` renders a `null` title as "Untitled".
 */
export const INITIAL_CONVERSATIONS: ConversationListItem[] = [
  { id: DEFAULT_CONVERSATION_ID, title: null, messageCount: 0, updatedAt: Date.now() },
];

/** Per-conversation transcript lookup, seeded empty for the same reason as `INITIAL_CONVERSATIONS`
 *  above — the mock equivalent of Tovu's server-backed `useAssistantChats` conversation store. As of
 *  `BaseChat.hooks.ts`'s `useChatHistory`, this is only the very first value: a real session
 *  overwrites it in `localStorage` and is read back on the next load. */
export const CONVERSATION_MESSAGES: Readonly<Record<string, ChatMessage[]>> = {
  [DEFAULT_CONVERSATION_ID]: [],
};
