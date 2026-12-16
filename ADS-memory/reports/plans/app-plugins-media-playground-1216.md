# Per-app plugins, media library, keys, store publishing and playground canvas

Owner decisions, 2026-12-16 (Jenzi Coordinator, session jenzi-dd). These are for Codex, thread 01a268d5. Reuse Jini first (Jini/CAPABILITIES.md). Never build a home-made copy of something Jini already ships.

Rules for every item: a failing test first, then the fix, then a pass. Commit with a `Root:` or `Why:` line. No tsc, typecheck or builds locally: only `pnpm exec tsrs -p tsconfig.json --noEmit` in one package, scoped oxlint, and single test files. Full suites run in CI.

## 1. Plugins: log in once, use in any app, the agent switches them on itself
Owner: "log in once, and then if I do Higgsfield for one app, the stuff is there for the others. The agent should also be able to just switch it on. What I don't want is the assistant saying I can't use this plugin because it's not switched on."
- **Connections are Jenzi-wide.** The owner logs in to a plugin (for example Higgsfield's MCP) once, and every app can use that login. Today's MCP federation (features/integrations, apps/shell/server/composition/installed-extension-tools.ts, bindMcpFederation) is already Jenzi-wide, so keep it.
- **Each app has a Plugins section** in its settings, listing the connected plugins with an on/off switch per app. It records what the app uses, and is not a gate the assistant gets stuck behind.
- **The assistant can switch a plugin on for the current app by itself:** add a tool (for example `app.plugins_enable`) with no approval card. If the plugin isn't connected yet, the assistant opens the login (Integrations page) for the owner. It never refuses with "not switched on".
- Approval cards stay only for real spending, posting, sending or deleting (for example a Higgsfield generation that spends credits). Follow the owner rule: agents have full access by default.
- **Failing tests:**
  - With Higgsfield connected and switched off for Stillwave, asking the assistant to make an image switches it on and calls it. No refusal and no extra card beyond the spend card.
  - Connecting it once makes it available to a second app.

## 2. Media library per app (a folder, no database)
- Each app gets a media folder (images, voice, video), shown as a Media page in the app's view.
- Reuse Jini: `@jini-ai/admin/media` and `@jini-ai/admin/media/react` (the library page), with `@jini-ai/core/object-store`'s `local` provider pointed at the app's media folder. Read CAPABILITIES.md rows 56-58 and 328-332 first.
- Anything a plugin generates (Higgsfield image or video, a voice clip) is saved into that app's library. The assistant can put it straight into the app's assets (icon, splash, screens).
- **Failing test:** a generated image file lands in Stillwave's media folder, shows in its Media page, and the assistant can reference it from app code.

## 3. Per-app keys and secrets
- Already built: features/secrets keeps secrets per app (`appId`), sealed with Jini's vault (`@jini-ai/platform/secrets`), in an encrypted `secrets.json`.
- Owner wants a SQLite store. Move the per-app secret records into SQLite (keep Jini's vault sealing) when the per-app backend lands. Until then, only check that each app's keys stay separate and that the assistant can set and use them without seeing their values.

## 4. Store publishing plugins (Google Play and App Store)
- Owner 12-16: go ahead. These are two separate plugins (owner decision 12-11). Design: ADS-memory/reports/plans/app-store-plugins-design.md. Step 1 (fixture-only) is built in features/store-publishing.
- Next is step 2 in store-plugins-step1-plan.md order: real EAS Submit with the key kept in the app's Secrets. The agent drives the store consoles in the owner's Chrome. The owner does sign-in, 2FA and fees. Submit and publish wait for approval cards.

## 5. Playground canvas (per app and Jenzi-wide)
Owner: "If I have RevenueCat, or want to visualize data from the database, I want a canvas playground where I ask the AI agent to do A2UI and make charts as I please." Jini and Tovu already have this. Import it from Jini; don't build it.
- A Playground in each app's view, plus one Jenzi-wide Playground for anything else.
- The assistant draws A2UI pages there: charts, tables and dashboards from any data it can reach. Sources include the app's database (once the backend lands), plugins (RevenueCat, Higgsfield usage) and files.
- Jini pieces (confirmed by jini-7a 12-16: all on Jini origin/main, none being replaced; check that the Jini version Jenzi installs has them, and bump if not):
  - `@jini-ai/canvas/views/core`: the document model (CanvasDocument/CanvasNode, compileCanvas/validateCanvas, editCanvas drafts, rebaseCanvas), plus `createCanvasCatalog`, the component manifests the assistant searches.
  - `@jini-ai/canvas/views`: `ViewCanvas` (view) and `CanvasEditor` (edit). Save and reopen go through `CanvasPageStorePort` (revisioned pages). Implement that port ONCE in Jenzi, scoped by app id, plus a `jenzi` scope for the Jenzi-wide canvas. Don't build a second store.
  - `@jini-ai/ui/a2ui`: `A2uiSurfaceRenderer`, `useA2uiSurfaceRoot`, catalog from registry. There is no `@jini-ai/agentic/a2ui` subpath.
  - `@jini-ai/ui/interactive-ui` (+ `/manifests`) for the components. `@jini-ai/ui/charts` (+ `/charts/react`) for chart specs and rendering.
  - `@jini-ai/agentic/core`: `createSavedCharts` and `createSavedChartToolRegistrations` with Jenzi's own ChartStore. These are the assistant's save, list and reopen chart tools; don't write custom ones.
  - Plugin data (RevenueCat and others) comes in through the plugin/connector tools; the canvas never knows the source.
  - If a field is needed in the document shape or the page store (a refresh interval, a data-source binding), ask jini-7a to add it in Jini. Don't fork.
  - Coming, no need to wait: an A2UI Diagram component (Jini PR #106), and SVG export (#139) for a later "export dashboard".
- Pages save per app and reopen with their data.
- **Failing test:** in a playground, asking "chart these numbers" gives a saved A2UI chart that reopens after a restart.

## Later (owner: "on tap")
- **Per-app backend** (database and sign-in), on hold since 12-10. Item 3's SQLite move and item 5's database charts plug into it.
