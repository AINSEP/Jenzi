# Slice 3 part A: Savant's proposed diff (request R3, 2026-12-11)

Leads, not proof: line numbers drift. Apply by content and check every symbol. The Coordinator's checks are at the end.

## A1. Manifest parsing and `appFaces`

**Files touched:** `features/apps/src/contract.ts`

**Reason:** Add the typed manifest parser and the one kind resolver, falling back to today’s `platformFaces` when there is no `jenzi.json`.

```diff
--- a/features/apps/src/contract.ts
+++ b/features/apps/src/contract.ts
@@ -1,7 +1,9 @@
 export const appPlatforms = { react: 'React', vue: 'Vue', expo: 'React Native (Expo)', linked: 'Web + Expo' } as const;
 export type AppPlatform = keyof typeof appPlatforms;
-export type AppSummary = { id: string; name: string; createdAt: string; platform: AppPlatform };
+export type AppSummary = { id: string; name: string; createdAt: string; platform: AppPlatform;
+  /** Read from jenzi.json when the app is listed. Absent means the platform still decides. */
+  faces?: AppFaces; facesError?: string };
 export const appIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
 
 /** Which faces an app has. Slice 2's faces manifest will supply this; today the platform implies it. */
@@ -14,6 +16,55 @@
 export function platformFaces(platform: AppPlatform): AppFaces {
   return { web: platform !== 'expo', mobile: platform === 'expo' || platform === 'linked' };
 }
 
+export const facesManifestPath = 'jenzi.json';
+export const facesManifestVersion = 1;
+export const faceEntryFiles = { web: 'web/index.html', mobile: 'mobile/index.js' } as const satisfies Record<keyof AppFaces, string>;
+export type FacesManifest = { version: typeof facesManifestVersion; faces: AppFaces };
+export type FacesManifestErrorCode =
+  | 'invalid-json' | 'invalid-manifest' | 'unknown-version' | 'empty-faces' | 'missing-face-entry';
+
+/** A jenzi.json that Jenzi cannot use. It never falls back to the platform quietly. */
+export class FacesManifestError extends Error {
+  readonly code: FacesManifestErrorCode;
+  readonly path: string | undefined;
+  constructor(code: FacesManifestErrorCode, message: string, options: { path?: string } = {}) {
+    super(message);
+    this.name = 'FacesManifestError';
+    this.code = code;
+    this.path = options.path;
+  }
+}
+
+/** Parse jenzi.json and check that every listed face has its entry file. */
+export function parseFacesManifest({ text, entryExists }: {
+  text: string; entryExists: (path: string) => boolean;
+}): FacesManifest {
+  let value: unknown;
+  try { value = JSON.parse(text); }
+  catch { throw new FacesManifestError('invalid-json', 'jenzi.json is not valid JSON.'); }
+  if (!value || typeof value !== 'object' || Array.isArray(value)) {
+    throw new FacesManifestError('invalid-manifest', 'jenzi.json must be a JSON object with a version and faces.');
+  }
+  const { version, faces } = value as Record<string, unknown>;
+  if (version !== facesManifestVersion) {
+    throw new FacesManifestError('unknown-version', `jenzi.json version ${JSON.stringify(version)} is not supported.`);
+  }
+  if (!Array.isArray(faces) || !faces.length) {
+    throw new FacesManifestError('empty-faces', 'jenzi.json must list at least one face: web or mobile.');
+  }
+  const listed = new Set<'web' | 'mobile'>();
+  for (const face of faces) {
+    if (face !== 'web' && face !== 'mobile') {
+      throw new FacesManifestError('invalid-manifest', 'jenzi.json faces must be web or mobile.');
+    }
+    if (listed.has(face)) throw new FacesManifestError('invalid-manifest', `jenzi.json lists the ${face} face twice.`);
+    listed.add(face);
+  }
+  for (const face of listed) {
+    const path = faceEntryFiles[face];
+    if (!entryExists(path)) {
+      throw new FacesManifestError('missing-face-entry', `jenzi.json lists the ${face} face, but ${path} is missing.`, { path });
+    }
+  }
+  return { version: facesManifestVersion, faces: { web: listed.has('web'), mobile: listed.has('mobile') } };
+}
+
+/** The manifest decides when it exists. Otherwise the platform decides exactly as before. */
+export function appFaces(platform: AppPlatform, files: Readonly<Record<string, string>>): AppFaces {
+  const text = files[facesManifestPath];
+  return text === undefined ? platformFaces(platform)
+    : parseFacesManifest({ text, entryExists: path => Object.hasOwn(files, path) }).faces;
+}
+
 /** Web, Mobile or Both, read only from the faces that exist. An app with neither is broken, not Web. */
 export function appKind({ web, mobile }: AppFaces): AppKind {
   if (web && mobile) return 'both';
```

