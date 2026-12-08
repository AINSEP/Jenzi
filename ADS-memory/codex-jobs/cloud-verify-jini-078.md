<<SUBAGENT_DISPATCH>> Codex Cloud task verify-jini-078: check Jenzi after upgrading Jini from 0.7.5 to 0.7.8. Do not change source files.

Repo AINSEP/Jenzi, branch jenzi/two-tab-nav. The work under test is the single tip commit. HEAD~1 is the base, which is still on Jini 0.7.5. Use the environment's start skill for env vars (TMPDIR, JENZI_TEST_SCRATCH_ROOT and PLAYWRIGHT_BROWSERS_PATH under /workspace, JENZI_CDP_PORT=off). Never write to /tmp. Run `mkdir -p /workspace/cloud-home` once, then prefix every node test command with `HOME=/workspace/cloud-home`. Run one test file at a time. Run `pnpm install --frozen-lockfile` first. If it fails, report the exact error and stop.

What changed:
- All @jini-ai/* packages went from 0.7.5 to 0.7.8. The root package.json has pnpm packageExtensions that add express to http-kit and @cfworker/json-schema to integrations, which 0.7.8 imports without declaring.
- The shell now also depends on:
  - @jini-ai/canvas 0.7.8: the sketch editor moved out of @jini-ai/ui;
  - @jini-ai/agentic 0.7.8: a peer of admin;
  - @radix-ui/react-slot ^1.3.3 and clsx ^2.1.1: peers of ui and chat, which Excalidraw's older copies would otherwise satisfy.
- BoardCanvas.tsx imports SketchEditor from @jini-ai/canvas/sketch-editor and realSketchEditorEngine from @jini-ai/canvas/adapters/excalidraw. server/start.mjs optimizeDeps lists both.
- The same tip also carries the earlier nav and UI work that was verified green on 8a6986b.

GREEN, on HEAD, from apps/shell, in order. Quote the first error of each failure:
1. `pnpm exec tsc --noEmit -p .`. Type errors here most likely mean a Jini 0.7.8 API change; list each one with file:line.
2. `git diff --check HEAD~1 HEAD`
3. e2e/design-board-memory.test.mjs: this uses the moved sketch editor.
4. e2e/appearance.test.mjs
5. e2e/shell-nav.test.mjs
6. e2e/two-tab-nav.test.mjs
7. e2e/visual-polish.test.mjs
8. e2e/settings-language.test.mjs
9. e2e/tool-parity.test.mjs
10. e2e/secrets.test.mjs
11. e2e/trash.test.mjs
12. e2e/dock-parity.test.mjs: known flaky. One random waitForRequest timeout per run also happens at the base. Report whether the failures are more than one, or different.

For any failure in steps 3–11, check whether it also fails at HEAD~1 (base on 0.7.5). Run `pnpm install --frozen-lockfile` again after switching.

Also check the browser console during design-board-memory and appearance for errors that mention @jini-ai, Radix, or a missing export, and quote them.

Do not fix anything. No screenshots needed.

Report: a table of command, result and pass/fail counts; the type errors; regressions against HEAD~1; and console errors.
