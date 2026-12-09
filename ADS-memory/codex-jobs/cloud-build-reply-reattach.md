<<SUBAGENT_DISPATCH>> Codex Cloud task build-reply-reattach. Build ADS-memory/reports/plans/reply-reattach.md. The Coordinator APPROVED it on 2026-12-08, as written.

Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once and prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. IRON RULE: every bug fix starts from a failing test; quote the red, then the green twice. Gates: `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` (9 findings, no allowance changes). Reuse Jini/Tovu, no home-made UI, and keep React state in hooks.ts. Push your commits to jenzi/visible-shell after `git pull --rebase`. Other cloud tasks push there in parallel, so resolve conflicts and never force-push.

- Start by turning the four named red cases into failing tests in apps/shell/e2e/startup-timing.test.mjs. Quote each red before writing product code.
- Use Jini chat's ChatTransport startRun, reattachRun and fetchRunStatus, and useRunStream. Check the exports against the pinned @jini-ai/chat. If one is missing, stop that part and write it in ADS-memory/reports/jenzi-jini-asks-chat.md; don't reimplement it.
- Keep the legacy agent.reply path and the Preview Repair admission working. React state lives in features/chat/src/react/hooks.ts.
- Each case must pass twice, and its whole test file must rerun green. Also rerun the chat and dock E2E files that touch reply history, one at a time.
- Scope: apps/shell/server/api.ts, new apps/shell/server/chat-runs.ts, features/chat/src/server/chat-history.ts, features/chat/src/react/hooks.ts and the tests. If you exceed ~650 product lines, stop and report.
- Report in ADS-memory/reports/jenzi-reply-reattach-build-report.md, 12 lines or fewer.