## A2. Starters write the manifest; `jenzi.json` is Jenzi-owned

**Files touched:** `apps/shell/server/starter.ts`, `examples/linked-task-list/jenzi.json` (new), `features/preview/src/server/linked.ts`, `apps/shell/server/projects.ts`

**Reason:** New Web and Mobile starters write their face list; the Both template gets both faces without adding a pin; the workspace writer refuses an agent-supplied `jenzi.json`.

```diff
--- a/apps/shell/server/starter.ts
+++ b/apps/shell/server/starter.ts
@@ -1,4 +1,4 @@
-import type { Files } from '../src/shared/contracts.ts';
+import { facesManifestPath, type Files } from '../src/shared/contracts.ts';
 import shellManifest from '../package.json' with { type: 'json' };
@@ -71,6 +71,7 @@
 export const appFacesFiles: Files = {
   'package.json': JSON.stringify({ ...JSON.parse(appFiles['package.json']!),
     scripts: { dev: 'vite web', build: 'vite build web' } }, null, 2) + '\n',
   'web/index.html': appFiles['index.html']!,
   'web/src/main.jsx': reactEntry,
+  [facesManifestPath]: JSON.stringify({ version: 1, faces: ['web'] }, null, 2) + '\n',
 };
@@ -82,6 +83,7 @@
   'mobile/package.json': JSON.stringify({ name: 'jenzi-expo-app-mobile', private: true, main: 'index.js' }, null, 2) + '\n',
   'mobile/app.json': expoAppFiles['app.json']!,
   'mobile/index.js': expoAppFiles['index.js']!,
+  [facesManifestPath]: JSON.stringify({ version: 1, faces: ['mobile'] }, null, 2) + '\n',
 };
```

```diff
--- /dev/null
+++ b/examples/linked-task-list/jenzi.json
@@ -0,0 +1,4 @@
+{
+  "version": 1,
+  "faces": ["web", "mobile"]
+}
```

```diff
--- a/features/preview/src/server/linked.ts
+++ b/features/preview/src/server/linked.ts
@@ -183,7 +183,7 @@
   }
   const sources = (await Promise.all([faces.web + '/src', faces.mobile + '/src', faces.core].map((part) => walk(join(template, part))))).flat();
-  return Object.fromEntries(await Promise.all([...faces.pinned, ...sources].map(async (path) => [path, await readFile(join(template, path), 'utf8')])));
+  return Object.fromEntries(await Promise.all([...faces.pinned, 'jenzi.json', ...sources].map(async (path) => [path, await readFile(join(template, path), 'utf8')])));
 }
```

```diff
--- a/apps/shell/server/projects.ts
+++ b/apps/shell/server/projects.ts
@@ -8,7 +8,7 @@
 import { openFileTreeProject, ProjectError, type FileChange, type FileTreeProject, type ProjectFilesystemPort, type RevisionToken } from '@jini-ai/vibecoding/node';
-import { inSourceRoots, isEditableSourcePath, sourceLayout, sourceLayouts, type ActiveLinkedExport, type AppPlatform, type AppSummary, type BuiltPreview, type Files, type PreviewArtifact, type PreviewBuildStatus, type PreviewView, type WorkspaceSnapshot, type WorkspaceSource } from '../src/shared/contracts.ts';
+import { facesManifestPath, inSourceRoots, isEditableSourcePath, sourceLayout, sourceLayouts, type ActiveLinkedExport, type AppPlatform, type AppSummary, type BuiltPreview, type Files, type PreviewArtifact, type PreviewBuildStatus, type PreviewView, type WorkspaceSnapshot, type WorkspaceSource } from '../src/shared/contracts.ts';
@@ -160,7 +160,8 @@
-    const expoManifest = Object.hasOwn(files, 'app.json') || Object.hasOwn(files, 'mobile/app.json');
+    const expoManifest = !Object.hasOwn(files, facesManifestPath) &&
+      (Object.hasOwn(files, 'app.json') || Object.hasOwn(files, 'mobile/app.json'));
     return { files, platform: platform === 'linked' ? platform : expoManifest ? 'expo' as const : platform };
@@ -321,6 +322,9 @@
         const editable = (path: string) => isSourcePath(path) && (platform === 'linked' ? isLinkedSourcePath(path, previous)
           : platform === 'vue' ? path.startsWith('src/') : inSourceRoots(platform, layout, path));
+        if (Object.hasOwn(patch, facesManifestPath) || deletePaths.includes(facesManifestPath)) {
+          throw new ToolInputError({ message: 'jenzi.json belongs to Jenzi. Change an app’s faces from its app page.' });
+        }
         if (Object.keys(patch).some(path => restoring ? !sourcePolicy({ relativePath: path, platform }) : !editable(path))
           || deletePaths.some(path => !editable(path))) {
           throw new ToolInputError({ message: 'The file is outside the editable source paths for this project.' });
```

