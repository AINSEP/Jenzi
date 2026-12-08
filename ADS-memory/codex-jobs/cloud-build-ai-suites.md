<<SUBAGENT_DISPATCH>> Codex Cloud task build-ai-suites: build the three AI test suites in ADS-memory/reports/plans/ai-test-suites.md, as approved. Read its Coordinator decision.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once, then prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. Use no real AI providers.

Gates:
- `pnpm -C apps/shell exec tsc --noEmit`;
- `pnpm -s jenzi:boundaries:ci`: 9 findings, no allowance changes.

Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

## Writing and running the cases
IRON RULE: write each named case first and run it red, quoting the failure. Then fix it and run it green twice. If a case exposes a real product gap, leave it red and list it in the report; never weaken it to make it pass.

## Bug entries
For every AI failure, Jini bug, or bug another app could have, write one root-cause entry to ADS-memory/reports/bug-inbox-drafts.md, appending to it. The Coordinator copies these into the shared Tovu inbox, which you can't reach.

Format:
```
### [Jenzi] Symptom (YYYY-MM-DD)
- **Prompt/flow:** …
- **Failed:** … (for AI bugs, quote the tool calls)
- **Cause:** for AI bugs, one of: missing tool, bad tool description, wrong tool result shape, prompt/context, model limit, UI not refreshed, harness bug. For other bugs, file:line.
- **Generic fix:** what any app should do
- **Applied:** Jenzi + sha. **Not affected:** n/a
- **Status:** OPEN, FIXED-IN-Jenzi or FIXED-EVERYWHERE
```

Timing numbers go in ADS-memory/reports/jenzi-startup-timing.md, not in the bug drafts.

## Other apps' open bugs
The OPEN entries from other apps, including all 37 [Open Marketing] ones, are in ADS-memory/reports/bug-inbox-open-snapshot.md. Check each one against Jenzi. In ADS-memory/reports/bug-inbox-jenzi-status.md, write one line per entry: its heading, then either `Applied: Jenzi <sha>` (a test proved it and you fixed it) or `Not affected: <reason>`.

## Open Marketing findings (Tovu docs/gotchas.md)
Add timing or red→green cases for each of these:
1. Settings read and save with about 30 enabled fake add-ons. Look for serial per-add-on state reads and whole-package walks. OM took 17–51 s; it now takes 20 ms.
2. Starting a chat returns a run id fast. After a client timeout, the client reattaches to the same run and never resends the prompt.
3. Cold-profile inventory shows each item as it becomes ready. An interrupted scan retries, and Rescan works without a reload. This is the "Checking your AI tools…" hang.
4. Toggling an add-on updates the open page AND the next turn's tool list, with no restart.
5. Assertions judge what the user actually sees; a table fallback is not a chart.

Do not edit sidebar, Vue or theming files.

## Report
ADS-memory/reports/jenzi-ai-suites-build-report.md, 15 lines or fewer.
