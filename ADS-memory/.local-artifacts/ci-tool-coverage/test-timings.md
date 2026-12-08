# Jenzi deterministic test timing — Cloud

Jenzi code `25d23ae`, Jini `7e278ef`, Linux 4 vCPU, Node 24.22.3, pnpm 9.0.0 (Jenzi) and 10.33.2 (Jini). One file per process, wall time including runner startup and cleanup. All Node tests used `HOME=/workspace/cloud-home`, workspace-only temp and pinned Chromium. CDP was off. These are Cloud measurements, not GitHub Actions bills.

Setup took about 6m18s (cached Jini install, full Jini build, Jenzi install; Chromium already present). Shell typecheck 26.85s passed. Boundaries 5.67s passed with nine reviewed findings, no allowance changes.

108 tracked test/spec files. 8 measured, 15 excluded at file level, 85 pending and 0 partly measured. 1 measured files red. Measured elapsed 0.00m unit/integration script runner + 8.43m E2E, including red runtime and any caps.

Local fake provider accounts and fake engine binaries are fixtures, not real logins. Native desktop checks go in a separate Linux-display or macOS lane. Red deterministic cases stay in the proposed inventory; establish a green baseline before requiring the check. The `cross-page-evals` file times scripted wiring against a fake engine/vendor, not real model evals.

