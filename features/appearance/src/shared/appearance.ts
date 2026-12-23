/** Appearance contract shared by the shell UI and the server store. */
import {
  splitThemeCss as splitJiniCss, validateThemeCss as validateJiniCss,
  type AppearanceSettings as JiniSettings, type AppearanceState as JiniState, type ImportedTheme as JiniImportedTheme,
  type ThemeCssOptions, type ThemePackageLimits, type Validation,
} from '@jini-ai/theming';
import { themeConfig } from '../themes/config.ts';

export { accentInk, isAccent, isMode, maxImportedThemes, modes, type ColorMode } from '@jini-ai/theming';

export const builtInThemes = [
  { id: 'glide', name: 'Glide' },
  { id: 'mono', name: 'Mono' },
  { id: 'classic', name: 'Classic' },
  { id: 'glass', name: 'Glass' },
] as const;
export type BuiltInThemeId = typeof builtInThemes[number]['id'];

/** `theme` keeps the design system's own font. Jenzi serves the others itself (themes/fonts.ts), like the themes' fonts. */
export const fonts = [
  { id: 'theme', label: 'Theme default', family: '' },
  { id: 'inter-tight', label: 'Inter Tight', family: 'Inter Tight' },
  { id: 'geist', label: 'Geist', family: 'Geist' },
  { id: 'manrope', label: 'Manrope', family: 'Manrope' },
  { id: 'dm-sans', label: 'DM Sans', family: 'DM Sans' },
] as const;
export type FontId = typeof fonts[number]['id'];
/** `layer` marks a single theme.css laid over its base, which keeps the base's picture and shell layout.
 *  A theme folder, or an import saved before the mark, has none. */
export type ImportedTheme = Omit<JiniImportedTheme, 'base'> & { base: BuiltInThemeId; layer?: true };
export type AppearanceSettings = Omit<JiniSettings, 'font'> & { font: FontId };
export type AppearanceState = AppearanceSettings & Pick<JiniState, 'themes'> & { imported: ImportedTheme[]; themeFontBytes?: number };

/** The default design system is set in one place: themeConfig.defaultTheme in src/themes/config.ts. */
export const defaultTheme: BuiltInThemeId = themeConfig.defaultTheme;
export const defaultAppearance: AppearanceSettings = { theme: defaultTheme, mode: 'system', font: 'theme', accent: null };
export const isBuiltInTheme = (id: unknown): id is BuiltInThemeId => builtInThemes.some(theme => theme.id === id);
export const isFont = (id: unknown): id is FontId => fonts.some(font => font.id === id);

export const packageLimits = { maxThemeCssBytes: 2 * 1024 * 1024 } satisfies Partial<ThemePackageLimits>;
export const { maxThemeCssBytes } = packageLimits;

export const themeCssOptions = {
  packageLimits,
  allowedFontImports: ['https://fonts.googleapis.com/css2'],
} as const satisfies ThemeCssOptions;

const jenziFontUrl = /^https:\/\/fonts\.googleapis\.com\/css2\?[a-zA-Z0-9_+%:;@&=,.-]+$/;
const fontImportError = 'Theme CSS may only import Google Fonts from /css2 with an approved query.';

// Jini checks the parsed origin and path. Keep Jenzi's literal URL and non-empty query rules too.
function splitWithJenziFontPolicy(css: string) {
  const parts = splitJiniCss(css, themeCssOptions);
  return parts.imports.every(rule => jenziFontUrl.test(rule.match(/https:\/\/[^\s'")]+/)?.[0] ?? '')) ? parts : undefined;
}

/** Separate approved imports so composing sheets never strands a late @import. */
export function splitThemeCss(css: string) {
  const parts = splitWithJenziFontPolicy(css);
  if (!parts) throw new TypeError(fontImportError);
  return parts;
}

export function validateThemeCss(input: string): Validation {
  if (typeof input !== 'string') return { ok: false, error: 'Paste or upload a theme.css first.' };
  const checked = validateJiniCss(input, themeCssOptions);
  return checked.ok && !splitWithJenziFontPolicy(input) ? { ok: false, error: fontImportError } : checked;
}
