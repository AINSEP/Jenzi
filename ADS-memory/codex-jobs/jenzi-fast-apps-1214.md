# Jenzi "make and test apps fast" job (2026-12-14)

**Status:** owner approved 12-14 ("send it"). The scope checklist at the end is what the owner signed off on. Use the sections above it for detail.

**Owner framing (12-14):** Jenzi is a personal tool, not a product for sale. The priority is making apps quickly and testing them, autonomously and repeatably.

**Sources:**
- ADS-memory/reports/gap-catalog-2026-12-14.md: 70 rows, plus addenda for the CI 49418448255 failures and the Secrets/Expo review
- ADS-memory/.local-artifacts/page-walk-2026-12-14.md

**Machine rules (put these in every brief):**
- No tsc, typecheck or recursive builds on the Mac. Locally, use only tsrs in one package plus scoped oxlint.
- No local e2e. CI runs them.
- Write a failing test first, and add a `Root:` line to each fix commit.
- Branch jenzi/real-ai-evals-1211, in the main checkout. It is 40 ahead of main and 0 behind, with 6 local commits not pushed. No PRs, no worktrees, no force-push. Never git checkout, reset or stash to revert shared files. Stage files by explicit path.
- Use gpt-6.3-astra at high effort. 55% weekly credit is a soft floor.
- No real paid Expo build and no real GitHub push without the owner's word. Use fakes in CI.

## P0: a reliable base
1. CI green. Fix:
   - the boundary finding in agent-guidance.ts (computed import);
   - preview-restart.test.mjs:130 (sessionHeaders undefined);
   - app-backend.test.mjs:318 member timeouts.
   Then re-run until green.
2. Land the unpushed commits after their fixes: 409b655, plus 113fe01, dd3fdd8, 9afe7d4 and 75862c9.
3. Re-walk the pages on the new code in the desktop window, not plain Chromium.

## P1: make an app fast (the core loop)
4. Expo (phone) app creation works end to end with a real AI. It stalled in the earlier run.
5. "Both" (web+phone, core/mobile/web) and adding a face (apps.add_face) work end to end with a real AI.
6. Long or silent turns: verify that the CPU-liveness watchdog (8b31334) and the stream fix (27b687c) keep working runs alive and still end hung ones. Big writes go in batches.
7. Required guides are loaded in every app turn, and CI asserts it.
8. Engines:
   - real-AI evals for Antigravity and Claude Code, not just Codex and OpenCode (evals/run.mjs:10);
   - Settings lists Antigravity;
   - the model and effort picker works for every engine.
9. "Move a feature into a new app" with a core/ split. This is a new tool, and Stillwave replay is its test.

## P2: test the app fast
10. Prove that the app renders. The agent captures the preview (design.preview.capture) and checks it. The web preview and the phone preview (Expo web) are covered now; the simulator comes later.
11. The Diff tab shows real per-file diffs, using the Jini/Tovu look (RevisionDiffCard in @jini-ai/ui).
12. Verify the Design board tools design.image.add and design.preview.capture in the desktop app.
13. The chat shows, at the top, which agent plugin or guide is in use.
14. A failed turn shows its reason plus a retry hint. Verify this, then add a test.

## P3: ship it
15. Secrets:
   - accepts any token or API key, global or per app, with several values per entry;
   - moves to Jini `@jini-ai/platform/secrets/credential-sets` and `@jini-ai/devops` credential-selection;
   - one API that tools read;
   - the Pages and Cloudflare tokens move into Secrets too.
16. Ship also sends the phone code (the whole core/mobile/web app) to GitHub. The Ship page says what it ships.
17. Expo cloud builds. Apply the review fixes:
   - a 150 s timeout;
   - refuse while a build is still running;
   - show "builds used this month" on the approval card;
   - set EAS_PROJECT_ROOT to the staging root.
   Then:
   - CI uses a fake `eas` through the EasRunner injection point;
   - one real Android development build runs only when the owner says so (about 30 builds a month);
   - this needs the owner's Expo access token.
18. A real GitHub push to a private test repo. This needs the owner's GitHub token.

## P4: cleanup
19. Remove the left-nav Preview row; Build's Preview tab stays.
20. /agent-chat: keep it as a redirect or cut it.
21. Hide plugin Uninstall and the Marketplace tab until they're real.
22. Decide keep or cut on the Vue starter.
23. Skills page: remove the duplicate "Add a skill" button.
24. Ship's Pages help links to the fine-grained token page, not the classic one.
25. Un-skip the tool-coverage CI gate.
26. Add dedicated e2e tests for the /chat page and for renaming and deleting chats from the Dashboard.