## A3. Platform flip trap, `AppSummary.faces`, and the sidebar

**Files touched:** `features/apps/src/server/index.ts`, `apps/shell/server/projects.ts` (already shown above), `apps/shell/src/composition/app-nav/hooks.ts`, `apps/shell/src/composition/app-nav/index.tsx`

**Reason:** A manifest stops `mobile/app.json` from turning a Web app into Mobile. A bad manifest is carried by that app’s summary, so the list and sidebar still open.

```diff
--- a/features/apps/src/server/index.ts
+++ b/features/apps/src/server/index.ts
@@ -4,7 +4,8 @@
 import { dirname, join } from 'node:path';
 import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
-import { appIdPattern, type AppPlatform, type AppSummary } from '../contract.ts';
+import { appFaces, appIdPattern, FacesManifestError, faceEntryFiles, facesManifestPath,
+  type AppFaces, type AppPlatform, type AppSummary } from '../contract.ts';
 
 type Starter = Record<string, string>;
 
+async function readFaces(filesDir: string, platform: AppPlatform): Promise<{ present: boolean; faces?: AppFaces; facesError?: string }> {
+  let text: string;
+  try { text = await readFile(join(filesDir, facesManifestPath), 'utf8'); }
+  catch (error) {
+    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { present: false };
+    return { present: true, facesError: 'Jenzi could not read this app’s jenzi.json.' };
+  }
+  const entries: Record<string, string> = { [facesManifestPath]: text };
+  try {
+    for (const path of Object.values(faceEntryFiles)) {
+      const info = await lstat(join(filesDir, path)).catch((error: NodeJS.ErrnoException) => {
+        if (error.code === 'ENOENT') return undefined;
+        throw error;
+      });
+      if (info?.isFile()) entries[path] = '';
+    }
+    return { present: true, faces: appFaces(platform, entries) };
+  } catch (error) {
+    return { present: true, facesError: error instanceof FacesManifestError ? error.message : 'Jenzi could not read this app’s faces.' };
+  }
+}
+
 export function createAppDirectory(dataDir: string, { starters, invalid }: {
@@ -21,13 +22,16 @@
   async function summary(id: string): Promise<AppSummary> {
     const app = JSON.parse(await readFile(join(location(id), 'app.json'), 'utf8')) as AppSummary;
-    if (app.platform === 'linked' || app.platform === 'vue') return app;
+    const filesDir = join(location(id), 'files');
+    const faces = await readFaces(filesDir, app.platform ?? 'react');
+    const withFaces: AppSummary = { ...app, ...(faces.faces ? { faces: faces.faces } : {}),
+      ...(faces.facesError ? { facesError: faces.facesError } : {}) };
+    if (app.platform === 'linked' || app.platform === 'vue') return withFaces;
     // A Mobile app made since slice 2b keeps its manifest in mobile/ (spec web-mobile-both).
-    const manifests = await Promise.all([['app.json'], ['mobile', 'app.json']].map(path =>
-      lstat(join(location(id), 'files', ...path)).catch((error: NodeJS.ErrnoException) => {
+    const manifests = faces.present ? [] : await Promise.all([['app.json'], ['mobile', 'app.json']].map(path =>
+      lstat(join(filesDir, ...path)).catch((error: NodeJS.ErrnoException) => {
         if (error.code !== 'ENOENT') throw error;
       })));
-    return { ...app, platform: manifests.some(stat => stat?.isFile()) ? 'expo' : app.platform ?? 'react' };
+    return { ...withFaces, platform: manifests.some(stat => stat?.isFile()) ? 'expo' : app.platform ?? 'react' };
   }
```

