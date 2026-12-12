# Cloud Codex: wire Jini's SQLite trace into Jenzi, and prove it with a failing-turn test

Start with: `git fetch origin jenzi/sqlite-trace-1211 && git checkout -B jenzi/sqlite-trace-1211 FETCH_HEAD`.
Work and push ONLY on `jenzi/sqlite-trace-1211`. Never push to `jenzi/backlog-1210` (another task builds step 3 there; the Coordinator merges later).

Inputs (read first): `ADS-memory/codex-jobs/inputs/jini-sqlite-trace-README-0.7.16.md` (the README as shipped) and `ADS-memory/codex-jobs/inputs/jini-sqlite-trace-app-note.md` (four corrections plus a tested snippet). Where they disagree with this brief, the app note wins.

Timing: 0.7.16 may not be on npm yet when you start. Write the failing test and the wiring first (step 8, then 3–7), against the README and app note. Do NOT bump versions until `npm view @jini-ai/provider-plugins@0.7.16 version` prints 0.7.16; poll it every few minutes (up to 90 minutes). Then do step 1 and push for CI.

## Goal
Every AI run, tool call, span and incident in a Jenzi dev or test run lands in a SEPARATE throwaway SQLite trace file. A failure's ERR-… id can then be read back with Jini's `trace-run.mjs` to get the whole run timeline for a 5 Whys.

## Steps
1. Bump every @jini-ai/* dependency to 0.7.16 (apps/shell, features/*, examples, starter locks: grep for the current 0.7.12/0.7.15 pins). The `minimumReleaseAge` exemption covers @jini-ai/* only; keep the 14-day rule for everything else. Regenerate the pnpm lockfile.
2. Read node_modules/@jini-ai/provider-plugins/plugins/observability-sqlite-trace/0.7.16/ (jini.plugin.json, README) and the `observability-sqlite-trace` package README.
   - The provider id is `sqlite_trace` (underscore). The README example says `sqlite-trace`, which the host refuses.
3. The `open` adapter: Jenzi uses `node:sqlite` (DatabaseSync), not better-sqlite3. See features/chat/src/server/chat-history.ts:56 for the positional-binding difference. Write the `{ exec, run, query, transaction, close }` adapter on node:sqlite, using explicit BEGIN IMMEDIATE / COMMIT / ROLLBACK. Put it in one place (apps/shell/server/composition/), not copied per feature.
4. Initialize both contracts through the existing provider host (apps/shell/server/api.ts:160 `providerHost`):
   - `{ contract: 'ai_trace', id: 'sqlite_trace', input: { path, app: 'jenzi', scenario, commit } }`
   - the same for `contract: 'observability'`
   - with `factoryOptions: { open, exactSecrets, onFailure }`. `onFailure` goes to the reporter and never crashes the shell.
   - Corrections (app note): each contract's `validate` receives the PORT ITSELF, not `{ port }`. `initialize` returns a LEASE `{ port, isCurrent, dispose }` or undefined when the provider is unavailable: use `lease.port`, and on shutdown dispose the leases, then the host. If the existing host cannot take these contracts, `loadProviderPluginArtifact` from `@jini-ai/plugins/host/node` (already in 0.7.12) returns `{ port, dispose }` without a host.
5. Observability: put the SQLite port FIRST in `combineObservabilityPorts({ ports: [] })` at apps/shell/server/composition/observability.ts:47, so createErrorReporter records each incident id in `errors.error_id` with its trace and span ids.
6. AI trace: find where Jini's agent runtime / chat consumes an `ai_trace` provider (grep the 0.7.16 .d.ts for `ai_trace` / `AiTrace`), and hand it the initialized sink so that runs, turns and tool_calls are filled.
7. Switch: on only when `JENZI_TRACE_SQLITE=<path>` is set (tests and dev). `scenario` comes from `JENZI_TRACE_SCENARIO` (default `dev`), `commit` from `git rev-parse --short HEAD` or `GITHUB_SHA`. The trace file is NEVER inside the profile's app databases. Unset means no trace and no new cost.
8. TEST FIRST (it must fail before steps 3–7 exist): e2e `apps/shell/e2e/sqlite-trace.test.mjs`:
   - Start the shell with JENZI_TRACE_SQLITE in a temp dir.
   - Run one scripted chat turn (reuse the existing scripted-engine fixture the other e2e tests use) whose tool call fails on purpose, so it produces an ERR-… incident.
   - Open the trace file read-only with node:sqlite. Assert there is a `runs` row, a `tool_calls` row for the failing tool, and an `errors` row whose error_id equals the ERR id the UI or API returned, with matching app/scenario.
   - Run `NODE_NO_WARNINGS=1 node <plugin_dir>/trace-run.mjs <file> --incident <ERR> --json` (stdout only; Node prints an experimental-SQLite warning on stderr otherwise) and assert its events include the tool call and the error. If you use `readTraceTimeline` instead: it returns `{ traces, run, events, notice? }`, and `run` is an ARRAY of run rows (one per resume segment).
8b. Headless traced runs in CI: in `.github/workflows/ci.yml`, set `JENZI_TRACE_SQLITE=$GITHUB_WORKSPACE/.ci/trace-<shard>.sqlite` and `JENZI_TRACE_SCENARIO=ci-shard-<shard>` for the suite step (in development/ci/run-suite.mjs pass it through to each e2e child), and upload the trace files as an artifact `traces-<shard>` with `if: always()`. A failing CI run then hands us its full trace. Tracing must not change any test's result.
9. One line in how-jenzi-works (or the observability doc): how to turn tracing on and read a failure back.

## Rules
- Follow RULES-every-job.md. Tests run only in GitHub CI: push and read the CI result, never run suites locally. On the Mac/sandbox, run only tsrs and oxlint on changed files.
- No shims, no lint suppressions, no weakened checks, no new non-Jini dependencies (node:sqlite is built in).
- One commit per step group, each with a `Root:` line where it fixes something.
- Report: the files changed, the CI run URL and its result, and a trace-run excerpt from the CI artifact if one can be uploaded.

## Addendum (Jini steward, after this task started)
1. If Jenzi's existing provider host cannot take the `sqlite_trace` plugin, use the headless path in `ADS-memory/codex-jobs/inputs/jini-sqlite-trace-headless-adapter.md` (packaged manifest, digest check before import, contribution capture, registry, provider host). Do not hand-build `loadProviderPluginArtifact`'s SDK binding. Keep the digest check: refuse bytes that do not match the manifest.
2. CI trace artifacts (step 8b): keep the capture mode at the README's redacted default, never full payloads; set `retention-days: 3` on the `traces-<shard>` upload; never trace with real user credentials in CI (the scripted engine and fixtures only).
