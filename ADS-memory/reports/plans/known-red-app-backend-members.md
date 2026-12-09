# App-backend members — separate feature build

1. Keep `member sees only their app’s published records` red. At `326a36a` it stopped at `generated app has no data endpoint`; owner Records exists, visitor membership does not.
2. Follow Tovu `apps/admin/src/features/members/members-screen-props.tsx` for People and `apps/website/src/server/runtime/composition/modules/{members,public-members}.ts` for routes.
3. Follow Tovu `apps/website/src/server/inbound/public-http/routes/site/member-pages.ts` and `pages/render-context/member-access.ts` in that same `site/` directory for workspace-bound member sessions.
4. Reuse `Jini/CAPABILITIES.md` user-management and CMS entries, and the installed 0.7.8 `user-management/dist/members/{member-sign-in,password-auth,access-resolver}` and CMS member routes.
5. Questions for Tovu — Which supported paths provision an active member with an owner-set password and serve password-only sign-in without mail, inbox proof, or an existing session?
6. Questions for Tovu — Which desktop binding isolates generated app and Admin origins and their cookies? Ports alone do not scope cookies. Confirm the pattern before building.
7. If no supported no-mail provisioner or page binding exists, request it upstream. Do not activate pending members by direct SQL or invent a second password/session stack.
8. Run the existing member E2E red before building. Add any missing origin, cookie or response checks to this same case and re-run it before editing production code.
9. Bind Jini’s member repos and session resolver to the existing per-app SQLite kernel. Bind owner-only Add member through People and keep passwords out of tool input and logs.
10. Mount a separate generated-app origin with Jini sign-in and the records route. Return its verified URL via backend status without exposing builder or Admin routes.
11. Read through the existing Jini CMS entry repo. Project only allowlisted published fields with `no-store`, and refuse anonymous, staff and sibling-app sessions.
12. Assert drafts stay private, declined live edits do not change values, and unpublish removes records. Keep email, reset, standalone deploy, and native work out of scope.
13. Run the identical member E2E green twice and verify the existing publish-one-record case by name. Run shell `tsc --noEmit` and `jenzi:boundaries:ci` with no allowance changes.
