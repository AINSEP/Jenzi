# Jenzi AI reds A
- Reproduced both reds on `jenzi/visible-shell` at `623f03d` before editing.
- MCP red — “Advertised MCP tools are unreachable in their intended scopes.” `list_agents` returned HTTP 404 in lobby, workspace, and opted-in entries.
- MCP green twice — “Advertised MCP tools accept schema-valid calls.” Full `ai-tool-coverage.test.mjs` passed both runs (4 passed, 0 failed each).
- The bearer-authenticated bridge now mounts Jini’s read-only `GET /api/agents` route for Jenzi’s static registrations, with no install probes or rescan. [Jini CAPABILITIES.md](https://github.com/AINSEP/Jini/blob/7e278ef3fcbcacc50f0dbf3acc2f97274c14ceb1/CAPABILITIES.md#L572-L586)
- Ship red — “Approved repaired revision reached the fake branch but no source-push receipt was visible.”
- Ship green twice — “Ship sends only the approved repaired revision and shows a receipt.” Full `cross-page-evals.test.mjs` passed both runs (5 passed, 0 failed, existing Markdown TODO unchanged).
- Ship shows the confirmed repository, branch, source revision, and commit link only in the originating window. Denial and an open sibling window produced no receipt. The direct push approval and revision-pin regression also passed.
- `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci` passed at `dfcd8bb`, with 9 unchanged reviewed findings.
- Fix and test commits pushed to `jenzi/visible-shell` after rebasing — `4009601`, `53666ca`, `e9a88ed`. No force-push.
