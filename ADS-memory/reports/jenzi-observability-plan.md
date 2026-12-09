# Jenzi: error boundary and observability plan (2026-12-06)

The owner's request was relayed by DoItForMe: every app gets an error boundary plus vendor-neutral observability now, and PostHog later. The pattern is playbook §1c, which is private: this plan describes it in its own words and quotes nothing. The plan was written by Software Architect (Sonnet, read-only) and checked against Jini 7e278ef3f, the commit Jenzi links.

## What Jini already has at 7e278ef3f
- **`@jini-ai/core/contracts/observability`:**
  - `ObservabilityPort`: `trackRequest`, `trackDbQuery`, `trackOutboundCall`, `trackAgentRun`, `trackOperation`, `metric` and `reportError`.
  - `ProductAnalyticsPort`: `capture`, `identify` and `captureAiGeneration`.
  - `createNoopObservabilityPort` and `isNoopObservabilityPort`.
  - Gap: there is no noop product-analytics port, so Jenzi writes one.
- **Fan-out:**
  - `combineObservabilityPorts` is in `@jini-ai/diagnostics/observability`, not core. The playbook implies core.
  - `fanOutProductAnalytics` is in `@jini-ai/analytics`.
- **`@jini-ai/core/errors/*`:**
  - `createErrorReporter`, `formatIncidentCopy`, `isIncidentId` and `createErrorCatalog`.
  - `orFallback` and `bestEffort`.
  - `rejectRoute` and `mintToolErrorId`.
  - Redaction: `redactSecrets`, plus `redactText` and `maskLocalPaths` from diagnostics.
  - Gap: `runOperation` and `runWithErrorReportScope` were not found.
- **UI:**
  - `KitErrorBoundary`, `UiFailureProvider`, `useUiFailureReporter` and `recordUiIncident` come from `@jini-ai/ui`.
  - `mountRecoveringRenderer` comes from `@jini-ai/ui/browser`.
- **Provider plugins:** Sentry, OTel and PostHog (with consent) are in `provider-plugins`. Jenzi does not import them yet.

## What Jenzi has today
- `server/daemon-http.ts` already calls `createErrorReporter`, but with:
  - an inline ID generator;
  - an empty catalog;
  - a no-op `reportError`.
- `src/app/main.tsx` has no boundary and no `UiFailureProvider`.
- `server/api.ts` has some `catch` blocks that send the raw `error.message` to the client, for example around the engine failure.

**Correction from Jini (tovu-93, 2026-12-06): nothing is missing at 7e278ef3f.**
- `runOperation` comes from `@jini-ai/core/errors/reporter`.
- `runWithErrorReportScope` comes from `@jini-ai/diagnostics/observability/node`, and is Node only.
- For the noop analytics port, use `createNoopProductAnalytics({})` from `@jini-ai/analytics/product`. Do not hand-write one.
- `combineObservabilityPorts` stays in `@jini-ai/diagnostics/observability`; core will not re-export it.
- So `server/error-response.ts` should wrap `runOperation` rather than reinvent it, and the server should use `runWithErrorReportScope` per request.

## Changes (all under apps/shell)
| File | Change |
|---|---|
| `server/observability.ts` (new) | Calls `combineObservabilityPorts({ports: []})` (a noop) and adds a noop analytics port. Takes `ports` so plugins can be added later. |
| `server/error-response.ts` (new) | `incidentResponse(...)` returns `{status, body}`. A refusal gives 400 with no ID. An incident gives 500 with one `ERR-` ID, redacted text and words that say what to do. The same error seen twice keeps one ID. |
| `server/daemon-http.ts` | Mints IDs with `mintToolErrorId`, wires `observability` and redaction, and seeds the refusal catalog. |
| `server/api.ts` | Routes unexpected 500s through `incidentResponse`; `ToolInputError` and `BadRequest` stay refusals. Adds `POST /api/client-incident` (fixed code, screen and redacted short text; same-origin guarded). |
| `src/shared/failure-text.ts` (new) | Fixed user-facing failure sentences. |
| `src/app/observability.ts` (new) | The browser composition root. It builds a noop port and a browser reporter that posts to `/api/client-incident`. |
| `src/app/main.tsx` | Wraps the root, outermost, in `UiFailureProvider` and `KitErrorBoundary`. The fallback text does not depend on i18n. |
| `src/app/Shell.tsx` | Adds a second boundary around the page area only, so the nav and chat survive a page crash. Its state lives in hooks, not the .tsx. |
| `package.json` | Adds `@jini-ai/diagnostics` and `@jini-ai/analytics` as direct dependencies if they are missing. No vendor SDKs. |

## Tests first (red, then green)
- **`server/error-response.test.ts`:**
  - a refusal has no ID;
  - an incident returns one ID and plain words;
  - the same error twice keeps the first ID;
  - a secret is redacted from both the record and the body;
  - a reporter fault never throws.
- **`server/observability.test.ts`:**
  - the port is a noop by default;
  - fan-out survives a throwing provider;
  - analytics is a noop with consent off.
- **`e2e/server-error-id.test.mjs`:** a forced 500 has an `errorId` that matches the log, with no raw secret. Bad input gives 400 with no ID.
- **`e2e/error-boundary.test.mjs`:**
  - a page crash keeps the shell, shows an `ERR-` reference and a working retry;
  - a root crash shows a reload fallback, not a blank page;
  - a client incident posts a code, never the exception text.
- **`src/app/observability.test.ts`:**
  - a failing sink can't crash the fallback;
  - no `@sentry`, `@opentelemetry` or `posthog` imports appear in `src/` or `server/`.

## Later
- Sentry and OTel plugins.
- `trackRequest`, `trackDbQuery` and `trackOperation` around agent turns, design export and preview builds.
- PostHog through `fanOutProductAnalytics`, with consent denied by default and AI content captured only on opt-in. It needs a consent UI first.
- Lint rules for `catch` blocks.
- A `send_test_error` diagnostics tool.

## Defaults taken (owner can override)
1. Browser incidents go to the local server endpoint, because Jenzi is local-first.
2. The error ID is always shown with a Copy action. There is no sign-in, so there is no "signed-in only" gate.
3. The refusal catalog covers `ToolInputError`, "not the local shell" and "too many preview views". Codex drafts the sentences, and the owner reviews them in the PR.
4. Consume `combineObservabilityPorts` from `@jini-ai/diagnostics`. Ask Jini (tovu-93) whether core should re-export it, and whether `runOperation` exists after 7e278ef3f.

Order: build this after the two-tab nav merges into visible-shell (both touch `Shell.tsx`), as a Codex Cloud job on its own branch.
