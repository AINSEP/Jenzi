# Jenzi V1 — error boundaries and observability

Local-first. The shell and new React/Expo builds recover from render failures. An owner and Jenzi's in-app AI can inspect the same redacted incident log. Export is off. This supersedes `ADS-memory/reports/jenzi-observability-plan.md` without changing it.

## What exists

Path keys below are relative to the named repo.
Tovu `A` = `apps/admin/src`, `W` = `apps/website/src`, `C` = `W/server/runtime/composition`. Jenzi `S` = `apps/shell`, `F` = `features/observability`, `L` = `examples/linked-task-list`. Jini `D` = `@jini-ai/diagnostics`.

- **Tovu UI and hooks** — `A/features/observability/{index.ts,api/observability-api.ts,hooks/observability-wiring.hooks.ts}` bind Jini's whole screen via injected `useWired*` hooks, the host API, locale, clipboard, URL tabs and theme.
  `A/{panel-pages.ts,panels.tsx,styles.css}` supply lazy mounting and chrome. `A/{main.tsx,App.tsx,lib/browser-telemetry.ts}` bind Jini's browser collector, root/window callbacks and route templates to the authenticated relay.
  The recoverable two-level boundary is documented in `docs/ai-app-template.md` §1c, not mounted in the admin entry we inspected.
- **Tovu server and storage** — `C/{deps.ts,error-reporter.ts,provider-plugins.ts,observability-export.ts,http-app/mount-admin-system.ts,modules/system-telemetry.ts,tool-catalog-manifest.ts}` bind the reporter, provider fan-out, gated status/log/browser routes and AI tools.
  `W/server/inbound/shared/{admin-failure,observability-middleware}.ts` distinguish refusals and scope one report per occurrence. `W/platform/server-logs/{index,log-buffer,log-file}.ts` redact on write, cap memory, rotate private JSONL and read its tail after restart.
  `W/{index.ts,cli/commands/serve.ts}` attach it at boot, and `W/features/server-logs/process-source.ts` exposes the same source to API and AI.
- **Tovu analytics is separate** — `A/features/analytics/api/analytics-api.ts`, `A/integrations/jini-admin/{analytics-page.ts,analytics-module.hooks.ts}` bind Jini's recent visitor hits screen. `W/server/inbound/admin-http/routes/analytics/recent-hits.ts`, `C/{site-deps/route-deps-site-providers.ts,http-app/visitor-submit.ts}` and `W/platform/db/repos/analytics-sink.ts` read/write the same workspace-scoped SQLite sink.
  `C/{provider-plugins,telemetry-consent,browser-analytics}.ts` separately fan out consent-gated product events. Mirror that separation and port wiring, not the hits table or screen.
- **Tovu test evidence** — `A/features/observability/__tests__/{Observability.unit.test.tsx,use-recent-server-errors.hooks.unit.test.ts}`, `A/features/analytics/__tests__/use-analytics.hooks.unit.test.ts`, `W/server/__tests__/routes/{observability-status-route,server-logs-route,analytics-recent-hits}.test.ts`, `W/platform/server-logs/__tests__/unit/{log-buffer,log-file}.unit.test.ts` and `development/e2e/journeys/release-0113-ui.journey.ts` cover host bindings, auth, actual reads, redaction, rotation and operator actions.
- **Jini 0.7.8 verified locally** — `S/node_modules/@jini-ai` has core `contracts/observability`, `errors/reporter` (`createErrorReporter`, `runOperation`), `errors/error-id`, log contracts, the admin browser collector, Observability and Analytics screens, and CMS route specs.
  UI exports `KitErrorBoundary`, `UiFailureProvider` and `browser/mountRecoveringRenderer`. Jenzi's `node_modules/.pnpm` has diagnostics 0.7.8 (`observability` fan-out/tracker/export gate, `observability/node` occurrence scope, `console-tee`, `redaction/secrets-only`, `server-logs/*` reader and tool).
  Make diagnostics direct wherever imported.
