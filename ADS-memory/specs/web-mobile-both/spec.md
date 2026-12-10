# Spec: Web, Mobile or Both apps (v0.2, approved by the owner 2026-12-10)

**Status:** approved by the owner, 2026-12-10. **Sources:** the owner's decisions of 2026-12-10, the confirmed diagram, and second opinions from Gemini Neon and Codex. All are in `ADS-memory/handoffs/2026-12-10-jenzi-a4-to-next.md`.

## What we're building, and why
Not every app should be an Expo app. An app is **Web**, **Mobile** or **Both**:
- Every app has one shared "brain" in `core/`: logic, API, state and hooks.
- A Mobile app has an Expo UI face in `mobile/`.
- A Web app has a plain React face in `web/`.
- A Both app has both faces. Each one plugs into the same `core/`.

There is no web preview of the mobile app, because Expo UI looks wrong on the web. Adding the missing face later only adds files and never rewrites the app.

## What the owner will see
1. **A kind label** (Web, Mobile or Both) next to the app name in the sidebar.
2. **An "Expo" sidebar item, shown only for Mobile and Both apps.** It has tabs across the top: Account | Development builds | Test builds | Store release | Updates | Notifications. It is built in slice 5; until then the current Expo page stays.
3. **The Preview tab shows the app by kind:**
   - Web shows the web page.
   - Mobile shows the phone QR code automatically. Once the app has a development build, the QR opens that build instead of Expo Go, and Preview says which one it uses.
   - Both shows a Web | Phone switch.
4. **The phone QR appears only after the bundle check passes.** Jenzi first fetches the real Expo Go bundle for Android and for iOS, and labels the result "bundle checked", not "tested on a device".
5. **An "+ Add web face" or "+ Add phone face" button** appears only when one face is missing.
6. **The Code tab** shows `core/`, `mobile/` and `web/`.
7. **Design screens** are tagged Web or Phone.
8. **Each face has its own build status and last good version,** so a broken phone face never blanks the web page, and the reverse.

## Rules the code must keep
- `core/` never imports react-dom, react-native or expo. A tsconfig without DOM, a lint rule and a bundler ban enforce this.
- Platform services sit behind narrow ports: async storage, intent-level navigation, and an injected fetch-like client.
- One React version, pinned to Expo's. Web-only apps install no Expo packages.
- Mobile screens use Expo UI first (the universal `@expo/ui` import, which is in Expo Go since SDK 56). Plain React Native is allowed for layout, navigation and gaps.
- Expo Go is the preview. If an app needs custom native code or remote push notifications, Jenzi says plainly that it needs a "development build" and does not fail silently.
- The phone preview runs the standard Expo way (`expo start --go --lan`), with no home-made layer in front.
- Shared code doesn't mean shared data. If the phone and web faces must show the same data, the app needs a real backend; the LAN Board is only a demo.

## Build order (each slice is built, checked by Codex, then green in CI)
1. **Kind and Preview.** Show the kind label. Make Preview work by kind. Hide the Expo row for Web apps. Remove the hidden Expo web export, along with its tests (they are part of today's CI reds). Existing apps map as react or vue → Web, expo → Mobile, linked → Both. Move the chat prompt's one-off rules out of the prompt (owner, 12-10, relayed by Open Marketing). This covers `expoLandingInstruction`, `resultLandingInstruction` and the fix-lines in `workspaceInstructions`. Cross-tool and page routing goes into the always-loaded `how-jenzi-works` plugin, and tool-specific hints go in that tool's own description or usage notes. Each bug-driven rule keeps a one-line cause. Update the rules for the new Preview and Expo page. The owner-approval rule stays in the prompt. Use Jini's standard playbook template and `alwaysLoaded` flag if they have landed (ask the "Jini engine relocation from Tovu" session).
2. **Starter.** New apps start from the `core/`, `mobile/` and `web/` layout, reused from `examples/linked-task-list`. It drops that example's React Native-only screen, the DOM in its shared tsconfig, and the Metro allowlist that blocks `@expo/ui`. Add the `core/` boundary guards and the bundle check before the QR.
3. **Add a face.** Show the "+ Add …" button. Prove Web → Add Phone and Mobile → Add Web on one small app. Every `platform === 'react'` check must handle Both.
4. **Chat knows Expo.** Jenzi's chat loads every Expo plugin skill once Jini 0.7.13 is published (npm publish needs the owner's OK).
5. **Expo page.** Add the top tabs, Android first (iPhone needs a paid Apple developer account).
   - Account: connect or sign up, guided in the browser. The person types their own email and password.
   - Development builds: expo-dev-client. These are needed for push notifications and custom native modules.
   - Test builds: internal distribution.
   - Store release: Play Store, then App Store.
   - Updates: EAS Update.
   - Notifications: push setup and credentials.
   Builders also read the expo-dev-client, expo-deployment, eas-update-insights and expo-cicd-workflows skills.

## Not in this work
Moving existing apps to the new layout (ask the owner first). The browser-guided Expo sign-up skill itself is Jini's job (queued there); slice 5 uses it.

## Builders must read (owner, 2026-12-10)
`Jini/CAPABILITIES.md`; the jini-se-plugin Expo, React and Orc-BASH skills; Jenzi's agent guidance (`apps/shell/server/agent-guidance.ts`); and the Expo SDK 58 docs. Where the plugin's SDK 55 Expo UI notes disagree with the docs, follow the docs.

## Decided by the Coordinator unless the owner objects
- **How the kind is stored:** Jenzi works it out from which faces exist, recorded in a versioned workspace manifest, and does not keep a separate field. This was Codex's advice. The label looks the same either way.

## Open: the owner decides before slice 5
- **Where development and store builds run:**
  - In Expo's cloud (EAS): needs an Expo account, and the free tier is limited.
  - On this Mac: free, but may need a large Android download.
