# Jenzi chat evals

Run **one file at a time on the owner's Mac** from the Jenzi checkout. Every real turn spends Codex credits through the normal ChatGPT CLI login. `codex` is the default and the only accepted engine. Never run these scenarios in CI or with API keys. Keep the usual HOME and CODEX_HOME. Do not copy sign-ins.

## Before running

- Use Node 24, the workspace's pinned pnpm and an installed Jenzi checkout. Install Chromium with `corepack pnpm -C apps/shell exec playwright install chromium` if needed.
- Check that `codex login status` reports a ChatGPT login. The runner checks this too. It removes API key and token overrides from its process.
- For the reviewed guidance bundles, use a sibling `../jini-se-plugin` checkout of AINSEP/Jini at `2f25bd81137e02c3a5fd4dcb3b1c139bcdaf45ac`, or point `JENZI_AGENT_PLUGINS_DIR` at that revision's `packages/agent-plugins`.
- Start below a one-minute load of 40. Above 40 the runner refuses to start and pauses between cases. Each case starts a disposable Jenzi profile outside the checkout with its own port range (5820–5829). Leave those ports free.
- Chromium opens headed by default. The optional `--headless` flag keeps the same Mac-only restrictions. The driver chooses the local CLI and model in the chat UI, preferring `gpt-6.2-sol` when offered, otherwise the first concrete model. A dropped selection fails the case. There is no provider fallback.
- The creation checks can approve the standard Preview package or Expo download. Phone preview uses the local network. Use a trusted LAN and allow time for a cold SDK install.

## Mac commands

Choose **one** command. Wait for the report before starting another.

| Case | Command |
| --- | --- |
| Create React and add a to-do in the preview | `node evals/run.mjs --scenario evals/scenarios/web-react.json --engine codex` |
| Create an Expo app and fetch both native bundles | `node evals/run.mjs --scenario evals/scenarios/phone-expo.json --engine codex` |
| Build both faces of one app, then edit a shared rule in a fresh linked app | `node evals/run.mjs --scenario evals/scenarios/both.json --engine codex` |
| Verify changed files, heading and computed colour | `node evals/run.mjs --scenario evals/scenarios/edit.json --engine codex` |
| Repair a saved syntax error with **Fix it** | `node evals/run.mjs --scenario evals/scenarios/repair.json --engine codex` |
| Load pinned skills and verify a resumed edit and build at low effort | `node evals/run.mjs --scenario evals/scenarios/guidance.json --engine codex` |
| Switch between the first two Codex models in one chat | `node evals/run.mjs --scenario evals/scenarios/picker.json --engine codex` |
| Answer a question without changing the seeded app | `node evals/run.mjs --scenario evals/scenarios/chat-only.json --engine codex` |

Phone results mean **bundle checked** for iOS and Android. Device behavior remains unverified. The driver decodes the phone QR and fetches each Expo Go manifest and its launch asset. React uses an inline preview, so the driver checks the HTTP response for `workspace.preview`, verifies the current revision and exercises the rendered iframe. Linked apps also serve a web URL that must return HTTP 200.

**Repair is blocked on Jini** when Codex 0.175+ reports ``unknown configuration field `features.skills` `` with user settings off. The runner keeps the normal repair launch policy and classifies only that error as `blocked-on-jini`. Other failures remain failures. When the patch lands, a successful repair must change the source and render the heading.

## Evidence

Tracing is always on. Each run writes `trace.sqlite` via `JENZI_TRACE_SQLITE`, `result.json` and `report.md` in `ADS-memory/.local-artifacts/evals/<run-id>/`. These private files may include chat content. Keep them local. Each case records elapsed time, the actual engine and model from SQLite, checks, approvals and incident IDs. Failures print the trace path and the installed `trace-run.mjs --incident ERR-…` command for each incident. A failed check without a Jenzi incident uses the last trace ID when available. Exit codes are 0 for pass, 1 for failure and 2 for a blocked run or hard watchdog.

## Engine-free verification

These commands are safe without sign-ins. Dry runs read JSON only. The self-test runs the scripted Codex executable in a sandbox and also tests the guidance bridge when `JENZI_AGENT_PLUGINS_DIR` is set, as in CI.

```sh
node evals/lib/chat-check.selftest.mjs
node evals/run.mjs --scenario evals/scenarios/web-react.json --engine codex --dry-run
node --test development/ci/suite-plan.test.mjs
```

Add scenarios as JSON with a positive `budget.codex` in seconds per turn, unique case IDs, one to three `turns[].say` prompts and deterministic `checks` including `trace`. Use the shared driver in `lib/chat-check.mjs`. CI explicitly runs the fixture self-test and checks discovery without executing any live scenario.
