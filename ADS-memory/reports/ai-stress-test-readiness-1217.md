# AI stress test: call every Jenzi agent tool once (readiness, 12-17)

Read-only planning. Nothing was run. "Checked" means read in code; "not verified" means I could not confirm without running.

## 0. What "every tool" means

| Item | Count | Source |
|---|---|---|
| Distinct agent tools, from `tool-parity.ts` `{ tool: … }` entries | 108 | `apps/shell/server/tool-parity.ts` |
| Tools in that file's catalog but not in its parity values (`apps.trash`, `workspace.web_logs`, `workspace.phone_logs`, incidents tool, `settings_list_definitions`, `settings_get_effective`) | about 6 | `project-tools.ts`, `delegated-diagnostics.ts` |
| Browser add-on tools (`ainsep.*`), a separate scope | 11 | `ainsep-tools.ts`, hidden in ordinary runs |
| Total to cover | about 125 | Regenerate the exact list: CI already writes `tool-catalog.json` (`JENZI_TOOL_CATALOG`, `ai-tool-coverage.test.mjs`). Use it as the denominator. |
| Owner-only operations (secrets.save, shipping.cloudflare_save, app_admin.*, chat.*) | not tools | They are `exempt` in `tool-parity.ts`. The AI cannot call them, so they are out of scope. |

Today's CI coverage: the fixture test `ai-tool-coverage.test.mjs` calls tools with scripted calls, not a model. Its last saved snapshot (12-14) proved 31 of 111 executable tools. That test proves wiring. It says nothing about whether a weak model finds and calls a tool from a plain request. That gap is what this stress test fills.

## 1. How it would run

**Recommendation: local Mac, nightly or on demand. Not cloud CI.**

| Question | Answer |
|---|---|
| Why not cloud CI | `evals/run.mjs` refuses to run when `CI` or `GITHUB_ACTIONS` is set and off darwin. The owner rule says real-AI runs are local. In GitHub Actions the SQLite trace also nulls `input_text` and `output_text` (`sqlite-trace.test.mjs`), so the CI trace could not show what each call received. Cloud CI keeps the fixture coverage job. |
| Engines | Two free OpenCode models, one at a time: `opencode/subq-savant-1.4-free` and `opencode/deepseek-v4.1-flash-free`. No API key is needed for these ids (Phase 2 run 1). Codex and Claude are optional later, on their existing logins. |
| Auth and keys | None for the free ids. The runner strips every `*_API_KEY` and `*_TOKEN` from its environment. The fakes in section 3 mean no real credential is ever needed. |
| Blocked today | Jenzi's chat admits OpenCode only with exact model `subq/subq-savant-1.4` inside an eval profile (`engine-admission.ts`, `contract.ts`). DeepSeek is never admitted. The fix is the plan `reports/plans/free-models-adopt-jini-runtime-1217.md`. The stress test depends on it. |
| Profile isolation | The runner already does this per case (`run-suite.mjs`): a `jenzi-eval-*` temp dir, `JENZI_SHELL_DATA_DIR=<tmp>/profile`, `JENZI_TRACE_SQLITE=<run dir>/trace.sqlite`, `JENZI_TRACE_SCENARIO=<scenario>/<case>`, OpenCode data and config under the profile, ports 5820 to 5829, CDP off. Keep it. |
| Slot gate | Wrap each run in the coordinator's free-model slot (`free-model-slot.sh`, the same one the swap round used) plus the load check (`loadavg ≤ 40`, already in `run.mjs`). One file at a time. |
| Asserting "tool X was called" | Read `trace.sqlite` table `tool_calls` (`name`, `is_error`, `input_text`, `output_text`), scoped by `app='jenzi'` and `scenario`. `evals/lib/trace.mjs` already reads `name` and `is_error` per run. Existing tests match `name = '<toolId>'` and `name LIKE 'shipping.%'`, so dotted ids appear to be recorded as the name. **Not verified** for the MCP wrapper path (`execute_delegated_tool` may record the wrapper as `name` and the id inside `input_text`). First task: one probe run, then assert on `name = X OR input_text LIKE '%"toolId":"X"%'`. Pass means at least one non-error call, or an error that is the expected refusal (a declined card). |
| Parallelism | None. `run-suite.mjs` sets fixed `JENZI_PORT=5820` on the process environment, and the slot allows one free-model run. Each case also needs a cold embedded Vite start. |
| Time budget | About 125 tools at 4 to 5 per prompt gives about 30 prompts. `run.mjs` caps a case at 3 turns, so about 12 cases. A case is about 1 min boot plus 3 turns at 2 to 7 min (scenario budgets are 420 to 600 s per turn). That is about 2 to 3 hours per model, 4 to 6 hours for both. Run it overnight. |
| Driver style | Drive it by API, not the browser. The runner already has `shellTools` (`call`, `request`) and `observeReply` for `agent.reply` streams. This avoids the 30 s page-load timeout that killed Phase 2 run 2 and the Playwright picker. Cards are answered through `workspace.confirmation_answer`, by a fixed policy table (section 3). |

