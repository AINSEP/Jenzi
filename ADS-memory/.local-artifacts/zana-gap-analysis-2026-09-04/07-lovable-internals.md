# Lovable Internals — What's Documented vs. Guesswork

**Prepared by:** CodeBase Analyzer (AI Dev Shop pipeline)
**Date:** 2026-09-05
**Purpose:** Inform Zana's (open-source Lovable) internal design decisions, especially the manifest-vs-code-as-source-of-truth debate.

## Evidence legend
- **DOCUMENTED** — Lovable's own blog/docs/engineers, or a partner's blog quoting a named Lovable engineer.
- **REPORTED** — credible third party (case-study databases, tech press, extracted/leaked system prompts with corroboration).
- **INFERRED/SPECULATIVE** — plausible but unconfirmed; flagged, not stated as fact.

Every claim below is followed by its tag and source. Where a widely-repeated claim has no primary source, that is stated explicitly.

---

## 1. The agent loop: single-shot vs. iterative agent

**DOCUMENTED:** Lovable has three explicit interaction modes today: **Chat** (discuss only, no edits), **Plan** (fixed-cost, 1 credit, discusses/reasons but does not edit code), and **Build** (formerly "Agent mode") — "autonomous execution... it understands your intent, explores the codebase for context, applies changes across files, and resolves issues that appear during development." Build mode explicitly explores the codebase first, then edits, then verifies using build-error/test-run output, console output, and network requests — a genuine plan→edit→verify loop, though the docs say deep verification is reserved for complex tasks and simple requests may skip it. Build mode can run up to "10 hours" per message with resumable execution. Source: [Implement changes in Build mode — Lovable docs](https://docs.lovable.dev/features/agent-mode), [Plan mode — Lovable docs via FAQ](https://docs.lovable.dev/introduction/faq).

**REPORTED (corroborated by two independent sources, ~1.5 years apart):** Early Lovable (2024, per a Lovable-presented case study in ZenML's LLMOps database, sourced from a YouTube talk) explicitly **rejected complex multi-step agentic architectures** after experimentation — citing lower accuracy, user confusion on failure, and users "waiting minutes only to encounter failures." Their stated design philosophy was "as fast and as simple for the user to understand what's going on as possible." Source: [ZenML LLMOps Database — Lovable](https://www.zenml.io/llmops-database/building-an-ai-powered-software-development-platform-with-multiple-llm-integration).

**REPORTED (leaked system prompts, two generations, internally consistent):**
- April 2025 ("Lovable 2.0"): essentially **single-shot per turn** — one `<lov-code>` block containing all file writes for the whole request, no explicit multi-step tool loop described in the prompt body itself (though a `<tools>` section implies some tool-calling exists). Source: [leaked-system-prompts/lovable-2.0](https://github.com/jujumilk3/leaked-system-prompts/blob/main/lovable-2.0_20250423.md).
- Dated internally "2025-09-16" (much more recent): a genuine **agentic tool-use loop** — explicit required workflow "CHECK CONTEXT → THINK & PLAN → ASK CLARIFYING QUESTIONS → GATHER CONTEXT → IMPLEMENTATION → VERIFY & CONCLUDE," with real tools (read file, search-replace, read-console-logs, read-network-requests, web search, image generation, etc.), and an explicit default-to-discussion bias ("assume the user wants to discuss and plan rather than implement code" unless action words like "implement/add/create" appear). Source: [x1xhlol/system-prompts-and-models-of-ai-tools — Lovable/Agent Prompt.txt](https://github.com/x1xhlol/system-prompts-and-models-of-ai-tools/blob/main/Lovable/Agent%20Prompt.txt).

**Takeaway for Zana:** Lovable evolved from single-shot whole-response generation to a tool-calling agent loop with an explicit plan step, but consciously kept it shallower than a fully autonomous multi-agent loop — citing latency and user trust, not just accuracy. That's a documented design tradeoff, not just capability limits.

### Open-source equivalent
- **open-lovable**: single request → `app/api/generate-ai-code-stream/route.ts` streams a whole-response generation; no separate "plan" tool-call phase — closer to Lovable's 2024/single-shot generation than to current Build mode. (Confirmed via `search_code` against the indexed repo.)
- **bolt.diy**: streams a response containing a `<boltArtifact>` wrapping ordered `<boltAction>` elements (shell commands, file writes); `EnhancedStreamingMessageParser._wrapInArtifact`/`_wrapInShellAction` parse this during streaming, and `WorkbenchStore.addArtifact` + an `ActionRunner` execute actions as they arrive. This is a structured single-response protocol, not an iterative tool loop with its own verify step.

---

## 2. Code representation: whole files, diffs, or an intermediate representation — the manifest question

This is the highest-value finding for Zana's internal debate, and it has unusually strong (if REPORTED, not DOCUMENTED) evidence of a **generational shift**.

**REPORTED — Generation 1 (leaked prompt, dated ~April 2025):** Whole-file rewrites via a custom `<lov-write file_path="...">` tag — one block per file, full file contents. To avoid restating unchanged code, the model is instructed to use a magic comment `// ... keep existing code (description)` for large unchanged regions, which the backend presumably splices back in — i.e., a **elision convention on top of whole-file output**, not a real diff format. `<lov-rename>`, `<lov-delete>`, `<lov-add-dependency>` round out file operations. Source: [lovable-2.0 leaked prompt](https://github.com/jujumilk3/leaked-system-prompts/blob/main/lovable-2.0_20250423.md).

**REPORTED — Generation 2 (leaked tool definitions, dated ~September 2025):** The primary edit tool is now **`lov-line-replace`**, a line-number-addressed search-and-replace tool: caller supplies `file_path`, `search` (with `...` ellipsis allowed for large spans, keeping only unique first/last lines), `first_replaced_line`, `last_replaced_line`, `replace`. The tool's own description states it is "the PREFERRED and PRIMARY tool for editing existing files," and the whole-file write tool is now explicitly demoted: "PREFER using lov-line-replace for most changes instead of rewriting entire files... This tool is mainly meant for creating new files or as fallback if lov-line-replace fails," and even then callers are told to "MAXIMIZE use of '// ... keep existing code'" for unchanged sections ≥5 lines. Source: [x1xhlol/system-prompts-and-models-of-ai-tools — Lovable/Agent Tools.json](https://raw.githubusercontent.com/x1xhlol/system-prompts-and-models-of-ai-tools/main/Lovable/Agent%20Tools.json).

**Reading this evidence (INFERRED synthesis, not stated anywhere as such by Lovable):** Lovable moved from "whole file + elision-comment convention" toward "true line-addressed diffs, whole-file write as fallback only." **The code files themselves remain the source of truth in both generations** — there is no evidence anywhere (official docs, blog, or either leaked prompt/tool-set) of an intermediate manifest/IR that the model edits instead of source files. The model is always told to read-before-write (Gen 2: "If a file is not in your context... you must read the file before writing to it") and edits are always expressed as file-level operations (line ranges, renames, deletes) against the real filesystem in the sandbox. This is a data point *against* putting a manifest between the model and the code as an authoritative layer — Lovable's own trend line moved toward finer-grained direct source edits, not toward a coarser derived representation.

Separately, the **client-side Visual Edits feature does use an AST** (see §8) — but that AST is a rendering-time cache synced from source for the visual editor, not the representation the chat-based code-gen model edits.

### Open-source equivalent
- **open-lovable** uses a real "manifest" type, but it is explicitly a *derived cache*, not a source of truth: `types/file-manifest.ts` defines `FileManifest { files: Record<string, FileInfo>; routes: RouteInfo[]; componentTree: ComponentTree; entryPoint: string; styleFiles: string[]; timestamp: number }`. `lib/context-selector.ts::selectFilesForEdit(userPrompt, manifest)` uses this manifest to run a **heuristic** `analyzeEditIntent()` (keyword/pattern matching, not an LLM call) to decide which files are "primary" (to be edited) vs. "context" (sent read-only), and always force-includes `App.jsx`, the Tailwind config, the global CSS file, and `package.json` as context regardless of intent. This confirms the manifest is a navigation/context-selection aid built over the real files, refreshed with a timestamp, not an editable IR.
- **bolt.diy**: no manifest concept found; `createFilesContext()` / `simplifyBoltActions()` (in `app/lib/.server/llm/utils.ts`) build prompt context directly from the live WebContainer file tree per turn.
- **onlook**: maintains a real client-side AST for its visual editor (see §8), analogous to what Lovable describes for Visual Edits — parallel evidence that "AST layer for visual editing" and "diffs/line-edits for chat-driven code-gen" are two different, coexisting representations in this product category, not competing choices for the same job.

---

## 3. Sandbox / preview infrastructure

**DOCUMENTED (Modal's own case study, quoting a named Lovable engineer):** Lovable runs generated apps in **Modal Sandboxes**. "It was pretty clear when I joined that our biggest pain point was sandbox infrastructure" — Erik Lindblad, Senior Infrastructure Engineer at Lovable. Each sandbox uses an "encrypted Tunnel" (Modal's TCP relay fleet) to expose the server running inside it. The migration to Modal cut Lovable's own orchestration code from ~15,000 lines to ~700 lines (95% reduction). Scale evidence from a June 2025 promotional weekend: ~250,000 apps generated in 48 hours, >1,000,000 total sandboxes executed, up to 20,000 concurrent sandboxes at peak. Lovable had previously evaluated building sandboxing themselves on AWS/Kubernetes before adopting Modal. Source: [Modal — How Modal powered 250,000 Lovable app creations in a weekend](https://modal.com/blog/lovable-case-study).

**REPORTED (a named Lovable founding engineer's personal blog):** Emil Ahlbäck (self-identified "founding engineer at Lovable") separately describes "over 4,000 instances on fly.io" hosting isolated Node.js dev-server environments for the Visual Edits feature specifically — each holding a full copy of the app in an ephemeral dev server, for horizontal scaling across regions. Source: [emil.zip — How I built an Instant, Figma-Like UX Editor](https://www.emil.zip/blog/visual-edits/).

**Note on apparent conflict:** These two sources describe what may be two different subsystems (general app-execution sandboxes on Modal vs. a dev-server fleet on fly.io possibly specific to/predating the Visual Edits launch), or a migration from fly.io to Modal over time. Neither source cross-references the other. **Do not assume these reconcile without further evidence** — flagged as an open question rather than resolved.

### Open-source equivalent
- **open-lovable**: `lib/sandbox/types.ts` defines an abstract `SandboxProvider` class (methods include `setupViteApp`, `restartViteServer`), implemented against E2B and Vercel sandboxes per the repo's own docs — i.e., a provider-abstraction pattern Zana could copy directly, regardless of which underlying sandbox vendor is chosen.
- **bolt.diy**: uses **WebContainers** (in-browser Node.js runtime, no server-side sandbox at all) — the cheapest-to-self-host option but browser-only and Node-only.
- **onlook**: not primarily a sandbox story; it edits an already-running local/dev Next.js app rather than provisioning ephemeral sandboxes itself.

---

## 4. Error-repair loop: automatic or user-triggered?

**DOCUMENTED:** Explicitly **user-triggered by default**, not automatic. A "Try to fix" button appears on the activity card when a build error occurs; clicking it makes Lovable "scan the logs, find the issue, and attempt a fix." Accounts get 10 free fixes (shared across "Try to fix" and Security-view fixes), replenishing 24h after use; beyond that, "Try to fix" still works but consumes normal credits. Lovable's own documented escalation path when a fix fails is **not** "click fix again" but: switch to Plan mode and ask the agent to read the error logs and explain what's failing without changing code yet, or revert to a prior version via chat history. Source: [Lovable FAQ → docs.lovable.dev/introduction/faq](https://docs.lovable.dev/introduction/faq) (redirected from lovable.dev/faq/ai-agent/errors).

**REPORTED (leaked prompt, Gen 1, April 2025):** an explicit instruction *against* defensive error handling — "Don't catch errors with try/catch blocks unless specifically requested by the user. It's important that errors are thrown since then they bubble back to you so that you can fix them" — meaning the repair loop's error signal is deliberately kept loud (uncaught exceptions) rather than swallowed, and console logs are pulled into context ("You can access the console logs of the application in order to debug"). Source: [lovable-2.0 leaked prompt](https://github.com/jujumilk3/leaked-system-prompts/blob/main/lovable-2.0_20250423.md).

**REPORTED (leaked prompt/tools, Gen 2, ~Sept 2025):** within Build mode, once invoked, the agent is instructed to use `read-console-logs` and `read-network-requests` *before* touching code ("Use debugging tools FIRST before examining or modifying code"), but the console-log tool explicitly warns it is a point-in-time snapshot: "The logs will not update while you are building and writing code... DO NOT USE THIS MORE THAN ONCE since you will get the same logs each time" — i.e., no live re-check loop inside a single turn; verification happens by ending the turn and having the user (or the next Build-mode invocation) observe fresh errors. Source: [Agent Tools.json](https://raw.githubusercontent.com/x1xhlol/system-prompts-and-models-of-ai-tools/main/Lovable/Agent%20Tools.json).

### Open-source equivalent — this is fully automatic in open-lovable, unlike Lovable
- **open-lovable** implements a genuinely automatic loop: `components/HMRErrorDetector.tsx` watches the live preview's Vite HMR websocket client-side, POSTs detected errors to `app/api/report-vite-error/route.ts`, which classifies them (`lib/build-validator.ts`) and can trigger `app/api/restart-vite/route.ts` — no user click required to detect and attempt recovery from build errors, a meaningfully more automated design than what Lovable's own docs describe.
- **bolt.diy**: no equivalent automatic error-classification/restart loop was found in the indexed repo; errors surface through the terminal/preview panel for the user (or agent, if re-prompted) to notice and address in a subsequent turn.

---

## 5. Context management: which files get sent to the model

**REPORTED (Lovable's own 2024 talk, per ZenML case study — the strongest available evidence on this question):** Lovable explicitly does **not** feed the whole project into the model — "they become 'more stupid' when looking at too many things at once." Instead they use a **"hydration" pattern**: a fast/cheap model does a pre-pass to select relevant files/context, then hands a focused subset to the larger generation model. At the time of that talk, the pre-pass model was **GPT-4o mini** and generation used **Claude 3.5 Sonnet**; the team said they tested Claude 3.5 Haiku for the pre-pass but kept GPT-4o mini because "speed is paramount to user experience." Source: [ZenML LLMOps Database — Lovable](https://www.zenml.io/llmops-database/building-an-ai-powered-software-development-platform-with-multiple-llm-integration).

**REPORTED (leaked prompt, Gen 2):** Confirms a curated-context design at the harness level: the prompt refers repeatedly to a **"useful-context" section** that the harness populates before the model runs, with hard instructions never to re-read files already present there, and to batch any additional file reads in parallel when the provided context is insufficient. This is consistent with (but doesn't by itself prove the internals of) the "hydration"/pre-selection story above — it shows the *contract* the harness presents to the model, not how "useful-context" itself gets populated. Source: [Agent Prompt.txt](https://raw.githubusercontent.com/x1xhlol/system-prompts-and-models-of-ai-tools/main/Lovable/Agent%20Prompt.txt).

An unrelated web search surfaced claims about "AGENTS.md always-on context" and "Skills as on-demand MD playbooks" for Lovable — **these could not be traced to a primary or credible secondary source in this session and should be treated as unverified** pending a better citation.

### Open-source equivalent
- **open-lovable** makes its context-selection heuristic fully inspectable (unlike Lovable, where it's inferred from a talk): `lib/context-selector.ts::selectFilesForEdit()` runs keyword/pattern-based `analyzeEditIntent()` against the manifest — no LLM pre-pass — to split files into `primaryFiles` (edit targets) vs `contextFiles` (read-only), and hard-codes `App.jsx`/Tailwind config/global CSS/`package.json` as always-included context. This is a cheaper, more deterministic (and more brittle) substitute for Lovable's reported LLM-based hydration pre-pass.
- **bolt.diy**: `createFilesContext()`/`simplifyBoltActions()` build context from the live file tree per-turn with no separate selection/ranking model — effectively closer to "send everything relevant in the working tree" than either Lovable's or open-lovable's selection step.

---

## 6. Templates / starter stack

**REPORTED, high-confidence (converges from the leaked prompts, official integration docs, and multiple secondary write-ups):** New Lovable projects start from **React + Vite + TypeScript + Tailwind CSS + shadcn/ui**, with **React Router** for routing, **@tanstack/react-query** (object-config form) for data fetching, **lucide-react** for icons, and **recharts** for charts. The leaked system prompt states this as a hard constraint, not a default: "Lovable projects are built on top of React, Vite, Tailwind CSS, and TypeScript. Therefore it is not possible for Lovable to support other frameworks like Angular, Vue, Svelte, Next.js, native mobile apps, etc." Source: [Agent Prompt.txt](https://raw.githubusercontent.com/x1xhlol/system-prompts-and-models-of-ai-tools/main/Lovable/Agent%20Prompt.txt), corroborated by [lovable-2.0 leaked prompt](https://github.com/jujumilk3/leaked-system-prompts/blob/main/lovable-2.0_20250423.md).

**DOCUMENTED, design-system convention (leaked prompt, but reflects a real, checkable convention — projects built with Lovable do in fact contain `index.css`/`tailwind.config.ts` semantic tokens, so treat the mechanism as REPORTED but the artifact shape as independently verifiable):** Lovable enforces a **semantic design-token discipline**: never hardcode `text-white`/`bg-black`/etc. in components; all colors/gradients/fonts must be defined as CSS variables in `index.css` (HSL only) and referenced through `tailwind.config.ts`, with shadcn components customized via variants rather than inline overrides. This is a strong, opinionated constraint baked into the system prompt, not just a suggested convention.

### Open-source equivalent
- **open-lovable**, **bolt.diy**: both are more stack-agnostic/generic scaffolds; neither indexed repo showed the same hard-coded semantic-token-discipline rule enforced at the prompt level. This is a Lovable-specific opinionated-defaults choice Zana could adopt or explicitly reject — it visibly improves generated-app visual consistency at the cost of framework flexibility.

---

## 7. Backend / Supabase integration

**DOCUMENTED (Supabase's own blog, launch of Lovable Cloud) + REPORTED (secondary explainer coverage, consistent with docs):** Backend is Supabase either way, via two modes:
1. **Lovable Cloud** (default): Lovable provisions and fully manages a Supabase instance on Lovable's own footprint — Postgres, auth, storage, edge functions, realtime, and an "AI gateway," with no separate Supabase signup. Source: [Supabase — Lovable Cloud + Supabase: The Default Platform for AI Builders](https://supabase.com/blog/lovable-cloud-launch).
2. **Bring-your-own Supabase**: user connects an existing Supabase project via a native integration ("green Supabase button"); Lovable then reads schema, designs new schema, generates and runs migrations, deploys Edge Functions, and manages secrets. Source: [Connect to Supabase — Lovable docs](https://docs.lovable.dev/integrations/supabase).

**REPORTED (leaked prompts, both generations, consistent) — the enforcement mechanism:** The model is instructed to **refuse to write any backend code** (auth, DB, server APIs, secrets) until Supabase is connected, and instead to output a fixed message pointing the user at the integration button/docs. Once connected, the prompt states Lovable can see "tables, RLS policies, secrets, functions, edge functions" directly. Secrets are collected only through a dedicated tool (`add-secret`/`update-secret` in Gen 2's tool list) that encrypts and stores them and exposes them as environment variables to backend code — the prompt explicitly forbids asking the user to paste a secret value into chat any other way. Gen 2's tool list also includes Supabase-specific documentation search/fetch tools (`docs-search`, `docs-get` scoped to Supabase docs), a security-scan tool, and a "get database schema + security analysis prompt" tool — suggesting the RLS/security-linting Lovable is known for is implemented as dedicated tool calls layered on top of the general edit loop, not just prompted behavior. Source: [Agent Tools.json](https://raw.githubusercontent.com/x1xhlol/system-prompts-and-models-of-ai-tools/main/Lovable/Agent%20Tools.json).

### Open-source equivalent
No indexed OSS repo in this comparison set (open-lovable, bolt.diy, onlook) implements a Supabase-provisioning/migration/RLS-analysis layer — this is a Lovable-specific, fairly deep integration surface with no close open-source analogue among the three repos checked. Flag this as a build-from-scratch area for Zana rather than one with an OSS reference implementation to crib from.

---

## 8. Visual edit: DOM-to-source mapping

**DOCUMENTED (Lovable's own blog) + REPORTED (corroborating founding-engineer personal blog with matching technical detail):**
- At **compile time**, a custom **Vite plugin** tags every JSX element with a stable, persistent ID.
- The **entire project is parsed into an AST in the browser** (using Babel and SWC), giving the visual editor "an interactive, live data structure reflecting the entire application structure" — this is what enables clicking a DOM element to trace back to the exact JSX node bidirectionally.
- Edits apply **optimistically client-side** by mutating the in-browser AST plus instant Tailwind class parsing, so the user sees the result before anything is persisted.
- On save, Lovable **generates clean JSX/TSX from the mutated AST nodes, computes a diff, and pushes only the changed lines** to the cloud dev environment, triggering HMR — explicitly framed as avoiding "expensive AI regeneration" for purely visual tweaks (color/spacing/text edits bypass the LLM entirely).
Sources: [Lovable — How we built the Visual Edits feature](https://lovable.dev/blog/visual-edits); [Emil Ahlbäck (Lovable founding engineer) — How I built an Instant, Figma-Like UX Editor](https://www.emil.zip/blog/visual-edits/).

**Comparison detail requested:** Onlook's approach (`data-oid`) is **structurally the same idea** — build-time source-ID stamping for DOM↔JSX mapping — confirmed directly in the indexed onlook repo, not just by analogy.

### Open-source equivalent
- **onlook**: confirmed via the indexed graph — `packages/constants/src/editor.ts` defines the exact attribute names: `DATA_ONLOOK_ID = 'data-oid'`, plus `data-oiid` (instance id), `data-odid` (DOM id), `data-ocname` (component name). `packages/parser/src/ids.ts` implements the id-injection pass (test fixtures: `adds-ids-to-jsx`, `does-not-add-ids-if-exist`). This is the same build-time-tagging strategy Lovable describes, independently implemented and directly inspectable (unlike Lovable's closed implementation) — **the best concrete reference for Zana to copy code patterns from**, since Lovable's version is not open source.
- **open-lovable, bolt.diy**: neither has a visual/click-to-edit feature in the indexed code; both are chat-only editing.

---

## 9. Models used

**REPORTED (Lovable's own 2024 talk via ZenML):** at that time, **GPT-4o mini** for the context/hydration pre-pass, **Claude 3.5 Sonnet** for main code generation; Claude 3.5 Haiku was evaluated for the pre-pass role and rejected in favor of GPT-4o mini for latency reasons. This is now stale (2024-era models) but is the only DOCUMENTED/REPORTED statement of *why* a specific model was chosen, not just which one.

**REPORTED (leaked prompt, Gen 1, April 2025):** lists **gpt-4o-mini** (default, vision-capable), **gpt-4o**, and **gpt-4.5-preview** as available, explicitly bans `text-davinci`/`gpt-4`/`gpt-4-vision-preview` as deprecated — i.e., an OpenAI-only roster at that snapshot in time (for whichever sub-feature that prompt variant served — note this may not represent the main code-gen model, since the ZenML talk names Claude for that role).

**REPORTED (current, from Lovable's own model-routing product surface, "Lovable AI Gateway"):** Lovable now exposes a **multi-provider gateway** to end users spanning Anthropic Claude, OpenAI GPT, and Google Gemini, billed per underlying provider, with users able to explicitly name a model per instruction (e.g., "use Gemini 3.1 Pro to reason through the schema, then Gemini 3 Flash for UI"). No DOCUMENTED source in this session states what Lovable's *own* default routing logic picks when the user doesn't specify — flag as unverified.

**Conclusion:** There is no single authoritative, current statement of "the" model(s) Lovable's core agent runs on. Treat any specific model claim about *today's* Lovable as unverified; the *pattern* (cheap-model pre-pass + strong-model generation, later generalized into a user-facing multi-provider gateway) is the more durable, better-evidenced takeaway.

### Open-source equivalent
- **open-lovable, bolt.diy**: both are explicitly model-agnostic/BYO-provider (standard OSS pattern — user supplies an API key for OpenAI/Anthropic/etc.), with no built-in cheap-model pre-pass/hydration step comparable to what Lovable described.

---

## 10. System prompts — tool surface and operating rules

Two leaked prompt+tool-definition sets were retrieved and read directly (not just summarized secondhand): one dated internally 2025-04-25 ("Lovable 2.0"), one dated internally 2025-09-16 (more recent, includes a matching `Agent Tools.json`). **Authenticity cannot be independently verified** — these are third-party-hosted leaks (`jujumilk3/leaked-system-prompts`, mirroring `elder-plinius/CL4R1T4S`; and `x1xhlol/system-prompts-and-models-of-ai-tools`) — but internal consistency between the two generations, and consistency with Lovable's own documented feature names (Plan/Build mode, Supabase gating, Visual Edits diffing), makes fabrication less likely than staleness. Tag: **REPORTED, unverified provenance.**

Most architecturally revealing exact quotes (both already cited above by topic) are collected here for reference:
- Whole-file→diff evolution: `lov-write` (Gen 1) → `lov-line-replace` (Gen 2, "PREFERRED and PRIMARY tool for editing existing files").
- Anti-overengineering directive present in **both** generations, near-verbatim: "DO NOT OVERENGINEER THE CODE... DON'T DO MORE THAN WHAT THE USER ASKS FOR" / "OVERENGINEERING: Don't add 'nice-to-have' features... SCOPE CREEP: Stay strictly within the boundaries of the user's explicit request." This is a deliberate, repeated product constraint, not incidental.
- Full Gen-2 tool roster (from `Agent Tools.json`): dependency add/remove, regex code search, write-file, line-replace, download-file-from-url, fetch-website-to-markdown/html/screenshot, copy-file, read-file (default first 500 lines, explicit range syntax), read-console-logs (single-use snapshot, warns it won't update mid-turn), read-network-requests, rename-file, delete-file, add-secret/update-secret (only sanctioned path for collecting API keys), Supabase docs search/get, document parser (PDF/Word/PPT/Excel/OCR), image generation (`flux.schnell` default, `flux.dev` for large/hero images) and image edit/merge, general web search (with domain/category filters), production analytics reader, Stripe integration enabler, Supabase security-scan and schema+security-analysis tools.
- Default-to-discussion bias, Gen 2: "Assume the user wants to discuss and plan rather than implement code" unless explicit action verbs appear — matches the DOCUMENTED Plan/Build mode split.

### Open-source equivalent
- **bolt.diy**'s `app/lib/common/prompts/prompts.ts::getSystemPrompt()` is the direct analogue — a large, hand-tuned system prompt defining the `<boltArtifact>`/`<boltAction>` protocol — openly readable in full, unlike Lovable's (which required leak-sourcing). Recommend Zana study bolt.diy's actual prompt file directly for a maintainable, non-legally-ambiguous reference rather than building on leaked material.

---

## Sources (all cited above, collected)
- [Lovable — How we built the Visual Edits feature](https://lovable.dev/blog/visual-edits)
- [Emil Ahlbäck (Lovable founding engineer) — How I built an Instant, Figma-Like UX Editor](https://www.emil.zip/blog/visual-edits/)
- [Docs — Implement changes in Build mode](https://docs.lovable.dev/features/agent-mode)
- [Docs — FAQ (error loop / Try to fix)](https://docs.lovable.dev/introduction/faq)
- [Docs — Connect to Supabase](https://docs.lovable.dev/integrations/supabase)
- [Supabase — Lovable Cloud + Supabase launch](https://supabase.com/blog/lovable-cloud-launch)
- [Modal — How Modal powered 250,000 Lovable app creations in a weekend](https://modal.com/blog/lovable-case-study)
- [ZenML LLMOps Database — Lovable multi-LLM platform case study](https://www.zenml.io/llmops-database/building-an-ai-powered-software-development-platform-with-multiple-llm-integration)
- [leaked-system-prompts — lovable-2.0 (Apr 2025)](https://github.com/jujumilk3/leaked-system-prompts/blob/main/lovable-2.0_20250423.md)
- [system-prompts-and-models-of-ai-tools — Lovable Agent Prompt.txt (Sept 2025)](https://github.com/x1xhlol/system-prompts-and-models-of-ai-tools/blob/main/Lovable/Agent%20Prompt.txt)
- [system-prompts-and-models-of-ai-tools — Lovable Agent Tools.json](https://raw.githubusercontent.com/x1xhlol/system-prompts-and-models-of-ai-tools/main/Lovable/Agent%20Tools.json)
- Local indexed repos (via codebase-memory-mcp): `Users-la-Programming-OSS-Repos-open-lovable`, `Users-la-Programming-OSS-Repos-bolt.diy`, `Users-la-Programming-OSS-Repos-onlook`

## Sampling notice
This is a web-research + local-graph-query task, not a full codebase analysis; no formal file-count-based sampling gate applied. Local repo claims (open-lovable, bolt.diy, onlook) were verified against actual indexed source via `search_code`/`search_graph`/`get_code_snippet`, not taken on the dispatch brief's word alone. Web claims are cited per-claim above; anything not traceable to a source is flagged as unverified inline rather than omitted silently.
