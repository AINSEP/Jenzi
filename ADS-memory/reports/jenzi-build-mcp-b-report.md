# Jenzi Integrations round B

Inputs: skills-integrations.md through the Coordinator follow-up and tovu-04 replies, tovu-reuse-map.md §b, Jini CAPABILITIES.md and published 0.7.8 dist, and the Skills A report. OAuth and local commands are out of scope. Test transport is allowed only for the injected fixture origin.

| Step and named tests | Baseline RED | Verification |
|---|---|---|
| 5 · HTTP save/restart/probe/admissions/grants/off/delete and guarded loopback | “PUT MCP/round-b should return 200” (404); then the same test got 400 because generic PII redaction rejected the fixture IP. | Both passed after using Jini credential-only redaction. |
| 5 · HTTP owner boundary and invalid transport/sign-in | “PUT MCP/round-b should return 403” / “…should return 400” (both 404). | Both passed. |
| 6 · Claude discovery, one call, revocation and resumed turns | “Granted MCP tool is missing from chat discovery”. | Passed. |
| 6 · Claude approval, denial and stale-grant revocation | “Protected external tool must request owner approval” (0). | Passed. |
| 6 · Codex and Antigravity execution bridges | “hits.find is not a function” on Codex's absent tool result; “Antigravity did not reach the granted external tool” (UNKNOWN_TOOL). | Both reached the fixture once. Codex passed in the final batch. Antigravity returned `event: error` instead of `event: end` during that batch and passed the gated targeted retry with no product change. |
| 7 · owner browser flow | “waiting for getByRole('button', { name: 'Add server', exact: true })”; then page recovery fallback, then no tool picker checkbox. | Page, add, probe, grant, reload, off, cancel and confirm passed together in ui-picker.log before the final visual/freshness assertions. Tovu's FetchQueryProvider and AdminKit slots were reused. |
| 7 · Tools layout and fresh diagnostics after add | “Tools needs Tovu’s flex layout and opaque surface, and admissions must refresh after saving” (`dialogLayout: 'block row', dialogOpaque: false, staleAdmissions: true`). | Passed in round-b-final.log with Tovu's shared dialog chrome and Jini query invalidation. |
| 7 · AI list, probe/admissions, and first add/edit/grant approvals | “UNKNOWN_TOOL: There is no tool named \"external_mcp_list\"” and “…\"external_mcp_probe_connection\"”; “Adding an MCP server must request owner approval” (0). | All passed. The populated list now checks the owner's extra `builtIn: false` UI field separately and compares the full stored row with chat. |
| 7 · AI delete | “Removing an MCP server must request owner approval” (0). | Passed, deny retains the row and confirm deletes it. |
| 9 · MCP parity and calling-window navigation | “external_mcp.open must have a live parity mapping” (undefined); open_page reached route but not the Integration heading. | Both chat scopes passed. The existing Skills/Integrations open_page test passed in ui-provider.log with the other window unchanged. |

All 15 focused checks passed across `round-b-final.log` (13/15) and `final-two.log` (2/2). Earlier reds are in red-5-7-9.log, routes-green-chat-red2.log, management-red.log, remove-red.log, ui-diagnose.log and ui-picker.log.
Typecheck: `pnpm --filter @jenzi/integrations typecheck` and `git diff --check` passed. Shell-wide typecheck remains red in adjacent provider, App Backend, desktop, and Observability work, with no remaining errors in the Round B changes.

## Files and reuse

