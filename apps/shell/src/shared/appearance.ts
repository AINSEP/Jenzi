/** Appearance contract shared by the shell UI and the server store. Theme packages live in src/themes/<id>/. */
export const builtInThemes = [
  { id: 'glide', name: 'Glide' },
  { id: 'mono', name: 'Mono' },
  { id: 'classic', name: 'Classic' },
] as const;
export type BuiltInThemeId = typeof builtInThemes[number]['id'];

/** `theme` keeps the design system's own font. The others load from Google Fonts like the themes do. */
export const fonts = [
  { id: 'theme', label: 'Theme default', family: '' },
  { id: 'inter-tight', label: 'Inter Tight', family: 'Inter Tight' },
  { id: 'geist', label: 'Geist', family: 'Geist' },
  { id: 'manrope', label: 'Manrope', family: 'Manrope' },
  { id: 'dm-sans', label: 'DM Sans', family: 'DM Sans' },
] as const;
export type FontId = typeof fonts[number]['id'];
export const modes = ['light', 'dark', 'system'] as const;
export type ColorMode = typeof modes[number];

export type ImportedTheme = { id: string; name: string; base: BuiltInThemeId; css: string };
export type AppearanceSettings = { theme: string; mode: ColorMode; font: FontId; accent: string | null };
export type AppearanceState = AppearanceSettings & {
  imported: ImportedTheme[];
  themes: { id: string; name: string; builtIn: boolean }[];
};
export const defaultAppearance: AppearanceSettings = { theme: 'glide', mode: 'system', font: 'theme', accent: null };
export const maxThemeCssBytes = 32_768;
export const maxImportedThemes = 20;

export const isBuiltInTheme = (id: unknown): id is BuiltInThemeId => builtInThemes.some(theme => theme.id === id);
export const isFont = (id: unknown): id is FontId => fonts.some(font => font.id === id);
export const isMode = (value: unknown): value is ColorMode => modes.includes(value as ColorMode);
export const isAccent = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

/** Black or white, whichever reads better on the accent (WCAG relative luminance). */
export function accentInk(hex: string) {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000000' : '#ffffff';
}

const fontImport = /^@import\s+(?:url\(\s*(['"]?)(https:\/\/fonts\.googleapis\.com\/css2\?[^'"()\s]+)\1\s*\)|(['"])(https:\/\/fonts\.googleapis\.com\/css2\?[^'"()\s]+)\3)\s*;/;
const selectors = new Set([':root', ':root[data-color-scheme="light"]', ':root[data-color-scheme="dark"]']);
const tokenName = /^--[a-z0-9][a-z0-9-]*$/i;
const tokenError = 'Theme CSS may only set custom properties (--tokens) inside :root, :root[data-color-scheme="light"] or :root[data-color-scheme="dark"] blocks.';

/**
 * Accept only a theme.css that sets custom properties, plus Google Fonts imports.
 * Every rule that could style an element, load a URL or end the <style> element is refused.
 */
export function validateThemeCss(input: string): { ok: true; tokens: number } | { ok: false; error: string } {
  if (typeof input !== 'string' || !input.trim()) return { ok: false, error: 'Paste or upload a theme.css first.' };
  if (new TextEncoder().encode(input).length > maxThemeCssBytes) return { ok: false, error: 'Theme CSS can be up to 32 KB.' };
  if (/[<\\]/.test(input)) return { ok: false, error: tokenError };
  let rest = input.replace(/\/\*[\s\S]*?\*\//g, ' ').trim();
  if (rest.includes('/*')) return { ok: false, error: tokenError };
  for (let match = fontImport.exec(rest); match; match = fontImport.exec(rest)) rest = rest.slice(match[0].length).trim();
  let tokens = 0;
  while (rest) {
    const block = /^([^{}]+)\{([^{}]*)\}/.exec(rest);
    if (!block) return { ok: false, error: tokenError };
    const selector = block[1].trim().replace(/\s+/g, ' ').replace(/'/g, '"');
    if (!selectors.has(selector)) return { ok: false, error: tokenError };
    for (const declaration of block[2].split(';')) {
      if (!declaration.trim()) continue;
      const colon = declaration.indexOf(':');
      const name = declaration.slice(0, colon).trim();
      const value = declaration.slice(colon + 1).trim();
      if (colon < 0 || !tokenName.test(name) || !value || /url\(|expression\(|image-set\(|@|javascript:/i.test(value)) {
        return { ok: false, error: tokenError };
      }
      tokens++;
    }
    rest = rest.slice(block[0].length).trim();
  }
  return tokens ? { ok: true, tokens } : { ok: false, error: tokenError };
}
