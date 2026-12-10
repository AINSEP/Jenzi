# Jenzi → Jini 0.7.11

**Plan only. Claude reviews before any build.** Evidence is from Jenzi `962f89c` and the published 0.7.11 tarballs. Ship one canonical **Jenzi** surface for native MCP and BYOK: `search_tools`, `describe_tool`, `execute_delegated_tool`, `execute_readonly_delegated_tool`. Vendor-native CLI tools are separate. Keep IDs, scopes, approvals, audit, cancellation, undo, and output evidence. No renderer change. If UI work becomes necessary, reuse Jini/Tovu controls and keep React state in `hooks.ts`.

## 1. Packages and locks

Pin the whole graph to 0.7.11 in one build slice. A scratch pnpm install succeeded with all 30 distinct `@jini-ai/*` names found in manifests/locks, including indirect `oauth` and `protocol`. npm lists **no missing 0.7.11 versions**. Skip unpublished 0.7.10.

| File | Change |
| --- | --- |
| `package.json:33–46` | Retarget the two version-keyed **package extensions** (not the React/Tiptap overrides) and the agent-plugins pin. The published http-kit now declares Express as an optional peer and integrations declares `@cfworker/json-schema` directly. Verify clean installs before dropping redundant extensions. |
| `apps/shell/package.json:37–60` | Bump all 24 pins. Add a direct Zod 4 peer in the shell for the adapter, aligned to repo Zod 4. |
| `features/*/package.json` | Bump all 19 manifests: agent-plugins:13–19, ai-providers:24–32, app-backend:13–19, appearance:16–21, apps:16–18, chat:16–27, design:17–20, integrations:25–31, observability:12–14, plugins:29–39, preview:16–19, secrets:15–19, settings:14–16, shipping:11–19, sidebar-links:14–16, skills:39–46, terminal:15–19, trash:15–19, voice-input:13. |
| `pnpm-lock.yaml:1–33` and all importers | Regenerate with repo-pinned pnpm 9. Verify frozen install and no 0.7.5/0.7.8/0.7.9/0.7.10 Jini entries. |
| `examples/linked-task-list/package.json:19`, `package-lock.json:12,2052–2074` (same directory) | Bump UI; regenerate npm lock including core/protocol, then `npm ci` in a clean copy. The mobile manifest has no Jini pin. Generated React starter inherits the shell pin (`apps/shell/server/starter.ts:2,18–21`); update stale version assertions in `observability-generated.test.mjs:73` and `observability.test.mjs:122`, both under `apps/shell/e2e/`. |

## 2. One adapter and the cut

Use one app-owned adapter, proposed `apps/shell/server/commands.ts` (about 17 lines; shape below). Use structural `input` and `example` for ordinary app commands. Keep valid JSON Schema inputs in place and use `defineCommand` with Zod where useful, e.g. the zero-argument `apps.list` and the internal bridge envelope. Both `defineCommand` and the Zod `createCommandSurface` come from `@jini-ai/mcp/zod`; there is no `commandFromZod`. Do not add a local command type or a Zod conversion wrapper. Keep metadata, keywords, and effective read-only classification when projecting a descriptor; preserve inherited grants and host-only exclusions before projection. Proof: scratch `@jini-ai/mcp/README.md:42–168` and `dist/zod.d.ts:1–28`. Passing raw legacy descriptors suppresses example generation (`dist/server/command-surface-snapshot.js:18–25`), so test the real projection, not a descriptor-only dry run.

```ts
import { COMMAND_SURFACE_GUIDANCE, createMcpHttpHandler } from '@jini-ai/mcp';
import { createCommandSurface, defineCommand } from '@jini-ai/mcp/zod';
import { z } from 'zod/v4';
// Existing shell composition provides Caller, liveView, admitInRun and dispatchInRun.
// liveView excludes internal bridge registrations, including host-only tools.
const command = (d: PublishedDescriptor) => defineCommand({
  ...d, description: d.description ?? d.id,
  input: d.id === 'apps.list' ? z.strictObject({}) : d.inputSchema,
  example: d.inputExample,
});
export const bindCommands = (view: RunView) => createCommandSurface<Caller>({
  commands: { revision: () => view.revision(), list: () => liveView(view).map(command) },
  admit: ({ toolId, context }) => admitInRun(context, toolId),
  dispatch: (call, context) => dispatchInRun(context, call),
});
export const mountCommands = (surface: ReturnType<typeof bindCommands>) =>
  createMcpHttpHandler(surface, { resolveContext: authenticateRun });
export { COMMAND_SURFACE_GUIDANCE };
```

