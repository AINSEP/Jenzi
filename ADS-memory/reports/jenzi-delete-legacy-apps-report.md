# Jenzi legacy-app removal

- Removed `apps/admin`, `apps/desktop`, `apps/server` and `apps/vibecoding` (772 tracked files, 159,549 lines). This commit leaves Shell and feature source unchanged.
- Repointed `pnpm dev` to Shell desktop. Removed `desktop:legacy`, the unused Vitest alias, four lockfile importers, stale CI timings and legacy boundary scope. Retained upstream attribution.
- Frozen installs, Shell typecheck, boundaries (9 unchanged findings), desktop and browser boot smokes passed twice. Appearance checks also passed twice after rebase.
- Legacy red files: 11 before, 0 scheduled after. The two full CI sweeps had 7 and 9 failing files. The two one-off failures passed focused retries.
- All seven recurring failures reproduced on the untouched checkout and again on the rebased cleanup. No new repeatable failures were observed.
- The tool-coverage gate did not pass. One sweep hit the pre-existing missing bootstrap allowlist reference, and the other lacked fixture evidence after the plugin timeout.
