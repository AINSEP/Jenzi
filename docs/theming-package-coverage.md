# Shared theming package coverage

## Compatibility with the pinned 0.7.70 release

The published source and declarations match the archive integrity in the lockfile. This is a source comparison. The server swap is blocked by the asset lifecycle.

### What must survive a store change

Jenzi stages a whole import, reserves a new directory and publishes the files together. It also checks for directories left by earlier imports, including when assigning a pasted theme an ID. Removal finishes deleting the directory before saving the settings change. See `features/appearance/src/server/appearance.ts` lines 209–231, 285–322 and 388–399.

In `@jini-ai/theming/server`, `createAppearanceFileStore` replaces one key atomically. The service checks IDs against settings, writes assets individually and removes individual keys. Its lock serializes callers but cannot make a directory appear all at once. A wrapper translating filenames would still need its own staging, reservation and cleanup logic.

The shared package needs directory reservation, grouped publication and directory removal in the file store and service before Jenzi can retire that implementation. Existing checks in `apps/shell/e2e/appearance-2.test.mjs` cover failed writes (line 246), failed removal (line 268) and occupied directories (line 378). Keep those checks and verify an old profile through a read, save and reopen before switching stores.

### Service and data compatibility

| Area | What Jini supplies | What Jenzi needs to preserve |
| --- | --- | --- |
| Single CSS file | Pasting keeps the current built-in base, even over another import. Removal returns to that base. | Preserve `layer: true` through reads and saves. Jini drops the marker. Only marked layers inherit the base picture and layout. Unmarked older imports count as packages. |
| Font and accent | Pass the host catalog via `fontChoices`. Bare numbered font names are accepted and normalized to `fonts/` paths. | Keep theme default, Inter Tight, Geist, Manrope and DM Sans. Preserve global choices across switches. Jini defaults to remembering choices by theme and assigns legacy choices to the active theme. Map legacy settings to `rememberThemeOverrides: false`. |
| Pictures | The service reads and exports both schemes, including base pictures. | Jenzi stores bare picture names beside fonts in `appearance-fonts`. Jini expects `images/` references and reads from `appearance-images`. Preserve shared pictures, old names and the no-picture case without inheriting a package's base frame. |
| Mode | `keepModeUnset: true` and `migrateMode` adopt the first legacy mode. | Keep the `appearance.migrate_mode` route and system fallback. An explicit saved mode wins. |
| Imports | Configure `allowedFontImports`, package limits, `maxImportedThemes`, `uniqueThemeNames` and the host lock. | Keep the literal font URL and nonempty query checks in `features/appearance/src/shared/appearance.ts` lines 49–68 on import and read. Preserve configured budgets, the reported font limit and damaged-settings reporting. |
| Export | `exportActive` composes CSS with choices and returns manifest, fonts and pictures. | Keep the frame rule in `features/appearance/src/shared/theme-package.ts` lines 69–75 for both browser and server exports. A package that omits a layout or picture must still omit it on export. |

### Tools and screens

Use the existing `appearance.set` name. Jini's `createAppearanceToolRegistrations` supplies partial token edits by theme and light or dark mode. A null entry resets one token. A null token map without a mode clears both modes. The service also accepts a theme ID, mode and `reset: true` for whole-theme reset. Retain `appearance.get`, `appearance.import` and `appearance.export`, omit imported CSS from assistant state replies and keep removal owner-only. Preserve the separate fonts and backdrop routes.

Passing state alone cannot update the current screen. In `features/appearance/src/react/runtime.ts` lines 77–118, the browser installs base and imported CSS directly and applies font and accent separately. The live path needs Jini's token composition using the active theme and saved overrides. Keep theme files unchanged.

For the Appearance page, `UiTab` in `features/appearance/src/react/index.tsx` line 86 is the integration point. The package uses `TokenControls` internally, keyed by the theme ID. It takes `state`, resolved light or dark `scheme`, resolved `copy`, `set(patch: AppearancePatch)`, the `tokens` catalog and a `client` that can provide effective values via `getTokenEditor(mode)`. Request a public `TokenControls` export and its prop types from `@jini-ai/theming/react`. The public page component includes those controls but would replace the existing UI.

## Earlier releases

The workspace previously pinned `@jini-ai/theming` at 0.7.59. Public JavaScript entry points for 0.7.8 and 0.7.59 were loaded from isolated registry installs, and the export maps and declarations were inspected.

| Surface | 0.7.8 | 0.7.59 |
| --- | --- | --- |
| Theme contract | The root exports token, CSS and package validation with a fixed token catalog and per-font size and count limits. | Adds configurable package limits, including aggregate font bytes. Token validation still uses the shared catalog. |
| Browser upload and export | `/react` exports `Appearance`. Upload and ZIP download are internal. | `/react` also exports `readThemeUpload` with opt-in loose files, including bare asset names. ZIP download remains internal. |
| Composition and template | The root exports `composeThemeCss`, `previewFromCss` and `exportPackage`. | Those exports remain public. A shared template builder is still missing. |
| Server storage | `/server` exports `createAppearance` with a caller-provided store and exports its tool registrations. | Adds `createAppearanceFileStore`, legacy mode adoption through `migrateMode`, and optional case-insensitive duplicate-name rejection. |
| Browser lifecycle | No public runtime combines cached state, DOM updates, live refresh, cache-only previews and late font response handling. | The root adds `themeLook` and `applyThemeLook`. The full lifecycle is still missing. |
| First paint | `/fallback` exports CSS utilities. | The fallback entry still exports CSS utilities. A saved-theme bootstrap that runs before the entry module is still missing. |

Both versions also expose `/react.css`. Version 0.7.59 adds `/glass` and `/shell.css`.

Remaining reusable engine work belongs in the shared theming package. Add an injectable token contract, public package download and template helpers, a browser runtime for cached and live state, and a pre-module saved-theme bootstrap.
