# Codex job: Jenzi real-AI test suite (evals), 2026-12-11

Branch: `jenzi/real-ai-evals-1211` (cut from `jenzi/sqlite-trace-1211`). Push only to this branch. No PR.
Read `ADS-memory/codex-jobs/RULES-every-job.md` if present, plus `Jini/CAPABILITIES.md` rules: reuse @jini-ai packages before writing helpers.

## Goal (owner, 12-11)
"We need to make sure all the AI stuff is working." Jenzi has only ONE real-AI test today
(`apps/shell/e2e/engineering-guidance.test.mjs`, the `signed-in <engine>` case behind `JENZI_PLUGIN_LIVE_ENGINE`).
Build a real-AI suite that drives Jenzi like a user does: a real AI engine, a real chat, real app files. Every core AI flow then gets checked end to end.

## Where it runs (hard rules)
- Real-AI runs happen ONLY on the owner's Mac. They're headed, use the Mac's normal CLI sign-ins (Codex under the owner's ChatGPT login, Claude, Antigravity), and run ONE scenario file at a time.
  - Never in CI, never with an API key. Do NOT run any real-AI scenario in this cloud task; you have no sign-ins.
- Do not copy CLI sign-ins into a scratch HOME (gotcha: Claude keys its Keychain item to the config dir). Isolate only Jenzi itself: its own data dir and its own ports, never the owner's running app.
- Pick the engine and model through the chat's model picker in the UI, the way a user does. If a runtime fails from the picker, that's a product bug, not a harness problem.
- The runner refuses to start, and pauses between cases, while `os.loadavg()[0] > 40`.
- Trace is always on: set `JENZI_TRACE_SQLITE` to a per-run file. When a case fails, print its `trace-run --incident ERR-…` command and the trace path.
- CI must never pick these up. Keep them out of `development/ci/run-suite.mjs` discovery: put them under top-level `evals/` with a `.eval.mjs`/JSON naming that the suite ignores, and add a test proving the suite ignores them.

## Shape (copy the proven DoItForMe harness; reference copies are in `ADS-memory/codex-jobs/ref-difm-evals/`)
- `evals/run.mjs --scenario <file> --engine codex|claude|antigravity [--headless]`. Headed is the default.
- `evals/lib/chat-check.mjs`: ONE shared driver. It owns per-turn timeouts, a hard watchdog, auto-clicking approval cards, and a browser shutdown that really exits. No sleep loops; never wait on a process to exit.
- `evals/scenarios/*.json`: cases with `turns[].say`, a per-engine `budget` in seconds, and deterministic `checks` (files on disk, preview HTTP 200, DOM text via Playwright, trace rows). No LLM judge.
- Output goes to `ADS-memory/.local-artifacts/evals/<run-id>/`: `result.json` and a short `report.md` (pass/fail per case, time, engine/model actually used per the trace, incident ids).
- `evals/lib/chat-check.selftest.mjs`: runs with NO engine, against Jenzi's existing scripted fake engine (`apps/shell/e2e/fixtures/codex.mjs` etc.). This self-test IS a normal CI test; wire it into CI.
- Reuse Jenzi's existing e2e helpers (`apps/shell/e2e/browser.mjs`, `startFixture` patterns) and Jini packages. Don't fork them.

## Scenarios (one JSON file per area; small, 1–3 turns each)
1. `web-react.json`: "make me a simple to-do list website" creates a React web app. Preview renders; adding an item works in the preview DOM.
2. `phone-expo.json`: phone app creates an Expo project. Fetch the real Expo Go bundle for iOS and Android ("bundle checked", not "device verified"). No device needed.
3. `both.json`: one app with web and phone faces; both build.
4. `edit.json`: change the title and colour of an existing seeded app. Files change and the preview shows it.
5. `repair.json`: seeded broken app (syntax error) → "fix the preview" → preview renders. NOTE: on Codex CLI 0.176.0 the repair launch path fails with "unknown configuration field `features.skills`". That's a Jini bug with a fix pending, so mark that exact error as `blocked-on-jini`, not as a Jenzi fail. No workaround.
6. `guidance.json`: port the existing engineering-guidance live case (pinned guidance loaded, disposable app edited), so all real-AI lives in one place. Keep the old test working until the port is proven, then remove its live branch in the same commit.
7. `picker.json`: pick each engine/model in the UI picker. The trace must show that model actually ran (guards the "second choice dropped" gotcha).
8. `chat-only.json`: a plain question gets an answer, and no app files change.

## Done when
- Self-test plus "suite ignores evals" test are green in CI on this branch.
- `node evals/run.mjs --scenario evals/scenarios/web-react.json --engine codex --dry-run` lists what it would do, without an engine. Prove this in the cloud.
- `evals/README.md` gives the exact Mac command per scenario, plus the rules above (load < 40, one file, headed, trace on).
- One commit per logical step. Commit messages say what and why.
