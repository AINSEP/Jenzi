# Jenzi top-bar mode toggle

- E2E `top bar color mode toggles the visible scheme, syncs Appearance, and survives reload` in `apps/shell/e2e/topbar-color-mode.test.mjs`.
- Red on unmodified production code failed with `The top bar has no Switch to dark mode button` (`0 !== 1`).
- Green passed the same named E2E (`1 passed, 0 failed`). It checks both directions from System, the sun/moon labels and tooltips, the live Appearance selection, and persistence after reload.
- Logs are [red](../.local-artifacts/mode-scratch/red.log) and [green](../.local-artifacts/mode-scratch/green.log). Full-width 1440 px screenshots are [light](../.local-artifacts/mode-scratch/shots/topbar-light.png) and [dark](../.local-artifacts/mode-scratch/shots/topbar-dark.png).
- Files changed are `apps/shell/src/app/Shell.tsx`, `apps/shell/src/features/appearance/{hooks.ts,index.tsx}`, the named E2E, and this report.
- Tovu follows the painted scheme via `apps/admin/src/admin-themes/use-admin-theme.hooks.ts` and shares its picker with Settings via `features/admin-themes/AdminThemes.tsx`, `features/settings/AdminAppearance.tsx`, and `lib/settings-tabs.ts` (`core.appearance.theme`). Jenzi uses the same observe-and-share pattern.
- Tovu has no admin top-bar mode toggle. Searched `apps/admin/src` including `App.chrome.tsx`, `apps/website/src/assistant`, and `docs/`.
- Jini 0.7.8 has the AdminShell `topbar` slot, scheme resolution, and an Appearance tab, but no top-bar mode toggle. Searched `Jini/CAPABILITIES.md` and installed `@jini-ai/{admin,ui,ui-kit}/dist`. Reused the slot, ghost `IconButton`, and `RemixIcon`.
- Tovu tests scheme selection in `features/settings/__tests__/AdminAppearance.unit.test.tsx`. The new Jenzi E2E reuses `e2e/action-fixture.mjs` to exercise the installed Jini shell and existing appearance tool, with no new harness.
- AI parity reuses `appearance.set` from `server/project-tools.ts` (also mapped in `server/tool-parity.ts`). Both UI controls use the same change/save code and existing store. No new tool or persistence.
- The sidebar logo still receives the existing `colorScheme` preference. No logo or desktop code was changed.
- No open issues in the requested scope.
