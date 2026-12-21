# Open bugs, 2026-12-16

For current status, use the private lessons tracker (JPL); see CLAUDE.local.md.
ORDER (owner 12-16): build the dev-mode agent door FIRST (items 16-17: any outside agent can chat with the running app, answer cards and drive the desktop window; on by default in dev only). Design asked of jini-7a. Then Codex fixes the rest.

(Owner asked for the full list before the next Codex batch; do not start Codex until the owner says)

Each fix: failing test first, 5 Whys with a Root: line, no local tsc (tsrs + scoped oxlint only; full checks in CI).

## A. Phone apps (Expo Go)
1. Two copies of react-native-worklets/reanimated in one bundle: Stillwave on Android red-screens "[Worklets] Tried to synchronously call a Remote Function". @expo/ui resolves the SDK copy, kuinetic resolves the app's deps/node_modules copy (metro config puts app_modules first, features/preview/src/server/expo-phone.ts:84). Fix: packages Expo Go ships (bundledNativeModules) resolve only from the shared SDK copy; add_package does not install them into app deps.
2. iPhone Expo Go: "UNIQUE constraint failed: updates.scope_key, updates.commit_time". Suspect: every Jenzi phone app has slug "jenzi-expo-app", so Expo Go mixes their update records. Fix: a unique slug per app.
3. Phone scaffold overwrites the app's own app.json/package.json/index.js parts (plugins, permissions, scheme, icons lost), expo-phone.ts:63-73.
4. Stillwave Android: no button responds (suspect a full-screen Expo UI Host, NowPlaying.tsx:17). Recheck after #1.
5. Stillwave Library shows 1 of 4 tracks (Expo UI layout).
6. Both-type (linked) apps stage from the linked-sdk template lockfile and may lack the Expo Go packages.
7. The "Download Expo for Phone?" card says Download when it is updating an older copy.
8. Nothing runs a Jenzi app on a phone before the owner: the cloud phone test (phone-qa.yml) has not passed on iPhone yet.

## B. Approvals and chat
9. Approval cards open as a popup (modal dialog, features/chat/src/react/tool-confirmation.tsx), not inside the chat like Tovu. All approvals move inline.
10. One card per package (add_package takes one). One card with a checkbox per package plus "Something else" (next-batch-1216.md item 3).
11. The chat's running "total time" clock was dropped (Jini ChatPane has no in-progress slot).

## C. Tools Jenzi's assistant is missing
12. Remove, update and list packages (add only today).
13. Screenshot and click through the web preview.
14. Screenshot of the phone screen.
15. Start the phone preview, and restart it with a cleared Metro cache.

## D. Outside agents cannot test Jenzi
16. Jenzi's MCP bridge is per chat run, for its own agents only (apps/shell/server/daemon-http.ts). No outside MCP/A2A way to send a chat message, read the reply or answer a card. Tovu (tovu-61, 12-16) has none either: outside agents drive the real chat UI with Playwright/CDP (development/e2e/journeys/assistant-live.pins.journey.ts, development/scripts/dev-desktop.mjs:75), plain class selectors, a fake model server for fixed replies. An outside-agent chat MCP/A2A would be new Jini work for both apps (owner to decide).
17. Owner decision 12-16: Jenzi starts with the debug port open by default (loopback only), so Claude/Codex can drive it like the e2e tests do (JENZI_CDP_PORT, apps/shell/desktop.mjs:55).

## E. Other
18. App version history keeps only the current version (Stillwave history/manifests has 1 file).
19. Kuinetic's phone animations were never tested on a device, and the package has no short agent guide (llms.txt); agents read dist files instead.
20. Restriction removal (gatekeeper agent): built, CI not passed yet. Each docs push cancels the branch CI (cancel-in-progress), so batch doc commits.

