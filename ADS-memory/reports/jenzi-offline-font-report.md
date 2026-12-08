# Jenzi offline font startup
- Regression in `apps/shell/e2e/appearance.test.mjs`: “Plain shell finishes loading and Apps works while Glide Google Fonts stalls”.
- Red on unmodified production code at `557816b`: “Expected document.readyState to reach complete within 4 seconds while Google Fonts was pending, got interactive.” [Log](../.local-artifacts/offline-font/red.log)
- Green twice with the request still held: load completes, Glide keeps its fallback stack, and Apps opens the New app form. [Run 1](../.local-artifacts/offline-font/green-1.log) · [Run 2](../.local-artifacts/offline-font/green-2.log)
- `features/appearance/src/react/runtime.ts` paints the existing tokens with their system fallbacks first and defers theme imports and the saved Google font override until window load. Font URLs, weights, and exports stay unchanged.
- Tovu Classic uses a remote `@import` in `apps/admin/src/admin-themes/classic/admin.css`. Installed Jini 0.7.8 `@jini-ai/ui/theme` appends a regular stylesheet (`dist/theme/apply.js`). Neither defers it. Jenzi reuses `splitThemeCss` in the existing runtime.
- Owner option: ship licensed Inter Tight and JetBrains Mono WOFF2 files like Tovu Glass does for Inter in `apps/admin/src/admin-themes/glass/fonts/fonts.css`. No fonts downloaded for this fix.
- Existing appearance/theme checks: 63 passed, 1 pre-existing failure. The weight audit flags fixed plugin weights at `apps/shell/src/styles/pages.css:234` and `:251`, both unchanged on `557816b`. [E2E log](../.local-artifacts/offline-font/appearance-2.log) · [Baseline](../.local-artifacts/offline-font/weight-baseline.log)
- Shell `tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` passed with 9 reviewed findings in the boundary check.
- Runs used `heavy.lock`, ports 5640–5649, and load below 16 at launch. No downloads or Git writes.
