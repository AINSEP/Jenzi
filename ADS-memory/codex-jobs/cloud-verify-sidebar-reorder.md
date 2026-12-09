<<SUBAGENT_DISPATCH>> Codex Cloud task verify-sidebar-reorder: independent cross-check of the sidebar reorder build, b36fc03..92e64ef on jenzi/visible-shell. Do not change source files.

Use the environment's start skill for env vars. Never write to /tmp. Use `HOME=/workspace/cloud-home` and run one test file at a time.

Be adversarial:
1. Does the diff match ADS-memory/reports/plans/sidebar-reorder.md, including its Coordinator decision?
2. Does it reuse Jini's `Sidebar.CustomizableNav`, `createSidebarCustomization` and `@jini-ai/ui/sortable`, with no home-made drag code?
3. Is all React state in hooks.ts?
4. Does the "Sidebar links" hide/show behaviour still exist, or was it lost when features/sidebar-links/src/react/index.tsx was deleted? Prove it in the running app.
5. Do the root `react`/`react-dom` 19.2.4 overrides break any workspace package that declares a different React range?
6. Are the 706a7f4 and e65fde3 fixture changes real fixes, or do they mask a product bug? For example, does a real user lose the sidebar order on a hard quit?

Re-run each step and quote the results:
- `pnpm install --frozen-lockfile`;
- tsc;
- `pnpm -s jenzi:boundaries:ci`;
- e2e/sidebar-reorder twice;
- shell-nav, two-tab-nav, visual-polish, appearance and dock-parity.

Check any failure at b36fc03 too.

Push ONLY ADS-memory/reports/jenzi-verify-sidebar-reorder-report.md, 15 lines or fewer, to a NEW branch `jenzi/verify-sidebar-reorder`. Never push to jenzi/visible-shell. List each finding with severity, file:line and repro, or write "no findings".
