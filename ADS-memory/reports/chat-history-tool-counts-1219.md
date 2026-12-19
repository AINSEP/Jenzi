# Real-AI tool counts from the live chat history (2026-12-19)
Owner OK 12-19 ("Number 1, sure"). Source: a read-only backup copy of `~/Library/Application Support/Jenzi/workspace/chat-history.sqlite`, table `jenzi_chat_run_frames` (tool_use and tool_result frames). Tool names, counts and error counts only; no chat text was read or kept. Delegated Jini calls (`mcp__jini__execute_*delegated_tool`) are counted by their inner `toolId`.

Totals: 2,821 tool calls in 83 runs (90 runs stored), 87 distinct names.

## Error-heavy Jenzi tools (bug leads)
| Tool | Calls | Errors | Runs |
|---|---|---|---|
| workspace.run_tests | 10 | 10 | 6 |
| mcp__jini__tool_workspace_read_13bc067c (hashed alias) | 7 | 7 | 2 |
| workspace.add_package | 18 | 10 | 7 |
| workspace.phone_qr | 40 | 14 | 9 |
| workspace.check_code | 76 | 19 | 18 |
| workspace.write_files | 134 | 31 | 30 |
| mcp__jini__tool_workspace_write_files_4189b9e7 (hashed alias) | 51 | 13 | 10 |
| jenzi.bridge_read | 7 | 4 | 1 |
| system_read_server_logs | 44 | 8 | 12 |

The errors may be the model's mistakes or the tool's. Each lead needs its error text read (owner OK needed for content) or a reproducing test before it is a bug.

## All tools: name, calls, errors, runs
```
workspace.read                                               560  30  29
Bash                                                         452  24  57
mcp__jini__search_tools                                      189  2   43
mcp__jini__read_tool_result                                  170  4   17
workspace.write_files                                        134  31  30
ainsep.browser_evaluate                                      131  2   1
call_mcp_tool                                                130  6   7
agent_plugin_how_jenzi_works                                 125  0   28
mcp__jini__describe_tool                                     110  5   28
agent_plugin_ui_ux_design                                    110  1   19
Read                                                         104  1   15
read_file                                                    95   1   9
workspace.check_code                                         76   19  18
apps.open                                                    75   0   38
ToolSearch                                                   67   0   34
jenzi.bridge_action                                          65   1   1
mcp__jini__tool_workspace_write_files_4189b9e7               51   13  10
workspace.preview_status                                     48   2   19
system_read_server_logs                                      44   8   12
workspace.phone_qr                                           40   14  9
mcp__jini__check_messages                                    38   3   4
apps.list                                                    34   6   12
design.image.add                                             33   0   3
workspace.build                                              24   1   10
WebFetch                                                     21   0   5
read_tool_result                                             20   0   1
workspace.add_package                                        18   10  7
mcp__ainsep__browser_evaluate                                18   0   1
workspace.refresh_preview                                    17   2   9
workspace.phone_logs                                         16   0   6
agent_plugin_expo_rn                                         15   1   6
Edit                                                         15   0   5
design.image.read                                            14   0   1
apps.create                                                  13   0   8
ainsep.browser_screenshot                                    12   4   1
agent_plugin_react                                           11   1   4
workspace.run_tests                                          10   10  6
workspace.list_packages                                      10   2   5
mcp__ainsep__browser_screenshot                              10   3   1
update_steps                                                 9    0   3
secrets.list                                                 8    0   2
agent_plugin_database                                        8    0   3
Write                                                        8    0   4
mcp__jini__tool_workspace_read_13bc067c                      7    7   2
jenzi.bridge_read                                            7    4   1
edit_file                                                    7    0   2
design.preview.capture                                       7    6   3
design.board.open                                            7    0   4
design.board.list                                            7    0   5
ainsep.browser_snapshot                                      7    0   1
workspace.delete_files                                       6    4   2
trash.list                                                   6    1   2
mcp__jini__tool_workspace_add_package_98dc4504               6    0   2
design.board.create                                          6    0   5
design.board.arrange                                         5    1   3
ainsep.browser_open                                          5    0   1
Agent                                                        5    0   5
shell.page_context                                           4    0   3
mcp__plugin_playwright_playwright__browser_run_code_unsafe   4    2   2
mcp__jini__tool_workspace_check_code_b05aa33c                4    3   2
design.sketch.add                                            4    0   2
agent_plugins.read_skill                                     4    4   1
agent_plugin_github                                          4    0   2
write_file                                                   3    0   3
mcp__jini__tool_apps_create_e6b24429                         3    0   3
mcp__jini__tool_apps_add_face_17fa3824                       3    2   1
apps.add_face                                                3    2   1
agent_plugins.list                                           3    0   1
workspace.backend_status                                     2    0   1
shipping.connections                                         2    0   1
mcp__plugin_playwright_playwright__browser_close             2    0   2
mcp__jini__tool_workspace_run_tests_56fcd887                 2    2   2
ainsep.browser_click                                         2    1   1
agent_plugin_cloudflare_pages                                2    0   1
WebSearch                                                    2    0   2
TaskStop                                                     2    0   2
workspace.board                                              1    1   1
workspace.backend_admin                                      1    1   1
run_workflow                                                 1    1   1
mcp__plugin_playwright_playwright__browser_console_messages  1    0   1
mcp__jini__wait_for                                          1    0   1
mcp__ainsep__browser_open                                    1    0   1
manage_subagents                                             1    0   1
design.board.remove                                          1    0   1
agent_plugin_software_engineering                            1    1   1
Skill                                                        1    0   1
SendMessage                                                  1    0   1
ListAgents                                                   1    0   1
```
