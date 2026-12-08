# Jenzi observability build

Inputs — approved `plans/observability.md` and its Coordinator cuts, the Tovu reuse map, Jini CAPABILITIES and the installed 0.7.8 exports. Logs and captures live in [obs-scratch](../.local-artifacts/obs-scratch/).

| Step and case | Reproduced failure | Verified result |
| --- | --- | --- |
| 1 · durable restart and rotation | “The reporter did not write a durable incident: ENOENT” | PASS. Private rotated and current files, fresh incident ID, no path, token, stack or outbound request. |
| 1 · faulting sink | “The API did not attempt to write the incident to its faulting sink.” (0 ≠ 1) | PASS against EISDIR. Following request remained usable. |
| 2 · unexpected tool failure | “The tool error body disclosed raw provider text.” | PASS. Safe HTTP 500 and exactly one durable row share an ID. |
| 2 · unexpected engine failure | “The chat stream disclosed raw engine startup text.” | PASS. Safe SSE and exactly one durable row share an ID. |
| 2 · known refusal | “A setup refusal was recorded as an unexpected incident.” | PASS. Invalid input and missing setup write no incidents. |
| 3 · owner and workspace scope | “An owner-only system route must reject requests without browser provenance.” (404 ≠ 403) | PASS. Missing or foreign provenance 403, wrong workspace 404, owner 200. |
| 3 · log filters | “The installed log filter parser did not reject limit=0” (404 ≠ 400) | PASS for limit, level and time. Empty and unavailable are distinct. |
| 3 · AI reference lookup | “HTTP 404: UNKNOWN_TOOL: There is no tool named \"system_read_server_logs\".” | PASS through the Jini bridge. One scoped read, no approval, no foreign result or revision change. |
| 4 · AI opens the screen | “HTTP 400: BAD_REQUEST: \"page\" must be one of: settings, appearance, secrets, trash, plugins, agent-plugins, integrations” | PASS. One calling-window SSE landing, no approval. |
| 4 · owner opens Overview | “The owner has no Observability navigation entry.” | PASS. Owner sees local capture distinct from disabled export. |
| 4 · Tovu wide visual parity | “Tovu’s wide screen uses one underlined horizontal tab strip above the panel, capped prose and a plain docs link without Overview Refresh.” Actual: vertical, no underline indicator, Refresh 1, default underlined docs link, and lede offset from the strip. | PASS in `round2-visual-final.log`. The final run also rejected the default browser link blue and inherited black. |
| 4 · Recent errors | “The installed Observability screen has no Recent errors tab.” | PASS. Reads only on selection, grouped ×2, expands, copies and refreshes. |
| 5 · browser relay | “The relay must reject foreign origin before reading browser error data.” (404 ≠ 403) | PASS. Foreign origin 403, accepted fault 204 and one safe row, pageview 204 and no row. |
| 5 · page crash, nav/chat and Retry | “A page render failure left no recoverable page fallback.” | PASS. Navigation and assistant render with the crashed page, Retry restores Settings and preserves the assistant draft. |
| 5 · provider-independent root fallback | “The renderer root crash left a blank window.” | PASS. Jenzi recovery copy appears without the app-mounted marker, i18n or a made-up reference. |
| 5 · renderer fault captured once | “The reached renderer fault did not post exactly one error to the local relay.” ([] ≠ [204]) | PASS. One 204 and one durable row each for the caught error, rejected promise and timer exception. No secret or stack posted. |
| 6 · new web app, preview and exported entry | “The new web scaffold threw, but its managed or exported entry does not recover.” Both false after the real component threw. | PASS in `round2-web-green.log`. The same entry recovers and retries in Preview and export. The ordinary first write also receives that entry. |
| 6 · linked web, AI log and stale/foreign rejection | “The linked web fallback rendered, but the app-scoped AI tool did not read exactly one incident.” (0 ≠ 1) | PASS in `round2-linked-green.log`. Retry reopened the board. One redacted incident reached the real Jini read tool for the shown app/revision without approval. The foreign control row stayed out, foreign messages and stale replay wrote nothing, and neither revision changed. |
| 6 · native runtime | No provisioned native runtime or device fixture. | HELD by owner. No native changes or Expo Web surrogate. |

## Full-width visual comparisons

Jenzi captures are 1440×950. Tovu references are 1440×900 in `/Users/la/Programming/Tovu/development/e2e/journeys/admin-visual.pins.journey.ts-snapshots/`. Jenzi keeps its own shell, theme, Tool gaps tab and local-only copy.

