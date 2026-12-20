# Jenzi chat evals

Run **one file at a time on the owner's Mac** from the Jenzi checkout. Every real turn spends credits through a local CLI. `codex` is the default; `opencode` is admitted only for the reviewed web React scenario inside an exact disposable eval profile, with the exact `subq/subq-savant-1.4` model, the coordinator's steward slot and the canonical SubQ wrapper. Never run these scenarios in CI. Keep the usual HOME and CODEX_HOME. Do not copy sign-ins.

## Before running

- Use Node 24, the workspace's pinned pnpm and an installed Jenzi checkout. Install Chromium with `corepack pnpm -C apps/shell exec playwright install chromium` if needed.
- For Codex, check that `codex login status` reports a ChatGPT login. For Claude Code, Jenzi's inventory must report a successful local sign-in. Sign in to Antigravity with `agy` before its run. Its first turn may register Jenzi's MCP tools in the owner's `~/.gemini` configuration. The runner removes API key and token overrides from its process.
- The frozen workspace install supplies the reviewed guides through `@jini-ai/agent-plugins`. CI checks their contents against `@jini-ai/plugin-catalog`.
- Start below a one-minute load of 40. Above 40 the runner refuses to start and pauses between cases. Each case starts a disposable Jenzi profile outside the checkout with its own port range (5820–5829). Leave those ports free.
- Chromium opens headed by default. The optional `--headless` flag keeps the same Mac-only restrictions. The driver chooses the local CLI and model in the chat UI and reads the saved choice back before sending. For Codex it prefers `gpt-6.2-sol`, otherwise the first concrete model. A dropped selection fails the case. There is no provider fallback.
- The creation checks can approve the standard Preview package or Expo download. Phone preview uses the local network. Use a trusted LAN and allow time for a cold SDK install.
- Pocket Notes also requires the pinned dependencies in `examples/linked-task-list` before the turn. It checks the saved Expo UI switch and filters notes in an isolated offline Expo Web view. The iOS and Android checks verify bundles. Handset interaction remains unverified.

## Test App

The real Test App run is **on hold pending owner authorization**. Do not run it locally or in CI. The planning command `node evals/run.mjs --scenario evals/scenarios/test-app.json --dry-run` prints the order without inventory, login, browser or model calls.

The fixed, headed scenario uses one disposable profile and one app. It preflights all three engines and requires the linked starter’s Expo web modules before the first paid turn. Antigravity uses the advertised ID for Gemini 4 Neon (High), Claude uses `claude-sonnet-5-5` with medium effort and Codex prefers `gpt-6.2-sol` with the first concrete model as its fallback. Eight paid turns would cycle through those engines in that order. Each turn checks the saved picker, outgoing selection and successful SQLite engine and model trace. Effort is checked on the saved and submitted selection. There is no engine override.

The first turn creates an empty React app and two Design mockups. The test-only reviewer checks the rendered headings, buttons and colors, then ties the screenshot hashes to the app, board revision and empty source revision. A change before the build invalidates that acknowledgment. It grants no owner permissions. Later checks inspect the working counter and Reset button, compare the stored PNG colors against the same mockup palette, preserve the web face on phone addition, fetch iOS and Android bundles from the decoded LAN QR, and inspect shared imports. A real run can use the existing one-time Expo SDK download card. The phone image comes from Expo web at 390 × 844 in an offline Chromium context. These checks establish neither handset behavior nor pixel-perfect visual equivalence.

The remaining checks inspect Diff, undo and restore source bytes, unpack the web ZIP, and compare the whole source with an in-memory GitHub repository. The isolated fixture sets up a dev-client manifest and an Android package before asking the real Expo dialog to start one fake build. Only generated placeholder secrets and injected fake provider transports are used. There is no remote push, publication or Expo quota use. The last case sends an over-limit folder list and checks the real rejection reason and retry hint in chat before dispatch. The report records steps 0–13 separately.

CI runs `evals/lib/test-app.selftest.mjs` with no paid calls. It exercises plan and review guards, fake backup evidence, and a sandboxed browser path from mockup review through a seeded app’s restore, ZIP, fake providers and failed turn. It does not run the paid rotation, the QR or native bundle checks.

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

The one OpenCode/Savant case is the checked-in one-turn `react-todo` web React case. It is headed, Mac-only, runs exactly one case, and is launched through the coordinator's canonical SubQ wrapper. The wrapper sources Jini's `ADS-memory/shared-lessons/tools/subq-lock.sh`, holds the steward slot, acquires with the case-bound app string, and exports the helper's own `SUBQ_LOCK_DIR`. The coordinator must also set `JENZI_SUBQ_LEASE_DIR` from its configured absolute lease location.

