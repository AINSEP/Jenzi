# Jenzi code-practice A — verified progress
- Branch `jenzi/visible-shell`. Pinned sibling Jini `7e278ef` built and frozen installs passed before source edits.
- Landed Shell navigation, durable reply admission, hosted chat turns, Expo approval, Workbench terminal and Design canvas refactors.
- `measure-eslint.mjs`, 195 A-shell paths plus one local helper, `4fcf9e6` → `4729bfb`: >50 lines 114→109, >80 lines 46→45, cyclomatic 146→141, cognitive 100→95, depth 41→40, Args 589→580.
- Shell tsc and boundaries (9 unchanged reviewed findings) passed twice per landed sub-batch. The affected test files passed twice, one per process (11 Shell/Chat/Expo files and 4 Workbench/Design files). The pre-existing startup inventory TODO was not counted.
- Linked starter left untouched. `starter-contrast` cannot find `apps/shell/server/linked-web-build.mjs`, and `npm ci` rejects the checked-in Jini 0.7.5 lock against the 0.7.8 manifest.
- Batch A is not complete. Shared CI, snapshots, allowances, root manifests and lockfiles, Admin and Batch B sources were not edited.