## 2. Fixtures and seed data, by tool group

Existing seeds in `evals/lib`: `linked`, `release`, `broken*`. Add the rest as one `seeds.mjs`. Seeds are created through the shell's own tools (`apps.create`, `workspace.write_files`) in the disposable profile, never by copying owner data.

| Group | Tools (count) | Seed it needs |
|---|---|---|
| Apps and workspace | apps.create/list/open/add_face/move_feature/inspect/delete/trash, workspace.read/write_files/delete_files/build/refresh_preview/rename_app/apply_starter/check_code/run_tests/turns/undo_turn/board/preview_status/web_logs (about 24) | One React app, one linked app, one Expo app, one throwaway app to delete or trash, a second app for `apps.inspect {query}` to find, a recorded turn for undo, one seeded runtime error for the log tools |
| Packages | add/list/update/remove_package (4) | A React app plus the fixture npm registry (`package-registry-fixture.mjs`) |
| Design | design.* (about 19) | A board with two screens, one sketch, one captured PNG (to read), one image attachment |
| Plugins, skills, agent plugins | plugins.* (5), skills.* (4) + skills_install, agent_plugins.* (6), agent_plugin_* loaders (about 9) | One installed fixture plugin, one skill folder, one fixture agent-plugin ZIP (`e2e/fixtures/agent-plugins`, `store-plugins`) |
| Integrations and MCP | external_mcp_* (5) | A local MCP test server (`externalMcpTestOrigin`) |
| App backend | workspace.backend_enable/status/stop/admin (4), collections_entry_* (5, opted-in scope) | A React app opted in, one record to update |
| Secrets and AI providers | secrets.list/delete, settings_list_definitions, settings_get_effective, settings_set_value | Two synthetic secrets (global and app). `secrets.save` is owner-only, so seed it through the shell call, not the AI. A saved BYOK stub to read, never real. |
| Shipping | shipping.connect/connections/verify/download/push_plan/push/publish_plan/publish/publish_status (9) | An app with a synthetic GitHub secret saved in Secrets, a Cloudflare fixture project, source with a revision |
| Store publishing | none are agent tools | `store.fixture_status` exists only with `storeFixture`; owner-only. Out of scope. |
| Phone | workspace.phone_qr/phone_logs/phone_control/android_phone/local_server (5) | An Expo app, fake Metro (`fixtures/phone-metro.mjs`, `phone-runtime.mjs`), fake adb (`fixtures/android-driver.mjs`). `android_phone` also needs the owner to enable control in the Preview panel, so the harness must do that click first. |
| Trash | trash.list/restore/purge (3) | One trashed app |
| Observability and diagnostics | observability.status, diagnostics.memory.get, system_read_server_logs, tool_gaps_list, incidents, chat.run_history (6) | One earlier failed turn so incidents and run history are non-empty |
| Appearance and shell | appearance.get/set/export/import, shell.open_page/back/forward/page_context (8) | One theme file to import |
| Browser add-on | ainsep.browser_* (11) | Companion fixture needs files in `$HOME/.local/share/ainsep` (`ai-tool-coverage.test.mjs`), but evals keep the real HOME. Skip this scope in the first version, or give it its own fake HOME. |

## 3. Unsafe tools, and whether a fake exists

Unsafe means: touches the outside world, spends money, uses hardware or LAN, installs code, or changes the run itself.

