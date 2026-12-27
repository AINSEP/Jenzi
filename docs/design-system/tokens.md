# Design tokens

Assign tokens by the role a value plays. Use `--bg` for the page canvas, `--surface` for panels and controls, `--fg` for primary text, and `--muted` for secondary text. Pair `--primary` with `--primary-ink` for filled actions. Use `--accent-text` for accent-colored text on a surface. Pair status colors with visible text or an icon and an accessible name.

Use `--font-ui` for interface copy, `--font-display` for headings, and `--font-mono` for code. Use the shared radius and shadow scales where their roles match. Keep page-specific layout values in page styles. Put brand palette values in the theme stylesheet so changing themes updates every consumer.

The [theme bridge](../../apps/shell/src/styles/theme-bridge.css) maps shell roles into shared UI tokens. Shared primitives consume the mapped tokens. For a bespoke component, use the roles already available in its styling scope. Check both schemes for text contrast, visible focus, and borders on adjacent surfaces.
