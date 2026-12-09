# Jenzi polish round 3

Both fixes verified in the local browser. Only the three named E2Es ran, serially under the shared load gate and lock, on ports 5540–5549. No Git writes or live vendor calls.

## RED → GREEN

- **BYOK starts with the provider’s first model.** RED “BYOK should select the first discovered model instead of Custom…” (actual “Custom…”, expected “fixture-hosted-first”). GREEN the same test selected the first live ID after Save key and checked for a neutral “Pick a model” hint and neutral border while discovery was pending. The existing missing-model submission guard is unchanged.
- **BYOK never overwrites an owner-picked model when discovery completes.** PASS before and after. The owner entered the second ID while the request was pending, and that ID remained selected when the picker loaded.
- **Integrations clears diagnostics and restart notice when a server is switched off.** RED “Disabling the server must clear its diagnostics and restart notice without a restart” (stale report and visible row, with “This server is switched off, but the assistant is still running it. Restart the assistant to unload it.”). GREEN the same test saw no report, row, or notice without restarting.

## Files changed and reuse

- `features/ai-providers/src/react/{hooks.ts,SettingsExecution.tsx,settings-footer.css}` — Tovu wires the credential controller via `apps/admin/src/features/settings/SettingsUi.tsx` and uses deferred field feedback in `apps/admin/src/features/ai-assistant/AiAssistant.tsx`. Jini UI 0.7.8 supplies the picker, discovery port, footer slot and `presetCredentials`, but no live default or deferred feedback prop on `ExecutionTab` (checked its published JS and declarations). Jenzi fills only a still-empty model via the existing Settings change path and scopes the neutral styling to that field.
- `features/integrations/src/federation.ts` — Tovu projects `federation.reports()` via `apps/website/src/assistant/byok-tool-surface.ts`. Jini MCP 0.7.8 supplies the same reader and roster repository, but no stale-row removal (checked `dist/federation/{runtime,frozen-grants}.js`). Jenzi filters reports against current enabled rows at read time.
- `apps/shell/e2e/{ai-providers,integrations}.test.mjs` — reused the existing isolated browser fixtures. The older explicit-picker test fixture now offers a different first model so its existing pick still changes the model. That older test was not run.
- `ADS-memory/reports/jenzi-polish-3-report.md` — evidence and handoff.

## Evidence and open items

- [BYOK red log](../.local-artifacts/polish3-scratch/before-byok.log), [Integrations red log](../.local-artifacts/polish3-scratch/before-integrations.log), [green log](../.local-artifacts/polish3-scratch/after.log) (3 passed).
- Full-width 1440×950 captures in [shots](../.local-artifacts/polish3-scratch/shots/) for pending BYOK, loaded BYOK and the disabled integration.
- Jini bug `0854905ea2` remains upstream. Remove the projection filter when it is fixed. The **Soon** badge remains for the Coordinator. No questions for Tovu.
