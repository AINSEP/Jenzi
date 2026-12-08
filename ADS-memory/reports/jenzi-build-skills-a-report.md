# Jenzi Skills round A

Inputs: approved `plans/skills-integrations.md` through the Coordinator review and tovu-04 replies, `tovu-reuse-map.md` §a, and Jini `CAPABILITIES.md` plus installed 0.7.8 contracts. External MCP steps 5–8 are out of scope.

## RED → GREEN

| Step / named test | RED on old implementation | GREEN |
| --- | --- | --- |
| 1 · Skills Add-ons links and bookmarks | “Skills belongs between Agent plugins and Integrations” (actual: Plugins, Agent plugins, Integrations) | 1 passed |
| 2 · Skills HTTP confirmed upload, toggle, remove | “POST skills should return 201” (404) in each case | 3 passed |
| 2 · Skills HTTP unconfirmed and invalid uploads | “POST skills should return 400” (404) | 1 passed |
| 3 · Skills UI local upload | “waiting for getByRole('button', { name: 'Upload files', exact: true }) to be visible” | Passed |
| 3 · Skills UI GitHub / inspect-toggle-remove | “waiting for getByRole('tab', { name: 'Add a skill', exact: true }) to be visible” and “waiting for getByRole('listitem', { name: 'skills-round-a', exact: true }) to be visible” | 2 passed after using the stock aria-pressed button and waiting for page readiness |
| 3 · Skills UI inline layout | “Skills navigation must be a horizontal strip above the full-width install form” | Passed |
| 3 · Skills AI list/files and toggle | “UNKNOWN_TOOL: There is no tool named `skills.list`” and “…`skills.set_enabled`” | 2 passed |
| 3 · Skills AI install and removal | “The skill install must request owner approval” and “Skill removal must request owner approval” (0 cards) | 2 passed |
| 4 · Skills chat refreshes discovery and guidance | “Newly installed skill is missing from chat discovery” (false) | Passed, including same-turn revocation and real CLI resume |
| 9 · Skills parity maps the owner controls | “skills.open must have a live parity mapping” (undefined) | Passed; both landings changed only the calling browser window |

Raw evidence and full-width captures go under `ADS-memory/.local-artifacts/skills-scratch/`.
The first post-mount HTTP run reproduced a second failure (“actual: undefined” for `list().skills`): Jini 0.7.8's Node JSON adapter serialized the CMS `RouteReply` envelope. Reusing the CMS body as plain JSON gave 4/4 on the same tests.
The browser-driven AI pass timed out during fixture startup and is not counted as feature RED. The AI cases now drive the app's chat endpoint with the explicit model, then assert native MCP calls, owner-window approval events and persisted state.
The parity browser leg then reproduced “engineNames is not defined” in the composer before the reply request. Restoring the existing import in `apps/shell/src/features/chat/hooks.ts` made the same case pass (`parity-green3.log` → `parity-green4.log`).
Green logs: `nav-final.log`, `ui-green3.log`, `parity-green4.log`, and `skills-runtime-final.log` (9/9 HTTP and AI/chat). The two tool-input cases passed again in `skills-input-final.log`. The Skills package typecheck is clean (`skills-types3.log`).
The shared shell typecheck caught “Property 'observability' is missing” and “Property 'ifNoneMatch' is missing” in the Node adapter, and an `unknown` tool input. Bound shell observability and no-validator input explicitly, and reused Jenzi's record normalizer. The round A diagnostics are gone in `shell-types3.log`.

## Files and reuse

