# Handoff: Jenzi Coordinator cf7bdc7f → peer (2026-12-14 evening)

## Running
- **Codex job**, thread `01a268d5-c731-76f1-98ef-27a0af78d038`, turn `01a27755-…`, started through the app-server.
  - Brief: `ADS-memory/codex-jobs/jenzi-fast-apps-1214.md`, owner-approved, items 1–13 plus a scope checklist.
  - Talk to it with the private `codex-thread/cxws.py` helper (see CLAUDE.local.md): `turn/steer` while it is in progress, `turn/start` with gpt-6.3-astra high when it is idle.
  - Codex writes status to `ADS-memory/.local-artifacts/handoff/codex-to-claude-jenzi.md`.
  - Codex may push work branches. If its sandbox refuses, push `jenzi/real-ai-evals-1211` yourself. I pushed through 1139bb9, CI 49441660300.
  - "No real GitHub push" means only the app-publish feature test.
- **FileTree:** Jini branch `jini/file-tree-ui` became Jini PR #97 (steward). It ships in Jini **0.7.23**, and the steward pings when it's published. Jenzi then switches its Code tab to it.
- **Jenzi desktop:** background task b0ef1omzv, PID 66525, on 127.0.0.1:5410 / CDP 9420. It's yours to keep or stop.

## Owner decisions today (all already in the brief)
- Personal tool. Speed of making and testing apps comes first.
- Ship page removed. ZIP and "Published at" go on the app page. GitHub plugin plus Cloudflare guide. All tokens in Secrets (credential-sets, any key). `EX:` hints on repo fields.
- Chats: a Jenzi-wide chat and per-app chats, both kept. Jenzi-wide can edit apps, with a Settings toggle defaulting ON.
- App tests: NO AI-written tests. Each app gets empty `__tests__/unit|integration|e2e` folders, a Run tests button, and one suggestion to add tests at the dev-build step. Visual regression is parked.
- Code rules enforced per app: devDeps sonarjs complexity, oxlint, dependency-cruiser no-circular, and a (required, optional) function-shape rule. Plus a Check code button and tool that the agent must run before "done".
- Expo UI: the guide exists in @jini-ai/agent-plugins 0.7.21 (expo-rn → expo-ui, expo-native-ui). Jenzi must load it in every turn that touches mobile/.
- People/Content/Database/App settings: a design doc only, for the owner to review.

## Waiting on the owner
- GitHub and Expo tokens, for the one real push and the one real paid build. Nothing real happens without the owner's word.

## Next for the peer
- When Codex reports done, the **peer** (not me) runs a live demo of the per-app checks (tests, style, oxlint, tsrs, complexity, cycles) on an app. The owner wants this soon. It's in the historical Jenzi backlog (current in JPL).
- Then do the Codex cross-check and verify pass ([[codex-cross-checks-claude]]). Report to the owner only what needs them.

## Rules
- No local tsc, typecheck or recursive build: tsrs in one package plus scoped oxlint only. No local e2e. No PRs or worktrees. Stage by explicit path.
- The owner doesn't want play-by-play: tell them only decisions, blockers, mistakes and answers.
- Idle helpers (stillwave-*, jenzi-*-fixer, etc.) belong to my session and stop when it closes. Nothing is in flight in them.
