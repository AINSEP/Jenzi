# Ship a Jenzi app — fake transport

Scope: `plans/ship.md` including APPROVED WITH CUTS, `tovu-reuse-map.md` §§d–e, Jini `CAPABILITIES.md` and published 0.7.8, and the Jenzi app-backend and MCP-B reports.

## RED → GREEN

| Step and named test in `apps/shell/e2e/shipping.test.mjs` | Observed RED | Verification |
|---|---|---|
| 1 · downloads the selected app revision | “Ship has no Download ZIP action” | PASS. Unpacked the Vite scaffold and pinned manifest, found only the selected app’s source, exercised the same owner-only link via the in-app tool, and made zero provider calls. |
| 2 · connects and reloads a verified GitHub credential without exposing it | “shipping.connect is not available” | PASS. Both slots verified through fake identity/repo reads, reloaded after restart, returned only metadata, and stored no plaintext. Zero provider writes. |
| 3 · push requires its own approval and pins the source and tip | “shipping.push_plan is not available” | Blocked on the published source-only upload contract. No plan, approval or push route was enabled. |
| 4 · publishes the approved static revision and reports only verified live | “shipping.publish_plan is not available” | Blocked on the published Pages adapter. No build, publish or status route was enabled. |

Baseline log: `ship-scratch/red-actions.log`. Final fake-only E2E: 4 named checks passed in `verified.log` (ZIP, both credentials and reload, reveal placement, two consecutive replacements). Named runs use `node --experimental-strip-types --disable-warning=ExperimentalWarning --test --test-name-pattern='<exact test name>' apps/shell/e2e/shipping.test.mjs`.
ZIP initially reached the download but the dock returned “UNKNOWN_TOOL: There is no tool named \"shipping.download\".” Ship now shares the selected app’s existing dock scope.
After the credential UI was introduced, the ZIP locator disappeared and the credential test said “GitHub connection form did not load. Visible status: (not rendered)”. The secure field now has the Jini AdminKit binding and Ship’s browser modules use the existing Vite startup/allowlist pattern.

## Extra reproductions

- Provider verification returned 400, “GitHub source failed verification through the injected guarded HTTP port”; the prior Pages run timed out waiting for “Replace token”. Tovu's provider module calls a positional client, while Jini's guarded client takes `{ request }`. The binding now adapts both and admits only GET to the pinned GitHub API origin.
- “Tovu’s reveal control must sit inside the token input” (`static` instead of `absolute`). Copied Tovu’s scoped secret-input rules.
- “GitHub credential save 3 used a stale slot ID” (400). Tovu's published hook updates an existing connection by stable ID. Ship credentials keep that ID while the vault reseals the replacement. They are not visible to generic secret deletion.

## Files and reuse