- features/integrations/src/{scope,store,schema,index}.ts — Tovu does roster persistence and vault binding via apps/website/src/features/external-mcp/{external-mcp-store,external-mcp-repo.sqlite,external-mcp-vault}.ts and platform/db/migrations/0012_secrets_vault.ts; Jini has mcp/federation/hosted, db/kernel/sqlite, db/secrets-vault, and platform credential/sealer ports.
- features/integrations/src/federation.ts and apps/shell/server/{agent.ts,composition/installed-extension-tools.ts} — Tovu does the one-registry lifecycle via apps/website/src/assistant/{installed-extension-tools,external-mcp-federation-runtime,external-mcp-connection-source,external-mcp-roster-change,external-mcp-call-confirmation,byok-tool-surface}.ts and guarded HTTP via server/runtime/composition/outbound-http.ts; Jini has the registrar, roster bus, runtime, approval review and guarded fetch. No second extension registry.
- apps/shell/server/composition/slices/integrations.ts, server/{api.ts,start.mjs} — Tovu does owner routes via apps/website/src/server/runtime/composition/modules/external-mcp.ts; Jini has CMS external-MCP route specs and the Node bridge but no Jenzi owner/profile mount.
- features/integrations/src/tools.ts, apps/shell/server/composition/integration-confirmation.ts and server/project-tools.ts — Tovu does assistant management via apps/website/src/features/external-mcp/tool-registrations.ts, server/runtime/composition/permanent-delete-deps.ts and contracts/core/human-confirm.ts; Jini has management, operations and deletion registrations, secret cards, approvals and surface exchanges. The shell uses its existing window-bound confirmation for fixed anonymous proposals.
- features/integrations/src/react/{index.tsx,hooks.ts,integrations-host.css,external-mcp-tool-picker.css}, apps/shell/src/{composition/slices/{integrations,plugin-kit}.tsx,app/Shell.tsx} — Tovu does panel, transport, query invalidation and styles via apps/admin/src/features/{providers,settings,integrations}, integrations/jini-kits.ts, main.tsx and styles/external-mcp-tool-picker.css; Jini has the panel, hooks, cache and API client, not Jenzi's anonymous-only fields or shell theme.
- apps/shell/server/tool-parity.ts, guide references/{lobby,app-chat}.json and e2e/tool-parity.test.mjs — Tovu does tool contribution via apps/website/src/server/runtime/composition/tool-catalog-manifest.ts; Jini has the shared tool catalogs and Add-ons route policy, not the Jenzi parity map.
- apps/shell/e2e/integrations.test.mjs and e2e/fixtures/{codex,mcp-tool-roster}.mjs — Tovu does composed route and federation tests via apps/website/src/server/__tests__/admin-external-mcp-*.test.ts and assistant/__tests__/mcp-federation.*.test.ts; Jini has fixture transports but not Jenzi's owner-window and native-run assertions.
- features/integrations/{package.json,tsconfig.json}, apps/shell/package.json and pnpm-lock.yaml — Jenzi workspace wiring with Jini 0.7.8 pins. pnpm updated the lock without relinking unrelated workspace packages.

## Visual comparison

All five `integrations-*.png` captures in `ADS-memory/.local-artifacts/mcp-scratch/shots/` are 1440×950.

- `integrations-empty.png` vs Tovu `admin-providers-tab-external-mcp-desktop-darwin.png` — same right-aligned Add server and inset empty state. Jenzi omits tabs for unrelated integration types.
- `integrations-add.png` vs `01c-mcp-add-form-oauth-hosted.png` — same full-width stacked ID and URL fields. Sign-in, transport, and first-grant controls are omitted from the Add form.
- `integrations-configured.png` vs `09-integrations-external-mcp-web.jpg` — same checkbox, Remove and separate Tools count, in Jenzi's theme. A fresh no-grant row has no stale restart banner.
- `integrations-tools.png` vs `03-mcp-tools-dialog-save-disabled.jpg` — same opaque dialog, search and refresh toolbar, row write checkboxes, and pinned count/Save footer. The fixture has two tools.
- `integrations-remove.png` vs Tovu's `ExternalMcpRemoveConfirmDialog`/`ConfirmActionDialog` — same centered confirmation, one-way remove and cancel-first focus. No matching archived Tovu capture was found. The background shows the open disabled-admissions gap below.

## Questions for Tovu

- Does a published hosted-store policy accept anonymous, non-loopback plain HTTP? The 0.7.8 hosted store explicitly enforces HTTPS outside loopback. No override was added.
- Can the approved access tool use a verified listing before the first grant? In 0.7.8, registration closes the zero-grant session and does not retain the listing in readFrozenFederationToolNames. Copying Tovu leaves that initial selection with the owner UI.
- Which published projection removes disabled/deleted rows from the current admissions report? Tovu's byok-tool-surface.ts returns `federation.reports()` and 0.7.8's `federation/runtime.js` only replaces entries reported by a refresh. The browser can still say “Restart the assistant to unload it” after access was already revoked. The registry and per-call checks do revoke access immediately, as tested. No replacement accounting was added.

## Outstanding

- The Integrations Soon badge stays while live diagnostics after revocation are incomplete. OAuth is untouched, and there are no stdio or local-process connections. Evidence and full-width captures go to ADS-memory/.local-artifacts/mcp-scratch/.
