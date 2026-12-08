<<SUBAGENT_DISPATCH>> Codex Cloud task plan-theming: install @jini-ai/theming and PLAN how Jenzi adopts it. The owner approved the download on 2026-12-08. Do not change source files other than the install.

Use the environment's start skill for env vars. Never write to /tmp.

1. Run `pnpm -C apps/shell add @jini-ai/theming@0.7.8`. Use 0.7.9 if it is on npm AND all of Jenzi's @jini-ai/* are bumped together; otherwise stay at 0.7.8, which Jenzi pins. Keep a single react and react-dom 19.2.4; the root overrides exist. Record the version and unpacked size. If the registry is unreachable, report that and stop.
2. Inventory the real exports and .d.ts of the installed dist. For each of the six theming asks in ADS-memory/reports/jenzi-jini-0710-asks.md §6, mark it SHIPPED, PARTIAL or MISSING, citing the export name and file.
3. Plan replacing Jenzi's home-made appearance code with the package where the package covers it:
   - apps/shell/src/features/appearance/*;
   - apps/shell/src/shared/{appearance,theme-package}.ts;
   - apps/shell/src/themes/*;
   - apps/shell/server/{appearance,project-tools}.ts.

   Include the lines removed versus added, the red→green E2E case names, and which existing appearance or theme tests must stay green. Keep React state in hooks.ts and reuse Jini/Tovu, with no home-made UI.

Push to jenzi/visible-shell, rebasing on its tip first:
- the package.json and lockfile change, only if tsc still passes;
- ADS-memory/reports/plans/theming-adoption.md, 40 lines or fewer;
- ADS-memory/reports/jenzi-theming-coverage.md, the six-ask table.

No other changes.
