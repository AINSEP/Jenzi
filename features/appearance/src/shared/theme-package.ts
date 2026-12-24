/**
 * Design-system packages: a folder with manifest.json, theme.css, optional fonts/*.woff2 and optional images/ for the backdrop.
 * Pure functions shared by the browser (upload, export, template, card previews) and the server
 * (import validation, appearance.export), so both apply exactly the same rules.
 */
import {
  checkThemePackage as checkJiniPackage, composeThemeCss as composeJiniCss, effectiveTokens as jiniEffectiveTokens, exportPackage as exportJiniPackage,
  isThemeFontPath, maxPackageTotalFontBytes, previewFromCss as jiniPreviewFromCss,
  backdropSchemes, isThemeImagePath, type CheckedPackage, type LookOptions, type Preview, type Scheme, type Swatch, type ThemeBackdrop, type ThemeFont, type ThemeLayout,
  type ThemePackageUpload as JiniThemePackageUpload,
} from '@jini-ai/theming';
import { themeTokens } from '@jini-ai/theming';
import { fonts, splitThemeCss, themeCssOptions, validateThemeCss, type AppearanceSettings, type ImportedTheme } from './appearance.ts';

export { backdropSchemes, isThemeImage, maxManifestBytes, maxPackageFonts, maxPackageFontBytes, maxPackageImageBytes, maxPackageTotalFontBytes, type PackageManifest, type Preview, type Scheme, type Swatch, type ThemeFont } from '@jini-ai/theming';
/** The browser sends base64 font and picture bytes keyed by their manifest path. */
export type ThemePackageUpload = Required<Omit<JiniThemePackageUpload, 'images'>> & Pick<JiniThemePackageUpload, 'images'>;