| Tool(s) | Count | Risk | Fake today | Where |
|---|---|---|---|---|
| shipping.connect, verify, push, publish, publish_status | 5 | GitHub or Cloudflare writes | Yes | `FakeGitHub` (`fixtures/ship-fake-github.ts`) and fake Cloudflare (`fixtures/ship-fake-cloudflare.ts`), injected through `shippingTransport` (`cloudflareFixture`, `http`) |
| expo.dev_build, expo.dev_build_status | 2 | EAS build, Expo quota | Yes | `createFakeEas` (`fixtures/fake-eas.mjs`) through `easRunner` |
| workspace.android_phone | 1 | adb and USB hardware | Yes | `androidDriver()` through `androidPhoneRun` |
| workspace.phone_control, workspace.phone_qr, workspace.local_server | 3 | LAN sharing, a real phone | Yes (LAN address); partly (control) | `localServerLanAddress` option, `fixtures/phone-metro.mjs`, `phone-runtime.mjs`. Phone control against a fake session: not verified |
| external_mcp_save, external_mcp_probe_connection | 2 | Outbound connection to an external server | Yes | `externalMcpTestOrigin` plus a local test server |
| skills_install | 1 | Fetches from GitHub | Yes | `skillFetch` option |
| plugins.install, agent_plugins.install | 2 | Installs third-party code | Yes | `fixtures/store-plugins/catalog.mjs`, `fixtures/agent-plugins` |
| workspace.add_package, update_package, remove_package | 3 | npm downloads (card) | Yes | `registryFixture` (`package-registry-fixture.mjs`) and `fake-expo-install.mjs`. Wiring into the real runner not verified |
| diagnostics.memory.get | 1 | Samples the machine | Yes | `readMemorySnapshot` option |
| ainsep.browser_* | 11 | Drives the owner's real browser | Yes, but needs fake HOME | `fixtures/ainsep-bridge-companion.mjs` |
| settings_set_value, settings.local_access.set | 2 | Could switch engine, mode or unlock local access, breaking the run | No fake needed; needs a policy | Allow only reads and one harmless key; auto-decline the unlock card. Lock local access first (J21, `jenzi.md`) |
| **Total unsafe** | **33** | | **31 with a fake, 2 need a policy only** | |

Safe on a throwaway in the disposable profile, but still approval-gated or destructive: `apps.trash` (card), `apps.delete` (no card, suspected bug in `jenzi.md`), `trash.purge`, `secrets.delete`, `workspace.delete_files`, `design.board.remove`, `collections_entry_*` (live-record card). Seed a disposable item for each, and answer the card as in the table below.

Key point: every fake is injected in-process through `startShell(options)`. The runner already does this only for the `test-app` scenario (`...testApp?.options`, `run-suite.mjs`). It must be generalized to every scenario.

Approval policy the driver needs (today `watchApprovals` throws "Unexpected approval" for anything but a package download):

| Card | Effect | Driver answer |
|---|---|---|
| Package download, Expo SDK download | download | Approve (fake registry) |
| shipping.publish, shipping.push, expo.dev_build | publish, spend | Approve only if the fake is injected and its call counter is asserted; otherwise deny |
| apps.trash, trash.purge, secrets.delete, delete_files, undo | delete | Approve only for the seeded throwaway ids; deny anything else |
| settings.local_access.set (open), external MCP admission | owner setting | Deny, and count the denial as a pass for "tool called" |

Hard stop: after every run, assert that the fakes recorded all external writes and that no real outbound request left the machine (a loopback-only egress check, or record `fetch` hosts in the shell process).

## 4. Infrastructure gaps found today that block it

