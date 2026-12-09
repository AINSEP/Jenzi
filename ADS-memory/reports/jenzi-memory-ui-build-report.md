# Jenzi Memory UI, run 2

- Built on `7f5445c` using the Coordinator cuts and tovu-04 update in [the plan](plans/memory-chip.md).
- The owner-only chip sits immediately before Settings. Its Jini dialog shares the same snapshot, polls every 60s closed / 5s open, and pauses when hidden.
- App is first. Shared previews have no Stop. Phone Stop uses the existing owner IPC, which tears down Metro without dropping another preview's live lease.
- Red on the unchanged shell — placement, modal grouping, and Stop timed out “waiting for … button … /^Memory (in use:|unavailable)/ … to be visible”. [Red log](../.local-artifacts/memory-chip/ui-red-ready.log)
- Keyboard/unavailable hit the same missing button. Exact-source display timed out waiting for `0.7 GB`. Browser hiding was green before the change. [Red log](../.local-artifacts/memory-chip/ui-red.log)
- Green — Memory E2E passed 8/8 (six UI cases plus the two existing tool cases). Verified Escape and Close focus return, `Memory —`, warning labels, Metro teardown, and browser Observability load without the chip. [Green log](../.local-artifacts/memory-chip/ui-final-memory.log)
- Shell typecheck passed. Boundaries stayed at 9 with no new allowance. [Boundary log](../.local-artifacts/memory-chip/ui-final-boundaries.log)
- Appearance passed 65/65 across [Appearance](../.local-artifacts/memory-chip/ui-appearance.log), [Appearance 2](../.local-artifacts/memory-chip/ui-appearance-2.log), [modal](../.local-artifacts/memory-chip/ui-appearance-modal.log) and [top-bar color mode](../.local-artifacts/memory-chip/ui-topbar-color-mode.log).
- The [weight audit](../.local-artifacts/memory-chip/ui-final-weight.log) covers the new CSS. The [visual-polish checks](../.local-artifacts/memory-chip/ui-visual-polish.log) passed 4/4.
- New React/CSS glue follows Tovu `renderer/ResourcesPanel.tsx` and `renderer/app.css`. Jini 0.7.8 supplies `ResourceTable`, `createResourceStop`, `TabbedDialog` and `useFocusTrap`, not a composite. Checked `CAPABILITIES.md`, installed UI exports and `dist/features/resource-monitor`.
- Shell binding follows Tovu `renderer/use-resources.hooks.ts` and `renderer/app/TopNav.tsx`. Jini supplies `useResourceReadings` and `RemixIcon`; Jenzi binds the existing owner preload and PageBar.
- Coordinator review images use fixture readings — [light chip](../.local-artifacts/memory-ui-jenzi/chip-light.png) · [light modal](../.local-artifacts/memory-ui-jenzi/modal-light.png) · [dark chip](../.local-artifacts/memory-ui-jenzi/chip-dark.png) · [dark modal](../.local-artifacts/memory-ui-jenzi/modal-dark.png)
- Isolated runs use `heavy.lock`, load below 16, and ports 5660–5669. No downloads, dependency changes or Git writes.
