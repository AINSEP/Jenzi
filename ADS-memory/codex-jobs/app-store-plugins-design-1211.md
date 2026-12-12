# Codex job: design two store-publishing agent plugins (read-only design, 2026-12-11)

Owner decision: build **two separate plugins**, one for **Google Play** and one for **Apple App Store**, so each can be updated on its own. Design only. Write no code and change no files except the output below.

## What they do
Each plugin guides an AI agent through publishing an Expo/React Native app to its store:
- **Browser-only steps**: the agent works in the user's real Chrome through a browser extension (AINSEP in Chrome or Claude in Chrome), reads the page and fills it in while the user watches. Steps: create the app, the store listing (text and screenshots), content rating, data safety or App Privacy, privacy policy URL, testers and tracks, first manual upload (Google Play requires this), App Store Connect app record, TestFlight.
- **Repeat uploads** use EAS Submit (`eas submit`) with a store key. The plugin walks the user through creating that key once, a Google Play service-account JSON or an App Store Connect API key. The key goes into Jenzi's encrypted Secrets and never into chat or logs.
- **Hard rules**:
  - The user does sign-in, 2-step codes, developer fees and anything that needs a card or password. The agent never types them and asks for a browser handoff instead.
  - "Submit for review", "Publish", "Roll out to production" and "Release" always go through an approval card first.
  - Skills describe goals and checklists, not exact clicks or selectors, so they survive store UI changes. Each skill says how to re-read the page and confirm state.
  - Saving tokens: plugins keep reusable facts (package name, bundle ID, listing text, which steps are done) in a small per-app state file, so the agent doesn't redo steps.

## Read first (cite what you reuse)
- `/Users/la/Programming/jini-se-plugin/packages/agent-plugins/` — plugin format, especially `expo-rn` and its skills `eas-app-stores`, `eas-workflows` and `expo-dev-client`, plus `github-pages` and `google-login` as smaller examples. Reuse the existing `eas-app-stores` content; don't copy it blindly.
- `/Users/la/Programming/Jini/CAPABILITIES.md` — approval cards, secrets, browser and MCP pieces that already exist.
- `ADS-memory/reports/plans/full-app-gap-audit.md` (Build order 4–5) and `ADS-memory/reports/plans/app-modules-design.md` (house design style).
- Current official docs: Google Play Console, Play Developer API, App Store Connect and its API, EAS Submit. Note anything you could not verify.

## Output: `ADS-memory/reports/plans/app-store-plugins-design.md`
1. Names, package location (Jini shared agent-plugins vs Jenzi), and versioning for the two plugins. Say what, if anything, they share (for example a tiny shared skill or nothing) and why.
2. For each plugin: the skill list with one line each, the tools or MCP surface (if any), the state file shape, and the approval-card points.
3. The end-to-end user journey for each store, marking every step as browser, EAS or user-only.
4. How browser actions work with AINSEP vs Claude in Chrome: one abstraction or the agent picks.
5. Security: secrets flow, what is never automated, prompt-injection from store pages (pages are data).
6. Real-AI eval scenarios to prove each, safe to run without a real publish (dry run or internal track).
7. Build order and risks. Plain language. Open questions for the owner at the end.