Build once per prepared run view if descriptors can differ by run (same AINSEP ID can have different schemas). Do not combine cross-run browser descriptors into one snapshot. Capture the bearer-authenticated principal/run ID, workspace or lobby, repair and app-entry flags, selected browser revision, installed grants, confirmation delegate and signal **from the host**, never from model inputs. `admit` is effect-free and fails closed on stale/hidden grants; `dispatch` sends checked input to the existing scoped executor and maps genuine denial/error/success without flattening image, paging, audit or approval evidence. Keep input-dependent authorization and host-owned idempotency there. BYOK uses `surface.providerTools` / `surface.executeTool`. Native uses authenticated `createMcpHttpHandler` or `surface.stdioFor({ context })` through confirmed native launch support. Use one surface instance for all calls in that view; bump its revision on a successful add/remove/swap, and reject stale grants or a failed refresh before discovery or dispatch. No direct model tool IDs or separate browser MCP server.

| Area | Keep / delete / shrink | Approx. net lines |
| --- | --- | ---: |
| `features/chat/src/server/agent.ts:52–59,98–103,166–193,495–527,575–583` | Delete the identity catalog builder and native/BYOK meta-tool roster instructions; use Jini guidance. Shrink `bindHostedTools` to prepare and pass the host view. Keep the executor, audit, repair allowlist, confirmations, journaling, extension approval and events. Apply the same scope rules on native and BYOK. | −24 to −32 |
| `apps/shell/server/ainsep-bridge.ts:16–78`, `apps/shell/server/daemon-http.ts:31–59` | Shrink first. Remove the duplicate search/describe merge (21–46) once the same run's browser and app descriptors feed the surface. Route browser IDs to existing checked browser execution, retaining origin/bearer/body limits, read-only gating, cancellation, failed-refresh behavior and teardown. Retire the legacy HTTP rewrite only when the equivalent native mount is proven. Jini's `bindBrowserBridgeTools` is a candidate, not a drop-in; README:194–214 uses candidate sessions and grant review. | −25 to −35 now; up to −78 after cutover |
| `apps/shell/server/composition/installed-extension-tools.ts:24–73,75–117` | Shrink the discovery cache and forwarding getters only where the versioned provider replaces them. Keep the registration guard if `registerInstalledSkillTools` still needs it, plus owner-only reads, ready barriers, live revocation and exact federation approval. | −6 to −14 |
| `features/ai-providers/src/turn.ts:21–50` and `features/chat/src/server/ports.ts:76–84` | Shrink direct `registry.list` and handwritten tool-result conversion. Keep provider credential/selection, event mapping, secret/PII redaction (including text blocks/structured outputs), numeric diagnostic exception and upstream error handling. | −5 to −9 |
| Adapter and existing bridge/port wiring | About +17 adapter lines and +10–20 mount lines if Jini supplies the missing native binding. | +27 to +37 |

Expected net about **−30 to −65 production lines** for the plumbing before tests, schemas/examples, and lockfiles. More deletion is contingent on the native cut. Keep domain guidance on approval/workspace behavior; replace wrapper-name discovery and paging copy (`apps/shell/server/agent-guidance.ts:69,154`, `ainsep-tools.ts:123`, `project-tools.ts:83`) once equivalent behavior exists. Replace wrapper messages, not guidance content or result-landing behavior.

## 3. Breaking changes and examples