export const defaultThemeFontBytes = maxPackageTotalFontBytes;
export const themeFontLimitMessage = (limit: number) => `Font files can add up to ${Math.round(limit / 1000)} KB in total.`;
const hex = /^#[0-9a-f]{6}$/i;
const swatchKeys = ['bg', 'surface', 'text', 'accent', 'border'] as const;
const familyName = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/;
const fontPath = /^fonts\/[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.woff2$/;
const fontWeight = /^(?:[1-9]\d{0,2}|1000)(?: (?:[1-9]\d{0,2}|1000))?$/;

// No importUrl: Jenzi serves every picker font itself, so an export never points at Google Fonts.
const lookOptions = { ...themeCssOptions, fontChoices: fonts } satisfies LookOptions;

// In Jenzi's browser cascade, a scheme selector in any sheet outranks plain :root.
// Send Jini one sheet with the imports lifted first so it resolves the same cascade.
function mergeSheets(sheets: readonly string[]) {
  const parts = sheets.map(splitThemeCss);
  return [...parts.flatMap(part => part.imports), ...parts.map(part => part.rules)].join('\n\n');
}

export const effectiveTokens = (sheets: readonly string[], scheme: Scheme) =>
  jiniEffectiveTokens([mergeSheets(sheets)], scheme, themeCssOptions);
export const previewFromCss = (sheets: readonly string[]) =>
  jiniPreviewFromCss([mergeSheets(sheets)], themeCssOptions);
export const composeThemeCss = (sheets: readonly string[], look: Pick<AppearanceSettings, 'font' | 'accent'>) =>
  composeJiniCss([mergeSheets(sheets)], look, lookOptions);

export function exportPackage(input: Parameters<typeof exportJiniPackage>[0]) {
  return exportJiniPackage({ ...input, sheets: [mergeSheets(input.sheets)] }, lookOptions);
}

/** The picture files a manifest names, without a leading "./". Anything that is not text is left for the package check. */
export function listedPictures(manifest: unknown): string[] {
  const backdrop = (manifest as { backdrop?: Partial<Record<Scheme, unknown>> } | null)?.backdrop;
  const paths = backdropSchemes.map(scheme => backdrop?.[scheme]).filter((path): path is string => typeof path === 'string');
  return [...new Set(paths.map(path => path.replace(/^\.\//, '')))];
}

const storedPicture = /^(?:light|dark)\.(?:webp|png|jpe?g)$/;
/** Re-check the picture names in the settings file, which are joined to a folder path when read. */
export const cleanBackdrop = (backdrop: unknown): ThemeBackdrop | undefined => {
  const { light, dark } = (backdrop ?? {}) as Partial<ThemeBackdrop>;
  return typeof light === 'string' && storedPicture.test(light) && typeof dark === 'string' && storedPicture.test(dark) ? { light, dark } : undefined;
};
export function cleanLayout(layout: unknown): ThemeLayout | undefined {
  const { navigation, topbar } = (layout ?? {}) as Record<string, unknown>;
  if (navigation !== 'pill' && topbar !== 'separate') return;
  return { ...(navigation === 'pill' ? { navigation } : {}), ...(topbar === 'separate' ? { topbar } : {}) };
}

/** The picture paths and shell layout the active theme exports: a package's own, or those of the
 *  built-in theme that is active or sits under a theme.css layer. */
export function themeFrame(custom: ImportedTheme | undefined, builtIn: { backdrop?: ThemeBackdrop; layout?: unknown }):
  { backdrop?: ThemeBackdrop; layout?: ThemeLayout } {
  const own = custom?.layer ? undefined : custom;
  const layout = own ? own.layout : cleanLayout(builtIn.layout);
  const { backdrop } = own ?? builtIn;
  const path = (file: string) => own ? 'images/' + file : file.replace(/^\.\//, '');
  return { ...(backdrop ? { backdrop: { light: path(backdrop.light), dark: path(backdrop.dark) } } : {}), ...(layout ? { layout } : {}) };
}

/** A starting point for a new design system: every token in the contract, explained, with the given theme's values. */
export function templatePackage(sheets: readonly string[]) {
  const light = effectiveTokens(sheets, 'light');
  const dark = effectiveTokens(sheets, 'dark');
  const imports = sheets.flatMap(sheet => splitThemeCss(sheet).imports);
  const groups = [...new Set(themeTokens.map(item => item.group))];
  const lines = groups.flatMap(group => ['', `  /* ${group} */`, ...themeTokens.filter(item => item.group === group && light.has(item.name))
    .map(item => `  ${item.name}: ${light.get(item.name)}; /* ${item.required ? 'Required. ' : ''}${item.description} */`)]);
  const darkLines = themeTokens.filter(item => dark.has(item.name) && dark.get(item.name) !== light.get(item.name))
    .map(item => `  ${item.name}: ${dark.get(item.name)};`);
  const css = [
    '/* theme.css: only custom properties (--tokens), in these three blocks. Fonts load with a Google Fonts @import\n'
      + '   or from woff2 files listed in manifest.json. Required tokens say so; the rest are optional. */',
    ...imports,
    ':root {' + lines.join('\n') + '\n}',
    ':root[data-color-scheme="light"] {\n  /* Light-only overrides, if any. */\n}',
    ':root[data-color-scheme="dark"] {\n' + darkLines.join('\n') + '\n}',
  ].join('\n\n') + '\n';
  const { manifest } = exportPackage({ name: 'My theme', description: 'One sentence on how it looks.',
    sheets: [css], look: { font: 'theme', accent: null } });
  return { manifest, css };
}

export const isThemeFont = (font: unknown): font is ThemeFont => {
  const item = font as ThemeFont;
  return !!item && typeof item === 'object' && typeof item.family === 'string' && familyName.test(item.family)
    && typeof item.file === 'string' && fontPath.test(item.file) && typeof item.weight === 'string' && fontWeight.test(item.weight)
    && (item.style === 'normal' || item.style === 'italic');
};
export function cleanPreview(preview: unknown): Preview | undefined {
  const value = preview as Preview;
  if (!value || typeof value !== 'object') return;
  const copy = (scheme: Scheme): Swatch | undefined => {
    const swatch = value[scheme];
    if (!swatch || typeof swatch !== 'object' || !swatchKeys.every(key => typeof swatch[key] === 'string' && hex.test(swatch[key]))) return;
    const { bg, surface, text, accent, border } = swatch;
    return { bg, surface, text, accent, border };
  };
  const light = copy('light');
  const dark = copy('dark');
  return light && dark ? { light, dark } : undefined;
}

const woff2Flavors = new Set([0x00010000, 0x4f54544f, 0x74727565, 0x74746366]); // TrueType, OTTO, Apple 'true', TTC
const maxFontSfntBytes = 32 * 1024 * 1024;
/** Header sanity check only. The browser decodes and validates the actual font tables. */
export function isWoff2(bytes: Uint8Array): boolean {
  const headerBytes = 48;
  if (bytes.length < headerBytes) return false;
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numTables = header.getUint16(12);
  const sfntBytes = header.getUint32(16);
  const compressedBytes = header.getUint32(20);
  return header.getUint32(0) === 0x774f4632 && woff2Flavors.has(header.getUint32(4))
    && header.getUint32(8) === bytes.length && numTables > 0
    && sfntBytes >= 12 + 16 * numTables && sfntBytes <= maxFontSfntBytes
    && compressedBytes > 0 && compressedBytes <= bytes.length - headerBytes - 2 * numTables;
}

/**
 * Validate a package: manifest.json fields, theme.css under the same token-only rules as a pasted
 * theme.css plus a dark block and the required tokens, and every listed font and picture present and of its named type.
 * `files` holds font and picture bytes keyed by the manifest's path, such as fonts/brand.woff2 or images/day.webp.
 */
export function checkThemePackage({ manifest, css, files }: { manifest: unknown; css: unknown; files: Record<string, Uint8Array> }, fontBytes = defaultThemeFontBytes):
  { ok: true; value: CheckedPackage } | { ok: false; error: string } {
  const checked = checkJiniPackage({ manifest, css, files }, {
    ...themeCssOptions, packageLimits: { ...themeCssOptions.packageLimits, maxPackageTotalFontBytes: fontBytes },
  });
  if (!checked.ok) {
    // Jini reports a missing entry generically. Include the manifest path so
    // the owner can identify which file to add to the package.
    if (checked.error === 'A backdrop picture listed in manifest.json is missing from the package.') {
      const missing = listedPictures(manifest).find(path => isThemeImagePath(path) && !Object.hasOwn(files, path));
      if (missing) return { ok: false, error: 'manifest.json lists ' + missing + ', but the package has no such file.' };
    }
    if (checked.error === 'A font listed in manifest.json is missing from the package.') {
      const fonts = (manifest as Partial<{ fonts: ThemeFont[] }> | null)?.fonts;
      const missing = fonts?.find(font => isThemeFontPath(font.file) && !Object.hasOwn(files, font.file));
      if (missing) return { ok: false, error: 'manifest.json lists ' + missing.file + ', but the package has no such file.' };
    }
    return checked;
  }
  const validated = validateThemeCss(checked.value.css);
  if (!validated.ok) return { ok: false, error: 'theme.css: ' + validated.error };
  const invalidFont = checked.value.fonts.find(font => !isWoff2(font.data));
  if (invalidFont) return { ok: false, error: invalidFont.file + ' is not a WOFF2 font file.' };
  return { ok: true, value: { ...checked.value, preview: cleanPreview(checked.value.preview) } };
}

/** Base64 that works the same in the browser and in Node, for font bytes inside a JSON tool call. */
export function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
export function fromBase64(text: string) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
