# Slice 3 plan: "+ Add web face" / "+ Add phone face" and the faces manifest

Spec: `ADS-memory/specs/web-mobile-both/spec.md` (slice 3, "What the owner will see" item 5, and "How the kind is stored"). The earlier Add-face work and verification are recorded in the private lessons tracker (JPL). Author: slice2-starter, 2026-12-10. Status: **waiting for team-lead OK. Nothing is built yet.** Gemini Neon agreed with route B. Its six findings are folded in at the end.

## The choice behind everything else
A Web or Mobile app that gets its missing face has two possible routes:

- **A. It becomes a `linked` app.** It switches to the Both pipeline (`features/preview/src/server/linked.ts`), and Add-face writes that template's pinned files.
  - Cost 1: Ship, App Admin, the app backend, local app data and app entries are all gated on `platform === 'react'`. That is about 20 sites (projects.ts 209/384/448, api.ts 420/437, project-tools.ts 376/439/454/778, slices/shipping.ts 35, slices/app-backend.ts 92, Shell.tsx 177, app-nav/hooks.ts 32/38, chat agent.ts 454/498, and others). So a Web app with a backend would lose its Admin and Ship pages the moment it gains a phone face.
  - Cost 2: Add-face would also have to overwrite Jenzi's scaffold to pass the byte-equal pin check: `web/index.html`, a `main.tsx` entry, `mobile/app.json` (named "Fieldnotes"), and the lock.
- **B. It keeps its platform, and each face runs on its own existing pipeline (recommended).**
  - The web face builds the way a Web app's does today (`render.ts`, faces layout, already reads `web/` and `core/`).
  - The phone face runs the way a Mobile app's does today (the approved SDK, `expo start --go --lan` from `mobile/`).
  - Kind comes from the manifest, so Preview shows the Web | Phone switch.
  - Adding a face only adds files and merges dependencies into Jenzi's own `package.json`. That matches the spec's "Adding the missing face later only adds files and never rewrites the app."
  - The `platform === 'react'` checks become "has a web face" checks one site at a time. That is the spec's slice 3 line "Every `platform === 'react'` check must handle Both."

Under B, apps created as Both (`linked`) keep `linked.ts`, its pins and its LAN Board demo. That leaves two kinds of Both app for now. Merging them is a later job and needs the owner's OK, because it moves existing apps.

## 1. The faces manifest, and where the kind comes from
- **File:** `jenzi.json` at the app root:
  ```json
  { "version": 1, "faces": ["web", "mobile"] }
  ```
  `faces` is a non-empty subset of `web` and `mobile`. `core/` is implied, because every app has one.
- **Ownership:** Jenzi owns this file, like `package.json`. It sits outside every editable source root, so `workspace.write_files` refuses it. Only the starters and Add-face write it.
- **Who gets one:**
  - New Web apps get `["web"]`, from `appFacesFiles` in `starter.ts`.
  - New Mobile apps get `["mobile"]`, from `expoFacesFiles`.
  - New Both apps get `["web","mobile"]`, from a new `examples/linked-task-list/jenzi.json`. That file is not pinned, so no digest changes.
  - Add-face rewrites it.
- **Kind resolution:** `appFaces(platform, files)` in `features/apps/src/contract.ts`.
  - If `jenzi.json` is present, the faces come from it.
  - Otherwise they come from `platformFaces(platform)`, as today. That covers every app made before slice 3, src/-layout apps, Vue and old Both apps.
- **When the manifest is wrong,** Jenzi shows an error and never quietly falls back to the platform. "Wrong" means:
  - bad JSON;
  - an unknown `version`;
  - empty `faces`;
  - a listed face missing its entry file (`web/index.html` or `mobile/index.js`).
- **Sidebar label:** `AppSummary` gains an optional `faces` field, which the projects layer fills from `jenzi.json` when it lists apps (one small read per app). The sidebar uses `app.faces ?? platformFaces(app.platform)`. This field is derived, not stored in app metadata, so the spec's "no separate field" still holds.
- **Callers that switch from `platformFaces(platform)` to `appFaces`:**
  - `apps/shell/src/features/workspace/hooks.ts:231`;
  - `apps/shell/server/project-tools.ts:337/624/630`;
  - the Preview face model.

## 2. npm workspaces and the lockfile
- **No npm workspaces.**
  - Today's Both starter already has one root `package.json` plus one root lock. `mobile/package.json` is only a `main` stub, and `mobile/metro.config.cjs` resolves the root `node_modules`.
  - Workspaces would add `web`/`mobile` link entries to the lock. That would change the template's pinned `package.json` and lock digests, add another `earlierDigests` entry per file, and change CI's linked-starter job, all for no preview benefit.
  - Jenzi never installs per-app `node_modules` anyway. The web face uses the shell's packages, and the phone face uses the shared SDK download.
