# Jenzi — switch to seven pinned Jini agent plugins

- Reviewed source: `../jini-se-plugin/packages/agent-plugins` at `6d91ed0486d2fd42772ae5f8db52610e7a8bb8ae`. Jini was read-only. `JENZI_AGENT_PLUGINS_DIR` overrides the payload root.
- Software Engineering 0.4.0 and React, Expo/RN, Database, Operations, and AI Engineering 0.1.0 seed on. Design Taste 0.1.0 installs off and preserves the owner's toggle. The Jenzi guide and UI/UX Design remain.
- Each package goes through the existing `canonical-files-v1` check and install. A missing or altered payload does not publish that package or break the others.
- Expo Router now loads from `agent_plugin_expo_rn`. The guide and tool navigation point observability error boundaries at `agent_plugin_operations`.
- Tovu does bundled defaults via `apps/website/src/features/agent-plugins/bundled-catalog.ts` and lifecycle wiring via `lifecycle.ts`. Jenzi reuses Jini 0.7.8 `@jini-ai/agent-plugins/lifecycle` and `lifecycle/host-tools`, and the existing Jini Agent Plugin row. No new app module or screen.

## Red → green

- Expo RED: `HTTP 404: UNKNOWN_TOOL: There is no tool named "agent_plugin_expo_rn". Find tools with search_tools.`
- Default roster, bad digest, and missing payload RED: `software-engineering` returned `HTTP 404: UNKNOWN_TOOL` even though it was a valid sibling in the failure cases.
- Browser RED: `Software Engineering must be listed` (`0 !== 1`).
- Expo GREEN: the same case delivered `expo-rn@0.1.0` / `expo-router` through the real tool bridge. All five approval classifications also passed.
- Roster GREEN: six tools returned guidance, including `operations` / `jini-observability-boundaries`. Design Taste was installed and its tool returned `UNKNOWN_TOOL` by default.
- Isolation GREEN: a bad React digest and a missing React payload each refused React alone. The other five default tools returned guidance in both cases.
- Browser GREEN: all seven rows appeared in the expected states. The owner's Design Taste toggle survived restart. Full-width screenshot (1440 × 950) at `ADS-memory/.local-artifacts/pin7-scratch/agent-plugins.png`.
- Gate rerun finished with 11 passes and 0 failures, including subtests. Logs are `red-guidance.log`, `red-page.log`, and `green.log` in `pin7-scratch/`.

## Verification scope

- Only the named tests ran, under `ADS-memory/.local-artifacts/heavy.lock` on ports 5510–5519. No Git writes. Live signed-in and desktop cases were not run.
- Runtime note: If the assistant host is already running, restart Jenzi after enabling Design Taste to register its tool. The management toggle applies immediately.
- Questions for Tovu: none.
