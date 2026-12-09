# Jenzi polish round 2

Verification uses only the named cases below, serially behind the shared load/lock gate on ports 5530–5539. No Git writes, live vendor calls, or edits outside Jenzi.

## RED → GREEN

| Item | Named E2E and evidence |
| --- | --- |
| 1. BYOK model | `BYOK starts with the provider’s first model` reproduced “BYOK should select the first discovered model instead of Custom…” (actual `Custom…`, expected `fixture-hosted-first`). **Open.** The reproducer is marked TODO. No production change. |
| 2. Integrations | `Integrations Tools sits inside the server row card` reproduced “Tools and the server controls should share a single bordered card” → PASS. Tools and Remove share one card, and Tools still opens the picker. |
| 3. Records styling | `Records renders a styled title link and status badge` reproduced “Records should display a themed title link and a padded status badge” (underline, browser blue, zero badge padding) → PASS. |
| 4. Records refresh | `Records refreshes in place after an agent creates a draft` reproduced “Visible Records is stale after a successful agent write” → PASS. The new title appeared while the dock and list stayed open. |
| 5. Design Taste | `Design Taste hot-registers and revokes without a restart` reproduced “The assistant still cannot discover Design Taste after enabling it without a restart” → PASS. The next turn found and called the tool, and after disable it disappeared and could not execute. |
| 6. Probe face | `normal startup never seeds the Probe face fixture` passed before and after. The manifest lives under `apps/shell/e2e/fixtures/agent-plugins/linked/` and only the E2Es explicitly install it into disposable profiles. The production seed uses pinned bundles and never imports or discovers this folder. No red or production change. |

## Files changed and reuse

- `features/integrations/src/react/external-mcp-tool-picker.css` — Tovu uses a shared row border in `apps/admin/src/styles/external-mcp-tool-picker.css` at narrow pane widths. Applied that treatment at desktop width with both actions on one line. Jini MCP 0.7.8 provides the row and Tools action, and UI's `SourceConfigItemCard` has no actions slot. The cited desktop JPG actually shows separate borders.
- `apps/shell/src/features/app-admin/{records.tsx,records.css}` — Tovu binds Jini CollectionEntries in `apps/admin/src/features/collections/CollectionEntriesScreen.tsx` and styles links/status in `apps/admin/src/styles.css`. Jenzi keeps its Jini Admin table and UI Kit Badge, binding those styles to its scoped records markup.
- `apps/shell/src/features/{app-admin/records.tsx,chat/hooks.ts}` — Tovu publishes from `apps/admin/src/components/AssistantDock/AssistantDock.tsx`; Jini Admin supplies the content-refresh bus and subscriber, and Jini UI supplies `useInvalidate` as in MCP round B. Only the current app's Records resource is announced and invalidated for that turn.
- `apps/shell/server/{agent.ts,api.ts,composition/installed-extension-tools.ts}` — Tovu replaces plugin registrations by scope in `apps/website/src/assistant/installed-extension-tools.ts`. Jini Core supplies that scope, Agentic supplies the same coalesced refresher used by Skills, and Agent Plugins supplies the pinned activation and per-call gate. No separate registry.
- The named cases live in existing `apps/shell/e2e/{ai-providers,integrations,app-backend,agent-plugins}.test.mjs` using the isolated shell fixture. The 1440×950 before and after captures are in `ADS-memory/.local-artifacts/polish2-scratch/shots/`. Logs are one directory up. For Design Taste the valid baseline is `repro-taste.log` and `design-taste-repro.png`. BYOK still reproduces as TODO in `after-byok.log`.
- Code navigation started with the Jenzi graph. It predates these shell slices, so current source and the published 0.7.8 dist verified the relevant paths.

## Questions for Tovu

- Which first-open BYOK binding should Jenzi copy? `apps/admin/src/features/providers/Providers.tsx` has no BYOK default and `development/e2e/journeys/byok.pins.journey.ts` documents blank-on-cold-start. Jini UI only seeds `preferredModels[0]` on a preset switch, and shipped Anthropic/OpenAI presets in `integrations/dist/media-providers/ui-defaults.js` deliberately have empty lists. Should the first **live** result be selected after a key is saved, and which published path already does that without replacing an explicit model?