## Agent door design (jini-7a, 12-16; waiting on the owner's go)
@jini-ai/mcp ./agent-door subpath + `jini-mcp door` stdio shim. MCP over streamable HTTP on the app's loopback daemon. Tools: chat.send/read/list, approvals.list/answer (same confirmation port as the card buttons), ui.navigate/click/type/read/snapshot/screenshot (renderer page tools via @jini-ai/agentic model-context, no CDP). Apps implement a port: sendChat, readEvents(runId,cursor), listApprovals, answerApproval. Gating: agentDoor on in dev builds, off in prod (explicit opt-in, locked). Always a per-launch bearer token in a 0600 agent-door.json in the app data dir; every action traced as door:<client>; the host can bar approval kinds. A2A agent card later (~200 lines); the existing jini mailbox covers local Claude/Codex. Size: Jini ~1.8-2.5K lines, ~1 day of Codex in 3 units; each app ~150-250 lines. JENZI_CDP_PORT stays for e2e only.

## 21. (12-16, iPhone cloud run 49889694745) Jenzi's phone preview fails to bundle on the iOS runner
- "Through Jenzi: start Metro" failed after 40s: `The Android bundle did not compile: Unable to resolve module fs from qa-data/expo/sdk-58.1.1/node_modules/expo-build-properties/build/android.js`. expo-build-properties is a build-time config plugin and must never reach the app bundle. Suspect the shared SDK module resolution (8113786) or bundledNativeModules.json listing it. Plain Expo on the same runner bundled fine, and Liquid Glass rendered ("OK: Liquid Glass live (API true)", NativeTabs glass bar).
- Also: the plain-Expo Maestro steps for the glass screens took their screenshots, then timed out (4 min each). That's a flow or timeout problem in phone-qa, not the app.
- Failing test first: stage the probe app through Jenzi and bundle it for iOS and Android; expect no config-plugin module in the bundle.

## 22. The phone dev panel never shows in a browser tab (found 12-16 by live QA)
`PhoneDev` (devices, Reload, inspector, perf monitor, dev menu, console, "send to assistant") renders only when the server returns a `sessionId`. The server returns one only for the desktop window, because `phoneOwner` needs the `x-jenzi-session` header, which only desktop.mjs:226 adds (api.ts:1095-1130). The owner uses Jenzi at http://127.0.0.1:5410 in a browser as well, and saw only the QR code and "Stop phone preview".
Expected: the window that started the phone preview owns the panel, whether that's the desktop app or a local browser tab.
Failing test first: start the phone preview from a browser page and expect the dev controls.

## 23. The assistant asks in plain text instead of showing an approval card for packages (found 12-16)
In Dead Signal's chat, "add date-fns and zustand, ask me first" got a reply asking for approval in plain text. No inline approval card appeared, although 43449f6 and d4e9511 added one card for many packages. The package request tool wasn't called until the user said yes in text.
Expected: the assistant calls the package request tool straight away, and the card is the question.
Likely root (12-16): `ownerApprovalInstruction` (apps/shell/server/agent-guidance.ts:142) says "Ask the owner before you download… wait for explicit approval", and `workspace.add_package` has risk `download` (project-tools.ts:186). So the model obeys the prompt and asks in text, even though the tool's own card is the approval. Fix: tell the model that a tool which shows its own approval card (add_package, update/remove_package, shipping.push/publish) is the question, so it calls the tool directly. Not caused by a Jini copy.
Failing AI-task test first: the user asks for two packages and the run ends with one pending approval card listing both.

## 24. No "clear cache" phone control (owner expected one, 12-16)
The phone panel has Reload, Element inspector, Performance monitor, Open dev menu and Open dev tools. Clearing the cache works only as an assistant restart (8a80f8a). Add a "Restart and clear cache" button next to Reload.

