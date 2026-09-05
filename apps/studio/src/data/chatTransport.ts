import type { AgentEvent, ChatRunStatus, ChatTransport, RunHandlers, StartRunInput } from '@jini-ai/chat/core';

/**
 * @file A stubbed `ChatTransport` — the one seam `@jini-ai/chat/react`'s `<ChatPane>` needs to
 * start/reattach/stop a run (`ChatTransport`, `@jini-ai/chat/core`). Zana Studio is a UI shell
 * with no backend, model, or API key wired up, so this fakes the one behavior a demo actually
 * needs — "typing something and hitting send produces a plausible streamed reply" — instead of
 * leaving the composer non-functional. Mirrors Tovu's own precedent for exactly this seam
 * (`apps/site-chat/src/site-assistant-transport.ts`), scaled down to a canned reply since there is
 * no real site/agent behind it here.
 *
 * `selectReplyScript` below is the one addition beyond that precedent: it picks a different canned
 * script depending on which "vibecoding tool" macro (`../data/mock.ts`'s
 * `VIBECODE_DISCOVERY_GROUPS`) produced the outgoing message, so choosing "Add dark-mode toggle"
 * vs. "Explain this file" from the composer's discovery menu visibly does different things instead
 * of replaying the same hero-edit reply regardless of what was asked. There is still no real tool
 * execution behind any of it — this is staged theater over a fixed set of scripts, not a router to
 * a live agent.
 */

/** One scripted event, paired with the delay (ms) before `playScript` emits it — a flat streamed
 *  list would render everything in one frame, which looks identical to the static seed transcript
 *  a reply is meant to visually distinguish itself from. */
type ScriptStep = readonly [AgentEvent, number];

/** Fallback script for any message that doesn't match a known vibecoding-tool macro below. */
const DEFAULT_REPLY_SCRIPT: readonly ScriptStep[] = [
  [{ kind: 'text', text: "On it — updating the hero section now.\n\n" }, 260],
  [{ kind: 'tool_use', id: 'reply-edit-0', name: 'Edit', input: { file_path: 'src/components/Hero.tsx', edits: [{}] } }, 420],
  [{ kind: 'tool_result', toolUseId: 'reply-edit-0', content: '', isError: false }, 520],
  [{ kind: 'text', text: "Updated. Let me know if you'd like another pass." }, 320],
];

/**
 * One `(keyword match, script, edited file)` rule per vibecoding-tool macro that should produce a
 * visibly different reply. Matched in order against the outgoing message's lowercased text; the
 * first hit wins. A data table rather than an if/else chain, so adding a rule for a new discovery
 * item never grows this module's branching complexity.
 */
const TOOL_REPLY_RULES: ReadonlyArray<{ readonly keyword: string; readonly filePath: string; readonly summary: string }> = [
  { keyword: 'dark-mode toggle', filePath: 'src/components/Navbar.tsx', summary: 'Dark-mode toggle added to the navbar.' },
  { keyword: 'full-bleed', filePath: 'src/components/Hero.tsx', summary: 'Hero section now stretches full-bleed.' },
  { keyword: 'color palette', filePath: 'src/index.css', summary: 'Palette swapped to warmer tones.' },
  { keyword: 'pricing table component', filePath: 'src/components/PricingTable.tsx', summary: 'New pricing table component wired in.' },
  { keyword: 'smaller, focused components', filePath: 'src/components/InteractiveDashboard.tsx', summary: 'InteractiveDashboard split into smaller components.' },
];

/** Builds the `[text, edit, text]` script an ordinary file-editing reply follows, parameterized by
 *  which file it touches and how it summarizes the change. */
function buildEditReplyScript(filePath: string, summary: string): readonly ScriptStep[] {
  return [
    [{ kind: 'text', text: `On it — updating ${filePath} now.\n\n` }, 260],
    [{ kind: 'tool_use', id: 'reply-edit-0', name: 'Edit', input: { file_path: filePath, edits: [{}] } }, 420],
    [{ kind: 'tool_result', toolUseId: 'reply-edit-0', content: '', isError: false }, 520],
    [{ kind: 'text', text: `${summary} Let me know if you'd like another pass.` }, 320],
  ];
}

