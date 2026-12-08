# Jenzi AI inventory fixes
- `jenzi/visible-shell` started at `d721958`. Built sibling Jini and verified unmodified Shell readiness, typecheck and the nine-finding boundary gate.
- Red “The ready Codex row is not visible while the real Claude version probe is in flight” → “Cold inventory renders ready agents before the stalled agent” green at 42 ms and 36 ms.
- Cold Settings used an actually ready, cached Codex while Claude held Jini’s single subprocess slot. Per-engine rows, warm cache reuse, abort recovery, and no-reload Rescan passed both runs. The Antigravity approval-gate smoke test passed.
- Red “Inventory does not trace a ready Codex separately from outstanding Claude discovery” → “Inventory traces ready and outstanding engines separately” green at 0.46 ms and 0.36 ms.
- Red “A real Claude --version subprocess is blocked but inventory does not name that phase” remains TODO. Jenzi traces queue admission, dispatch and settlement only. See the [Jini phase and scheduler ask](jenzi-jini-asks-inventory.md).
- Red “AI agent Settings has no Local CLI model picker” → “Settings and dock keep the same Local CLI model after restart” green twice with JSON snapshot compatibility.
- Reused `Jini/CAPABILITIES.md`’s `@jini-ai/agent-runtime` and existing `ExecutionTab` UI. Settings state stays in `hooks.ts`.
- Final code gates passed at `dfcd8bb`: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 unchanged findings).
- Code pushed after pull/rebase: `4e88681`, `11901a8`, `dfcd8bb`.