## Automated test suite: "Test App"
One dedicated app named "Test App". The scenarios run in order, and each is repeatable. The real-AI engine rotates between Antigravity, Claude and Codex, using Sonnet 5.5 medium where the engine is Claude. CI uses fakes for GitHub and EAS.
1. Create a React web app.
2. Edit it.
3. Check the preview capture.
4. Add the phone face.
5. Check the phone preview (QR plus bundles).
6. Add a feature through core/.
7. Put screens and pictures on a Design board.
8. Undo and diff.
9. Trash and restore.
10. Ship a ZIP.
11. Push to GitHub (faked).
12. Run an Expo development build (faked).
13. A failed-turn path shows its reason.

## Parked
Jenzi is not being sold, so these are parked:
- People, Content, Database and App settings backends. Keep the "Soon" tags.
- Design note for later: one backend interface with swappable providers, Supabase first, reusing Jini media, provider-registry and user-management.
- Store publishing (Play and App Store).
- The Desktop face.
- The plugin marketplace.

## Owner notes 12-14 (late), still being discussed
- Every token goes in Secrets: the GitHub source token, the GitHub Pages token and the Cloudflare token. None stay in Ship. (dd3fdd8 already moved the GitHub source token, but it isn't pushed yet. The owner's running app shows the old form.)
- Repository fields show a small grey example to the right, e.g. `EX: octocat/my-app`. That means owner/name, not an https URL. Accept a pasted https://github.com/owner/name URL too, and normalize it.
- Owner questions whether the Ship page is needed at all. Today the agent can already ship from chat with shipping.push_plan/push, publish_plan/publish/publish_status and download, each behind an approval card. Only the owner-input setup lives on Ship: repo name (shipping.credential_save) and the Cloudflare token (shipping.cloudflare_save).
- Owner idea: a GitHub agent plugin with sub-guides (source push, Pages), plus a Cloudflare Pages sub-guide. The user just asks the AI to publish, using tokens from Secrets.
- Jini 0.7.20 is on npm: engines now preselect their reasoning level, and the picker's "Default" entry is removed. Bump all @jini-ai/* to 0.7.20, then @jini-ai/agent-plugins, @jini-ai/ui and @jini-ai/plugin-catalog to 0.7.21 (guide plugins #89 + calendar grid fix).(Jini asked). 0.7.21 will add the guide plugins (react, expo-rn, design-taste, database, operations, ai-engineering, software-engineering 0.4.3). When it lands, drop the sibling-checkout guide fallback.
- Owner OK (12-14): cut the Ship page. Move ZIP download and a "Published at <link>" line to the app's page. Publishing happens from chat through a GitHub agent plugin (sub-guides: push code, GitHub Pages) plus a Cloudflare Pages guide, with tokens from Secrets.
- Design-to-app flow (owner wants it): the agent maps every screen of a new app onto a Design board, the owner reviews it, then the agent builds the app from the board. Tools exist and pass CI: design.screen.add (HTML mockups), design.image.add, design.preview.capture, design.board.arrange. Never tried with a real AI. Add it as Test App scenario 0: "plan the screens on a board, then build from the board", then capture the preview and compare it with the board.
- Live try (12-14, Antigravity 4 Neon, Stillwave): "Stillwave covers" board (5 images plus a preview capture) took 3m. "Stillwave screens" board (14 screens, 7 web plus 7 phone, labelled, in rows) took 5m16s. Both succeeded. Gaps it hit:
  (a) design.preview.capture works only if the Preview tab is already open before the turn. It should open the Preview itself, and be able to switch screens and sheets.
  (b) There is no phone capture: the Phone tab shows only the Expo QR. The agent worked around it by running its own Chrome plus Vite at 390x844. Add a phone-size capture of the Expo web build as a real tool.