```diff
--- a/apps/shell/src/composition/app-nav/hooks.ts
+++ b/apps/shell/src/composition/app-nav/hooks.ts
@@ -30,7 +30,7 @@
   ];
   // The Expo page (the phone QR) exists only for apps with a mobile face: Mobile and Both.
-  if (platformFaces(app.platform).mobile) {
+  if ((app.faces ?? platformFaces(app.platform)).mobile) {
     sections.push({ id: 'app-expo', label: 'Expo', href: expoPath(app.id), icon: 'smartphone-line', active: pathname === pagePaths.expo });
   }
@@ -68,7 +68,8 @@
     app, status, sections, options, switcherValue: app?.id ?? '', switchApp,
     appLabel: app?.name ?? (status === 'unavailable' ? 'Unavailable app' : 'App'),
-    kindLabel: app ? appKindLabels[appKind(platformFaces(app.platform))] : undefined,
+    kindLabel: app ? appKindLabels[appKind(app.faces ?? platformFaces(app.platform))] : undefined,
+    facesError: app?.facesError,
   };
 }
 export type AppNav = ReturnType<typeof useAppNav>;
```

```diff
--- a/apps/shell/src/composition/app-nav/index.tsx
+++ b/apps/shell/src/composition/app-nav/index.tsx
@@ -50,6 +50,7 @@
       <Badge tone="info" className="jenzi-app-nav-env">{t('Local')}</Badge>
     </div>
+    {nav.facesError && <p className="page-error" role="alert">{nav.facesError}</p>}
     <AppSections nav={nav} />
   </>;
   return <div className="jenzi-app-nav-empty">
```

## A4. Switch callers from `platformFaces` to `appFaces`

**Files touched:** `apps/shell/src/features/workspace/hooks.ts`, `apps/shell/server/project-tools.ts`, `apps/shell/src/composition/slices/preview.tsx`, `features/preview/src/react/host.ts`, `apps/shell/composition/app-catalog.ts`, `apps/shell/src/shared/contracts.ts`

**Reason:** The workspace build label, app landing/phone checks, and Preview face model read the app’s real faces. The shell contract re-exports the new symbols so those callers can import them.

```diff
--- a/apps/shell/src/features/workspace/hooks.ts
+++ b/apps/shell/src/features/workspace/hooks.ts
@@ -1,7 +1,7 @@
 import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
 import { usePageDetails } from '../../app/page-context';
-import { appKind, buildCheck, changedFiles, isEditableSourcePath, platformFaces, sourceLayout, sourceLayouts, type AgentReply, type AppSummary, type Invoke, type WorkspaceSource, type WorkspaceTurn } from '../../shared/contracts';
+import { appFaces, appKind, buildCheck, changedFiles, isEditableSourcePath, sourceLayout, sourceLayouts, type AgentReply, type AppSummary, type Invoke, type WorkspaceSource, type WorkspaceTurn } from '../../shared/contracts';
 import { workspaceLandingPath, workbenchTab, workbenchTabId, workbenchTabs } from '../../shared/shell-pages';
@@ -229,7 +229,7 @@
     try {
       const { artifact } = await invoke(tool, { id });
       // Tell the owner what the agent is told: Mobile code is not compiled here, and Both compiles only its web part.
-      const kind = appKind(platformFaces(snapshot.platform));
+      const kind = appKind(appFaces(snapshot.platform, snapshot.files));
       setBuildStatus(artifact && kind === 'web' ? (tool === 'workspace.build' ? 'Build complete.' : 'Preview refreshed.')
         : buildCheck(kind, Object.keys(snapshot.files).length).checked);
```

