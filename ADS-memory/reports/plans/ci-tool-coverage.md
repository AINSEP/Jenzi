# Jenzi CI and tool coverage

- One workflow on every PR and every push to `main`. Use a per-PR/ref concurrency key with `cancel-in-progress`, read-only checkout, and a `timeout-minutes` on every job. No `pull_request_target`.
- Pin Node 24, the sibling Jini revision and each repo’s pnpm version. Cache the pnpm store by both lockfiles, build Jini first for Jenzi's `link:` dependencies, then install Jenzi frozen and provision pinned Playwright Chromium. Build and run in isolated workspace scratch and a disposable home.
- Fold `boundaries.yml` into this workflow so the boundary scan runs once. Keep its reviewed-source bootstrap and compare with the PR base or the previous main commit. Run shell `tsc`, boundary CI, all deterministic unit/integration/fixture E2E files. Keep fixture-backed scripted cases separate from live evals. No owner sign-ins, vendors, real engine CLIs, or demos.
- Run one file per process. Use one job unless the measured total pushes it beyond ~20 min. If it does, use balanced E2E shards and a final read-only merge/gate step; even on failures publish only fixture diagnostics, never count failed cases.

## Evidence and gate

- Extend `apps/shell/e2e/ai-tool-coverage.test.mjs` to export `tool-catalog.json` from the running isolated fixture: assembled pre-truncation registry, unpaginated MCP `tools/list`, bundled plugin and skill loaders, and separate unavailable rows with reasons. Keep exact scope and IDs through the export, flatten only for the union. No live credentials.
- Add one `proveTool(t, id, scope)` helper called immediately after a concrete outcome or receipt assertion. Buffer by case/attempt, join with final passing results, and write deduplicated `covered-tools.json` only for passes, never for listing, discovery, mentions, TODOs, or failed retries.
- Copy `om-gate.mjs` verbatim (30 lines). Add a small Jenzi adapter (≤60 lines) to require all expected fixture inputs, report per-scope counts and deduplicate the executable union, then join it with passing evidence and the reviewed exact-ID allowlist. New uncovered IDs fail; absent or covered exceptions fail as stale; exceptions need a todo and must shrink against the PR base (or previous `main` on push). Target zero.
- Measured at `25d23ae` with a 50.9s, 4/4 catalog audit. Passing evidence so far gives lobby 14/57, workspace 22/91, opted-in entries 9/96, browser add-on 3/11, hosted workspace 1/81, union **31/111**. [Catalog and receipts](../../.local-artifacts/ci-tool-coverage/catalog-evidence.json).
- Bootstrap currently needs **80** exact-ID todos on this fixture. Seven reviewed plugin payloads were unavailable, two browser gates were private, and no user-uploaded tools were in the fresh fixture. Provision the digest-verified bundled payloads and remeasure before freezing the first base allowance file.
- [Cloud timings and exclusions](../../.local-artifacts/ci-tool-coverage/test-timings.md). Setup was ~6m18s, tsc 26.9s, boundaries 5.7s (9 findings, unchanged). Timing sweep in progress. Expect sharding because a substantial E2E slice already exceeds 8 minutes and runner setup repeats.
- Estimated changes: `.github/workflows/ci.yml` ~55 lines (replace `boundaries.yml`), `ai-tool-coverage.test.mjs` ~25, `tool-evidence.mjs` ~20 + 1–2 per case, `check-tool-coverage.mjs` ≤60 + copied 30-line OM module, `allowlist.json` one line per uncovered ID. Reuse the existing fake ports and fixture loaders.

## Next 10 behavior proofs, in order

1. `apps.delete` — app moves to Trash only after approval, sibling remains.
2. `trash.restore` — correct entity returns without reviving stale preview links.
3. `workspace.build` — saved source produces a build receipt, broken input leaves last good output intact.
4. `workspace.refresh_preview` — caller preview sees the expected revision, no other app changes.
5. `workspace.backend_enable` — opt-in activates only the selected local store, with no account creation.
6. `collections_entry_update` — saved draft changes and a cross-app write is refused.
7. `collections_entry_unpublish` — only the approved public record becomes private again.
8. `start_run` — fixture sub-run returns a scoped receipt and does not spawn a real provider.
9. `cancel_run` — cancel stops the named run without committing a later write or stopping its sibling.
10. `shipping.verify` — fake GitHub reports the saved connection without exposing a token.
