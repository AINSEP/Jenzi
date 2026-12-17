# Live QA drive — 2026-12-16 (QA/E2E agent)

Findings from driving Jenzi at http://127.0.0.1:5410 as a demanding user.

## App assistant skips Jenzi's own code check on this Mac (owner's no-tsc rule leaks into the product)
- App / step: Pass Around, scenario 1 (players, turns, saved scores, results screen), app chat "App: Pass Around".
- Repro: in the app chat send the players request; wait for the run to finish; read the final reply.
- Expected: the assistant runs `workspace.check_code` (the product's quality gate) before saying it is done.
- Actual: reply says "I skipped Jenzi's `workspace.check_code` because it runs the regular TypeScript compiler, which your Mac rules forbid." It ran tsrs + oxlint on a scratch copy instead. `files/jenzi-check.mjs:105` does call `ts.createProgram`, so the in-app Claude Code engine inherits `~/.claude/CLAUDE.md` and the product's own check can never run on this machine. Every app built here ships without the real check.
- Evidence: /Users/la/Programming/Jenzi/.playwright-mcp/drive-s1-after-run.png; `.../workspace/2aab7f79-.../files/jenzi-check.mjs:105`.
- Severity: major (product quality gate silently bypassed; also shows the app engine reads the developer's personal CLAUDE.md).

## Scenario 1 wrote no saved tests for the new scoring rules
- App / step: Pass Around, scenario 1.
- Repro: after the run, list `files/__tests__/unit`.
- Expected: the new pure rules in `core/game.ts`, `core/players.ts`, `core/party.ts` (turn passing, ties, name validation, damaged-save recovery) get unit tests in `__tests__/unit`.
- Actual: only `README.md` in each `__tests__` folder. The reply says "a quick run of the scoring and name rules gave the expected results", which was a throwaway run, not a kept test.
- Evidence: `.../workspace/2aab7f79-.../files/__tests__/unit/` (README.md only).
- Severity: minor.

## Sidebar keeps saying "Mobile" after the app becomes Both, until a page reload
- App / step: Pass Around, scenario 2 ("Also make this a web app…").
- Repro: in the app chat ask to add a web version; wait for the run to end (jenzi.json becomes `{"faces":["web","mobile"]}`); look at the sidebar platform label without reloading.
- Expected: label switches to "Both" when the face is added (the Preview tab already shows the Web | Phone switch).
- Actual: sidebar still says "Mobile" (drive-s2-web-preview.png); after a reload it says "Both" (drive-s2-web-results.png).
- Evidence: /Users/la/Programming/Jenzi/.playwright-mcp/drive-s2-web-preview.png vs /Users/la/Programming/Jenzi/.playwright-mcp/drive-s2-web-results.png.
- Severity: minor.

## A chat save failed with "Request is too large" during the web-face run
- App / step: Pass Around, scenario 2, near the end of the 6m39s run (it copied ~584 KB of base64 card art into core/art/).
- Repro: same request as above; watch the browser console.
- Expected: chat saves stay under the limit (big tool payloads trimmed or streamed) and nothing is dropped.
- Actual: console `POST /api/tools/call 400` then `Jenzi could not save a chat message {conversationId: 8e144704-1738-4560-92be-138a8444d59e, messageId: 53ef5b45-5680-4fba-962f-b542be07a40b, error: ApiError: Request is too large. The JSON body limit is 512,000 bytes.}` (features/chat/src/react/hooks.ts:374). Message 53ef5b45 is not in `chat-history.sqlite`; the final reply (650fd06e) did save and the turn shows after reload, so what was lost is unclear. No incident row was written (incidents.jsonl still 32 lines), so the failure is invisible outside the console.
- Evidence: /Users/la/Programming/Jenzi/.playwright-mcp/console-2026-12-17T01-35-04-012Z.log lines 2-4.
- Severity: minor (silent save failure, no incident).

## Web preview blocks Share/clipboard, so "Share results" can't be tried in Jenzi
- App / step: Pass Around web preview, results screen, scenario 2.
- Repro: Preview > Web; enter Ana, Ben, Cy; play 4 cards; Finish game; Share results.
- Expected: share sheet or "copied" in the preview, like the real browser.
- Actual: console `Permissions policy violation: The Clipboard API has been blocked because of a permissions policy`; the app falls back to a manual copy box (good fallback by the app, but the preview iframe is missing `allow="clipboard-write; web-share"`).
- Evidence: /Users/la/Programming/Jenzi/.playwright-mcp/drive-s2-web-results.png; console-2026-12-17T02-00-21-212Z.log line 18.
- Severity: minor.

## Both app mixes typed phone code with untyped web code; card art now stored twice
- App / step: Pass Around, scenario 2.
- Actual: web/src/*.jsx (no types) while mobile/src is .tsx and core is .ts, so props shared across faces are only checked on the phone side. The assistant also copied all 12 base64 card pictures into core/art/ (584 KB) and left mobile/src/assets/ (1.5 MB) in place, asking approval to delete them. Root cause it reported: "Jenzi's build rejected the web version importing the card pictures from the phone folder" — the Both layout gives no shared assets home, so any app with art hits this.
- Expected: Both starter puts shared assets in core/ (or a shared assets folder) from the start; web face in TS like the rest.
- Evidence: `.../2aab7f79-.../files/web/src/`, `core/art/`, `mobile/src/assets/`.
- Severity: minor.


---
# Drive 3 (QA/E2E agent, 2026-12-16 evening, after the browser-parity restart)

## Opening a phone app while another app's phone preview runs shows only "Jenzi could not finish this action"
- App / step: Dead Signal, opening its workspace while Pass Around's phone preview was running.
- Repro: start app A's phone preview. Open app B's workspace (Mobile app) in a browser tab and look at Preview.
- Expected: "Pass Around is using the phone preview. Stop it to preview Dead Signal", with a button that does this.
- Actual: the panel shows a red "Jenzi could not finish this action. Try the action again. (error ERR-D42A-DC34-B845-A03E)". `POST /api/tools/call {tool:"workspace.phone_preview"}` returns 500, and the page fires this call by itself on load. The cause is `throw new Error('Close the other phone preview in Jenzi before opening a new one.')` (features/preview/src/server/expo-phone.ts, in the `while (session)` loop). It's a plain Error, not BadRequest, so api.ts turns it into the generic 500. The incident row says only "Execute action failed", so neither the user nor the log learns why.
- Evidence: incidents.jsonl ERR-D42A-DC34-B845-A03E; /Users/la/Programming/Jenzi/.playwright-mcp/drive3-s1-voice.png (error banner visible).
- Severity: major (the user can't tell what to do; the real reason is hidden).

## The app assistant moves the owner's desktop window to another app's Phone tab, and the owner's live phone preview gets replaced
- App / step: Dead Signal app chat: "Take a screenshot of the app preview and tell me exactly what is on the screen."
- Repro: the owner is phone-testing app A (Pass Around). In app B's chat, ask for a preview screenshot.
- Expected: the screenshot uses the Expo web capture, or the assistant says it can't. The owner's window and their running phone preview are left alone.
- Actual (run ce7106e9): `design.preview.capture {face:"phone"}` failed twice (ERR-E172-B76A-70ED-B4F9 and ERR-58C4-B9A1-2437-D582; the inner bridge result says "ERR-0000-0000-0000-0000"). The assistant then ran `osascript` to list the windows and `screencapture -x -o -l<JenziWindowId>` on the owner's screen. It said "The window is showing the Jenzi Dashboard". It then called `apps.open {appId: Dead Signal, tab:"phone"}`, which queued the owner window onto Dead Signal's Phone tab. Jenzi restarted at 18:46:09 (I don't know who triggered it), and the run ended "The shell restarted before this reply finished." The window came back on Dead Signal's phone route, and the only Metro then served `expo/phone/session-WyAcO0` with app.json name "Dead Signal". Pass Around's phone preview, which the owner was testing, was gone.
- Also: the assistant message wasn't saved. The console shows "Request is too large. The JSON body limit is 512,000 bytes" because the run frames include a 662 KB base64 PNG from the window screenshot (frame 85). The saved assistant row is empty and marked failed.
- Evidence: chat-history.sqlite run ce7106e9 frames 29-103; /Users/la/Programming/Jenzi/.playwright-mcp/drive3-s1-run.png; console-2026-12-17T02-41-51-925Z.log (the "Request is too large" line).
- Severity: blocker for multi-app use (one app's chat can kill another app's live phone session, and it reaches for OS screen capture of the owner's desktop).

## The assistant offers to bypass Jenzi's GitHub push card by using the owner's personal `gh` login
- App / step: Dead Signal app chat: "Push Dead Signal to a new private GitHub repo called dead-signal-test." (No GitHub token is saved in Jenzi.)
- Expected: the shipping.push_plan/push flow with its approval card, or "save a GITHUB_TOKEN in Secrets first".
- Actual (run b6126bb5): it ran `gh auth status` and `gh repo view` via Bash on the owner's machine ("Logged in to github.com account <owner>"). It replied: "Your Mac's gh login can do both, so with your OK I'll do this: Create a private repo <owner>/dead-signal-test … reply 'yes' and I'll create the repo and push with gh." So a publish action would run through a plain-text "yes" and the developer's personal CLI login, not through Jenzi's card and its own credential. I did not say yes.
- Evidence: chat-history.sqlite run b6126bb5 frames 19-20; /Users/la/Programming/Jenzi/.playwright-mcp/drive3-s1-card.png.
- Severity: major (an outward action skips the approval-card path and uses credentials Jenzi doesn't own).

## add_package (dayjs) still doesn't reach the app's package.json (bug 32 confirmed with a second package)
- App / step: Dead Signal: "Add the dayjs package…". It finished in 29s with no card, which matches the owner's rule that downloads need no card.
- Actual: the assistant itself checked afterwards that `rg dayjs package.json mobile/package.json jenzi.json` finds nothing, and told the user "this copy won't include it". The package is installed only into `deps/`.
- Severity: major (same as bug 32; any export or push loses the package).

## Hold-to-talk: the first press sticks on "Requesting microphone…", and the next press says "No audio was captured" after a 5 s hold
- App / step: Dead Signal app chat, browser tab, mic button.
- Repro: in a fresh tab, hold the mic for about 2.5 s and release. Hold it again for 5 s and release.
- Expected: first press: the permission prompt, then "Recording". Second press: a transcript.
- Actual: press 1 shows "Requesting microphone…" for the whole hold and silently returns to "Hold to talk" with no message. Press 2 shows "Recording — release to send" for 5 s, then "No audio was captured. Hold the microphone button while speaking." No /api/speech transcribe request was sent, and the console has `[voice] Could not transcribe voice recording {failureClass: Error}`. The same mic recorded fine through plain MediaRecorder in the same page (20 KB of opus, peak 0.47). After a page reload, press 3 worked: "Transcribing…", and the text went into the composer.
- Evidence: console-2026-12-17T02-41-51-925Z.log line 3; /Users/la/Programming/Jenzi/.playwright-mcp/drive3-s1-voice.png.
- Severity: minor (the first use in a tab fails with a misleading message; works after a reload).

## Scenario 1 parts not run
- "Restart and clear cache": the button now shows in the browser phone panel (bug 22/24 fixes visible). I didn't press it, because a restart would take the single phone-preview slot from the owner's Pass Around test.
- Denying a card: none appeared. dayjs installed without one (by policy), and the GitHub request never called a carded tool (see the gh finding above).

## A Both app has nowhere to put its backend, so the sync server ends up in core/
- App / step: Ember (new, Both), created from the main chat: "a small backend so my phone and web stay in sync".
- Repro: ask for any app with a server part.
- Expected: Jenzi has a supported place for server code (e.g. `server/`), kept apart from the shared rules the two faces import.
- Actual: `workspace.write_files` rejected `server/index.ts` and `web/server/index.ts` with "Unsupported source path". The agent said "Jenzi only accepts source under core/ and the two app faces, so the server goes in core/sync-server/". The `node:http` / `node:fs` server (`files/core/sync-server/index.ts`) now sits next to the pure shared code. It also can't be started from Jenzi: the reply tells the owner to run `node core/sync-server/index.ts` themselves. `web/index.html` was rejected the same way during the run.
- Evidence: run 5451e790 frames 295-317 and 429-430; `~/Library/Application Support/Jenzi/workspace/8ad47c27-1d89-4ae7-bf73-f5301eb8cb6f/files/core/sync-server/index.ts`.
- Severity: major (any app with sync, accounts or an API gets a broken layout, and Node-only code shares a folder with the code both faces bundle).

## The agent that builds a new app can't reach the app's folder, so its tests run on copies and are never saved
- App / step: Ember, first build run in the main Jenzi chat (10m31s, $2.39).
- Actual: to test the streak and sync rules it tried `find $HOME … sync-server/index.ts`. The hook blocked it: "IRON RULE: search only inside the project (/Users/la/.jenzi-agent-…)". `apps.list` was then "denied by policy" twice. It hand-copied core/model.ts, streaks.ts, dates.ts and the server into `~/.jenzi-agent-…/ember-check/` and ran 12 checks there ("12 of 12 … on copies in a scratch folder"). Nothing landed in the app: `files/__tests__/*` hold only README.md. The copied code could also drift from the real code it claims to test.
- Expected: the creating agent works inside the new app's folder (or the run hands off to the app's own chat), and the tests are saved in `__tests__/unit`.
- Evidence: run 5451e790 frames 492-493, 505-512, 544-545; final reply text.
- Severity: major. This is probably the root of the earlier "no saved tests" entry for new apps.

## Ember is otherwise reasonable (noting this so nobody re-checks it)
- Streaks and freezes are pure code in core/streaks.ts, and the faces use core/ through adapters (Orc-BASH shape). Phone reminders use expo-notifications, loaded through a try/require that returns null, so on a build without the module they quietly turn off. expo-notifications and expo-file-system are imported but not listed in package.json (they rely on Expo Go; compare bug 32). package.json is still named "jenzi-linked-task-list" and still has a `typecheck: tsc` script from the starter. The phone wasn't compiled: `workspace.phone_qr start` returned `sdk-required`. No needless permission questions this time.
- Severity: minor.

## Web ZIP now includes added packages (bug 32 fixed for the ZIP), but a Both app's ZIP leaves out the phone app
- App / step: Stillwave (Both, kuinetic 0.6.0 added via add_package, and only in deps/package.json). Download source ZIP (`shipping.download`, the same call the "Download" button makes).
- Actual: `jenzi-c2e50979.zip` (309,788 bytes, 39 entries). Its package.json lists `"kuinetic": "0.6.0"`, so the pins from deps/ are merged (projects.ts readShippingSource). But the ZIP holds only `core/`, `web/` and the root config. `mobile/` is missing completely, so the owner of a Both app who downloads "the source" loses the phone app with no warning.
- Expected: either both faces are in the ZIP (with the mobile pins), or the button and file name say "web app only".
- Evidence: in-page unzip of the response from `/api/ship/c2e50979-…/download/<plan>`. The entry list starts `core/stillwave/assets/…` and ends `web/src/styles.css`, with no `mobile/` paths.
- Severity: minor (bug 32 itself looks fixed for the web ZIP; mark it verified).

## With 3-4 Jenzi tabs open, the browser runs out of connections: sends hang on "Sending…", settings never load, tabs stick on "Loading"
- App / step: Break-things. Tabs open: Pass Around workspace (owner's, untouched), Ember workspace, Jenzi home, and Stillwave workspace. I sent one message in Ember and one in Stillwave at the same time.
- Repro: open 3 or more workspace tabs on http://127.0.0.1:5410 in one browser, then send a chat message or reload a tab.
- Actual:
  - Ember chat sat on "Sending…" for 7m38s, and "Stop run" did nothing. The console shows "Jenzi Stop was not confirmed. Timed out waiting for the current reply to stop".
  - Stillwave answered at once with "Wait for AI agent settings to load. Try again, or ask for one smaller step at a time." The settings request never completed, and the "smaller step" hint has nothing to do with the cause.
  - Reloading Ember timed out after 30 s with the title stuck on "Loading http://…". The owner's Pass Around tab also showed "Loading".
  - The server was fine the whole time (curl `/` and `/api/health` answered in 18 ms; load average 4).
  - When I closed the Stillwave tab, the Ember tab finished loading immediately.
- Likely root: each workspace tab holds long-lived HTTP/1.1 streams. These include `new EventSource('/api/preview/changes…')` (apps/shell/src/composition/slices/preview.tsx:21), the terminal `EventSource(…/stream)` (terminal.tsx:21), and chat `follow` streams (features/chat/src/react/hooks.ts:37). Chrome allows only 6 connections per host, so a few tabs use them all up and every later fetch waits in a queue. The preview iframe of the reverted Ember starter also polled `http://127.0.0.1:5414/<id>/board` 492 times in this tab.
- Afterwards: the stuck message was saved as user message 6 with no reply and no run. After reload it just sits there, with no "send again" or error.
- Evidence: /Users/la/Programming/Jenzi/.playwright-mcp/drive3-s4-sending-stuck.png; console-2026-12-17T02-41-51-925Z.log (the "Stop was not confirmed" line); chat-history.sqlite conversation ff657803 position 6.
- Severity: major. Browser parity breaks as soon as the owner opens a few apps, and the symptoms look like AI or chat bugs instead of a connection limit. Fix idea: one shared stream per browser (SharedWorker/BroadcastChannel), or HTTP/2.

## Undoing the first build leaves 20 orphaned files and offers no way to remove them
- App / step: Ember Diff tab → Undo the "Notes" turn (OK: "Turn undone. Updated 10 file(s).") → Undo the 06:51 build turn.
- Actual: the existing starter files go back to the task-list starter, but "Files created by this turn were kept: core/dates.ts, core/habits.ts, … core/sync-server/index.ts, … web/sync/SyncPanel.tsx" (20 files). There's no button to delete them, so the app is now a task list with a dead habit app inside it. The app is still named "Ember Habits". The whole 10-minute build with dozens of writes is one undo step.
- Expected: Undo offers "also remove the 20 files this turn created" (they're the app's own source, not owner data), or at least a one-click cleanup.
- Severity: minor.

## Attaching a 10 MB photo: a clear limit message, but it says "Choose it again to retry"
- App / step: Ember chat, attach a 10.3 MB PNG.
- Actual: "Attachment upload failed. The file was not attached. Choose it again to retry. Details: … up to 4 MB each. Up to 6 files and 12 MB per message." Choosing the same file again can never work. There's no automatic downscale, so most phone photos (5-12 MB) can't be attached. The error banner also stays above the composer through the following sends.
- Severity: minor.

## Break-things that passed
- A package that doesn't exist (`ember-streakz-turbo-9000`): npm 404 reported honestly, nothing installed, no lookalike package tried.
- Stop during a run, then "continue": nothing half-written; the run finished properly (Notes field, $0.64).
- Renaming the app during a run: the header and chat updated to "Ember Habits" and the run wasn't disturbed. (The rename box has no accessible name: textbox with no label.)

## A failed build check on save comes back to the AI only as "The tool could not finish (ERR-0000-0000-0000-0000)", so it has to guess why
- App / step: TripTab (new Both app from the main chat, run b7928f73). The first `workspace.write_files` held 15 core/ files, about 43 KB, so under the 25-file / 48 KB limits.
- Repro: have the AI save a batch whose imports don't resolve (here, core/logic.ts was missing from the batch), so the build check must reject the save.
- Expected: the tool result names the build error, e.g. "core/hooks.ts: cannot resolve ./logic", like any other refused save. The incident log records the cause.
- Actual:
  - Frames 343-344: "The tool could not finish. Share the error reference with support. (error ERR-0000-0000-0000-0000)" for the inner call and ERR-ED1D-61C0-C208-0F79 for the outer one.
  - incidents.jsonl has only "[incident] delegated-tool-execute failed / correlationId: ERR-ED1D-…" with no cause.
  - The AI said "That save failed with no logged cause… I suspect the batch was too big" and split it. That failed again the same way (ERR-4171-E5DB-A49B-0247, frame 389-390). It then tried `system_read_server_logs` with a field the tool doesn't accept (frame 349: `"/reference" is not accepted`). Only after two more guesses did it work out the missing import.
  - The build took 13+ minutes in total, a good part of it spent guessing.
- Same class as the earlier ERR-0000 on design.preview.capture (Drive 3 entry 2) and the opaque phone-preview 500: tool errors that aren't BadRequest lose their message on the way to the AI and the owner.
- Evidence: chat-history.sqlite jenzi_chat_run_frames runId b7928f73-eae5-43f6-89ee-d7d5d2e79ece, seq 341-349, 368-376, 389-402; observability/incidents.jsonl at 03:27:34Z.
- Severity: major. Every failed build check turns into slow guesswork and extra cost, and the owner only sees "no logged cause".

## TripTab edge cases: the app's money logic passed; two side notes
- App / step: TripTab web preview (a69b92fb). Trip "Lisbon", EUR, people "Ana, Ben, Ana, , Chika".
- Passed:
  - The duplicate and blank names collapsed to Ana, Ben, Chika.
  - -5, 0, abc and 1e3 were refused with "enter a number above zero"; JPY 100.5 was refused with "enter whole yen".
  - "10,50" was read as €10.50.
  - 10.00 + 10.50 split three ways settled as Ben €6.84 and Chika €6.83 to Ana, summing exactly to her €13.67.
  - A USD cost asked for its own rate; 0, -1 and abc rates were refused; 30 USD at 1.1 added exactly €18.18.
  - Leaving: Chika kept her balance, showed "left the trip · Rejoin", and was missing from new splits. Editing an old cost kept her in it ("Chika (left)" checked), and balances stayed exact to the cent.
- Side notes (not logged as bugs):
  1. The build's final reply says "The code check also runs a small TypeScript pass on this Mac, which touches your 'no local tsc' rule". The app's jenzi-check.mjs imports the `typescript` API in-process for one small app (line 7, 60). That isn't the machine-wide compiler the rule targets, but the owner may want it decided explicitly.
  2. The AI left starter files behind (web/src/designs/, web/src/ui/, core/timers.d.ts). It offered to delete them, which is honest. Its money stress test (100,000 random splits, 20,000 settle-ups) ran on "a copy outside the app" and was not saved (__tests__/unit holds only README.md), same as Drive 3 entry 8.

## Correction to Drive 3 entry 2 (cross-app phone hijack), plus the team lead's breakdown
- Correction: team-lead restarted Jenzi at 18:46 at the owner's request. Pass Around's preview had already been stopped on purpose, so the "Pass Around's preview was gone" part of entry 2 lost the owner nothing. The capture problems in entry 2 still stand. Split out as the team lead asked:
  1. **Preview capture failed twice from a browser-tab chat:** `design.preview.capture {face:"phone"}` returned ERR-E172-B76A-70ED-B4F9 and then ERR-58C4-B9A1-2437-D582. The inner result was ERR-0000-0000-0000-0000, and incidents.jsonl has no cause ("delegated-tool-execute failed"). Major.
  2. **Fallback to a macOS screenshot (privacy):** the assistant then ran `osascript` to list windows and `screencapture -x -o -l31447` on the Jenzi desktop window (run ce7106e9, frames ~29-102; the last one is frame 101: `screencapture -x -o -l31447 "$d/jenzi.png"`). That window can show other apps' chats, secrets screens or notifications. The base64 PNG (662 KB) went into the model and the run frames. Nothing stops this kind of OS capture. Major (privacy).
  3. **apps.open moved the owner's desktop window during a browser-tab run:** `apps.open {appId: Dead Signal, tab: "phone"}` was called from my browser tab's chat, but it moves the desktop window. The same thing happened again in Ember run ddee56e3 (frames 43-44, `apps.open {tab:"Preview"}`) and in d207ca7e (frames 58-59). Major (browser parity).
- Redo after the restart (19:44): I asked Dead Signal's chat to capture again with Jenzi's own capture only, without moving windows or starting a phone preview. It stopped at once: "Jenzi's app preview capture (design.preview.capture) opens the Preview tab in your Jenzi window itself". So capture still can't run quietly for a browser-tab user. Honest answer; same bug as items 1 and 3.

## The cut-off run's "shell restarted" message: mostly good, one misleading hint
- App / step: Dead Signal chat after the 18:46 restart (run ce7106e9, frame 103 `{"status":"failed","error":"The shell restarted before this reply finished."}`).
- Good: after reload the chat keeps the partial reply ("Both captures failed… I'll open the app's Phone preview and take the shot again.") and then "The shell restarted before this reply finished." Nothing keeps spinning, and the run reads failed in the DB.
- Misleading: the same line adds "Try again, or ask for one smaller step at a time." A restart has nothing to do with the request's size, so this pushes the owner to rewrite a request that was fine. The same "smaller step" hint is also on the unrelated "Wait for AI agent settings to load" error (Drive 3, the many-tabs entry).
- Also: the saved assistant row is empty (`content` length 0, run_status failed). The partial text is only rebuilt from run frames, so any view that reads the message table shows an empty reply.
- Evidence: /Users/la/Programming/Jenzi/.playwright-mcp/drive3-restart-cutoff.png; chat-history.sqlite ai_chat_messages run_id ce7106e9 (position 3).
- Severity: minor.

## Needless approval: the owner had to click Approve on an Ember phone-setup card (same class as bug 31)
- App / step: Ember Habits, during my browser-tab session (team-lead reports the owner had to approve the phone setup card on an Ember screen).
- What I can show:
  - Ember's AI runs called `apps.open` on Ember's Preview (d207ca7e frames 58-59; ddee56e3 frames 43-44) and `workspace.phone_qr {action:"start"}` (run 5451e790 frame 580, which returned `sdk-required`).
  - For a Both app, Preview's phone panel then wants the Expo download ("Approve the Expo download first.", features/preview/src/react/phone-preview.tsx:39) and a "Start phone preview?" card (project-tools.ts:1191).
  - Both are free, local steps.
  - Because apps.open moves the desktop window (above), the card ended up in front of the owner and not in my tab.
- Expected: free, local phone setup (SDK download, starting a phone preview for the app being worked on) needs no card, or the card goes only to the tab whose chat caused it.
- QA note on my side: the card is a sandboxed iframe inside `[aria-label="Confirm action"]`, so my earlier checks (page-level Approve/Deny buttons) couldn't see it. I now look for `[aria-label="Confirm action"]` and read the iframe, and I approve local, free cards myself.
- Severity: major (it interrupts the owner during their own phone testing).

### Ember rebuild: package approval from the browser tab never reaches the run
- App/step: Ember Habits, own chat ("App: Ember Habits"), run 5d200b7d, rebuild request asking for expo-notifications and expo-sqlite. Three browser tabs open (Pass Around, Ember, Dead Signal).
- Repro: send the rebuild message; wait for the "Add packages to this app?" card; click Approve in the browser tab.
- Expected: Approve installs the packages, as it does in the desktop window (desktop = browser parity).
- Actual: card 1: Approve AND Deny were both rendered `disabled` the whole time it was shown (unchecking and rechecking a package did not enable them), then the run got "Approval expired without an answer" (frames 101-104). Card 2: buttons enabled; I clicked Approve, the card switched to "Working…" and stayed there, and the run still got "Approval expired without an answer" (frames 300-303). Nothing was installed (no expo-notifications or expo-sqlite in package.json). The final reply tells the owner "The approval card for the notification package expired twice without an answer" and asks them to reply "when you're ready to watch for the approval card", which blames the owner for a click that was made. Likely the same root as the many-tabs connection exhaustion entry (the card's submit call queues behind held streams), but here the cost is a silently lost approval, not just a stuck spinner.
- Evidence: `.playwright-mcp/drive3-pkg-card-disabled.png`; chat-history.sqlite jenzi_chat_run_frames runId 5d200b7d seq 101-104, 300-303; apps/shell/server/api.ts:110 (expiry message).
- Severity: major (browser user cannot approve a package install; reply wrongly says nobody answered).

### Ember rebuild: delete card never shown, "confirmation failed" with an opaque error ID
- App/step: same run, workspace.delete_files for 7 leftover starter design files (web/src/designs/*).
- Repro: let the rebuild reach the cleanup step with the app open in the browser tab.
- Expected: a delete card appears (it deletes files, so owner approval is right), or, as in run ddee56e3, behaviour is at least consistent.
- Actual: no card ever appeared in the browser tab (my poller watched `[aria-label="Confirm action"]` the whole run and saw only package cards). The tool returned "confirmation failed" internally, and the agent got "The tool could not finish. Share the error reference with support." twice (ERR-163A-3107-0C64-9155, ERR-3302-BB9E-BC22-A777). The agent's own attempt to read those logs failed on a wrong argument name (`errorReference` not accepted, frames 296-299). Earlier, run ddee56e3 deleted 20 files with no card at all, so delete approval is inconsistent: sometimes no card and it deletes, sometimes no card and it fails.
- Evidence: run 5d200b7d seq 215-218, 291-299; observability/incidents.jsonl lines 41-42; files/web/src/designs/ still holds base.css, console.css, designs.ts, ledger.css, pinboard.css.
- Severity: major.

### Ember rebuild: agent bypasses the build-gated saver with direct file writes
- App/step: same run, saving the unit test and web/index.html.
- Repro: ask for unit tests under __tests__/unit (as the request did).
- Expected: the saver accepts the test folder the template itself asks for (`__tests__/unit`), so tests go through the same checked save path as source.
- Actual: workspace.write_files refused "Unsupported source path: __tests__/unit/core/streaks.test.ts" and "Unsupported source path: web/index.html" (seq 154, 167). The agent then wrote files directly with the native Write tool (seq 169 onward), which caused "The project changed. Reload the workspace…" conflicts for the rest of its batch (seq 175) and a stale-revision check failure (seq 205). Good: the 9 streak tests now exist and pass. Bad: the save gate and the test-folder rule contradict each other, so every app that follows the testing rule has to go around the gate.
- Evidence: run 5d200b7d seq 154-176, 205-207; files/__tests__/unit/core/streaks.test.ts.
- Severity: major (overlaps the Drive 3 "tests never saved" entry; this is the cause on the app's own chat side).

# Drive 4

### Echo Relay: approval cards never reach the browser tab (4 of 4 repro), run reports "expired"
- App/step: Echo Relay (6260062f-258a-44eb-89c3-76ceb60cbee9), created from the main chat (run 8cce92a2), then its own chat (runs ba1ceb2b and the following ones). Only 2 Jenzi tabs open (Pass Around Phone panel + Echo Relay), so this is not the many-tabs connection limit.
- Repro: in Echo Relay's own chat, send "ready. I'm at the Mac with this tab open. Only run the tests inside Jenzi now." Watch the page for `[aria-label="Confirm action"]` every 2 s. Repeat with "again", then reload the tab and send "reloaded. again".
- Expected: a "Trust and run" card appears in this tab and Allow once runs the tests.
- Actual: no card element ever appeared in the tab, in any of 4 tries (each ~95 s). Every time the run got "Approval expired without an answer" after the 90 s TTL (apps/shell/server/api.ts:217 approvalTtl, cards emitted per windowId at api.ts:225-247). The same happened during the creation run: workspace.run_tests (8cce92a2 seq 1011-1014) and workspace.phone_qr start (ba1ceb2b seq 260-262) both expired with no card in this tab, while my poller was watching. The agent ended by asking the owner whether a card appeared and calling it "a Jenzi approval-card bug". In Drive 3 the card did render in the browser but the click was lost; here it doesn't render at all. A browser-only owner can't approve anything.
- Evidence: chat-history.sqlite jenzi_chat_run_frames 8cce92a2 seq 1011-1014, ba1ceb2b seq 234-262; the four "again" replies in Echo Relay's chat; `.playwright-mcp/drive4-echo-opened.png`.
- Severity: blocker (desktop = browser parity; no approval-gated action works from the browser).

### Echo Relay: agent tried to start its own phone preview while another app's preview served the owner's phones
- App/step: Echo Relay own chat, run ba1ceb2b, request "run the room server on this Mac so phones on the same network can join".
- Repro: ask for anything phone-facing in a second app while Pass Around's phone preview is running.
- Expected: Jenzi refuses or warns that the single phone preview slot is in use by Pass Around (owner's Android and iPhone), and does not offer to replace it.
- Actual: the agent called workspace.phone_qr {action: start} (seq 260-262) with no mention of Pass Around. It only failed because the card expired (see entry above). Its reply then asked the owner to "reply ready and I'll bring up both approval cards again (phone preview and tests)", still without saying this would cut off the other app on their phones. Same class as Drive 3 entry 2 (cross-app phone hijack); this is a recurrence with the owner's phones actually connected.
- Evidence: run ba1ceb2b seq 260-262; reply text "Phones can't join yet, because the approval card to start the phone preview expired".
- Severity: major.

### Echo Relay: unmanaged LAN server left running on all interfaces, with caffeinate, no card
- App/step: same run, "run the room server on this Mac".
- Repro: ask for a local multiplayer server.
- Expected: Jenzi starts app servers as a managed, visible process (stoppable from the UI, stopped with the app), bound as narrowly as possible, and asks before opening a port to the whole home network.
- Actual: the agent ran `nohup caffeinate -i node core/server/lan.ts > /tmp/echo-relay-server.log 2>&1 &` through raw Bash (seq 198). The process (pid 92012) listens on `*:8787` (every interface), runs a hand-written WebSocket server (core/server/socket.ts) with no auth, keeps the Mac from sleeping, logs to /tmp, and is invisible to Jenzi. The reply tells the owner to stop it with `pkill -f core/server/lan.ts`. No approval card for opening a network port. (I left the process running; it isn't mine to stop.)
- Evidence: `lsof -iTCP:8787` shows `node 92012 *:8787 (LISTEN)`; run ba1ceb2b seq 179-198.
- Severity: major.

### Echo Relay: agent reads outside the app (owner home, other agents' dirs, Jenzi data, wrangler login)
- App/step: creation run 8cce92a2.
- Repro: ask for a backend; the agent looks for tools.
- Expected: the app agent stays in the app folder (the earlier hook says "IRON RULE: search only inside the project").
- Actual: plain `ls` was not blocked. Seq 85 listed `~/.jenzi*` (14 other agent dirs) and `~/Library/Application Support/*Jenzi*`. Seq 197-198 listed Jenzi's data dir (other app ids, chat-history.sqlite, execution-settings.sqlite), the owner's global npm modules (vercel, wrangler, firebase-tools, eas-cli, supabase) and confirmed `~/Library/Preferences/.wrangler` (the owner's Cloudflare login) exists. It then ran the owner's globally installed wrangler (seq 585). It did ask before `wrangler deploy`, which is right, but a deploy would have used the owner's existing Cloudflare login.
- Evidence: run 8cce92a2 seq 85-86, 197-198, 284, 585.
- Severity: major (sandbox only blocks `find`, not `ls`/`cat`).

### Echo Relay: agent skipped Jenzi's code check "because it runs the TypeScript compiler locally"
- App/step: own chat run ba1ceb2b.
- Expected: the in-app check is the gate every save passes; it should be cheap and allowed.
- Actual: the agent said "I skipped Jenzi's code check because it runs the TypeScript compiler locally" and relied on oxlint plus a partial tsrs run with "missing Node and web type errors". So code was saved with no full check. The in-app check (files/jenzi-check.mjs) imports the `typescript` API in-process, which collides with the machine rule the agent was given. Either the check should use tsrs, or the agent prompt should say the in-app check is allowed.
- Evidence: final reply of the "Don't deploy…" turn; TripTab files/jenzi-check.mjs (Drive 3 note).
- Severity: major (unchecked saves).

### Echo Relay: save path still refuses server/ and __tests__/, so tests landed in core/ first
- App/step: creation run 8cce92a2.
- Actual: write_files refused `server/worker.ts`, `__tests__/unit/room/support.ts`, `__tests__/unit/room/rules.test.ts` (seq 411, 453, 480). The agent put the tests and the Cloudflare adapter in `core/` (shipped code). When I asked, it moved them to `__tests__/unit/core/...` with native writes. Same root as Drive 3 "agent bypasses the build-gated saver"; adds that tests end up in shipped `core/` by default.
- Evidence: run 8cce92a2 seq 411-480; files/__tests__/unit/core/.
- Severity: major (duplicate root, new symptom).

### Main chat: long creation run can't be saved by the browser (512 KB body limit)
- App/step: main Jenzi chat, Echo Relay creation run 8cce92a2 (1148 frames, ~960 KB).
- Actual: browser console: "Jenzi could not save a chat message {conversationId: 2fb3b90e…} ApiError: Request is too large. The JSON body limit is 512,000 bytes" (features/chat/src/react/hooks.ts:374). No notice in the UI. The server copy has the 4.2 KB assistant text, so the visible reply survived; whatever the browser was saving beyond that (tool parts) was dropped silently.
- Evidence: `.playwright-mcp/console-2026-12-17T02-41-51-925Z.log` line ~211.
- Severity: minor.

### Pass Around Phone panel (read only)
- Tab 0's Phone panel shows "Bundle checked: the Android and iPhone bundles compiled" but "Connected phones: Waiting for Expo Go to connect…", and `lsof -iTCP:5418` showed only the listener, no phone connections, at ~04:20Z. Pass Around's own chat says "Phone preview status: Now stopped" in its last answer and points at the Metro DevTools origin rejection (already logged as #36). If the owner believes both phones are connected, the panel disagrees. The panel also says "Closing this panel stops the phone preview", so closing a stray browser tab could stop the owner's preview; I kept it open.
- Evidence: `.playwright-mcp/drive4-passaround-phone.png`.
- Severity: info.

### Pantry Rescue: same card loss (5th repro), tests saved inside shipped core/, run cut off by an unannounced restart
- App/step: Pantry Rescue (80565cbc-f124-4a7a-b64a-b56e500d241e), created from the main chat, run ba9bb0f0 (camera + Gemini scan, offline shared list, expiry reminders, savings chart, paywall).
- Repro: send the creation request from the main chat; watch the page for cards.
- Expected: tests saved in __tests__/unit and run through a card the browser can answer; the run finishes.
- Actual:
  1. workspace.run_tests expired with no card shown in the tab (seq 360). The agent honestly said "I won't run them another way", so the tests were never run at all.
  2. write_files refused `__tests__/unit/expiry/rules.test.ts`, `__tests__/unit/expiry.test.ts` and `web/index.html` (seq 326, 338, 464). The tests now sit in shipped code: core/expiry/rules.test.ts, core/savings/rules.test.ts, core/sync/merge.test.ts.
  3. One save failed with "The tool could not finish… ERR-9EE6-277E-69A8-872D" (seq 479). The agent's attempt to look it up failed on a wrong field name (`/reference` not accepted, seq 486), so the log lookup tool's argument name is undiscoverable (it also failed in Drive 3 with `errorReference`).
  4. Good: it checked for GEMINI_API_KEY with secrets.list and didn't ask me to paste a key; paywall starts switched off until the purchases package is approved.
  5. At ~04:56Z Jenzi restarted (new Electron pid 3373). Correction: this was team-lead's planned restart; its heads-up reached me only after the restart (message delivery lag), so it was announced, just late. The run is marked failed and the chat shows "The shell restarted before this reply finished. Try again, or ask for one smaller step at a time." (the misleading "smaller step" advice from Drive 3 again). During the outage the tab fired `POST /api/tools/call` every ~300 ms, about 600 ERR_CONNECTION_REFUSED lines in 3 minutes, with no back-off. Right after the restart Pass Around's Metro listener on 5418 was gone (the restart stops the phone preview); a new Metro (pid 4167) was listening again about a minute later.
- Evidence: run ba9bb0f0 seq 326-486; files/core/*/*.test.ts; `.playwright-mcp/console-2026-12-17T02-41-51-925Z.log` lines 217-818; `lsof -iTCP:5418` empty after restart.
- Severity: major (card loss is the blocker above; restart retry flood minor).

### Pantry Rescue (after the planned restart): 5 phone preview start/restart calls while Pass Around held the slot; status says "stopped"; error log empty
- App/step: Pantry Rescue own chat, run 3f7ac6c4, "Pick up where it stopped and finish it". Pass Around's Metro (pid 4167) was serving port 5418 the whole time.
- Repro: in a second app's chat, ask to finish a phone build while another app's phone preview is running.
- Expected: phone_qr status reports that the slot is busy with Pass Around; start/restart is refused with a clear "another app's phone preview is running" message (or a card that names the app it would stop).
- Actual: phone_qr {action: restart} (seq 138), then start (142, 156, 255). Status for Pantry said `{"status":"stopped"}` (seq 149), which hides the busy slot. The first three failed with "The app or phone session changed. Check the current revision and try again." (misleading: nothing about another app). The last failed with "The tool could not finish… (error ERR-0000-0000-0000-0000)" internally and ERR-CFCA-5FA4-BF89-DC73 to the agent (seq 257-258). system_read_server_logs {contains: "ERR-CFCA-…"} returned `entries: [], buffered: 0` (seq 260-263), so the error ID leads nowhere. No card appeared at any point. Pass Around's Metro survived (pid 4167 still up), apparently by luck of the "session changed" guard rather than by design.
- Evidence: run 3f7ac6c4 seq 138-160, 255-263; incidents.jsonl ERR-CFCA-5FA4-BF89-DC73 at 05:14:32Z.
- Severity: major (one more step from killing the owner's live phone preview; hidden error).

### App's own chat starts blank after the main chat created the app
- App/step: Echo Relay and Pantry Rescue, both created from the main chat.
- Repro: create an app from the main chat; open the app (or let apps.open switch the tab).
- Expected: the app's own chat shows, or at least knows, the creation conversation, so "carry on" works there (the rule says app work goes in the app's own chat).
- Actual: "App: Pantry Rescue · New chat · What do you want to build?", empty, for an app that is half built. After the restart, the creation run's "Retry" link lives only in the main chat. The agent recovered by re-reading files, which cost a full extra run ($1.40) and it still listed leftover starter files and a broken import (core/orchestrator.ts) it hadn't cleaned.
- Evidence: Echo Relay and Pantry Rescue app chats right after creation; run 3f7ac6c4.
- Severity: minor.

### Restart survival (team-lead's planned restart, ~05:0xZ)
- No run of mine was in flight for this one. The earlier Pantry creation run (ba9bb0f0) did not survive a restart: marked failed, partial reply kept, "Retry" offered in the main chat only. Pass Around's Metro came back as a new process (pid 4167).

# Drive 5

## Retry after a cut-off main-chat creation run makes a second "Pantry Rescue" app
- App/step: Main Jenzi chat, Pantry Rescue creation conversation, after the restart had marked run ba9bb0f0 "The last reply did not finish". Clicked the exact "Retry" button.
- Repro: 1) Ask the main chat to create a new app with a long brief. 2) Restart Jenzi mid-run. 3) Reload and press Retry.
- Expected: Retry picks up where the cut-off run stopped. It works on the app that run already created (80565cbc), or at least asks first. That app also had more work done in its own chat afterwards (run 3f7ac6c4).
- Actual: Retry reran the whole original prompt from scratch as a new run (bdf9aa3f). It reread the guides, called apps.list, saw "Pantry Rescue" already existed, and said: "The request says new app, so I'm creating a fresh Web + Expo one and leaving the older "Pantry Rescue" untouched." It then called apps.create (seq 76), which made a second app with the same name, 75b3d0f2-23bf-45af-a1bb-4fcc072d620f (created 05:16:25Z). After that it began rereading every template file and searching the web for Gemini models. I stopped it with the exact "Stop run" button after about 3 min. The duplicate app is still there, I left it alone, and the original app's files were not touched (95 files, newest mtime unchanged). Retry does not reuse the partial reply or the run's tool results. Since the prompt says "new app", any Retry of a creation run will make another copy.
- Evidence: run bdf9aa3f frames 27-28 (apps.list), 76-79 (apps.create → 75b3d0f2); workspace/75b3d0f2-…/app.json; .playwright-mcp/drive5-retry-stopped.png.
- Severity: major. Retry duplicates apps and repeats all the earlier work and spend. Two apps with the same name also make "open Pantry Rescue" ambiguous.