```diff
--- a/apps/shell/server/project-tools.ts
+++ b/apps/shell/server/project-tools.ts
@@ -37,7 +37,7 @@
-import { appKind, appPlatforms, platformFaces, sourceLayout, unverifiedUndoTitle, unverifiedUndoDescription, type AppPlatform, type AppSummary, type Files, type Operations, type PhonePreviewStatus, type PreviewObservation, type PreviewStatus, type WindowEvent, type WorkspaceSource } from '../src/shared/contracts.ts';
+import { appFaces, appKind, appPlatforms, platformFaces, sourceLayout, unverifiedUndoTitle, unverifiedUndoDescription, type AppFaces, type AppPlatform, type AppSummary, type Files, type Operations, type PhonePreviewStatus, type PreviewObservation, type PreviewStatus, type WindowEvent, type WorkspaceSource } from '../src/shared/contracts.ts';
@@ -335,8 +335,9 @@
-  async function workspaceDestination({ id, args, name, platform, nav, signal }: {
-    id: string; args: Record<string, unknown>; name: string; platform: AppPlatform; nav: ReturnType<typeof appOpenTab>; signal: AbortSignal;
+  async function workspaceDestination({ id, args, name, platform, faces, nav, signal }: {
+    id: string; args: Record<string, unknown>; name: string; platform: AppPlatform; faces: AppFaces | undefined;
+    nav: ReturnType<typeof appOpenTab>; signal: AbortSignal;
   }) {
@@ -344,7 +345,7 @@
     const landingTab = nav.tab ?? (file ? 'Code' : undefined);
     // A Mobile app's Preview is its phone panel. Agent landings use the phone route, where the owner clicks Start.
-    const phone = nav.tabName === 'phone' || landingTab === 'Preview' && appKind(platformFaces(platform)) === 'mobile';
+    const phone = nav.tabName === 'phone' || landingTab === 'Preview' && appKind(faces ?? platformFaces(platform)) === 'mobile';
     const destination: PageContext = { page: 'workspace', route: phone ? workspacePhonePath(id) : workspaceLandingPath(id, landingTab, file),
       appId: id, tab: landingTab && workbenchTabId(landingTab), file, selection: file ? { type: 'file', id: file } : undefined };
@@ -355,7 +356,7 @@
     const nav = appOpenTab({ args, platform });
     const page = appOpenPage({ args, nav });
     if (page === 'design') return designDestination({ id, args, name, signal });
-    if (page === 'workspace') return workspaceDestination({ id, args, name, platform, nav, signal });
+    if (page === 'workspace') return workspaceDestination({ id, args, name, platform, faces: app.faces, nav, signal });
     const destination: PageContext = { page, route: `${pagePaths.secrets}?app=${encodeURIComponent(id)}`, appId: id };
@@ -622,7 +623,7 @@
     if (tool === 'workspace.phone_qr') {
       const { id, snapshot: { platform } } = workspace;
-      if (platform !== 'expo' && platform !== 'linked') throw new BadRequest('This app does not use Expo.');
+      if (!appFaces(platform, workspace.snapshot.files).mobile) throw new BadRequest('This app does not use Expo.');
       if (args.action === 'stop') {
@@ -776,10 +777,10 @@
     return expo.phone.open({ id, signal, send, async prepare(signal) {
       const app = await apps.summary(id);
-      if (app.platform !== 'expo' && app.platform !== 'linked') throw new BadRequest('This app does not use Expo.');
       const { files } = await projects.readSource(id, signal);
-      if (app.platform === 'expo' && !await expo.installed()) throw new ExpoSetupRequired();
+      if (!(app.faces ?? appFaces(app.platform, files)).mobile) throw new BadRequest('This app does not use Expo.');
+      if (app.platform !== 'linked' && !await expo.installed()) throw new ExpoSetupRequired();
       const linked = app.platform === 'linked' ? await expo.linked.phone(id, files) : undefined;
       return { app, files, linked, layout: sourceLayout(Object.keys(files)) };
     } });
```

```diff
--- a/apps/shell/src/composition/slices/preview.tsx
+++ b/apps/shell/src/composition/slices/preview.tsx
@@ -36,7 +36,7 @@
   isAppId: id => appIdPattern.test(id),
-  appKind: app => appKind(platformFaces(app.platform)),
+  appKind: app => appKind(app.faces ?? platformFaces(app.platform)),
   listApps: signal => invoke('apps.list', {}, signal),
   workspacePath,
```

```diff
--- a/features/preview/src/react/host.ts
+++ b/features/preview/src/react/host.ts
@@ -1,7 +1,7 @@
 import type { PreviewPlatform, PreviewRepairState, PreviewRuntimeReport, PreviewShownResult, PreviewView } from '../contract.ts';
 
-export type PreviewApp = { id: string; name: string; platform: PreviewPlatform };
+export type PreviewApp = { id: string; name: string; platform: PreviewPlatform; faces?: { web: boolean; mobile: boolean } };
 /** Web, Mobile or Both. The shell owns the rule (apps contract); Preview only follows it. */
 export type PreviewKind = 'web' | 'mobile' | 'both';
```

