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
Shared bugs, gotchas, workarounds and agent mistakes live in one private tracker: `/Users/la/Programming/Jini/ADS-memory/shared-lessons/tools/tracker` (run it with no arguments for help; `columns <type>` lists the fields). The old inbox.md, gotchas.md, ignored-errors.md, bugs.md and agent-mistakes.md are retired: don't recreate them or write to them.
- Before debugging a CI, Codex, Jini-package, packaging or database problem, search for the symptom: `tracker search "<error text>"` (add `--type learning` for gotchas and workarounds).
- A Jini, AI or cross-app bug: `tracker add bug --app jenzi --title … --summary … --actual … --check_in_other_apps '[…]'`.
- A workaround or silenced error: `tracker add learning --kind workaround`. Your own mistake: `tracker add agent_mistake`.
- What Jenzi owes: `tracker pending --app jenzi`; record each check with `tracker check bug#N --app jenzi --state <state>`.
- No secrets in rows: name where the secret is kept instead. The tracker is private and this repo is public, so never copy rows into tracked files.
The Jini session triages these. Message it only for a release blocker.

## Bug root cause: the 5 Whys (owner rule 2026-12-08)
Before fixing any AI-test failure, repeat or same-class bug, or bug seen in more than one app, ask "why?" from the symptom down to a structural Root + Layer (app/Jini/template), with evidence for each why; "the model erred" is never a root. Record the chain in the shared-lessons inbox **5 Whys** field and put one `Root: …` line in the fix commit; full rule: /Users/la/Programming/Jini/ADS-memory/shared-lessons/ai-app-template.md §12b.

## Second opinions: Gemini 4 Neon (owner 2026-12-10)
When you want a second opinion, most often on an architecture, refactor, "delete dead code" or disputed root-cause call, ask Gemini 4 Neon from the repo root (plan mode is read-only; `-p` goes last):
`agy --model "Gemini 4 Neon (High)" --mode plan --print-timeout 600s -p "<evidence and options, not your conclusion>"`
It's your call when to ask. Note its verdict in the decision doc or commit, and take real disagreements to the owner. More in /Users/la/Programming/Jini/ADS-memory/shared-lessons/README.md.

## Talking to the owner (owner rule 2026-12-10)
Only tell the owner what needs them: a decision, a blocker, a mistake, or an answer to their question. Absorb routine helper reports silently, and never relay duplicates. When you need something, say it in plain words: what it means for their apps, then one question. No internal jargon such as "merge and publish" or "structure plugins" without saying what it is.