| File | Wall s | Result | Scope or note |
| --- | ---: | --- | --- |
| `apps/admin/__tests__/entity-draft-rules.test.ts` | — | Pending |  |
| `apps/admin/__tests__/in-memory-entity-port.test.ts` | — | Pending |  |
| `apps/desktop/__tests__/credential-vault.test.ts` | — | Pending |  |
| `apps/desktop/__tests__/project-identity.test.ts` | — | Pending |  |
| `apps/desktop/__tests__/project-lifecycle.test.ts` | — | Pending |  |
| `apps/desktop/__tests__/project-ports.test.ts` | — | Pending |  |
| `apps/desktop/__tests__/project-process.test.ts` | — | Pending |  |
| `apps/desktop/__tests__/project-registry.test.ts` | — | Pending |  |
| `apps/desktop/__tests__/project-storage.test.ts` | — | Pending |  |
| `apps/desktop/__tests__/project-supervisor.test.ts` | — | Pending |  |
| `apps/server/__tests__/admin-routes.test.ts` | — | Pending |  |
| `apps/server/__tests__/sandbox-routes.test.ts` | — | Pending |  |
| `apps/server/__tests__/sandbox/errors.test.ts` | — | Pending |  |
| `apps/server/__tests__/sandbox/local-session.test.ts` | — | Pending |  |
| `apps/server/__tests__/sandbox/local-template.test.ts` | — | Pending |  |
| `apps/server/__tests__/sandbox/project-root.test.ts` | — | Pending |  |
| `apps/server/__tests__/security.test.ts` | — | Pending |  |
| `apps/shell/__tests__/memory-ipc.test.ts` | — | Pending |  |
| `apps/shell/e2e/agent-plugins.test.mjs` | — | Pending |  |
| `apps/shell/e2e/agy-approval.test.mjs` | — | Pending |  |
| `apps/shell/e2e/agy-inventory.test.mjs` | — | Pending |  |
| `apps/shell/e2e/ai-providers.test.mjs` | — | Pending |  |
| `apps/shell/e2e/ai-tool-coverage.test.mjs` | 50.89 | Pass | Single catalog/evidence run via observation-only loader; all four cases passed. Overlapped the tail of baseline gates. |
| `apps/shell/e2e/ainsep-bridge-regressions.test.mjs` | — | Pending |  |
| `apps/shell/e2e/app-actions.test.mjs` | 23.36 | Red | 0 pass, 1 red. |
| `apps/shell/e2e/app-backend.test.mjs` | — | Pending |  |
| `apps/shell/e2e/appearance-2.test.mjs` | 186.22 | Pass | 53 pass, 0 red. |
| `apps/shell/e2e/appearance-modal.test.mjs` | — | Pending |  |
| `apps/shell/e2e/appearance.test.mjs` | — | Pending |  |
| `apps/shell/e2e/brand-logo.test.mjs` | — | Pending |  |
| `apps/shell/e2e/browser-intent.test.mjs` | 13.05 | Pass | 1 pass, 0 red. |
| `apps/shell/e2e/browser-windows.test.mjs` | — | Pending |  |
| `apps/shell/e2e/cross-page-evals.test.mjs` | 121.18 | Pass | 5 pass, 0 red, 1 TODO. |
| `apps/shell/e2e/design-board-memory.test.mjs` | — | Pending |  |
| `apps/shell/e2e/design-board.test.mjs` | — | Pending |  |
| `apps/shell/e2e/design-controls.test.mjs` | — | Pending |  |
| `apps/shell/e2e/design-export.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/design-recreate.test.mjs` | — | Pending |  |
| `apps/shell/e2e/design-samples.test.mjs` | — | Pending |  |
| `apps/shell/e2e/design-storage.test.mjs` | — | Pending |  |
| `apps/shell/e2e/design-tooltip.test.mjs` | — | Pending |  |
| `apps/shell/e2e/design-undo.test.mjs` | — | Pending |  |
| `apps/shell/e2e/desktop-brand.test.mjs` | — | Pending | Linux asset test only; two native macOS cases skipped. |
| `apps/shell/e2e/desktop-cdp.test.mjs` | — | Excluded | Native Electron/CDP/display or speech runtime; separate native job. |
| `apps/shell/e2e/desktop-linked-compat.test.mjs` | — | Excluded | Native Electron/CDP/display or speech runtime; separate native job. |
| `apps/shell/e2e/dock-parity.test.mjs` | — | Pending |  |
| `apps/shell/e2e/engineering-guidance.test.mjs` | — | Pending | Three signed-in real engine cases stay skipped (do not set JENZI_PLUGIN_LIVE_ENGINE). |
| `apps/shell/e2e/expo-download-approval.test.mjs` | — | Pending |  |
| `apps/shell/e2e/expo-phone.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/iframe-isolation.spec.mjs` | — | Pending |  |
| `apps/shell/e2e/instance-ports.test.mjs` | — | Excluded | Native Electron plus real Expo runtime. |
| `apps/shell/e2e/integrations.test.mjs` | — | Pending |  |
| `apps/shell/e2e/linked-agent.test.mjs` | — | Excluded | Signed-in Anthropic/real CLI plus real linked Expo dependencies. |
| `apps/shell/e2e/linked-board-actions.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/linked-board-fields.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/linked-board-rule.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/linked-demo.test.mjs` | — | Excluded | Demo plus real Expo SDK/starter dependencies. |
| `apps/shell/e2e/linked-preview-browser.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/local-browser.test.mjs` | — | Pending |  |
| `apps/shell/e2e/memory-chip.test.mjs` | — | Pending | Five native Electron display/CDP cases excluded. |
| `apps/shell/e2e/observability-agent.test.mjs` | — | Pending |  |
| `apps/shell/e2e/observability-generated.test.mjs` | — | Pending | Linked web crash case needs a real linked export. |
| `apps/shell/e2e/observability.test.mjs` | — | Pending |  |
| `apps/shell/e2e/phone-qr-verify.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/phone-qr.test.mjs` | — | Excluded | Real Expo SDK/export or linked starter deps (phone-qr-verify also has native macOS). |
| `apps/shell/e2e/preview-build-recovery.test.mjs` | — | Pending |  |
| `apps/shell/e2e/preview-package.test.mjs` | — | Pending |  |
| `apps/shell/e2e/preview-phone-panel.test.mjs` | — | Pending |  |
| `apps/shell/e2e/preview-repair.test.mjs` | — | Pending |  |
| `apps/shell/e2e/preview-restart.test.mjs` | — | Pending |  |
| `apps/shell/e2e/preview-status.test.mjs` | — | Pending | Mixed runtime-error case also launches a real linked Expo web export; synthetic URL redaction is React-only and stays in CI. |
| `apps/shell/e2e/preview-storage.test.mjs` | — | Pending |  |
| `apps/shell/e2e/secrets.test.mjs` | — | Pending |  |
| `apps/shell/e2e/settings-language.test.mjs` | — | Pending |  |
| `apps/shell/e2e/shell-nav.test.mjs` | — | Pending |  |
| `apps/shell/e2e/shell-typecheck.test.mjs` | — | Pending |  |
| `apps/shell/e2e/shipping.test.mjs` | — | Pending |  |
| `apps/shell/e2e/show-the-result.test.mjs` | — | Pending | Scripted caller flow still builds linked Expo via the SDK. |
| `apps/shell/e2e/sidebar-reorder.test.mjs` | — | Excluded | Native Electron/CDP/display or speech runtime; separate native job. |
| `apps/shell/e2e/skills.test.mjs` | — | Pending |  |
| `apps/shell/e2e/startup-timing.test.mjs` | — | Pending |  |
| `apps/shell/e2e/stay-on-current-tab.test.mjs` | — | Pending |  |
| `apps/shell/e2e/tool-parity.test.mjs` | 50.35 | Pass | 7 pass, 0 red. |
| `apps/shell/e2e/topbar-color-mode.test.mjs` | — | Pending |  |
| `apps/shell/e2e/trash.test.mjs` | — | Pending |  |
| `apps/shell/e2e/two-tab-nav.test.mjs` | — | Pending |  |
| `apps/shell/e2e/visual-polish.test.mjs` | — | Pending |  |
| `apps/shell/e2e/voice-input.test.mjs` | — | Excluded | Native Electron/CDP/display or speech runtime; separate native job. |
| `apps/shell/e2e/vue-starter.test.mjs` | — | Pending |  |
| `apps/shell/e2e/workbench-terminal.test.mjs` | — | Pending |  |
| `apps/shell/e2e/workspace-undo-native-owner.test.mjs` | — | Pending |  |
| `apps/shell/e2e/workspace-undo-native-receipt.test.mjs` | 23.15 | Pass | 8 pass, 0 red. |
| `apps/shell/e2e/workspace-undo-unverified.test.mjs` | — | Pending |  |
| `apps/shell/e2e/workspace-undo.test.mjs` | 37.56 | Pass | 1 pass, 0 red. |
| `development/scripts/boundaries.test.mjs` | — | Pending |  |
| `examples/linked-task-list/e2e/starter-contrast.test.mjs` | — | Pending | Linked starter contrast check depends on checked-in starter lockfile plus compatible cached deps. |
| `features/agent-plugins/__tests__/conformance.test.ts` | — | Pending |  |
| `features/agent-plugins/__tests__/hooks.test.ts` | — | Pending |  |
| `features/agent-plugins/__tests__/manifest.test.ts` | — | Pending |  |
| `features/agent-plugins/__tests__/service.test.ts` | — | Pending |  |
| `features/observability/__tests__/memory-snapshot.test.ts` | — | Pending |  |
| `features/plugins/src/__tests__/folder.test.ts` | — | Pending |  |
| `features/plugins/src/__tests__/hooks.test.ts` | — | Pending |  |
| `features/plugins/src/__tests__/registry.contract.test.ts` | — | Pending |  |
| `features/plugins/src/__tests__/service.test.ts` | — | Pending |  |
| `features/plugins/src/__tests__/sqlite-adapter.test.ts` | — | Pending |  |
| `features/plugins/src/__tests__/surfaces.test.ts` | — | Pending |  |
| `features/plugins/src/__tests__/tools.test.ts` | — | Pending |  |
