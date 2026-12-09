# Jenzi brand logo

- The 28 px sidebar mark uses white in Light and black in Dark, with System following the OS. The favicon defaults to black and uses white for light-preferring browsers.
- Full inventory in `apps/shell/brand/` includes ten web marks, both 1024 macOS PNGs, both ICNS files, both 2048 originals and the Higgsfield job IDs. Only the two 64 px marks are served from `apps/shell/public/brand/`.
- Renderer files changed are `apps/shell/src/app/Shell.tsx`, `apps/shell/src/styles/shell.css` and `apps/shell/index.html`.
- Tovu binds Jini's appearance logic in `apps/admin/src/hooks/use-admin-appearance.hooks.ts`. Jenzi kept its existing appearance hook and Jini AdminShell theme wiring.

## Desktop

- Tovu sets the Dock icon via `apps/desktop/src/main/windows/dock-icon.ts`; Jini's installed 0.7.8 `@jini-ai/desktop-host/electron/windows` provides `applyDockIcon`. `apps/shell/desktop-brand.mjs` adds only Jenzi's fixed black paths and dev bundle glue.
- Neither Tovu nor Jini renames the dev bundle. Checked Tovu's desktop main, scripts, package and builder config, and Jini's `CAPABILITIES.md` and desktop-host source/dist. Jenzi uses the [Electron bundle naming pattern](https://www.electronjs.org/docs/latest/tutorial/application-distribution/).
- The unchanged `electron desktop.mjs` command hands off to a cached `.jenzi-desktop-data/electron/<version>-<arch>-<icon hash>/Jenzi.app`. Both bundle name fields and the runtime name are Jenzi. The original Electron installation and cache stay untouched.
- The launcher routes shutdown after Electron is ready, using Jini's `routeQuitSignals` and Tovu's `apps/desktop/src/main/index.ts` binding. The original command waits for the branded child to exit.
- `apps/shell/desktop.mjs` sets the black PNG for the Dock and BrowserWindow. `apps/shell/electron-builder.yml` sets the black ICNS and product name, following Tovu's `apps/desktop/electron-builder.yml`. `apps/shell/package.json` declares the main entry. No packaged build run.

## Red → green

- `brand-logo.test.mjs` — “Sidebar brand is missing the Jenzi logo image” (0 vs 1) → passed explicit Light/Dark, live System changes, 28 px size and both favicon resource checks.
- `desktop-brand.test.mjs` — “Desktop does not resolve and apply a Jenzi Dock PNG” → passed fixed black icon and Jenzi runtime name wiring.
- `desktop-brand.test.mjs` — “The running dev bundle still advertises Electron to the Dock” (Electron vs Jenzi) → passed both plist names, black ICNS, untouched stock bundle and cache reuse.
- `desktop-brand.test.mjs` live case — “Stopping the original desktop command left the branded child running” → passed the identical SIGTERM test with `JENZI_TEST_LIVE_BRAND=1`.
- Only the two named files ran, sequentially under the heavy lock. Logs and full-width light/dark screenshots are in `ADS-memory/.local-artifacts/brand-scratch/`.
- Live desktop on 5557/5558 rendered the logo, and macOS reported the running app as Jenzi. The Dock hover tooltip and browser-tab screenshot remain unverified after capture attempts.
- No git writes, dependency changes or owner-port access.
