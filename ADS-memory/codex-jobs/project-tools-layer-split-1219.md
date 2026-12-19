# Split apps/shell/server/project-tools.ts by layer (decided 12-19, three-model gate met)
Read overnight-common-1218.md first. Banned test moves apply in full. tsrs + scoped oxlint only; tsc, eslint and tests run in CI. Open a DRAFT PR into jenzi/real-ai-evals-1211 and mark it ready when done.
Decision and the evidence behind it: ADS-memory/reports/debate-1219/decision.md (Q2) and the voice files next to it. Do not bring back PR #10. Start fresh from today's file.
Moves, in order, one commit each. Every move preserves behaviour; no test changes except import paths.
1. Catalog and schemas (the pure code, about :55-338) into a module next to it.
2. Confirmation and authorization policy (about :1081-1297). Keep every check at its current enforcement point, and keep approval ordering, workspace scoping and the one-use undo semantics exactly as they are.
3. The phone controller block (about :1298-1400).
4. Do NOT split the handlers (`callFromAgent`). They wait for the Jini byte FileChange work.
`createProjectTools` stays the composition root, with an explicit context object and no new framework. PR #27 (jenzi/cloud-delete-batch-1219) edits this same file. If it merged first, merge the base before you start; otherwise merge the base again before each push and keep both changes. Run tsrs once per move.
Report: ADS-memory/reports/project-tools-split-1219.md with line counts before and after and the test counts (which must not change).
