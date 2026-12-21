# Cross-page scripted AI tasks · M

Plan only. Claude approves or cuts, then Codex builds. The December 8 coverage audit is recorded in the private lessons tracker (JPL). The plan also uses installed Jini 0.7.8 and the suites below (`apps/shell/e2e/`).

## Gap audit

- `show-the-result`: script tool outputs, one post-save landing in the caller, stay-put, Workspace/Design/Diff and linked results. Mostly seeded fixtures or independent turns, no create-to-review flow with an approval boundary.
- `engineering-guidance`: pinned engineering and design skills, malformed/cache cases and effect classification. Classification is not a rendered card or a saved cross-page result. Signed-in probes are excluded.
- `tool-parity` / `dock-parity`: catalog/control and Skills navigation, app-scoped engine/history, scoped rename and a sandbox form. No ordered task through several pages with durable effects and a rendered approval.
- `linked-demo`: Web + Expo pair, shared task/rule behavior and last-good fallback, not a scripted multi-page task. `design-*`: board save/reopen, screenshot recreate/capture, trash/undo, controls/storage/samples, and Design → Workspace linked export. None follows the same app from Dashboard creation through Ship review.
- `shipping` and `secrets` already prove approval locally on their pages. Reuse those contracts. The new coverage is handoff of app, selected revision and owner window between pages, not another single-page approval test.

## Steps and reuse

1. Add only `apps/shell/e2e/cross-page-evals.test.mjs`. Reuse `action-fixture.mjs` `send`, `toolOutput` and `fixtures/claude.mjs` (deterministic CLI shim, real Jini/MCP bridge), plus `shipping.test.mjs` `FakeGitHub` transport and `secrets.test.mjs` card selectors. Seed only owner inputs and control fixtures. No production changes or new engine/approval harness.
2. Use the same caller tab, with a separate observer window. Send one real scripted UI turn per landing, because `api.ts` emits one final navigation per turn, immediately before `end`. Assert exact tool order/inputs from the launch log, `shell.page_context`, app and selection IDs, and rendered route after each turn. Start the next turn only after the prior route/state settles. Assert the observer stays put and sees no approval. No model wording assertions.
3. Use sandboxed fixture discovery, a repo-local scratch root, an explicit port range excluding 5410–5419 and 9420, and loopback-only browser routing. Assert fixture launches only, reject real provider/model calls and use the existing fake for all GitHub I/O. Run only these named cases, one at a time. If a real product bug appears, quote the named repro's actual red failure before any fix and the same test's pass afterward. A green new coverage test is not a bug fix.
- Reuse for Jenzi-only scenarios: Tovu scripts navigation through real page wiring in `apps/admin/src/features/plugins/__tests__/AgentPlugins.unit.test.tsx` (`sendOwnerTurns`, caller bind token, invocation/DOM assertions) and verifies source-control approval in `apps/website/src/assistant/__tests__/tool-approval-policy.test.ts`. `apps/admin/src/features/import-export/hooks/git-backup-dependencies.hooks.ts` wires the existing backup UI. Jini has `@jini-ai/chat` frontend-session bridge, `@jini-ai/agent-runtime/providers/sse-decode` and `@jini-ai/ui/mcp-ui/surfaces` (checked `CAPABILITIES.md` and installed `dist`). No Jenzi journey harness found in those surfaces or Tovu's inspected tests. Keep Jenzi's existing navigation and card wiring.

## Named tasks

- **“Dashboard → Design → Workspace → Ship reviews and pushes only the approved saved revision.”** On Dashboard (`/`), `shell.page_context` → `apps.create` (React) → `apps.open` (Design using returned ID). In Design, `shell.page_context` → `design.board.create` → `design.screen.add` → `apps.open` (selected board/screen). Next turn opens Workspace Code or Preview with `apps.open`.
  In Workspace, `shell.page_context` → `workspace.write_files` (tiny React implementation matching the screen) → `shipping.connect` (existing Ship landing, not unsupported `apps.open` Ship). Verify app-specific preview/source before review. Set up the verified fake connection through the owner path only, never through chat.
  On Ship, `shell.page_context` → `shipping.push_plan` → `shipping.push` using the returned plan ID. Require one caller card bound to app/revision/digest and no provider writes before Allow. Verify one fake commit/ref update, expected bytes and `jenzi-source.json` app/revision/digest. Reload and verify the created app, saved board/screen and exact source revision. No Pages deploy.
- **“Design → Workspace → app Secrets denies then approves deletion in the selected app only.”** Seed two apps with same-named synthetic credentials, plus a global one. From the first app's selected Design screen, `shell.page_context` → `design.screen.read` → `apps.open` (Workspace Code). Then `shell.page_context` → `workspace.read` → `apps.open` (app Secrets). Assert the same app ID at all three landings.
  On app Secrets, `shell.page_context` → `secrets.list` (metadata only) → `secrets.delete` (the selected app's ID from the list). Deny the first caller card and prove all rows survive. Repeat with a fresh card, require no change before Allow, then reload and prove only the selected row is gone. Assert no raw fixture values in tool/card events, sibling/global rows intact, and source revision and Design selection unchanged on readback.

## Risks and questions

- Avoid a deceptive pass from direct tool setup, navigation kicked off by Playwright after the first page, a canned response, or a fake card. Use real browser clicks for Allow/Deny and wait for saved readback. Scope each turn to the current page and check the browser, not just the requested route.
- Owner: keep both journeys, or ship the Dashboard-to-Ship gate first? Is the fake-only approved source push the desired boundary, or should we stop at review and denial?
- Questions for Tovu: is there an existing browser-level scripted multi-turn approval journey beyond the `AgentPlugins` regression and server approval tests? If so, which fixture and test should Jenzi mirror?

## Coordinator review (2026-12-08): APPROVED
- Keep both journeys. The fake-only approved push (existing FakeGitHub) is the boundary; no real GitHub, no Pages.
- Tests only. If a real product bug shows up, stop at the quoted red repro and report it. Don't fix it in this job.
- Ports 5700–5709, heavy.lock, one case at a time.
