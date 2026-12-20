# Jenzi shell browser tests

Run batches of 15–30 cases with one Chromium process per batch and a fresh context per case. In Node tests, `newCase()` from `browser.mjs` opens a fresh context. Close each context during case teardown. The fixture closes Chromium at the end of the test process.

Playwright is the default. It launches isolated Chromium and does not use your Chrome profile. Existing Electron/CDP tests keep their own dedicated setup.

Set an isolated `JENZI_PORT`, `JENZI_PORT_RANGE`, and `JENZI_TEST_SCRATCH_ROOT`, then run one named file with `pnpm -C apps/shell e2e e2e/trash.test.mjs`. For `linked-preview-browser.test.mjs`, include both the shell port and the next port in the range. The script enables Node module mocks, which Trash uses to substitute its Expo exporter and phone runner.

To run the Web + Expo smoke test in your own Chrome, load the AINSEP extension and register its companion from the AINSEP checkout with Node.js 22 or later.

```sh
node src/companion/ainsep.mjs install YOUR_EXTENSION_ID
```

Make sure AINSEP shows Chrome connected under **Settings → Companion**, then run this from the Jenzi repository root. The smoke test expects the linked starter dependencies to be installed locally. See `examples/linked-task-list/README.md` for setup.

```sh
JENZI_E2E_BROWSER=ainsep node --test apps/shell/e2e/linked-preview-browser.test.mjs
```

Set `JENZI_E2E_AINSEP_PROFILE` only if you registered a named Chrome connection. The test uses a temporary project directory, listens on loopback ports 5418–5419 by default, and closes the new Chrome tab it opens. It does not borrow a shared tab or connect to your running Jenzi or its debugger.

For new browser or AI-task tests, use `testBrowser().open(t, scratchUrl)` from `browser.mjs`. The driver provides `click(role, label)`, `fill(label, value)`, and `see(text, timeoutMs)`. Keep agent tool-call and workspace-state assertions in the test itself. Tests that call Playwright directly do not switch lanes.
