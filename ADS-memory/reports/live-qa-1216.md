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

