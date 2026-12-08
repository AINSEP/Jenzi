# Reply reattachment fixes

- High red — “no such column: run_status”, “no such column: m.run_id”, and “no such column: pinned_at”. Green 1 “ℹ pass 4”, “ℹ fail 0”. Green 2 “ℹ pass 4”, “ℹ fail 0”.
- Jenzi migration 0001 adds missing run, cursor and pin columns transactionally before creating indexes. The fixture reconstructs the reported legacy layout because `ecd20bf^` delegates DDL to Jini. Saved messages and a new durable reply survive a no-op reopen.
- Medium red — “run lookup must refuse a different app” and “run lookup must refuse a different thread”. Green 1 “ℹ pass 4”, “ℹ fail 0”. Green 2 “ℹ pass 4”, “ℹ fail 0”.
- Follow, Stop and run-ID status now require matching owner, app and thread. Jini's creation helper is unchanged and the upstream `probeRun` issue was already logged.
- Low — `7eb7356` already counts the legacy “Fix it” launch. The assertion passed in both cross-page runs without a counter change.
- Verified at `f25d0f0` in two serial passes. Per pass, dock parity 20 passed, startup timing 11 passed + 1 TODO, cross-page 5 passed + 1 TODO, migration and scope 4 passed each. Shell `tsc --noEmit` and boundaries passed with 9 reviewed findings and no allowance changes.
