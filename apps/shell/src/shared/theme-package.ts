/**
 * Design-system packages: a folder with manifest.json, theme.css and optional fonts/*.woff2.
 * Pure functions shared by the browser (upload, export, template, card previews) and the server
 * (import validation, appearance.export), so both apply exactly the same rules.
 */
import { requiredTokens, themeTokens } from '../themes/contract.ts';
import { accentInk, fonts as fontChoices, splitThemeCss, validateThemeCss, type AppearanceSettings } from './appearance.ts';

export type Scheme = 'light' | 'dark';
export type Swatch = { bg: string; surface: string; text: string; accent: string; border: string };
export type Preview = Record<Scheme, Swatch>;
export type ThemeFont = { family: string; weight: string; style: 'normal' | 'italic'; file: string };
export type PackageManifest = { name: string; description?: string; schemes: Scheme[]; fonts: ThemeFont[]; preview?: Preview };
type Blocks = { root: Map<string, string>; light: Map<string, string>; dark: Map<string, string> };

export const maxPackageFonts = 8;
export const maxPackageFontBytes = 300_000;
export const maxManifestBytes = 16_384;
const blockNames: Record<string, keyof Blocks> = {
  ':root': 'root', ':root[data-color-scheme="light"]': 'light', ':root[data-color-scheme="dark"]': 'dark',
};
const hex = /^#[0-9a-f]{6}$/i;
const familyName = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/;
const fontPath = /^fonts\/[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.woff2$/;
const fontWeight = /^(?:[1-9]\d{0,2}|1000)(?: (?:[1-9]\d{0,2}|1000))?$/;

/** The token blocks of a theme.css that passed validateThemeCss. */
export function readThemeTokens(css: string): Blocks {
  const blocks: Blocks = { root: new Map(), light: new Map(), dark: new Map() };
  const rules = splitThemeCss(css).rules.replace(/\/\*[\s\S]*?\*\/|"[^"\r\n\f]*"|'[^'\r\n\f]*'/g,
    match => match.startsWith('/*') ? ' ' : match);
  for (const [, selector, body] of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const block = blockNames[selector.trim().replace(/\s+/g, ' ').replace(/'/g, '"')];
    if (!block) continue;
    for (const declaration of body.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon > 0) blocks[block].set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
    }
  }
  return blocks;
}

/** Tokens as the browser resolves them in one scheme: every :root block, then every scheme block, in sheet order. */
export function effectiveTokens(sheets: readonly string[], scheme: Scheme) {
  const blocks = sheets.map(readThemeTokens);
  return new Map([...blocks.flatMap(block => [...block.root]), ...blocks.flatMap(block => [...block[scheme]])]);
}

/** A token's value with var() references to other tokens filled in. */
export function resolveToken(tokens: Map<string, string>, name: string): string {
  let value = tokens.get(name) ?? '';
  for (let depth = 0; depth < 8 && value.includes('var('); depth++) {
    value = value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (_, ref: string, fallback?: string) => tokens.get(ref) ?? fallback?.trim() ?? '');
  }
  return value;
}

/** Card colours for a theme, read from its own tokens. */
export function previewFromCss(sheets: readonly string[]): Preview {
  const swatch = (scheme: Scheme): Swatch => {
    const tokens = effectiveTokens(sheets, scheme);
    const read = (name: string) => resolveToken(tokens, name);
    return { bg: read('--bg'), surface: read('--surface'), text: read('--fg'), accent: read('--highlight'), border: read('--border') };
  };
  return { light: swatch('light'), dark: swatch('dark') };
}

/** The owner's own font and accent picks, as token overrides for an exported theme. */
function lookOverrides(look: Pick<AppearanceSettings, 'font' | 'accent'>) {
  const imports: string[] = [];
  const overrides = new Map<string, string>();
  const font = fontChoices.find(item => item.id === look.font && item.family);
  if (font) {
    imports.push(`@import url('https://fonts.googleapis.com/css2?family=${font.family.replace(/ /g, '+')}:wght@300;400;500;600;700&display=swap');`);
    const family = `'${font.family}', -apple-system, BlinkMacSystemFont, system-ui, sans-serif`;
    overrides.set('--font-ui', family);
    overrides.set('--font-display', family);
  }
  if (look.accent) {
    overrides.set('--highlight', look.accent);
    overrides.set('--highlight-ink', accentInk(look.accent));
  }
  return { imports, overrides };
}

/**
 * One self-contained theme.css from layered sheets plus the owner's picks. Both mode blocks
 * repeat every :root token, so the receiving install's own mode blocks cannot change the look.
 */
