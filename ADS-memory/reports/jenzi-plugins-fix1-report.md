# Jenzi Plugins fix round 1

Inputs: `tovu-reuse-map.md` §(i), `jenzi-plugins-build-report.md`, and the Jenzi linked-row and Tovu Recharts screenshots. Tovu and Jini source were read-only.

## RED → GREEN

| Item | RED on the pre-fix code | GREEN |
| --- | --- | --- |
| 1 · Right-hand actions and neutral lock | “eye x positions differ: 1317, 1353, 1317, 1353”; “trash x positions differ: 1353, 1156.40625, 1353, 1156.40625”; “Linked lock uses the danger color” (`rgb(192, 38, 27)`). | Same Playwright checks pass for every eye and trash position and muted lock ink. |
| 2 · Tabs / first content | Both routes: “expected one tab content inset (at most 24px), got 78.796875px”. | Same Playwright checks pass on both pages after removing stacked spacing. |
| 3 · Registry / folder | After an enabled plugin survived restart, “Regular plugin writes still use registry.json”. | Same restart check passes and reads `enabled = 1` from SQLite with no active JSON file. |
| 4 · Expo guidance | Dec 5 `codex-jobs/jenzi-build-plugin/red.log` and the last build’s `pinned-regression.log` both report “HTTP 404: UNKNOWN_TOOL”. | Pre-existing, unchanged. Executing the tracked HEAD loader (no stash or checkout) logged the unavailable pin and registered only Jenzi and design guidance. |

The original row passed Jenzi's uninstall button to Jini's `manage` slot and hid Jini's reserved trash. That slot is deliberately outside Tovu's action column. The published row's trash is hard-disabled and has no action prop, so all rows now keep Jini's eye/trash together. Owner-confirmed uninstall remains available via Package files for disabled, user-installed plugins. The checked-out Tovu CSS uses danger for the lock despite the grey reference screenshot, so Jenzi uses the existing muted icon token.

The spacing fix leaves the existing Jini `TabBar` 1.3rem margin as the only inset and uses Tovu's lede and footnote spacing. The registry binds Jini SQL to the local SQLite kernel, keeps package files on disk, and moves any legacy JSON to `registry.json.migrated` after a one-time import.

The HEAD and current loaders require both the reviewed engineering 0.3.0 digest and manifest version before registering its tool. The sibling payload was 0.4.0 and the installed package's fallback was 0.2.1. No pin, digest, test, or approval behavior was changed.

## Test table

| Focused check | Result |
| --- | --- |
| Playwright · linked actions/colour, spacing on both pages, SQLite restart | 8 passed, 0 failed (`fix1-red.log` → `fix1-green-ui-and-db.log`) |
| Plugins registry contract against memory double and Jini SQLite | 18 passed (`fix1-registry-final.log`) |
| SQLite adapter · concurrent installs and legacy import | 2 passed (`fix1-adapter.log`) |
| Jini folder adapter contract and installed-surface containment | 4 + 1 passed (`fix1-folder.log`, `fix1-assets.log`) |
| Plugins and Agent plugins typechecks | Both passed |
| Electron desktop check on 5460, private CDP 5469 | Passed lock navigation, Back, and owner-confirmed uninstall via Package files (`fix1-desktop-final.log`) |
| Pinned Expo case | Existing failure confirmed by Dec 5 log and `fix1-head-guidance.log` |

## Files and reuse

- `features/plugins/package.json`, `pnpm-lock.yaml`: pnpm added exact Jini plugins and db 0.7.8 and kept React on Jenzi's existing 19.2.4.
- `features/plugins/src/{sqlite-store.ts,index.ts,ports.ts,memory.ts}`, removed `file-store.ts`, and `apps/shell/server/{api.ts,composition/slices/plugins.ts}`: Tovu does SQL activation via `apps/website/src/features/plugin-runtime/repo.sqlite.ts`; Jini has `@jini-ai/plugins/host/sql` and `@jini-ai/db/kernel/sqlite`. The Node SQLite binding follows Jenzi chat history; legacy import is Jenzi-only.
- `features/plugins/src/folder.ts`: Tovu does bounded folder reads via `apps/website/src/server/runtime/composition/modules/plugins.ts`; Jini has `@jini-ai/plugins/host/node#readPluginPackageFiles`. Only Jenzi manifest and file filtering remains.
- `features/{plugins,agent-plugins}/src/react/index.tsx`, `apps/shell/src/styles/pages.css`: Tovu does rows and spacing via `apps/admin/src/features/plugins/AgentPlugins.tsx` and `apps/admin/src/styles.css`; Jini has `AgentPluginRow`, `TabBar`, and tab content CSS but no row uninstall callback in 0.7.8.
- `apps/shell/e2e/agent-plugins.test.mjs`, `features/plugins/e2e/plugins-app.mjs`, `features/plugins/src/__tests__/{registry.contract,sqlite-adapter,surfaces}.test.ts`: Tovu does activation contract and row checks via `apps/website/src/features/plugin-runtime/__tests__/integration/repo.contract.test.ts` and `apps/admin/src/features/plugins/__tests__/AgentPluginRow.unit.test.tsx`; Jini has the production implementations above, and the tests cover Jenzi's binding.
- `plugins-scratch/fix1-desktop.mjs`: Tovu does Electron smoke checks via `apps/desktop/scripts/smoke-native.ts`; Jini has Electron window primitives. The screenshot flow reuses Jenzi's existing desktop fixture and page controls.

## Questions for Tovu

None for the registry. Published 0.7.8 exports the activation port, memory implementation, SQL adapter, and bounded folder reader.

Evidence in `ADS-memory/.local-artifacts/plugins-scratch/`. Heavy checks used the shared lock and waited for a one-minute load below 16 before starting. No Git writes or upstream edits.

Full-width desktop screenshots (2880 × 1800) in `plugins-scratch/shots/`: `fix1-plugins-installed.png` and `fix1-agent-plugins-linked.png`.
