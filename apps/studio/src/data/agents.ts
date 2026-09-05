import type { ChatPaneAgent } from '@jini-ai/chat/react';

/**
 * @file The chat composer's agent-runtime picker options — real coding-agent identities, not the
 * single fabricated `ZANA_CHAT_AGENT` (`id: 'zana'`) an earlier pass here invented. The catalog is
 * mirrored (id + display name only) from `@jini-ai/agent-runtime/src/defs/*.ts` — every
 * `export const <x>AgentDef = { id: '...', name: '...', ... }` in that directory, in the same
 * order `defs/index.ts`'s barrel lists them — NOT imported from that package directly: it declares
 * itself Node-only (`package.json`'s `"jini": { "runtime": "node" }`) and several of its own def
 * files (`qoder.ts`, `reasonix.ts`, `pi.ts`) and its `mmd-routes.ts` helper import `node:fs`,
 * `node:os`, and `node:path` at module scope — pulling the real package into this Vite/browser
 * bundle would either fail to resolve those specifiers or require polyfilling Node built-ins for
 * code this app never runs (CLI detection, `buildArgs`, subprocess spawning all stay server-side).
 * It also isn't a declared dependency of this app's `package.json`, and per this task's own
 * constraint that directory is another party's uncommitted work, read-only. Hand-copying the
 * public id/name pairs — the only fields a composer picker needs — is the smallest correct way to
 * surface "real agent identities" without either of those problems; anything the picker does with a
 * selection still routes through `../data/chatTransport.ts`'s mock, so no CLI-specific behavior
 * (models, reasoning levels, capability probing) is claimed here that this app cannot back.
 *
 * `available: true` for every entry, deliberately not modeling real install/PATH detection (the
 * daemon-backed `/api/agents` scan Tovu's `AssistantDock` polls for `runtimeAccess.listAgents` has
 * no equivalent here — there is no daemon): with the transport fully mocked, no selection is any
 * more or less "usable" than another, so marking one `available: false` would only be a fabricated
 * signal, not a saved one.
 */
export const ZANA_CHAT_AGENTS: readonly ChatPaneAgent[] = [
  { id: 'aider', name: 'Aider', available: true },
  { id: 'amp', name: 'Amp', available: true },
  { id: 'amr', name: 'AMR', available: true },
  { id: 'antigravity', name: 'Antigravity', available: true },
  { id: 'claude', name: 'Claude Code', available: true },
  { id: 'codebuddy', name: 'Codebuddy Code', available: true },
  { id: 'codex', name: 'Codex CLI', available: true },
  { id: 'copilot', name: 'GitHub Copilot CLI', available: true },
  { id: 'cursor-agent', name: 'Cursor Agent', available: true },
  { id: 'deepseek', name: 'DeepSeek TUI', available: true },
  { id: 'devin', name: 'Devin for Terminal', available: true },
  { id: 'grok-build', name: 'Grok Build', available: true },
  { id: 'hermes', name: 'Hermes', available: true },
  { id: 'kilo', name: 'Kilo', available: true },
  { id: 'kimi', name: 'Kimi CLI', available: true },
  { id: 'kiro', name: 'Kiro CLI', available: true },
  { id: 'mimo', name: 'MiMo Code', available: true },
  { id: 'opencode', name: 'OpenCode', available: true },
  { id: 'pi', name: 'Pi', available: true },
  { id: 'qoder', name: 'Qoder CLI', available: true },
  { id: 'qwen', name: 'Qwen Code', available: true },
  { id: 'reasonix', name: 'DeepSeek Reasonix', available: true },
  { id: 'trae-cli', name: 'Trae CLI', available: true },
  { id: 'vibe', name: 'Mistral Vibe CLI', available: true },
];

/** `claude` — same default `AssistantDock`'s own `useLocalCliSelection` hardcodes
 *  (`{ agentId: "claude" }`) before its ledger hydrates, kept here as the one literal both
 *  `./chatTransport.ts` callers and `../components/BaseChat.hooks.ts`'s initial selection agree on. */
export const DEFAULT_AGENT_ID = 'claude';
