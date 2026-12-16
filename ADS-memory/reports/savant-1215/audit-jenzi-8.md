# Savant audit 8 - Dead code and unused exports (Jenzi)

- Date: 2026-12-16
- Kind: audit only - **no source file was edited** (the only files this run writes are this report and, transiently, a throwaway analysis script and JSON that are removed afterwards)
- Scope: `apps/shell` (`src`, `server`, `composition`) and `features/*`
- The job spec asks for `.savant/summary.md`; this run's instruction is `savant-audit-jenzi-8.md`, so the report lives here.

## Method

I built a static import graph with the TypeScript compiler API over every `.ts/.tsx/.mjs/.js/.cjs`
file in the repo (622 files, 394 in scope), resolving relative imports, `@jenzi/*` package
imports through each feature's `package.json` `exports`, `import()`, `import('...').Type`, and
`new URL('./file', import.meta.url)` path strings.

- Roots: the shell's real entry points (`src/app/main.tsx`, `desktop.mjs`, `server/browser.mjs`,
  `preview-preload.cjs`) plus every target listed in each feature's `package.json` `exports`.
- Test files (`__tests__`, `e2e`, `*.test.*`) were treated as separate roots, so an export used
  only by tests is reported as test-only, not as dead.
- An export counts as used only if some file in the repo (apps, features, examples, evals,
  development, tests) imports that name, or it is reachable through a re-export chain that is
  itself used. Namespace imports, `export *`, dynamic imports and `import('...').T` count as
  using the whole module conservatively.

## Summary

| Area | Result |
|---|---|
| Source files scanned | 622 (394 in scope) |
| Production-reachable files | 388 |
| Files never reached from an entry point | 46 - **all are test files (44) or ambient CSS declarations (2)**; no dead production file |
| Feature folders with no consumer | 0 of 20 |
| Unused exports | 101 (3 fully unreferenced, 60 unnecessary exports, 38 entry-point API) |
| Exports used only by tests (context, not dead) | 24 |
| Zana / studio / admin-era leftovers | None in code (one stale `.gitignore` entry pair) |

## 1. Files never reached from the shell's entry points

None in production code. The 46 unreachable files are:

- 44 test files under `features/*/__tests__` or `features/*/src/__tests__` (for example
  `features/chat/__tests__/retry-turn.test.ts`, `features/preview/__tests__/phone-stage.test.ts`).
  These are entry points for the test runner themselves - nothing imports a test file - so they
  are not dead.
- `features/integrations/src/styles.d.ts` and `features/skills/src/styles.d.ts` - ambient
  `declare module '*.css'` declarations. Nothing imports a `.d.ts`, but their package's
  `tsconfig.json` (`"include": ["src"]`) needs them for the `import './*.css'` lines in the same
  package (e.g. `features/integrations/src/react/index.tsx:15`). Not dead.
- `apps/shell/server/tool-parity.ts` is imported only by e2e tests
  (`apps/shell/e2e/tool-parity.test.mjs:10` and others). It is a test helper, not dead.

Files that are *not* import-reachable but are consumed at runtime (I verified each reference), so
they must be kept:

| File | Runtime consumer |
|---|---|
| `apps/shell/composition/desktop/memory-preload.ts`, `speech-preload.ts` | bundled through the generated preload string in `apps/shell/composition/desktop/owner-preload.mjs:5-19` |
| `apps/shell/server/mcp-observer.mjs`, `ainsep-agy.mjs` | spawned via `new URL(...)` in `apps/shell/server/composition/slices/chat.ts:60-61` |
| `features/preview/src/server/linked-web-build.mjs` (+ `linked-web-imports.mjs`) | executed via `new URL('./linked-web-build.mjs', ...)` in `features/preview/src/server/linked.ts:15` |
| `apps/shell/server/assets/vue/vue.runtime.esm-browser.prod.js` | served from `apps/shell/server/composition/slices/preview.ts:33` |
| `apps/shell/brand/Jenzi-black.icns`, `jenzi-macos-black-1024.png` | `apps/shell/desktop-brand.mjs:9-10` |
| `features/ai-providers/src/credentials-schema.sql`, `settings-schema.sql` | `credentials.ts:19`, `settings.ts:85` |
| `examples/linked-task-list/jenzi-check.mjs` | `apps/shell/server/app-code-checks.ts:15` |

## 2. Feature folders with no consumer

None. Every one of the 20 feature packages is imported by production shell code (composition
slices/bridges), so no feature folder can be deleted:

| Feature | Example shell consumers |
|---|---|
| `@jenzi/agent-plugins` | `server/composition/slices/agent-plugins.ts`, `src/composition/slices/agent-plugins.tsx` |
| `@jenzi/ai-providers` | `server/composition/slices/chat.ts`, `src/composition/slices/settings.tsx` |
| `@jenzi/app-backend` | `server/composition/slices/app-backend.ts`, `src/composition/slices/app-backend.tsx` |
| `@jenzi/appearance` | `server/composition/slices/appearance.ts`, `src/composition/slices/appearance.tsx` |
| `@jenzi/apps` | `composition/app-catalog.ts`, `server/composition/slices/apps.ts` |
| `@jenzi/chat` | `composition/chat-contract.ts`, `server/composition/slices/chat.ts` |
| `@jenzi/design` | `composition/design-contract.ts`, `server/composition/slices/trash.ts` |
| `@jenzi/integrations` | `server/composition/add-ons.ts`, `server/composition/slices/integrations.ts` |
| `@jenzi/observability` | `composition/desktop/memory-host.ts`, `server/composition/observability.ts` |
| `@jenzi/plugins` | `server/composition/add-ons.ts`, `src/composition/slices/plugins.tsx` |
| `@jenzi/preview` | `composition/preview-contract.ts`, `server/composition/phone-runtime.ts` |
| `@jenzi/secrets` | `server/composition/slices/secrets.ts`, `src/composition/slices/secrets.tsx` |
| `@jenzi/settings` | `src/composition/slices/settings.tsx` |
| `@jenzi/shipping` | `server/composition/slices/shipping.ts`, `src/composition/slices/shipping.tsx` |
| `@jenzi/sidebar-links` | `src/composition/sidebar.tsx` |
| `@jenzi/skills` | `server/composition/slices/skills.ts`, `src/composition/slices/skills.tsx` |
| `@jenzi/store-publishing` | `server/composition/slices/store-publishing.ts`, `src/composition/slices/store-publishing.tsx` |
| `@jenzi/terminal` | `server/composition/slices/terminal.ts`, `src/composition/slices/terminal.tsx` |
| `@jenzi/trash` | `server/composition/slices/trash.ts`, `src/composition/slices/trash.tsx` |
| `@jenzi/voice-input` | `src/composition/slices/chat.tsx` |

## 3. Zana / studio / admin-era leftovers

Findings: **none in `apps/shell` or `features/*`.**

- No `zana` string exists in any source file under `apps/`, `features/`, `examples/`, `evals/` or
  `development/`.
- No `apps/studio` or `apps/admin` path is referenced from code. The many `admin` names in the
  shell (`src/shared/api.ts:14`, `src/composition/slices/app-admin-sections.ts`, `@jini-ai/admin`
  imports) are the current Jini admin surfaces the shell serves, not the removed `apps/admin`.
- `studio` appears only in test fixture model ids (`apps/shell/e2e/dynamic-engine-picker.test.mjs:14-15`)
  and a Spanish translation string (`features/settings/src/react/i18n.ts:4`) - not leftover code.
- CSS provenance comments such as `features/observability/src/react/observability.css:1`
  ("Tovu apps/admin/src/styles.css") document where the styles were ported from; they are not
  dead code.
- Minor, outside the requested scope: `.gitignore:27-28` still ignores `.zana-data/` and
  `.zana-desktop-data/` from the Zana era. Safe to remove, low severity.
- Historical Zana material exists only under `ADS-memory/.local-artifacts/zana-gap-analysis-2026-09-04/`
  (docs and screenshots) - not code, out of scope.

## 4. Unused exports

101 exports are never imported by name anywhere in the repo. They fall in three groups:

- **A. Fully unreferenced** (3): no reference even inside their own file. Safe to delete.
- **B. Unnecessary export** (60): the symbol is used inside its own file only; the `export`
  keyword is dead weight, the code is not. Remove `export`, keep the symbol.
- **C. Entry-point API with no in-repo consumer** (38): surfaced through a feature's
  `package.json` entry but never imported. Owner decision - they may be intentional public API.

Excluded after manual verification: `exposeOwnerMemoryPreload` (`memory-preload.ts:15`) and
`exposeOwnerSpeechPreload` (`speech-preload.ts:3`) - they are imported from the generated preload
bundle in `owner-preload.mjs`, which the static graph cannot see.

### A. Fully unreferenced exports (highest confidence)

| file:line | symbol | kind | evidence it is unused | confidence | safe to delete |
|---|---|---|---|---|---|
| apps/shell/src/shared/shell-pages.ts:30 | `SettingsTab` | type | 0 references in its own file; no importer imports `SettingsTab` (module importers: apps/shell/__tests__/code-citation.test.ts, apps/shell/__tests__/shell-pages.test.ts, apps/shell/desktop.mjs, apps/shell/e2e/tool-parity.test.mjs) | high | Yes |
| features/appearance/src/themes/index.ts:19 | `themeIds` | value | 0 references in its own file; no importer imports `themeIds` (module importers: features/appearance/src/react/hooks.ts, features/appearance/src/react/runtime.ts) | high | Yes |
| features/shipping/src/react/hooks.ts:33 | `english` | value | 0 references in its own file; no importer imports `english` (module importers: features/shipping/src/react/index.tsx) | high | Yes |

### B. Exported but only used inside their own file