- Routes and dock: `apps/shell/src/{app/{Shell.tsx,history.hooks.ts,hooks.ts},shared/shell-pages.ts,features/settings/i18n.ts}`, `e2e/shell-nav.test.mjs`. Tovu does Add-ons navigation via `apps/admin/src/{panels.tsx,lib/addons-routes.ts}`; Jini has `admin/shell/lib/addons-routes`.
- `features/skills/src/install-adapters.ts`. Tovu does bounded ZIP and YAML binding via `apps/website/src/features/skills/install-adapters.ts`; Jini has `agentic/skills/install` filesystem and yauzl adapters.
- `features/skills/src/site-host.ts`. Tovu does site ports via `apps/website/src/features/skills/site-host.ts` and guarded egress via `server/runtime/composition/outbound-http.ts`; Jini has `agentic/skills/site/layout`, `agent-plugins/lifecycle` and `platform/http/guarded`.
- `features/skills/src/{index,scope}.ts` and `apps/shell/server/composition/slices/skills.ts`. Tovu does installer and admin mounts via `apps/website/src/server/runtime/composition/modules/skills.ts`; Jini has `agentic/skills/site/install-service`, `plugins/host/node`, `cms/admin-http/routes/skills/*`, and `http-kit/node-bridge`, but no Jenzi profile/owner adapter.
- `features/skills/src/react/{index.tsx,hooks.ts,skills-host.css}`, `apps/shell/src/composition/slices/{skills,plugin-kit}.tsx`, and `src/shared/api.ts`. Tovu does the screen, query and confirmation binding via `apps/admin/src/features/skills/`, kit via `integrations/jini-kits.ts`, and styling via `styles.css`; Jini has `admin/screens/skills/*`, `agentic/react/skills/*`, and its own admin HTTP transport.
- Parity: `server/{project-tools.ts,tool-parity.ts,agent-guidance.ts}`, `server/guides/how-jenzi-works/skills/how-jenzi-works/references/{lobby,app-chat}.json`, `e2e/tool-parity.test.mjs`. Tovu does tool contribution via `apps/website/src/server/runtime/composition/tool-catalog-manifest.ts`; Jini has the skill contributor and tool contracts.
- `features/skills/src/tools.ts`. Tovu does GitHub install via `apps/website/src/server/runtime/composition/tool-catalog-manifest.ts`; Jini has `agentic/skills/site/install-tool` and the installed Skills service, but no Jenzi owner-approved management dispatch.
- `apps/shell/server/{composition/installed-extension-tools.ts,agent.ts,api.ts,start.mjs}`. Tovu does live registration forwarding via `apps/website/src/assistant/installed-extension-tools.ts` and refresh-before-catalog via `assistant/byok-tool-surface.ts`; Jini has `agentic/skills/site/tool-registrations` and `daemon/host` prepared views.
- `apps/shell/e2e/{skills.test.mjs,action-fixture.mjs,fixtures/claude.mjs}`. Tovu does composed HTTP and visual pins via `apps/website/src/server/inbound/admin-http/routes/skills/__tests__/integration/skills-install-http.integration.test.ts` and `development/e2e/journeys/admin-visual.pins.journey.ts`; Jini has Skills, daemon and SSE contracts but no Jenzi fixture assertions.
- `features/skills/{package.json,tsconfig.json}`, `apps/shell/package.json`, and `pnpm-lock.yaml` follow Jenzi's existing feature package pattern with published Jini 0.7.8 pins. `pnpm` wrote the manifest and lock entries without relinking the shared checkout.

## Questions for Tovu

- Is a supported Node mount for CMS `RouteReply`/header opt-ins published for the next Jini release? Tovu's 0.7.8 Express adapter supports them. Jenzi's Skills list currently sends uncached JSON, without the optional ETag/304 behavior.
- Is there a desktop visual pin for the Skills removal dialog? I found the install dialog pin and Tovu's shared component, but no like-for-like removal capture.

## Desktop visual comparison

All five captures are 1440px wide in `skills-scratch/shots/`.

| Jenzi capture | Tovu match and comparison |
| --- | --- |
| `skills-installed.png` | `admin-skills-desktop-darwin.png`; same horizontal strip, provenance, enable switch and inspect/remove controls. Jenzi retains its sidebar, palette and type. |
| `skills-add.png` | `admin-skills-add-desktop-darwin.png`; same full-width GitHub field, adjacent action and separate file/folder buttons. Jenzi omits the optional `/sk` picker hint. |
| `skills-install-confirm.png` | `skills-install-confirm-desktop-darwin.png`; same centered approval, warning and focused Cancel. Jenzi uses its theme for the overlay and action. |
| `skills-files.png` | Tovu `skills-ui/files-viewer.jpg`; same left file tree, selected `SKILL.md`, numbered read-only source and wrap control. Jenzi does not expose the install record. |
| `skills-remove-confirm.png` | Reviewed against the same Jini `SkillRemoveConfirmDialog` Tovu mounts. Same centered confirmation with a destructive action. No independent Tovu removal pin available. |

## Outstanding

- External MCP steps 5–8 were not started. Integrations stays marked Soon.
- The full shell typecheck remains red on unrelated shared-tree diagnostics, including AI Providers schema types, observability `readHeaders`, missing App Backend dependencies, and terminal/voice React types. See `shell-types3.log`.
- The local runtime reruns used `skills-scratch/peer-app-backend-resolution.mjs` to fill the concurrent App Backend job's missing `@jini-ai/db` link with the shell's installed 0.7.8 package. The fixture still ran the real App Backend and Skills code. No App Backend files were changed.
