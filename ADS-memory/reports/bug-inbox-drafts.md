# Historical Jenzi bug drafts. Current records are in the private lessons tracker (JPL); see CLAUDE.local.md.

### [Jenzi] Approved source push has no visible receipt (2026-12-08)
- **Prompt/flow:** Dashboard → Design → visible repaired Preview → Secrets → Ship, Deny once and then Allow.
- **Failed:** `shipping.push_plan({repo:"octo/backups"})` and `shipping.push({planId:…})` returned a successful commit and updated one fake ref. “Approved repaired revision reached the fake branch but no source-push receipt was visible.”
- **Cause:** UI not refreshed. The delegated result does not independently update Ship’s receipt UI.
- **Generic fix:** Project an approved operation’s terminal receipt to the originating window and verify its destination and revision against the durable result.
- **Applied:** Reproducer in Jenzi ea652f4. **Not affected:** n/a
- **Status:** OPEN

### [Jenzi] Native CLI inventory waits for the full batch (2026-12-08)
- **Prompt/flow:** Open Settings → AI agent while the sandboxed Claude `--version` is held and other fixture CLIs are available.
- **Failed:** “The ready Codex row is not visible while the real Claude version probe is in flight.” Warm reuse, interrupted request recovery via Rescan and the controls were tested separately.
- **Cause:** `features/chat/src/server/agent.ts` inventory awaits one `detectAgents` batch, and `features/ai-providers/src/react/hooks.ts` projects only the completed array.
- **Generic fix:** Stream individual readiness with generation-bound cancellation, a reusable completed cache and an explicit Rescan action.
- **Applied:** Reproducer in Jenzi f2559bc. **Not affected:** n/a
- **Status:** OPEN

### [Jenzi] Inventory cannot name the blocked native CLI probe (2026-12-08)
- **Prompt/flow:** Hold the synthetic Claude `--version` executable at the real process boundary during `agent.inventory({rescan:false})`.
- **Failed:** “A real Claude --version subprocess is blocked but inventory does not name that phase.”
- **Cause:** `features/chat/src/server/agent.ts` calls Jini’s native runtime without per-phase progress; shell startup tracing does not observe CLI discovery inside the runtime.
- **Generic fix:** Publish nonsecret per-engine version/help/auth/model timing and distinguish queued work from an executing probe.
- **Applied:** Reproducer in Jenzi f2559bc. **Not affected:** n/a
- **Status:** OPEN

### [Jenzi] The reply stream cannot reattach after client timeout (2026-12-08)
- **Prompt/flow:** Start a reply with one safe scripted `apps.list({})` held until the test releases it.
- **Failed:** `agent.reply` returned SSE headers promptly but no durable run ID before the client deadline; the test did not resend the prompt.
- **Cause:** `apps/shell/server/api.ts` ties the streamed reply to one request; `features/chat/src/react/hooks.ts` explicitly projects restored in-flight messages as canceled.
- **Generic fix:** Separate start from follow. Persist an idempotency key and stable run ID before streaming and allow reattachment without another launch.
- **Applied:** Reproducer in Jenzi 7ef466b. **Not affected:** n/a
- **Status:** OPEN

### [Jenzi] Chat renders level-four Markdown as raw markers (2026-12-08)
- **Prompt/flow:** Script one local reply with `#### Before Sending (Checklist)` and a plain list; no tool calls.
- **Failed:** “Jini rendered the level-four heading as raw Markdown instead of a heading.”
- **Cause:** `@jini-ai/chat@0.7.8/dist/react/components/Markdown.js:111` recognizes only levels 1–3, also used by Jenzi’s dock.
- **Generic fix:** Render all six heading levels semantically without expanding HTML/script handling.
- **Applied:** Reproducer in Jenzi 7ef466b. **Not affected:** n/a
- **Status:** OPEN

### [Jenzi] Prefixed InfoTip wrappers lost assistant menu flex rules (2026-12-08)
- **Prompt/flow:** Open the real Assistant Settings menu and inspect the mounted shared Jini wrappers.
- **Failed:** “The visible InfoTip wrappers lost the assistant menu’s spacing and flex rule”; every tested wrapper had computed `flex-shrink:1`.
- **Cause:** `apps/shell/src/styles/assistant.css:105` and `:109` targeted the old unprefixed class.
- **Generic fix:** Update host selectors when the shared widget contract changes, and check computed layout of mounted wrappers rather than matching CSS text.
- **Applied:** Jenzi 7ef466b. **Not affected:** n/a
- **Status:** FIXED-IN-Jenzi

### [Jenzi] Catalog audit confused private browser adapter IDs with model tools (2026-12-08)
- **Prompt/flow:** Compare each assembled registry descriptor to live `describe_tool({id:…})` and call it in scope.
- **Failed:** `jenzi.bridge_action` returned `HTTP 404: NOT_FOUND: Tool not found.` The assertion initially called that advertised-but-unreachable.
- **Cause:** harness bug. The browser bridge intentionally suppresses its internal gate IDs, and the fixture initially tried to delegate `describe_tool` instead of calling the advertised wire method.
- **Generic fix:** Audit model-facing catalog, private routing gates and wire roster separately. Verify gate hiding and real direct description calls.
- **Applied:** Jenzi 7ef466b. **Not affected:** n/a
- **Status:** FIXED-IN-Jenzi