- **No schema.** The two checked-in schema-less Jenzi chat registrations are `jenzi.bridge_read` and `jenzi.bridge_action` (`apps/shell/server/ainsep-tools.ts:188–203`). Give both a closed outer object with required `id: string` and `arguments: object`; the nested arguments object stays open for the browser descriptor's own validation. Examples `{"id":"ainsep.browser_snapshot","arguments":{"tabId":27}}` and `{"id":"ainsep.browser_open","arguments":{"url":"https://example.org/"}}`. They stay internal. Omitted schemas reject every field with `invalid_command_arguments`; explicit bare `{type:'object'}` stays open. No other missing schemas in the declared lobby/workspace/entries/memory catalogs or AINSEP fixtures. `tool_gaps_list` has an explicit empty schema (Jini daemon `dist/host/tool-gaps.js:5–13`); remote browser entries without an object schema are already dropped (`ainsep-tools.ts:97–105`).
- **Quarantine.** In scratch, 0.7.11 `assertCommandSurface` passed its behavior fixture and the roster check. The companion production-schema pass used Core's published `createCommandValidation(...).inspectCommand` with MCP's same JSON Schema compiler on 109 catalog/fixture rows plus the two gates. It found the 35 declared IDs and 5 distinct browser IDs below, and validated their proposed examples without executing handlers. Missing examples block execution even if search still shows a hit; reject unavailable first-party commands in CI. Schema-level examples count when valid. Author examples next to schemas and set usage notes to replace sample IDs/URLs with values from current listings. For loaded skills/plugins/federated tools, inspect actual descriptors after every refresh and admit only valid contracts. Dynamic installations are not a finite inventory; this is a checked-in/fixture list. Jini gap if needed: no public standalone `exampleFromJsonSchema` export; use built-in validation/generation, never synthesize sensitive examples locally.
- **Host-only.** No `terminal.create` or `daemon.db.inspect/verify/vacuum` opt-in for Jenzi chat. The real PTY is host/UI-only (`features/terminal/src/server/index.ts:21–26`, `apps/shell/server/composition/slices/terminal.ts:16–25`). Keep the owner-approved `workspace.terminal` open/close/interrupt intent (`project-tools.ts:105–106,569–574,650–654`). Backend tools are scoped app operations, not generic database administration (`project-tools.ts:120–126,737–741`). Assert the underlying host actions still work and never leak into model discovery.
- **Moved import.** Only `apps/shell/server/ainsep-tools.ts:4,111` imports/uses `createSearchEnricher`; move to `@jini-ai/core/tool-catalog-memory` if retained during cutover, or drop it with the duplicate browser index. `features/chat/src/server/agent.ts:52–59` has an inline identity enricher, not a moved import.

| Source and affected commands | Planned input examples (illustrations, never execute as-is) |
| --- | --- |
| `features/plugins/src/tools.ts:20–38` — `plugins.enable`, `plugins.disable`, `plugins.remove` | Each `{"id":"example-plugin"}`. |
| `features/agent-plugins/src/tools.ts:17–29` — `agent_plugins.read_skill`, `agent_plugins.enable`, `agent_plugins.disable`, `agent_plugins.uninstall` | Each `{"id":"ui-ux-design"}`. |
| `features/skills/src/tools.ts:11–21` — `skills.files`, `skills.remove`, `skills.set_enabled`, `skills_install` | Files/remove `{"toolId":"skill_release_notes"}`; toggle adds `"enabled":true`; install `{"githubUrl":"https://github.com/example/example-skills/tree/main/skills/release-notes"}`. |
| `apps/shell/server/project-tools.ts:59–61,90–100,107–109` — `apps.delete`, `secrets.delete`, `trash.purge`, `workspace.undo_turn` | `{"id":"app-example"}`, `{"id":"secret-example"}`, `{"ids":["trash-example"]}`, `{"turnId":"turn-example"}` respectively. `trash.restore` currently generates an empty list; author a useful nonempty example separately, not a measured quarantine. |
| `features/ai-providers/src/settings.ts:20–34,78` — `settings_set_value` | `{"namespace":"core.execution","key":"mode","scope":"workspace","value":"local-cli"}`. |
| `features/integrations/src/tools.ts:19–39,106–121` — `external_mcp_save`, `external_mcp_probe_connection`, `external_mcp_delete` | Save `{"id":"example-mcp","url":"https://example.org/mcp","transport":"streamable_http","authMode":"none","allowedToolNames":"","writeAllowedToolNames":""}`; probe `{"id":"example-mcp"}`; delete `{"serverId":"example-mcp"}`. |
| `features/shipping/src/server/operations.ts:15–18` — `shipping.push` | `{"planId":"plan-example"}` from a reviewed plan; retain exact confirmation. |
| `features/design/src/server/tools.ts:21–32` — `design.board.remove`, `design.board.open` | Each `{"boardId":"board-example"}`. |
| Same — `design.screen.add`, `design.screen.update`, `design.screen.duplicate`, `design.screen.remove` | Add `{"boardId":"board-example","title":"Example screen","frame":"phone","html":"<main>Example</main>"}`. Update/duplicate/remove `{"boardId":"board-example","screenId":"screen-example","revision":1}`; update adds `"title":"Updated screen"`. |
| Same — `design.screen.read`, `design.image.read`, `design.screen.capture`, `design.undo_turn`, `design.sketch.add` | Read `{"boardId":"board-example","screenId":"screen-example"}`; image `{"boardId":"board-example","assetId":"asset-example"}`; capture `{"screenId":"screen-example"}`; undo `{"boardId":"board-example","turnId":"turn-example"}`; sketch `{"boardId":"board-example","kind":"note","x":0,"y":0}`. |
| `features/app-backend/src/server/tools.ts:10–14,39–49,70–78` — `collections_entry_create`, `collections_entry_update`, `collections_entry_publish`, `collections_entry_unpublish` | Create `{"type":"article","slug":"example","title":"Example"}`; update/publish/unpublish `{"id":"entry-example","expectedVersion":1}`; update adds `"title":"Updated example"`. Use current type/ID/version. |
| `apps/shell/e2e/fixtures/ainsep-bridge-descriptors.json:3–8,16–21` — `ainsep.browser_open`, `ainsep.browser_snapshot`, `ainsep.browser_extract`, `ainsep.browser_upload`, `ainsep.browser_screenshot` | Open `{"url":"https://example.org/"}`; snapshot/screenshot `{"tabId":27}`; extract `{"tabId":27,"fields":[{"name":"pageTitle","kind":"title"}]}`; upload `{"tabId":27,"ref":"00000000-0000-4000-8000-000000000001:1","fileIds":["00000000-0000-4000-8000-000000000002"]}`. Validate the actual Chrome/Firefox schema, use live shared-tab refs, and preserve write/handoff policy. |

