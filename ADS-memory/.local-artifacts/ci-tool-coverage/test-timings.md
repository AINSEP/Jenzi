# Jenzi deterministic test timing — Cloud

Original measurement at Jenzi `25d23ae`. Follow-up timing at `b9308e0`, Jini `7e278ef`, Linux 4 vCPU, Node 24.22.3, pnpm 9.0.0 (Jenzi) and 10.33.2 (Jini). One file per process, wall time including runner startup and cleanup. All Node tests used `HOME=/workspace/cloud-home`, workspace-only temp and pinned Chromium. CDP was off. These are Cloud measurements, not GitHub Actions bills.

Original setup took about 6m18s (cached Jini install, full Jini build, Jenzi install; Chromium already present). The follow-up shell typecheck passed in 10.02s and boundaries passed in 3.25s with nine reviewed findings and no allowance changes.

110 tracked test/spec files. 95 remeasured at `b9308e0` (test sources unchanged at `2361bdd`), 0 carried forward from `25d23ae`, 15 excluded at file level, 0 pending. The untouched baseline took 30.38m and had 23 red files. With targeted fixture reruns, the table has 18 remaining baseline reds, no timeouts, and 1.80m unit/integration + 31.15m E2E. This is not a fresh full-suite run.

Local fake provider accounts and fake engine binaries are fixtures, not real logins. Native desktop checks go in a separate Linux-display or macOS lane. Red deterministic cases stay in the proposed inventory; establish a green baseline before requiring the check. The `cross-page-evals` file times scripted wiring against a fake engine/vendor, not real model evals.

