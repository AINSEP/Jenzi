Owner order (12-17, direct): Jenzi must be able to use the free models, opencode/deepseek-v4.1-flash-free and subq/subq-savant-1.4, plus every other CLI and model Jini's agent-runtime finds on this Mac. Remove the gates Jenzi wrote itself and use Jini's. The owner's words: "we need to fix this where you rolled your own bullshit instead of using Jini's." Do this turn before anything else from the held queue.

What we found (read-only, jenzi-dd + jenzi-driver2):
1. features/chat/src/server/engine-admission.ts (114 lines) admits OpenCode only inside a throwaway eval profile (JENZI_EVAL_PROFILE_ROOT and JENZI_EVAL_OPENCODE_* dirs) and only with opencodeEvalModel = subq-savant-1.4. DeepSeek is never allowed.
2. features/chat/src/server/engine-inventory.ts:113-138 filters AGENT_DEFS through `allowed()`, and unsupportedReason() at :28-35 plus canRunBoundedChat() at :22 accept only CLIs whose externalMcpInjection is 'claude-mcp-json' or 'codex-toml'. They reject fullCliAccessOnly and !supportsNativeToolAccess. The result is that the picker shows only Claude Code, Codex CLI and BYOK. Owner rules: agents get full access by default, and there are no home-made security layers.
3. The BYOK runtime accepts only a fixed vendor list (anthropic, openai, google, openrouter, and a few media vendors). SubQ (https://api.subq.ai/v1), DeepSeek and custom OpenAI-compatible base URLs are excluded.
4. The model menu lists only Anthropic models under "Offline fallback". It should list the live models Jini discovers.

What to do:
- Make Jini's @jini-ai/agent-runtime (already a 0.7.27 dependency: AGENT_DEFS, detectAgentsStream, probeAgentAuthStatus, probeAcpModels, model-catalog/cache, providers/*) the single source for runtimes and models. Show every detected CLI, OpenCode included, with its live model list, free models included. Delete engine-admission.ts and the allow-list and adapter-kind gates in engine-inventory.ts instead of adding exceptions. Keep the eval runner working by having it pick OpenCode through the same normal path.
- Connect Jenzi's tools to OpenCode the way Jini's adapter does. If Jini's OpenCode adapter has no MCP-injection kind Jenzi can use, or lacks anything else, DON'T build it in Jenzi. Write it at the END of /Users/la/Programming/Jini/ADS-memory/shared-lessons/inbox.md, tell me, and stop that part. jini-0d is already asked the same question.
- BYOK: allow any OpenAI-compatible base URL plus key (SubQ, DeepSeek) through Jini's providers. If Jini lacks this, put it in the inbox the same way.
- Also fix apps.delete: apps/shell/server/project-tools.ts:123 and :200 give it risk 'write', so it moves an app to Trash with no card, while apps.trash gets 'delete'. Either remove apps.delete in favour of apps.trash, or give it 'delete' with the same card. Write a failing test first.
- Desktop = browser, and Orc-BASH layout as usual.
- Failing test first. Put a `Root:` line in each commit: Jenzi hand-rolled engine admission and picker filters instead of using Jini agent-runtime discovery.

FIRM machine rule: never run tsc, vue-tsc, a typecheck script or a recursive/package build on this Mac. Use only `pnpm exec tsrs -p tsconfig.json --noEmit` inside ONE package and scoped `pnpm exec oxlint`. Run at most one or a few single test files locally; full suites run in CI on a branch push (no PR). Don't restart the Jenzi dev server; tell me when a restart is needed.

Done means: in a normal Jenzi profile, the chat runtime picker lists OpenCode with opencode/deepseek-v4.1-flash-free and subq/subq-savant-1.4. Choosing one runs a chat turn that can call Jenzi tools. apps.delete needs approval. CI is green. Report the commits, CI run and any Jini inbox entries.

jini-0d's answer (12-17), the entry points to adopt:
- `createNativeAgentRuntime({ env })` from @jini-ai/agent-runtime provides detectAgents (OpenCode included), probeAgentModels (OpenCode's def runs `opencode models`, so the free ids appear as listed), resolveAgentLaunch and getAgentDef. Bind it with `createAgentRuntimeBindings({ runtime })`. Picker rules come from @jini-ai/agent-runtime/model-selection, caching from /model-catalog/cache, and API-key turns from providers/tool-turn runProviderToolTurn.
- Chat turns with MCP tools: @jini-ai/server createLocalNodeDaemon. OpenCode gets the run's MCP endpoint through OPENCODE_CONFIG_CONTENT (defs/opencode/mcp-config.ts withOpenCodeHttpMcp).
- Copy Tovu desktop: apps/desktop/src/main/index.ts, plus tests desktop-agent-runtime.test.ts and main-agent-runtime-wiring.test.ts.
- Known Jini gap: there is no per-CLI credential env policy yet; jini-0d is adding it. Until then, pass an env containing SUBQ_API_KEY to the opencode runtime only, and never print it. DeepSeek free needs no key.
- In 0.7.27 nothing has verified OpenCode with a free model over MCP end to end. Report what breaks to the Jini inbox.
- Keep the throwaway eval profile only as test-data isolation, never as a model gate.