## 4. Proof and acceptance sequence

1. Start with a failing AINSEP assertion in `apps/shell/e2e/ainsep-bridge-regressions.test.mjs:55–132`: a read and write each forward the nested browser envelope, dispatch exactly once, and invalid fields or a readonly write dispatch zero times. Scratch red using the actual unmodified gate descriptors against 0.7.11: “`[jini:invalid_command_arguments] Correct the nested input and retry.`” for both, with `/id` and `/arguments` unknown (1 pass, 2 fail). Scratch green with only the proposed in-memory schema and examples: “`pass 3`, `fail 0`” twice. Also proved bare object openness. These are contract probes, not an implemented Jenzi fix. **Root (app):** the gate registrations omitted their actual input contract; the old gateway accepted it implicitly.
2. Add one file, `apps/shell/__tests__/command-surface.test.ts`. Follow README:130–136. Mount a `createCommandSurfaceFixture({ context })` through the real native and hosted binding seam and call `assertCommandSurface(subject, { fixture })` for full behavior and dispatch counts. Run the same roster assertion on actual lobby, workspace, repair, entries, installed, and browser views. Supplement with Core inspection of **production** projected descriptors (no unavailable first-party command), admitted vs denied discovery/dispatch, browser revision swaps, and deregistration. Pin exactly four names on every call/turn, no publication after describe, correct approval counts, and paged/image results. A roster-only call to the helper does not prove availability.
3. Run one file at a time in `apps/shell/e2e/`: `ai-tool-coverage.test.mjs:55,176,202` (gateway-wrapped BYOK tests, same local IDs), `tool-parity.test.mjs:36,76,116` (all mapped controls), `ainsep-bridge-regressions.test.mjs:55,77,98,132` (handoff, annotations, refresh, search), `browser-intent.test.mjs:9` (plain language), `skills.test.mjs:183–242` and `integrations.test.mjs:126–196,318–377` (refresh, grant, revocation, human approvals), `show-the-result.test.mjs:48,157,177` (caller-only landing and exact native roster replacing the loose cap), and `cross-page-evals.test.mjs:193,435` (end-to-end workflow and no policy regression). Re-run changed failing tests green twice. Move the existing coverage for paging onto its supported delegated route, do not delete the behavior check. Preserve no-provider fixture setup.
4. Cloud runs use `TMPDIR`, `JENZI_TEST_SCRATCH_ROOT`, and `PLAYWRIGHT_BROWSERS_PATH` under `/workspace`, `JENZI_CDP_PORT=off`, and `HOME=/workspace/cloud-home` on every Node test command. Use repo-local ignored scratch and `JENZI_E2E_REPO_LOCAL=1` where required (`action-fixture.mjs:19–26`), and the explicit preview port range for cross-page fixtures. Final gates `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 reviewed findings, no allowance changes). On the unmodified branch both gates passed, along with AINSEP bridge regressions (4/4) and AI tool coverage (4/4). No migration tests or real provider run were claimed.

## 5. Real chat check after implementation

On the owner's machine, use their authenticated Jenzi profile, choose a real BYOK model in Settings → AI agent, open `/agent-chat`, and start a new conversation. Send this exact message for one run:

> Stay on this page and do not modify anything. Use search_tools to find the read-only command that lists existing Jenzi apps. Use describe_tool on the matching command to verify its inputs, then call it through execute_readonly_delegated_tool. Report the app names (or say the list is empty). Do not substitute a guess or a native file read.

Check the provider request and sanitized turn trace for exactly the four Jini meta tools, then search → describe `apps.list` → readonly execute `{"toolId":"apps.list","input":{}}` once, with the UI reply matching the Apps list (`project-tools.ts:69`). Keep the owner-run UI check on desktop for now. Cloud has no configured provider credential or allowed Anthropic/OpenAI API host. Cloud can run scripted tests; a real BYOK UI run there needs an approved endpoint and an authorized credential. For the native cut, repeat the same prompt in an authenticated local Claude/Codex session and check the MCP roster, then do the browser-switch fixture before considering the legacy bridge removable.

## 6. Jini gap to review before implementation

**Jini gap: a standard-surface mount for authenticated native assistant-host runs that retains paging without extra top-level tools.** The stock native launcher (`apps/shell/server/mcp-observer.mjs:4–24`) uses Jini `serve`, whose 0.7.11 `dist/bin/serve.js:176–201` calls `assembleRunToolHost`. That host installs `wait_for`, enables result paging, can expose run helpers, and describes dynamically published tools (`dist/server/run-tool-host.js:14–29,49–63,88–102`); `assertCommandSurface` calls for exactly four. Baseline coverage actually saw `wait_for`, `read_tool_result`, and run helpers; `ai-tool-coverage.test.mjs:133–149` proves existing paging on an oversized read. Do not silently drop paging, bolt a fifth meta tool onto the surface, or claim stock `serve` is already migrated. First prove the existing public authenticated mount works with each native launcher and keeps paging reachable as a delegated command; if not, request a Jini-owned assistant-host mount/forwarder and delegated result-page binding. Land the strict native cut only after that gate.

**5 Whys draft.** (1) Why does the native roster fail the four-tool check? Stock run assembly adds helper/direct publication. (2) Why is that assembly in play? Jenzi's observer delegates to the stock run-scoped binary. (3) Why can't we swap in the BYOK binding directly? The native stdio process shares neither the caller state nor the run-local executor in memory. (4) Why not just remove extra tools? Jini ties authenticated result paging to the old tool-server composition. (5) Why is this app glue today? There is no verified public native assistant-host binding that composes the new surface with those authenticated run services. **Root: native assistant-host transport and result paging are coupled to the legacy run tool roster. Layer: Jini.** For a confirmed bug, capture red first, then two greens and a `Root: …` line in the fix commit.

### 6a. Phase B addendum (Jini 0.7.12, 2026-12-10): the gap is closed in code, so plan the native cut

**Verdict: yes, proved by code reading, needs CI.** The public authenticated four-tool HTTP mount can page an oversized delegated result if the host passes `resultScope`. The evidence is in the 0.7.12 `@jini-ai/mcp` dist:
- **The handler calls the surface with the authenticated context.** `createMcpHttpHandler` resolves the caller (`server/adapters/mcp-http-handler.js:79–90`) and calls `surface.call(required, { context })` (`:45–47`).
- **The surface keys the page store by the host's scope.** `createCommandSurface` builds that store with `scopeOf: host.resultScope?.(context)` and `delegated: true` (`server/command-surface.js:71–74`). Its dispatch projects every command result through the store (`:86–87`).
- **The pointer and its read stay on the four tools.** A result over 12,000 chars (`server/tool-result-pages.js:3`) becomes an `execute_readonly_delegated_tool({"toolId":"read_tool_result",…})` pointer (`:139–143`). The read-only gateway forwards to `options.dispatch` (`server/tools/delegated-tool.js:184–186`), which serves `read_tool_result` from the same scoped store (`command-surface.js:82–84`). No fifth tool is added.
- **The scope is caller- and run-bounded.** Without `resultScope`, the HTTP path has no bound scope (`command-surface.js:99`), so results stay inline and are never paged (`tool-result-pages.js:81`). The type says so too (`server/command-surface-types.d.ts:110–111`). Store limits are 32 scopes × 32 pages, 2M chars per scope and 8M in all (`tool-result-pages.js:4–7`).

**The cut.** Each native Claude/Codex run gets a Jenzi-served `createMcpHttpHandler` mount. Its bearer is the run token, and `resultScope` = the authenticated principal + run ID. Both come from the host, never from model input. No new helper is needed: the adapter from §2 also supplies `resultScope`.
- **Deletes:**
  - `apps/shell/server/mcp-observer.mjs` (stock `serve` → `assembleRunToolHost` with `wait_for` and run helpers), including its stdout initialize-receipt hook. Move the receipt to the mount's first authenticated request.
  - The search/describe catalog overlay in `apps/shell/server/ainsep-bridge.ts:21–46`, and the legacy rewrite in `daemon-http.ts`, once browser descriptors feed the same surface.
  - The native roster and paging copy in `features/chat/src/server/agent.ts`, `agent-guidance.ts:69,154`, `ainsep-tools.ts:123` and `project-tools.ts:83`. Use `COMMAND_SURFACE_GUIDANCE` instead.
- **Keeps:** the `ainsep-tools.ts:170–179` re-attach of authored `inputExample`/`usageNotes`. The 0.7.12 describe still drops both: registry `tool-catalog-builder/query.js:92–95`, daemon `http/tool-catalog.js:44–90`.

**Proof sequence (CI, one file at a time):**
1. Red first. Make an oversized read through the native mount; it must come back as the `read_tool_result` pointer, which fails until the cut. Move the `ai-tool-coverage.test.mjs:133–149` paging check onto this route, keeping the check itself.
2. Follow `nextOffset` to null through `execute_readonly_delegated_tool` and get the exact text back. A second run, or another caller, gets "Saved result is unavailable".
3. `assertCommandSurface` on the native roster: exactly the four tools, with no `wait_for` or run helpers. Then run `show-the-result.test.mjs` with the exact native roster, `ainsep-bridge-regressions.test.mjs`, `tool-parity.test.mjs` and `browser-intent.test.mjs`. Rerun changed tests green twice.
4. The owner runs the §5 prompt in one authenticated local Claude session and one Codex session, plus the browser-switch fixture. Only after that, delete `mcp-observer.mjs` and the overlay.

### 6b. Phase B review (2026-12-10): the §6a native cut is blocked on a Jini seam; nothing is deleted yet

**Second opinion: Gemini 4 Neon (High), plan mode, 2026-12-10. It agrees: pick "file the Jini gap, land contract tests only" and treat no §6a deletion as safe now.** Prompt and full answer: the helper scratchpad `neon-phase-b.md` / `neon-phase-b.out` (not kept). The Programmer reached the same verdict independently from the dist code. There is no material disagreement.

**Why §6a cannot be built on the public 0.7.12 API (evidence in `node_modules/.pnpm/@jini-ai+daemon@0.7.12*/…/dist`):**
- **No credential or tool view for a Jenzi mount.** `prepareHttp` is called with only `{runId}` plus launch flags (`agent-executor/http-mcp.js:71`). The run bearer is minted inside the host for stdio only (`host/index.js:24`, `run-credentials.js`). `createAssistantHost` returns `{daemonUrl, scopeOf, lifecycle, toolIds, capabilities, startTurn, close}`, so `toolViews` stays private (`host/index.js:113–123`). A Jenzi `createMcpHttpHandler` cannot authenticate to the bridge's delegated route (`host/bridge.js:40–57`). It also cannot reach the run's tool view, which carries attempt audit, `prepareRun` release, federated approval, `tool_gaps_list` and read-only attenuation. A parallel Jenzi executor would drop all of those.
- **Not in the public type.** The host's `mcp.launch` is a `Pick<…>` without `prepareHttp`/`httpPolicy` (`host/ports.d.ts:131`). It works at runtime only through the `...launch` spread.
- **Antigravity stays on stdio.** Its def has no `mcpHttp` (`agent-runtime/dist/defs/antigravity/index.js:336`). `agy-setup.ts` persists `mcp-observer.mjs` into the user's Gemini MCP config behind an approval hash. So `mcp-observer.mjs`, the overlay and the receipt timing (`JENZI_MCP_RECEIPTS`) stay even after a Claude/Codex cut. `httpPolicy: 'required'` would hard-fail Antigravity.
- **Option C (stdio `surface.stdioFor`) also fails.** `createCommandSurface` needs a full descriptor list up front, and the bridge serves only search, `:id` and describe-batch (`http/tool-catalog.js:115–119`). Browser descriptors also refresh asynchronously, while live commands are read synchronously (`@jini-ai/mcp dist/server/command-surface-snapshot.js:144`).

**Hidden changes the cut would bring (owner decision when it lands):**
- Native agents lose `list_agents` (asserted in `ai-tool-coverage.test.mjs`), `wait_for`, `check_messages` and the `jini://site-guide` resource.
- Paging moves from a top-level `read_tool_result` to `execute_readonly_delegated_tool({"toolId":"read_tool_result",…})`.
- The gateway result shape changes from `{executionId,status,output}` to a plain `okResult`.
- Concrete tools are no longer published after describe.
- Every stdio fixture must be rewritten: `claude.mjs`, `codex.mjs`, `plugin-claude.mjs`, `mcp-tool-roster.mjs` and `ainsep-bridge-client.mjs`.