| file:line | symbol | kind | evidence it is unused | confidence | safe to delete |
|---|---|---|---|---|---|
| apps/shell/composition/desktop/memory-preload.ts:6 | `DesktopMemoryBridge` | type | used 2x inside its own file only; no file imports the module and none imports `DesktopMemoryBridge` | high | No - remove `export` only |
| apps/shell/desktop.mjs:196 | `startDesktop` | value | used 1x inside its own file only (called by `launchDesktop`); no file imports the module and none imports `startDesktop` | high | No - remove `export` only |
| apps/shell/server/composition/slices/chat-folders.ts:16 | `validateFolder` | value | used 3x inside its own file only; 1 file(s) import the module but none imports `validateFolder` | high | No - remove `export` only |
| apps/shell/server/composition/slices/plugins.ts:6 | `PluginsToolId` | type | used 6x inside its own file only; 2 file(s) import the module but none imports `PluginsToolId` | high | No - remove `export` only |
| apps/shell/server/composition/slices/shipping.ts:15 | `ShippingDispatchOutput` | type | used 1x inside its own file only; 2 file(s) import the module but none imports `ShippingDispatchOutput` | high | No - remove `export` only |
| apps/shell/server/composition/slices/shipping.ts:17 | `OwnerShippingOutput` | type | used 1x inside its own file only; 2 file(s) import the module but none imports `OwnerShippingOutput` | high | No - remove `export` only |
| apps/shell/server/composition/slices/shipping.ts:20 | `ShippingSlice` | type | used 1x inside its own file only; 2 file(s) import the module but none imports `ShippingSlice` | high | No - remove `export` only |
| apps/shell/server/projects.ts:19 | `maxProjectFiles` | value | used 6x inside its own file only; 4 file(s) import the module but none imports `maxProjectFiles`. **In-flight file - do not touch.** | high | No - remove `export` only, and only after the file caps work lands |
| apps/shell/src/app/history.hooks.ts:6 | `HistoryDirection` | type | used 1x inside its own file only; 4 file(s) import the module but none imports `HistoryDirection` | high | No - remove `export` only |
| apps/shell/src/app/hooks.ts:43 | `useDockOpen` | value | used 1x inside its own file only; 4 file(s) import the module but none imports `useDockOpen` | high | No - remove `export` only |
| apps/shell/src/composition/app-nav/hooks.ts:9 | `AppSection` | type | used 3x inside its own file only; 4 file(s) import the module but none imports `AppSection` | high | No - remove `export` only |
| apps/shell/src/composition/app-nav/hooks.ts:11 | `AppNavStatus` | type | used 1x inside its own file only; 4 file(s) import the module but none imports `AppNavStatus` | high | No - remove `export` only |
| apps/shell/src/composition/app-nav/hooks.ts:12 | `allAppsValue` | value | used 2x inside its own file only; 4 file(s) import the module but none imports `allAppsValue` | high | No - remove `export` only |
| apps/shell/src/shared/BeingBuiltPage.tsx:6 | `BeingBuiltPart` | type | used 1x inside its own file only; 2 file(s) import the module but none imports `BeingBuiltPart` | high | No - remove `export` only |
| apps/shell/src/shared/contracts.ts:26 | `FileWrite` | type | used 1x inside its own file only; 4 file(s) import the module but none imports `FileWrite` | high | No - remove `export` only |
| apps/shell/src/shared/engine-policy.ts:45 | `approvalEffects` | value | used 2x inside its own file only; 4 file(s) import the module but none imports `approvalEffects` | high | No - remove `export` only |
| apps/shell/src/shared/shell-pages.ts:5 | `WorkbenchTabId` | type | used 1x inside its own file only; 4 file(s) import the module but none imports `WorkbenchTabId` | high | No - remove `export` only |
| apps/shell/src/shared/shell-pages.ts:14 | `PageId` | type | used 5x inside its own file only; 4 file(s) import the module but none imports `PageId` | high | No - remove `export` only |
| apps/shell/src/shared/shell-pages.ts:29 | `settingsTabs` | value | used 2x inside its own file only; 4 file(s) import the module but none imports `settingsTabs` | high | No - remove `export` only |
| apps/shell/src/shared/shell-pages.ts:32 | `PageSelection` | type | used 1x inside its own file only; 4 file(s) import the module but none imports `PageSelection` | high | No - remove `export` only |
| features/agent-plugins/src/service.ts:8 | `ownerActor` | value | used 1x inside its own file only; 3 file(s) import the module but none imports `ownerActor` | high | No - remove `export` only |
| features/agent-plugins/src/service.ts:27 | `onePerPlugin` | value | used 3x inside its own file only; 3 file(s) import the module but none imports `onePerPlugin` | high | No - remove `export` only |
| features/app-backend/src/server/entries.ts:15 | `collectionKey` | value | used 3x inside its own file only; 2 file(s) import the module but none imports `collectionKey` | high | No - remove `export` only |
| features/appearance/src/react/hooks.ts:14 | `useAppearanceState` | value | used 2x inside its own file only; 1 file(s) import the module but none imports `useAppearanceState` | high | No - remove `export` only |
| features/appearance/src/shared/appearance.ts:26 | `FontId` | type | used 2x inside its own file only; 4 file(s) import the module but none imports `FontId` | high | No - remove `export` only |
| features/appearance/src/themes/index.ts:10 | `ThemeManifest` | type | used 1x inside its own file only; 2 file(s) import the module but none imports `ThemeManifest` | high | No - remove `export` only |
| features/appearance/src/themes/index.ts:11 | `ThemePackage` | type | used 1x inside its own file only; 2 file(s) import the module but none imports `ThemePackage` | high | No - remove `export` only |
| features/chat/src/react/hooks.ts:330 | `rememberAppChat` | value | used 1x inside its own file only; 4 file(s) import the module but none imports `rememberAppChat` | high | No - remove `export` only |
| features/chat/src/react/ports.ts:8 | `ChangeExecution` | type | used 1x inside its own file only; 4 file(s) import the module but none imports `ChangeExecution` | high | No - remove `export` only |
| features/chat/src/server/agent.ts:59 | `joinAssistantDelta` | value | used 2x inside its own file only; no file imports the module and none imports `joinAssistantDelta` | high | No - remove `export` only |
| features/chat/src/server/agent.ts:82 | `ensureAgentWorkDir` | value | used 2x inside its own file only; no file imports the module and none imports `ensureAgentWorkDir` | high | No - remove `export` only |
| features/design/src/react/hooks.ts:262 | `boardHeaderHeight` | value | used 2x inside its own file only; 2 file(s) import the module but none imports `boardHeaderHeight` | high | No - remove `export` only |
| features/design/src/server/store.ts:16 | `DesignTrashFactory` | type | used 1x inside its own file only; 4 file(s) import the module but none imports `DesignTrashFactory` | high | No - remove `export` only |
| features/observability/src/server/log-buffer.ts:20 | `IncidentLogMetadata` | type | used 2x inside its own file only; no file imports the module and none imports `IncidentLogMetadata` | high | No - remove `export` only |
| features/observability/src/server/log-buffer.ts:29 | `ServerLogAppendInput` | type | used 1x inside its own file only; no file imports the module and none imports `ServerLogAppendInput` | high | No - remove `export` only |
| features/observability/src/server/log-buffer.ts:36 | `ServerLogBuffer` | type | used 1x inside its own file only; no file imports the module and none imports `ServerLogBuffer` | high | No - remove `export` only |
| features/observability/src/server/log-buffer.ts:46 | `DEFAULT_MAX_BYTES` | value | used 1x inside its own file only; no file imports the module and none imports `DEFAULT_MAX_BYTES` | high | No - remove `export` only |
| features/observability/src/server/log-buffer.ts:48 | `DEFAULT_MAX_MESSAGE_LENGTH` | value | used 1x inside its own file only; no file imports the module and none imports `DEFAULT_MAX_MESSAGE_LENGTH` | high | No - remove `export` only |
| features/observability/src/server/log-buffer.ts:50 | `CreateLogBufferRequired` | type | used 1x inside its own file only; no file imports the module and none imports `CreateLogBufferRequired` | high | No - remove `export` only |
| features/observability/src/server/log-buffer.ts:55 | `CreateLogBufferOptional` | type | used 1x inside its own file only; no file imports the module and none imports `CreateLogBufferOptional` | high | No - remove `export` only |
| features/observability/src/server/log-file.ts:24 | `LogFileFsPort` | type | used 4x inside its own file only; no file imports the module and none imports `LogFileFsPort` | high | No - remove `export` only |
| features/observability/src/server/log-file.ts:34 | `nodeLogFileFs` | value | used 2x inside its own file only; no file imports the module and none imports `nodeLogFileFs` | high | No - remove `export` only |
| features/observability/src/server/log-file.ts:56 | `LogFileSink` | type | used 1x inside its own file only; no file imports the module and none imports `LogFileSink` | high | No - remove `export` only |
| features/plugins/src/manifest.ts:13 | `PLUGIN_ID_PATTERN` | value | used 1x inside its own file only; 4 file(s) import the module but none imports `PLUGIN_ID_PATTERN` | high | No - remove `export` only |
| features/plugins/src/manifest.ts:53 | `isContainedPath` | value | used 1x inside its own file only; 4 file(s) import the module but none imports `isContainedPath` | high | No - remove `export` only |
| features/plugins/src/surfaces.ts:65 | `AdminSurfaceActionError` | re-export | used 1x inside its own file only; no file imports the module and none imports `AdminSurfaceActionError` | high | No - remove `export` only |
| features/preview/src/react/hooks.ts:97 | `PreviewFace` | type | used 3x inside its own file only; 3 file(s) import the module but none imports `PreviewFace` | high | No - remove `export` only |
| features/preview/src/react/preview.tsx:120 | `PreviewFrame` | value | used 2x inside its own file only; 1 file(s) import the module but none imports `PreviewFrame` | high | No - remove `export` only |
| features/preview/src/react/preview.tsx:164 | `PreviewStatus` | value | used 2x inside its own file only; 1 file(s) import the module but none imports `PreviewStatus` | high | No - remove `export` only |
| features/preview/src/server/expo-host.ts:15 | `LinkedBoardPort` | type | used 1x inside its own file only; 4 file(s) import the module but none imports `LinkedBoardPort` | high | No - remove `export` only |
| features/preview/src/server/linked.ts:29 | `LinkedLayout` | type | used 6x inside its own file only; 4 file(s) import the module but none imports `LinkedLayout` | high | No - remove `export` only |
| features/preview/src/server/render.ts:15 | `WebLayout` | type | used 4x inside its own file only; no file imports the module and none imports `WebLayout` | high | No - remove `export` only |
| features/secrets/src/server/vault.ts:17 | `Entry` | type | used 4x inside its own file only; 1 file(s) import the module but none imports `Entry` | high | No - remove `export` only |
| features/shipping/src/react/hooks.ts:26 | `ShippingConnection` | type | used 1x inside its own file only; 1 file(s) import the module but none imports `ShippingConnection` | high | No - remove `export` only |
| features/skills/src/react/hooks.ts:17 | `SkillsHooksBinding` | type | used 1x inside its own file only; 1 file(s) import the module but none imports `SkillsHooksBinding` | high | No - remove `export` only |
| features/store-publishing/src/server/credentials.ts:4 | `credentialScope` | value | used 2x inside its own file only; 1 file(s) import the module but none imports `credentialScope` | high | No - remove `export` only |
| features/store-publishing/src/server/migrations.ts:7 | `credentialSchema` | value | used 1x inside its own file only; 4 file(s) import the module but none imports `credentialSchema` | high | No - remove `export` only |
| features/store-publishing/src/server/migrations.ts:10 | `evidenceSchema` | value | used 1x inside its own file only; 4 file(s) import the module but none imports `evidenceSchema` | high | No - remove `export` only |
| features/store-publishing/src/server/status.ts:7 | `Evidence` | type | used 2x inside its own file only; 3 file(s) import the module but none imports `Evidence` | high | No - remove `export` only |
| features/trash/src/server/record.ts:4 | `TrashKind` | type | used 2x inside its own file only; 1 file(s) import the module but none imports `TrashKind` | high | No - remove `export` only |