| File | Wall s | Result | Scope or note |
| --- | ---: | --- | --- |
| `apps/admin/__tests__/entity-draft-rules.test.ts` | 1.89 | Red | Linked Admin field-rule signature mismatch. |
| `apps/admin/__tests__/in-memory-entity-port.test.ts` | 1.13 | Pass |  |
| `apps/desktop/__tests__/credential-vault.test.ts` | 1.29 | Red | Linked Sidecar expects an atomic writer port. |
| `apps/desktop/__tests__/project-identity.test.ts` | 1.07 | Pass |  |
| `apps/desktop/__tests__/project-lifecycle.test.ts` | 1.36 | Red | Red on the untouched baseline. |
| `apps/desktop/__tests__/project-ports.test.ts` | 1.23 | Red | Red on the untouched baseline. |
| `apps/desktop/__tests__/project-process.test.ts` | 6.55 | Red | Red on the untouched baseline. |
| `apps/desktop/__tests__/project-registry.test.ts` | 1.41 | Red | Red on the untouched baseline. |
| `apps/desktop/__tests__/project-storage.test.ts` | 1.19 | Pass |  |
| `apps/desktop/__tests__/project-supervisor.test.ts` | 1.71 | Red | Red on the untouched baseline. |
| `apps/server/__tests__/admin-routes.test.ts` | 0.96 | Pass |  |
| `apps/server/__tests__/sandbox-routes.test.ts` | 1.75 | Pass |  |
| `apps/server/__tests__/sandbox/errors.test.ts` | 0.93 | Red | Linked Sandbox error lacks legacy category. |
| `apps/server/__tests__/sandbox/local-session.test.ts` | 3.52 | Red | Red on the untouched baseline. |
| `apps/server/__tests__/sandbox/local-template.test.ts` | 0.78 | Pass |  |
| `apps/server/__tests__/sandbox/project-root.test.ts` | 0.83 | Red | Linked Sandbox error lacks legacy category. |
| `apps/server/__tests__/security.test.ts` | 61.76 | Red | Linked HTTP Kit no longer exports bearerTokenFromHeader; HTTP cases timed out. |
| `apps/shell/__tests__/memory-ipc.test.ts` | 0.47 | Pass | Uses node:test rather than Vitest. Two Node runs passed. |
| `apps/shell/e2e/agent-plugins.test.mjs` | 91.59 | Red | Reviewed seven-plugin payload is missing. |
| `apps/shell/e2e/agy-approval.test.mjs` | 11.99 | Pass |  |
| `apps/shell/e2e/agy-inventory.test.mjs` | 9.71 | Pass |  |
| `apps/shell/e2e/ai-providers.test.mjs` | 53.61 | Pass |  |
| `apps/shell/e2e/ai-tool-coverage.test.mjs` | 20.19 | Pass | Single catalog/evidence run via observation-only loader; all four cases passed. Overlapped the tail of baseline gates. |
| `apps/shell/e2e/ainsep-bridge-regressions.test.mjs` | 25.17 | Pass |  |
| `apps/shell/e2e/app-actions.test.mjs` | 12.50 | Pass | Baseline red at 10.51s (fixture dock response aborted). Remeasured with terminal-frame capture and then passed again. |
| `apps/shell/e2e/app-backend.test.mjs` | 72.99 | Red | Known generated-app data endpoint failures. |
| `apps/shell/e2e/appearance-2.test.mjs` | 75.32 | Pass | 53 pass, 0 red. |
| `apps/shell/e2e/appearance-modal.test.mjs` | 11.14 | Pass |  |
| `apps/shell/e2e/appearance.test.mjs` | 70.59 | Pass |  |
| `apps/shell/e2e/brand-logo.test.mjs` | 7.81 | Pass |  |
| `apps/shell/e2e/browser-intent.test.mjs` | 6.58 | Pass | 1 pass, 0 red. |
| `apps/shell/e2e/browser-windows.test.mjs` | 11.38 | Pass |  |
| `apps/shell/e2e/chat-history-migration.test.mjs` | 1.47 | Pass | Added since `25d23ae`. |
| `apps/shell/e2e/chat-run-scope.test.mjs` | 0.93 | Pass | Added since `25d23ae`. |
| `apps/shell/e2e/cross-page-evals.test.mjs` | 60.91 | Pass | 5 pass, 0 red, 1 TODO. |
| `apps/shell/e2e/design-board-memory.test.mjs` | 17.00 | Pass |  |
| `apps/shell/e2e/design-board.test.mjs` | 16.42 | Pass |  |
| `apps/shell/e2e/design-controls.test.mjs` | 10.23 | Pass |  |
| `apps/shell/e2e/design-export.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/design-recreate.test.mjs` | 14.81 | Pass |  |
| `apps/shell/e2e/design-samples.test.mjs` | 11.02 | Red | Known Design samples baseline failure. |
| `apps/shell/e2e/design-storage.test.mjs` | 0.33 | Pass |  |
| `apps/shell/e2e/design-tooltip.test.mjs` | 10.79 | Pass |  |
| `apps/shell/e2e/design-undo.test.mjs` | 21.70 | Pass |  |
| `apps/shell/e2e/desktop-brand.test.mjs` | 0.14 | Pass | Linux asset test only; two native macOS cases skipped. |
| `apps/shell/e2e/desktop-cdp.test.mjs` | — | Excluded | Native Electron/CDP/display or speech runtime; separate native job. |
| `apps/shell/e2e/desktop-linked-compat.test.mjs` | — | Excluded | Native Electron/CDP/display or speech runtime; separate native job. |
| `apps/shell/e2e/dock-parity.test.mjs` | 265.40 | Pass |  |
| `apps/shell/e2e/engineering-guidance.test.mjs` | 8.54 | Red | Reviewed seven-plugin payload is missing. Three live cases remain skipped. |
| `apps/shell/e2e/expo-download-approval.test.mjs` | 12.66 | Pass |  |
| `apps/shell/e2e/expo-phone.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/iframe-isolation.spec.mjs` | 9.64 | Pass |  |
| `apps/shell/e2e/instance-ports.test.mjs` | — | Excluded | Native Electron plus real Expo runtime. |
| `apps/shell/e2e/integrations.test.mjs` | 41.88 | Pass |  |
| `apps/shell/e2e/linked-agent.test.mjs` | — | Excluded | Signed-in Anthropic/real CLI plus real linked Expo dependencies. |
| `apps/shell/e2e/linked-board-actions.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/linked-board-fields.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/linked-board-rule.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/linked-demo.test.mjs` | — | Excluded | Demo plus real Expo SDK/starter dependencies. |
| `apps/shell/e2e/linked-preview-browser.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/local-browser.test.mjs` | 0.58 | Pass |  |
| `apps/shell/e2e/memory-chip.test.mjs` | 17.15 | Pass | Five native Electron display/CDP cases excluded. |
| `apps/shell/e2e/observability-agent.test.mjs` | 4.67 | Pass |  |
| `apps/shell/e2e/observability-generated.test.mjs` | 11.07 | Pass | Linked web crash case needs a real linked export. |
| `apps/shell/e2e/observability.test.mjs` | 27.46 | Pass |  |
| `apps/shell/e2e/phone-qr-verify.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/phone-qr.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/preview-build-recovery.test.mjs` | 10.28 | Pass |  |
| `apps/shell/e2e/preview-package.test.mjs` | 38.01 | Pass |  |
| `apps/shell/e2e/preview-phone-panel.test.mjs` | 14.28 | Pass |  |
| `apps/shell/e2e/preview-repair.test.mjs` | 119.80 | Pass | Baseline red at 3.45s (React expected 5670–5679 and Expo expected 5750–5759). Remeasured with per-case ports and then passed again. |
| `apps/shell/e2e/preview-restart.test.mjs` | 60.80 | Pass | Baseline red at 48.05s (the restore-budget case expected 5700–5709). Remeasured with per-case ports and then passed again. |
| `apps/shell/e2e/preview-status.test.mjs` | 28.94 | Pass | Mixed runtime-error case also launches a real linked Expo web export; synthetic URL redaction is React-only and stays in CI. |
| `apps/shell/e2e/preview-storage.test.mjs` | 15.81 | Pass |  |
| `apps/shell/e2e/secrets.test.mjs` | 26.23 | Pass |  |
| `apps/shell/e2e/settings-language.test.mjs` | 13.12 | Pass |  |
| `apps/shell/e2e/shell-nav.test.mjs` | 45.45 | Pass |  |
| `apps/shell/e2e/shell-typecheck.test.mjs` | 12.21 | Pass |  |
| `apps/shell/e2e/shipping.test.mjs` | 56.57 | Red | Red on the untouched baseline. |
| `apps/shell/e2e/show-the-result.test.mjs` | 30.60 | Pass | Baseline red at 11.28s (Design scratch fence). Isolated the real linked Expo subcase and moved fixture storage outside the checkout. Vite cleanup retry fixed the later ENOTEMPTY. Passed twice. |
| `apps/shell/e2e/sidebar-reorder.test.mjs` | — | Excluded | Native Electron/CDP/display or speech runtime; separate native job. |
| `apps/shell/e2e/skills.test.mjs` | 39.47 | Pass |  |
| `apps/shell/e2e/startup-timing.test.mjs` | 42.75 | Pass |  |
| `apps/shell/e2e/stay-on-current-tab.test.mjs` | 18.65 | Pass |  |
| `apps/shell/e2e/tool-parity.test.mjs` | 19.80 | Pass | 7 pass, 0 red. |
| `apps/shell/e2e/topbar-color-mode.test.mjs` | 9.33 | Pass |  |
| `apps/shell/e2e/trash.test.mjs` | 31.16 | Pass |  |
| `apps/shell/e2e/two-tab-nav.test.mjs` | 54.00 | Pass | Baseline red at 50.30s (fixture dock response aborted). Passed twice with terminal-frame capture. |
| `apps/shell/e2e/visual-polish.test.mjs` | 34.53 | Pass |  |
| `apps/shell/e2e/voice-input.test.mjs` | — | Excluded | Native Electron/CDP/display or speech runtime; separate native job. |
| `apps/shell/e2e/vue-starter.test.mjs` | 17.29 | Pass |  |
| `apps/shell/e2e/workbench-terminal.test.mjs` | 10.88 | Pass |  |
| `apps/shell/e2e/workspace-undo-native-owner.test.mjs` | 6.87 | Pass |  |
| `apps/shell/e2e/workspace-undo-native-receipt.test.mjs` | 12.54 | Pass | 8 pass, 0 red. |
| `apps/shell/e2e/workspace-undo-unverified.test.mjs` | 34.56 | Pass |  |
| `apps/shell/e2e/workspace-undo.test.mjs` | 19.22 | Pass | 1 pass, 0 red. |
| `development/scripts/boundaries.test.mjs` | 5.75 | Pass |  |
| `examples/linked-task-list/e2e/starter-contrast.test.mjs` | 0.46 | Red | The fixture still references the pre-move linked-web-build.mjs path. |
| `features/agent-plugins/__tests__/conformance.test.ts` | 0.86 | Red | Red on the untouched baseline. |
| `features/agent-plugins/__tests__/hooks.test.ts` | 0.81 | Pass |  |
| `features/agent-plugins/__tests__/manifest.test.ts` | 0.96 | Pass |  |
| `features/agent-plugins/__tests__/service.test.ts` | 1.47 | Pass |  |
| `features/observability/__tests__/memory-snapshot.test.ts` | 0.32 | Pass | Uses node:test rather than Vitest. Two Node runs passed. |
| `features/plugins/src/__tests__/folder.test.ts` | 1.29 | Pass |  |
| `features/plugins/src/__tests__/hooks.test.ts` | 0.80 | Pass |  |
| `features/plugins/src/__tests__/registry.contract.test.ts` | 1.34 | Pass |  |
| `features/plugins/src/__tests__/service.test.ts` | 1.15 | Pass |  |
| `features/plugins/src/__tests__/sqlite-adapter.test.ts` | 1.27 | Pass |  |
| `features/plugins/src/__tests__/surfaces.test.ts` | 1.30 | Pass |  |
| `features/plugins/src/__tests__/tools.test.ts` | 1.14 | Pass |  |