- **Jini analytics/providers version caveat** — checked `/Users/la/Programming/Jini/CAPABILITIES.md` and `packages/{analytics,provider-plugins}/{package.json,dist}` there, plus Tovu's installed packages. `analytics/product` provides `createNoopProductAnalytics`, `fanOutProductAnalytics` and `withProductAnalyticsGuards`. Sentry, OpenTelemetry and PostHog are provider plugins.
  Those two packages are absent from Jenzi's local 0.7.8 store. The Jini checkout is 0.7.5 and Tovu's installed copies are 0.7.3-next.3. Verify a compatible published export before adding either dependency. No handwritten analytics noop and no analytics calls needed for V1.
- **Jenzi already has** — `S/server/daemon-http.ts` has a Jini reporter (inline ID, noop exporter, stale Jini version label). `S/server/api.ts` reports some faults but leaks unexpected tool/engine messages. `S/src/app/{main,Shell}.tsx` use the Jini shell and Tovu-derived CSS but have no recovery boundary.
  Copy the feature/public-entry/host-binding layout of `features/{plugins,agent-plugins}` and `S/server/composition/`.
- **Jenzi builds already have** — `S/src/shared/preview-errors.mjs`, `S/src/features/workspace/preview.hooks.ts` and `S/server/api.ts` collect capped, redacted React/linked-web errors under a frame, view lease and revision. `workspace.preview_status` already exposes those observations.
  `L/packages/core/app/{ErrorBoundary.tsx,dependencies.ts}` already give both linked targets a recovery view and an injectable telemetry seam that defaults to noop. Standalone starters in `S/server/starter.ts` lack that boundary.
  Expo phone staging in `S/server/{expo-phone,expo-phone-lan}.ts` has a revocable LAN session, not an incident transport.

## Build order and tests first

Write each named E2E/AI-task case before the corresponding change.
For each bug, run only that case on current code, quote its intended failure, fix, rerun the same case and quote the pass in the implementation report. Without both results the bug stays open.
AI assertions are on tool calls, approval outcome and final state, never on phrasing.
Run serially, never whole suites, and never exceed three test-running agents machine-wide. No tests ran for this plan.

1. **M — One local incident sink and neutral ports.** Add `F/src/server/{log-buffer,log-file}.ts` by copying Tovu's files at `W/platform/server-logs/`. Bind them in `S/server/composition/observability.ts` like Tovu `W/platform/server-logs/index.ts` and `C/{deps,provider-plugins,observability-export}.ts`.
   Attach under the existing private `dataDir` at API boot. Bind the reporter's sanitized logger, not a transcript or arbitrary stdout. Keep Tovu's 2,000-entry/2 MB ring, 8,000-character lines and one ~5 MB `0600` JSONL file plus its rotated sibling.
   Local capture is independent of Jini's noop/empty exporter fan-out. Preserve incident/release metadata and real trace IDs when present. Never persist/export raw paths, payloads, tokens or stacks. Log I/O and export failures cannot replace the original failure.
   - Red first — `S/e2e/observability.test.mjs` cases `incident survives restart and rotation` and `sink failure does not break the caller`. Check redacted bytes and no outbound request in the first, and a faulting file/export sink in the second. Tovu test mirror `W/platform/server-logs/__tests__/unit/log-file.unit.test.ts` and `C/__tests__/deps-observability-wiring.integration.test.ts`.
2. **M — Normalize shell server failures.** Replace the singleton binding in `S/server/daemon-http.ts` with the same host reporter wired into `S/server/api.ts`. Keep bridge and shell on one incident path. Mirror `C/error-reporter.ts` and `W/server/inbound/shared/{admin-failure,observability-middleware}.ts`.
   Use Jini `mintToolErrorId`, real build versions, `runWithErrorReportScope` at ingress and reporter/`runOperation` at the actual failing boundary. Keep typed input/plugin refusals, cancellation and known timeout semantics.
   Replace unexpected tool and chat/stream engine text with fixed recovery copy and the same `ERR-…` reference in the reply and log. Let `S/src/shared/api.ts` retain the reference, not arbitrary error details.
   - Red first — `observability.test.mjs` cases `unexpected tool failure is one safe 500`, `unexpected engine failure is one safe chat incident` and `known refusal has no incident`. Inject at the tool/engine seam and assert the current leakage or missing reference, then compare durable log and wire/SSE result. Mirror `W/server/inbound/admin-http/http/__tests__/unexpected-route-errors.test.ts` and `W/server/inbound/shared/__tests__/observability-error-report.test.ts`.
