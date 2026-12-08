# Jenzi polish 4

Both named reproductions went red on the original behavior and green after the fixes.

- **Ship source push review keeps the folder ID under Details** · Red: “The collapsed Ship review exposes the raw folder ID: … Creates folder jenzi-de6cf002-513d-4e65-babd-4022cdb43f1a.” [Red log](../.local-artifacts/polish-4/ship-red.log)
- Green: the review names the app, both the review and approval disclose the folder only under Details, and denying approval writes nothing to GitHub. [Green log](../.local-artifacts/polish-4/ship-green-local.log) · [Collapsed](../.local-artifacts/polish-4/ship-green-local/shots/push-plan-summary.png) · [Expanded](../.local-artifacts/polish-4/ship-green-local/shots/push-plan-details.png)
- **the in-app agent reads an owner-installed plugin skill only while enabled** · Red: `HTTP 404: UNKNOWN_TOOL: There is no tool named "agent_plugins.read_skill".` [Red log](../.local-artifacts/polish-4/plugins-red.log)
- Green: the agent lists and reads the installed skill and its supporting file with no approval, agrees with the shell endpoint, and is refused for traversal, unknown skills, bundled packages and after a UI disable. [Green log](../.local-artifacts/polish-4/plugins-green-local.log)

**Reuse**

- Tovu composes `GitBackupCard` and `useGitBackup` in `apps/admin/src/features/import-export`, and uses native disclosures in `apps/admin/src/features/sites/CredentialWarnings.tsx` and `apps/website/src/contracts/core/human-confirm.ts`. Jini 0.7.8 has the card, hook and UI kit Button, but no plan-summary slot or React approval disclosure in `admin/dist/screens/import-export` or `ui/dist/features/mcp-ui/surfaces`. Only the app review markup is Jenzi glue.
- Tovu wires `load_agent_plugin` in `apps/website/src/features/agent-plugins/automatic-agent-plugins.ts` and binds Jini installed sources and gates in sibling `tool-registrations.ts`. Jini 0.7.8 has `lifecycle/host-tools` and the contained reader Jenzi Skills uses in `features/skills/src/site-host.ts`. The stable `agent_plugins.read_skill` name is Jenzi glue over the current plugin store and tool dispatcher. No new store, approval changes or bundled pin-filter changes.

**Files**

- Ship: `features/shipping/src/react/{index.tsx,tovu.css}`, `apps/shell/src/{app/Shell.tsx,features/shipping/index.tsx}`.
- Plugins: `features/agent-plugins/src/{index,jini-store,tools,types}.ts`, `apps/shell/server/composition/slices/agent-plugins.ts`, `apps/shell/src/shared/contracts.ts`, `apps/shell/server/tool-parity.ts`, and the `how-jenzi-works` guide.
- E2E: `apps/shell/e2e/{shipping,agent-plugins}.test.mjs` and `apps/shell/e2e/fixtures/agent-plugins/archive.mjs`.

Shell typecheck and `git diff --check` passed. Only the two named E2Es ran, one at a time. No git writes.
Open: no known defect in the requested scope. Linked-provider and ambiguous-digest refusals were not independently exercised by these two cases.
