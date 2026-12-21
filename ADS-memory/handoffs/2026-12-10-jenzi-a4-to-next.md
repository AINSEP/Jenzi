# Handoff: jenzi-a4 (Coordinator) → next Jenzi session, 2026-12-10

Branch `jenzi/backlog-1210`, pushed to ec7446e. Dev shell runs at http://127.0.0.1:5410, started from the old session (stop it with the task; restart with `JENZI_PORT=5410 JENZI_PORT_RANGE=5410-5419 JENZI_CDP_PORT=off pnpm -s browser`).

## Done this stretch
- **Phone preview works on the owner's Android (Expo Go 58.0.5).**
  - The home-made secret-prefix gateway is gone. Fix ec7446e, tests 0e98776.
  - It now runs plain `expo start --go --lan`. The QR code is `exp://<lan-ip>:<port>` and shows by itself. The Board for linked apps is on a small plain `/board` server.
  - Earlier patches (ff3197f, a72b427) were superseded by that rewrite.
  - Mistake log: the private lessons tracker (JPL); see CLAUDE.local.md.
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
  - The shared-core Orc-BASH skill from the AI Dev Shop handover is recorded in the private lessons tracker (JPL). It had not started at this handoff.

- Codex second opinion (2026-12-10, read-only) also agrees with option A. It adds:
  - Work out Web/Mobile/Both from which faces exist (a versioned workspace manifest), rather than storing a separate kind field.
  - Inside core, split pure logic from the React hooks. Use narrow injected interfaces, not `typeof fetch`.
  - Pin compatible versions, with one React per face; hoist only if the runner needs it. Keep Expo packages out of web-only installs.
  - Expo UI comes first, but plain React Native is allowed for layout, navigation and gaps.
  - Each face gets its own build status and last-good version, so one broken face doesn't blank the other.
  - Before showing the QR, fetch the real Expo Go bundle for each OS. Call that "bundle checked", not "device verified".
  - Shared code isn't shared data. If phone and web should show the same data, the app needs a real shared backend; the LAN Board is only a demo.
  - Expo Go is the preview tier. Custom native modules and remote push notifications need a "development build", so that should be an explicit outcome.
  - Reuse the linked starter's layout (`examples/linked-task-list`), but drop its RN-only mobile screen, the DOM in its shared tsconfig, and its Metro allowlist that blocks `@expo/ui`. Remove the hidden Expo web export that linked preview still builds and caches.
  - `projects.ts` rejects platform changes once files exist. Check every `platform === 'react'` check for the Both case.
  - Prove Web → Add Phone and Mobile → Add Web on one small app before migrating old apps.

## Proposed way to build it
This is a big job. Write a short spec first and get the owner's OK. Then Claude subagents build in slices: (1) app kind + Preview by kind + remove the Expo row; (2) the starter scaffold core/mobile/web + boundary guards; (3) the Add-face action; (4) the plugin upgrade, once Jini 0.7.13 lands. Codex verifies each slice; tests run in CI only.

## Open
- CI for ec7446e has not been checked. The gh API was rate-limited at 18:59 UTC.
- Reds on main that predate this branch: publish_plan, members/data-endpoint, Ledger contrast, design-samples 400s.
- Idle helpers: design-canvas, font-selfhost, baseline-reds, phase-b, real-chat-expo, app-structure, expo-web-preview, phone-standard-expo.

## Who builds, and what they must read (owner, 2026-12-10)
- Claude subagents build. Codex checks each slice. Codex Cloud building is only an option if the owner picks it. (The CLI can't see the env "Jenzi", so Cloud jobs go through the web composer; see the jenzi-codex-cloud-env memory.)
- Every builder brief must say to read these before writing code, and cite the ones used:
  - Jini/CAPABILITIES.md (reuse Jini before writing)
  - the jini-se-plugin skills: `AI-Dev-Shop/skills/expo/skills/*` (Expo UI SwiftUI/Compose, building-native-ui, dev-client, deployment), plus the React and Orc-BASH skills
  - Jenzi's agent plugins and guidance (apps/shell/server/agent-guidance.ts)
  - the Expo docs for SDK 58 (`@expo/ui`, monorepos). The plugin's Expo UI skills are written for SDK 55; trust the SDK 58 docs where they conflict.

## Diagram the owner confirmed (2026-12-10, "Yeah, it matches")
```
LEFT SIDEBAR (per app)            WORKSPACE TABS
┌───────────────────────┐         ┌────────────────────────────────┐
│ [Jenzi] [Dock Check]  │         │ Code │ Diff │ Preview          │
│ Dock Check ▾  Mobile  │ ← kind  └────────────────────────────────┘
│                       │           Preview shows, by kind:
│  Build                │           • Web    → the web page
│  Design               │           • Mobile → phone QR (auto)
│  Preview              │           • Both   → [ Web | Phone ] switch
│  Secrets              │
│ APP ADMIN             │         CODE TAB file tree
│  People · Content     │         ┌────────────────────────────────┐
│  Database · Settings  │         │ core/    ← shared brain        │
│                       │         │   logic, API, state, hooks     │
│  + Add web face       │ ← only  │ mobile/  ← Expo UI screens     │
│    (or + Add phone)   │  if one │ web/     ← React screens       │
└───────────────────────┘  missing└────────────────────────────────┘

        mobile/ (Expo UI) ──┐
                            ├──► core/ (hooks → logic → API/state)
        web/ (React)    ────┘
```
The separate "Expo" sidebar row goes away. Design screens are tagged Web or Phone.

## UPDATE (owner, 2026-12-10, after the diagram): the Expo page stays, as its own sidebar item
This replaces "remove the Expo sidebar row" above.
- **Preview** keeps the phone QR code, so that's where you see the app right now. Once the app has a development build, the QR opens that build instead of Expo Go, and Preview says which one is in use.
- **Expo** is its own sidebar item, shown only for apps with a phone face (Mobile or Both). It has **tabs across the top**:
  `Account | Development builds | Test builds | Store release | Updates | Notifications`
  - Account: connect an Expo account or sign up. Browser-guided; the person types their own email and password.
  - Development builds: your own copy of Expo Go with the app's native features (expo-dev-client). These are needed for push notifications and custom native modules.
  - Test builds: installable builds to try or share (internal distribution).
  - Store release: Play Store and App Store.
  - Updates: live updates (EAS Update).
  - Notifications: push setup and credentials.
- Order: Android first (owner's phone). iPhone needs a paid Apple developer account. Build in Expo's cloud (EAS: needs the account, free tier is limited) or locally on this Mac (Android tools seem present; may need a large download). That choice is still open, so put it in the spec.
- Add this as **slice 5** of the build plan. Builders read the jini-se-plugin skills expo-dev-client, expo-deployment, eas-update-insights and expo-cicd-workflows first.