### C. Package entry-point API with no in-repo consumer

| file:line | symbol | kind | evidence it is unused | confidence | safe to delete |
|---|---|---|---|---|---|
| features/agent-plugins/src/manifest.ts:9 | `ManifestResult` | type | surfaced at package entry `features/agent-plugins/src/index.ts`; no import of `ManifestResult` anywhere in repo (module importers: features/agent-plugins/__tests__/manifest.test.ts, features/agent-plugins/src/jini-store.ts, features/agent-plugins/src/memory.ts, features/agent-plugins/src/service.ts) | medium (public type API may be intentional) | No - owner decision |
| features/agent-plugins/src/react/hooks.ts:4 | `AgentPluginsState` | type | surfaced at package entry `features/agent-plugins/src/react/index.tsx`; no import of `AgentPluginsState` anywhere in repo (module importers: features/agent-plugins/__tests__/hooks.test.ts, features/agent-plugins/src/react/index.tsx) | medium (public type API may be intentional) | No - owner decision |
| features/agent-plugins/src/react/hooks.ts:38 | `AgentPluginsController` | type | surfaced at package entry `features/agent-plugins/src/react/index.tsx`; no import of `AgentPluginsController` anywhere in repo (module importers: features/agent-plugins/__tests__/hooks.test.ts, features/agent-plugins/src/react/index.tsx) | medium (public type API may be intentional) | No - owner decision |
| features/agent-plugins/src/react/hooks.ts:40 | `useAgentPlugins` | value | surfaced at package entry `features/agent-plugins/src/react/index.tsx`; no import of `useAgentPlugins` anywhere in repo (module importers: features/agent-plugins/__tests__/hooks.test.ts, features/agent-plugins/src/react/index.tsx) | medium (public API may be intentional) | No - owner decision |
| features/agent-plugins/src/service.ts:7 | `PROVIDER_LINK_ACTOR` | re-export | surfaced at package entry `features/agent-plugins/src/index.ts`; no import of `PROVIDER_LINK_ACTOR` anywhere in repo (module importers: features/agent-plugins/__tests__/one-row-per-plugin.test.ts, features/agent-plugins/src/testing/jini-harness.ts, features/agent-plugins/src/testing/memory-harness.ts) | medium (public API may be intentional) | No - owner decision |
| features/agent-plugins/src/testing/contract.ts:7 | `ContractHarness` | type | surfaced at package entry `features/agent-plugins/src/testing/index.ts`; no import of `ContractHarness` anywhere in repo (module importers: features/agent-plugins/__tests__/service.test.ts, features/agent-plugins/src/testing/jini-harness.ts, features/agent-plugins/src/testing/memory-harness.ts) | medium (public type API may be intentional) | No - owner decision |
| features/agent-plugins/src/testing/contract.ts:17 | `pluginFiles` | value | surfaced at package entry `features/agent-plugins/src/testing/index.ts`; no import of `pluginFiles` anywhere in repo (module importers: features/agent-plugins/__tests__/service.test.ts, features/agent-plugins/src/testing/jini-harness.ts, features/agent-plugins/src/testing/memory-harness.ts) | medium (public API may be intentional) | No - owner decision |
| features/agent-plugins/src/testing/contract.ts:24 | `zipOf` | value | surfaced at package entry `features/agent-plugins/src/testing/index.ts`; no import of `zipOf` anywhere in repo (module importers: features/agent-plugins/__tests__/service.test.ts, features/agent-plugins/src/testing/jini-harness.ts, features/agent-plugins/src/testing/memory-harness.ts) | medium (public API may be intentional) | No - owner decision |
| features/agent-plugins/src/tools.ts:9 | `AgentPluginToolId` | type | surfaced at package entry `features/agent-plugins/src/index.ts`; no import of `AgentPluginToolId` anywhere in repo (module importers: features/agent-plugins/src/react/client.ts) | medium (public type API may be intentional) | No - owner decision |
| features/agent-plugins/src/tools.ts:37 | `agentPluginToolIds` | value | surfaced at package entry `features/agent-plugins/src/index.ts`; no import of `agentPluginToolIds` anywhere in repo (module importers: features/agent-plugins/src/react/client.ts) | medium (public API may be intentional) | No - owner decision |
| features/agent-plugins/src/tools.ts:41 | `agentPluginToolRow` | value | surfaced at package entry `features/agent-plugins/src/index.ts`; no import of `agentPluginToolRow` anywhere in repo (module importers: features/agent-plugins/src/react/client.ts) | medium (public API may be intentional) | No - owner decision |
| features/agent-plugins/src/tools.ts:99 | `AgentPluginTools` | type | surfaced at package entry `features/agent-plugins/src/index.ts`; no import of `AgentPluginTools` anywhere in repo (module importers: features/agent-plugins/src/react/client.ts) | medium (public type API may be intentional) | No - owner decision |
| features/ai-providers/src/react/settings-credential.hooks.ts:20 | `loadStoredCredential` | value | surfaced at package entry `features/ai-providers/src/react/index.ts`; no import of `loadStoredCredential` anywhere in repo (module importers: features/ai-providers/src/react/SettingsExecution.tsx, features/ai-providers/src/react/hooks.ts) | medium (public API may be intentional) | No - owner decision |
| features/apps/src/contract.ts:8 | `AppKind` | type | surfaced at package entry `features/apps/src/index.ts`; no import of `AppKind` anywhere in repo (module importers: evals/lib/journey.mjs, evals/lib/test-app-actions.mjs, features/apps/__tests__/faces.test.ts, features/apps/__tests__/kind.test.ts) | medium (public type API may be intentional) | No - owner decision |
| features/apps/src/contract.ts:16 | `facesManifestVersion` | value | surfaced at package entry `features/apps/src/index.ts`; no import of `facesManifestVersion` anywhere in repo (module importers: evals/lib/journey.mjs, evals/lib/test-app-actions.mjs, features/apps/__tests__/faces.test.ts, features/apps/__tests__/kind.test.ts) | medium (public API may be intentional) | No - owner decision |
| features/apps/src/contract.ts:18 | `FacesManifest` | type | surfaced at package entry `features/apps/src/index.ts`; no import of `FacesManifest` anywhere in repo (module importers: evals/lib/journey.mjs, evals/lib/test-app-actions.mjs, features/apps/__tests__/faces.test.ts, features/apps/__tests__/kind.test.ts) | medium (public type API may be intentional) | No - owner decision |
| features/apps/src/contract.ts:19 | `FacesManifestErrorCode` | type | surfaced at package entry `features/apps/src/index.ts`; no import of `FacesManifestErrorCode` anywhere in repo (module importers: evals/lib/journey.mjs, evals/lib/test-app-actions.mjs, features/apps/__tests__/faces.test.ts, features/apps/__tests__/kind.test.ts) | medium (public type API may be intentional) | No - owner decision |
| features/apps/src/contract.ts:97 | `SourceLayout` | type | surfaced at package entry `features/apps/src/index.ts`; no import of `SourceLayout` anywhere in repo (module importers: evals/lib/journey.mjs, evals/lib/test-app-actions.mjs, features/apps/__tests__/faces.test.ts, features/apps/__tests__/kind.test.ts) | medium (public type API may be intentional) | No - owner decision |
| features/design/src/contract.ts:14 | `ScreenPatch` | type | surfaced at package entry `features/design/src/index.ts`; no import of `ScreenPatch` anywhere in repo (module importers: features/design/src/react/BoardCanvas.tsx, features/design/src/react/ScreenFrame.tsx, features/design/src/react/capture.ts, features/design/src/react/hooks.ts) | medium (public type API may be intentional) | No - owner decision |
| features/design/src/contract.ts:36 | `DesignTurnSummary` | type | surfaced at package entry `features/design/src/index.ts`; no import of `DesignTurnSummary` anywhere in repo (module importers: features/design/src/react/BoardCanvas.tsx, features/design/src/react/ScreenFrame.tsx, features/design/src/react/capture.ts, features/design/src/react/hooks.ts) | medium (public type API may be intentional) | No - owner decision |
| features/design/src/contract.ts:37 | `DesignUndo` | type | surfaced at package entry `features/design/src/index.ts`; no import of `DesignUndo` anywhere in repo (module importers: features/design/src/react/BoardCanvas.tsx, features/design/src/react/ScreenFrame.tsx, features/design/src/react/capture.ts, features/design/src/react/hooks.ts) | medium (public type API may be intentional) | No - owner decision |
| features/design/src/contract.ts:39 | `DrawingSummary` | type | surfaced at package entry `features/design/src/index.ts`; no import of `DrawingSummary` anywhere in repo (module importers: features/design/src/react/BoardCanvas.tsx, features/design/src/react/ScreenFrame.tsx, features/design/src/react/capture.ts, features/design/src/react/hooks.ts) | medium (public type API may be intentional) | No - owner decision |
| features/design/src/contract.ts:40 | `CaptureWork` | type | surfaced at package entry `features/design/src/index.ts`; no import of `CaptureWork` anywhere in repo (module importers: features/design/src/react/BoardCanvas.tsx, features/design/src/react/ScreenFrame.tsx, features/design/src/react/capture.ts, features/design/src/react/hooks.ts) | medium (public type API may be intentional) | No - owner decision |
| features/plugins/src/manifest.ts:28 | `ParsedManifest` | type | surfaced at package entry `features/plugins/src/index.ts`; no import of `ParsedManifest` anywhere in repo (module importers: features/plugins/src/folder.ts, features/plugins/src/memory.ts, features/plugins/src/sqlite-store.ts, features/plugins/src/tools.ts) | medium (public type API may be intentional) | No - owner decision |
| features/plugins/src/react/hooks.ts:15 | `PluginsState` | type | surfaced at package entry `features/plugins/src/react/index.tsx`; no import of `PluginsState` anywhere in repo (module importers: features/plugins/src/__tests__/hooks.test.ts, features/plugins/src/react/index.tsx) | medium (public type API may be intentional) | No - owner decision |
| features/plugins/src/react/hooks.ts:53 | `PluginsController` | type | surfaced at package entry `features/plugins/src/react/index.tsx`; no import of `PluginsController` anywhere in repo (module importers: features/plugins/src/__tests__/hooks.test.ts, features/plugins/src/react/index.tsx) | medium (public type API may be intentional) | No - owner decision |
| features/plugins/src/surfaces.ts:15 | `PluginSurfaceSummary` | type | surfaced at package entry `features/plugins/src/index.ts`; no import of `PluginSurfaceSummary` anywhere in repo (module importers: none) | medium (public type API may be intentional) | No - owner decision |
| features/plugins/src/surfaces.ts:16 | `ServeResult` | type | surfaced at package entry `features/plugins/src/index.ts`; no import of `ServeResult` anywhere in repo (module importers: none) | medium (public type API may be intentional) | No - owner decision |
| features/plugins/src/testing/index.ts:9 | `ContractHarness` | type | surfaced at package entry `features/plugins/src/testing/index.ts`; no import of `ContractHarness` anywhere in repo (module importers: features/plugins/src/__tests__/folder.test.ts, features/plugins/src/__tests__/registry.contract.test.ts, features/plugins/src/__tests__/service.test.ts, features/plugins/src/__tests__/sqlite-adapter.test.ts) | medium (public type API may be intentional) | No - owner decision |
| features/plugins/src/testing/index.ts:16 | `RegistryUnderTest` | type | surfaced at package entry `features/plugins/src/testing/index.ts`; no import of `RegistryUnderTest` anywhere in repo (module importers: features/plugins/src/__tests__/folder.test.ts, features/plugins/src/__tests__/registry.contract.test.ts, features/plugins/src/__tests__/service.test.ts, features/plugins/src/__tests__/sqlite-adapter.test.ts) | medium (public type API may be intentional) | No - owner decision |
| features/plugins/src/tools.ts:13 | `ToolResult` | type | surfaced at package entry `features/plugins/src/index.ts`; no import of `ToolResult` anywhere in repo (module importers: none) | medium (public type API may be intentional) | No - owner decision |
| features/plugins/src/tools.ts:15 | `PluginTool` | type | surfaced at package entry `features/plugins/src/index.ts`; no import of `PluginTool` anywhere in repo (module importers: none) | medium (public type API may be intentional) | No - owner decision |
| features/preview/src/contract.ts:21 | `LinkedExportIdentity` | type | surfaced at package entry `features/preview/src/index.ts`; no import of `LinkedExportIdentity` anywhere in repo (module importers: features/preview/src/react/host.ts, features/preview/src/react/preview.hooks.ts, features/preview/src/server/build-cache.ts, features/preview/src/server/expo-cache.ts) | medium (public type API may be intentional) | No - owner decision |
| features/preview/src/server/eas-build.ts:9 | `EasBuildStarted` | re-export | surfaced at package entry `features/preview/src/server/index.ts`; no import of `EasBuildStarted` anywhere in repo (module importers: features/preview/__tests__/eas-build.test.ts) | medium (public API may be intentional) | No - owner decision |
| features/preview/src/server/eas-build.ts:14 | `EasBuildStatus` | type | surfaced at package entry `features/preview/src/server/index.ts`; no import of `EasBuildStatus` anywhere in repo (module importers: features/preview/__tests__/eas-build.test.ts) | medium (public type API may be intentional) | No - owner decision |
| features/preview/src/server/eas-build.ts:16 | `missingExpoToken` | value | surfaced at package entry `features/preview/src/server/index.ts`; no import of `missingExpoToken` anywhere in repo (module importers: features/preview/__tests__/eas-build.test.ts) | medium (public API may be intentional) | No - owner decision |
| features/skills/src/react/hooks.ts:16 | `SkillsRequest` | type | surfaced at package entry `features/skills/src/react/index.tsx`; no import of `SkillsRequest` anywhere in repo (module importers: features/skills/src/react/index.tsx) | medium (public type API may be intentional) | No - owner decision |
| features/store-publishing/src/index.ts:11 | `Credential` | type | surfaced at package entry `features/store-publishing/src/index.ts`; no import of `Credential` anywhere in repo (module importers: apps/shell/server/composition/slices/store-publishing.ts, features/store-publishing/src/__tests__/state.test.ts, features/store-publishing/src/react/hooks.ts, features/store-publishing/src/react/index.tsx) | medium (public type API may be intentional) | No - owner decision |

