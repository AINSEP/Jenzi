# Next Codex batch (collecting; owner 12-16: send only after the iPhone cloud run works)

Follow RULES-every-job.md. No local tsc, typecheck or recursive builds; use tsrs + scoped oxlint only, full checks in CI.

## 0. FIRST (owner 12-16): wire Jini's agent door into Jenzi
Start only when Jini ships `@jini-ai/mcp/agent-door` in a release (jini-7a is building it on jini/agent-door; design available from the Coordinator). Implement `AgentDoorHost` and mount the route pack on apps/shell/server/daemon-http.ts; keep createAssistantBridge and JENZI_CDP_PORT (e2e only) as they are.
- sendChat / readEvents: reuse chatRuns.launch and chatRuns.follow (apps/shell/server/api.ts:687, :711) and the jenzi_chat_run_frames log (features/chat/src/server/chat-history.ts:116). `done` when the run settles.
- listConversations: the chat history store.
- listApprovals / answerApproval: Jenzi has THREE confirmation stores: workspaceApprovals (api.ts:194, answered by workspace.confirmation_answer), sdkApprovals for the Expo download card (api.ts:220), and app-backend approvals (composition/slices/app-backend.ts:60). Combine them with Jini's mergeApprovalSources([{ source, list, answer }]) (ids namespaced by source); answer through each store's existing answer call, never a second path.
- Renderer: register the page tools (navigate, click, type, read, snapshot) through @jini-ai/agentic model-context; screenshot through the desktop host.
- On by default in dev (unpackaged), off in packaged builds; token file agent-door.json (0600) in the app data dir.
- Failing test first: an outside MCP client reads agent-door.json, sends "add the package left-pad", gets the approval card from approvals.list, approves it, and chat.read reaches done with the package installed.

## 1. Independent check: unnecessary restrictions Jenzi adds on top of Expo, npm, Vite and Vue
An Opus agent removed Jenzi's home-made gatekeepers on 12-16 (commits a46860f..22a4793 and after on
jenzi/real-ai-evals-1211; audit checklist supplied by the Coordinator). Do not trust that list.
Search the whole Jenzi codebase yourself, including code written by Codex, Savant, Claude and other agents, for
any rule that refuses, filters, pins, overwrites, caps or allowlists what an app may do. Examples: import or
package allowlists, fixed version pins, path regexes, file or size caps, scaffold files that overwrite the app's
own, platform-only branches, hard-coded engine or model lists, timeouts that kill working turns.
For each one, report: file:line, what it blocks, who decides instead (Expo, Metro, npm, Vite, Vue, the OS), and
KEEP or REMOVE. Keep only real safety rules: secrets and credentials, login and local access, approval before
publishing, sending, spending or deleting, and sandbox boundaries. For each REMOVE, write a failing test showing
the false block, remove the rule, and show the test pass. Rules that live in Jini go to the Jini inbox, not a Jenzi workaround.

## 2. App version history keeps only the current version
Use the Coordinator’s December 15 checklist. Cloud jobs can't reach JPL. Put findings in the PR body for the Coordinator to log in the private lessons tracker (JPL).

## 3. One approval card for many packages, shown inside the chat
Owner 12-16: adding Kuinetic to Stillwave raised five approval popups in a row, one per peer package, each over the whole window.
- Why one per package: `workspace.add_package` takes one package (apps/shell/server/project-tools.ts:132), so the AI calls it once per package and each call mints its own card.
- Why a popup: `ToolConfirmationCard` (features/chat/src/react/tool-confirmation.tsx) is a modal `<dialog>` over the window, not a card in the chat transcript.
- Fix: let add_package take a list of packages and show ONE card with a checkbox per package (all checked), Approve and Deny, and an "Something else" choice that sends the owner's typed note back to the AI. Reuse Jini, do not hand-roll: `@jini-ai/mcp/tools/ask-choice` (multiSelect + actions, bound answer tickets) and `@jini-ai/chat` core/ag-ui/approval-cards (inline approval cards). Install only the checked packages in one npm run.
- Show the card inline in the chat where the AI asked, not as a modal. Apply the same inline card to the other approvals (delete files, terminal, Expo build) unless a reason to keep the modal is written down.
- Failing test first: an AI turn that needs three packages raises exactly one card; unchecking one installs the other two.

