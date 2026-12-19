# Bugs: workspace.write_files, the hashed Jini tool aliases, and system_read_server_logs fail in real use (2026-12-19)
Read overnight-common-1218.md first. Banned test moves apply in full. tsrs + scoped oxlint only; tsc, eslint and tests run in CI. Open a DRAFT PR into jenzi/real-ai-evals-1211 and mark it ready when done.
Evidence: ADS-memory/reports/chat-history-tool-counts-1219.md. In the owner's real chats, workspace.write_files failed 31 of 134 calls (30 runs); its hashed alias mcp__jini__tool_workspace_write_files_4189b9e7 failed 13 of 51; mcp__jini__tool_workspace_read_13bc067c failed 7 of 7 and mcp__jini__tool_workspace_run_tests_56fcd887 2 of 2 (a hashed alias that always fails points at the alias path itself); system_read_server_logs failed 8 of 44. A stale-revision refusal that tells the model exactly how to recover is correct, not a bug. The error texts were not read, so find the failures yourself.
For each tool:
1. Write a failing test first that calls the tool the way an AI would, on a fresh Expo app and a fresh React web app made by apps.create. Use the inputExample and the schema in apps/shell/server/project-tools.ts.
2. Do a 5 Whys to a structural Root + Layer (Jini ai-app-template.md §12b). Model misuse counts only if the tool's description or schema invites it, in which case fix the description.
3. Fix the product, put one `Root:` line in the commit, and take the test from red to green in CI.
4. A Jini root goes as a one-line spec in the report, with Jenzi left unchanged.
Report: ADS-memory/reports/tool-failures-3-1219.md (roots, test counts before and after).
