# Jenzi build map (2026-12-07, owner asked for the full list)

Lanes:
- Codex **local** = plans and the one-at-a-time local test runs.
- Codex **Cloud** = parallel builds. Each build runs on its own branch from a clean base and runs its own tests in the cloud, so it adds no load to this Mac.
- Claude = approves plans, cuts over-engineering and merges.

Plans that already exist are under `ADS-memory/.local-artifacts/codex-jobs/jenzi-plan-*-report.md`.

## Running now
| # | Item | Source to reuse | State |
|---|---|---|---|
| 1 | Plugins (HTML/JS) + Agent plugins + link + padlock | Jini admin screens/plugins, agent-plugins, admin-surfaces; Tovu model | Codex local BUILD |

## Wave 1: start now (Cloud, in parallel)
| # | Item | Reuse from | Plan |
|---|---|---|---|
| 2 | Shell fixes: remove the "Agent chat" sidebar row; fix the sidebar app name truncating ("Chore B…"); fix the grey behind the white main area; fix the dock-parity flake | — | small, no plan needed |
| 3 | Error boundary + observability (Sentry/OTel ports, local incident log) | Tovu observability, Jini diagnostics | jenzi-observability-plan.md (done) |
| 4 | The agent reads live Preview errors and fixes its own app (self-fixing errors) | Jini diagnostics; gaps-design plan A4 | jenzi-plan-gaps-design (approved) |
| 5 | npm packages in previews (shadcn, MUI…), not only React | Jini vibecoding/sandbox | jenzi-plan-vibe §1 |
| 6 | Undo / versions for apps | Tovu recovery + trash, Jini artifacts | jenzi-plan-vibe |
| 7 | Skills page + Integrations/MCP page (finishing Add-ons) | Jini admin screens, @jini-ai/mcp, integrations, oauth; Tovu skills/integrations | jenzi-plan-addons §3–4 |

## Wave 2: plan now (local Codex, read-only), build next
| # | Item | Reuse from |
|---|---|---|
| 8 | Download / export an app, push to GitHub | Tovu source-control, import-export; Jini devops |
| 9 | Deploy / publish an app (Stage 6) | Tovu deployment + publish; Jini devops, infra |
| 10 | App backend: data + logins for apps Jenzi builds | Jini db, user-management, oauth; Tovu auth, database, storage |
| 11 | Every built app gets its own admin | jenzi-plan-app-admin (done) |
| 12 | AI model/provider settings, voice input | Tovu providers, voice-input |
| 13 | Make the Terminal real | Jini sandbox/daemon |
| 14 | Linked web + Expo app (one app, two screens) | jenzi-plan-vibe §0 |
| 15 | Design Studio (DIFM approach) + image-to-screen | Jini canvas sketch-editor; DIFM |

## Wave 3: later
- CMS inside built apps (jenzi-plan-cms).
- N apps that survive a restart (Stage 5b).
- Vue/Angular templates.
- App-to-app MCP federation.
- Memory chip in Settings.
- Agent-plugins `read_skill` so installed skills reach the in-app AI.
- Restructure the remaining shell features into `features/*` packages (jenzi-plan-feature-packages).
- Make Jenzi all pnpm.
- AI eval/E2E gap audit.
- A live chat tool-gap pass with real models.

## Owner decisions still open
- Say "commit" for the nav, settings and Jini 0.7.8 work.
- Phone preview: iPhone or Android.
- npm publish and Jini pushes.
- Default starter design.

---
## CORRECTION (jenzi-66, 2026-12-07, after the Codex audit `plans/audit-old-plans.md`)
- Items 4–6 (Preview errors to the agent, npm packages, undo) were ALREADY BUILT in the gaps-design round. This map was wrong to list them as new.
- The real remaining order, from the audit, with the Tovu-first plans in `plans/`:
  1. incidents/observability (`plans/observability.md`);
  2. app identity seam;
  3. durable per-app backend (`plans/app-backend.md`, approved with cuts);
  4. local React CMS;
  5. ZIP/GitHub/publish (`plans/ship.md`);
  6. staging and recovery;
  7. preview/native proof;
  8. revision browser;
  9. Skills (`plans/skills-integrations.md` round A);
  10. MCP (round B/C);
  11. editable Design;
  12. feature-package extraction.
- Also approved: AI providers, voice and Terminal (`plans/providers-voice-terminal.md`).
- Tovu paths for all of these: `tovu-reuse-map.md`.
