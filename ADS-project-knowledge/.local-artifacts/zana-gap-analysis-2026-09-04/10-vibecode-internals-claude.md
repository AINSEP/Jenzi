> Claude/WebFetch-sourced report. Companion to `07-lovable-internals.md` (Sonnet) and `08-codex-lovable-bolt-replit.md` (Codex). Tags: **[D]** documented by the company/its engineers, **[R]** credible third party, **[I]** inferred/speculative, **[U]** unverified.

# Vibecode internals: Lovable, Bolt, Replit

## 0. The Lovable edit-primitive contradiction — RESOLVED

Both prior reports are right about **different eras**. Lovable changed its edit primitive.

- **Era 1 — Lovable 1.0/2.0 (~Dec 2024–Apr 2025): whole-file writes.** Prompt wraps all changes in one `<lov-code>` block; `<lov-write>` "must contain the **complete** contents of the file. It does not support partial updates or patches." Siblings: `<lov-rename>`, `<lov-delete>`, `<lov-add-dependency>`. **[R]** https://github.com/jujumilk3/leaked-system-prompts/blob/main/lovable-2.0_20250423.md
- **Era 2 — agent-era prompt (~mid-2025): line-based search-replace is primary.** `lov-line-replace` is "the PREFERRED and PRIMARY tool for editing existing code rather than rewriting entire files." Takes 1-indexed `first_replaced_line`/`last_replaced_line` plus a search string; for blocks >~6 lines you elide the middle with `...` (2–3 exact leading lines, `...`, 2–3 exact trailing lines). Multi-edit rule: "always use original line numbers from your initial view of the file." `lov-write` survives for new files/full rewrites. Also `lov-view` (with line ranges; "Do NOT use this tool if the file contents have already been provided in `<useful-context>`") and `lov-search-files` (regex + include/exclude globs + context). **[R]** https://elifuzz.github.io/awesome-system-prompts/lovable
- **Era 3 — current agent prompt: same primitive, renamed.** `search-replace` (preferred), `write-file`, `rename-file`, `delete-file`, plus `read-console-logs`, `read-network-requests`, image gen, web search, screenshot. "Prefer using the search-replace tool rather than the write tool" and "Don't search for the entire file content, search for the snippets you need to change." **[R]** https://github.com/x1xhlol/system-prompts-and-models-of-ai-tools/blob/main/Lovable/Agent%20Prompt.txt
- **Answer for Zana: build targeted search-replace, not whole-file rewrite.** Caveat: all three sources are community leak repos, **[U]** as to authenticity — Lovable has never published its prompt. The direction of travel (whole-file → anchored replace) is nonetheless consistent across three independent snapshots.
- **Separate pipeline: Visual Edits never touches the LLM.** See §8.

## 1. Agent loop

- **Lovable.** Two modes: **Plan** (reasoning, no writes) and **Build** (formerly "Agent mode") — "Build mode is for execution. Plan mode is for decision-making." Build runs a long autonomous loop: inspects logs, runtime output and network activity, "iterate[s] on fixes until the issue is resolved," can run "up to 10 hours" on one message, and streams per-step tasks showing which files are being modified. **[D]** https://docs.lovable.dev/features/agent-mode
- **Lovable subagents.** Read-only research/exploration workers, fresh isolated context each, run in parallel, cannot change code ("The one thing they can't do is change your code"), report summaries only, don't talk to each other. Model routing is explicit: "Lighter work gets routed to cheaper models." **[D]** https://lovable.dev/blog/subagents-in-lovable
- **Bolt.** Single-shot-per-turn artifact emission — the model streams one `<boltArtifact>` containing an ordered list of `<boltAction>`s (files + shell + start), executed in order. There is no planner agent in the open source. Hosted adds Plan mode vs Build mode ("Plan mode uses fewer tokens because it doesn't make any changes"). **[D]** https://github.com/stackblitz-labs/bolt.diy/blob/main/app/lib/common/prompts/prompts.ts , https://support.bolt.new/docs/maximizing-token-efficiency
- **Replit.** Started as a plain ReAct loop; moved to multi-agent only when "too many tools led to too many errors." Roles: **manager** (orchestration), **editor** agents, **verifier** agent. Tool calls are expressed as a **restricted Python DSL**, not OpenAI-style function calling — chosen because 30+ multi-arg tools made JSON function calling unreliable; ~90% tool-invocation success. **[D via LangChain interview]** https://www.langchain.com/breakoutagents/replit
- **Replit Agent 3 → 4.** Agent 3 (Sep 2025): 200+ min autonomous runs, self-testing loop. Agent 4 (2026): parallel subagents on isolated *copies* of the project moving through a Kanban board, a dedicated merge/conflict subagent ("no manual conflict resolution required"), and plan-while-building (plan in a second chat while the main build runs). **[D]** https://replit.com/blog/whats-changed-agent3-to-agent4 , https://replit.com/blog/introducing-agent-3-our-most-autonomous-agent-yet

