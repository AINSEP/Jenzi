# Jenzi known reds at `326a36a`

- Pages step 4 — **too big**. `shipping.test.mjs` failed with `shipping.publish_plan is not available`; the publish pipeline never shipped and Jini’s 0.7.8 Pages target forces updates or creates refs. Left red with no build. [HEAD log](../.local-artifacts/known-reds/pages-head.log) · [Plan](plans/known-red-pages.md)
- App-backend members — **too big**. `app-backend.test.mjs` failed with `generated app has no data endpoint`; the visitor realm, no-mail provisioning and published-record route are unbuilt. Left red with no build. [HEAD log](../.local-artifacts/known-reds/members-head.log) · [Plan](plans/known-red-app-backend-members.md)
- `agent_plugins.read_skill` — **stale task entry, not a stale test**. `5de0678` fixed `HTTP 404: UNKNOWN_TOOL: There is no tool named "agent_plugins.read_skill".` The existing E2E passed twice at HEAD. Removed it from the stale list and kept the test intact. [Prior red](jenzi-polish-4-report.md) · [HEAD pass 1](../.local-artifacts/known-reds/read-skill-head.log) · [HEAD pass 2](../.local-artifacts/known-reds/read-skill-head-rerun.log)
- Reuse checked against `Jini/CAPABILITIES.md` and installed 0.7.8 dist. Pages and members plans cite Tovu’s deployment and member bindings. Tovu `apps/website/src/features/agent-plugins/tool-registrations.ts` and existing Jenzi both use Jini `agent-plugins/lifecycle/host-tools`. No new code modules.
- Gates passed — `pnpm -C apps/shell exec tsc --noEmit` and `pnpm -s jenzi:boundaries:ci`, with 9 reviewed findings and no allowance changes.
- Operations — named cases only under `heavy.lock`, load below 16, ports 5740–5749, repo-local scratch and fake GitHub only. No native work, real providers, publishing, downloads, new dependencies or Git writes.

## Questions for Tovu
- Which Jini Pages binding restricts writes to an existing ref without force and verifies the matching commit?
- Which no-mail binding provisions an active member with an owner-set password and serves password-only sign-in? Which desktop origin and cookie setup isolates the generated app from Admin?
