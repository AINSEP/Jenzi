import { defaultAdminTheme } from '@jini-ai/ui/theme';

type Palette = typeof defaultAdminTheme.light;

/* Every Jenzi token, valued from Jini's own default theme, so a token a theme leaves out lands on
   Jini's value instead of going blank. Colours, fonts and radius come straight from
   defaultAdminTheme; type and spacing read Jini's --jini-font-size-* and --jini-space-*, which no
   theme maps, so nothing cycles through bridge.css. Derived roles are mixes of Jini's colours.

   Why not a cascade layer: Jini's ui/styles/admin.css declares --surface, --bg, … on :root from
   --jini-*, and bridge.css feeds those back from the Jenzi tokens. If a theme leaves a token out,
   that loop would win over any layer and resolve to nothing. So this sheet is unlayered, after
   Jini's CSS and before the theme sheets, and every selector here weighs exactly one class:
   it beats Jini's :root, and loses to any later theme.css :root block, in light and dark.
   :where(:root) keeps the dark selector at that weight. */
const palette = (c: Palette) => `
  --bg: ${c.bg}; --surface: ${c.surface}; --surface-2: ${c.surface}; --surface-3: ${c.surface};
  --fg: ${c.text}; --fg-2: ${c.text}; --muted: ${c.muted}; --faint: ${c.muted};
  --border: ${c.border}; --border-strong: ${c.border};
  --primary: ${c.primary}; --primary-ink: ${c.primaryInk}; --primary-dim: color-mix(in srgb, ${c.primary} 12%, ${c.surface});
  --highlight: ${c.primary}; --highlight-ink: ${c.primaryInk};
  --accent-text: ${c.text}; --accent-dim: color-mix(in srgb, ${c.primary} 10%, ${c.surface});
  --focus-ring: ${c.primary}; --selected-ring: ${c.primary}; --selected-text: ${c.text}; --selected-text-on-tint: ${c.text};
  --nav-bg: ${c.surface}; --nav-border: ${c.border};
  --nav-active-bg: color-mix(in srgb, ${c.primary} 10%, ${c.surface}); --nav-active-fg: ${c.text}; --nav-active-marker: ${c.primary};
  --ok: ${c.success}; --ok-bg: color-mix(in srgb, ${c.success} 12%, ${c.bg});
  --danger: ${c.danger}; --danger-bg: color-mix(in srgb, ${c.danger} 12%, ${c.bg}); --warning: ${c.warning};
  --chat-user-bubble: ${c.surface}; --chat-user-bubble-ink: ${c.text};`;

const { fonts, radius } = defaultAdminTheme;

export const jiniFallbackCss = `:root {
  --font-ui: ${fonts.body}; --font-display: ${fonts.heading}; --font-mono: ${fonts.mono};
  --weight-display: var(--jini-font-weight-semibold); --weight-strong: var(--jini-font-weight-semibold);
  --weight-heading: var(--jini-font-weight-bold); --weight-body: var(--jini-font-weight-medium); --tracking-display: normal;
  --text-2xs: var(--jini-font-size-2xs); --text-xs: var(--jini-font-size-xs); --text-sm: var(--jini-font-size-sm);
  --text-base: var(--jini-font-size-base); --text-md: var(--jini-font-size-md); --text-lg: var(--jini-font-size-lg);
  --text-xl: var(--jini-font-size-xl); --text-display: var(--jini-font-size-xl);
  --space-0-5: calc(var(--jini-space-1) / 2); --space-1: var(--jini-space-1); --space-2: var(--jini-space-2);
  --space-3: var(--jini-space-3); --space-4: var(--jini-space-4); --space-5: var(--jini-space-5);
  --space-6: var(--jini-space-6); --space-7: var(--jini-space-7); --space-8: var(--jini-space-8);
  --r-sm: ${radius}; --r-md: ${radius}; --r-lg: calc(${radius} * 1.5); --r-pill: 999px; --r-control: ${radius};
  --shadow-sm: none; --shadow-md: 0 8px 24px rgb(0 0 0 / 0.16); --overlay: rgb(0 0 0 / 0.45);${palette(defaultAdminTheme.light)}
}
:where(:root)[data-color-scheme="dark"] {${palette(defaultAdminTheme.dark)}
}
`;