## 5. Exports used only by tests (not dead, listed for completeness)

24 exports are imported exclusively by test files. Keep them, but they are not production API:
`apps/shell/server/turn-limit.ts:3 defaultTurnLimitMinutes`, `apps/shell/server/write-batch.ts:6 maxAgentBatchBytes`,
`apps/shell/src/composition/app-nav/hooks.ts:22 appSections`, `apps/shell/src/composition/slices/preview-shots.ts:18 previewShotCycle`,
`features/agent-plugins/src/react/hooks.ts:11 createAgentPluginsController`, `features/agent-plugins/src/testing/contract.ts:37 runAgentPluginsContract`,
`features/agent-plugins/src/testing/jini-harness.ts:17 createJiniHarness`, `features/agent-plugins/src/testing/memory-harness.ts:16 createMemoryHarness`,
`features/apps/src/contract.ts:35 parseFacesManifest`, `features/chat/src/react/hooks.ts:314 mergeAppChats`, `features/chat/src/react/kit.tsx:16 DockConversationList`,
`features/chat/src/react/retry-turn.ts:24 retryTurnText`, `features/chat/src/react/turn-progress.ts:5 elapsedTime`, `features/chat/src/react/turn-progress.ts:18 progressForTurn`,
`features/chat/src/server/engine-liveness.ts:7 parseCpuTime`, `features/chat/src/server/engine-liveness.ts:15 treeCpuMs`,
`features/plugins/src/memory.ts:7 createMemoryPluginRegistry`, `features/plugins/src/react/hooks.ts:7 PluginListItem`,
`features/plugins/src/react/hooks.ts:24 createPluginsController`, `features/plugins/src/react/hooks.ts:56 usePlugins`,
`features/plugins/src/testing/index.ts:22 samplePackage`, `features/plugins/src/testing/index.ts:46 runPluginRegistryContractTests`,
`features/preview/src/server/linked.ts:78 linkedLayouts`, `features/preview/src/server/linked.ts:117 linkedWebBuildArgs`.

