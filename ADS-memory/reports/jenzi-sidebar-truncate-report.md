# Jenzi desktop sidebar app tab
- Reproduced on `bc94305` in the isolated shell at 1440×950. [Before](../.local-artifacts/sidebar-truncate/before/desktop.png) · [After](../.local-artifacts/sidebar-truncate/after/desktop.png)
- Red before the fix: `1440px: the "Chore Board" tab is truncated (112px in 97px)`. [Named regression log](../.local-artifacts/sidebar-truncate/red.log)
- Green: the same case passes, including ellipsis and a full native title for a 40-character name. “Chore Board” now measures 125px in 125px. [Green](../.local-artifacts/sidebar-truncate/green-focused.log) · [Measurement](../.local-artifacts/sidebar-truncate/after.log)
- Jenzi gives the app the width left by the Jenzi tab, reusing the unavailable-tab grid without widening the sidebar or changing theme tokens.
- Tovu uses native sidebar titles in `apps/admin/src/App.tsx` and the Jini admin sidebar look in `apps/admin/src/styles.css`. Jini 0.7.8 supplies `@jini-ai/ui/tab-strip` but exposes no tab title prop, so Jenzi adds it in the existing host glue.
- Visual-polish passed 5/5 twice. [Run 1](../.local-artifacts/sidebar-truncate/visual-1.log) · [Run 2](../.local-artifacts/sidebar-truncate/visual-2.log)
- Appearance passed 65/65 across four files. The [weight audit](../.local-artifacts/sidebar-truncate/weight-audit.log) and [shell typecheck](../.local-artifacts/sidebar-truncate/tsc.log) passed. Runs used `heavy.lock`, ports 5640–5649, and load below 16 at launch.