3. **M — Same read for admin and AI.** Add `S/server/composition/observability-routes.ts` to bind the CMS `GET /api/admin/v1/workspaces/:workspaceId/system/{observability-status,server-logs}` specs with Jini HTTP-kit route ports over Jenzi's local-only policy, as `C/http-app/mount-admin-system.ts` does. Check host, browser origin/provenance and workspace before reading.
   Bind Jini `buildServerLogsRegistrations` (or its contributor) to the same source/filter in `S/server/{project-tools,agent,tool-parity}.ts`, mirroring `W/features/server-logs/process-source.ts` and `C/tool-catalog-manifest.ts`.
   Stamp app and revision labels from validated host state, then scope the source before Jini's filter runs. The owner UI and lobby can inspect the install. App turns see only their active app's projection. No path or app ID chosen by the model.
   Preserve capture-unavailable as distinct from empty and expose no write tool. Bind `observability.status` as a read tool over the same neutral status (never credentials). Update `S/server/guides/how-jenzi-works/skills/how-jenzi-works/SKILL.md` and its `references/preview.json`.
   - Red first — `observability.test.mjs` cases `system logs reject non-owner and wrong workspace` and `system logs reject invalid filters`. In `S/e2e/observability-agent.test.mjs` case `agent finds the reference without approval or cross-app disclosure`, assert exact `system_read_server_logs` call, scoped returned rows and no mutations. Mirrors `W/server/__tests__/routes/{server-logs-route,observability-status-route}.test.ts` and `W/assistant/__tests__/server-logs-search-discoverability.test.ts`.
4. **M — Mount Tovu's Observability screen.** Bind `F/src/react/{index.tsx,hooks.ts}` and `F/src/index.ts`. Lazy-load from `S/src/features/observability/index.tsx` via `S/src/app/Shell.tsx`. Wire `S/src/shared/shell-pages.ts`, app nav/hooks and `shell.open_page`.
   Copy `A/features/observability/{index.ts,api/observability-api.ts,hooks/observability-wiring.hooks.ts}`, `A/{panels.tsx,panel-pages.ts,styles.css}` and the analytics `useWired` example. Reuse Jini client, hooks, grouping, refresh and copy. Use Jini styles plus Tovu's layout classes.
   Bind required Tool gaps to the existing daemon `tool_gaps_list` store/reader (no new audit store). Hide Queries through Jini's unsupported-host gate, keep Providers unconnected, and leave test-send unavailable. Make the distinction between local logging and no export clear.
   Map navigation to `shell.open_page`, refresh/read/copy data to the same status/log/gaps tools. The clipboard gesture itself remains local.
   - Red first — `observability.test.mjs` cases `owner opens the local-only overview` and `recent errors loads on selection, groups, expands, copies and refreshes`. Also cover `observability-agent.test.mjs` case `agent opens Observability in the calling window`. Mirror `development/e2e/journeys/release-0113-ui.journey.ts` and `A/features/observability/__tests__/Observability.unit.test.tsx`.
5. **M — Recover the shell and relay renderer faults.** In `S/src/app/{main,Shell}.tsx` use `mountRecoveringRenderer` for shell/popout root, `KitErrorBoundary` for page content and one injected `UiFailureProvider` reporter. Use fixed, actionable fallback words even before locale/theme initialization, and keep nav/chat mounted on page retry.
   Add `S/src/features/observability/browser-telemetry.ts` on Tovu `A/lib/browser-telemetry.ts` and `A/main.tsx`. Bind Jini window listeners and let the mount helper own React events.
   Relay only bounded safe fields through the existing local-origin policy and published CMS `POST /api/admin/v1/telemetry` spec, mirroring the principal gate and budget in `C/modules/system-telemetry.ts`. The host tracker writes to step 1, drops pageviews and exports nothing.
   Show a browser reference only if it is the one the local sink can look up (see question below). Never invent a receipt from the stock 204 route. Parity uses the existing reopen action for page recovery. Root reload is a renderer gesture.
   - Red first — `observability.test.mjs` cases `page crash leaves nav and chat usable and Retry works`, `root crash has a provider-independent fallback`, `renderer fault is captured once` (caught and unhandled variants), and `browser relay rejects foreign origin`. Mirror `docs/ai-app-template.md` §1c and `A/lib/__tests__/browser-telemetry.unit.test.tsx`.
