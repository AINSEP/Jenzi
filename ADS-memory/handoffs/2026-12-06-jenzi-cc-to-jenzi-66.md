# Handoff: jenzi-cc → jenzi-66 (2026-12-06)

Read this handoff first, then check current work in the private lessons tracker (JPL); see CLAUDE.local.md. Read the old transcript only if something here is unclear. It is huge and expensive: `~/.claude/projects/-Users-la-Programming-Jenzi/741c6b07-e043-4c65-9e16-f4b9957bb032.jsonl`.

## State of the tree
- The branch is `jenzi/visible-shell`. The apps/shell working tree has **uncommitted** nav work, listed in `git status`. Don't commit it to visible-shell, and never checkout, restore, stash or reset it.
- That uncommitted work is snapshotted to `origin/jenzi/two-tab-nav` (latest **bf9c4f1**) by `ADS-memory/.local-artifacts/handoff-scripts/push-twotab.sh`. Run it from the Jenzi root. It commits apps/shell onto HEAD through a private index and force-pushes.
- The snapshot contains:
  - two-tab nav (Jenzi | app);
  - App admin "Soon" rows: People, Content, Database, App settings, with being-built pages;
  - Phone preview renamed to "Expo preview";
  - centred tab icons;
  - the selected language tile uses the accent;
  - the black-window fix (`optimizeDeps.include` in server/start.mjs).

## Next steps, in order
1. **Cloud-verify the nav** on the latest two-tab-nav commit. Run `two-tab-nav.test.mjs` and `settings-language.test.mjs`.
   - The earlier cloud job only verified 134f162.
   - Use the chatgpt.com/codex web composer, env "Jenzi". The env is pinned at 7ecc7d82, so the prompt starts with `git fetch origin jenzi/two-tab-nav && git checkout -B <name> FETCH_HEAD`. Commit the brief under `ADS-memory/codex-jobs/` first.
   - Show the owner the contact sheets, then merge into visible-shell.
2. After the merge, build in this order:
   - the error boundary and observability (plan done);
   - memory profiling (the memory profiling record in the private lessons tracker (JPL), from tovu-93 and doitforme-9b).
3. **When ai-dev-shop-6e sends the 7-plugin split** (branch, commit, names, versions, digests), swap Jenzi's 0.3.0 pin in `apps/shell/server/agent-guidance.ts` for all of them at once. The enable rules are in the historical Jenzi backlog (current in JPL).
   - It will reply to **jenzi-cc**, which is going quiet. I've asked it and tovu-93 to send to jenzi-66 instead.
   - Its digest recipe matched the 0.3.0 pin, so its digests can be trusted.

## Owner's window
- Command: `cd /Users/la/Programming/Jenzi && JENZI_CDP_PORT=9420 pnpm desktop`. It runs on 127.0.0.1:5410 with CDP 9420.
- It is currently background task bl51g4l3a in jenzi-cc and dies when that session ends. If the owner wants it, restart it from your session.
- Check it with `node ADS-memory/.local-artifacts/handoff-scripts/cdp-peek.mjs`. To reload and evaluate, use `node .../cdp-eval.mjs "<expr>" 1`.
- Wait for the "Jenzi desktop is running" line. Don't grep for "error".

## Owner decisions this session
- iPhone first for phone apps.
- The CMS waits. People/Users stay as "Soon" rows.
- Add-ons (Plugins and Integrations) belong in the Jenzi tab, not in each app. The owner hasn't answered whether to add "Soon" rows for them yet.
- The CMS embed renderer is already in Jini `packages/cms/src/widgets/{html,markers}`. No render.ts path is needed.

## Still open with the owner
- The logo (a J whose hook is a hammer, with a hard hat): asked 3 times, blocked on the owner signing in to Higgsfield.
- npm publish of agent-plugins, the Jini 0.7.7/0.7.8 move, and the default starter design.

## Rules that bite (also in memory and CLAUDE.md)
- No local tests, tsc or dev servers. The owner's own window is the only exception.
- Every bug needs a failing test first.
- Replies are short ELI5 and prefixed `Coordinator(Review Mode):`.
- Sonnet-only subagents until 2026-12-07, except design work. The owner asked that this rule be **passed on to whoever takes over after you** too.
- Jenzi's AI and its agents ask the owner before any download, publish, send, spend or delete (the approval guidance recorded in the private lessons tracker (JPL)). Otherwise they get full access; never propose narrowing it.

## Final transcript audit (before shutdown)
- Possibly unanswered: the owner asked "Are we using shadcn?" and said that changing the look "just doesn't" stick. TASKS only covers it as @jini-ai/theming (Jini 0.7.8) and the preview-imports gap (line 306). Give the owner a clear answer on why theme changes don't stick today, and what fixes it.
- Not a Jenzi item: the 04:17 marketplace/creators/sponsorship message was sent to the wrong chat, per the owner.