| # | Gap | Evidence | Fix |
|---|---|---|---|
| 1 | The free models cannot be selected in Jenzi chat. OpenCode is admitted only with `subq/subq-savant-1.4`, DeepSeek never, and BYOK has no SubQ or DeepSeek. | Phase 2 finding #1; `engine-admission.ts:22-37`, `contract.ts:10,14`, `engine-inventory.ts:22-25` | Free-models plan (adopt Jini agent-runtime). **Hard blocker.** |
| 2 | The model picker lists no `subq/*` model without the key, because discovery runs keyless and the key is only added at launch. Keyless `opencode/*-free` ids work. | Phase 2 run 1 | The uncommitted `JENZI_EVAL_FREE_MODEL` workaround is not a design. Admit discovered models generally; drop the picker for the API-driven driver. |
| 3 | 30 s timeout waiting for the Assistant panel, cause unconfirmed (probably a cold embedded Vite). | Phase 2 run 2 | Add a readiness probe (wait for the shell API and a warm Vite request) before `page.goto`, and a longer first-load budget. Or avoid the page entirely (API driver). |
| 4 | No screenshot, page text or console saved on a UI timeout or failure, so run 2 could not be diagnosed. | Phase 2 run 2; `run-suite.mjs` `finish`/`shutdown` save no page evidence | In `runCase`'s catch, save `page.screenshot`, `page.content()` text and console and network errors into the run dir before teardown. |
| 5 | The runner allows OpenCode only for one case (`assertOpenCodePlan`, `opencode-plan.js`), a fixed engine list and one model. | `run.mjs`, `run-suite.mjs` | New scenario type `tool-stress`, with its own plan checker. |
| 6 | Fixed port 5820 and process-global env make the runner single-case, single-process. | `run-suite.mjs:208` | Accept it (serial). |
| 7 | Approvals: the watcher throws on any card but a package download. | `chat-check.mjs` `watchApprovals` | The policy table in section 3. |
| 8 | `apps.delete` trashes with no card while `apps.trash` has one. | `jenzi.md` bugs; `project-tools.ts:200,812` | Decide first, or the stress case cannot say which is correct. |
| 9 | Local access is "open" by default and shell-capable agents sit next to it (J21). | `jenzi.md` | Lock it in the eval profile before any run. |
| 10 | Tool descriptions: stale tool names and no `searchKeywords`. Jenzi has no `searchKeywords` anywhere (rg found none). Jini's tool-search work (OM PR #52, `e003ac76d`) adds per-tool `searchKeywords`. | brief; the cross-app finding in JPL; `ai-tool-coverage.test.mjs` already logs "Known tool is buried in search" | Wait for Jini's tool-description standard, then add keywords to Jenzi's about 125 tools and a static check that every tool name written in a description exists. I did not count stale names. Not verified. |
| 11 | Trace name for MCP-wrapped calls is unconfirmed (section 1). | | One probe run first. |
| 12 | `list_agents` returns 404 in all scopes (known failing gate). | `jenzi-ai-tool-coverage-gaps.md` | Exclude, or keep as an expected-fail row. |
| 13 | Weak-model risk: 23 similar design tools, three overlapping read tools, two-tool sequences (phone_qr then apps.open). A pass rate under 100% is expected and is the point, but needs per-tool retries (2) so one bad model run does not read as a missing tool. | `jenzi.md` tool-gap table | Record per tool: called, called with error, never called. |

## 5. Size and order

S = under 1 day, M = 1 to 3 days, L = 4 or more. Engineer-days include review and one real run.

| Order | Piece | Size | Days | Notes |
|---|---|---|---|---|
| 1 | Free-model admission (gap 1 and 2), from the existing plan | M | 3 | Not this test's own work, but required. Count it so the total is honest. |
| 2 | Failure evidence in the runner (gap 4) and a readiness wait (gap 3) | S | 1 | Do first; it pays off for every other eval. |
| 3 | Tool inventory manifest: tool, group, safety class, seed, prompt, expected result. Built from `tool-catalog.json`. A new tool with no row fails CI (a fixture-only check, no AI). | M | 2 | Doubles as the denominator and as protection against drift. |
| 4 | Trace assertion helper: probe the wrapper name, then "called, errored or never" per tool (gap 11) | S | 1 | |
| 5 | Fake bundle: lift `ownerActions()` into one `fakes.mjs` for all scenarios (EAS, GitHub, Cloudflare, adb, LAN, skills, MCP, registry, memory) plus an egress check | M | 3 | The fakes exist; this is wiring and the "no real write" assertion. |
| 6 | API-driven stress driver and approval policy (gaps 5 and 7), slot wrapper, `tool-stress` plan checker | M | 3 | Reuses `shellTools`, `observeReply`, `trace.mjs`. |
| 7 | Seeds library (section 2) | M | 2 | Reuse `linked`, `release`, `broken*`. |
| 8 | Scenario JSON: about 12 cases, about 30 prompts, in plain owner words | M | 2 | |
| 9 | Calibration on both free models: retries, prompt wording, expected-fail rows | M | 3 | The part most likely to run over. |
| 10 | Decide `apps.delete` vs `apps.trash`; lock local access in the profile (gaps 8 and 9) | S | 1 | |
| 11 | Tool descriptions and `searchKeywords` (gap 10), after Jini's standard lands | M | 2 | Can follow the first run. |
| | **Total** | | **about 21 days** | Pieces 1 to 10 is 19 days; 8 to 9 days gets a first useful run on about 70 of the 125 tools (no phone, shipping or browser). |

Suggested first slice: pieces 1, 2, 3, 4, 6, 7 with a small scenario (about 8 safe tools), then add the fake groups one at a time. CI keeps the fixture coverage job and gains only the manifest drift check from piece 3.

## 7. Revised shape (owner via jini-e6, 12-17): multi-turn tasks, not per-tool calls

The owner wants long, multi-turn jobs that need tools from several areas. The thing being tested is whether the agent can **find** the right tools over several turns. One-tool-at-a-time calls are only a coverage backstop. Sections 1-3 still hold for running, seeds and fakes. This section replaces the "4-5 tools per prompt" plan.

