### Lovable

- **1. Agent loop — DOCUMENTED.** Current UX is **Plan** (no edits) then default **Build**; Build can search/read, edit, inspect logs/network, verify, and auto-fix. A 2025 post described older Default/Chat single-step modes alongside Agent Mode, so do not treat that three-mode taxonomy as current. Read-only subagents now parallelize discovery; the main agent alone edits. [Modes/tools](https://docs.lovable.dev/features/agent-mode), [subagents](https://lovable.dev/blog/subagents-in-lovable)

- **2. Code representation/editing — DOCUMENTED / UNKNOWN.** Lovable publishes file diffs and supports explicit `@file` references, but does **not** publish the prompt-agent’s write primitive—no evidence whether chat edits are patch, search/replace, or whole-file writes. Its visual editor is concrete: stable compile-time JSX IDs map a clicked DOM node to exact JSX; project code is synchronized into a browser-side AST, which applies targeted source changes. [Agent editing](https://docs.lovable.dev/features/agent-mode), [Visual Edits internals](https://lovable.dev/blog/visual-edits)

- **3. Sandbox/preview — DOCUMENTED.** In 2025, preview used ephemeral Fly.io cloud dev servers: isolated Node containers with a full project copy. New projects’ **production** apps are TanStack Start deployed as Cloudflare Workers. Whether preview has since moved from the documented Fly setup is not published. [Preview architecture](https://lovable.dev/blog/visual-edits), [current production stack](https://lovable.dev/blog/building-apps-using-tanstack-start)

- **4. Repair — DOCUMENTED.** Agent can inspect logs/network and auto-fix; users can also invoke “Try to fix” from logs for quick repairs. [Agent loop](https://lovable.dev/blog/agent-mode-beta), [repair guidance](https://lovable.dev/faq/development/best-practices/type-safety-data-validation)

- **5. Context — DOCUMENTED / UNKNOWN.** The agent searches code and reads files on demand; subagents explore in separate context windows and return summaries. Selection/ranking policy is undisclosed. [Agent tools](https://lovable.dev/blog/agent-mode-beta), [subagent design](https://lovable.dev/blog/subagents-in-lovable)

- **6. Starter stack — DOCUMENTED.** Since May 2026, new apps default to SSR TanStack Start/TanStack Router; older apps remain React+Vite SPAs. [Stack change](https://lovable.dev/blog/building-apps-using-tanstack-start)

- **7. Backend/integrations — DOCUMENTED.** Lovable Cloud provides Supabase-compatible Postgres, auth, storage, realtime, and edge/server functions; schemas live as SQL migrations. Test/Live separates data/configuration and promotes safe schema changes on publish. [Cloud/Supabase](https://docs.lovable.dev/integrations/supabase), [environments](https://docs.lovable.dev/features/environments)

- **8. Visual editing — DOCUMENTED.** Yes; this is the strongest published DOM→source implementation among the three: stable JSX IDs + DOM selection + client-side AST. [Visual Edits](https://lovable.dev/blog/visual-edits)

- **9. Models — DOCUMENTED.** Lovable deliberately hides a fixed picker: its control plane can assign parts of a build to different models and alter tool/context instructions; cheaper models may serve subagents. No stable public model catalog. [Routing policy](https://lovable.dev/blog/the-model-picker-is-a-dead-end)

- **10. Prompts — DOCUMENTED.** No credible full current prompt found. Lovable does confirm a “curated” TanStack rule set is injected into every new-stack request. [Injected rules](https://lovable.dev/blog/building-apps-using-tanstack-start)

### Bolt / StackBlitz

- **1. Agent loop — DOCUMENTED.** Plan Mode is non-mutating; Build applies code. Bolt says its agent plans, writes, and troubleshoots, but does not document the hosted agent’s internal turn/action loop. [Plan Mode](https://support.bolt.new/best-practices/plan-mode), [agents](https://support.bolt.new/building/using-bolt/agents)

- **2. Code representation/editing — DOCUMENTED, with an important divergence.** In open-source **bolt.diy**, the prompt requires one XML artifact containing `shell`, `file`, and `start` actions, and explicitly says to provide the “FULL, updated” file—not diffs. Hosted Bolt exposes manual Code View, target/lock files, and highlighted code selection, but does not publish its current agent write primitive. Therefore, do **not** assume hosted Bolt still does whole-file writes solely because bolt.diy does. [bolt.diy prompt source](https://github.com/stackblitz-labs/bolt.diy/blob/main/app/lib/common/prompts/prompts.ts), [hosted targeting UI](https://support.bolt.new/building/using-bolt/code-view)

- **3. Sandbox/preview — DOCUMENTED.** Generated JS apps run in a browser WebContainer: Node, filesystem, package manager, terminal, and development server live in the tab. [Architecture](https://github.com/stackblitz/bolt.new/blob/main/CONTRIBUTING.md)

- **4. Repair — DOCUMENTED / UNKNOWN.** Hosted docs advise prompting Bolt to fix preview failures and pasting browser logs back; they do not establish an automatic build-error reflection loop comparable to Replit’s App Testing. [Troubleshooting](https://support.bolt.new/troubleshooting/issues)

- **5. Context — DOCUMENTED.** Plan Mode says every discussion message includes the entire codebase plus recent messages. Users can target/lock files or link a code selection; the hosted Build-mode retrieval policy is not published. [Context claim](https://support.bolt.new/best-practices/plan-mode), [targeting](https://support.bolt.new/best-practices/prompting-effectively)

- **6. Starter stack — DOCUMENTED.** The standard starter is Vite/React with Tailwind, shadcn/ui, React hooks, and Lucide; Bolt supports JavaScript/Node stacks and Expo mobile apps. [Starter prompt](https://support.bolt.new/best-practices/prompting-effectively), [supported stack](https://support.bolt.new/building/using-bolt/browser-support)

- **7. Backend/integrations — DOCUMENTED.** New Claude-Agent projects default to Bolt Database unless Supabase is selected; Cloud includes tables, auth, storage, logs, secrets, edge/server functions, and `.bolt.host` hosting. [Database](https://support.bolt.new/cloud/database), [hosting](https://support.bolt.new/cloud/hosting)

- **8. Visual editing — DOCUMENTED / UNKNOWN.** Visual Edits lets users select rendered elements, alter text/style, batch changes, and send exact values to the model. Bolt has not published DOM→source mapping mechanics. [Visual Edits](https://bolt.new/blog/visual-edits)

- **9. Models — DOCUMENTED, conflicting UX descriptions.** Hosted docs describe Standard/Max agents with hidden routing, while Claude Agent also supports model selection; public releases document Sonnet, Opus, and Haiku variants. The exact current catalog is account-dependent. [Agent abstraction](https://support.bolt.new/building/using-bolt/agents), [Claude selector release](https://bolt.new/blog/claude-opus-haiku-in-bolt)

- **10. Prompts — DOCUMENTED for bolt.diy, not hosted Bolt.** The public source is unusually revealing: one artifact, full-file actions, shell/start actions, package ordering, and auto-reload assumptions. It is valid implementation evidence for bolt.diy, not proof of hosted production internals. [Source](https://github.com/stackblitz-labs/bolt.diy/blob/main/app/lib/common/prompts/prompts.ts)

### Replit Agent

- **1. Agent loop — DOCUMENTED.** Plan Mode is read-only; Build Mode writes code. Agent can split work into independently running background tasks in project copies, then the user reviews/applies results. [Modes](https://docs.replit.com/learn/plan-vs-build-mode), [task system](https://docs.replit.com/core-concepts/agent/task-system)

- **2. Code representation/editing — REPORTED.** Current docs do not name the edit primitive. A publicly reproduced April 2025 prompt instructs use of `str_replace_editor`, alongside filesystem search—strong evidence of targeted replacement, but stale and not a guarantee for today. [Reported prompt snapshot](https://systempromptindex.ai/gallery/replit)

- **3. Sandbox/preview — DOCUMENTED.** Development runs in isolated cloud sandboxes using Linux containers hardened with seccomp-bpf, with a microVM migration in progress; packages use Determinate Nix. Preview is a temporary `.replit.dev` development URL. [Sandbox architecture](https://replit.com/blog/defense-in-depth-how-replit-secures-every-layer-of-the-vibe-coding-stack), [development URLs](https://docs.replit.com/core-concepts/project-editor/app-setup/development-urls)

- **4. Repair — DOCUMENTED.** Optional App Testing self-tests in a real browser, finds issues, and fixes them in a reflection loop. [App Testing](https://docs.replit.com/updates/2025/09/12/changelog)

- **5. Context — DOCUMENTED / UNKNOWN.** `replit.md` is persistent project memory and is injected into Agent context; skills load on demand. File-retrieval ranking is not published. [Context files](https://docs.replit.com/teams/custom-templates)

- **6. Starter stack — DOCUMENTED.** There is no single fixed web stack: users choose artifact type or Agent selects setup; organization templates are copied wholesale with dependencies and `.replit` configuration. [Project types](https://docs.replit.com/learn/projects-and-artifacts/project-editor), [templates](https://docs.replit.com/teams/custom-templates)

- **7. Backend/integrations — DOCUMENTED.** Agent can provision managed Neon Postgres with separate development/production environments; auth is Replit Auth or a provisioned Clerk tenant. Publishing snapshots to Replit’s GCP infrastructure. [Database](https://docs.replit.com/build/add-database), [auth](https://docs.replit.com/learn/projects-and-artifacts/auth), [deployments](https://docs.replit.com/learn/projects-and-artifacts/replit-deployments)

- **8. Visual editing — DOCUMENTED / UNKNOWN.** Canvas annotations, sketches, and screenshots are fed to Agent; I found no published DOM→source click mapping. [Canvas context](https://docs.replit.com/learn/build-with-agent)

- **9. Models — DOCUMENTED.** Replit has explicit Auto routing by task complexity plus selectable models; current docs list Claude, GPT, Gemini, GLM, and Kimi options by Power/Max tier. [Model routing/catalog](https://docs.replit.com/features/agent/model-selector)

- **10. Prompts — REPORTED.** The 2025 extracted prompt exposes filesystem search, targeted editor, workflow/log/browser-feedback, SQL, secret, and deploy-suggestion tools. Treat it as historical, third-party evidence only. [Snapshot](https://systempromptindex.ai/gallery/replit)

### Meaningful differences / convergence

- **Different — DOCUMENTED.** Execution is the sharpest divide: Bolt develops inside browser WebContainers; Replit develops in cloud containers/microVMs with Nix; Lovable documented cloud dev containers but now deploys new apps as Cloudflare Workers. [Bolt](https://github.com/stackblitz/bolt.new/blob/main/CONTRIBUTING.md), [Replit](https://replit.com/blog/defense-in-depth-how-replit-secures-every-layer-of-the-vibe-coding-stack), [Lovable](https://lovable.dev/blog/building-apps-using-tanstack-start)

- **Different — DOCUMENTED / REPORTED.** Lovable alone publishes a real visual AST editing path; bolt.diy uses full-file artifacts; Replit’s reported historical agent used targeted search/replace. That is the clearest evidence against assuming one universal editing representation.

- **Converged — DOCUMENTED.** All three separate read-only planning from code-changing execution, operate on real editable source in a running environment, expose preview/test feedback, preserve state through versions/checkpoints, and bundle backend/auth/deploy into the builder. This is strong evidence that “one prompt → static generated files” is insufficient for durable app building. [Lovable](https://docs.lovable.dev/features/agent-mode), [Bolt](https://support.bolt.new/best-practices/plan-mode), [Replit](https://docs.replit.com/learn/plan-vs-build-mode)