- [Overview](../.local-artifacts/obs-scratch/shots/jenzi-observability-overview-wide.png) vs `admin-observability-tab-overview-desktop-darwin.png` — both show the underlined top strip, aligned 44rem lede, full-width status card, accent docs link and no Overview Refresh. Jenzi’s status distinguishes local capture from provider export.
- [Providers](../.local-artifacts/obs-scratch/shots/jenzi-observability-providers-wide.png) vs `admin-observability-tab-providers-desktop-darwin.png` — both center the same dashed disconnected card in the content pane, below the selected tab. Jenzi mentions local recent errors rather than provider names.
- [Recent errors](../.local-artifacts/obs-scratch/shots/jenzi-observability-recent-errors-wide.png) vs `admin-observability-tab-recent-errors-desktop-darwin.png` — both align the intro left and Refresh right below the strip. Jenzi shows a seeded, expanded and grouped incident, while Tovu’s pin shows capture unavailable.
- [Tool gaps](../.local-artifacts/obs-scratch/shots/jenzi-observability-tool-gaps-wide.png) — no matching Tovu pin. Uses the same strip and the existing Jini audit panel, without copying Tovu’s Queries tab.
- [Page recovery](../.local-artifacts/obs-scratch/shots/jenzi-page-recovery.png) and [root recovery](../.local-artifacts/obs-scratch/shots/jenzi-root-recovery.png) — Tovu’s `docs/ai-app-template.md` §1c describes these two levels but has no matching pins. Jenzi keeps the sidebar/assistant for a page fault and shows provider-independent copy for a root fault.
- [New web Preview](../.local-artifacts/obs-scratch/shots/jenzi-new-web-preview-recovery.png) and [exported entry](../.local-artifacts/obs-scratch/shots/jenzi-exported-web-recovery.png) — follow Tovu’s §1c Retry pattern, with no matching Tovu pins. Both show the same app-owned fallback. The export works without the Jenzi workbench or its transport.
- [Linked web](../.local-artifacts/obs-scratch/shots/jenzi-linked-web-recovery.png) — no matching Tovu pin. The existing board-specific fallback and Retry follow §1c and stay inside the linked React web frame.

## Reuse and scope

- Tovu keeps bounded memory and JSONL in `apps/website/src/platform/server-logs/{log-buffer,log-file}.ts`. Jini diagnostics supplies reading, contracts and redaction, not the rotating ring/sink. Copied the pair into `features/observability/src/server`.
- Tovu binds reporter, safe HTTP errors, owner reads and telemetry in `apps/website/src/server/{runtime/composition,inbound/shared}`. Jini core, diagnostics, CMS and HTTP-kit provide IDs, receipt mapping, occurrence scope, log tools, route specs and limiter. Jenzi binds local owner provenance, app/revision scope and safe headlines, with no exporter.
- Tovu’s `apps/admin/src/{features/observability,styles.css}` binds Jini Admin’s screen and hooks and supplies the strip, pane-width behavior and link tokens. Jenzi copies those rules into the feature CSS, uses Jini’s 44rem lede, and omits the pinned hook’s optional Overview Refresh. No custom screen or audit store.
- Tovu’s `apps/admin/src/{main.tsx,lib/browser-telemetry.ts}` binds browser listeners and `docs/ai-app-template.md` §1c separates root and page recovery. Jini has the collector and listeners in Admin `dist/browser`, and `mountRecoveringRenderer` and `KitErrorBoundary` in UI `dist/{browser,react/components}`. Jenzi’s `browser-telemetry.ts` binds the local CMS transport and fixed route templates. The root mount injects the only UI reporter, and the page boundary owns caught incidents without duplicating the root callback.
- Tovu’s `docs/ai-app-template.md` §1c and Orc-BASH wire recovery at the entry and inject a transport. Jini UI `dist/react/components/KitErrorBoundary` supplies the browser fallback, not a Jenzi preview channel. `server/{starter,preview}.ts` bind it for managed and exported React. The linked web entry binds the existing neutral template port to the existing frame bridge, with page/window/revision validation and durable logging in `preview-errors.mjs`, `preview.hooks.ts` and `server/api.ts`. Existing project files and native entries are unchanged.
- E2Es extend the in-repo Playwright and deterministic Claude/MCP fixtures, following Tovu’s log routes and `release-0113-ui.journey.ts`. Jini provides ports and contracts, not Jenzi’s fault injectors, shell profiles or preview leases. The optional `start.mjs` checkout root keeps the real agent fence active with an isolated fixture root.

## Questions for Tovu

- Closed by tovu-04 — the CMS browser relay returns 204 without an ID. Browser fallback references remain cut.
- HELD — no shipped RN/Expo delivery transport or available native-runtime fixture was identified. Which approved fixture/device can run the case with writes contained in the checkout?

Round 1 results above are carried forward. Round 2 verified seven named E2Es under the shared load/lock gate, with test data in obs-scratch and ports in 5470–5479. Proof is in `round2-visual-{red,final}.log`, `round2-renderer-{red,green}.log`, `round2-web-{red,green}.log` and `round2-linked-green.log`.
The linked verification rerun corrected an assertion about the Code tab: Preview becomes hidden but remains mounted. The rerun exercised stale replay after the server acknowledged it as hidden. No git writes or protected-port use.