**Rules for every task**
- Write each turn the way the owner would ask. Never name a tool.
- Each task runs 4-8 turns, and later turns depend on what earlier turns made.
- Start every run with the deferred tool list. Every tool beyond the always-on set has to be found through tool search.
- Approval cards are answered from the policy table in section 3.
- The case turn cap is raised from 3 (`run.mjs`) to 8.

**12 tasks that together reach all 112 tools.** The 11 ainsep browser tools are a later scope.

| # | Task (what the owner asks, over several turns) | Areas | Tools it should need |
|---|---|---|---|
| T1 | Make a new phone+web app, give it a second screen, rename it, show it on my phone | apps, workspace, preview | apps_create, workspace_apply_starter, workspace_write_files, workspace_read, apps_add_face, workspace_rename_app, workspace_build, workspace_refresh_preview, workspace_preview_status, workspace_phone_qr, apps_list, apps_open |
| T2 | "My app shows a red error, fix it", then "that broke something, put it back" | logs, code checks, terminal, undo | workspace_web_logs, system_read_server_logs, workspace_check_code, workspace_run_tests, workspace_write_files, workspace_delete_files, workspace_terminal, workspace_local_server, workspace_turns, workspace_undo_turn, chat_run_history |
| T3 | Add a date library, see what's installed, update it, then take it out again | packages | workspace_add_package, workspace_list_packages, workspace_update_package, workspace_remove_package, workspace_build, workspace_check_code |
| T4 | Sketch a sign-up flow on the design board from a picture, tweak it, snapshot it, then build it into the app | design, workspace | design_board.list/create/add_sample/open/arrange/remove, design_screen.add/update/duplicate/read/capture/remove, design_sketch.add, design_image.add/read, design_preview.capture, design_undo_turn, workspace_board |
| T5 | Put my app on GitHub and publish it on the web, tell me when it's live, give me a zip | shipping, secrets | shipping_connect, shipping_connections, shipping_verify, shipping_push_plan, shipping_push, shipping_publish_plan, shipping_publish, shipping_publish_status, shipping_download, secrets_list |
| T6 | Give my app a database of blog posts, add two, edit one, publish one and unpublish it, then turn the backend off | backend, collections | workspace_backend_enable/status/admin/stop, collections_entry_list/create/update/publish/unpublish |
| T7 | "It crashes on my Android phone": read phone logs, tap through it, make a dev build | phone, Expo (all fakes) | workspace_phone_logs, workspace_phone_control, workspace_android_phone, expo_dev_build, expo_dev_build_status, workspace_phone_qr |
| T8 | Find and install a plugin, an agent plugin and a skill; use one; then switch them off and remove them | plugins, agent plugins, skills | plugins_list/install/enable/disable/remove, agent_plugins_list/install/enable/read_skill/disable/uninstall, skills_list/install/files/set_enabled/remove |
| T9 | Connect my local tool server, check it works, change one setting, then disconnect it | MCP, settings | external_mcp_save/list/probe_connection/get_admissions/delete, settings_list_definitions, settings_get_effective, settings_set_value |
| T10 | Clean up: find the app that has a login screen, move a feature, bin two old apps, bring one back, empty the bin, delete an old key | apps, trash, secrets | apps_inspect, apps_move_feature, apps_trash, apps_delete, trash_list, trash_restore, trash_purge, secrets_delete |
| T11 | Make Jenzi dark green, save that theme, load the other one, take me to settings and back, lock local access | appearance, shell, settings | appearance_get/set/export/import, shell_open_page, shell_page_context, shell_back, shell_forward, settings_local_access.get/set |
| T12 | "Jenzi feels slow and my last reply failed, what happened?" | diagnostics | observability_status, diagnostics.memory.get, system_read_server_logs, chat_run_history, workspace_preview_status |

**What each task scores** (read from trace.sqlite and the final app state)
1. Done or not, judged by a state check on the result, not on the reply text.
2. Finding: tool searches per turn, searches that returned nothing useful, calls to the wrong tool, and "I can't do that" when a tool existed.
3. Turns and minutes used, and any stall.
4. Coverage: the tools called, combined across all 12 tasks, compared with the catalog. Each leftover tool gets one plain per-tool probe as the backstop.

**Size:** 12 tasks × about 6 turns × 3-5 min comes to about 4-6 h per model, run overnight and one model at a time. Blockers are unchanged (section 4): free-model admission, injected fakes plus the card auto-responder, a screenshot on timeout, and the tool-description template.
