import type { BuiltInThemeId } from '../shared/appearance.ts';

/**
 * Jenzi's default look: the design system every install starts with, and the one it returns to
 * when the owner removes the imported theme they were using. The owner's own choice on
 * Administration > Appearance (saved per install) is read on top of this and always wins.
 * Change it to the id of any built-in theme folder in src/themes/: 'glide', 'mono', 'classic' or 'glass'.
 */
export const themeConfig = {
  defaultTheme: 'glide',
} as const satisfies { defaultTheme: BuiltInThemeId };
