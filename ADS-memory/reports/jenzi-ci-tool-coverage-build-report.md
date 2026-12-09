# Jenzi CI and tool coverage build
- Timed all 95 in-scope files, with 15 planned exclusions and 23 reds on the untouched baseline. The serial test sweep took 30.38 min. [Timing ledger](../.local-artifacts/ci-tool-coverage/test-timings.md)
- The 68-line CI workflow replaces the standalone boundaries workflow. Three measured shards are estimated at ~18 min wall time and ~52 runner-minutes, including Jini setup. Public checkouts use no custom token.
- Shell typecheck and boundary comparison passed twice with nine reviewed findings and no allowance changes. The OM gate is copied byte for byte and the adapter is 60 lines.
- Red gate tests caught absent checks for `Uncovered tool: fake.catalog.tool`, `Allowlist grew: fake.catalog.tool` and `Remove stale exception: debt`. All five gate tests and the passing-attempt evidence test then passed twice.
- Fixture reds included `AbortError`, incompatible preview port ranges and `ENOTEMPTY` at Vite cleanup. App actions, both preview files, two-tab navigation and result landing each passed twice after correction.
- Provisional proof from the available fixture was lobby 16/57, workspace 24/91, opted-in entries 9/96, browser add-on 3/11, hosted workspace 1/81, union **35/111**. The two catalog exports matched byte for byte.
- Jini bundle commit `6d91ed0486d2fd42772ae5f8db52610e7a8bb8ae` returned `not our ref` on both fetches. Seven reviewed bundles are missing. No bootstrap allowance was frozen and no full workflow ran twice.
- Publish the pinned bundle commit, rerun the full fixture and pin the reviewed exact-ID bootstrap. The remaining deterministic baseline failures also need clearing before CI can be green.
