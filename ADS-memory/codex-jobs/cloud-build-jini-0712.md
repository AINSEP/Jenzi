<<SUBAGENT_DISPATCH>> Codex Cloud task build-jini-0712: move Jenzi from Jini 0.7.11 to 0.7.12 (npm latest; tag release-2026-12-10-0712, Jini commit 08bfa4384) and delete the Jenzi workarounds that 0.7.12 now covers. Claude (jenzi-a4) approves this brief. Start with `git fetch origin jenzi/visible-shell && git checkout -B build-jini-0712 FETCH_HEAD`.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini first (read Jini's CAPABILITIES.md and the 0.7.12 commits named below). No one-caller helper, type or options bag just to get under a limit. Push your commits to jenzi/visible-shell after `git pull --rebase`. Never force-push. Bug fixes: root-cause with the 5 Whys first (Tovu docs/ai-app-template.md §12b), ending at a structural Root + Layer; the fix commit carries one `Root: …` line.

What 0.7.12 fixes (the Jini commits to read):
- 06f99cc3c bounded search previews; agent-plugin skills indexed by name, not prose (our 24,391-char search).
- 466783411 + c4236a934 bounded result-page store and structural `redactValue` (honours toJSON).
- 7235d0092 / a516293a7 / 79260837c missing input examples never make a tool unavailable; published schemas carry no top-level `examples`.

**Build now:**
1. Every direct `@jini-ai/*` pin and both lock graphs on 0.7.12, with nothing left on an older version. Frozen pnpm install, plus `npm ci` for the linked example.
2. Delete `safe()`'s JSON walker in `features/ai-providers/src/turn.ts` and use Jini's `redactValue`. Keep the exact-secret and sensitive-key behaviour. First prove it on the existing hosted-redaction test: red if you drop redaction entirely, green with redactValue.
3. In `apps/shell/server/ainsep-tools.ts`, delete the `catalog().describe` re-attach of inputExample/usageNotes **only if** a test shows 0.7.12 native describe still returns them. If it doesn't, keep the code and say why in the report.
4. Keep the test-only change in `apps/shell/e2e/fixtures/ainsep-bridge-client.mjs` (it follows saved-result pointers). Then run `ainsep-bridge-regressions.test.mjs` and report the largest `search_tools` result size for its four queries. It must be under 12,000 chars, so it comes back inline.
5. Run these one at a time: conformance, ai-tool-coverage, tool-parity, ainsep-bridge-regressions, browser-intent, agent-plugins, engineering-guidance, show-the-result. Then tsc and boundaries:ci.

**Phase B (proof and plan only, do NOT build):** re-run the authenticated paging probe from `ADS-memory/reports/proofs/jini-0711-authenticated-paging.md` on 0.7.12. Can the public four-tool mount now page an oversized delegated result? If yes, write a Phase B addendum of 25 lines or fewer under §6 of `ADS-memory/reports/plans/jini-0711-switch.md`: the native-launcher cut, what it deletes (mcp-observer.mjs stock `serve` path, catalog overlay, roster text) and its proof sequence. If no, write the remaining gap in the PR body with the 5 Whys, root cause and layer. Cloud jobs can't reach JPL. Put findings in the PR body for the Coordinator to log in the private lessons tracker (JPL).

Report: `ADS-memory/reports/jenzi-jini-0712-build-report.md`, 15 lines or fewer, covering net production lines, reds then greens, the search size, the Phase B verdict and anything skipped.
