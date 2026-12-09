<<SUBAGENT_DISPATCH>> Codex Cloud task plan-jini-0711: PLAN ONLY. Do not change source code. Write the plan, push it, then stop. Claude reviews the plan before any build.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push. Bug fixes: root-cause with the 5 Whys first (owner rule 12-08, Tovu docs/ai-app-template.md §12b); end at a structural Root + Layer (app/Jini/template), never "the model erred"; the fix commit carries one `Root: …` line.

Goal: move Jenzi from Jini 0.7.8 to 0.7.11 (0.7.10 was never published). In 0.7.11 the model always sees the same four meta tools (search_tools, describe_tool, execute_delegated_tool, execute_readonly_delegated_tool), and each app hooks its commands in through ONE adapter file.

Read first:
- After a scratch `pnpm install` with every @jini-ai/* at 0.7.11: node_modules/@jini-ai/mcp/README.md, especially "Migrating from 0.7.9" and "Testing".
- ADS-memory/reports/2026-12-08-command-surface-standard-jenzi.md (Jenzi's own map of the files involved).

Plan must cover, with file:line evidence:
1. Bump every @jini-ai/* from 0.7.8 to 0.7.11: root package.json, including the overrides at ~33 and ~38; apps/shell; every features/*/package.json; examples/linked-task-list; and the starter lock (stuck at 0.7.5). Is anything not on 0.7.11 on npm? List it.
2. The ONE adapter file (~17 lines): createCommandSurface plus admit/dispatch plus context. Use `defineCommand` and the Zod `createCommandSurface` from @jini-ai/mcp/zod. There is NO commandFromZod; don't write a local wrapper. If a Jini helper is missing, the plan says "Jini gap" and names it.
3. What gets deleted: the hand-made meta tools, search/describe wrappers, and prompt text that lists tools. Candidates are features/chat/src/server/agent.ts (toolCatalog ~52–59, bindHostedTools ~495–510), apps/shell/server/ainsep-bridge.ts, apps/shell/server/composition/installed-extension-tools.ts and features/ai-providers/src/turn.ts. For each one, say keep, delete or shrink, and why. Give the expected net line change.
4. Breaking changes, one by one:
   - A tool with NO inputSchema becomes a zero-argument command, and any argument is rejected (invalid_command_arguments). A bare {type:'object'} stays open. List every Jenzi tool with no schema. A known one is apps/shell/server/ainsep-tools.ts:190: jenzi.bridge_read and jenzi.bridge_action need inputSchema {id: string (required), arguments: object}.
   - A required id/url/money/contact field with no authored inputExample gets the command quarantined. List each affected command, using the conformance helper, and give its planned example. Most schemas are hand-written JSON in apps/shell/server/project-tools.ts.
   - terminal.create and daemon.db.* are host-only unless bound with exposeToModel:true. Which ones does Jenzi's chat need?
   - createSearchEnricher moved to @jini-ai/core/tool-catalog-memory. Find the imports.
5. Tests: one new conformance test file (the README "Testing" helper). Which existing e2e/unit files must stay green: ai-tool-coverage, tool-parity, ainsep-bridge-regressions, browser-intent, skills, integrations, show-the-result, cross-page-evals, plus tsc and boundaries:ci. The ainsep break needs a failing test first.
6. Real AI check: exact prompts for one real chat run that searches, describes and executes a command in the real Jenzi chat UI. Say whether it can run in cloud or needs the owner's machine.
7. Any Jini bug you suspect, with a 5 Whys draft (Root + Layer).

Deliver: ADS-memory/reports/plans/jini-0711-switch.md (keep it tight; tables are fine). Commit only that file and push after `git pull --rebase`. Reply with a 10-line summary.