- Owner saw the chat "restart every 10-15 s" (12-14, Antigravity). It wasn't restarting: the status line timer goes back to 0 at every tool call ("Thinking… 10 s", then "Running Design Image Add… 0 s"), and nothing else shows progress. Fix: show the turn's total time plus the current step ("Adding image 6 of 14 · 1m 20s"), and keep a short visible list of the steps already done.
- Chat shows raw `[Player.jsx](file:///Users/la/Library/...#L79-L80)` text. The chat doesn't turn file:// links into links. Fix: render workspace file links as short chips ("Player.jsx · lines 79–80") that open the file in the Code tab, and have the how-jenzi-works guide tell agents to cite app-relative paths.
- Chats: one Jenzi-wide chat ("agent" scope) and one per app already exist in chat-history.sqlite. Gaps: the Jenzi-wide chat still edits app files (it wrote Stillwave into "My app"), and the header doesn't make the scope obvious. Owner 12-14: keep both kinds, and do NOT restrict the Jenzi-wide chat. It may change any app. Add a Settings toggle "Jenzi-wide chat can edit apps", default ON. Also: the header says "Jenzi" or "App: <name>", and allow several chats per app (new chat / history list).
- App admin (People, Content, Database, App settings): DESIGN ONLY, no code. Codex writes a design doc: one backend interface with swappable providers (Supabase first; Firebase, Neon, AWS later). It covers:
  - People: sign-ups and logins.
  - Content: media library, posts, push-notification scheduler.
  - Database: browse tables, vendor-specific.
  - App settings.
  - Per-app on-device SQLite.
  - Credentials from Secrets credential-sets.
  - Reuse from Jini: provider-registry, @jini-ai/cms/media, user-management, @jini-ai/rn-app-modules.
  - Explicit comparison with Lovable + Supabase.
  Owner reviews the doc before any build.