**Corrections to §6a copy targets:**
- `agent.ts` already has no native roster wording; BYOK uses `COMMAND_SURFACE_GUIDANCE`.
- `agent-guidance.ts:69,154` are domain plugin pointers. `COMMAND_SURFACE_GUIDANCE` does not replace them.
- `ainsep-tools.ts:123` is `createSearchEnricher`; the guidance is at `:135`.
- §6a missed `apps/shell/server/guides/how-jenzi-works/skills/how-jenzi-works/SKILL.md:31`, which repeats the `read_tool_result` wording at `project-tools.ts:83`.
- The `ainsep-tools.ts:170–179` re-attach and the `turn.ts` `safe()` numeric-PII reviver both stay.

**What landed instead (tests are written first and run in CI):**
1. `apps/shell/__tests__/command-surface.test.ts` proves §6a proof steps 1–2 on Jenzi's adapter through the real `createMcpHttpHandler`:
   - An unknown bearer gets 401.
   - `tools/list` returns exactly the four meta tools.
   - An oversized read returns the `read_tool_result` pointer through the read-only gateway.
   - Following `nextOffset` to null returns the exact text.
   - Another run gets "Saved result is unavailable". There is one dispatch.

   `bindCommands` now accepts the host's `resultScope`. That is the seam the eventual mount needs.
2. **A dead-tool fix.** Native runs advertised `start_run`/`get_run`/`cancel_run`, which POST `/api/runs`, but the Jenzi bridge mounts no run routes (`daemon-http.ts`, `host/bridge.js:44–58`). `agent.ts` now passes `runManagement: false`. `ai-tool-coverage.test.mjs` asserts the three are absent. **Root:** the host defaults run management on (`host/index.js:22`), and Jenzi never opted out of routes it does not serve. **Layer:** app.

**Jini gap (filed in the shared-lessons inbox):** `createAssistantHost` needs a host-owned four-tool command-surface mount. It must:
- serve HTTP for `mcpHttp` CLIs and a matching stdio mode for Antigravity;
- dispatch through the run's `toolViews`;
- bind `resultScope` to principal + run;
- provide a live-descriptor hook for AINSEP browser swaps;
- carry an explicit decision on `list_agents`/`wait_for`.

Until that ships, §6a stays planned and `mcp-observer.mjs` and the overlay stay.
