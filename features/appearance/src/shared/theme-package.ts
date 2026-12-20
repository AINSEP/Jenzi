/**
 * Design-system packages: a folder with manifest.json, theme.css and optional fonts/*.woff2.
 * Pure functions shared by the browser (upload, export, template, card previews) and the server
 * (import validation, appearance.export), so both apply exactly the same rules.
 */
import {
  composeThemeCss as composeJiniCss, effectiveTokens as jiniEffectiveTokens, exportPackage as exportJiniPackage,
  maxManifestBytes, maxPackageFonts, previewFromCss as jiniPreviewFromCss, readThemeTokens,
  type CheckedPackage, type LookOptions, type Preview, type Scheme, type Swatch, type ThemeFont,
  type ThemePackageUpload as JiniThemePackageUpload,
} from '@jini-ai/theming';
import { requiredTokens, themeTokens } from '@jini-ai/theming';
import { fonts, splitThemeCss, themeCssOptions, validateThemeCss, type AppearanceSettings } from './appearance.ts';

export { maxManifestBytes, maxPackageFonts, type PackageManifest, type Preview, type Scheme, type Swatch, type ThemeFont } from '@jini-ai/theming';
/** The browser sends base64 font bytes keyed by their manifest path. */
export type ThemePackageUpload = Required<JiniThemePackageUpload>;

// Jini limits each file. Jenzi limits all the fonts in a package together.
export const defaultThemeFontBytes = 1_000_000;
export const themeFontLimitMessage = (limit: number) => `Font files can add up to ${Math.round(limit / 1000)} KB in total.`;
const hex = /^#[0-9a-f]{6}$/i;
const schemes = ['light', 'dark'] as const;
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
  try {
    return exportJiniPackage({ ...input, sheets: [mergeSheets(input.sheets)] }, lookOptions);
  } catch (error) {
    if (error instanceof RangeError && error.message === 'Theme CSS can be up to 32 KB.') {
      throw new RangeError('The exported theme.css exceeds 32,768 bytes. Shorten the theme CSS before exporting.');
    }
    throw error;
  }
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
  const { manifest } = exportPackage({ name: 'My design system', description: 'One sentence on how it looks.',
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
 * theme.css plus a dark block and the required tokens, and every listed font present and real WOFF2.
 * `files` holds font bytes keyed by the manifest's path, such as fonts/brand.woff2.
 */
export function checkThemePackage({ manifest, css, files }: { manifest: unknown; css: unknown; files: Record<string, Uint8Array> }, fontBytes = defaultThemeFontBytes):
  { ok: true; value: CheckedPackage } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return fail('manifest.json must be a JSON object with at least a name.');
  if (new TextEncoder().encode(JSON.stringify(manifest)).length > maxManifestBytes)
    return fail('manifest.json can be up to 16 KB (16,384 bytes).');
  const raw = manifest as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name || name.length > 60) return fail('manifest.json needs a name of 1 to 60 characters.');
  if (raw.description !== undefined && (typeof raw.description !== 'string' || raw.description.length > 200))
    return fail('manifest.json description must be text of up to 200 characters.');
  const preview = cleanPreview(raw.preview);
  if (raw.preview !== undefined && !preview)
    return fail('manifest.json preview needs light and dark colours (bg, surface, text, accent, border) as #rrggbb.');
  const listedSchemes = raw.schemes;
  if (listedSchemes !== undefined && (!Array.isArray(listedSchemes) || listedSchemes.length !== schemes.length
    || !schemes.every(scheme => listedSchemes.includes(scheme))))
    return fail('manifest.json schemes must list both light and dark.');
  const listed = raw.fonts === undefined ? [] : raw.fonts;
  if (!Array.isArray(listed)) return fail('manifest.json fonts must be a list.');
  if (listed.length > maxPackageFonts) return fail(`A design system can bring up to ${maxPackageFonts} font files.`);
  const fontsOut: CheckedPackage['fonts'] = [];
  let total = 0;
  for (const entry of listed) {
    const font = { style: 'normal', ...(entry as object), weight: String((entry as ThemeFont)?.weight ?? '400') } as ThemeFont;
    if (!isThemeFont(font))
      return fail('Each font in manifest.json needs a family (letters, digits, spaces), a file such as fonts/brand.woff2, a weight such as 400 or "100 900", and a style of normal or italic.');
    const data = files[font.file];
    if (!data) return fail(`manifest.json lists ${font.file}, but the package has no such file.`);
    if (!isWoff2(data)) return fail(`${font.file} is not a WOFF2 font file.`);
    total += data.length;
    const { family, weight, style, file } = font;
    fontsOut.push({ family, weight, style, file, data });
  }
  if (total > fontBytes) return fail(themeFontLimitMessage(fontBytes));
  if (typeof css !== 'string') return fail('A design system needs a theme.css file.');
  const checked = validateThemeCss(css);
  if (!checked.ok) return fail('theme.css: ' + checked.error);
  const blocks = readThemeTokens(css, themeCssOptions);
  if (!blocks.dark.size) return fail('theme.css needs a :root[data-color-scheme="dark"] block, so the design system also works in dark mode.');
  for (const scheme of schemes) {
    const missing = requiredTokens.filter(name => !blocks.root.has(name) && !blocks[scheme].has(name));
    if (missing.length) return fail('theme.css is missing required tokens in ' + scheme + ' mode: ' + missing.join(', ') + '. Open “What a design system needs” for the full list.');
  }
  return { ok: true, value: { name, description: (raw.description as string | undefined)?.trim() ?? '', preview, css, fonts: fontsOut } };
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
