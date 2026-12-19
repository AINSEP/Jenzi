# Merged a PR whose CI was cancelled, not green (2026-12-19)
- What: I merged swap PR #34 into the bump branch after my watcher reported it "done". Its suite shards were CANCELLED (Jini had cancelled the org's queued runs to free a runner), not SUCCESS.
- Cost: unverified code is on jenzi/cloud-jini-bump-0730-1219. PR #32 reruns the full suite before anything reaches the eval branch.
- Cause: the watcher treated "no FAILURE and nothing pending" as done, so a cancelled run counted as done.
- Guard idea: before every merge, require every non-skipped check to be SUCCESS. The watcher now reports "cancelled" separately.