- `features/shipping/{package.json,src/store.ts}`, `apps/shell/package.json`, and `pnpm-lock.yaml` — Tovu does package and bounded local plan composition via `features/site-backup/plan-content.ts`; Jini has `SiteBackupPlanStore`, but no Jenzi importer. pnpm changed only the Ship importer/link and the new devops lock entries.
- `features/shipping/src/artifacts.ts`, `apps/shell/server/{projects,dependencies}.ts` — Tovu does ZIP inventory and content checks via `apps/website/src/features/site-backup/{share-zip,share-file-policy}.ts`; Jini has `zipFolderFiles`, share file policy and secret-only scanning, but no Jenzi saved-revision and Preview-pin projection.
- `features/shipping/src/github.ts`, `apps/shell/server/secrets.ts` — Tovu does provider and sealed credential bindings via `apps/website/src/features/source-control/{provider-registry,store}.ts` and `server/runtime/composition/{source-control-key-binding,outbound-http}.ts`; Jini has the bundled GitHub/Pages descriptors and read verification, provider/host kits and guarded HTTP, but no Jenzi app-vault ports. Both saved slots use the existing vault. No token hint or env token fallback.
- `features/shipping/src/react/{index.tsx,hooks.ts,tovu.css}` and `apps/shell/src/features/shipping/index.tsx` — Tovu does the export action and provider layout via `apps/admin/src/features/{sites/SiteExportTab.tsx,source-control/source-control-panel.tsx,source-control/hooks/source-control-credentials-dependencies.hooks.ts}`; Jini has ProvidersTab, its hook, and Kit controls, but no combined React app Ship view.
- `apps/shell/src/{app/Shell.tsx,features/app-nav/hooks.ts,shared/{contracts,shell-pages}.ts}` and `apps/shell/server/start.mjs` — Tovu does route/kit projection via `apps/admin/src/{App.tsx,panels.tsx,main.tsx}`; Jini has AdminShell, not Jenzi’s per-app routes or Vite boundary.
- `apps/shell/server/{composition/slices/shipping.ts,api.ts,project-tools.ts,tool-parity.ts}` and the app-chat guide — Tovu does owner ZIP streaming via `apps/website/src/server/inbound/admin-http/routes/system/site-shares.ts` and source control via `server/runtime/composition/source-control-key-binding.ts`; Jini has tool registrations and approval primitives, not Jenzi’s loopback app/window ports. No second tool registry or approval channel.
- `apps/shell/e2e/{shipping,two-tab-nav}.test.mjs`, `e2e/fixtures/ship-fake-github.ts` — Tovu does fake Git Data transport via `apps/website/src/features/site-backup/__tests__/fixtures/fake-github.ts`; Jini has injectable HTTP ports, not Jenzi’s shell/browser journey. Copied the fixture and bound GitHub identity and Pages repository reads in the test.

## Visual comparison

Four 1440×950 captures in `ADS-memory/.local-artifacts/ship-scratch/shots/`:

- `source-zip.png` vs Tovu `ADS-memory/reports/2026-10-25-import-export-ui/01-export-publish-panel.jpg`: same left-aligned lead and 37px primary action. Jenzi omits CMS export tabs, history and publish.
- `github-source-connection.png` and `github-connected.png` vs `development/e2e/journeys/admin-visual.pins.journey.ts-snapshots/admin-source-control-tab-providers-desktop-darwin.png`: 42rem provider rows, inset token field and Save, encrypted status and replacement disclosure. Jenzi adds the selected repo and uses its own theme.
- `github-pages-connection.png` vs the same snapshot directory’s `admin-deployment-static-site-target-github-pages-desktop-darwin.png`: same distinct masked PAT-and-save step. Jenzi puts the repo in the credential row and does not show deploy controls.

## Questions for Tovu

1. Which **published 0.7.8** source-only input works with `uploadBackupPlan`? `devops/dist/backup/site/{push-content,sources}.d.ts` requires `PlannedDiskFile` records with a CMS `SiteBackupScope` and a reviewed on-disk identity, plus a mandatory manifest. Tovu `features/site-backup/push-manifest.ts` supplies CMS/site schema and a database watermark. Can Jenzi pass an immutable in-memory source inventory through a supported port without inventing CMS scopes? If no such binding exists, is the published lower-level `uploadPlannedContent` an approved alternative to the named wrapper?
2. Which **published 0.7.8** Pages target updates an existing `gh-pages` branch without force or branch creation? `agent-plugins/github-pages/targets/github-pages.mjs` sends `force: true` in its ref PATCH and can create a missing ref. No adapter fork or request rewrite. The published host kit has content proof, but no matching-revision deploy outcome was exercised.

Typecheck: no errors on Ship changes. Shell-wide typecheck still reports existing errors in execution/catalog, app Admin, observability, desktop, providers, terminal and voice (`typecheck-final-scope.log`). `git diff --check` passed.

The live owner run (step 5) stayed held. No real provider requests or git writes.

## Step 3 (round 2)

