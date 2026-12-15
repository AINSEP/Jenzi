# Jenzi chat evals

Run **one file at a time on the owner's Mac** from the Jenzi checkout. Every real turn spends credits through a local CLI. `codex` is the default; `opencode` is admitted only for the reviewed web React scenario inside an exact disposable eval profile, with the exact `subq/subq-savant-1.4` model, the coordinator's steward slot and the canonical SubQ wrapper. Never run these scenarios in CI. Keep the usual HOME and CODEX_HOME. Do not copy sign-ins.

## Before running

- Use Node 24, the workspace's pinned pnpm and an installed Jenzi checkout. Install Chromium with `corepack pnpm -C apps/shell exec playwright install chromium` if needed.
- For Codex, check that `codex login status` reports a ChatGPT login. For Claude Code, Jenzi's inventory must report a successful local sign-in. Sign in to Antigravity with `agy` before its run. Its first turn may register Jenzi's MCP tools in the owner's `~/.gemini` configuration. The runner removes API key and token overrides from its process.
- For the reviewed guidance bundles, use a sibling `../jini-se-plugin` checkout of AINSEP/Jini at `445510f911681f764dea21c0b885ee941a85bfb1`, or point `JENZI_AGENT_PLUGINS_DIR` at that revision's `packages/agent-plugins`.
- Start below a one-minute load of 40. Above 40 the runner refuses to start and pauses between cases. Each case starts a disposable Jenzi profile outside the checkout with its own port range (5820–5829). Leave those ports free.
- Chromium opens headed by default. The optional `--headless` flag keeps the same Mac-only restrictions. The driver chooses the local CLI and model in the chat UI and reads the saved choice back before sending. For Codex it prefers `gpt-6.2-sol`, otherwise the first concrete model. A dropped selection fails the case. There is no provider fallback.
- The creation checks can approve the standard Preview package or Expo download. Phone preview uses the local network. Use a trusted LAN and allow time for a cold SDK install.

## Mac commands

Choose **one** command. Wait for the report before starting another.

| Case | Command |
| --- | --- |
| Create React, Expo and Both, then edit each from its app chat | `JENZI_EVAL_HANDSETS=1 node evals/run.mjs --scenario evals/scenarios/create-and-edit.json` |
| Repair a Web runtime error, a linked Web compile error and a phone bundle error | `JENZI_EVAL_HANDSETS=1 node evals/run.mjs --scenario evals/scenarios/repair-faces.json` |
| Create React and add a to-do in the preview | `node evals/run.mjs --scenario evals/scenarios/web-react.json --engine codex` |
| Create an Expo app and fetch both native bundles | `node evals/run.mjs --scenario evals/scenarios/phone-expo.json --engine codex` |
| Build both faces of one app, then edit a shared rule in a fresh linked app | `node evals/run.mjs --scenario evals/scenarios/both.json --engine codex` |
| Create a React app and add a phone face to the same saved app | `node evals/run.mjs --scenario evals/scenarios/create-and-add-face.json --engine claude` |
| Verify changed files, heading and computed colour | `node evals/run.mjs --scenario evals/scenarios/edit.json --engine codex` |
| Repair a saved syntax error with **Fix it** | `node evals/run.mjs --scenario evals/scenarios/repair.json --engine codex` |
| Load pinned skills and verify a resumed edit and build at low effort | `node evals/run.mjs --scenario evals/scenarios/guidance.json --engine codex` |
| Switch between two concrete models in one chat | `node evals/run.mjs --scenario evals/scenarios/picker.json --engine agy` |
| Answer a question without changing the seeded app | `node evals/run.mjs --scenario evals/scenarios/chat-only.json --engine codex` |

The web, phone, Both, edit, create-and-edit, create-and-add-face, chat-only and picker cases accept `--engine claude` or `--engine antigravity` (alias `agy`). Outside the picker case, Claude requires Sonnet 5.5 at medium effort. Antigravity uses the CLI's concrete ID for a unique Gemini 4 Neon (High) label. To choose a different advertised Antigravity ID explicitly, add `--model <id>`. Missing or ambiguous choices block dispatch. The two-model picker case requires two concrete rows up front and rejects a fixed Antigravity override.

The one OpenCode/Savant case is the checked-in one-turn `react-todo` web React case. It is headed, Mac-only, runs exactly one case, and is launched through the coordinator's canonical SubQ wrapper. The wrapper sources Jini's `ADS-memory/shared-lessons/tools/subq-lock.sh`, holds the steward slot, acquires with the case-bound app string, and exports the helper's own `SUBQ_LOCK_DIR`:

```sh
# Inside the coordinator's wrapper, after sourcing subq-lock.sh:
subq_lock_acquire 'jenzi-eval:web-react:react-todo:subq_subq-savant-1.4'
export SUBQ_LOCK_DIR
node evals/run.mjs --scenario evals/scenarios/web-react.json \
  --engine opencode --model subq/subq-savant-1.4
```

The wrapper must remain this process's parent (no `exec`) and releases the lock only after the whole child tree is gone; Node never releases it. Node verifies the helper's atomic `info` owner PID against the wrapper, the case-bound app string, and a fresh start time, then rechecks at dispatch. Only `SUBQ_API_KEY` is handed to the OpenCode child, and it is never printed or saved. The app data directory plus the isolated OpenCode data and config roots must be the launcher's exact disposable paths, so a normal profile refuses OpenCode. Model proof comes from the trusted OpenCode SQLite metadata read read-only after the child settles, not from the CLI stream.

For the two new suites, use a headed browser and an interactive terminal with `JENZI_EVAL_HANDSETS=1`. At each phone checkpoint scan the displayed QR in Expo Go, perform the requested action on the named device and type `verified` only after seeing it work. The report ties owner confirmation to the app and revision. Without that confirmation the device check stays **unverified** and the runner exits 2 if there are no failures. The other phone cases check bundles only.

Creation checks observe the actual destination before any reload. The two-turn cases inspect the saved changes after reload and require a second revision in the same app. Repair cases use Fix it, check one scoped write and require the shell to reject replay. The runtime case holds the picker save through the click and checks the selected model in the trace.

The driver decodes the phone QR and fetches each Expo Go manifest and its launch asset. React uses an inline preview, so the driver checks the HTTP response for `workspace.preview`, verifies the current revision and exercises the rendered iframe. Linked apps also serve a web URL that must return HTTP 200.

**Repair is blocked on Jini** when Codex 0.175+ reports ``unknown configuration field `features.skills` `` with user settings off. The runner keeps the normal repair launch policy and classifies only that error as `blocked-on-jini`. Other failures remain failures. When the patch lands, a successful repair must change the source and render the heading.

## Evidence

Tracing is always on. Each run writes `trace.sqlite` via `JENZI_TRACE_SQLITE`, `result.json` and `report.md` in `ADS-memory/.local-artifacts/evals/<run-id>/`. These private files may include chat content. Keep them local. Each case records elapsed time, the actual engine and model from SQLite, checks, approvals and incident IDs. Failures print the trace path and the installed `trace-run.mjs --incident ERR-…` command for each incident. A failed check without a Jenzi incident uses the last trace ID when available. Exit codes are 0 for pass, 1 for failure and 2 for a blocked run, unverified handset or hard watchdog.

## Engine-free verification

These commands are safe without sign-ins. Dry runs read JSON only. The self-test runs the scripted Codex executable in a sandbox and also tests the guidance bridge when `JENZI_AGENT_PLUGINS_DIR` is set, as in CI.

```sh
node evals/lib/chat-check.selftest.mjs
node evals/run.mjs --scenario evals/scenarios/web-react.json --engine codex --dry-run
node evals/run.mjs --scenario evals/scenarios/web-react.json --engine opencode --model subq/subq-savant-1.4 --dry-run
node evals/run.mjs --scenario evals/scenarios/create-and-edit.json --dry-run
node evals/run.mjs --scenario evals/scenarios/repair-faces.json --dry-run
node --test development/ci/suite-plan.test.mjs
```

Add scenarios as JSON with a positive `budget.codex` in seconds per turn, unique case IDs, one to three `turns[].say` prompts and deterministic `checks` including `trace`. Use the shared driver in `lib/chat-check.mjs`. CI explicitly runs the fixture self-test and checks discovery without executing any live scenario.

## Cloudflare Pages release discovery

Only discovery is available for this case. Run `node evals/run.mjs --dry-run --scenario evals/scenarios/ship-web-pages.json` to inspect the release seed and checks. CI verifies discovery and the offline simulator. The live runner refuses this scenario before login or model dispatch until the Jini target verifies project ownership both at creation and at upload.

Once that prerequisite is met, a release requires an isolated owner profile, a disposable Cloudflare project, a token entered only in the Ship form and a human decision on the exact release card. The harness does not approve publication. It checks the scoped tool trace and unchanged source, matches the reviewed request to the app journal and production deployment, then uses a fresh unauthenticated browser to verify the compiled proof and add a note. Discovery and a simulated upload cannot establish live production behavior.