- **The manifest is its own file, not a `package.json` field,** so the template's pinned `package.json` and lock keep their digests.
- **What Add-face does to dependencies:**
  - It merges the other face's dependencies into the app's root `package.json`, with the same constants a new app of that kind gets:
    - Add phone: `expoDependencies`.
    - Add web: `react-dom`, `@jini-ai/ui`, and the `vite` dev dependency.
  - It adds that face's script.
  - `package.json` is not agent-editable, so nothing the person wrote is lost.
  - Web and Mobile apps have no lock in the project today, and a grown app still has none. Its download matches a Mobile app's download today.
  - One React stays pinned to Expo's, because both constants already say `react: 19.3.0`. A unit test asserts that.

## 3. How Add-face copies the face, and what pins and digests do
- **New tool `apps.add_face({ id, face: 'web' | 'mobile' })`.** The button calls it through `/api/tools/call`, like every other action, and the chat can call it too.
- **Refused when:**
  - the face already exists;
  - the app is Vue;
  - the app is `linked`;
  - the app uses the src/ layout. The message says: "This app uses the older src/ layout. Moving it needs the owner's OK." This follows the spec's "Not in this work".
- **What it copies** (one project revision, so one Undo removes it):
  - **Add phone face:**
    - the Mobile starter's face files: `mobile/package.json`, `mobile/app.json` and `mobile/index.js` (from `expoFacesFiles`);
    - a small starter screen, `mobile/src/App.tsx`, built with Expo UI that says the phone face is ready to build;
    - the merged `package.json`;
    - `jenzi.json`.
  - **Add web face:**
    - the Web starter's face files: `web/index.html` and `web/src/main.jsx` (from `appFacesFiles`);
    - a small starter screen, `web/src/App.jsx`;
    - the merged `package.json`;
    - `jenzi.json`.
  - It never touches `core/` or the existing face's files. The test checks this byte for byte.
- **Pins and digests:**
  - A grown app is not `linked`, so `linked.ts`'s pinned and `earlierDigests` checks never see it. No new digests.
  - The existing pins stay as they are.
  - The only pin-like rule that changes is in write_files: the "fill in scaffold a native first edit skipped" step (projects.ts ~330–335). It uses the union of the app's faces' scaffolds, and it fills a file only when that file is missing.
- **Write policy:**
  - The editable roots become the union of the faces' roots: `web/src/` and/or `mobile/src/`, plus `core/`.
  - The Mobile rule "needs `mobile/src/App.tsx` and `core/hooks.ts`" applies only when the app has a phone face. A Web app that gains a phone face gets no `core/hooks.ts` written for it.
  - The `core/` import ban stays as it is.

## 4. Builds and Preview per face
- **On save:** write_files gates on the faces that build without a download.
  - A Web app's web face gates as today.
  - A grown app's phone face behaves like a Mobile app's: it bundles when the person opens Phone or asks for the QR, and the approval card shows when the SDK isn't downloaded.
- **Build status per face:** each face gets its own result and last good version (spec item 8), keyed by app id and face in `build-cache.ts`, the way linked views already carry `needsExpoSdk`.
- **Gating in `project-tools.ts`:**
  - Phone preview and the Expo row (287/543/805/807) check "has a phone face" instead of `platform === 'expo' || 'linked'`.
  - The SDK check picks the Mobile download for grown apps.

## 5. The UI entry point
- **Where:** the Preview toolbar (`features/preview/src/react/preview.tsx`, `PreviewToolbar`), next to the Web | Phone switch spot.
- **What:** a secondary `Button` from `@jini-ai/ui`. Its label is "+ Add phone face" or "+ Add web face", and it shows only when exactly one face exists and the app can grow (faces layout, not Vue or `linked`).
- **Styling:** no new layout or CSS beyond the Jini admin shell plus Tovu classes already in use.
- **State:** `useAddFace` in `features/preview/src/react/preview.hooks.ts` holds `adding`, `error` and `add()`. `add()` invokes `apps.add_face`, then refreshes the workspace snapshot and selects the new face.
- **No approval card,** because the action only adds files and Undo removes them.
- The chat's `how-jenzi-works` guidance gets one line on the tool. That file is slice 1's, so I'll touch it only after 2b lands.