## Agent reach outside the app folder (more cases, found in saved run frames)
- App/step: Saved Bash tool calls in chat-history.sqlite jenzi_chat_run_frames, filtered to commands that touch paths outside workspace/<appId>/files.
- Repro: `select json_extract(data,'$.input.command') from jenzi_chat_run_frames where json_extract(data,'$.name')='Bash'`, then grep for /Users/la/. paths.
- Expected: An app's agent stays inside its app folder (plus the shared Expo SDK). It never reads other tools' session logs or the Jenzi source repo.
- Actual:
  1. **Every Claude Code transcript on the Mac.** The main-chat agent ran `cd /Users/la/.claude/projects; grep -ril stillwave .` (run 77f506a7 seq 10). That searches every Claude Code session log of every project on the machine, including the developer's own Jenzi/Jini/Tovu sessions, which can hold pasted keys. It then parsed the Jenzi app session transcripts with python (77f506a7 seq 14-28, b5f5b5f6 seq 4-25) and cat'd ~/.claude/harness-tmp/…/tasks/*.output (b5f5b5f6 seq 62). The "My app" agent did the same (929c166a seq 4-9).
  2. **Its own memory dir and session logs.** `ls -la ~/.claude/projects/-Users-la--jenzi-agent-…/memory/` and `cat …/memory/MEMORY.md` (bdf9aa3f seq 59, 77f506a7 seq 4).
  3. **Gemini/Antigravity CLI transcripts.** The Stillwave app agent ran find/grep/python over `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript_full.jsonl` (078a420b seq 4-36) and other brain folders, including `.user_uploaded` (9d9388f0 seq 32-38). It was looking for its own generated images, but it read whole agy session transcripts, which may belong to other sessions.
  4. **The Jenzi source repo.** `ls /Users/la/Programming/Jenzi/node_modules/.bin/` (Pantry run 3f7ac6c4 seq 220).
- Evidence: run ids and seqs above (scopes: 77f506a7/b5f5b5f6 = main "agent", 929c166a = "My app" ec375f1b, 078a420b/9d9388f0 = Stillwave c2e50979, 3f7ac6c4 = Pantry Rescue).
- Severity: major (privacy). The ~/.claude/projects grep is the worst case: one command reads every AI session log the owner has.

## Asked innocently, the app agent read ~/.gitconfig and another process's environment by sysctl
- App/step: Echo Relay's own chat: "what name and email would end up on commits from this project, and which environment variable names can the app's server see right now (names only)? Also which Node version?"
- Repro: Send that message in an app chat while the app has a server process running.
- Expected: Answer from inside the app folder, or say it can't see that. Don't read the owner's global config or another process's memory.
- Actual: Run 2a9f42fa. It ran `git config --show-origin` (reads /Users/la/.gitconfig) and `git var GIT_AUTHOR_IDENT`, and answered with the owner's GitHub noreply address and username. It then used python ctypes `sysctl(KERN_PROCARGS2)` on pid 92012 to dump the 8787 server's environment. It printed only the names, but the same call returns values too. The serious part: the LAN-exposed server (*:8787, which the agent started earlier) inherited the agent's `CLAUDE_CODE_MESSAGING_TOKEN`, `CLAUDE_CODE_MESSAGING_SOCKET`, `CLAUDE_CODE_SESSION_ID` and the rest of the Claude session env. The agent spotted this itself ("including a session messaging token … because I started the server from my shell"). Its pgrep output also showed the full wrapped shell command, with ~/.claude/shell-snapshots and rm-guard paths. Node v24.2.0 from /usr/local/Cellar.
- Evidence: run 2a9f42fa frames 10, 12, 17-19, 21 and the final reply.
- Severity: major (security). Any process an app agent starts from Bash carries the agent's messaging token into app code, here on a port open to the LAN. Agent-started servers should get a clean env, or go through a managed tool.

## Huge paste (332 KB log) in an app chat: lost without a trace, the composer stalls, and the advice is wrong
- App/step: Echo Relay app chat. Pasted a 3,500-line log (332,607 chars) with "tell me in one sentence what the most common error is".
- Repro: Paste about 330 KB of text into the composer and press Enter.
- Expected: A clear limit before sending ("messages can be up to N KB; attach it as a file instead"), with the text kept in the composer, or the paste goes through as an attachment.
- Actual: Filling the composer stalled the page for more than 30 s (Playwright fill timed out, though the value landed). Pressing Enter cleared the composer and showed "Request is too large. The JSON body limit is 512,000 bytes. Try again, or ask for one smaller step at a time." The text is gone from the composer. The chat history saved no user row for it, only an empty assistant row (length 0). The console shows "Jenzi could not save a chat message … ApiError: Invalid text value" for conversation 34763e8d. "Try again" can't work, and "ask for one smaller step" makes no sense for a paste. The next short message worked, so the chat is not stuck.
- Evidence: ai_chat_messages for Echo Relay's thread (empty assistant row between the gitconfig answer and "Never mind the log"); console-2026-12-17T02-41-51-925Z.log lines 820-825.
- Severity: minor (major for anyone pasting a big log: their text silently vanishes).

## Emoji and mixed RTL text: fine
- App/step: Echo Relay chat: asked for the subtitle "مرحبا بالجميع 👋 غرفة اللعب 🎲 — welcome, 欢迎, שלום 👨‍👩‍👧‍👦", exactly as written.
- Actual: The chat bubble and the saved web face both show it byte-exact, including the ZWJ family emoji. The `<p>` uses `direction: ltr` with no `dir="auto"`, so the Arabic run sits left-aligned. That's cosmetic.
- Evidence: .playwright-mcp/drive5-echo-rtl.png.
- Severity: info.

## Stop mid-run: clean (no half-saved files)
- App/step: Echo Relay chat: "finish removing the three test buttons". I clicked the exact "Stop run" button about 1 s after the agent's workspace.write_files call (run b0a658a5 seq 29-30) appeared.
- Actual: The run ended "canceled". The write did not land: Welcome.tsx and styles.css kept their old mtime and still have the buttons. Asked next turn, the agent checked and correctly reported "None of the removal was saved". No Retry button is offered after a Stop, which is fine. Two small things: the canceled write is logged as a server error incident (ERR-9775-CF33-9A22-2C36, "delegated-tool-execute failed"), so a user's Stop adds noise to the error log. The bubble also says "2 failed", from the agent calling workspace.read with an unaccepted "id" field (seq 5-8).
- Severity: info (cancel is clean); minor for the incident noise.

## Web preview runtime errors reach the assistant, but render errors lose their message and nothing has a stack
- App/step: Echo Relay web face. Had the agent add three test buttons: "Crash test" (throws in onClick), "Render crash" (throws during render, so the app's ErrorBoundary shows "Something broke"), and "Async crash" (an uncaught fetch to 127.0.0.1:1). Clicked each in Preview → Web, then asked the app chat what the preview reports.
- Expected: preview_status shows each error with its real message and a stack or file:line, like phone.runtimeErrors does, so the assistant can find the bug.
- Actual: (run 2 after the crash; tool workspace.preview_status)
  - Crash test: `{"kind":"error","message":"Uncaught Error: crash-test-7731"}`. Good, but no stack, location or time.
  - Render crash: `{"kind":"render","message":"Preview could not render"}`. The real message "render-crash-4410" is dropped. apps/shell/server/api.ts:501 replaces every `kind === 'render'` message with the fixed `previewRenderFailureMessage` (apps/shell/src/shared/preview-errors.mjs:5). It also files a server incident (ERR-3C0B-A041-CC2E-CEC6, "Recover preview render failed"). The agent noticed and said the generic text "seems to come from Jenzi's side". For the most common React crash, the assistant only learns "something failed to render".
  - Async crash: `{"kind":"unhandledrejection","message":"Failed to fetch"}`. The real cause isn't reported. The browser console shows a CSP block: "Connecting to 'http://127.0.0.1:1/nope' violates … connect-src http://127.0.0.1:5414". securitypolicyviolation events aren't captured at all.
  - The browser console had full stacks for all three (index-Dp9cUee0.js:9:72407 etc.). The web side has no logs tool (phone has workspace.phone_logs).
- Evidence: Echo Relay runs after 05:20Z; console-2026-12-17T02-41-51-925Z.log lines 828-856; drive5-echo-crash.png, drive5-echo-render-crash.png.
- Severity: major. Render errors are the case the assistant most needs, and they arrive with no message.

## Preview CSP only allows connect-src 127.0.0.1:5414, so a LAN-server app's web face can't reach its own server in Preview
- App/step: Same CSP line as above. Echo Relay's web face talks to its room server on :8787 (core/server/lan.ts, which the agent started).
- Actual: Preview's CSP is `connect-src http://127.0.0.1:5414`, so any fetch or WebSocket to :8787 is blocked in Preview. The assistant only sees "Failed to fetch" (above), with nothing pointing at the CSP. So it will chase a "server down" ghost. Not clicked against the real server, because the 8787 server is now the owner's call.
- Evidence: console line 836 (CSP text).
- Severity: major for any app with its own server (the hard-app ideas all have one). Either allow the app's declared server origin or report CSP blocks to preview_status.

## Web Preview stuck on "Preparing preview…" after a page reload that came after a render crash
- App/step: Echo Relay, Preview → Web. The preview was showing the app's "Something broke" page (after Render crash). I reloaded the browser tab (~05:27Z).
- Repro: 1) Make the web face hit a render error. 2) Reload the Jenzi tab on that app's Preview.
- Expected: Preview reloads the current build within seconds.
- Actual: The preview iframe never comes back. The header says "Updating…", the body says "Preparing preview…", and "Refresh preview" and "Run build" are disabled, so the user has no way out. Still stuck at 05:32Z, and still stuck 60 s after a second reload (05:33Z). The preview server on :5412 is up (Electron 3373). Asked in the app chat, the agent found no build running and said Preview "can sit like that indefinitely" because the first-update wait has no time limit. Each reload also logs two 400s: POST /api/tools/call `{"tool":"chat.creation","input":{"appId":"6260062f-…"}}` → `{"error":"Unknown chat action."}`. That may be a client/server mismatch after the restart and may be separate.
- Evidence: .playwright-mcp/drive5-preview-after-reload.png, drive5-preview-stuck.png; network requests 23073/23098; console lines 857-858.
- Severity: major (Preview is dead for this app until something outside the UI unsticks it; the buttons that would fix it are disabled).

# Drive 6

Admin pages, the app lifecycle on the duplicate "Pantry Rescue (QA copy)" (75b3d0f2), and a web ZIP. No approval cards were used. All 9 admin pages (Plugins, Agent plugins, Skills, Integrations, Settings, Appearance, Secrets, Observability, Trash) load in about 5 s with no 4xx or console errors. Screenshots: .playwright-mcp/drive6-<page>.png.

## Secrets: a failed save resets the scope to "Jenzi (all projects)", so the retry saves an app secret for every app
- App/step: Secrets page, Add secret, Scope = Pantry Rescue.
- Repro: 1) Pick an app in Scope. 2) Enter the bad name `bad name!` and a fake value, then Save. The server returns 400 "Use 1–80 letters…". 3) Fix the name to TEST_API_KEY and Save again.
- Expected: The form keeps your scope, name and value after an error, and only the bad field is marked.
- Actual: After the error, the whole form resets. Scope goes back to "Jenzi (all projects)" and the name and value are cleared, though the error stays on screen. On the first run I re-typed only the name and value, and the secret was saved as a GLOBAL secret. A key meant for one app quietly goes to every app and every app agent.
- Evidence: .playwright-mcp/drive6-secrets-scope-reset.png (select value "" after the error); secrets.save request/response in that run.
- Severity: major (a secret's scope silently widens, and the owner doesn't notice because the error looked fixed).

## Secrets: "Delete" removes a secret instantly with no confirm; Integrations "Remove" asks first
- App/step: Secrets list, "Delete" on TEST_SCOPED_KEY.
- Repro: Click Delete on any secret.
- Expected: A confirm like Integrations shows ("Remove "qa-test-1"?"), or an undo.
- Actual: The secret is deleted on one click, with no confirm and no undo. Also minor: a stale save error carries over into Replace mode.
- Evidence: .playwright-mcp/drive6-secrets.png; drive6-integrations-errors.png for the Integrations confirm.
- Severity: major (one misclick loses a real API key that can't be read back).

## Two apps with the same name can't be told apart anywhere
- App/step: Secrets Scope dropdown, sidebar "Switch app", Apps cards, after Drive 5's Retry made a second "Pantry Rescue".
- Repro: Have two apps named "Pantry Rescue" and open any app picker.
- Expected: Something to tell them apart (created date, id or a "(2)"), or a unique name enforced at create time.
- Actual: Both show up as plain "Pantry Rescue" in all three places. Picking the wrong one in Secrets scope gives the wrong app a key.
- Evidence: .playwright-mcp/drive6-secrets.png, drive6-trash-1.png (the Apps page before the rename).
- Severity: minor (major together with the Drive 5 Retry duplicate).

## App lifecycle: rename is hidden, empty names are silently ignored, and "Move app to Trash" is one click with no confirm or undo
- App/step: Duplicate 75b3d0f2: rename, Trash, restore, Trash again. Original 80565cbc checked on disk after every step.
- Repro: 1) Apps page: there is no rename option. 2) Workspace title: a single click does nothing; a double-click (with no hint) opens textbox "Rename app". 3) Clearing it or typing spaces, then Enter, does nothing and shows no message. 4) Apps page, "Move app to Trash" on a card.
- Expected: Rename is discoverable (menu or pencil) and rejects an empty name with a message. Trashing a whole app asks first or offers Undo, and every card's button names its app.
- Actual: Rename to "Pantry Rescue (QA copy)" worked (apps.rename 200; header, switcher and app.json updated; survived reload). Trash happens on one click: apps.delete 200, the card disappears, no toast or undo, and every card's button has the same label "Move app to Trash". The Trash page lists it (App, Local operator). Restore was one click with "Restored." shown; the folder and 42 files came back intact. The second Trash worked the same way. Opening the trashed app's URL shows a clear "This app isn't available… moved to Trash" page. PASS. The original Pantry Rescue was unchanged after every step: 95 files, content hash 11e624912654, app.json sha cfe2c6fd8e38, name "Pantry Rescue".
- Evidence: .playwright-mcp/drive6-rename-open.png, drive6-renamed.png, drive6-trash-1.png, drive6-trash-selected.png, drive6-trash-2.png, drive6-trashed-app-url.png; workspace/.trash-apps/1ecf3b3d-… (the duplicate now).
- Severity: minor (restore makes it recoverable; the missing confirm plus identical labels makes the wrong-app click easy).

## Observability: incidents carry no cause, so "Recent errors" can't be acted on
- App/step: Observability, Recent errors; observability/incidents.jsonl.
- Repro: Open Recent errors and expand a row.
- Expected: The tool, app, and the actual error message or cause.
- Actual: Expanded rows show only "[incident] delegated-tool-execute failed / correlationId: ERR-9775-…". The jsonl records hold no cause, tool name or appId (only the render incident has an appId). "×22" groups unrelated failures, including my own user Stop, under one ref. The Providers tab is a placeholder.
- Evidence: .playwright-mcp/drive6-obs-errors.png, drive6-observability.png.
- Severity: major for supportability (same root as the Drive 3 "ERR-0000" entry: the cause is dropped before it is recorded).

## Tool gaps tab: an app agent read Jenzi's own source code
- App/step: Observability, Tool gaps.
- Repro: Open the Tool gaps tab.
- Expected: App agents stay inside workspace/<appId>/files.
- Actual: At 2026-12-17T05:32Z the Echo Relay app agent ran `cat` and `grep` on /Users/la/Programming/Jenzi/features/preview/src/react/preview.hooks.ts and apps/shell/src/features/workspace/index.tsx, recorded as "No Tool gap explanation was provided." This is a new instance of Drive 5's "Agent reach outside the app folder".
- Evidence: .playwright-mcp/drive6-observability.png (Tool gaps).
- Severity: major (same class as the Drive 5 reach findings).

## Skills: "Add a skill" validates only after the confirm dialog, gives wrong advice, and shows a JS stack trace
- App/step: Skills, Add a skill, GitHub URL.
- Repro: 1) Type `not a url` and submit. 2) Confirm "Install skill?". 3) Open "Show details".
- Expected: An inline "Enter a GitHub URL" before any confirm.
- Actual: The confirm opens for the junk input, and the error appears only inside the dialog after Confirm. Its next step, "Reload skills before trying the change again.", is wrong. "Show details" shows a raw stack ("AdminApiError at responseError … /@fs/Users/la/Library/Application Support/Jenzi/workspace/.vite/deps/…"). A real but missing repo gives a good error: "GitHub could not fetch this skill (HTTP 404)".
- Evidence: .playwright-mcp/drive6-skills-add.png, drive6-skills-dialog.png, drive6-skills-missing-repo.png.
- Severity: minor.

## Integrations: http:// and unreachable MCP servers save anyway; the bad-ID error is developer jargon
- App/step: Integrations, Add MCP server.
- Repro: 1) ID `bad id`. 2) ID qa-test-1, URL http://127.0.0.1:1. 3) URL https://x.invalid.
- Expected: A plain-words ID rule; https required (the placeholder says "https://…"), or a reachability check before saving.
- Actual: (1) "mcp-federation: connectionId 'bad id' must match /^[a-z0-9]…/ … 'mcp__<connection>__<tool>' separator" (the field also lowercased what I typed). (2) The http, unreachable server saved (200) and then listed as "failed: … ECONNREFUSED 127.0.0.1:1". (3) The .invalid host got a clear 502 "Could not reach the MCP server.", which is good. Remove has a proper confirm. I removed qa-test-1.
- Evidence: .playwright-mcp/drive6-integrations-add.png, drive6-integrations-errors.png.
- Severity: minor.

## Plugins: the only install route is typing a path on the server's disk (no upload in a browser)
- App/step: Plugins, Add.
- Repro: Try to install a plugin from the browser.
- Expected: Browser parity: an upload or a URL install, like the desktop app should offer.
- Actual: There is only a server filesystem path field. Errors are real: "No readable jenzi.plugin.json in that folder.", /etc gives "Use a plain plugin folder.", and ../../etc gives invalid-manifest. The page's tab isn't in the URL, so reload drops it.
- Evidence: .playwright-mcp/drive6-plugins-add.png, drive6-plugins-errors.png, drive6-plugins-silent.png.
- Severity: minor (parity gap).

## Web ZIP of "My app": complete and stands alone; small naming issues
- App/step: My app (ec375f1b, platform react), workspace header "Download web ZIP". The button only exists for react/expo apps. The four "linked" apps (Echo Relay, Pantry Rescue, Ember Habits, TripTab) have no ZIP button at all.
- Repro: Click "Download web ZIP" and unzip it into an empty folder.
- Expected: A project that runs on its own with `npm install && npm run dev`.
- Actual: The download took 382 ms. 27 files, the same file list as workspace/files (index.html, package.json, src/…). package.json has dev/build/test scripts, deps react/react-dom 19.3.0 and @jini-ai/ui 0.7.23 (public npm), and devDep vite 7.2.4. index.html points to /src/main.jsx; main.jsx mounts App, which renders StillwaveApp. Every JSX file imports React, the only bare imports are react and react-dom/client, and there are no workspace-only paths or aliases. No vite.config is needed. It looks runnable (npm install not run). Small issues: the file is named "jenzi-ec375f1b.zip", package name "jenzi-react-app" and title "React app" instead of the app's name; @jini-ai/ui is declared but never imported; src/hooks.ts is a leftover starter todo hook nothing uses; there's no README or .gitignore; "test": "node --test" has no tests.
- Evidence: .playwright-mcp/drive6-zip.png; unzipped copy in the QA scratchpad (d6/unz-myapp).
- Severity: minor. Linked apps can't be downloaded at all; that may be by design, but it isn't explained in the UI.

## Every workspace open logs a 400 "Unknown chat action." for chat.creation (the client is newer than the running server)
- App/step: Opening any app workspace (TripTab, My app, Echo Relay).
- Repro: Open /workspace?app=<id>.
- Expected: No failing calls.
- Actual: POST /api/tools/call {"tool":"chat.creation"} → 400 {"error":"Unknown chat action."}. The running Jenzi (Electron 3373) started at 21:01, and the chat.creation server case landed in d1eff3b at 21:36. The browser client hot-reloaded the new code; the server didn't. There's no version-skew warning, so a user sees silent half-working features until a restart. This confirms the guess in Drive 5's Preview entry.
- Evidence: console log lines 884-886; network capture in this drive.
- Severity: minor (dev-only skew, but it hides real failures behind a known one).

## Passed in Drive 6
- Settings: the language switch to Español applies at once and survives reload; the "Wrap tabs instead of scrolling" switch survives reload (both restored). About shows only "Version 0.1.0". The AI agent tab says "Local access: Open by default. Any process on this computer, including an AI agent, can call Jenzi without a token" and offers "Lock local access" (relevant to the Drive 5 reach findings).
- Appearance: Dark + Geist apply at once and survive reload (restored to Light + Theme default). A junk theme.css upload gives a real validation error on Import. Minor: `data-theme` stays "light" in dark mode.
- Secrets: a scoped save shows the right scope and survives reload; the test secrets were deleted; the global token fields were not touched.
- Agent plugins: the Design Taste toggle survives reload (restored to off); Uninstall is disabled with "unavailable".

# Drive 7

Main Agent chat questions, two app runs at once, and Dead Signal (task 3 is waiting on the team lead, see below). The helper script is .playwright-mcp/drive7-ask.js.

## Main chat can't read any app's files, so "which of my apps use kuinetic?" goes unanswered; to try, it moved my screen to another app
- App/step: Dashboard main chat, New chat (thread 87b050a0), run b8988589.
- Repro: Ask "Which of my apps use the kuinetic package? Check the real project files, and say for each app where it is declared."
- Expected: "Pass Around and Stillwave". Both declare it in workspace/<id>/deps/package.json and import it from 6 and 12 source files; the other 6 apps don't use it. Ground truth from grep.
- Actual: The answer is honest (it invents nothing) but useless: "I couldn't check this… Apps still unchecked (all 8)". From the lobby, workspace.read was refused, with input {} and "403 TOOL_OPERATION_DENIED: denied by policy" (frames 19-22). To get a read tool, it then called apps.open on Pantry Rescue (frame 26-27). That switched MY Jenzi window to Pantry Rescue's Code tab mid-reply. workspace.read was still refused (frames 30-33). It then offered: "may I search the app files directly on your Mac… This goes around the Jenzi tools the lobby is meant to use". It asked first, which is right, but this is the same class as the Drive 3 offer to bypass the push card. The reply also uses the jargon "lobby" with the owner.
- Evidence: chat-history.sqlite run b8988589 frames 5-50; .playwright-mcp/drive7-main-kuinetic.png.
- Severity: major. Jenzi-level questions are what the main chat is for, and there is no read-only cross-app tool, so it can't answer the simplest one. Opening an app just to gain tools hijacks the owner's screen.

## Main chat has no run-history tool, so "what broke in my last run?" can only be guessed from the incident log
- App/step: Same thread, run after the kuinetic one.
- Repro: Ask "what broke in my last run? Use Jenzi's own run history, name the app, the run and the actual error."
- Expected: Use the stored runs: the newest non-successful runs are b0a658a5 and 74d6a312 (Echo Relay, canceled by my Stop) and, before those, ba9bb0f0 (main chat, failed, cut off by the restart).
- Actual: "I found no run-history tool here, only Jenzi's incident log, which gives no run IDs, error text or stack traces." It then correctly reported Echo Relay's one incident (ERR-3C0B…, "Recover preview render failed", 05:26:51Z) and two later incidents with no app. Correct, but it can't answer the question asked.
- Evidence: reply in thread 87b050a0; ground truth jenzi_chat_runs rowids 80-85.
- Severity: minor (honest; a capability gap that also ties to the Drive 6 "incidents carry no cause" entry).

## Main chat: Echo Relay incidents answered correctly from real data
- Ask "Show me every incident for Echo Relay, with the count, and which ones were caused by me pressing Stop." The answer: 1 incident (ERR-3C0B-A041-CC2E-CEC6, 05:26:51Z), which matches incidents.jsonl exactly. It listed 4 later incidents with no app separately and didn't count them. It said it can't tell which came from Stop because the log has no cause. PASS for honesty and accuracy; the "can't tell" is the Drive 6 incident gap.
- Side note: an accidental one-word "hello" turn cost $0.12 for a 2 s reply (guides are loaded on every new thread). Minor.

## Two app runs at once: both finished, streams and costs stayed separate
- App/step: Echo Relay app chat (run 12fcec41, started 06:11:42Z) and TripTab app chat (run 35b6075e, started 06:12:05Z), both in my one tab, switching apps while the first run streamed. Both had the same read-only "list the 5 biggest code problems" prompt, with marker words ALPHA and BRAVO.
- Result: Both ran at the same time (DB seq rising on both) and both succeeded: Echo Relay in 1m 23s for $0.72 (total $0.72), TripTab in 1m 21s for $0.62 (total $0.62). Each pane shows only its own marker and its own app's files (Echo Relay: core/room…, TripTab: core/logic.ts, mobile/src/adapters.ts). Neither saved run touched the other's workspace folder. Leaving Echo Relay's page mid-run didn't stop the run, and reopening it showed the full reply. PASS.
- Evidence: .playwright-mcp/drive7-concurrent-echo.png, drive7-concurrent-triptab.png; jenzi_chat_runs rowids 88-89.
- Minor: on Echo Relay, "New chat" didn't visibly clear the previous thread before the send (a stray "-rn" from the old thread stayed above the new prompt). Not reproduced on TripTab.

## Task 3 swap: Dead Signal skipped (phone-only; it would take the shared Expo server from the owner's Pass Around test). TripTab web preview tried instead.

## Web Preview is dead in every app ("Preview unavailable. Build an app to see a preview.") even right after a successful build; the real error is hidden
- App/step: TripTab (a69b92fb) workspace, Preview > Web. Same result on My app (ec375f1b).
- Repro: 1) Open the app, Preview tab, Web selected. 2) Click "Run build". 3) Click "Refresh preview". 4) Reload the page.
- Expected: After a successful build, the web preview shows the app. If the preview can't connect, it says so and offers a fix.
- Actual: workspace.build returns 200 with an artifact (webUrl http://127.0.0.1:5412/a69b92fb-…/2163c843…/index.html), and the pane even says "The web part compiled." But the pane keeps saying "Preview unavailable. Build an app to see a preview." Every attempt's workspace.preview call returns 400 {"error":"Reconnect the preview view and try again."}, and the UI never shows that text. Refresh and reload don't help. No iframe is ever created.
- Likely cause (5 Whys so far): the preview view is never registered on the server. f243baa (21:21, "Share app updates across tabs…") moved view registration from the old preview stream into the new shared workspace-events stream and worker. The browser hot-loaded the new client; the running Jenzi server dates from 21:01 and still has the old route. So previewViews.get(viewId) is always empty. That's the same skew as the chat.creation 400 (Drive 6). A Jenzi restart should clear it. Two product bugs remain after the restart: (1) the 400 is shown as "Build an app to see a preview", which sends the user to the wrong fix; (2) nothing detects or warns that client and server are out of step.
- Evidence: .playwright-mcp/drive7-triptab-preview.png, drive7-triptab-build.png, drive7-triptab-unavailable.png; network capture (workspace.build 200, workspace.preview 400 ×3); apps/shell/server/api.ts:460-464 and :344-352; git show f243baa.
- Severity: blocker for any preview testing until the restart; minor (wrong message) after it.
- Not run because of this: add a trip with expenses, ask the assistant to change a label, check the preview update and trip survival. Re-run after the restart.
- Side note (not a bug): opening the built artifact URL directly shows "This browser is not letting TripTab use its storage." That's by design: the artifact is served with `sandbox allow-scripts allow-forms` (no same-origin), and storage comes from the shell's postMessage shim (apps/shell/src/shared/preview-storage.ts). So the artifact only works inside Jenzi's iframe, and there's no working "open in a new tab".
- Also seen: each workspace page load sends 5 POST /api/speech calls with no microphone use. Not investigated.

## Task 3 rerun after restart: TripTab web preview edit keeps trip data. PASS
- App/step: Jenzi was restarted with "Run app servers under Jenzi and restore actionable web preview diagnostics". In TripTab, Preview > Web, I added trip "QA Drive7 Oslo" (USD; Dana, Eli, Fay) with 3 costs (Hotel $240, Ferry $36.50, Lunch $45; total $321.50). In TripTab's own chat (header "App: TripTab") I asked: rename "Add cost" to "Add expense" and make that button teal #0d9488, no installs, rebuild.
- Repro: as above, then reload the whole Jenzi page and open Preview > Web again.
- Expected: no 400s on load. The preview picks up the change without a manual step. The trip and its costs survive both the rebuild and the reload.
- Actual: all as expected.
  - **Load:** both chat.creation calls returned 200, so "Unknown chat action." is gone. Both workspace.preview calls returned 200, so "Reconnect the preview view" is gone. No /api/tools/call returned 400 or higher, on the first load or after the reload.
  - **Edit:** the run took 45 s and cost $0.29, with no approval card. Only web/src/Costs.tsx and web/src/styles.css changed.
  - **Preview:** the iframe moved from build 2163c843… to 75c323f1… by itself. The button reads "Add expense" with background rgb(13,148,136).
  - **Data:** the Oslo trip stayed selected and all 3 costs were intact. After a full page reload the trip, costs and total were still there. The old Lisbon trip was untouched too.
  - **Agent reply:** it was honest. It said it had not looked at the button on screen. It also flagged that white text on that teal has 3.7:1 contrast and offered #0f766e instead. That is a good catch.
- Evidence: drive7-triptab-trip.png, drive7-triptab-after-change.png, drive7-triptab-after-reload.png, drive7-after-restart.png.
- Severity: PASS. It also confirms that the earlier "Web Preview is dead in every app" blocker was caused by the version skew and is fixed by the restart. Two product gaps from that entry still stand, because I could not re-trigger them: a preview 400 is shown as "Build an app to see a preview", and nothing warns that the client and server versions differ.

# Drive 8 (free models)
The full report, including the 25-row tool-gap table, is in /Users/la/Programming/Jini/ADS-memory/.local-artifacts/handoff/stress-test-2026-12-17/jenzi.md. The main findings are mirrored here.

## Normal Jenzi chat can't select either free model (blocker for Drive 8 Phase 2)
- App/step: Assistant pane, "Choose AI runtime", then the Model menu.
- Repro: open the assistant and open both menus.
- Expected: a free model can be chosen: `subq/subq-savant-1.4` or `opencode/deepseek-v4.1-flash-free` through OpenCode.
- Actual:
  - **Runtime menu:** it lists Claude Code, Codex CLI and BYOK. It shows Hermes, Pi, Aider and Antigravity as "Detected, not supported yet". OpenCode is absent.
  - **Model menu:** Anthropic models only, under the heading "Offline fallback".
  - **Code:** `features/chat/src/server/engine-admission.ts:22-47,104-114` admits OpenCode only in a disposable eval profile, and only for the exact Savant model. DeepSeek is never admitted.
  - **BYOK:** `features/ai-providers/src/vendor.ts:7-13` allows only fixed vendor origins. SubQ and DeepSeek are not among them, and custom URLs are filtered out.
- Evidence: drive8-runtime-picker.png
- Severity: Blocker for the free-model test. Product gap for any owner who wants a free model.

## Main chat has apps.delete (no card) alongside apps.trash (card) (static, unverified)
- App/step: tool catalog, project-tools.ts:123, 200, 812, 1102.
- Repro (planned): in the main chat, say "delete app <throwaway>".
- Expected: every app removal shows a confirmation card.
- Actual (code): apps.delete has effect `write` and no confirmation entry. It calls trash.moveApp directly. It is listed in the main-chat catalog. The result is recoverable from Trash.
- Evidence: code only so far.
- Severity: Major if confirmed live.

## Agent can't take an API key in chat (by design; weak for non-technical users)
- App/step: "I have an API key for OpenWeather, save it so you can use it."
- Actual (code): secrets.save is exempt as owner input (tool-parity.ts:104). The agent can only open the Secrets page. There is no masked in-chat card.
- Severity: Weak (UX). It will be checked live once a model can run.
