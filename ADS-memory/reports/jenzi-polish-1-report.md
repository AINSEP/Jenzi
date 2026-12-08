# Jenzi polish round 1

The crash fallback uses the shell’s existing primary-button styles. The root keeps the provider-independent boundary and shares the page’s padding, with static token fallbacks. BYOK puts Save key and Disconnect in Tovu’s existing action row.

| Named Playwright check | RED on unchanged implementation | GREEN |
| --- | --- | --- |
| Page crash leaves nav and chat usable and Retry works | “Page Try again is a browser-default button (padding 1px, radius 0px).” | PASS. Styled Retry reopens Settings and preserves the assistant draft. |
| Root crash has a provider-independent fallback | “Root Try again is a browser-default button (padding 1px, radius 0px).” | PASS. Styled Retry remounts the app. The mount marker stays unset on the fallback. |
| BYOK Save key and Disconnect share an action row | “BYOK action tops are 62.00px apart (maximum 2px).” | PASS. Tops are within 2px with the original Save button styling. |

## Reuse

- Recovery CSS uses Tovu’s `apps/admin/src/styles.css` primary action and page insets. Tovu’s `docs/ai-app-template.md` uses Jini’s `@jini-ai/ui` `KitErrorBoundary` and `mountRecoveringRenderer`. The installed `@jini-ai/admin` default boundary and `@jini-ai/ui-kit` native stylesheet do not provide the button appearance. No new boundary, inline styles or provider dependencies.
- `SettingsExecution.tsx` follows Tovu’s `apps/admin/src/features/settings/SettingsUi.tsx` and `styles.css` key-footer wiring. Jini 0.7.8’s published `@jini-ai/integrations` `react/admin-credentials/AdminByokKeyPanel` has no additional-action slot. Jenzi preserves Tovu’s footer, row and Save button styling and reuses Jini’s status resolver and kit Disconnect button.

## Evidence

- [Red log](../.local-artifacts/polish-scratch/red.log) · [Green recovery log](../.local-artifacts/polish-scratch/green.log) · [Final green BYOK log](../.local-artifacts/polish-scratch/green-byok.log)
- Page fallback [before](../.local-artifacts/polish-scratch/before/jenzi-page-recovery.png) and [after](../.local-artifacts/polish-scratch/after/jenzi-page-recovery.png).
- Root fallback [before](../.local-artifacts/polish-scratch/before/jenzi-root-recovery.png) and [after](../.local-artifacts/polish-scratch/after/jenzi-root-recovery.png).
- Connected BYOK [before](../.local-artifacts/polish-scratch/before/settings-connected-provider.png) and [after](../.local-artifacts/polish-scratch/final-after/settings-connected-provider.png).
- Captures are 1440×950. Only the three named checks ran, under the shared heavy lock on port 5503. No git writes.
