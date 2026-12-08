# Pages step 4 — separate feature build

1. Keep `publishes the approved static revision and reports only verified live` red. At `326a36a` the fake-only E2E failed with `shipping.publish_plan is not available`; this approved step never shipped.
2. Follow Tovu `apps/admin/src/features/deployment/hooks/use-static-publish.hooks.ts` for the UI binding and `apps/website/src/features/deployments/static-publish/adapter.ts` for host composition.
3. Follow Tovu `apps/website/src/features/deployments/publish-agent-tools.ts` for tool approval. Share one executor between UI and agent, with a separate approval from source push.
4. Reuse `Jini/CAPABILITIES.md` devops static-publish entries and installed `@jini-ai/devops@0.7.8` `deploy/site/static-publish/{adapter,admin-publish-read,publish-run}` and `bindStaticPublish`.
5. Stop at the adapter dependency. Installed `@jini-ai/agent-plugins@0.7.8` `github-pages/targets/github-pages.mjs` forces updates and creates missing refs. Do not fork it or rewrite requests.
6. Questions for Tovu — Which supported Jini Pages target or exact binding updates only an existing `gh-pages` ref without force and still verifies the matching commit? If none exists, request it upstream.
7. After that dependency is resolved, extend the named E2E before production edits to assert behavior through the existing `FakeGitHub` port. Run it red with no real network or credentials.
8. Bind the existing React bundler and saved revision/pins to Jini’s static artifact input. Require relative assets and no preview bootstrap, secrets, or app DB bytes.
9. Reuse Jenzi’s existing Ship credential vault and window approvals. Bind the one-use plan to the app, revision and artifact digest, Pages credential, repository, and branch tip.
10. Revalidate at execution. Assert zero writes on planning, denial, replay, stale revision/tip, or a missing branch, and one non-force ref update on approval.
11. Reuse the target’s matching-commit verification and Jini’s shared run state. A queued, stale, or unreachable deployment must not report live.
12. Wire only Jenzi-specific glue into Ship UI, tool dispatch, and parity. Do not build a new Git client, approver, or job store.
13. Run the identical named case green twice, then shell `tsc --noEmit` and `jenzi:boundaries:ci` with no new allowances. Keep evidence under `known-reds/`; no real publish.
