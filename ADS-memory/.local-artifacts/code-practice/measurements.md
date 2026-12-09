# Read-only ESLint measurements

Measured `d821963fbaaf28e6a2cd46a2cd0641ad47931056` with ESLint 10.8.0, SonarJS 4.2.0, and typescript-eslint 8.65.0 from the sibling Jini install. No autofix or product edits. All included files parsed.

| Scope | Files | Lines >50 | Lines >80 | Cyclomatic >10 | Cognitive >10 | Depth >3 | Args shape |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| apps/admin | 603 | 221 | 97 | 12 | 5 | 3 | 899 |
| apps/desktop | 46 | 12 | 6 | 4 | 0 | 1 | 49 |
| apps/server | 13 | 5 | 3 | 2 | 0 | 0 | 42 |
| apps/shell | 102 | 35 | 14 | 55 | 41 | 10 | 234 |
| apps/vibecoding | 21 | 9 | 2 | 4 | 5 | 5 | 25 |
| examples/linked-task-list | 16 | 3 | 0 | 4 | 1 | 0 | 3 |
| features/agent-plugins | 16 | 4 | 1 | 4 | 1 | 0 | 27 |
| features/ai-providers | 9 | 3 | 0 | 4 | 1 | 0 | 20 |
| features/app-backend | 11 | 4 | 0 | 3 | 1 | 0 | 25 |
| features/appearance | 12 | 4 | 3 | 8 | 8 | 2 | 24 |
| features/apps | 4 | 3 | 0 | 0 | 0 | 0 | 6 |
| features/chat | 18 | 16 | 7 | 15 | 10 | 13 | 45 |
| features/design | 12 | 7 | 6 | 12 | 9 | 3 | 53 |
| features/integrations | 8 | 2 | 1 | 1 | 0 | 0 | 9 |
| features/observability | 9 | 2 | 1 | 4 | 4 | 0 | 9 |
| features/plugins | 15 | 5 | 0 | 2 | 0 | 0 | 18 |
| features/preview | 21 | 18 | 7 | 28 | 19 | 12 | 62 |
| features/secrets | 4 | 2 | 1 | 1 | 1 | 0 | 7 |
| features/settings | 3 | 0 | 0 | 0 | 0 | 0 | 1 |
| features/shipping | 8 | 4 | 3 | 3 | 3 | 1 | 22 |
| features/sidebar-links | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| features/skills | 7 | 0 | 0 | 1 | 0 | 0 | 8 |
| features/terminal | 4 | 1 | 1 | 0 | 0 | 0 | 4 |
| features/trash | 4 | 1 | 1 | 1 | 1 | 0 | 12 |
| features/voice-input | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| **Retained total** | 365 | 140 | 57 | 156 | 105 | 47 | 705 |
| **Including old Admin** | 968 | 361 | 154 | 168 | 110 | 50 | 1604 |

- Scope: Git-tracked JS/TS (incl. JSX and ESM/CJS) under apps, features, packages, and the linked example. Excludes tests, fixtures, declarations, generated/build/vendor trees, migration directories and the checked-in Vue browser runtime. That Vue file was linted on the single pass but removed from totals, and the replay harness excludes it up front. No inline rule disables.
- ESLint core `max-lines-per-function` at both thresholds, ignoring comments/blank lines and omitting IIFEs themselves (ESLint default). A >80 hit is also a >50 hit. `complexity` uses core defaults apart from max 10. Depth counts ESLint block diagnostics, not unique functions. SonarJS cognitive complexity uses max 10. Same Jenzi thresholds across all rows, including the app marked for deletion.
- The references provide an argument convention but no executable Args rule. The measurement runs an explicit ESLint signature rule for executable functions with 2+ real parameters (including methods and callbacks, excluding TS `this`). It expects an object-like first parameter and an object-pattern/identifier second parameter defaulted to literal `{}`. It checks required/optional flags when types are inline. Named aliases and inferred JS shapes are not resolved. Counts are exact for this syntax rule and broader than a positional regex, not a claim that every callback can change its contract.
- Replay from the Jenzi root with sibling Jini installed: `HOME=/workspace/cloud-home node ADS-memory/.local-artifacts/code-practice/measure-eslint.mjs`. [Exact file and batch inventory](files.tsv).

## React state and re-export candidates