- RED `push requires its own approval and pins the source and tip`: “shipping.push_plan is not available” (`ship-scratch/push-red.log`). The named test now covers both the in-app task and the owner UI, including the exact non-force ref update, receipt, pinned bytes and zero-write refusals.
- Fix: the same one-use, owner/window-bound plan is executed by UI and AI. Revalidate the saved credential, source/dependency digest and private repo/default-branch tip before upload. The published uploader appends a Jenzi manifest made from the same immutable inventory, with no CMS scope.
- Browser RED “This Jenzi page could not open” (`ship-scratch/push-third.log`) cleared after resolving the card and its AdminKit through the same shell package. RED “An unrelated folder is not replaceable” (500 instead of 400, `push-recheck.log`) cleared after translating the feature’s Jini validation marker to the shell’s installed instance. Playwright’s capture RED “No data found for resource with given identifier” (`push-capture-red.log`) cleared with the action fixture’s browser-side SSE cloning pattern.
- GREEN: same named E2E, 1 passed (`ship-scratch/push-green.log`). Zero writes without a card, on denial, wrong window, replay, stale source/tip, or an unrelated folder. Fresh approval produced one non-force ref PATCH, the adapter’s commit SHA/link, the approved source and pinned dependencies, with the manifest last and outside paths untouched. Replanning the managed folder was read-only.
- Full-width 1440×950 screenshots: `ship-scratch/shots/push-approval.png` and `ship-scratch/shots/push-result.png`. Load/lock waits are recorded in `ship-scratch/push-wait.log`.
- Shipping package typecheck and `git diff --check` passed. Shell-wide typecheck still reports pre-existing diagnostics (`ship-scratch/push-typecheck-final.log`), with no Step 3 diagnostics.

### Reuse

- `features/shipping/src/{artifacts,github,store}.ts` and `apps/shell/server/composition/slices/shipping.ts`: Tovu does inventory and bounded Git backup via `apps/website/src/features/site-backup/{share-file-policy,plan-content,backup-service}.ts`. Jini 0.7.8 provides `backup/upload` (`uploadPlannedContent`), `backup/{plan-store,push-jobs}`, `backup/site/push-content` (`commitBackupPlan`), and the bundled GitHub provider's `inspectBackupRepository`. The local glue is the app inventory, folder marker, vault and existing-branch policy.
- `apps/shell/server/{api,project-tools,tool-parity}.ts`, `server/guides/how-jenzi-works/skills/how-jenzi-works/references/app-chat.json`, and `apps/shell/src/shared/contracts.ts`: Tovu gates its source/HTTP composition via `apps/website/src/server/runtime/composition/modules/system-site-backups.ts` and its human-confirm binding via `features/deployments/publish-agent-tools.ts`. Jini provides the existing tool registry, `resolveApproval`, `createConfirmationStore` and `renderConfirmationDocument`. The local glue passes the private plan binding through the existing window card and answer.
- `features/shipping/src/react/{index.tsx,hooks.ts,tovu.css}`, `apps/shell/src/features/shipping/{index.tsx,hooks.ts}` and `server/start.mjs`: Tovu wires `apps/admin/src/features/import-export/hooks/git-backup-dependencies.hooks.ts` and `apps/admin/src/styles.css`. Jini provides `GitBackupCard`, `useGitBackup`, AdminKit and SSE decoding. The shell reuses its existing `ToolConfirmationCard` and window stream for owner answers.
- `apps/shell/e2e/{shipping.test.mjs,action-fixture.mjs,fixtures/ship-fake-github.ts}`: Tovu exercises fake Git Data via `apps/website/src/features/site-backup/__tests__/fixtures/fake-github.ts` and the approved transport via `assistant/__tests__/mcp-ui-tool-calls-route.static-publish.integration.test.ts`. Jenzi binds the same fake at Jini's guarded HTTP port and uses its existing action fixture with a longer per-test browser startup budget.

Open: Step 4 stays blocked on a Jini Pages target that updates an existing ref without forcing or creating it. No changes to Pages, live GitHub requests, git writes, or publishes.