## 2. Code representation & editing — the important one

- **Lovable:** anchored line-range search-replace with ellipsis elision (§0). Not a unified diff; not an IR. **[R]**
- **Bolt (open source):** **whole-file writes, always.** Hard constraint from the runtime: "WebContainer CANNOT execute diff or patch editing so always write your code in full," and "NEVER use placeholders like 'rest of the code remains the same'." Diff-based editing was *requested* (issue #1270) and is not in `bolt.diy`. **[D]** prompts.ts above; https://github.com/stackblitz-labs/bolt.diy/issues/1270
- **Bolt (hosted) diverges:** bolt.new ships a paid, off-by-default **Diffs** feature so the model edits only changed regions. Whether the LLM emits the diff or Bolt post-processes a full generation is **[U]** — the only description found is community docs ("intelligent seek-and-modify mechanism", "Available only in paid subscriptions"). **[R]** https://bolters.io/docs/diffs.html
- **Bolt's inverse direction is documented and clever:** user edits are fed *back* to the model as **GNU unified diffs** in a `<modifications>` block containing `<diff>` or `<file>` elements — `<file>` is used "when the diff exceeds the new content size." So Bolt uses diffs for model *input* while forbidding them on output. **[D]** https://github.com/stackblitz/bolt.new/blob/main/app/lib/.server/llm/prompts.ts
- **Replit:** Agent's edit primitive is **[U]** — not published. Two adjacent data points: LangChain reports Replit found Claude 3.5 Sonnet outperformed their own fine-tune "for complex tasks like file editing" **[D]**; and Replit's separate IDE Code Repair model (7B, DeepSeek-Coder-Instruct-v1.5 base) is explicitly trained to "predict an output **line diff**" because line diffs gave "higher 0-shot fix performance" and met latency budgets **[D]** https://replit.com/blog/code-repair. That is the IDE quick-fix feature, not proof about Agent.

## 3. Sandbox / execution

- **Lovable:** "over 4,000 instances on **fly.io** to serve Lovable projects", containers running isolated Node.js envs; preview updates land via **HMR**, no page reload. **[D]** https://lovable.dev/blog/visual-edits
- **Bolt:** **WebContainer** — in-browser Node runtime. No native binaries, no `pip`, no C/C++ compiler, no git; Python stdlib only; DB guidance is "libsql, sqlite, or other solutions that don't involve native code". Preview is a served Vite dev server inside the browser. **[D]** prompts.ts
- **Replit:** runs in Replit's own VM/container infra. Specific isolation tech (Firecracker vs gVisor vs Nix microVM) — **[U]**; the microVM/Firecracker claims in circulating comparisons are about *other* vendors (E2B, Modal), not Replit.

## 4. Error-repair loop

- **Lovable:** agent has `read-console-logs` + `read-network-requests` as first-class tools **[R]**; Build mode iterates on runtime output until resolved **[D]**; UI exposes a free **"Try to fix"** button that appears when an error is detected **[R]** https://lovable.dev/faq/ai-agent/errors. So: automatic within a run, user-triggered between runs.
- **Bolt:** shell/dev-server output is streamed back into the chat context; repair is largely user-triggered ("fix this error"). No autonomous verify loop found in bolt.diy. **[I]**
- **Replit — the most developed loop, and the most interesting for Zana.** Agent 3 replaces pixel-based computer-use with **code-use**: the agent writes JavaScript in a persistent notebook with **Playwright helpers injected**, against a stripped-down DOM augmented with ARIA labels + test attributes, plus read-only DB query helpers and client/server logs since last execution. "What if instead of tool calls, we used _code_ to express our actions instead?" A 36-step calendar navigation becomes one loop. Testing runs as a **separate subagent** given "a plan with high-level actions", summarized back to avoid context pollution. Median **$0.20/session**, "3x faster and 10x more cost-effective than Computer Use models." Explicit target: "Potemkin interfaces" — UIs that look right and do nothing. **[D]** https://replit.com/blog/automated-self-testing

## 5. Context selection

- **Bolt (open source, concrete and copyable):** `app/lib/.server/llm/select-context.ts` makes a **separate LLM call** that sees all file paths + current buffer + chat summary and returns XML: `<updateContextBuffer><includeFile path=.../><excludeFile path=.../></updateContextBuffer>`. Hard cap: "Only 5 files can be placed in the context buffer at a time"; prompt says the buffer "is extremly expensive". Paired with `create-summary.ts` for rolling chat summarization. **[D]** https://github.com/stackblitz-labs/bolt.diy/blob/main/app/lib/.server/llm/select-context.ts
- **Lovable:** pre-computed `<useful-context>` injected before the turn (the prompt tells the model not to re-read files already present there), plus agent-driven `lov-search-files` regex retrieval, plus read-only subagents for deep exploration. **[R]/[D]**
- **Replit:** "dynamic prompt construction" and LLM-based **memory compression** retaining only relevant info. Mechanism not published — **[U]**.

## 6. Starter template / stack

- **Lovable:** React + **Vite** + Tailwind + TypeScript + shadcn/ui; lucide-react, recharts, @tanstack/react-query. Explicitly *no* Next.js/Vue/Svelte/Angular, no backend runtimes, `VITE_*` env vars unsupported. Public starter is `vite_react_shadcn_ts`. **[R]**
- **Bolt:** framework-agnostic but "Prefer using Vite instead of implementing a custom web server"; Supabase "for databases by default". **[D]**
- **Replit:** Vite + React + Tailwind front end, Express/TypeScript server, Postgres via Neon (Agent may start with in-memory storage). **[R]** https://neon.com/guides/replit-neon

## 7. Backend & integrations

- **Lovable:** hardest boundary of the three. Older prompt: if the user asks for auth/DB/storage/APIs, **do not write code** — tell them to enable the Supabase integration. Now Lovable designs schema, **runs migrations with in-chat approval**, keeps migration files + generated types in the repo, and deploys Deno edge functions, driven through Supabase **MCP**. **[R]** https://docs.lovable.dev/integrations/supabase
- **Bolt:** Supabase by default, wired via the artifact protocol; prompt bans diffs specifically for migration files ("ALWAYS provide COMPLETE file content"). **[D]**
- **Replit:** first-party — Neon Postgres, Auth, Deployments, Object Storage; Agent 4 also ships to Slack/Telegram/cron surfaces rather than only an app preview. **[D]**

## 8. Visual editing

- **Lovable — fully documented, and it bypasses the LLM entirely.** A custom Vite plugin (`lovable-tagger`) stamps **stable unique IDs on every JSX component at compile time**; clicking a DOM node "instantly trace[s] it back to the exact JSX responsible for rendering it." The codebase is synced into the browser as an **AST (Babel + SWC)**, edits apply optimistically to the DOM in real time, a client-side Tailwind generator that reads the project's custom config previews class changes, and on save Lovable regenerates "clean, standard-compliant JSX/TSX...from the modified AST", computes diffs, pushes to the cloud env, and triggers HMR. **[D]** https://lovable.dev/blog/visual-edits — highest-value single source in this report.
- **Bolt:** Visual Inspector / Select — click an element, then prompt about it; works across React, Vue, Svelte, Next, Expo. Mapping mechanism not published; the cross-framework claim implies runtime DOM→source-location mapping rather than a JSX-specific compile-time tagger. **[R]/[I]** https://x.com/boltdotnew/status/1892620448266907688
- **Replit:** Agent 4 replaces Design Mode with an infinite **Design Canvas** spanning all artifact types with live previews and direct manipulation. Source-mapping mechanism **[U]**. **[D]**

## 9. Models

- **Lovable:** multi-provider by design — **Anthropic, Vertex, Bedrock**. Routing uses probabilistic fallback *chains* with **per-project affinity for a short window** specifically to preserve prompt caching ("When requests for the same project are split across providers, caching stops working"), plus a **PID controller** re-weighting providers every 30s with `score = successes - 200 × errors + 1`. Peak >1B tokens/min. **[D]** https://lovable.dev/blog/routing-billions-of-tokens-per-minute. Current flagship: Fable 5.1, with "sessions that get stuck, along with longer and more complex work" routed to it; noted for opening the running app in a browser before declaring a task done. **[D]** https://lovable.dev/blog/fable-5-1-now-in-lovable
- **Bolt:** hosted was Claude 3.5 Sonnet at launch **[R]**; bolt.diy is provider-agnostic (19+ LLMs) **[D]**. Current hosted model **[U]**.
- **Replit:** Claude 3.5 Sonnet for the agent as of the LangChain case study; beat their own fine-tune on file editing. Current model **[U]** — Agent 3/4 posts never name it.

## 10. Convergence vs. divergence

**All three converged on:**
1. **A hosted dev server with HMR as the product surface** — not a build-and-redeploy cycle. Lovable: fly.io containers + HMR. Bolt: WebContainer + Vite. Replit: live VM preview.
2. **Vite + React + Tailwind as the generated stack**, with a managed Postgres attached (Supabase for Lovable/Bolt, Neon for Replit). Nobody generates Next.js by default.
3. **Two modes: plan/discuss (no writes) vs build (writes).** Independently named Plan/Build (Lovable), Plan/Build (Bolt), plan-while-building (Replit Agent 4).
4. **Click-to-edit visual selection**, all three, all added after the chat loop worked.
5. **Read-only exploration subagents with isolated context** — Lovable subagents, Replit's test subagent and Agent 4 task agents. The shared rationale is context hygiene, not parallelism.

**Genuinely different:**
- **Edit primitive.** Lovable: anchored line search-replace. Bolt OSS: whole files, forced by WebContainer's lack of patch tooling. Replit: undisclosed. This is the single biggest divergence and it is driven by *runtime constraints*, not model preference.
- **Verification.** Only Replit built an autonomous browser-testing loop, and its key move — Playwright helpers injected into a persistent JS notebook instead of a computer-use model — is the cheapest known route to closing the loop.
- **Visual editing.** Only Lovable does it *without the LLM* (compile-time tagger + client-side AST + regenerate + diff). Zero token cost per style tweak.
- **Backend posture.** Lovable refuses to hand-roll backends and delegates to Supabase MCP. Replit owns the whole stack. Bolt can't run one at all locally.

## Could not verify
- Authenticity of every Lovable prompt (all leak repos, no company confirmation).
- Replit Agent's file-edit primitive; Replit's current model; Replit's sandbox isolation technology.
- Whether bolt.new's hosted Diffs are model-emitted or post-processed.
- Bolt's and Replit's DOM→source mapping for visual edit.
- Lovable's server-side context assembly for `<useful-context>`.