/** The one macro with no file edit at all — "Explain this file" reads as a plain answer, not a
 *  change, so it gets a text-only script instead of a fake `Edit` tool call. */
const EXPLAIN_HERO_REPLY_SCRIPT: readonly ScriptStep[] = [
  [{ kind: 'text', text: 'Reading src/components/Hero.tsx…\n\n' }, 260],
  [
    {
      kind: 'text',
      text: 'It renders the landing headline, subcopy, and the "Open demo" button — no state of its own beyond the `onOpenDemoModal` callback `App.tsx` passes in.',
    },
    480,
  ],
];

/** Picks which canned script a reply should play, based on the vibecoding-tool macro (if any) the
 *  outgoing message's text matches. Pure and total: every input maps to a script, defaulting to
 *  `DEFAULT_REPLY_SCRIPT` for free-typed messages that match no known macro.
 * @complexity O(n) in `TOOL_REPLY_RULES` length (currently 5) — a linear scan over a small,
 *  fixed table, not a scale-sensitive lookup. */
function selectReplyScript(outgoingMessageText: string): readonly ScriptStep[] {
  const text = outgoingMessageText.toLowerCase();
  if (text.includes('explain what src/components/hero.tsx does')) {
    return EXPLAIN_HERO_REPLY_SCRIPT;
  }
  const rule = TOOL_REPLY_RULES.find((candidate) => text.includes(candidate.keyword));
  return rule ? buildEditReplyScript(rule.filePath, rule.summary) : DEFAULT_REPLY_SCRIPT;
}

/** Fires each script event through `handlers` on its own delay, then resolves once the last one
 *  has landed — the async boundary `playScript`'s caller awaits before calling `onDone`.
 * @complexity O(n) in script length; one `setTimeout` per entry, run sequentially. */
function playScript(handlers: RunHandlers, script: readonly ScriptStep[]): Promise<AgentEvent[]> {
  return new Promise((resolve) => {
    const emitted: AgentEvent[] = [];
    let i = 0;
    const step = () => {
      if (i >= script.length) {
        resolve(emitted);
        return;
      }
      const [event, delayMs] = script[i]!;
      i += 1;
      setTimeout(() => {
        emitted.push(event);
        handlers.onEvent(event);
        step();
      }, delayMs);
    };
    step();
  });
}

/**
 * Builds a `ChatTransport` that answers every `startRun` with a short, staged reply — enough to
 * demonstrate the composer -> streamed-reply loop end to end without a real backend. Which reply
 * plays depends on `selectReplyScript(lastMessage.content)`, so a message produced by one of the
 * composer's vibecoding-tool macros (`../data/mock.ts`'s `VIBECODE_DISCOVERY_GROUPS`) gets a reply
 * that visibly matches it, not the same hero-edit script regardless of what was asked.
 * Each call gets its own incrementing `runId`; `fetchRunStatus`/`reattachRun` are no-ops since
 * this mock never persists a run past the promise `playScript` already resolved.
 * @returns A fresh, self-contained mock transport.
 * @complexity O(1) to construct; per-run cost is `playScript`'s O(script length).
 */
export function createMockChatTransport(): ChatTransport {
  let nextRunId = 0;

  return {
    async startRun(input: StartRunInput, handlers: RunHandlers) {
      const runId = `mock-run-${(nextRunId += 1)}`;
      const lastMessage = input.history[input.history.length - 1];
      const script = selectReplyScript(lastMessage?.content ?? '');
      void playScript(handlers, script).then((events) => handlers.onDone(events));
      return { runId };
    },
    async reattachRun(_runId, handlers: RunHandlers) {
      handlers.onDone([]);
    },
    async fetchRunStatus(): Promise<ChatRunStatus | null> {
      return 'succeeded';
    },
    async stopRun() {
      // Nothing host-side to cancel — `playScript`'s timers are harmless if they land after a
      // cancellation, since a fresh `startRun` always builds its own independent `emitted` array.
    },
  };
}
