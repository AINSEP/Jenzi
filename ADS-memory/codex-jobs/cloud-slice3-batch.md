Start with: git fetch origin jenzi/backlog-1210 && git checkout -B jenzi/backlog-1210 FETCH_HEAD

Branch: jenzi/backlog-1210 (Jenzi repo). Work on this branch, commit on it, and push it. Do not open a PR into main.

TASK: build step 3 of the Web/Mobile/Both spec ("+ Add web face" / "+ Add phone face") end to end, plus 4 small error-handling fixes, in ONE batch.

Read first:
- ADS-memory/specs/web-mobile-both/spec.md (v0.2; steps 1, 2 and 2b are done)
- ADS-memory/reports/plans/slice3-add-face.md: the APPROVED plan, route B (the app keeps its platform; jenzi.json is the faces manifest). Follow it.
- ADS-memory/reports/plans/slice3-savant-part-a.md: a proposed diff for part A (faces manifest, contract, flip-trap fix, callers), plus verify notes. Use it as a strong lead, but line numbers drift: apply by content and confirm every symbol exists. The verify notes list its known gaps: the linked.ts template-read context, the project-tools buildCheck callers ~624/630, appOpenTab, readShippingSource, FacesManifestError mapping to 400 on server paths, and the missing unit tests.
- ADS-memory/reports/plans/savant-audit1-fixes.md: 4 real bugs (observability.tsx drops the server error/code/id; app-backend hooks.ts keeps only 400 messages; server app-backend.ts returns a 500 with no incident id and may record twice; chat kit.tsx ignores its hooks prop). Confirm each, then fix the root.
- AGENTS.md / CLAUDE.md rules and the repo conventions: React state lives in each feature's hooks.ts, never inline in .tsx.

Scope of step 3 (from the plan): faces manifest + appFaces; summary()/scanSource flip-trap fix; new tool apps.add_face; dependency merge (phone -> Expo deps, web -> react-dom, @jini-ai/ui, vite); write-policy union, scaffold fill and its own rollback; per-face build cache keyed by (app id, face) and preview dispatch; ship/export gating moves to faces.web (readShippingSource, slices/shipping.ts, addPackage, isLiveReact); Preview toolbar button with useAddFace in features/preview/src/react/preview.hooks.ts; tool description; one how-jenzi-works line.

TESTS FIRST: write the unit tests (features/apps manifest parsing, appFaces, the flip-trap, add_face rollback, dependency merge) and the e2e apps/shell/e2e/add-face.test.mjs ("Greeting" app: a web app gets a phone face, and a phone app gets a web face; Preview shows both) BEFORE the code, and confirm in CI that they fail without it.

Rules:
- Run tests only in GitHub CI: push the branch and read the CI result. Locally, run only tsrs and oxlint on changed files.
- No re-export shims, no lint suppressions, no weakened checks, no new dependencies beyond what the plan names.
- One commit per fix or step part. Each bug-fix commit carries a `Root: ...` line (the structural cause).
- Iterate on CI until green, or stop and report each remaining red with its cause.
- Report: commits, files changed, the CI run URL and result, and anything in the plan you deliberately did not do, with the reason.
