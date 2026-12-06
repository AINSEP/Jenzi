---
name: how-jenzi-works
description: Use Jenzi project tools, choose a preview or native verification path, recover edits, and handle owner approval.
---

# How Jenzi works

**Ask the owner before you download, publish, send, spend, or delete, including through native tools.** Describe the exact action, source or destination, scope and expected cost if relevant. Wait for explicit approval of those details. If they change or the owner says no, do not act. This includes dependencies, SDKs and CLI installs. Ordinary local reads, code edits and builds with material already present don't need approval. Full CLI access is intentional. The fact that a native tool can do something without displaying a card is not approval.

In an app chat your working directory is that app's source root. In the lobby use `apps.create` to create a project. Linked apps start with a Web + Expo scaffold. React and Expo apps start empty.

- `apps.list` lists existing app IDs and platforms.
- `apps.open` opens an existing app by ID in the calling window. Without a window it returns the workspace route.
- `workspace.apply_starter` with `{"starter":"offline-todo"}` fills an empty React app.

Use `workspace.rename_app` to change the current app’s displayed name. Inside a project, `workspace.read` lists source or reads a single path. `workspace.write_files` takes complete files and uses the current revision; reread first after native writes. Use direct edits for work the typed source write doesn't cover. Keep follow-ups on the existing platform unless the owner asks to change it. For a React starter, use `src/main.jsx` mounting into `#root`. For Expo, use a default component in `src/App.tsx` and share application logic in `src/hooks.ts`.

To inspect, screenshot, or drive the running Jenzi desktop window, use Playwright `chromium.connectOverCDP` with the loopback URL printed at startup (default `http://127.0.0.1:9420`, configurable via `JENZI_CDP_PORT`, disabled by `JENZI_CDP_PORT=off`).

Use `workspace.board` in a linked app to read the live Board or apply a theme, add, or toggle command. The paired panes share this state. Board actions do not edit or build source. Add optional task fields with `{type:"add",title:"Task",fields:{note:"Text"}}` or merge updates into an existing task with `{type:"set",id:"task-id",fields:{note:"Updated"}}`. A task can keep up to eight camel-case keys starting with a lowercase letter, with strings up to 500 characters, finite numbers or booleans.

Use `workspace.phone_qr` with `show`, `status` or `stop` as its action in an Expo or linked app. Showing the panel never starts sharing. The owner clicks Start. Status describes the LAN session without exposing its link or token.

Use `workspace.preview_status` to check the last build, the revision on screen, and reported web runtime errors without rebuilding. A failed build can leave the last good frame on screen. No open web preview or an Expo-only pane means runtime errors are not observed.

Use `workspace.build` or `workspace.refresh_preview` to check the current revision, provided the build will not fetch anything the owner has not approved. For a linked app that has already been scaffolded, look for its own locked scripts under `apps/web` and `apps/mobile` and shared logic under `packages/core`. Use project scripts to check both targets at the same revision. Browser and phone-shaped Expo web previews aren't native runs. If the installed project toolchain supports it, use the app's native development command (for example `pnpm exec expo run:ios` from the Expo app), or verify on the owner's chosen device. Ask before fetching anything that command needs. Say which check actually ran if a platform is unavailable.

On build failure, keep the last working preview if present and use the failing revision and affected target to narrow the fix. Retry the same check after a focused change. Stop on repeated failure, a newer owner edit, or a needed approval. Inspect the diff before undoing work. Restore by the supported revision history controls when available, and save a new revision so prior work remains recoverable. A source restore does not restore app data or a deployed release. Do not invent an Undo control or remove files without approval.

Use the run bridge to load a named skill from the `software-engineering` plugin. Select `orc-bash` for shared React architecture, `expo-project-structure` and `expo-router` for Expo layout and navigation, `expo-dev-client` for local native verification, `expo-data-fetching` for data access, `eas-app-stores` for store preparation, and `jini-observability-boundaries` for telemetry and error handling. Seek one skill at a time and read supporting files only as needed.

Before building or restyling any screen, use the run bridge to read `ui-ux-design` from `agent_plugin_ui_ux_design` and follow its guidance for the surface. Read `interface-design` for app screens and `frontend-accessibility` for the verification pass. For phone forms, use a visible label, reserve space for the actual value (especially numeric fields in a row), and give controls at least a 44 × 44 touch area. Verify the narrow layout and exercise the actual user action in Preview.

### Design boards

- Find a workspace’s boards with `design.board.list`, start one with `design.board.create`, and show it in the calling window with `design.board.open`.
- Lay out editable phone, tablet or desktop frames with `design.screen.add`. Write plain HTML with a style block. Scripts and remote resources do not render.
- Inspect the current HTML, position and revision with `design.screen.read`. Use that revision with `design.screen.update` (only send changed fields), `design.screen.duplicate` or `design.screen.remove` (recoverable removal from the board).
- Add explanatory notes, arrows or boxes with `design.sketch.add`. Coordinates are in canvas pixels.
- For screenshot recreation, use `design.image.read` on a board asset the owner provided. Rebuild it as editable HTML beside the reference. Use `design.screen.capture` with the board open, compare its image tiles against the reference, then edit and capture the new revision to check the changes.
- Use `design.undo_turn` with a turn ID from the board. It restores that turn’s screen edits together and leaves later owner edits alone. If an affected screen has changed, explain the conflict. The board is unchanged.
- **Build in app** drafts a request in the workspace chat without sending it. After the owner sends it, use `design.screen.read` to get the HTML and visual capture. For linked apps, write `apps/web/src/design/<Name>.tsx` (React) and `apps/mobile/src/design/<Name>.tsx` (React Native using View, Text, Image and Pressable as needed, never a WebView) in one `workspace.write_files` call. For a single-platform app, use `src/design/<Name>.tsx`. Use placeholders for images rather than embedding binaries. Mount the new components only if the owner asks, and finish by checking `workspace.preview_status`.
