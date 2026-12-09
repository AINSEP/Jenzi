# Jenzi sidebar sync fix
- Baseline `7ef466b`: sidebar-reorder 5/5, shell TypeScript passed, and 9 reviewed boundary findings.
- Red: “Tab B did not receive the Apps reorder before saving its own change”.
- Green 1 (6/6): “ok 3 - Same-profile tabs receive sidebar order and visibility before saving another change”.
- Green 2 (6/6): “ok 3 - Same-profile tabs receive sidebar order and visibility before saving another change”.
- `two-tab-nav` 8/8 and `visual-polish` 5/5; each E2E file ran separately with the Cloud test home.
- Reused Jini Admin `createSidebarCustomization` and `useSerialWrites` (`Jini/CAPABILITIES.md:297,351`). The pinned port has no subscription, so native storage events reload Jini's binding and the port rejects writes based on an already-changed record.
- `pnpm -C apps/shell exec tsc --noEmit` passed. `pnpm -s jenzi:boundaries:ci` reported 9 reviewed findings, with no allowance changes.
- SIGKILL durability deferred to [the plan](plans/sidebar-durability.md). Jini publishes the UI update before acknowledging persistence, so the durable confirmation needs a Jini change. No crash case was added.
