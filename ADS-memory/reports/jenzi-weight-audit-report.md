# Jenzi appearance weight audit
- Red on `90e8a8c`: “Hardcoded font weights ignore the theme” at `src/styles/pages.css:234` and `:251`. [Audit log](../.local-artifacts/weight-audit/red.log)
- Only those declarations changed. They follow `--weight-heading` and `--weight-strong` and retain Glide’s 650 and 600 weights.
- The same audit passed twice. [Run 1](../.local-artifacts/weight-audit/green-1.log) · [Run 2](../.local-artifacts/weight-audit/green-2.log)
- Full appearance E2E passed 65/65 across four files, and shell `tsc --noEmit` passed. Runs used `heavy.lock`, load below 16, and ports 5640–5649. Logs are in [weight-audit](../.local-artifacts/weight-audit/).
- Tovu’s `apps/admin/src/styles.css` fixes the same weights numerically. Jini 0.7.8 supplies the existing admin views and theme support. No new module.