AST scan over the retained lint scope found 10 application/feature TSX files calling React useState/useEffect and one linked-example file. Move product-owned state/effects to hooks.ts; preserve dependencies and cleanup.

- `apps/shell/src/features/workspace/index.tsx` (useEffect)
- `examples/linked-task-list/apps/web/src/App.tsx` (useState)
- `features/app-backend/src/react/index.tsx` (useState,useEffect)
- `features/chat/src/react/agy-approval.tsx` (useState,useEffect)
- `features/chat/src/react/index.tsx` (useState)
- `features/chat/src/react/tool-confirmation.tsx` (useState,useEffect)
- `features/design/src/react/BoardCanvas.tsx` (useState,useEffect)
- `features/observability/src/react/memory-chip.tsx` (useEffect,useState)
- `features/preview/src/react/expo-approval.tsx` (useState,useEffect)
- `features/preview/src/react/preview.tsx` (useState,useEffect)
- `features/terminal/src/react/panel.tsx` (useState,useEffect)

19 pure re-export files (export statements with optional type-only imports). This separates shallow forwarding from composition that actually binds ports and package entry points. The latter may be required; count alone is not a mandate to delete.

- `apps/server/src/sandbox/index.ts` → ./local-provider.ts,./runtime.ts,./runtime.ts,./local-provider.ts,./local-session.ts,./local-template.ts
- `apps/shell/composition/app-catalog.ts` → @jenzi/apps/contract
- `apps/shell/composition/chat-contract.ts` → @jenzi/chat/contract
- `apps/shell/composition/design-contract.ts` → @jenzi/design/contract
- `apps/shell/composition/preview-contract.ts` → @jenzi/preview/contract
- `apps/shell/server/composition/slices/appearance.ts` → @jenzi/appearance/server,@jenzi/appearance/contract
- `features/agent-plugins/src/index.ts` → ./manifest.ts,./errors.ts,./types.ts,./service.ts,./memory.ts,./jini-store.ts,./tools.ts
- `features/agent-plugins/src/testing/index.ts` → ./contract.ts,./memory-harness.ts,./jini-harness.ts
- `features/appearance/src/shared/index.ts` → ./appearance.ts,./appearance.ts,./theme-package.ts,./theme-package.ts,../themes/config.ts,../themes/contract.ts
- `features/appearance/src/themes/contract.ts` → @jini-ai/theming
- `features/chat/src/server/index.ts` → ./agent.ts,./chat-history.ts,./chat-attachments.ts
- `features/integrations/src/index.ts` → ./store.ts,./federation.ts
- `features/observability/src/server/index.ts` → ../index.ts,./log-buffer.ts,./log-file.ts,./memory-snapshot.ts,./memory-tool.ts
- `features/plugins/src/index.ts` → ./errors.ts,./types.ts,./ports.ts,./manifest.ts,./memory.ts,./sqlite-store.ts,./folder.ts,./service.ts,./tools.ts,./surfaces.ts
- `features/preview/src/react/index.ts` → ./preview,./preview.hooks,./preview-window.hooks,./host.ts
- `features/preview/src/server/index.ts` → ./build-cache.ts,./observation.ts,./render.ts,./expo-preview.ts,./expo-cache.ts,./linked.ts,./expo-phone-lan.ts,./expo-host.ts
- `features/shipping/src/server/index.ts` → ./operations.ts,./github.ts,./store.ts,../receipt.ts
- `features/shipping/src/server/store.ts` → @jini-ai/devops/backup/plan-store,@jini-ai/devops/backup/push-jobs,@jini-ai/devops/backup/site/sources,@jini-ai/devops/backup/site/push-content,@jini-ai/core
- `features/terminal/src/react/index.ts` → ./panel,./hooks

## Baseline proof

- Sibling Jini frozen install and recursive build passed. Jenzi frozen install under pnpm 9.0.0 passed.
- `pnpm -C apps/shell exec tsc --noEmit` passed. `pnpm -s jenzi:boundaries:ci` passed with 9 reviewed findings, unchanged.
- Existing `apps/server/__tests__/admin-routes.test.ts` passed (4/4). It tests the retained legacy HTTP/HMR adapter contract, not full Electron startup.
- Existing `apps/shell/e2e/settings-language.test.mjs` passed (1/1) with workspace scratch, isolated home/ports and CDP off. The seven optional plugin payloads were unavailable, as recorded in the CI sweep; this case still ran and passed.