### 22 update (12-16, live)
The same owner-window gate blocks approval cards in a browser tab. The owner clicked Approve on the date-fns and zustand card at 127.0.0.1:5410 and got "Failed: Approve this request in the owner window." (project-tools.ts:711 and local-access.ts:112: only the desktop app's launcher key counts as owner). The assistant was then told the request was "denied" and said so. That's wrong: the owner approved, but from a window that can't approve.
Fixes:
(a) Report "approval must come from the Jenzi desktop window" to the assistant, never "denied".
(b) Owner decision pending: either the browser can't approve (and the card says so before anyone clicks), or the desktop app gives a one-time "open in browser as owner" link.

## 25. App URLs use the raw id instead of a readable name (owner 12-16, small)
Example: /secrets?app=2aab7f79-7b20-41f4-931b-e6fa6f9ec08f. Apps have no URL slug, and app.json stores only the id. Give each app a unique slug made from its name (for example `?app=pass-around`, with `-2` added on a clash) and keep it fixed when the app is renamed. Links with the old id must keep working. Use Jini's slug helper if it has one (check Jini/CAPABILITIES.md) rather than writing a new one. Not the same as bug 2, which is the Expo slug in app.json. Small: batch it with other fixes, no job of its own.

## 26. Undo history misses files the assistant writes with shell commands (live QA 12-16, Pass Around 2aab7f79)
The build turn's Diff lists 32 files and none of the 16 asset files (5 .jpg files and 11 `assets/card-back-N.ts` chunks). turns.jsonl never recorded them, so undoing the build would leave them behind. Related to copies item 2 (Jini's native tool_use receipt capture).

## 27. Images are treated as unable to reach the phone (live QA 12-16)
While building Pass Around, the assistant said "Jenzi only carries text files to the phone". It base64-encoded each JPG into about 62KB `assets/*-N.ts` chunks. Cause not confirmed: either the guidance or tool results tell it this, or phone sync really drops binary files. Expected: an Expo app uses `require('./assets/x.jpg')` and Metro serves the image. Failing test first: an Expo app with a .jpg asset bundles and shows it in the phone preview. Media library (item 9) depends on this.

## 28. An app built from the main chat starts with an empty app chat (UX, live QA 12-16)
The build conversation stays in the main Jenzi chat only. The app's chat says "What do you want to build?". Carry a summary or link of the build conversation into the app's chat.

