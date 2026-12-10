# Jenzi → Jini 0.7.12 build report (2026-12-10, branch jenzi/jini-0712)
- **Pins and locks (proved by code reading):** all 23 package.json pins and the two packageExtensions keys moved to 0.7.12. Both lock graphs have no 0.7.11 left: `pnpm install --frozen-lockfile` passes, and `npm ci` passes in examples/linked-task-list. The extensions stay, because http-kit still treats express as a peer and integrations still needs @cfworker/json-schema.
- **Net production lines: −10 (proved by code reading).** The only production change is `features/ai-providers/src/turn.ts` (+5/−15). Overall, 31 files changed; the rest are package.json files, locks, the CI trigger, tests and docs.
- **Redaction (needs CI):** `safe()` now uses Jini `redactValue` on the parsed JSON (`exact-only` + the provider key on public search/describe), and falls back to `redactSecrets` for text. This changes behaviour in three ways:
  - catalog strings get only the exact-key scan;
  - bare JSON numbers are no longer PII-scanned;
  - values under credential labels become `[REDACTED:labeled_secret]`.
- **Describe re-attach KEPT (proved by code reading).** The re-attach in ainsep-tools.ts:170–179 stays, because 0.7.12 describe still drops authored `inputExample`/`usageNotes`:
  - registry `tool-catalog-builder/query.js:62–73,92–95` (catalog entries keep only id, source, description and schema);
  - core `tool-registry.js:22–25`;
  - daemon `http/tool-catalog.js:44–90`, which generates examples via `tool-command-validation.js:97–138`, abstaining on URLs and IDs.
  A new assertion checks for the authored notes and the URL example.
- **Search inline (needs CI):** every `search_tools` result must be under 12,000 chars and unpaged; CI logs the sizes as `search_tools sizes:`.
- **Tests CI must pass:**
  - Version asserts were bumped in observability.test.mjs and observability-generated.test.mjs.
  - Must pass unchanged or extended: ai-tool-coverage.test.mjs (hosted-redaction test, unmodified), ainsep-bridge-regressions.test.mjs, tool-parity, browser-intent, agent-plugins, engineering-guidance, show-the-result, conformance, `tsc`, and boundaries:ci.
- **Phase B: YES (proved by code reading; needs CI).** The authenticated `createMcpHttpHandler` four-tool mount pages oversized delegated results through `execute_readonly_delegated_tool → read_tool_result` when the host passes `resultScope`; without it there is no paging. The addendum with file:line evidence, the cut and its proof order is in plans/jini-0711-switch.md §6a. No Tovu gap was filed.
- **CI:** `.github/workflows/ci.yml` now also runs on pushes to `jenzi/**`.
- **Skipped:** no tests, tsc, dev servers or browsers were run locally (owner rule). The brief's "red if you drop redaction" step was dropped as instructed. The Cloud env setup was ignored. The native cut itself is not built.