6. **L — Reuse recovery in generated web and Expo.** In `S/server/{starter,projects,preview,expo-preview,expo-phone,linked}.ts` and `L/{apps/web/src/main.tsx,apps/web/src/App.tsx,apps/mobile/index.js,apps/mobile/src/App.tsx,packages/core/app/dependencies.ts}`, keep the linked template's existing portable recovery and telemetry injection.
   Reuse that native-safe boundary scaffold for new standalone Expo and use the published Jini boundary for new web where the pinned build can resolve it. For standalone React, wire the scaffold entry backing `index.html` and the offline starter, and resolve the same pinned entry in the preview compiler. For standalone Expo, wrap registration in the scaffold `index.js` used by both export and phone staging. Do not rely on injected preview HTML alone.
   Follow Tovu `docs/ai-app-template.md` §1c and Orc-BASH plus `A/{main.tsx,lib/browser-telemetry.ts}`. Map the linked starter's existing injected error/operation seam to the same Jini contract shapes without importing Node or DOM runtime in Metro. Use shared logic with platform-native views. No provider SDK or hard-coded Jenzi URL in exports. Preserve existing project sources and last-good revisions.
   Extend the existing validated browser preview bridge in `S/src/{shared/preview-errors.mjs,features/workspace/preview.hooks.ts}` and `S/server/api.ts` to log a recovered render failure once per accepted occurrence, without also storing the corresponding global error. Reuse the preview tool and refresh action.
   Native on-device delivery to Jenzi is held pending a verified binding (below). Expo recovery and neutral port work without it.
   - Red first — `S/e2e/observability-generated.test.mjs` cases `new web app recovers in preview and exported entry`, `standalone Expo and linked native entry recover and call an injected port`, and `linked web crash reaches the AI log and stale or foreign frame does not`. Exercise a native runtime for the native case, not only Expo Web. For the durable lookup, assert app scope, revision, no secret and one tool result. Mirror Tovu `A/lib/__tests__/browser-telemetry.unit.test.tsx` and `development/e2e/journeys/release-0113-ui.journey.ts`. Extend Jenzi's `S/e2e/{preview-status,linked-preview-browser,expo-phone}.test.mjs` harness patterns.

## Own code — host glue only

Below, Jini search paths refer to published manifest exports and local `dist` declarations, not private imports. Each build step also names the existing Jenzi files to extend and the new E2E fixtures and cases.

- `F/src/server/log-buffer.ts`, `F/src/server/log-file.ts` — Tovu stores redacted bounded lines via `W/platform/server-logs/{log-buffer,log-file}.ts`. Jini has the log contract, redactor, console tee and reader but no exported rotating sink/ring — searched `D/package.json`, `D/dist/{server-logs,console-tee.d.ts}` and core `dist/contracts/site/platform-server-logs.d.ts`. Copy unchanged where possible. Do not reimplement.
- `S/server/composition/observability.ts` and reporter bindings — Tovu composes via `C/{error-reporter,deps,provider-plugins}.ts` and `W/platform/server-logs/index.ts`. Jini has reporter, occurrence scope, noops/fan-out and redaction, not Jenzi's paths, occurrence metadata or refusal mapping — searched core `dist/{errors,contracts/observability.d.ts}` and `D/dist/{observability,core/secrets-only.d.ts,local-text.d.ts}`.
- `S/server/composition/observability-routes.ts` and tool/parity bindings — Tovu mounts and contributes via `C/{http-app/mount-admin-system.ts,modules/system-telemetry.ts,tool-catalog-manifest.ts}` and `W/features/server-logs/process-source.ts`. Jini has route specs and log tool, not Jenzi's loopback/run policy or status tool — searched CMS `dist/admin-http/routes/system`, `D/dist/{server-logs,observability/tool-registrations.d.ts}` and daemon `dist/host/tool-gaps.d.ts`.
- `F/src/{index.ts,react/index.tsx,react/hooks.ts}`, `S/src/features/observability/index.tsx` and package manifests — Tovu binds screens via `A/features/observability/{index.ts,api/observability-api.ts,hooks/observability-wiring.hooks.ts}` and `A/integrations/jini-admin/analytics-module.hooks.ts`. Jini has the view/client/hooks but no Jenzi locale/router/store bindings — searched admin `dist/screens/{observability,analytics}`, UI `dist/react` and `features/{plugins,agent-plugins}` for workspace structure.
- `S/src/features/observability/browser-telemetry.ts` and boundary mounts — Tovu collects via `A/{main.tsx,lib/browser-telemetry.ts}` and recovers per `docs/ai-app-template.md` §1c. Jini has collector, boundary and renderer recovery but no Jenzi owner/local transport — searched admin `dist/browser`, UI `dist/{browser,react/components/KitErrorBoundary.d.ts}` and CMS `dist/admin-http/routes/system/browser-telemetry.d.ts`.
- Standalone starter entry/fallback glue in `S/server/starter.ts`, reuse of linked template entries and managed-preview bindings — Tovu separates platform views and ports in `docs/ai-app-template.md` Orc-BASH and relays browser faults via `A/lib/browser-telemetry.ts`. Jini has a DOM boundary but no exported native variant or Jenzi scaffold bridge — searched `@jini-ai/{ui,ui-kit,vibecoding}/dist`, `L/packages/core/app` and `S/server/{expo-preview,expo-phone,expo-phone-lan}.ts`. Copy the existing linked native boundary and keep fallback actions in hooks. No new boundary class or parallel event protocol.
- New `S/e2e/observability*.test.mjs` only — Tovu exercises UI/logs/auth via the test files named above. Jini has injectable ports, not Jenzi app/agent/Expo fixtures — searched admin `dist/screens/observability`, `D/dist/server-logs` and the Jenzi E2E harnesses in step 6. Keep tests in the named cases rather than creating a second test runner.

