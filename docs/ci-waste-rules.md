# CI waste rules 1–3 (owner order, 2026-12-19)

Every session and every cloud job follows these. In Jenzi, `jenzi/real-ai-evals-1211` counts as `main`: its push runs stay on and are never cancelled.

1. **Drop replaced runs.** Every workflow uses
   `concurrency: { group: ${{ github.workflow }}-${{ github.head_ref || github.ref_name }}, cancel-in-progress: <not main> }`.
   Keying on the branch name puts a push run and a PR run for the same branch in one group. Never cancel on main (or the eval base branch).
2. **No CI on draft PRs.** Jobs skip while `github.event.pull_request.draft == true`, and `ready_for_review` is in the pull_request types. Cloud jobs open a **draft** PR, push every unit, and run `gh pr ready` at the end.
3. **Don't run the same checks twice.** Trigger on `pull_request`, plus `push` to main (and the eval base branch) only. Heavy jobs (desktop builds, e2e, nightly) run only on a ready PR or on main.

When adding a workflow or a job, apply all three. Keep existing job names so required checks still match.
