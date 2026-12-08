# L434 · Drag-to-reorder Jenzi sidebar (M)

**Decision:** Enable Jini's sortable sidebar for the Jenzi tab only, per owner OK on 2026-12-06. Leave the App admin tab, routes, capabilities and rail preference unchanged. No copied dnd-kit, homemade drag, or second order model.

## Reuse checked

- Tovu's `AdminSidebar` in `../Tovu/apps/admin/src/App.tsx` uses `Sidebar.Nav`, a preserved `railStorageKey` and Jini's empty-click hook. No sortable call site found in Tovu apps/docs.
- DIFM sorts sections/rows in `../DoItForMe/apps/desktop/src/renderer/components/AppSidebar.tsx`. `renderer/hooks/use-interface-preferences.ts` binds app data and `main/commands/sidebar.ts` shares writes across UI and registry. Copy that wiring pattern using Jini's lifted kit and commands, not DIFM's wrappers or IPC.
- Jini 0.7.8 has `createSidebarCustomization` in `apps/shell/node_modules/@jini-ai/admin/dist/react/components/sidebar-customization.d.ts`, with the port, commands and slot in `sidebar-preferences.d.ts`, `sidebar-commands.js` and `Sidebar.d.ts` in that directory. Sortable model/sensors/styles come from `@jini-ai/ui/sortable`, `/react`, and `/style.css`. The Jenzi-only pieces are the storage migration, stable IDs, and shell/registry bindings.

## Build after Claude approval

1. In `apps/shell/src/composition/sidebar.tsx`, bind `@jini-ai/admin/react/sidebar-customization` once per preference scope. Pass Jini's sortable kit and `@jini-ai/ui/panel-kit`'s `useSerialWrites`. Mount `Sidebar.CustomizableNav` with the full group list, existing row renderer and Jini's Links/Reset and rail controls. Keep the compact footer and shared empty-click hook. Retire the migrated hide-only path in `features/sidebar-links/src/react/{hooks.ts,index.tsx}`. Leave the App admin tab in `apps/shell/src/composition/app-nav/index.tsx` unchanged.
2. Give groups stable IDs before translating headings in `apps/shell/src/app/{Shell.tsx,hooks.ts}` and keep item IDs. Jini merges defaults with saved order, including placement of hidden rows. Preserve links, active styles and icons. Use Jini's keyboard sensor and announcements (Space to pick/drop, arrows to move, Escape to cancel, Enter to navigate).
3. Bind `SidebarPreferencesPort.load/save` to one versioned owner-profile localStorage record for `{ order, hiddenItemIds }`. Only when absent, seed from `jenzi-sidebar-hidden`. A saved reset takes precedence over legacy data. Jini serializes writes and reports failures. **Reset sidebar links** restores defaults and visibility without touching rail collapse. Persist across restarts on the same profile and origin (`apps/shell/desktop.mjs`).
4. Bind `agent` with `@jini-ai/agentic/dom` `getAgentModelContext`, following Tovu's document-first feature detection (`../Tovu/apps/admin/src/App.hooks.ts`) and restricting enablement to the owner shell. Jini registers `sidebar.reorder` and `sidebar.set_visibility` against the same `apply`/storage port as the UI. Test with an injected registry and abort cleanup. These are WebMCP commands, not server/CLI tools. Without a model context, UI still works. Reset is a built-in UI action.
5. Resolve `@dnd-kit/{core,sortable,utilities}` as Jini UI's optional peers. No matching installed modules found, so verify resolution and declare supported peers in `apps/shell/package.json`/lockfile if needed at build time. Import only Jini's adapter and CSS in shell code.

## Red → green E2E

Add `apps/shell/e2e/sidebar-reorder.test.mjs`. Use behavior from `two-tab-nav.test.mjs` and the isolated Electron profile pattern in `desktop-cdp.test.mjs`, not their fixed port values. Use repo-local scratch and explicit non-owner ranges for every listener.

- **“Dragging a Jenzi sidebar link changes only the Jenzi sidebar order”** — Red for missing drag affordance or unchanged order. Green verifies final row order, an unchanged App admin tab, and that the moved link still navigates.
- **“Sidebar keyboard pickup and drop reorders, Escape cancels, and Enter still navigates”** — Red when Space cannot pick up the link. Green verifies order, focus/announcement and cancel, then ordinary link navigation.
- **“Migrated hidden links and reordered rows survive a full restart in the same profile”** — Red because the changed order cannot be saved. Green seeds legacy visibility, reorders, closes and relaunches Electron on the same test origin/profile, and verifies order plus hidden-row behavior by UI and direct route.
- **“Reset sidebar links restores defaults after relaunch and leaves rail collapse alone”** — Red for missing reset. Green reorders and hides a link, resets, checks persisted default order and visibility, and verifies the independent rail setting survives.
- **“Sidebar registry commands and drag share saved preferences, with no stale registrations”** — Red for missing registration. Green calls `sidebar.reorder` and `sidebar.set_visibility` through a test model context, verifies DOM order and persisted state, follows with a UI move, and asserts unavailable/invalid actions do not save and unmount removes registration.

Run only those named cases after approval. Capture their actual feature-specific red failures, then the same tests passing. No tests run for this plan.

**Risks:** Translated labels are not storage keys. Verify hidden-row positions through the Jini model. Existing compact footer selectors may need to follow the Jini markup without weakening the layout assertions. Never direct fixture setup at the owner profile or reserved ports.

**Questions for Tovu:** Is there a newer sortable `AdminSidebar` call site outside this checkout, or a host preference port that supports live cross-window updates through the Jini adapter? Which file should Jenzi reference if so?

**Handoff:** Claude approves or cuts scope, then Codex writes the reproductions first. L434 stays open.

## Coordinator review (2026-12-08): HELD on a download
Plan is sound, but `@dnd-kit/{core,sortable,utilities}` (Jini UI's opt-in peers) are not installed in the Jenzi tree; adding them is an npm download and needs the owner's OK. Build unchanged once approved.