## Scope checklist (owner-approved 12-14)
1. Base: CI green (3 failing tests + 1 rule check). Push the local commits with their fixes. Bump all @jini-ai/* to 0.7.20, then @jini-ai/agent-plugins, @jini-ai/ui and @jini-ai/plugin-catalog to 0.7.21 (guide plugins #89 + calendar grid fix).
2. Making apps:
   - Phone, both-face and add-face apps work end to end with a real AI.
   - Long turns stay alive, and truly stuck turns end.
   - Guides load in every turn.
   - Real-AI evals run on Antigravity and Claude.
   - Settings lists Antigravity, and the picker works for every engine.
   - A "move feature to new app" tool.
3. Design board and testing:
   - preview.capture opens the Preview itself.
   - A real phone-size capture.
   - A real Diff tab.
   - The chat shows the active plugin or guide.
   - Total time plus the current step instead of a per-tool timer.
   - File-link chips instead of raw file:// URLs.
   - Failed turns give a reason.
4. Chats: the header shows "Jenzi" or "App: <name>". Several chats per app. A Settings toggle "Jenzi-wide chat can edit apps", default ON (no restriction now).
5. Secrets and publishing:
   - Secrets on credential-sets: any key, per app or global, several values.
   - GitHub, Pages and Cloudflare tokens move into Secrets.
   - `EX: octocat/my-app` hints, and pasted https URLs are accepted.
   - Remove the Ship page; ZIP and "Published at" go on the app page.
   - A GitHub agent plugin (push code, Pages) plus a Cloudflare Pages guide.
   - Pushes include the phone code.
6. Expo builds: a 150 s timeout, an in-flight lock, builds/month on the approval card, shared code in the upload (EAS_PROJECT_ROOT), and a fake eas in CI.
7. Cleanup:
   - Remove the left-nav Preview.
   - Hide Uninstall and Marketplace.
   - Fix the duplicate "Add a skill" and the token help links.
   - Un-skip tool-coverage.
   - e2e for /chat and for chat rename/delete.
8. A "Test App" autonomous run that rotates engines (Antigravity, Claude, Codex):
   - plan the screens on a board, then build from the board;
   - edit;
   - preview capture;
   - add phone;
   - undo and diff;
   - trash;
   - ZIP;
   - GitHub push (fake);
   - Expo build (fake);
   - failure message.
9. DESIGN ONLY, no code: People, Content, Database and App settings. Write the design doc to ADS-memory/reports/app-admin-design-2026-12-14.md for the owner to review.

Work through these in order. Commit as you go with `Root:` lines. Verify in cloud CI. When everything is done, or you're blocked on the owner (tokens for the one real push and one real build), write a short plain-language status to ADS-memory/.local-artifacts/handoff/codex-to-claude-jenzi.md.

## Added by the owner, 12-14 (after send)
10. The Code tab's Source list is flat: it shows full paths like `core/stillwave/assets/after…`, cut off. Make it a real folder tree like VS Code's, with collapsible folders, file icons and a full-path tooltip. Reuse Jini's tree: `useAgentPluginFileTree` from `@jini-ai/admin` react kit, the same one the plugin files viewer `PackageFilesModal.tsx` / `PackageFileTree` uses. Don't hand-roll one. Owner 12-14: extract it into the Jini UI package. Make a generic `FileTree` component plus its hook in `@jini-ai/ui`, taking any list of paths: folders, expand/collapse, keyboard, icons, tooltip. Today the component is private to admin's PackageFilesModal and the hook is in the admin kit. Switch the plugin viewer and the Jenzi Code tab to use it. Add a line to Jini/CAPABILITIES.md and put the new entry point in the PR body for the Coordinator to log in JPL. Jini steward's terms:
    - Do the Jini part on its own branch in the Jini repo, `jini/file-tree-ui`, separate from the Jenzi bump. Push the branch; no PR, per the owner's no-PR rule.
    - The component goes in @jini-ai/ui, with no admin or Jenzi strings.
    - Styling uses only `--jini-ui-*` variables.
    - Tests follow the existing ui style.
    - Add a patch changeset for @jini-ai/ui.
    - Write the branch name into the handoff file. The steward reviews it and releases it in 0.7.23 (Jini PR #97). Jenzi uses it after that release.
11. App tests: the structure only. Owner, revised 12-14: "I don't want to write tests… a waste of credits."
    - Do NOT have the AI write tests for apps, and do not add a write_tests tool.
    - Do NOT generate tests while someone is vibe coding.
    - Each new app gets empty folders: `__tests__/unit/`, `__tests__/integration/` and `__tests__/e2e/`. Each holds a one-line README saying what goes there. Unit mirrors the source tree.
    - Add a "Run tests" button next to "Run build" and a `workspace.run_tests` agent tool. They run whatever tests exist, with the app's own runner, and say "No tests yet" when there are none.
    - At the point where an app is "finished", for example when it reaches the development-build / Expo build step, show ONE gentle suggestion: "Want tests before you build? (unit, integration, e2e)". Tests are written only when the user asks.
    - PARKED: visual-regression tests.
12. Code rules in every app (owner 12-14). The Stillwave check found positional arguments everywhere, e.g. `shuffleOrder(ids, firstId, rand)` and `peaksFrom(samples, bars)`, and no lint setup at all.
    5 Whys:
    - The rules are prose only, in software-engineering/references/implementation.md.
    - That prose is conditional: "where the repository follows that convention". A new app has no convention, so it is skipped.
    - The starter ships no lint tooling, so nothing catches it.
    Root: the starter has no enforcement. Layer: Jenzi starter plus Jini guide wording.
    Fix:
    - Each new app's starter gets devDependencies, which are never shipped in the app bundle:
      - eslint + eslint-plugin-sonarjs (cognitive complexity), copying the rule values in Jini/eslint.config.mjs;
      - oxlint;
      - dependency-cruiser with no-circular, as in Jini/.dependency-cruiser.mjs;
      - a lint rule for function shape: at most 2 params on exported functions, `(required, optional)` objects.
    - Add a "Check code" button and a `workspace.check_code` agent tool that run them, plus a `check` script in the app's package.json.
    - The how-jenzi-works guide tells the agent to run check_code before saying it's done, and to fix what it reports.
    - Ask the Jini steward, via the Coordinator’s JPL entry, to drop "where the repository follows that convention" for new code. Do NOT rewrite Stillwave now. Existing apps get the tooling when they are opened, with an "Add code checks" prompt.
13. Expo UI is never used (owner 12-14). Stillwave's mobile face imports only `react-native`: 0 imports of `@expo/ui`, even though the starter lists `@expo/ui ~58.1.0`.
    CORRECTION: the guidance DOES exist. @jini-ai/agent-plugins 0.7.21 `expo-rn` has the skills `expo-ui` and `expo-native-ui`, which say "Before picking any UI component, check expo-ui first". It also has `expo-design-system`. Stillwave was built before Jenzi loaded these guide plugins: Jenzi was on 0.7.12/0.7.20, and the guide plugins only shipped in 0.7.21.
    Root: Jenzi didn't load the expo-rn guide in phone-app turns.
    Fix:
    - After the 0.7.21 bump, make sure every turn that touches `mobile/` loads expo-rn's `expo-ui` + `expo-native-ui` skills. This ties to item 7 (guides load in every turn).
    - The Expo starter shows one @expo/ui control.
    - Add a real-AI check that a new phone app imports @expo/ui for a native control: a switch, picker, slider or sheet.
    - Do NOT rewrite Stillwave. No Jini guide change is needed.

## Owner confirmation 12-14 (late, to the new Jenzi Coordinator)
14. Code tab layout: the file tree sits in a panel on the LEFT, like VS Code's Explorer. The open file's contents are shown on the right. The tree lists every app file, including the `__tests__/unit`, `__tests__/integration` and `__tests__/e2e` folders from item 11. Build the left/right layout now with today's list. Swap in @jini-ai/ui FileTree when 0.7.23 is on npm.

Cloud jobs can't reach JPL. Put findings in the PR body for the Coordinator to log in the private lessons tracker (JPL).
