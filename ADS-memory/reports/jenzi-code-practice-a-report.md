# Jenzi code-practice A — verified progress on `jenzi/visible-shell`
- Landed Shell navigation and reply admission, native and hosted chat turn handling, chat history/streaming/approval hooks, Expo approval, Workbench terminal and Undo, and Design canvas state. No product behavior change intended.
- `measure-eslint.mjs`, 195 A-shell paths plus one local helper, `4fcf9e6` → `7a97299`: >50 lines 114→102, >80 lines 46→42, cyclomatic 146→136, cognitive 100→90, depth 41→29, Args 589→570.
- Pinned sibling Jini `7e278ef` built and frozen installs passed before source edits. Shell tsc and boundaries (9 reviewed findings, no allowance changes) passed twice per landed sub-batch.
- Existing proof ran green twice per sub-batch, one file per process: 48 checks across 11 files, 6 across 4, and 97 across 14. Startup’s pre-existing inventory TODO was not counted. Preview repair passed 10/10 and dock parity 20/20 in both final runs.
- Linked starter left untouched. `starter-contrast` cannot find `apps/shell/server/linked-web-build.mjs`, and `npm ci` rejects the checked-in Jini 0.7.5 lock against the 0.7.8 manifest.
- Batch A remains incomplete. The known-red App Backend and Shipping baselines were not changed. Shared CI, snapshots, allowances, root manifests and lockfiles, Admin and Batch B sources were not edited.
- Pushed code SHAs: `3d4556d`, `15423dd`, `deb54d1`, `a81bf18`, `4729bfb`, `238b9ad`, `6278340`, `7a97299`. Initial report: `1cf31ca`.
