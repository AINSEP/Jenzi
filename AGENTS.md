@AI-Dev-Shop/AGENTS.md

If the line above was not auto-expanded by your tool, read `AI-Dev-Shop/AGENTS.md` now for full operating instructions. Treat `AI-Dev-Shop/` as `<AI_DEV_SHOP_ROOT>`.

## Jini first (owner rule 2026-12-19, critical)
Apps use Jini. Generic code lives in Jini; Jenzi keeps only product-specific glue. Before you write any generic piece (a connector or OAuth flow, CSV/XLSX, calendar, scheduler or timer loop, voice or push-to-talk, process or CPU usage, lockfile checks, a diff, an HTTP body limit, a file reader, a chart, a plugin or MCP host, a UI primitive):
1. Grep `/Users/la/Programming/Jini/packages/*/src` and the installed `node_modules/@jini-ai/*` for it. `Jini/CAPABILITIES.md` helps but is incomplete (for example, it omits `@jini-ai/platform/process`).
2. Jini has it: import that entry point. Don't extend an app-local copy of it; swap the copy instead.
3. Jini lacks it: don't build it here. Stop on that piece and file a one-line gap spec (package, export, what Jenzi needs) to the Jini session or its shared-lessons inbox.
4. Real product glue that only looks generic: mark the file `// jini-first: glue — <reason>`.
Every PR body carries `Jini check: <entry points used / gaps filed / no generic code>`. CI enforces this with `development/ci/check-jini-first.mjs`; it fails on new app-local copies and on new exports added to known copies (`development/ci/jini-first-baseline.json`).

## Shared lessons: the Jini tracker (owner 2026-12-20)
Before debugging a CI, Codex, Jini-package, packaging or database problem, search the private shared tracker for the symptom: `/Users/la/Programming/Jini/ADS-memory/shared-lessons/tools/tracker search "<error text>"` (add `--type learning` for gotchas and workarounds). Log what other apps' agents will likely hit there too (`tracker add bug|learning|agent_mistake`). The old Tovu docs/gotchas.md and the shared-lessons markdown files are retired. The tracker is private and this repo is public, so never copy rows into tracked files. CLAUDE.md has the full commands.

## Cloud dispatch — standing rules

Applies to every unattended run launched against this repository: `RemoteTrigger`, scheduled
routines, any agent working with no human watching. Every rule here has already cost a real run
elsewhere in this portfolio.

> **Precondition:** Push Jenzi and this file to GitHub before dispatching a cloud task.
> `RemoteTrigger` takes a GitHub URL, and cloud agents only see tracked files.

**1. Set up before reading a single source file.** Jenzi consumes `@jini-ai/*` packages, whose
`dist/` is gitignored — a fresh clone has no build output, so every import resolves to nothing. The
Jini checkout must sit beside this one named **exactly** `Jini`; run `pnpm install && pnpm -r build`
there first. Then record a **green baseline on the unmodified tree**, so a setup failure is never
mistaken for your own breakage.

**2. Commit and push every 5–10 minutes, or per logical unit — whichever comes first.** Never batch
a job into one commit at the end. `wip:` prefixes are fine; history can be squashed, lost work
cannot be recovered. Two reasons:
- **Partial work must survive.** Half a job committed beats a whole job edited and lost.
- **Your commits are the only telemetry.** The trigger API exposes no transcript or session URL.
  From outside, an agent that has not pushed in 15 minutes is indistinguishable from a dead one.

**3. Never gate a commit on tests passing.** Commit the work, *then* verify, *then* commit fixes.
Report failures honestly rather than withholding work.

**4. Always `git pull --rebase` immediately before pushing. Never force-push.** A human may be
committing to the same branch concurrently. If a rebase will not resolve cleanly, push to a named
fallback branch and say so prominently in the report.

**5. Report every pushed SHA and the branch.** Not "done" — the actual commits, so the work can be
found. Confirm the push succeeded; do not trust "I'm finished."