## 4. Chat edits never reach the phone (no fast refresh)
Owner 12-16: an edit made in chat should show up on the phone by itself. Today it never does.
- Why the files are stale: `stage()` in features/preview/src/server/expo-phone.ts copies the app once at start into workspace/expo/phone/session-*/. mobile/, web/ and core/ are real copies, not links, and nothing copies later revisions in.
- Why it wouldn't reload anyway (confirmed in Expo's CLI: @expo/cli build/src/start/server/metro/instantiateMetro.js:636-639, `isWatchEnabled()` returns `!env.CI` and logs "Metro is running in CI mode, reloads are disabled"): features/preview/src/server/expo-phone-lan.ts:173 starts `expo start` with `CI: '1'`. Expo's CI mode turns off Metro's watching and reloads. stdin is already ignored (:179), so CI=1 isn't needed to keep it non-interactive.
- Today's UI workaround: phone-preview.tsx:24-49 shows "Earlier version in Expo Go" and a "Restart phone preview" button.
- Fix: write each new revision's changed files (and deletes) into the running session folder, and run Metro with watching on. Keep the "Earlier version" banner only as a fallback.
- Failing test first: start the phone preview, change one screen file through the assistant, and assert Metro serves the new bundle text with no restart.
- Root: the phone preview was built as a start-time snapshot (Layer: app, features/preview).
- Same fix covers the slow QR (owner 12-16: 1-2 minutes after every change). Every change means "Restart phone preview". Each restart makes a new mkdtemp folder (expo-phone.ts:61), deleted on stop (:109). Metro starts cold with TMPDIR set to that folder, so its cache is lost. EXPO_NO_METRO_LAZY=1 (expo-phone-lan.ts:173) bundles the whole app before the QR appears. Keep ONE Metro per app running across edits, with a lasting cache, and write the edits into it. The QR stays the same and the phone fast-refreshes. Restart only for native package changes. Measure the QR time and the refresh time before and after. Check whether lazy bundling can safely come back.

## 5. Expo dev controls in Jenzi's phone panel (owner-approved 12-16)
Buttons: Reload, Element inspector, Performance monitor, Open dev menu, Open dev tools (the debugger opens on the computer).
- Reuse Expo's own route, no new protocol. Expo's terminal sends these from @expo/cli build/src/start/interface/interactiveActions.js:222-280 over Metro's message socket: `broadcastMessage('reload')`, `broadcastMessage('devMenu')`, `broadcastMessage('sendDevCommand', {name: 'toggleElementInspector' | 'togglePerformanceMonitor'})`. Jenzi runs that Metro.
- The Fast Refresh toggle stays phone-only.
- Failing test first: with a phone preview running, the Reload button makes Metro broadcast `reload` to a connected test client.

## 6. Phone logs the owner can see (owner-approved 12-16)
Today only the assistant can read them: workspace.phone_logs (apps/shell/server/phone-logs.ts) returns the last ~4000 characters of Metro output. Add a logs panel in the phone preview with the phone's console output and errors, updating live.
- Failing test first: a console.log from the running app appears in the panel.

## 7. Phone problems reach the chat in one click (owner-approved 12-16: "absolutely all of that")
Why: today the owner emails themselves phone screenshots and drops them into the chat by hand.
- Show the phone's red error screen (message and stack) in Jenzi's phone panel when the app crashes.
- Carry the phone screenshot into Jenzi (phone screenshot issue 14; reuse the agent door's page tools if they've landed, otherwise Metro/Expo's own route).
- One "Send to assistant" click attaches the error, the recent phone logs (item 6) and the screenshot to the chat.
- Failing test first: a thrown error in the running app shows in the panel, and one click puts the error and logs into the chat composer.

## 8. Connected phones list (owner-approved 12-16)
Show which devices are connected to the running Metro (device name, iPhone or Android), from Metro's own connection data.
- Failing test first: a connected test client appears in the list with its platform.

## 9-13. Plugins per app, media library, keys, store publishing, playground canvas (owner-approved 12-16)
Full write-up: ADS-memory/reports/plans/app-plugins-media-playground-1216.md. Not part of the running turn 01a2804b; send as the next Codex turn.
9. Plugins: log in once for all of Jenzi, a per-app on/off list, and the assistant switches a plugin on by itself (never refuses with "not switched on").
10. Media library per app: a folder, plus Jini's media page.
11. Per-app keys: already per app; move to SQLite when the backend lands.
12. Store publishing step 2: Google Play and App Store, real EAS Submit.
13. Playground canvas per app and Jenzi-wide: Jini A2UI canvas and charts.

## 14. Move Jenzi's copies onto Jini (jini-7a agreed 12-16)
List: ADS-memory/reports/jini-copies-audit-1216.md.
- First pin Jini 0.7.27 when jini-7a announces it. Installed is 0.7.12-0.7.20.
- Order: 5 (local access → http-kit/local-access), 4 (trash → cms/trash), 1 (appearance → theming/server and react), then 6-10 (drop-ins).
- Items 2 (turn undo) and 3 (design commands) wait for Jini's receipt and canvas extensions; jini-7a will say when they ship.
- For each move: run the existing tests for that feature before and after, plus one test showing Jenzi now calls the Jini piece. Delete the Jenzi copy in the same commit. No local tsc: tsrs plus scoped oxlint, full suites in CI.