### [Jenzi] First agent implementation tried reading a nonexistent entry file (2026-12-08)
- **Prompt/flow:** Create an empty React app via the dock and ask to read before writing.
- **Failed:** `workspace.read({path:"src/main.jsx"})` returned `HTTP 400: BAD_REQUEST: File not found in this project.`
- **Cause:** harness bug. The script assumed creating an empty project also created a source entry.
- **Generic fix:** Inspect the project file list before selecting a read target, and distinguish initial scaffold creation from editing an existing file.
- **Applied:** Jenzi ea652f4. **Not affected:** n/a
- **Status:** FIXED-IN-Jenzi

### [Jenzi] Source backup cannot publish a site or open a PR (2026-12-08)
- **Prompt/flow:** Search for public publishing and PR creation in the real run catalog.
- **Failed:** `search_tools` returned unrelated or source-management hits. `shipping.push` only updates the saved private repository’s existing default branch and supplies neither public URL nor PR.
- **Cause:** missing tool. Source backup is the only bundled GitHub write surface.
- **Generic fix:** Expose distinct, reviewed operations that return the requested durable receipt, and never substitute a private source push.
- **Applied:** Gap documented by Jenzi 7ef466b. **Not affected:** n/a
- **Status:** OPEN

### [Jenzi] Linked and Expo Preview dependencies cannot be added (2026-12-08)
- **Prompt/flow:** Ask to add a Preview dependency to a Linked app.
- **Failed:** `search_tools` ranks `workspace.add_package` first; the tool contract explicitly supports React only. No package fetch or write was attempted.
- **Cause:** missing tool for the named workspace platforms.
- **Generic fix:** Scope discovery to applicable project capabilities and provide a reviewed platform-specific dependency flow if supported.
- **Applied:** Gap documented by Jenzi 7ef466b. **Not affected:** n/a
- **Status:** OPEN

### [Jenzi] MCP advertises list_agents but the run bridge returns HTTP 404 (2026-12-08)
- **Prompt/flow:** From a scripted local CLI MCP session, list tools then call the advertised agent-list operation in lobby, workspace and opted-in entries scopes.
- **Failed:** `tools/list` advertises `list_agents`; `tools/call({name:"list_agents",arguments:{}})` returns `HTTP 404` in all three scopes.
- **Cause:** missing tool. The Jini wire roster includes the operation, but the Jenzi run bridge does not expose its `GET /api/agents` target.
- **Generic fix:** Wire the least-privilege registration read in the intended scope, or remove the unavailable operation from that scope’s advertised wire roster.
- **Applied:** Unmasked failing gate in Jenzi 7ef466b. **Not affected:** Hosted adapter has no native MCP roster.
- **Status:** OPEN

### [Jenzi] Hosted audit read the wrong side of the adapter contract (2026-12-08)
- **Prompt/flow:** Compare native and hosted projections and execute the same synthetic Memory read.
- **Failed:** `agent.reply` returned `event: error` because the scripted hosted adapter consumed `required.tools`, which was undefined. The adapter never reached the requested Memory call.
- **Cause:** harness bug. Jini passes the provider-formatted roster and executor in the adapter’s optional ports, separate from message and event inputs.
- **Generic fix:** Use the real provider-facing adapter signature and wire names and assert a meaningful typed effect, not a fake success response.
- **Applied:** Jenzi 57f1cdb. **Not affected:** native MCP route.
- **Status:** FIXED-IN-Jenzi

### [Jenzi] The synthetic Antigravity executable crashed before its native receipt (2026-12-08)
- **Prompt/flow:** Native receipt suite, approve the isolated Antigravity fixture and ask it to edit one scratch file.
- **Failed:** The scripted `agent.reply` emitted `error`, not `end`, before any native Edit receipt. Running the fixture’s module pattern in Node 24 reproduced `ReferenceError: require is not defined in ES module scope`.
- **Cause:** harness bug. The launcher fixture begins with an ESM import and the Edit branch appended CommonJS `require` calls.
- **Generic fix:** Keep an extended executable fixture in the same module format as its base. Assert a terminal event, exact file edit and approved Undo rather than counting launch as coverage.
- **Applied:** Jenzi 4a68f58. **Not affected:** real Antigravity and the separate scripted Claude and Codex launchers.
- **Status:** FIXED-IN-Jenzi

### [Jenzi] The public authenticated command mount cannot page a delegated result (2026-12-09)
- **Prompt/flow:** Authenticate a synthetic caller, list the four tools, read a 64 KiB command result, and try the read-only gateway with `toolId: "read_tool_result"`. [Minimal proof](proofs/jini-0711-authenticated-paging.md).
- **Failed:** The mount returned all 65,536 bytes inline without a cursor; the delegated page call returned “This command is unavailable for this caller.” Stock assistant-host assembly still enables result paging.
- **Cause:** Jini gap. **5 Whys:** (1) The four-tool HTTP mount has no page binding. (2) Its stateless adapter forwards surface results directly. (3) The pager lives in the stock MCP tool server, not in the command surface. (4) The stock run assembly registers its reader as a separate tool. (5) The public run transport does not compose authenticated page storage with delegated commands.
- **Root:** Native assistant-host transport and result paging are coupled to the legacy tool roster. **Layer:** Jini.
- **Generic fix:** Provide a public standard assistant-host binding with per-run authenticated paging, accessible through the read-only gateway without adding a fifth model tool.
- **Applied:** Proof only. **Not affected:** Jenzi's stock native `serve` path remains in use.
- **Status:** OPEN
