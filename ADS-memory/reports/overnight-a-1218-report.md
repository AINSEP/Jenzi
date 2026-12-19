# Jenzi overnight job A

Branch `jenzi/cloud-a-1218`, based on `jenzi/real-ai-evals-1211` at `8818b59`.

1. **Done (`c77e316`).** Removed the three Jini checkouts in the Jenzi CI and Android bridge workflows, the sibling install/build in CI setup, and the Jini lockfile from the cache key. Kept the existing Jenzi checkout layout. The sole test reference to a sibling Jini install was the exported Vue/Vite fixture. It now resolves the pinned Vue and Vite packages from Shell's install. The frozen pnpm install succeeded.
2. **Stale (`78f152f`).** The base already self-hosts Inter Tight through `@fontsource-variable/inter-tight` in `features/appearance/src/themes/fonts.ts`. The plain Shell E2E case in `apps/shell/e2e/appearance.test.mjs` requires a local WOFF2 request and checks both Google Fonts hostnames. The existing offline Vue case also aborts and rejects every external browser request.
3. **Done (`ce13dfc`).** Audited the December 4–10 TASKS entries against the tree, history, and linked reports. Closed 26 completed or superseded entries with inline evidence. Outstanding feature work and cases without confirming evidence remain open.
4. **Done (`138bea9`, `34b933d`).** Pinned Vue 3.5.43 in Shell with item 1. The base already shipped byte-identical runtime and license files under `apps/shell/server/assets/vue/`. Copied both from the locked Vue package into the requested `apps/shell/assets/vue/` location, updated Preview and NOTICE, and removed the duplicate at the old path. The README lists both SHA-256 hashes and the update procedure. The Vue E2E file exercises the asset through offline Preview and verifies both files against the README. Shell has no package `files` list. The new asset directory is excluded from tsrs and Oxlint.

## Validation

- Shell `pnpm exec tsrs -p tsconfig.json --noEmit` passed. An earlier run found the old tracked runtime after the exclusion moved. Removing the verified duplicate cleared the errors.
- `pnpm exec oxlint -c .oxlintrc.json apps/shell` passed with three existing warnings, two in `tool-parity.test.mjs` and one in `appearance.test.mjs`.
- The Vue files match the installed npm package byte for byte. Local tests and builds were skipped as requested. Jenzi CI owns the browser and asset checks.
- The Cloud checkout contains neither the referenced `AI-Dev-Shop/AGENTS.md` nor a sibling Jini repository. No Jini checkout or edits were required.