## Out of scope

Live Sentry/OTel exporters and plugin settings, diagnostic sends, DB/outbound/agent-run tracing, Queries devtools, visitor-hit ingestion/SQLite and Analytics page, PostHog/pageviews/consent UI/AI-content export, historical project rewrites, public/deployed app collectors and native OS crash recovery.
Later bind published provider plugins like `C/provider-plugins.ts` and `development/docs/deployment/observability.md`. PostHog uses `analytics/product` consent guards, denied by default.

## Questions for Tovu

- Which shipped route/adapter, if any, keeps a `KitErrorBoundary` browser reference equal to the persisted server incident ID? `A/lib/browser-telemetry.ts` and `C/modules/system-telemetry.ts` use the CMS 204 relay, with no ID on its wire. Please send the exact file before extending that wire.
- Is there a shipped React Native/Expo adapter that sends a sanitized, app-scoped incident from an explicitly started phone preview without exposing a shell endpoint or the LAN token? Please send the exact entry, transport and test paths. No phone ingest endpoint is assumed.

## Owner decisions

None needed to start. Defaults are local-only capture with bounded retention, no vendor/network export, no retrofit of existing projects and no new LAN endpoint.
Detached exported apps recover with their injected port/noop.
Until a verified native delivery binding exists, do not claim the Jenzi AI saw an on-device crash. A browser recovery remains usable if local logging is unavailable. Handoff to the implementer in the numbered order, with receipt correlation and native transport as the open reuse checks.

---
## Coordinator review (jenzi-66, 2026-12-07): APPROVED WITH CUTS
- **BUILD:**
  - steps 1–5 (shell incidents, Observability screen, recovering shell);
  - step 6 for web apps and new Expo apps (boundary in the scaffold).
- **CUT from this round:**
  - step 6's native on-device delivery (held, as the plan says);
  - receipt-ID correlation, until tovu-04 answers Q1. Show no browser reference until then.
- This plan is the FIRST build in the queue, per the audit order. It replaces the older ADS-memory/reports/jenzi-observability-plan.md.
- **tovu-04 answers (2026-12-07):**
  - **Q1:** no shipped relay returns the server incident ID. The CMS /telemetry relay returns 204. Jini DefaultRecoveryBoundary (admin/src/core/react/bind-react.ts) shows a reference only from the injected reporter, via tryRecordFailureReference. Jenzi shows NO browser reference. Matching IDs = a Jini ask (a relay that returns the minted ID), not Jenzi code.
  - **Q2:** no RN/Expo incident adapter. Native delivery stays HELD.
