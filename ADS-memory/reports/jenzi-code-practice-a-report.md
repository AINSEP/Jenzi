# Jenzi code-practice A — verified partial delivery on `jenzi/visible-shell`
- Changed 22 A-shell inventory paths plus one local helper. Landed Shell navigation and reply admission, Chat and Workbench hooks, Design and Preview state, and Appearance font handling. Removed one private theme forwarder and kept the public Jini export.
- `measure-eslint.mjs`, full A-shell inventory plus the helper, `4fcf9e6` → `278e314`: >50 lines 114→100, >80 lines 46→42, cyclomatic 146→131, cognitive 100→86, depth 41→28, Args 589→563.
- Pinned sibling Jini `7e278ef` built and frozen installs passed. Shell tsc and boundaries passed twice per landed sub-batch with 9 reviewed findings and no allowance changes.
- Affected files passed twice per sub-batch, one file per process: 48/11, 6/4, 97/14, 31/8 and 68/4 checks/files. Existing startup TODO and Preview real-SDK/isolated-checkout exclusions were not counted.
- Linked starter unchanged. `starter-contrast` cannot find `apps/shell/server/linked-web-build.mjs`, and `npm ci` rejects the checked-in Jini 0.7.5 lock against the 0.7.8 manifest.
- Batch A remains incomplete. App Backend and Shipping have known-red baselines and were not changed. Shared CI, snapshots, allowances, root manifests and lockfiles, Admin and Batch B sources were not edited.
- The branch review accepted the behavior-preserving work with fixes. The single-use helper cleanup is queued separately. [Follow-up brief](../codex-jobs/cloud-fix-batch-a-overengineering.md)
- Intermediate compile reds `Cannot find name 'turnId'` and `Property 'ino' does not exist on type 'NonNullable<void | Stats>'` each cleared on two shell typecheck runs.
- Pushed code SHAs: `3d4556d`, `15423dd`, `deb54d1`, `a81bf18`, `4729bfb`, `238b9ad`, `6278340`, `7a97299`, `0f0d1ae`, `f25b90d`, `278e314`. Report checkpoints: `1cf31ca`, `b8bc79c`.
