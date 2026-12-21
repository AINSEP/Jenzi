# Jenzi tool audit — 2026-12-17

Read-only audit. No repo file edited, no test/eval/opencode/tsc run. Catalog dumped by a read-only node import of `engineToolCatalog` (apps/shell/server/project-tools.ts) for lobby and workspace scopes.

## Summary

| Item | Count |
|---|---|
| Distinct catalog tools (lobby ∪ workspace) | **112** (98 Jenzi-owned, 14 from Jini packages) |
| (a) with a call-like test hit (heuristic) | **100 / 112** (88 only in `apps/shell/e2e` with the scripted fake model, 12 in both e2e and `features/**/__tests__`, 0 unit-only) |
| (a) with any non-blanket mention | 109 / 112; zero mentions anywhere: `observability_status`, `settings_list_definitions`, `settings_get_effective` |
| (a) no call-like hit | 12: skills_remove, observability_status, workspace_list_packages, workspace_update_package, workspace_remove_package, settings_list_definitions, settings_get_effective, collections_entry_list/create/update/publish/unpublish |
| (b) real-model call with a report naming it | **11 / 112** (apps_list, apps_create, workspace_read, workspace_write_files, workspace_apply_starter, workspace_build, workspace_phone_logs, workspace_phone_control, workspace_preview_status, design_preview.capture, apps_open) |
| (b) inferred only (scenario implies it, no trace) | 8 more (not counted) |
| **Never exercised by a real AI (no evidence)** | **101 / 112** (93 if the 8 inferred are credited) |
| (c) with a recorded failure or misuse | **32 / 112** (73 have neither real-AI evidence nor a failure) |
| AINSEP browser tools (`apps/shell/server/ainsep-tools.ts`), separate | live from the companion; test fixture has 11, the real list is ~50 (51 in this session). Only 3 carry search keywords (browser_open, browser_snapshot, browser_screenshot, ainsep-tools.ts:94-98). Fixture ids with no execution test: browser_extract, handoff, open, record, screenshot, upload, list_connected_browsers, select_browser, switch_browser (jenzi-ai-tool-coverage-gaps.md) |
| Jini meta tools, separate | ~10: search_tools, describe_tool, wait_for, list_agents, execute_delegated_tool, execute_readonly_delegated_tool, read_tool_result, tool_gaps_list, start/get/cancel_run. Real use: search_tools, describe_tool, execute_readonly_delegated_tool (12-09); list_agents({}) fails with HTTP 404 in the fake gate |
| Dynamic loaders, separate | agent_plugin_how_jenzi_works, agent_plugin_ui_ux_design (+ installed-skill tools); agent_plugin_expo_rn appears in the pinned-guidance eval |

## How to read the columns

- **unit**: call-like hit in a test file (id with `(`, `tool:`, `name:` or `toolId:`, dots and underscores interchangeable). "e2e(fake)" = `apps/shell/e2e`, a scripted fake model issuing `{toolId,input}`. "unit" = `features/**/__tests__`. The heuristic cannot tell a real call from a catalog or description mention (for example `apps-trash-tool.test.mjs` only checks catalog presence). Blanket tests (ai-tool-coverage, tool-parity, dock-parity, ainsep-tool-catalog) are excluded.
- **real-AI**: EVIDENCE = a report names a real-model call, with date and model. INFERRED = an eval scenario or check implies it, with no trace (not counted). **There is no durable per-tool trace on disk**: the only two `ADS-memory/.local-artifacts/evals/` runs (12-17) both failed before any AI turn (opencode picker lacked the model; locator timeout). Evidence is 1–8 days old and indirect. The 12-11 Codex reruns: 6 web cases PASS, 5 phone cases FAIL at `[data-checked-revision]` (180 s, 0 agent errors); result folders are gone.
- The fake-adapter CI coverage (ai-tool-coverage.test.mjs) is NOT real AI. Its last stored evidence (12-08, 25d23ae) proved 31 of 111 executable ids by fake adapter; later CI reports say 141/141 (still fake).
- **failures**: Jenzi and cross-app issues in JPL, live-qa-1216.md, real-ai-fixes-1211.md. "fake-model UNKNOWN_TOOL" = logged during scripted tests with a dotted/old id, fixed by aliasing; descriptions still teach the dotted form.
- Id spelling: the catalog replaces only the FIRST dot (`design.board.list` → `design_board.list`).
- Not queried: the owner's live `~/Library/Application Support/Jenzi/workspace/chat-history.sqlite` (real tool-call history). It is private live data outside the project; reading it would give true per-tool real-AI counts and needs owner OK.