```sh
# Inside the coordinator's wrapper, after sourcing subq-lock.sh:
subq_lock_acquire 'jenzi-eval:web-react:react-todo:subq_subq-savant-1.4'
# JENZI_SUBQ_LEASE_DIR is set by the coordinator’s configuration.
export SUBQ_LOCK_DIR JENZI_SUBQ_LEASE_DIR
node evals/run.mjs --scenario evals/scenarios/web-react.json \
  --engine opencode --model subq/subq-savant-1.4
```

The wrapper must remain this process's parent (no `exec`) and releases the lock only after the whole child tree is gone; Node never releases it. Node compares the resolved lease paths and verifies the helper's atomic `info` owner PID against the wrapper, the case-bound app string, and a fresh start time, then rechecks at dispatch. Only `SUBQ_API_KEY` is handed to the OpenCode child, and it is never printed or saved. The app data directory plus the isolated OpenCode data and config roots must be the launcher's exact disposable paths, so a normal profile refuses OpenCode. Model proof comes from the trusted OpenCode SQLite metadata read read-only after the child settles, not from the CLI stream.

For the two new suites, use a headed browser and an interactive terminal with `JENZI_EVAL_HANDSETS=1`. At each phone checkpoint scan the displayed QR in Expo Go, perform the requested action on the named device and type `verified` only after seeing it work. The report ties owner confirmation to the app and revision. Without that confirmation the device check stays **unverified** and the runner exits 2 if there are no failures. The other phone cases check bundles only.

Creation checks observe the actual destination before any reload. The two-turn cases inspect the saved changes after reload and require a second revision in the same app. Repair cases use Fix it, check one scoped write and require the shell to reject replay. The runtime case holds the picker save through the click and checks the selected model in the trace.

The driver decodes the phone QR and fetches each Expo Go manifest and its launch asset. React uses an inline preview, so the driver checks the HTTP response for `workspace.preview`, verifies the current revision and exercises the rendered iframe. Linked apps also serve a web URL that must return HTTP 200.

**Repair is blocked on Jini** when Codex 0.175+ reports ``unknown configuration field `features.skills` `` with user settings off. The runner keeps the normal repair launch policy and classifies only that error as `blocked-on-jini`. Other failures remain failures. When the patch lands, a successful repair must change the source and render the heading.

## Evidence

Tracing is always on. Each run writes `trace.sqlite` via `JENZI_TRACE_SQLITE`, `result.json` and `report.md` in `ADS-memory/.local-artifacts/evals/<run-id>/`. These private files may include chat content. Keep them local. Each case records elapsed time, the actual engine and model from SQLite, checks, approvals and incident IDs. Failures print the trace path and the installed `trace-run.mjs --incident ERR-…` command for each incident. A failed check without a Jenzi incident uses the last trace ID when available. Exit codes are 0 for pass, 1 for failure and 2 for a blocked run, unverified handset or hard watchdog.

## Engine-free verification

These commands are safe without sign-ins. Dry runs read JSON only. The self-test runs the scripted Codex executable in a sandbox and always checks the guidance bridge.

```sh
node --test evals/lib/subq-lock.selftest.mjs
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

Once that prerequisite is met, use an isolated owner profile and a disposable Cloudflare project. Save the Cloudflare token in Secrets for the selected app. Request publication in chat and review the exact release card yourself. The harness cannot approve publication. It checks the scoped tool trace and unchanged source, matches the reviewed request to the app journal and production deployment, then uses a fresh unauthenticated browser to verify the compiled proof and add a note. Discovery and a simulated upload cannot establish live production behavior.

## Shared-session suites

A suite contains 15–30 ordered multi-turn cases. It starts one disposable Jenzi
profile, one shell and one Chromium process. Each case gets an isolated browser
context in that process. Between cases Jenzi stops outstanding replies, cancels
approval cards, closes preview leases, deletes chats and empties the disposable profile’s apps and Trash.
The runner checks the shell for leftover apps, chats, runs, approvals and
previews before dispatch. A failed reset fails that case, records the leftover
state and tries the reset again before moving on.

Print the plan without starting Jenzi or Chromium:

```sh
node evals/run.mjs --suite evals/suites/one-session.json --headless --dry-run
```

For an authorized live suite, drop `--dry-run`. GitHub Actions runs the
engine-free selftest. Live suites use the owner’s Codex CLI on macOS and are
disabled in CI. Each run writes its usual private per-case evidence plus
`suite-summary.md` with status, time and attempted turns for every case.

Codex Cloud selects Jini's external driver with `JINI_EXTERNAL_DRIVER=1` and
uses headless Chromium. The pinned Jini package currently lacks the adapter and
`jini-driver` CLI, so the runner stops before opening the live session. Dry runs
show the selected runtime and the cases excluded on Linux.