## 29. Grown apps don't follow the feature-slice layout (owner 12-16, Pass Around 2aab7f79)
What's right: core/, web/src and mobile/src are used, and core/ never imports react-native or react-dom.
What's wrong:
- core/ is flat with about 20 files (game, party, players, round, swipe, questions). The faces have feature folders (picker, players, results, table), but core/ doesn't mirror them.
- React state is spread over core/hooks.ts, useTable.ts, useParty.ts and useNameDraft.ts, plus a second mobile/src/table/useTable.ts. The rule is one hooks.ts per feature.
- The web face is untyped .jsx, while the phone face is .tsx.
- The pictures sit in core/art/ as 11 base64 text chunks (bug 27), not as image files in the faces.
- __tests__ holds only README files.
Why: the how-jenzi-works guide (SKILL.md:25-26) only says "one-feature app: no feature folder". Nothing says to split core/ into feature folders once a second feature arrives, nothing names the per-feature hooks.ts rule, and the web starter itself is JSX (starter.ts:91, 184).
Fix:
- Guide rule: once an app has 2+ features, core/<feature>/ mirrors the face folders, and each feature's state lives in its own hooks.ts.
- TypeScript web starter: main.tsx and App.tsx.
- The code check flags a flat core/ with several features, hook files outside hooks.ts, and .jsx in a TS app.
- Real-AI test: grow a one-feature app with a second feature, and expect core/<feature>/hooks.ts.
**Update: why Orc-BASH wasn't followed** (checked against Pass Around's run frames in chat-history.sqlite):
- Pass Around started phone-only, so its first four runs got the `expo` guides: how-jenzi-works, software-engineering and expo-rn. The React plugin wasn't included. Only the add-web-face run got `react`.
- The `expo` guide set (agent-guidance.ts:54-61) leaves out `react/frontend-react-orcbash` on purpose. That 205-line skill is the only one with concrete Orc-BASH layers and folders. The phone app got just `software-engineering/orc-bash`, 18 lines, which says it is "an optional specialization … not a default folder structure". That contradicts the owner rule.
- The same turn also got `expo-rn/expo-project-structure`, which sets a different layout (src/screens, components, a shared hooks/ folder, tests next to files), and the how-jenzi-works faces rule. That makes three layouts, and none of them is a concrete Orc-BASH one for phones. The model mixed them.
- The web face, added later with the React guide, copied the existing flat layout as .jsx.
Fix (Jini + Jenzi):
- Jini: an Orc-BASH skill for React Native or Expo (or a platform-neutral section in frontend-react-orcbash without the react-dom parts). Also drop the "optional, not a default" wording from software-engineering/orc-bash for apps that choose Orc-BASH.
- Jenzi: give phone apps that skill, and stop giving expo-project-structure's folder layout to faces apps.
**Fix plan (owner 12-16: log it, don't start yet). Orc-BASH is mandatory, never optional:**
1. Jini: one Orc-BASH skill for all apps. Each feature lives once in `core/<feature>/` (logic, api, state, orchestrator, hooks.ts; React hooks are shared by web and phone). Faces hold only screens, routes, navigation, config and platform-only adapters (Expo haptics, browser storage), plus features that exist on only one face. Remove the "optional" wording. Add short web and phone appendices.
2. Jini: expo-project-structure keeps only routes (src/app), screens, navigation and config. It stops prescribing shared components/, hooks/ and utils/ for feature code, and defers to Orc-BASH.
3. Jenzi: the how-jenzi-works guide swaps its "one-feature app needs no feature folder" line for the Orc-BASH layout. Phone apps get the new skill. The web starter becomes TypeScript (main.tsx, App.tsx).
4. Jenzi code check: flags a screen that keeps its own state, core/ importing react-native, react-dom or expo, a feature without hooks.ts, and .jsx files.
5. Real-AI test: build a phone app, add a second feature, add a web face. It passes only if both faces reuse core/ and differ only in their screens.
6. Fix Pass Around through its own app chat once 1-3 land.
7. One-time sweep: check every guide the assistant reads against the owner's rules for other contradictions. List them first and change nothing until the owner sees the list.

## 30. The app assistant obeys the owner's personal Claude rules and skips Jenzi's code check (12-16)
Seen in Dead Signal and Pass Around: "I skipped Jenzi's code check because it runs the regular TypeScript compiler on this Mac, which your rules forbid." The owner's global ~/.claude/CLAUDE.md "no local tsc" rule leaks into the app's Claude Code run. Jenzi's own check (jenzi-check.mjs) is then never run, so apps ship unchecked; Dead Signal has 4 type errors left.
Fix options: run the app's Claude Code without the user-level CLAUDE.md (setting sources limited to project), and/or have Jenzi's code check use tsrs/oxlint, so it doesn't trip the rule.

## 31. The assistant asks permission for free, harmless steps (12-16)
Seen: "may I start the phone preview?" (local, free), and "Cleanup, if you approve: delete 12 duplicate .ts picture files". The owner rule is that cards are only for spend, post, send or delete-user-data; everything else is just done. Likely the same ownerApprovalInstruction wording as bug 23.

## 32. Added packages live outside the app's files (12-16, needs checking)
kuinetic@0.6.0 was installed to workspace/<app>/deps/package.json. Neither files/package.json nor files/mobile/package.json lists it. Check whether "Download web ZIP", GitHub push and EAS builds include deps/. If not, an exported app is missing its dependencies.

## 33. The phone preview keeps running after the panel says it stopped (12-16)
Repro: start Pass Around's phone preview from the browser, then navigate away (the panel says "Closing this panel stops the phone preview"). Reopen the Phone tab: it shows "Start phone preview", as if stopped.
Actual: the Expo server (expo cli start --go --lan --port 5418, cwd workspace/expo/phone/session-*/mobile, a child of Jenzi's Electron) was still running and still advertised on mDNS. The owner's iPhone (192.168.1.214) stayed connected and kept showing "connected to LA MacBook Pro" notifications. I killed it by hand.
Expected: closing the panel or leaving the page really stops the server and drops the phone. Or, if the server is kept on purpose, the panel shows it is running and offers Stop.

## 34. Phone screenshot never works on a real phone; the assistant can't ask for one (12-16)
Repro: Pass Around phone preview, owner's iPhone connected in Expo Go (panel: "iPhone · Platform unknown"). Press "Send to assistant".
Actual: the draft holds only `Phone diagnostics (untrusted app output) {"logs":""}`, with no screenshot and no visible notice. The console says "Waiting for console output…" while the app runs. Platform shows "unknown".
Why: features/preview/src/server/phone-inspector.ts:83 asks the phone's debugger for `Page.captureScreenshot`. React Native's Hermes debugger doesn't support that command (it's a Chrome page command), so the request returns nothing and the capture quietly comes back empty. The tests passed against a fake inspector. Separately, apps/shell/server/tool-parity.ts:168 marks `workspace.phone_control` as owner-only ("Only the owner can operate a connected phone or request a screenshot"), so the assistant can't take one even when it works. The owner wants the assistant to drive and see the phone.
Fix direction: capture inside the app. Expo Go ships react-native-view-shot, so a small Jenzi dev bridge in the preview bundle can capture the root view and post it back, the same channel the Jini phone driver (agent door) uses. On a USB cable, add a fallback: Android `adb exec-out screencap`, iPhone `xcrun devicectl`. Remove the owner-only exemption so the assistant can capture and press Reload etc. Get the platform from the device info, not from a debugger event that Expo Go doesn't send. Test on a real device (cloud iPhone run), not only a fake inspector.

## 35. A chat message can sit on "Sending…" forever, then vanish on reload (12-16)
Repro: Pass Around app chat in a browser tab, right after a finished run and after "Send to assistant" had filled the composer. Clear the composer, type a question, press Enter.
Actual: the message showed with "Sending…" for 3+ minutes. No run was created (no new jenzi_chat_runs row), and no error showed. Reloading the tab dropped the message completely, with no trace in the chat or the database. Reloading also stopped the phone preview ("Closing this panel stops the phone preview"), which disconnected the owner's phone. Sending the same text again after the reload worked at once.
Expected: a send either starts a run within seconds or shows an error with Retry. An unsent message survives a reload. A reload doesn't kill a phone preview the owner is using; see bug 33 for the opposite case.
Evidence: .playwright-mcp/chat-stuck-sending.png.

## 36. Jenzi never hears from the phone: Metro refuses Jenzi's debugger connection (12-16)
Found live: the owner tapped the "Test error" button on their iPhone. The phone showed the red screen with "JENZI_TEST crash from Test error button". Asked in the app chat, the assistant reported honestly that it could see nothing. workspace.phone_logs held only one line, repeated dozens of times: `ERROR Connection from DevTools failed to be established for origin 'undefined' and path '/inspector/debug?device=…&page=4'. Was expecting origin: 'http://192.168.1.252:5418', or origin hostname to be one of: localhost, 127.0.0.1, 0.0.0.0, [::]`.
Why: features/preview/src/server/phone-inspector.ts opens the Metro inspector websocket with no Origin header, so Metro rejects it. That breaks phone console output, runtime errors, the platform field and screenshots all at once ("Waiting for console output…", "Platform unknown"). The rejected attempts retry in a loop, and the flood pushes real lines out of the bounded Metro log. preview_status lists runtime errors for the web face only. On RN 0.77+, red-box errors and console output aren't streamed into Metro's terminal, so phone_logs can't be the fallback either.
Fix: send `Origin: http://127.0.0.1:<metroPort>` on the inspector socket. Back off instead of retry-flooding. Add phone runtime errors to preview_status. Plus the in-app bridge from bug 34. Test: a recorded Metro handshake that rejects a missing Origin. Then live: a throw on the phone shows in the panel, in phone_logs and preview_status, and the assistant reads it.

## 37. Pass Around: the Reverse button doesn't play the card tween backwards (12-17)
The owner reported this on the phone (12-17 00:49): "the reverse button is not working for the tween." It was never logged or fixed; it turned up in the jenzi-dd → jenzi-82 handoff check. Pass Around (2aab7f79-…) uses kuinetic/native for the animation.
Fix: reproduce it in a test first (Reverse after a deal must run the tween back to its start), then fix it through Pass Around's own chat, the way a real user would. Check whether the bug is in the app's code or in kuinetic/native; if it's kuinetic, file it with the kuinetic session.
