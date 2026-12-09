# Jenzi verification follow-up
- Ship red — “Expected the Ship receipt after one subscription 503, saw 0 retry request(s).”
- Ship now reuses `createRespawnPolicy` from `@jini-ai/sidecar/respawn-policy` (`Jini/CAPABILITIES.md`, process-bridge). Backoff is 1/2/4/8 seconds, with cleanup on unmount. The journey now counts the legacy Preview Repair stream too.
- Ship green 1 and 2 — `cross-page-evals` had 5 passes, 0 failures, and the existing Markdown H4 TODO on each run. The receipt recovered after one retry without remount and stayed in the caller window.
- BYOK red under a 9-second cold-render delay — “locator.waitFor: Timeout 8000ms exceeded” while “waiting for getByRole('tab', { name: 'AI agent' }) to be visible”.
- `4e88681..dfcd8bb` updated inventory handling, not the Settings tab label, mount strategy, or route. The unthrottled baseline passed. The test now waits for BYOK itself, and the delayed probe passed.
- BYOK green 1 and 2 — `ai-providers` passed 8/8 on both runs, including the owner-picked model.
- `pnpm -C apps/shell exec tsc --noEmit` passed. `pnpm -s jenzi:boundaries:ci` passed with 9 reviewed findings and no allowance changes. Tested `7eb7356`.