## Tool table

| id | defined | unit | real-AI | failures | notes |
|---|---|---|---|---|---|
| apps_inspect | apps/shell/server/chat-inspection.ts:10 | 1 e2e(fake), 0 unit | none | none | Confusable I |
| chat_run_history | apps/shell/server/chat-inspection.ts:16 | 1 e2e(fake), 0 unit | none | none | Confusable D; no content |
| apps_move_feature | apps/shell/server/project-tools.ts:92 | 2 e2e(fake), 0 unit | none | Jenzi bug: refuses 35 of 130 Expo imports (home-made allowlist) |  |
| shipping_connect | features/shipping/src/server/operations.ts:15 | 2 e2e(fake), 0 unit | none | none |  |
| shipping_connections | features/shipping/src/server/operations.ts:16 | 1 e2e(fake), 0 unit | none | none |  |
| shipping_verify | features/shipping/src/server/operations.ts:17 | 1 e2e(fake), 0 unit | none | none |  |
| shipping_download | features/shipping/src/server/operations.ts:19 | 5 e2e(fake), 0 unit | none | fake-model UNKNOWN_TOOL (dotted id) |  |
| shipping_publish_plan | features/shipping/src/server/operations.ts:21 | 4 e2e(fake), 0 unit | none | the historical Jenzi backlog (current in JPL) Pages known red (unbuilt) |  |
| shipping_publish | features/shipping/src/server/operations.ts:22 | 1 e2e(fake), 0 unit | none | JPL: no public publish / PR surface (OPEN) |  |
| shipping_publish_status | features/shipping/src/server/operations.ts:24 | 2 e2e(fake), 0 unit | none | none |  |
| shipping_push_plan | features/shipping/src/server/operations.ts:25 | 3 e2e(fake), 1 unit | none | JPL records the missing receipt (fixed); live QA gh bypass |  |
| shipping_push | features/shipping/src/server/operations.ts:27 | 3 e2e(fake), 1 unit | none | JPL records the missing receipt (fixed); live QA: assistant offered gh bypass instead of the card |  |
| design_board.list | features/design/src/server/tools.ts:20 | 3 e2e(fake), 0 unit | none | none |  |
| design_board.create | features/design/src/server/tools.ts:21 | 16 e2e(fake), 2 unit | none | none |  |
| design_board.add_sample | features/design/src/server/tools.ts:22 | 2 e2e(fake), 0 unit | none | none |  |
| design_board.remove | features/design/src/server/tools.ts:23 | 1 e2e(fake), 0 unit | none | none |  |
| design_board.open | features/design/src/server/tools.ts:24 | 13 e2e(fake), 2 unit | none | none | Confusable A: pure read, ignored navigate arg, name promises open |
| design_screen.add | features/design/src/server/tools.ts:26 | 12 e2e(fake), 0 unit | none | none |  |
| design_screen.update | features/design/src/server/tools.ts:27 | 3 e2e(fake), 0 unit | none | none |  |
| design_screen.duplicate | features/design/src/server/tools.ts:28 | 1 e2e(fake), 0 unit | none | none |  |
| design_screen.remove | features/design/src/server/tools.ts:29 | 2 e2e(fake), 0 unit | none | none |  |
| design_screen.read | features/design/src/server/tools.ts:30 | 3 e2e(fake), 0 unit | none | none | Confusable B |
| design_image.read | features/design/src/server/tools.ts:31 | 2 e2e(fake), 0 unit | none | description names nonexistent design.board.open | Confusable B; unexplained boardId |
| design_image.add | features/design/src/server/tools.ts:32 | 2 e2e(fake), 1 unit | none | description names nonexistent design.board.arrange |  |
| design_preview.capture | features/design/src/server/tools.ts:35 | 3 e2e(fake), 1 unit | EVIDENCE 12-16 live QA run ce7106e9, failed twice | live QA drive 3: failed twice (ERR-E172..., ERR-58C4...), assistant fell back to screencapture of owner desktop | Confusable B |
| design_screen.capture | features/design/src/server/tools.ts:39 | 1 e2e(fake), 0 unit | none | none | Confusable B; unexplained boardId |
| design_undo_turn | features/design/src/server/tools.ts:40 | 2 e2e(fake), 0 unit | none | none | Confusable J |
| design_sketch.add | features/design/src/server/tools.ts:41 | 2 e2e(fake), 0 unit | none | none |  |
| design_board.arrange | features/design/src/server/tools.ts:42 | 1 e2e(fake), 0 unit | none | none |  |
| plugins_list | features/plugins/src/tools.ts:28 | 1 e2e(fake), 1 unit | none | none |  |
| plugins_install | features/plugins/src/tools.ts:29 | 2 e2e(fake), 1 unit | none | none |  |
| plugins_enable | features/plugins/src/tools.ts:30 | 2 e2e(fake), 1 unit | none | none |  |
| plugins_disable | features/plugins/src/tools.ts:31 | 1 e2e(fake), 1 unit | none | none |  |
| plugins_remove | features/plugins/src/tools.ts:32 | 1 e2e(fake), 1 unit | none | none |  |
| agent_plugins_list | features/agent-plugins/src/tools.ts:16 | 3 e2e(fake), 0 unit | none | none |  |
| agent_plugins_read_skill | features/agent-plugins/src/tools.ts:18 | 1 e2e(fake), 0 unit | none | fake-model UNKNOWN_TOOL (dotted id), fixed by alias |  |
| agent_plugins_install | features/agent-plugins/src/tools.ts:22 | 2 e2e(fake), 0 unit | none | none |  |
| agent_plugins_enable | features/agent-plugins/src/tools.ts:24 | 2 e2e(fake), 0 unit | none | none |  |
| agent_plugins_disable | features/agent-plugins/src/tools.ts:26 | 2 e2e(fake), 0 unit | none | none |  |
| agent_plugins_uninstall | features/agent-plugins/src/tools.ts:28 | 1 e2e(fake), 0 unit | none | none |  |
| skills_list | features/skills/src/tools.ts:13 | 1 e2e(fake), 0 unit | none | fake-model UNKNOWN_TOOL (dotted id) |  |
| skills_files | features/skills/src/tools.ts:14 | 1 e2e(fake), 0 unit | none | none |  |
| skills_install | features/skills/src/tools.ts:16 (id from Jini @jini-ai/agentic/skills/site/install-tool) | 1 e2e(fake), 0 unit | none | none |  |
| skills_set_enabled | features/skills/src/tools.ts:18 | 1 e2e(fake), 0 unit | none | fake-model UNKNOWN_TOOL (dotted id) |  |
| skills_remove | features/skills/src/tools.ts:20 | mention only (1) | none | none |  |
| settings_local_access.get | apps/shell/server/project-tools.ts:98 | 1 e2e(fake), 0 unit | none | none |  |
| settings_local_access.set | apps/shell/server/project-tools.ts:99 | 3 e2e(fake), 0 unit | none | none recorded (lock-only by AI, unlock by card) |  |
| observability_status | apps/shell/server/project-tools.ts:101 | none | none | none |  |
| apps_list | apps/shell/server/project-tools.ts:102 | 23 e2e(fake), 0 unit | EVIDENCE 12-09 Opus 5.5 via search_tools>describe_tool>execute_readonly (the historical Jenzi backlog (current in JPL)) | none |  |
| apps_open | apps/shell/server/project-tools.ts:103 | 13 e2e(fake), 0 unit | EVIDENCE 12-16 live QA drive 3, moved owner window to another app | live QA drive 3: queued owner window onto another app Phone tab; confusable with design_board.open | Confusable A: both appId and id args |
| shell_page_context | apps/shell/server/project-tools.ts:109 | 5 e2e(fake), 0 unit | none | none |  |
| shell_open_page | apps/shell/server/project-tools.ts:110 | 6 e2e(fake), 0 unit | none | none |  |
| appearance_get | apps/shell/server/project-tools.ts:112 | 4 e2e(fake), 0 unit | none | none |  |
| appearance_set | apps/shell/server/project-tools.ts:113 | 5 e2e(fake), 0 unit | none | none |  |
| appearance_export | apps/shell/server/project-tools.ts:116 | 1 e2e(fake), 0 unit | none | none |  |
| appearance_import | apps/shell/server/project-tools.ts:117 | 2 e2e(fake), 0 unit | none | none |  |
| shell_back | apps/shell/server/project-tools.ts:121 | 1 e2e(fake), 0 unit | none | none |  |
| shell_forward | apps/shell/server/project-tools.ts:122 | 1 e2e(fake), 0 unit | none | none |  |
| apps_delete | apps/shell/server/project-tools.ts:123 | 4 e2e(fake), 0 unit | none | none | Confusable F: effect=write vs apps_trash=delete |
| apps_trash | apps/shell/server/project-tools.ts:125 | 3 e2e(fake), 0 unit | none | none | Confusable F; tests only check catalog presence |
| secrets_list | apps/shell/server/project-tools.ts:127 | 8 e2e(fake), 0 unit | none | none |  |
| secrets_delete | apps/shell/server/project-tools.ts:128 | 4 e2e(fake), 0 unit | none | none |  |
| trash_list | apps/shell/server/project-tools.ts:130 | 4 e2e(fake), 0 unit | none | none | three names for the same id |
| trash_restore | apps/shell/server/project-tools.ts:132 | 3 e2e(fake), 0 unit | none | none | three names for the same id |
| trash_purge | apps/shell/server/project-tools.ts:134 | 1 e2e(fake), 0 unit | none | none | three names for the same id |
| apps_add_face | apps/shell/server/project-tools.ts:136 | 7 e2e(fake), 0 unit | INFERRED 12-16 live QA (faces changed to web+mobile); evals create-and-add-face not in a passing report | none |  |
| apps_create | apps/shell/server/project-tools.ts:138 | 106 e2e(fake), 0 unit | EVIDENCE 12-11 Codex gpt-6.2-sol, trace ad6b4aee, succeeded (JPL workspace-read finding) | JPL workspace-read finding (lobby has no workspace tools after create) |  |
| workspace_rename_app | apps/shell/server/project-tools.ts:139 | 2 e2e(fake), 0 unit | none | none |  |
| workspace_read | apps/shell/server/project-tools.ts:140 | 12 e2e(fake), 1 unit | EVIDENCE 12-11 called, UNKNOWN_TOOL in lobby (JPL workspace-read finding) | JPL workspace-read finding UNKNOWN_TOOL; JPL records the nonexistent entry file (fixed) |  |
| workspace_write_files | apps/shell/server/project-tools.ts:141 | 52 e2e(fake), 0 unit | EVIDENCE 12-11 UNKNOWN_TOOL in lobby; 12-16 used in live QA (binary workaround, bug 27) | JPL workspace-read finding; bug 27 text-only (images base64 into .ts); bug 26 shell writes not in undo; 2,506-char description | description 2,506 chars |
| workspace_local_server | apps/shell/server/project-tools.ts:142 | 2 e2e(fake), 0 unit | none | none |  |
| workspace_terminal | apps/shell/server/project-tools.ts:143 | 3 e2e(fake), 0 unit | none | none |  |
| workspace_turns | apps/shell/server/project-tools.ts:145 | 6 e2e(fake), 0 unit | INFERRED 12-11 passing evals (journey checks) | none |  |
| workspace_undo_turn | apps/shell/server/project-tools.ts:146 | 4 e2e(fake), 0 unit | INFERRED: eval checks only | none | Confusable J |
| workspace_delete_files | apps/shell/server/project-tools.ts:147 | 3 e2e(fake), 0 unit | none | none |  |
| workspace_add_package | apps/shell/server/project-tools.ts:148 | 7 e2e(fake), 0 unit | NOT CALLED 12-16: assistant asked in plain text (bugs 23/31) | bugs 12,23,31,32; JPL linked and Expo dependencies finding (React only, projects.ts:528-534); search_tools ranks it first wrongly |  |
| workspace_list_packages | apps/shell/server/project-tools.ts:151 | mention only (1) | none | bug 12 (missing helpers) |  |
| workspace_update_package | apps/shell/server/project-tools.ts:153 | mention only (2) | none | bug 12 |  |
| workspace_remove_package | apps/shell/server/project-tools.ts:155 | mention only (2) | none | bug 12 |  |
| workspace_apply_starter | apps/shell/server/project-tools.ts:157 | 1 e2e(fake), 0 unit | EVIDENCE 12-11 called, "no catalog entry" in lobby (JPL workspace-read finding) | JPL workspace-read finding "no catalog entry" |  |
| workspace_board | apps/shell/server/project-tools.ts:159 | 4 e2e(fake), 0 unit | none | none | Confusable G |
| workspace_phone_qr | apps/shell/server/project-tools.ts:161 | 7 e2e(fake), 0 unit | INFERRED: phone-expo evals (12-11 FAILED at preview check) | bug 33 (preview keeps running after panel says stopped) | Confusable E |
| workspace_preview_status | apps/shell/server/project-tools.ts:163 | 7 e2e(fake), 0 unit | EVIDENCE 12-16 live QA, web errors only (bug 36) | bug 36 (web errors only) | Confusable D |
| workspace_web_logs | apps/shell/server/project-tools.ts:165 | 1 e2e(fake), 0 unit | INFERRED: repair-faces evals | none | Confusable D |
| workspace_phone_logs | apps/shell/server/project-tools.ts:167 | 2 e2e(fake), 0 unit | EVIDENCE 12-16 live QA, returned only a repeated Metro Origin error (bug 36) | bug 36 (only a repeated Metro Origin error) | Confusable D/E |
| workspace_android_phone | apps/shell/server/project-tools.ts:169 | 1 e2e(fake), 0 unit | none | none | Confusable E; 9 args in one sentence |
| workspace_phone_control | apps/shell/server/project-tools.ts:170 | 2 e2e(fake), 0 unit | EVIDENCE 12-16 live QA, capture empty on Hermes (bug 34) | bug 34 (capture empty on Hermes; owner-only in tool-parity.ts:168) | Confusable E |
| workspace_backend_status | apps/shell/server/project-tools.ts:175 | 2 e2e(fake), 0 unit | none | none |  |
| workspace_backend_enable | apps/shell/server/project-tools.ts:176 | 1 e2e(fake), 0 unit | none | none |  |
| workspace_backend_stop | apps/shell/server/project-tools.ts:177 | 1 e2e(fake), 0 unit | none | none |  |
| workspace_backend_admin | apps/shell/server/project-tools.ts:178 | 1 e2e(fake), 0 unit | none | none |  |
| workspace_build | apps/shell/server/project-tools.ts:182 | 6 e2e(fake), 0 unit | EVIDENCE 12-11 attempted; agent forged a POST after lobby miss (L401) | JPL workspace-read finding lobby; forged-Origin POST (fixed PR #4) | Confusable C |
| workspace_check_code | apps/shell/server/project-tools.ts:183 | 6 e2e(fake), 0 unit | INFERRED: repair evals; 12-16 live QA assistant SKIPPED it (bug 30) | bug 30 (owner global no-tsc rule leaks, assistant skipped); inbox L839-841 | Confusable C |
| workspace_run_tests | apps/shell/server/project-tools.ts:184 | 5 e2e(fake), 0 unit | INFERRED: eval checks only | none | Confusable C |
| workspace_refresh_preview | apps/shell/server/project-tools.ts:185 | 1 e2e(fake), 0 unit | INFERRED: repair-faces evals | none | Confusable C |
| expo_dev_build | apps/shell/server/project-tools.ts:186 | 1 e2e(fake), 0 unit | none | none |  |
| expo_dev_build_status | apps/shell/server/project-tools.ts:187 | 1 e2e(fake), 0 unit | none | none |  |
| settings_list_definitions | features/ai-providers/src/settings.ts:22 (Jini settings catalog) | none | none | none |  |
| settings_get_effective | features/ai-providers/src/settings.ts:22 (Jini settings catalog) | none | none | none |  |
| settings_set_value | features/ai-providers/src/settings.ts:22 (Jini settings catalog) | 2 e2e(fake), 0 unit | none | none |  |
| external_mcp_list | features/integrations/src/tools.ts:18-37 (Jini @jini-ai/mcp/external, descriptions overridden) | 1 e2e(fake), 0 unit | none | fake-model UNKNOWN_TOOL (stale id in docs) |  |
| external_mcp_save | features/integrations/src/tools.ts:18-37 (Jini @jini-ai/mcp/external, descriptions overridden) | 1 e2e(fake), 0 unit | none | inbox L982 plain http on LAN refused |  |
| external_mcp_probe_connection | features/integrations/src/tools.ts:18-37 (Jini @jini-ai/mcp/external, descriptions overridden) | 1 e2e(fake), 0 unit | none | fake-model UNKNOWN_TOOL with dotted/old id; risk=write but read-only |  |
| external_mcp_get_admissions | features/integrations/src/tools.ts:18-37 (Jini @jini-ai/mcp/external, descriptions overridden) | 1 e2e(fake), 0 unit | none | risk=write but read-only description |  |
| external_mcp_delete | features/integrations/src/tools.ts:18-37 (Jini @jini-ai/mcp/external, descriptions overridden) | 1 e2e(fake), 0 unit | none | none | Confusable K: serverId vs id in siblings |
| system_read_server_logs | apps/shell/server/delegated-diagnostics.ts:6-10 (Jini @jini-ai/diagnostics server-logs) | 3 e2e(fake), 0 unit | none | none | Confusable D |
| collections_entry_list | features/app-backend/src/server/tools.ts:10 (Jini @jini-ai/cms/entries) | mention only (1) | none | none |  |
| collections_entry_create | features/app-backend/src/server/tools.ts:10 (Jini @jini-ai/cms/entries) | mention only (1) | none | none |  |
| collections_entry_update | features/app-backend/src/server/tools.ts:10 (Jini @jini-ai/cms/entries) | mention only (1) | none | none |  |
| collections_entry_publish | features/app-backend/src/server/tools.ts:10 (Jini @jini-ai/cms/entries) | mention only (1) | none | none |  |
| collections_entry_unpublish | features/app-backend/src/server/tools.ts:10 (Jini @jini-ai/cms/entries) | mention only (1) | none | none |  |
| diagnostics.memory.get | features/observability/src/server/memory-tool.ts:5 | 2 e2e(fake), 0 unit | none | none |  |
## Never exercised by a real AI (101)

Everything in the table whose real-AI column is `none` or `INFERRED`/`NOT CALLED`. Highest-risk ones: all `shipping_*` (publish, push: only unit/fake), `apps_delete`/`apps_trash`/`trash_*`/`secrets_delete` (destructive), `workspace_backend_*`, `expo_dev_build*`, all `external_mcp_*`, all `collections_entry_*` and `settings_*` (zero or fake-only tests), `design_*` except preview.capture (the test-app eval that uses them is on hold, never run), `plugins_*`/`agent_plugins_*`/`skills_*`, `appearance_*`, `shell_*`, `diagnostics.memory.get`, `observability_status`.

Never called in any test (no call-like hit): skills_remove, observability_status, workspace_list/update/remove_package, settings_list_definitions, settings_get_effective, collections_entry_* (5).

## Confusable pairs and description problems

Reused from the 12-17 stress-test handoff (Jini `stress-test-2026-12-17/jenzi.md`), plus new ones marked NEW. Description score there: 6/10, 0/98 searchKeywords, 122 of 146 properties undescribed, 20 descriptions use stale dotted ids (two name ids that exist in no spelling: `design.board.open` in design_image.read, `design.board.arrange` in design_image.add). No search_tools findability test exists. (the historical Jenzi backlog (current in JPL): description rewrites are paused until Jini ships the shared template.)

- **A (worst)** `apps_open` vs `design_board.open`: design_board.open is a pure read with an ignored `navigate` arg, yet its name promises it opens. Real harm seen 12-16: the assistant used apps_open and moved the owner's window.
- **B** design_screen.capture / design_preview.capture / design_screen.read / design_image.read. NEW: design_image.read and design_screen.capture take a `boardId` nobody explains.
- **C** workspace_build / refresh_preview / check_code / run_tests. NEW real-AI proof: the 12-16 assistant skipped check_code (bug 30).
- **D** workspace_preview_status / web_logs / phone_logs / system_read_server_logs / chat_run_history.
- **E** phone_qr / phone_control / android_phone / phone_logs. android_phone documents 9 args in one sentence.
- **F** apps_delete vs apps_trash. NEW: effects table says write vs delete, with different approval and risk.
- **G** workspace_board vs design_board.*. **H** plugins_* / agent_plugins_* / skills_* / external_mcp_*. **I** apps_inspect vs workspace_read. **J** workspace_undo_turn vs design_undo_turn, and the delete/remove trio.
- **K** external_mcp_delete takes `serverId`; siblings take `id`.
- NEW: external_mcp_probe_connection and external_mcp_get_admissions are risk `write` but read-only by description.
- NEW: trash_list, trash_restore and trash_purge use three names for the same id.
- NEW: apps_open takes both `appId` and `id`.
- NEW: workspace_write_files description is 2,506 chars and text-only (bug 27).
- NEW: the model asks for approval in plain text instead of calling the tool whose card is the approval (add_package, phone preview; bugs 23/31). The description does not say the card IS the approval.
- NEW: `search_tools` ranks `workspace.add_package` first for Linked/Expo dependency requests, though it supports React web only.

## Missing helpers seen in failures

Web-preview screenshot/click; phone screenshot on a real phone (bugs 34/36); binary file add (27/29); rename/move file; revision revert; public publish / PR (open in JPL); iOS cloud build; chat_run_history content; shell output; clear Metro cache (24); lobby scope lacks workspace read/write after apps.create (JPL workspace-read finding).

## Caveats

- Test hits are a text heuristic over 258 test files. Real-AI evidence comes from reports, not traces, so a tool may have real use that no report names; the chat-history.sqlite query would settle this.
- Evals for design/test-app were never run for real (on hold pending owner authorization).

## Real-AI usage from the owner's chat history (12-17, owner approved, read-only)

Source: `~/Library/Application Support/Jenzi/workspace/chat-history.sqlite`, table `jenzi_chat_run_frames`. It holds 90 runs from 12-05 to 12-17. Most turns used Claude; a few used Codex or Antigravity. Only tool ids and counts were taken, no message text. Wrapper calls (`execute_delegated_tool`, `call_mcp_tool`, `mcp__jini__tool_<id>_<hash>`) are counted under the tool they ran.

- **35 of 112 catalog tools have been used by a real AI at least once. 77 never have.** The earlier "11 with evidence" undercounted: it saw only reports, not this history.
- **Tool finding is busy:** 103 `search_tools`, 62 `describe_tool` and 67 `ToolSearch` calls in 90 runs, so about 2.6 lookups per run.
- **Tools that fail most when a real AI calls them** (calls / errors / runs):
  - `workspace_run_tests` 12/12/6: every call failed.
  - `agent_plugins_read_skill` 4/4/1: every call failed.
  - `design_preview.capture` 7/6/3.
  - `workspace_phone_qr` 34/14/9.
  - `apps_add_face` 6/4/1.
  - `workspace_delete_files` 6/4/2.
  - `workspace_add_package` 24/10/7.
  - `workspace_check_code` 80/22/18.
  - `workspace_write_files` 183/43/30.
- **Most used:** `workspace_read` 500, `workspace_write_files` 183, `workspace_check_code` 80, `apps_open` 72, `system_read_server_logs` 44, `workspace_preview_status` 43.
- **Full per-tool table:** `ADS-memory/.local-artifacts/chat-history-tool-counts-1217.tsv` (counts only).

**Never used by a real AI:**
agent_plugins_disable agent_plugins_enable agent_plugins_install agent_plugins_uninstall appearance_export appearance_get appearance_import appearance_set apps_delete apps_inspect apps_move_feature apps_trash chat_run_history collections_entry_create collections_entry_list collections_entry_publish collections_entry_unpublish collections_entry_update design_board.add_sample design_screen.add design_screen.capture design_screen.duplicate design_screen.read design_screen.remove design_screen.update design_undo_turn diagnostics.memory.get expo_dev_build expo_dev_build_status external_mcp_delete external_mcp_get_admissions external_mcp_list external_mcp_probe_connection external_mcp_save observability_status plugins_disable plugins_enable plugins_install plugins_list plugins_remove secrets_delete settings_get_effective settings_list_definitions settings_local_access.get settings_local_access.set settings_set_value shell_back shell_forward shell_open_page shipping_connect shipping_download shipping_publish shipping_publish_plan shipping_publish_status shipping_push shipping_push_plan shipping_verify skills_files skills_install skills_list skills_remove skills_set_enabled trash_purge trash_restore workspace_android_phone workspace_apply_starter workspace_backend_enable workspace_backend_stop workspace_local_server workspace_phone_control workspace_remove_package workspace_rename_app workspace_terminal workspace_turns workspace_undo_turn workspace_update_package workspace_web_logs 
