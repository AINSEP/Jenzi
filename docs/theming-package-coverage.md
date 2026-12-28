# Shared theming package coverage

The workspace pins `@jini-ai/theming` at 0.7.59. Public JavaScript entry points for 0.7.8 and 0.7.59 were loaded from isolated registry installs, and the export maps and declarations were inspected.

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
