# Handoff: jenzi-a4 (Coordinator) → next Jenzi session, 2026-12-10

Branch `jenzi/backlog-1210`, pushed to ec7446e. Dev shell runs at http://127.0.0.1:5410, started from the old session (stop it with the task; restart with `JENZI_PORT=5410 JENZI_PORT_RANGE=5410-5419 JENZI_CDP_PORT=off pnpm -s browser`).

## Done this stretch
- **Phone preview works on the owner's Android (Expo Go 58.0.5).**
  - The home-made secret-prefix gateway is gone. Fix ec7446e, tests 0e98776.
  - It now runs plain `expo start --go --lan`. The QR code is `exp://<lan-ip>:<port>` and shows by itself. The Board for linked apps is on a small plain `/board` server.
  - Earlier patches (ff3197f, a72b427) were superseded by that rewrite.
  - Mistake log: ADS-memory/knowledge/mistakes/2026-12-10-homemade-phone-gateway-broke-expo-go.md.
  - Memory: never wrap standard tools in home-made security.
- Small fixes along the way:
  - The app menu row "Expo preview" is now "Expo".
  - The /expo page has a "What is Expo?" dialog.
  - Vite closes cleanly.
  - The design canvas no longer gets "Invalid hook call".
- **Side note:** Metro came up on 5419, not 5418, in the last run, though the helper said 5418 is pinned. That's harmless but worth a look.

## Owner decisions (2026-12-10). Build these next
1. **Not every app is Expo.** Each app has a kind: **Web**, **Mobile** or **Both**.
2. **Shared brain + separate faces (Orc-BASH):**
   - `core/` holds logic, API, state and hooks, with platform services behind ports.
   - `mobile/` is Expo with **Expo UI** (real SwiftUI and Compose controls). There is **no web preview of the mobile app**.
   - `web/` is plain React.
   - Adding the missing face later is purely additive.
   - Owner chose Expo over bare React Native.
3. **UI:**
   - Remove the separate "Expo" sidebar row.
   - Workspace tabs stay Code | Diff | Preview, and Preview shows by kind: Web shows the page, Mobile shows the phone QR (auto), Both shows a Web | Phone switch.
   - Kind label next to the app name.
   - Design screens are tagged Web or Phone.
   - Add a "+ Add web face" / "+ Add phone face" button, shown only when one face is missing.
   - Owner confirmed the diagram.
4. **Jenzi's chat must see all Expo plugin skills.** Today it loads only `expo-rn` and `expo-project-structure` from expo-rn 0.1.0 (apps/shell/server/agent-guidance.ts).
   - Needs the newer jini-se-plugin release; Jini session 62076e is preparing 0.7.13, which needs the owner's OK to publish.
   - The Expo UI skills there are written for SDK 55 and wrongly say a native rebuild is needed. Expo UI works in Expo Go since SDK 56, with a universal `@expo/ui` import. File that with Jini.
   - The Expo account sign-up skill is queued in Jini.
- Gemini Neon second opinion (asked 2026-12-10) agrees with option A:
  - a per-app workspace with `packages/core`, `apps/mobile`, `apps/web`
  - hoisted node_modules
  - one React version pinned to Expo's
  - `core` tsconfig without DOM, plus lint and bundler bans on react-dom, react-native and expo in core
  - async StoragePort, intent-level navigation
  - a Metro native-bundle check before the QR is shown, since mobile can no longer be screenshotted in the browser
  - Biggest risks: weak model knowledge of Expo UI (needs a cheat sheet and starter); UI drift in Both apps.
  - Already in TASKS.md "From the AI Dev Shop handover": the shared-core Orc-BASH skill, not started.

## Proposed way to build it
This is a big job. Write a short spec first and get the owner's OK. Then Claude subagents build in slices: (1) app kind + Preview by kind + remove the Expo row; (2) the starter scaffold core/mobile/web + boundary guards; (3) the Add-face action; (4) the plugin upgrade, once Jini 0.7.13 lands. Codex verifies each slice; tests run in CI only.

## Open
- CI for ec7446e has not been checked. The gh API was rate-limited at 18:59 UTC.
- Reds on main that predate this branch: publish_plan, members/data-endpoint, Ledger contrast, design-samples 400s.
- Idle helpers: design-canvas, font-selfhost, baseline-reds, phase-b, real-chat-expo, app-structure, expo-web-preview, phone-standard-expo.
