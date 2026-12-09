# Jenzi theming adoption plan

Keep `@jini-ai/theming` at 0.7.8 and React/React DOM at 19.2.4. Implement separately from the install. [Published-package coverage](../jenzi-theming-coverage.md).
On `jenzi/visible-shell` the brief's old shell appearance/shared/themes/server paths now live under `features/appearance/src/{react,shared,themes,server}`. Shell composition and `apps/shell/server/project-tools.ts` still own wiring. Add the pinned dependency to `@jenzi/appearance` when it starts importing it.

## Replacement order and estimated source lines removed / added

| Current surface | Estimated − / + | Planned replacement |
| --- | ---: | --- |
| `shared/appearance.ts` and `themes/contract.ts` | ~150 / ~20 | Re-export the matching Jini types, catalog, validator and accent helpers. Keep Jenzi IDs, default and font choices. Pass the same Google Fonts `/css2` options from all entry points. Compare the URL/query rules and preserve Jenzi's tighter policy wherever they differ. |
| `shared/theme-package.ts` | ~200 / ~30 | Swap local parser, swatches and composer/export to Jini `previewFromCss`, `effectiveTokens`, `composeThemeCss` and `exportPackage` with font options. Keep annotated template, compatibility helpers and the aggregate WOFF2 precheck. Replace validation only once browser/server refusal, UTF-8 and size behavior match. |
| `themes/jini-fallback.ts`, `themes/{config,index}.ts`, shell theme bridge | 47 / ~8 | Use `/fallback`'s `createJiniFallbackCss(defaultAdminTheme)`. Keep built-in CSS/manifests, default selector and cascade. Change the 83-line shell bridge only after verifying the package `themeBridgeCss` covers all shell aliases in both schemes (not in this estimate). |
| `react/{hooks.ts,runtime.ts,index.tsx}` | ~25 / ~20 now | Update hooks to use package helpers and send full browser export through the same `appearance.export` path as agents (type the full transfer). Keep React state in `hooks.ts`, existing Jini UI-kit, AdminShell stylesheet mode, cache/live refresh and deferred font handling. Don't add local UI. Adopt Jini's controlled `Appearance` only after it can preserve loose-file and folder-save flows, paste/duplicate, template, themed modal and add-on layout. |
| `server/appearance.ts` and shell `server/project-tools.ts` | ~200 / ~100 after parity | Host `/server`'s `createAppearance(store, options)` behind the existing composition slice. Preserve the file lock and bounded regular-file IO, old mode migration, duplicate refusal and aggregate cap. Translate legacy `0.woff2` metadata to `fonts/0.woff2` without moving files. Keep the current agent policy, tool names, public projections and refresh wiring. Use package registrations only if those contracts match. |

Land pure helpers/fallback first, then the storage/transport adapter. Retain the host runtime while 0.7.8 has no replacement. Treat true pre-module paint as a separate step using the Tovu cached-bootstrap pattern from §6 and the same shell inputs, without waiting on network or fonts.

## Red → green E2E cases for the migration

Run parity cases against the initial package wiring before adding the compatibility adapters. Keep the existing suite green on every landed step.

- **Browser and agent export the same saved look** — capture both exports from one saved install, then compare manifest, palette CSS, and normalized font paths and bytes; require a single export path.
- **Legacy installed font survives the store upgrade** — seed old settings and font metadata; assert it renders, exports byte-for-byte, and can be removed after restart.
- **Oversized multi-font packages are refused on both surfaces** — each font fits the per-file cap but the package exceeds 300 KB total; assert browser/agent parity and no change to the active theme.
- **Cached dark theme paints before the shell module loads** — stall app modules, API and remote fonts; assert cached scheme and accent before release, then reconcile once live without a flash.
- **A delayed imported font never paints on the next theme** — hold the font reply, switch to another theme, release it, and assert only the active theme's fonts remain.

Keep `appearance.test.mjs` (six looks, token/UTF-8 rejection, round-trip, migration, multi-window sync, agent permissions) and `appearance-2.test.mjs` (cards, folder/loose files, WOFF2, export/template and parity) green. Also keep `appearance-modal.test.mjs` (themed dialog/focus), `topbar-color-mode.test.mjs` (sync/reload), `visual-polish.test.mjs` (shell themes), `tool-parity.test.mjs` and `shell-typecheck.test.mjs` (wiring and types) green. All live under `apps/shell/e2e`.

## Coordinator decision (2026-12-08): APPROVED, phase 1 only
Build rows 1–3 now: shared/contract re-exports, theme-package helpers, and the `/fallback` swap. Keep Jenzi's stricter rules wherever they differ, including the 300 KB aggregate font cap. Hold back:
- server `createAppearance` (row 5): it lacks migration, the duplicate-name check and the aggregate cap;
- the `Appearance` UI (row 4): it drops loose-file and folder save;
- runtime and first paint: Jini has no runtime and no first-paint bootstrap (asks 5–6 are MISSING, reported to Tovu).
Phase 1 red→green: "browser and agent export the same saved look" and "oversized multi-font packages refused on both surfaces".
