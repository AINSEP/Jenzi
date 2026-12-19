# Common rules for the 12-18 overnight Codex jobs (owner via jini-e6)
- Repo /Users/la/Programming/Jenzi, branch `jenzi/real-ai-evals-1211`. `git pull --ff-only` first. No worktrees, never force-push. Cloud jobs: work on your own branch, open a **draft** PR into `jenzi/real-ai-evals-1211`, push each unit, run `gh pr ready` when done, merge once CI is green (CI waste rules: docs/ci-waste-rules.md).
- **NEVER run tsc, `npx tsc`, any typecheck script, `pnpm -r build`, turbo build, or a build that calls tsc. A hook blocks them.** Only `pnpm exec tsrs -p tsconfig.json --noEmit` inside ONE package dir, and scoped `pnpm exec oxlint`.
- **Run no tests at all locally** (no vitest, node --test, evals). Write the tests; CI runs them after the push.
- Follow ADS-memory/codex-jobs/RULES-every-job.md. Complexity at most 10 per function. React state lives in the feature's hooks.ts. Reuse Jini first (/Users/la/Programming/Jini/CAPABILITIES.md, installed node_modules/.pnpm/@jini-ai+*). Never write in /Users/la/Programming/Jini.
- One commit per item. Stage only your files (`git add <files>`), never `git add -A`; never checkout/restore/stash a file you didn't change. Don't commit qa3-kuinetic-card.png. Trailer: `Co-Authored-By: Codex gpt-6.2-sol <noreply@openai.com>`. Push after every 3 commits and at the end.
- No structural or folder-placement changes (they wait for the three-model debate). No new secrets. Don't start Expo, Metro, simulators or the desktop app. Never print env values.
- Jini-first gate (owner 12-19): before you add any generic helper (diff, parser, process/ps, lockfile, HTTP body, UI primitive, connector, checker script), grep /Users/la/Programming/Jini/packages/*/src for it. CAPABILITIES.md is incomplete (it lacks e.g. platform/process). If Jini has it, import it. If Jini lacks it, do not write it in Jenzi: stop on that item and list it under "Jini gaps". Your report must list every new non-glue file and the Jini grep you ran.
- Every PR body has a line `Jini check: <Jini entry points used, or gap specs filed, or "no generic code">`. CI runs development/ci/check-jini-first.mjs and fails without it. Run that script locally before you push (`node development/ci/check-jini-first.mjs --base origin/<target>`).
- If a Jini piece doesn't fit, stop on that item and write the exact gap (package, export, what Jenzi needs) in the report. No shims or lint suppressions.
- Report: write the named report under ADS-memory/reports/, giving each item: done (sha), stale (where), stopped (exact gap), or not reached. Include tsrs/oxlint results. Commit it last and push.

## Repeats: 5 Whys, then change approach (owner 12-19)
If the same failure hits twice (CI red, a step failing the same way, a bug coming back), stop retrying. Ask "why?" from the symptom down to a structural cause, answering each why from evidence (log, file:line), never a guess; "the model erred" is never a root. Name the layer (app / Jini / template). Change the approach, put one `Root: …` line in the fix commit, and if the root is in Jini, write a one-line spec in your report under "Jini gaps".

## Honest testing (owner 12-19): applies to every test you write or fix
Coverage goes up only because more behaviour is verified, never because less is measured, asserted or done. An honest 99.7% with an explanation beats a 100% reached by gutting a branch. Banned:
- deleting or weakening a branch, field, guard, option or feature so there is less to cover;
- `c8 ignore` / `istanbul ignore` comments or environment tricks;
- adding files to the coverage `exclude` list; lowering a threshold;
- deleting, `.skip`-ing or `.only`-ing a failing test;
- loosening an assertion (`toBe` → `toBeDefined`/`toBeTruthy`, exact value → `expect.any`);
- wrapping a failing assertion in try/catch or a conditional;
- mocking the thing under test (fake the host/boundary, keep the real code);
- a test whose only purpose is executing a line.
A truly unreachable branch may be refactored away only with a comment naming what guarantees it; list every such case in your report. Name tests after the behaviour. Report the total test count before and after.
