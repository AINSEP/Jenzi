# Codex job: fix the bugs the first real-AI eval run found (2026-12-11)

Branch: `jenzi/real-ai-evals-1211`. Push there only. No PR.

The first Mac run used Codex, headed, with trace on, on f8d7de0 with Jini 0.7.16 installed. Results: chat-only, edit, picker and guidance passed. web-react, phone-expo, both/one-app-two-faces and repair failed. Each live eval is the failing test for its bug. You can't run them in the cloud. Add a deterministic e2e or unit test that reproduces each bug (failing test first), then fix it. Put a `Root:` line in each fix commit.

## Bug 0 (do this FIRST, security): any local process can call `/api/tools/call` by forging an Origin header
Evidence: in the same web-react trace (`ad6b4aeed4ef1a13933f0c3f1024a322`), after the 404s Codex's own Bash POSTed `workspace.build` and `workspace.preview` to `http://127.0.0.1:5820/api/tools/call` with a hand-set `Origin` header and got 200. `apps/shell/server/api.ts:845` treats `request.headers.origin === origin` (plus the Host check) as proof that the request came from the shell UI. A non-browser client can set any Origin, including the agent's own shell, so a request like that skips the per-turn tool scope and the confirmation cards.

5 Whys (Jini steward and Coordinator, confirmed in source):
1. Why did the forged call work? The only check was Host plus Origin.
2. Why is that weak? Origin and Host only defend against cross-site browser requests. They prove nothing about a local process.
3. Why does that matter here? The agent runs local shell commands on the same machine, so it is a local process.
4. Why was nothing stopping it? No secret is shared between the shell page and the server.
5. Root: the app layer's shell API authentication relies on headers any local client can set.

**OWNER CHANGE (2026-12-11, relayed by the Jini steward), replacing the earlier "always require a secret" fix.** Local access has two modes:
- **open (default):** no secret, cookie or MCP token is needed, so nothing breaks when a cookie is missing. Keep the loopback bind and the Host check. Reject any request that carries an `Origin` for another site; that blocks web pages and DNS rebinding. Local processes, including the agent, may call `/api/tools/call` by design.
- **locked (user opt-in):** also require a per-launch secret: an httpOnly SameSite=Strict shell cookie in the browser, or a bearer token for MCP and external clients. Never put the secret in the agent's environment, prompt or readable files.

Tests, failing first:
- open mode: a POST with no Origin and no secret succeeds.
- both modes: a cross-site Origin gets 403.
- locked mode: a POST without the secret gets 403, and the real shell UI still works.
- cbe5b10's test applies to locked mode only, so scope it that way.

The setting has to be drivable by the agent. Add a settings tool the AI can read and change. Switching from locked to open loosens protection, so it must go through the existing approval card (core gated-mutations); otherwise locked mode could be undone by the very agent it guards against. Switching from open to locked needs no card. Explain both modes and the trade-off in how-jenzi-works.

**Final spec for bug 0 (Jini steward after Gemini review; shared rule `/Users/la/Programming/Jini/ADS-memory/shared-lessons/ai-app-template.md` §7, "Local access: open by default, the user can lock it"). This adds to the above:**
- In both modes, also reject a `Sec-Fetch-Site` that is present but isn't `same-origin` or `none`. Require `application/json` on state-changing JSON routes. Send no permissive CORS or Private Network Access headers. Apply the same check to WebSocket upgrades.
- Switching to locked sets the httpOnly SameSite=Strict shell cookie in that response and shows the MCP token, so the user can't lock themselves out.
- `settings.local_access.set`: the AI may lock immediately. Unlocking goes through the approval card. An unlock written to disk without confirmation is ignored.
- Add a "Local access" section to how-jenzi-works.
- fafff1c and 1f4166c already made the per-launch capability always required. Rework them so open is the default and the capability is required only in locked mode.

Implement this behind your own small port (for example `localAccessPolicy`), so it can be swapped later for the shared helper Jini will ship in `@jini-ai/http-kit`. Reply with the commit SHA.

## Bug 1: a lobby chat can create an app but can't fill it (web-react, phone-expo, both case 1)
Evidence from trace `ad6b4aeed4ef1a13933f0c3f1024a322` (web-react):
- `apps.create` succeeded at 02:51:24.
- `describe_tool workspace.write_files` returned `HTTP 404: NOT_FOUND: no catalog entry`. `workspace.read` returned `UNKNOWN_TOOL`. search_tools never returned any `workspace.*` tool.
- Codex then ran 53 Bash calls. It listed `~/.jenzi*`, `~/Downloads` and `/tmp`, ran `lsof` on other apps' processes (Tovu and DoItForMe), found the Jenzi repo through the server's cwd, read its source and POSTed straight to `/api/tools/call`. It hit "Unsupported import: web/src/main.jsx" and ran Playwright from the repo's node_modules. It timed out at 360s.

5 Whys so far:
1. Why the timeout? Codex worked around missing tools with shell commands.
2. Why were the tools missing? The turn began in the app lobby. `engineToolCatalog(workspace=false)` in `apps/shell/server/project-tools.ts` (`availableIn`) removes every `workspace.*` tool.
3. Why do they stay missing after the app exists? The catalog is fixed when the turn starts, and `apps.create` doesn't bring the new app into the turn's scope.
4. Why does the prompt not cover it? The lobby prompt (`features/chat/src/server/agent.ts` ~217 and ~311) says "React and Expo projects start empty" and offers apps.create, but gives no way to fill the app in the same turn.
5. Root (your job to confirm): this is the app layer. Lobby turns have no create-then-build path.

Fix the structure: when `apps.create` succeeds in a lobby turn, the same turn should gain that app's workspace tools and scope, as if the chat were inside the app. Don't tell the model to use the shell or HTTP. Add a test that checks the turn's tool set after `apps.create` and asserts that `workspace.write_files` and `workspace.read` are present. Also: `how-jenzi-works/references/code.json` lists `workspace.*` without saying they need an open app, so fix that text. If the tools truly can't be added, the turn must end with a clear error and must not fall back to Bash (Jini steward agrees). The phone-expo run also failed on "Browser shutdown exceeded 5s" (bug 3), although the iOS and Android bundles both checked out. both/one-app-two-faces hit a 180s locator timeout, almost certainly from the same cause.

## Bug 2: repair admission refuses after a picker selection (repair)
Result `ADS-memory/.local-artifacts/evals/2026-12-12T03-18-52.299Z-er10kO`: the driver chose the Codex model in the picker, then clicked **Fix it**. The answer was `400 {"error":"The selected engine changed. Refresh and try again."}` after 11.5s.

A real user who picks a model and then clicks Fix it would hit this too. Find where repair admission compares the engine snapshot (search for that error text in `apps/shell/server/api.ts` and the repair path) and why a normal picker change counts as "changed". Fix it so Fix it uses the engine and model currently selected. If the eval driver is the one at fault, for example by not waiting for the selection to persist, fix the driver and say so.

## Bug 3: eval kit, "Browser shutdown exceeded 5s"
In `evals/lib/chat-check.mjs`, shutting down after a passing phone run took more than 5s and failed the case. Make shutdown reliable, for example by closing pages and contexts first and then the browser. Keep the hard watchdog. A slow but successful close shouldn't fail an otherwise good case. Report it as a warning instead.

## Notes
- Codex is the only engine. Keep `blocked-on-jini` classification for `features.skills`. The owner's Mac runs used Jini's temporary PATH shim.
- No tests run locally on the owner's Mac. CI decides. When you're done, list what changed, the `Root:` of each bug and the CI run URL.