## 6. Tests (iron rule: failing tests first, CI only)
- **Unit, features/apps:**
  - the manifest wins over the platform;
  - with no manifest, the platform decides;
  - a bad manifest gives an error;
  - both starters pin the same React.
- **New e2e, `apps/shell/e2e/add-face.test.mjs`. One small app, "Greeting", whose web face imports `core/greeting.ts`:**
  - **Web → Add phone face:**
    - the kind becomes Both and the switch appears;
    - the user's `core/` and `web/` files are byte-unchanged;
    - `package.json` carries the Expo dependencies;
    - the web preview still shows the heading;
    - Phone shows the approval card (there's no SDK in CI);
    - a second Add is refused.
  - **Mobile → Add web face:** the web starter screen previews.
  - A src/ app is refused.
  - Undo removes the added face.
- **Real phone bundle:** CI excludes real-Expo e2e. The Codex check opens the grown app's QR once, following the keep-it-light rule.

## Files and coordination
- **Mine and untouched by others:**
  - `features/preview/src/react/preview.tsx`, `preview.hooks.ts`;
  - `build-cache.ts`;
  - `slices/preview.ts`;
  - `project-tools.ts` (also changed in the working tree by slice 1 today, so I'll wait);
  - the new e2e.
- **slice1-kind-preview's 2b files:**
  - **`projects.ts`**, which slice 3 needs:
    - the `editable()` roots (321–322);
    - the scaffold and `missing` block (330–341);
    - the summary, so it adds `faces`;
    - the new `addFace` operation next to `writeFiles`;
    - preview dispatch for a grown app's second face;
    - the `platform === 'react'` sites at 209/384/448.
  - **`render.ts` and `expo-phone.ts`:** not expected. Their callers change, not them.
- **Also changed in slice 1's working tree today:**
  - `features/apps/src/contract.ts` (`appFaces`);
  - `starter.ts` (manifest in the starters);
  - `features/apps/src/server/index.ts`.
- **Order:** I'll start building only after slice1-kind-preview commits 2b, so nothing in the shared checkout collides.

## Gemini Neon second opinion (Gemini 4 Neon High, plan mode, 2026-12-10)
**Verdict: Option B.** Neon said A breaks the spec twice: it overwrites scaffold, and it ties grown apps to `linked.ts`, which also requires `core/logic.ts` to export `maxTitleLength`. A would also break Ship, Admin and the backend for Web apps. Neon also preferred a separate `jenzi.json` over a `package.json` field or npm workspaces, because it keeps the pinned digests and avoids lock churn. Deriving `faces` at list time is sound, since `summary()` already stats files.

I checked Neon's findings against the code. Each one is true, and each is now part of the plan:
1. **Platform flip trap.**
   - `features/apps/src/server/index.ts:21-25` (`summary`) and `projects.ts:162-163` (`scanSource`) turn the platform into `expo` whenever `mobile/app.json` exists. Adding a phone face to a Web app would silently make it Mobile.
   - Fix: run that fallback only when `jenzi.json` is absent. Both files are slice 1's.
   - The failing e2e checks that the app stays Web and keeps Ship.
2. **A bad manifest must not break the sidebar.** `list()` catches each app's manifest error and shows it on that app only.
3. **Undo.**
   - `reverseChanges` (`apps/shell/src/shared/reverse-changes.ts`) returns created files as `needsDelete`, and `workspace.delete_files` refuses non-editable scaffold files (`mobile/app.json`, `jenzi.json`). On top of that, a button click isn't an AI turn.
   - Fix: Add-face gets its own rollback. "Remove the added face" deletes exactly the files Add-face created, and restores `package.json` and `jenzi.json`, all in one revision. It is checked by `sourcePolicy`, not `editable()`.
   - The e2e test covers it.
4. **Per-face dispatch.** `slices/preview.ts:58-68` skips `renderReactPreview` for `expo` apps, and `build-cache.ts:84-98` hardcodes `platform === 'linked'` for `needsExpoSdk` and keys its cache by app id. Both move to faces, keyed by (app id, face).
5. **Ship and export.**
   - `readShippingSource` (`projects.ts:204-218`), `slices/shipping.ts:35`, `addPackage` and `isLiveReact` gate on `react`. They move to `faces.web`.
   - Ship exports only the web face, and its page says so.
6. **Codex real-bundle check.** The grown app's `mobile/src/App.tsx` must import `core/`, so the check covers Metro's `core/` watch and the import ban with no lockfile. A standalone screen alone wouldn't cover that. The phone starter screen therefore imports the app's `core/` export where one exists. In the test app, that's `core/greeting.ts`.
