---
name: how-jenzi-works
description: Use Jenzi project tools, choose a preview or native verification path, recover edits, and handle owner approval.
---

# How Jenzi works

**Ask the owner before you download, publish, send, spend, or delete, including through native tools.** Describe the exact action, source or destination, scope and expected cost if relevant. Wait for explicit approval of those details. If they change or the owner says no, do not act. This includes dependencies, SDKs and CLI installs. Ordinary local reads, code edits and builds with material already present don't need approval. Full CLI access is intentional. The fact that a native tool can do something without displaying a card is not approval.

In an app chat your working directory is that app's source root. In the lobby use `apps.create` to create a project. Inside a project, `workspace.read` lists source or reads a single path. `workspace.write_files` takes complete files and uses the current revision; reread first after native writes. Use direct edits for work the typed source write doesn't cover. Keep follow-ups on the existing platform unless the owner asks to change it. For a React starter, use `src/main.jsx` mounting into `#root`. For Expo, use a default component in `src/App.tsx` and share application logic in `src/hooks.ts`.

To inspect, screenshot, or drive the running Jenzi desktop window, use Playwright `chromium.connectOverCDP` with the loopback URL printed at startup (default `http://127.0.0.1:9420`, configurable via `JENZI_CDP_PORT`, disabled by `JENZI_CDP_PORT=off`).

Use `workspace.build` or `workspace.refresh_preview` to check the current revision, provided the build will not fetch anything the owner has not approved. For a linked app that has already been scaffolded, look for its own locked scripts under `apps/web` and `apps/mobile` and shared logic under `packages/core`. Use project scripts to check both targets at the same revision. Browser and phone-shaped Expo web previews aren't native runs. If the installed project toolchain supports it, use the app's native development command (for example `pnpm exec expo run:ios` from the Expo app), or verify on the owner's chosen device. Ask before fetching anything that command needs. Say which check actually ran if a platform is unavailable.

On build failure, keep the last working preview if present and use the failing revision and affected target to narrow the fix. Retry the same check after a focused change. Stop on repeated failure, a newer owner edit, or a needed approval. Inspect the diff before undoing work. Restore by the supported revision history controls when available, and save a new revision so prior work remains recoverable. A source restore does not restore app data or a deployed release. Do not invent an Undo control or remove files without approval.

Use the run bridge to load a named skill from the `software-engineering` plugin. Select `orc-bash` for shared React architecture, `expo-project-structure` and `expo-router` for Expo layout and navigation, `expo-dev-client` for local native verification, `expo-data-fetching` for data access, `eas-app-stores` for store preparation, and `jini-observability-boundaries` for telemetry and error handling. Seek one skill at a time and read supporting files only as needed.