```diff
--- a/apps/shell/composition/app-catalog.ts
+++ b/apps/shell/composition/app-catalog.ts
@@ -1,2 +1,4 @@
 // Shared by shell requests and renderer without loading either feature runtime.
-export { appIdPattern, appKind, appKindLabels, appPlatforms, inSourceRoots, platformFaces, sourceLayout, sourceLayouts, type AppFaces, type AppKind, type AppPlatform, type AppSummary, type SourceLayout } from '@jenzi/apps/contract';
+export { appFaces, appIdPattern, appKind, appKindLabels, appPlatforms, FacesManifestError, faceEntryFiles, facesManifestPath,
+  facesManifestVersion, inSourceRoots, parseFacesManifest, platformFaces, sourceLayout, sourceLayouts,
+  type AppFaces, type AppKind, type AppPlatform, type AppSummary, type FacesManifest, type FacesManifestErrorCode, type SourceLayout } from '@jenzi/apps/contract';
```

```diff
--- a/apps/shell/src/shared/contracts.ts
+++ b/apps/shell/src/shared/contracts.ts
@@ -3,7 +3,9 @@
 import type { AppPlatform, AppSummary } from '../../composition/app-catalog.ts';
-export { appIdPattern, appKind, appKindLabels, appPlatforms, inSourceRoots, platformFaces, sourceLayout, sourceLayouts, type AppFaces, type AppKind, type AppPlatform, type AppSummary, type SourceLayout } from '../../composition/app-catalog.ts';
+export { appFaces, appIdPattern, appKind, appKindLabels, appPlatforms, FacesManifestError, faceEntryFiles, facesManifestPath,
+  facesManifestVersion, inSourceRoots, parseFacesManifest, platformFaces, sourceLayout, sourceLayouts,
+  type AppFaces, type AppKind, type AppPlatform, type AppSummary, type FacesManifest, type FacesManifestErrorCode, type SourceLayout } from '../../composition/app-catalog.ts';
 import type { ShippingBackupPort, ShippingConnectionsPort as ShippingPort } from '../composition/slices/shipping';
```

## Not done

- **A4 unit tests.** `features/apps` test files are not in the provided code, so I did not invent paths or a test harness. The requested cases (manifest wins over platform; no manifest falls back; bad manifest errors; both starters pin React 19.3.0) still need to be added in the existing test location.
- **Downgraded/partial A4 call sites.** `appOpenTab` still checks `platform !== 'expo' && platform !== 'linked'` for the Phone tab, and `readShippingSource` still spreads the faces scaffold manifest. They were outside the named `platformFaces` call sites and are left for the face-dispatch/Ship slices.

## New exports

- `appFaces(platform: AppPlatform, files: Readonly<Record<string, string>>): AppFaces`
- `parseFacesManifest({ text, entryExists }: { text: string; entryExists: (path: string) => boolean }): FacesManifest`
- `FacesManifestError` class, constructor `(code: FacesManifestErrorCode, message: string, options?: { path?: string })`, fields `code`, `path`
- `facesManifestPath: 'jenzi.json'`
- `facesManifestVersion: 1`
- `faceEntryFiles: { web: 'web/index.html'; mobile: 'mobile/index.js' }`
- `type FacesManifest = { version: 1; faces: AppFaces }`
- `type FacesManifestErrorCode = 'invalid-json' | 'invalid-manifest' | 'unknown-version' | 'empty-faces' | 'missing-face-entry'`
- `AppSummary` changed: gained optional `faces?: AppFaces` and `facesError?: string`
- `PreviewApp` changed: gained optional `faces?: { web: boolean; mobile: boolean }`
- `AppNav` changed: gained `facesError: string | undefined`
---
# Coordinator verify notes
# Coordinator checks of Savant answers (for the Codex batch)

## R3 (part A), checked 2026-12-11
- Symbols exist: ToolInputError (projects.ts:6), Files (shared/contracts.ts:21), .page-error (styles/pages.css:26), appFacesFiles/expoFacesFiles (starter.ts ~68-80).
- Hunk line numbers drift: apply by content, not by @@ lines.
- linked.ts hunk (template read adds 'jenzi.json'): the @@ 183 context does not match the current file; find the `walk(join(template, part))` read and add 'jenzi.json' there. Confirm examples/linked-task-list/jenzi.json is NOT added to the pinned list or digests.
- project-tools.ts: Savant's "@@ -622" hunk is the phone_qr check, NOT the buildCheck callers at ~624/630 (still appKind(platformFaces(...))). R4 B4 asked to finish those.
- appFaces throws FacesManifestError; on server paths (phone_qr, phone open) it must become a 400, not a 500 (asked in R4 B4). In workspace/hooks.ts it sits inside a try, so it's fine.
- Not done by Savant: features/apps unit tests (manifest wins / no manifest falls back / bad manifest errors / both starters pin React 19.3.0). Codex writes them first (iron rule).
