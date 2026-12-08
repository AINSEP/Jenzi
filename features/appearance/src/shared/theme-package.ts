/**
 * Design-system packages: a folder with manifest.json, theme.css and optional fonts/*.woff2.
 * Pure functions shared by the browser (upload, export, template, card previews) and the server
 * (import validation, appearance.export), so both apply exactly the same rules.
 */
import { requiredTokens, themeTokens } from '../themes/contract.ts';
import { accentInk, fonts as fontChoices, maxThemeCssBytes, splitThemeCss, validateThemeCss, type AppearanceSettings } from './appearance.ts';

/** The browser sends base64 font bytes keyed by their manifest path. */
export type ThemePackageUpload = { manifest: unknown; css: string; fonts: Record<string, string> };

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
const schemes = ['light', 'dark'] as const;
const swatchKeys = ['bg', 'surface', 'text', 'accent', 'border'] as const;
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

// Opaque CSS named colours from https://www.w3.org/TR/css-color-4/#named-colors.
const namedColors = new Map(`
aliceblue:#f0f8ff antiquewhite:#faebd7 aqua:#00ffff aquamarine:#7fffd4
azure:#f0ffff beige:#f5f5dc bisque:#ffe4c4 black:#000000
blanchedalmond:#ffebcd blue:#0000ff blueviolet:#8a2be2 brown:#a52a2a
burlywood:#deb887 cadetblue:#5f9ea0 chartreuse:#7fff00 chocolate:#d2691e
coral:#ff7f50 cornflowerblue:#6495ed cornsilk:#fff8dc crimson:#dc143c
cyan:#00ffff darkblue:#00008b darkcyan:#008b8b darkgoldenrod:#b8860b
darkgray:#a9a9a9 darkgreen:#006400 darkgrey:#a9a9a9 darkkhaki:#bdb76b
darkmagenta:#8b008b darkolivegreen:#556b2f darkorange:#ff8c00 darkorchid:#9932cc
darkred:#8b0000 darksalmon:#e9967a darkseagreen:#8fbc8f darkslateblue:#483d8b
darkslategray:#2f4f4f darkslategrey:#2f4f4f darkturquoise:#00ced1 darkviolet:#9400d3
deeppink:#ff1493 deepskyblue:#00bfff dimgray:#696969 dimgrey:#696969
dodgerblue:#1e90ff firebrick:#b22222 floralwhite:#fffaf0 forestgreen:#228b22
fuchsia:#ff00ff gainsboro:#dcdcdc ghostwhite:#f8f8ff gold:#ffd700
goldenrod:#daa520 gray:#808080 green:#008000 greenyellow:#adff2f
grey:#808080 honeydew:#f0fff0 hotpink:#ff69b4 indianred:#cd5c5c
indigo:#4b0082 ivory:#fffff0 khaki:#f0e68c lavender:#e6e6fa
lavenderblush:#fff0f5 lawngreen:#7cfc00 lemonchiffon:#fffacd lightblue:#add8e6
lightcoral:#f08080 lightcyan:#e0ffff lightgoldenrodyellow:#fafad2 lightgray:#d3d3d3
lightgreen:#90ee90 lightgrey:#d3d3d3 lightpink:#ffb6c1 lightsalmon:#ffa07a
lightseagreen:#20b2aa lightskyblue:#87cefa lightslategray:#778899 lightslategrey:#778899
lightsteelblue:#b0c4de lightyellow:#ffffe0 lime:#00ff00 limegreen:#32cd32
linen:#faf0e6 magenta:#ff00ff maroon:#800000 mediumaquamarine:#66cdaa
mediumblue:#0000cd mediumorchid:#ba55d3 mediumpurple:#9370db mediumseagreen:#3cb371
mediumslateblue:#7b68ee mediumspringgreen:#00fa9a mediumturquoise:#48d1cc mediumvioletred:#c71585
midnightblue:#191970 mintcream:#f5fffa mistyrose:#ffe4e1 moccasin:#ffe4b5
navajowhite:#ffdead navy:#000080 oldlace:#fdf5e6 olive:#808000
olivedrab:#6b8e23 orange:#ffa500 orangered:#ff4500 orchid:#da70d6
palegoldenrod:#eee8aa palegreen:#98fb98 paleturquoise:#afeeee palevioletred:#db7093
papayawhip:#ffefd5 peachpuff:#ffdab9 peru:#cd853f pink:#ffc0cb
plum:#dda0dd powderblue:#b0e0e6 purple:#800080 rebeccapurple:#663399
red:#ff0000 rosybrown:#bc8f8f royalblue:#4169e1 saddlebrown:#8b4513
salmon:#fa8072 sandybrown:#f4a460 seagreen:#2e8b57 seashell:#fff5ee
sienna:#a0522d silver:#c0c0c0 skyblue:#87ceeb slateblue:#6a5acd
slategray:#708090 slategrey:#708090 snow:#fffafa springgreen:#00ff7f
steelblue:#4682b4 tan:#d2b48c teal:#008080 thistle:#d8bfd8
tomato:#ff6347 turquoise:#40e0d0 violet:#ee82ee wheat:#f5deb3
white:#ffffff whitesmoke:#f5f5f5 yellow:#ffff00 yellowgreen:#9acd32
`.trim().split(/\s+/).map(entry => {
  const [name, color] = entry.split(':');
  return [name, color] as const;
}));
const clamp = (number: number, max = 1) => Math.min(max, Math.max(0, number));
const number = '[+-]?(?:\\d*\\.\\d+|\\d+)(?:e[+-]?\\d+)?';
const numeric = new RegExp(`^(?:${number}%?|none)$`);
const angle = new RegExp(`^(${number})(deg|grad|rad|turn)?$`);
const component = (value: string, percent: number) =>
  value === 'none' ? 0 : value.endsWith('%') ? Number(value.slice(0, -1)) / 100 * percent : Number(value);