## 6. Fix plan (small independent units)

1. **Delete the 3 fully unreferenced exports** (group A): `apps/shell/src/shared/shell-pages.ts:30`,
   `features/appearance/src/themes/index.ts:19`, `features/shipping/src/react/hooks.ts:33`.
   One commit; verify with the shell and the two feature typechecks.
2. **Drop `export` in the shell app** (group B rows under `apps/shell`, except `projects.ts`):
   split by folder - `src/shared`, `src/app`, `src/composition`, `server/composition`,
   `composition/desktop`, `desktop.mjs`. Each folder is its own commit and typecheck
   (`pnpm exec tsrs -p apps/shell/tsconfig.json --noEmit`).
3. **Drop `export` in features** (group B rows under `features`): one commit per feature
   (agent-plugins, app-backend, appearance, chat, design, observability, plugins, preview,
   secrets, shipping, skills, store-publishing, trash), each with its package typecheck.
4. **Owner decision on group C** (38 entry-point names): either declare them intentional public
   API (then do nothing) or remove the name from the feature's entry barrel and its source
   export. Do not delete these automatically.
5. **Skip** `apps/shell/server/projects.ts:19 maxProjectFiles` until the in-flight file-cap work
   lands (do-not-touch list), then treat it as unit 2.
6. Optionally remove the stale `.zana-data/` / `.zana-desktop-data/` lines from `.gitignore:27-28`
   (outside the requested scope).
7. Re-run the same audit after each batch; the unused list should shrink by exactly the batch size.

## 7. What I could not verify

- No typecheck, lint or tests were run: this is a report-only job and the rules forbid local
  `tsc`, recursive builds and the full test suite.
- Name-level usage cannot see consumers that rely on inferred types, string-keyed access,
  reflection, or code outside this repo. That is why every entry-point finding is "owner decision"
  rather than "delete".
- Dynamic imports were counted as using the whole module; a dead export behind a namespace
  access could be hidden by that conservatism.
- Runtime `new URL(...)` references were treated as reachability; the "no dead production file"
  result depends on those strings staying accurate.
