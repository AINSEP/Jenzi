# Vue and Angular starters — plan only

**Recommendation:** Add Vue first as a JavaScript web starter with a real, offline managed Preview. Cut Angular from this slice. Neither create nor Preview should run a package installer.

## Reuse and the actual path

- Tovu by path: `apps/admin/src/features/sites/CreateSiteOnboarding.tsx` → `apps/website/src/server/inbound/admin-http/routes/sites/sites-home.ts`; template and boot seams at `apps/website/src/platform/site-dir/{read-template,init-site,local-site-supervisor}.ts` and `SITES-HOME.md`. Jenzi's picker already credits Tovu's radio-card pattern. Reuse that picker and Jenzi's existing app provisioning rather than adding a new screen or supervisor.
- Jini `CAPABILITIES.md:549–559` lists edit/session/workbench APIs. Installed `apps/shell/node_modules/@jini-ai/vibecoding` **0.7.8** (`package.json#exports`, `dist/`) has no project starter registry or Vue/Angular templates. Linked `apps/server/node_modules/@jini-ai/sandbox/dist/e2b/default-vite-react-template.js` has React only. Keep the existing Jini edit APIs and UI components.
- `features/apps/src/{contract.ts,react/index.tsx,server/index.ts}` → `apps/shell/server/{project-tools.ts,composition/slices/apps.ts,starter.ts,projects.ts}` is the current picker → `apps.create` → files path. `composition/slices/preview.ts:56–61` dispatches React to a managed compiler and otherwise falls through to Expo after checking Linked. The task's `SandboxFile[]` shortcut describes the separate legacy sandbox, not this picker.
- The npm note still holds for installs in Jenzi `apps/server/src/sandbox/local-session.ts:277–283` and Jini `sandbox/dist/e2b/wrap-e2b-sandbox.js:246–250`. Legacy local boot also calls `npm run dev` (`sandbox-routes.ts:402–423`); E2B's process command is generic. It blocks pnpm/yarn-only installs there, but neither proposed npm-compatible manifest needs a driver change. Managed Vue bypasses both drivers.

## Smallest Vue slice and download gate

1. Add `vue` to the picker, app contract and `apps.create` validation. In `starter.ts`, add one `Files` scaffold (`package.json`, `index.html`, `src/main.js`, Vite config honoring `process.env.PORT` with `strictPort`). Seed it by app ID via the existing Linked provisioning seam. Include its scaffold names in `projects.ts` source policy and don't let an empty Vue project fall back to React scaffolding.
2. Starter uses `createApp`, `h` and `ref`; no `.vue` files or Vue compiler plugin. Reuse the existing esbuild/HTML/iframe path (`features/preview/src/server/render.ts`) with a Vue entry and one exact `vue` import mapping. Dispatch Vue explicitly, keep existing source rules, and gate the Expo phone link to Expo/Linked. Leave Ship, package installation, SFCs and last-shown checkpoint parity out.
3. **0 download bytes for create/Preview, here and in prepared CI.** Bundle the unmodified MIT `vue@3.5.43` browser runtime (111,433 B, license 1,091 B) as a host-owned asset outside editable source, using the installed copy at `../Jini/node_modules/.pnpm/vue@3.5.43_typescript@5.9.3/node_modules/vue/`. Ship the asset with Jenzi, never resolve the sibling at runtime or fall back to a CDN. Jenzi already has esbuild and `vite@7.2.4`; no `@vitejs/plugin-vue`. Runtime availability was checked by file inspection, not execution.
4. Standalone dev can use those installed pins in a local scratch fixture without installing. A fresh exported workspace's later, explicit `npm install` would fetch uncached `vue@3.5.43`, `vite@7.2.4` and their platform/lockfile-dependent closure (`@vue/*`, Rollup/esbuild and native binaries, PostCSS, etc.). Local evidence gives 2,553,478 B and 2,268,549 B unpacked for the two direct packages. Exact tarball/closure transfer bytes are unverified, and the Vite pin's npm tarball and Vue npm entries weren't found. Stop before that install pending a pinned download inventory, byte counts and owner approval. It is not a prerequisite for managed Preview.
5. **Cut Angular.** Text-only scaffolding is offline, but no usable Angular runtime/CLI/build stack was found in the inspected installs/caches. A conventional CLI preview needs a pinned set including `@angular/{core,common,compiler,platform-browser,cli,build,compiler-cli}`, TypeScript, RxJS, tslib and builder transitives. Its resolved list and byte total are unknown. Stop before the first install and obtain owner approval on exact pins and sizes if revived. A Node/static fixture can test selection and `$PORT`, but cannot prove Angular renders.

## Red → green E2E (future implementation)

- **`Vue New App seeds source and renders an interactive Preview offline`** — red: Vue radio absent / `apps.create` rejects `vue`. Green: select Vue, persist platform and source under its app ID, click the real Vue counter, edit/rebuild and reopen that app. Assert no installer or external request and no Expo phone UI.
- **`Vue starter dev binds the assigned PORT offline`** — red: no Vue scaffold/dev script. Green: run its actual dev script with local Vue/Vite pins in scratch. Assert the requested port serves Vue and an occupied port fails rather than drifting. Reuse installed-pin technique in `apps/shell/e2e/observability-generated.test.mjs`.
- Deferred Angular red/green: **`Angular New App seeds source and renders an interactive Preview`** only with the real approved runtime. A fixture-only port/routing check cannot turn that case green.
- Run only the named cases, one at a time, with existing Chromium, explicit isolated `JENZI_PORT`/`JENZI_PORT_RANGE` and scratch outside `/tmp`. Never use 5410–5419 or 9420. Write each test first and record the actual red failure and green pass. No tests or installs ran in this plan.

## Questions for Tovu

- Is a reusable Vue/Angular app starter or offline runtime bundle hiding outside the checked admin feature, website server and docs paths? If so, what is its exact path/export and how does it bind the preview port?

Handoff: Jenzi app/preview implementer, Vue only. Main risk is omitting the pinned runtime from the packaged product; the offline E2E must exercise the real runtime, not a Vue stub.

## Coordinator decision (2026-12-08): HELD FOR OWNER
Vue is a good, small plan, but it brings new third-party code into Jenzi: the `vue@3.5.43` browser runtime, 111 KB, MIT, copied from Jini's installed copy. Jenzi has no Vue today, and bundling it is a dependency decision, so it waits for the owner. Angular is cut, because it needs an unpriced download.
