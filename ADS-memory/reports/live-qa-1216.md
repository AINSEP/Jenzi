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