export function composeThemeCss(sheets: readonly string[], look: Pick<AppearanceSettings, 'font' | 'accent'>) {
  const { imports, overrides } = lookOverrides(look);
  const allImports = new Set([...sheets.flatMap(sheet => splitThemeCss(sheet).imports), ...imports]);
  const blocks = sheets.map(readThemeTokens);
  const merged = (block: keyof Blocks) => new Map(blocks.flatMap(item => [...item[block]]));
  const root = merged('root');
  const rules = Object.entries(blockNames).map(([selector, block]) => {
    const effective = new Map([...root, ...(block === 'root' ? [] : merged(block)), ...overrides]);
    return selector + ' {\n' + Array.from(effective, ([name, value]) => '  ' + name + ': ' + value + ';').join('\n') + '\n}';
  });
  return [...allImports, ...rules].join('\n\n') + '\n';
}

/** manifest.json + theme.css for the active look: the same package format the upload accepts. */
export function exportPackage({ name, description, sheets, look, fonts = [] }: {
  name: string; description?: string; sheets: readonly string[]; look: Pick<AppearanceSettings, 'font' | 'accent'>; fonts?: ThemeFont[];
}) {
  const css = composeThemeCss(sheets, look);
  const manifest: PackageManifest = { name, ...(description ? { description } : {}), schemes: ['light', 'dark'], fonts, preview: previewFromCss([css]) };
  return { manifest, css };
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
  const manifest: PackageManifest = { name: 'My design system', description: 'One sentence on how it looks.', schemes: ['light', 'dark'],
    fonts: [], preview: previewFromCss([css]) };
  return { manifest, css };
}

export const isThemeFont = (font: unknown): font is ThemeFont => {
  const item = font as ThemeFont;
  return !!item && typeof item === 'object' && typeof item.family === 'string' && familyName.test(item.family)
    && typeof item.file === 'string' && fontPath.test(item.file) && typeof item.weight === 'string' && fontWeight.test(item.weight)
    && (item.style === 'normal' || item.style === 'italic');
};
export const isPreview = (preview: unknown): preview is Preview => {
  const value = preview as Preview;
  return !!value && typeof value === 'object' && (['light', 'dark'] as const).every(scheme => value[scheme] && typeof value[scheme] === 'object'
    && (['bg', 'surface', 'text', 'accent', 'border'] as const).every(key => typeof value[scheme][key] === 'string' && hex.test(value[scheme][key])));
};
const isWoff2 = (bytes: Uint8Array) => bytes.length > 4 && bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x32;

export type CheckedPackage = { name: string; description: string; preview?: Preview; css: string; fonts: (ThemeFont & { data: Uint8Array })[] };

/**
 * Validate a package: manifest.json fields, theme.css under the same token-only rules as a pasted
 * theme.css plus a dark block and the required tokens, and every listed font present and real WOFF2.
 * `files` holds font bytes keyed by the manifest's path, such as fonts/brand.woff2.
 */
export function checkThemePackage({ manifest, css, files }: { manifest: unknown; css: unknown; files: Record<string, Uint8Array> }):
  { ok: true; value: CheckedPackage } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return fail('manifest.json must be a JSON object with at least a name.');
  const raw = manifest as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name || name.length > 60) return fail('manifest.json needs a name of 1 to 60 characters.');
  if (raw.description !== undefined && (typeof raw.description !== 'string' || raw.description.length > 200))
    return fail('manifest.json description must be text of up to 200 characters.');
  if (raw.preview !== undefined && !isPreview(raw.preview))
    return fail('manifest.json preview needs light and dark colours (bg, surface, text, accent, border) as #rrggbb.');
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
    fontsOut.push({ ...font, data });
  }
  if (total > maxPackageFontBytes) return fail(`Font files can add up to ${Math.round(maxPackageFontBytes / 1000)} KB in total.`);
  if (typeof css !== 'string') return fail('A design system needs a theme.css file.');
  const checked = validateThemeCss(css);
  if (!checked.ok) return fail('theme.css: ' + checked.error);
  const blocks = readThemeTokens(css);
  if (!blocks.dark.size) return fail('theme.css needs a :root[data-color-scheme="dark"] block, so the design system also works in dark mode.');
  const missing = requiredTokens.filter(name => !blocks.root.has(name) && !blocks.light.has(name));
  if (missing.length) return fail('theme.css is missing required tokens: ' + missing.join(', ') + '. Open “What a design system needs” for the full list.');
  return { ok: true, value: { name, description: (raw.description as string | undefined)?.trim() ?? '', preview: raw.preview as Preview | undefined, css, fonts: fontsOut } };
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