const hexChannels = (channels: number[]) => '#' + channels.map(value => Math.round(clamp(value, 255)).toString(16).padStart(2, '0')).join('');

/** The manifest stores opaque sRGB swatches, not CSS. Keep alpha and wide-gamut values in theme.css. */
function swatchHex(input: string): string | undefined {
  const value = input.trim().toLowerCase();
  if (hex.test(value)) return value;
  if (/^#[0-9a-f]{3,4}$/.test(value)) return '#' + Array.from(value.slice(1, 4), char => char + char).join('');
  if (/^#[0-9a-f]{8}$/.test(value)) return value.slice(0, 7);
  if (namedColors.has(value)) return namedColors.get(value);

  const match = /^(rgba?|oklch)\(([^()]*)\)$/.exec(value);
  if (!match) return;
  const [, kind, body] = match;
  const [coords, alpha, extra] = body.split('/').map(part => part.trim());
  if (extra !== undefined || (alpha !== undefined && !numeric.test(alpha))) return;
  const commas = coords.includes(',');
  const parts = commas ? coords.split(',').map(part => part.trim()) : coords.split(/\s+/);
  if (kind !== 'oklch') {
    if (commas && alpha !== undefined) return;
    if (commas && parts.length === 4 && !numeric.test(parts.pop()!)) return;
    if (parts.length !== 3 || !parts.every(part => numeric.test(part))) return;
    const channels = parts.map(part => component(part, 255));
    if (channels.every(Number.isFinite)) return hexChannels(channels);
    return;
  }
  if (commas || parts.length !== 3 || !parts.slice(0, 2).every(part => numeric.test(part))) return;
  const hue = angle.exec(parts[2] === 'none' ? '0' : parts[2]);
  if (!hue) return;
  const [light, chroma] = [component(parts[0], 1), component(parts[1], 0.4)];
  const [, amount, unit] = hue;
  const radians = Number(amount) * (unit === 'rad' ? 1 : Math.PI / (unit === 'turn' ? 0.5 : unit === 'grad' ? 200 : 180));
  if (![light, chroma, radians].every(Number.isFinite)) return;
  const L = clamp(light);
  const a = Math.max(0, chroma) * Math.cos(radians);
  const b = Math.max(0, chroma) * Math.sin(radians);
  // OKLCH → OKLab → linear sRGB (Oklab inverse combined with the sRGB matrix).
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  const linear = [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
  if (!linear.every(Number.isFinite)) return;
  return hexChannels(linear.map(value => 255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055)));
}

function packagePreview(css: string): Preview | undefined {
  const preview = previewFromCss([css]);
  for (const scheme of schemes) {
    for (const key of swatchKeys) {
      const value = swatchHex(preview[scheme][key]);
      // Context-dependent or unsupported CSS still works in the theme. Its manifest need not have a preview.
      if (!value) return;
      preview[scheme][key] = value;
    }
  }
  return preview;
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
  if (new TextEncoder().encode(css).length > maxThemeCssBytes)
    throw new RangeError('The exported theme.css exceeds 32,768 bytes. Shorten the theme CSS before exporting.');
  const preview = packagePreview(css);
  const manifest: PackageManifest = { name, ...(description ? { description } : {}), schemes: [...schemes], fonts, ...(preview ? { preview } : {}) };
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
  const preview = packagePreview(css);
  const manifest: PackageManifest = { name: 'My design system', description: 'One sentence on how it looks.', schemes: [...schemes],
    fonts: [], ...(preview ? { preview } : {}) };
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
  if (total > maxPackageFontBytes) return fail(`Font files can add up to ${Math.round(maxPackageFontBytes / 1000)} KB in total.`);
  if (typeof css !== 'string') return fail('A design system needs a theme.css file.');
  const checked = validateThemeCss(css);
  if (!checked.ok) return fail('theme.css: ' + checked.error);
  const blocks = readThemeTokens(css);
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
