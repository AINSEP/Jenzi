import { randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readFile, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import {
  builtInThemes, defaultAppearance, defaultTheme, isAccent, isBuiltInTheme, isFont, isMode, validateThemeCss,
  type AppearanceSettings, type AppearanceState, type ColorMode, type ImportedTheme,
} from '../shared/appearance.ts';
import {
  backdropSchemes, checkThemePackage, cleanBackdrop, cleanLayout, cleanPreview, exportPackage, fromBase64, isThemeFont, isThemeImage, isWoff2, defaultThemeFontBytes,
  themeFontLimitMessage, themeFrame, maxPackageFontBytes, maxPackageFonts, maxPackageImageBytes, maxPackageTotalFontBytes, toBase64,
} from '../shared/theme-package.ts';

const themeFile = ({ id, file }: { id: string; file: string }) => readFile(new URL(`../themes/${id}/${file}`, import.meta.url));

type Stored = Omit<AppearanceSettings, 'mode'> & { mode?: ColorMode; imported: ImportedTheme[] };
const fail = (message: string): never => { throw new ToolInputError({ message }); };
function configuredBudget(value: string | undefined, fallback: number, ceiling: number) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= ceiling ? parsed : fallback;
}

export function themeFontBudget(value = process.env.JENZI_THEME_FONT_BYTES) {
  return configuredBudget(value, defaultThemeFontBytes, maxPackageTotalFontBytes);
}
const hasCode = ({ error, code }: { error: unknown; code: string }) => (error as NodeJS.ErrnoException)?.code === code;
const entryInfo = (path: string) => lstat(path).catch((error: unknown) => {
  if (!hasCode({ error, code: 'ENOENT' })) throw error;
});
async function fontDirectoryExists(path: string) {
  const info = await entryInfo(path);
  if (info && !info.isDirectory()) fail('Invalid appearance font storage. Expected a real directory, not a symlink.');
  return !!info;
}

const packageFileKinds = {
  font: { tooLarge: 'Font file exceeds ' + maxPackageFontBytes + ' bytes.', maxBytes: maxPackageFontBytes,
    isValid: (_file: string, data: Uint8Array) => isWoff2(data), invalid: ' is not a WOFF2 font file.' },
  picture: { tooLarge: 'Backdrop picture exceeds ' + maxPackageImageBytes + ' bytes.', maxBytes: maxPackageImageBytes,
    isValid: (file: string, data: Uint8Array) => isThemeImage('images/' + file, data, maxPackageImageBytes), invalid: ' does not match its picture type.' },
};
/** `remaining` is what is left of a limit shared by several files, and `totalLimit` says so. */
type PackageFileLimits = { kind: keyof typeof packageFileKinds; remaining?: number; totalLimit?: string };

function decodePackageFile({ path, data, kind, remaining = Infinity, totalLimit = '' }: PackageFileLimits & { path: string; data: unknown }) {
  const unreadable = path + ' is not a readable ' + kind + ' file.';
  if (typeof data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return fail(unreadable);
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  const size = Math.floor((data.length - padding) * 3 / 4);
  if (size > remaining) fail(totalLimit);
  if (size > packageFileKinds[kind].maxBytes) fail(packageFileKinds[kind].tooLarge);
  try { return { data: fromBase64(data), size }; }
  catch { return fail(unreadable); }
}

function decodeThemeFonts(encoded: Record<string, unknown>, fontBytes: number) {
  const files: Record<string, Uint8Array> = Object.create(null);
  let remaining = fontBytes;
  for (const [path, data] of Object.entries(encoded)) {
    const decoded = decodePackageFile({ path, data, kind: 'font', remaining, totalLimit: themeFontLimitMessage(fontBytes) });
    remaining -= decoded.size;
    files[path] = decoded.data;
  }
  return files;
}

function decodeThemePictures(encoded: Record<string, unknown>) {
  const entries = Object.entries(encoded);
  if (entries.length > backdropSchemes.length) fail('A theme package can hold one light and one dark picture.');
  return entries.map(([path, data]) => [path, decodePackageFile({ path, data, kind: 'picture' }).data] as const);
}

// Re-validate on read so a hand-edited file can never inject non-token CSS.
function readImportedThemes(input: Stored['imported'] | undefined): ImportedTheme[] {
  return (Array.isArray(input) ? input : []).filter((theme): theme is ImportedTheme =>
    typeof theme?.id === 'string' && /^custom-[\w-]{1,40}$/.test(theme.id) && typeof theme.name === 'string'
    && isBuiltInTheme(theme.base) && validateThemeCss(theme.css).ok).map(cleanStoredTheme);
}

function cleanStoredFonts(fonts: ImportedTheme['fonts']) {
  if (!Array.isArray(fonts)) return [];
  return fonts.filter(font => /^\d{1,3}\.woff2$/.test(font?.file) && isThemeFont({ ...font, file: 'fonts/' + font.file }))
    .slice(0, maxPackageFonts).map(({ family, weight, style, file }) => ({ family, weight, style, file }));
}

function cleanStoredTheme(theme: ImportedTheme): ImportedTheme {
  const preview = cleanPreview(theme.preview);
  const fonts = cleanStoredFonts(theme.fonts);
  const backdrop = cleanBackdrop(theme.backdrop);
  const layout = cleanLayout(theme.layout);
  return { id: theme.id, name: theme.name, base: theme.base, css: theme.css,
    ...(typeof theme.description === 'string' && theme.description ? { description: theme.description.slice(0, 200) } : {}),
    ...(preview ? { preview } : {}), ...(fonts.length ? { fonts } : {}),
    ...(backdrop ? { backdrop } : {}), ...(layout ? { layout } : {}), ...(theme.layer === true ? { layer: theme.layer } : {}) };
}

/** Pictures are stored as light.webp and dark.webp, whatever the package called them. Both modes may share one. */
function storedPictures(backdrop: ImportedTheme['backdrop'], images: { file: string; data: Uint8Array }[]) {
  if (!backdrop) return { files: [] };
  const files = images.map(({ file, data }) => ({ from: file, data,
    file: (file === backdrop.light ? 'light.' : 'dark.') + file.split('.').at(-1) }));
  const stored = (path: string) => files.find(({ from }) => from === path)!.file;
  return { files, backdrop: { light: stored(backdrop.light), dark: stored(backdrop.dark) } };
}

async function readExpectedFile({ handle, expected, file, kind, remaining = Infinity, totalLimit = '' }: PackageFileLimits & {
  handle: Awaited<ReturnType<typeof open>>; expected: Stats; file: string;
}) {
  const { maxBytes, tooLarge, isValid, invalid } = packageFileKinds[kind];
  const info = await handle.stat();
  if (!info.isFile() || info.ino !== expected.ino || info.dev !== expected.dev) fail('Appearance font storage changed while reading the ' + kind + '.');
  if (info.size > remaining) fail(totalLimit);
  if (info.size > maxBytes) fail(tooLarge);
  // Read at most one byte past the checked size, so a concurrent edit cannot exceed the cap.
  const data = new Uint8Array(info.size + 1);
  let read = 0;
  while (read < data.length) {
    const { bytesRead } = await handle.read(data, read, data.length - read, read);
    if (!bytesRead) break;
    read += bytesRead;
  }
  if (read > remaining) fail(totalLimit);
  const contents = data.subarray(0, read);
  if (read !== info.size || !isValid(file, contents)) fail(file + invalid);
  return { encoded: toBase64(contents), size: read };
}

async function readStoredFile({ dir, file, ...limits }: PackageFileLimits & { dir: string; file: string }) {
  const path = join(dir, file);
  const expected = await entryInfo(path);
  if (!expected?.isFile()) return fail('Invalid appearance font storage. Expected a regular ' + limits.kind + ' file, not a symlink.');
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch((error: unknown) => {
    if (hasCode({ error, code: 'ELOOP' }) || hasCode({ error, code: 'ENOENT' })) return fail('Appearance font storage changed while reading the ' + limits.kind + '.');
    throw error;
  });
  try { return await readExpectedFile({ handle, expected, file, ...limits }); }
  finally { await handle.close(); }
}

/** Per-install look: design system, color mode, font, accent and the owner's imported theme.css files. */
export function createAppearance(dataDir: string, reporter?: Pick<ErrorReporter, 'record'>) {
  let damagedReported = false;
  const fontBytes = themeFontBudget();
  const themeCount = configuredBudget(process.env.JENZI_THEME_COUNT, 256, 1024);
  const filePath = join(dataDir, 'appearance.json');
  // Package fonts and pictures live beside the settings file, one folder per imported design system.
  const fontRoot = join(dataDir, 'appearance-fonts');
  const fontDir = (id: string) => join(fontRoot, id);
  async function read(): Promise<Stored> {
    const text = await readFile(filePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return '{}';
    });
    let raw: Partial<Stored> = {};
    try {
      raw = JSON.parse(text);
      damagedReported = false;
    } catch (error) {
      // The defaults below replace the look, and the next save overwrites the file. The parser would quote it.
      if (!damagedReported) reporter?.record({ error: new Error('The saved appearance settings are damaged.', { cause: { name: (error as Error).name } }),
        step: 'Read appearance settings', operation: 'jenzi.settings' });
      damagedReported = true;
    }
    const imported = readImportedThemes(raw.imported);
    const theme = isBuiltInTheme(raw.theme) || imported.some(item => item.id === raw.theme) ? raw.theme! : defaultAppearance.theme;
    return {
      theme, imported,
      mode: isMode(raw.mode) ? raw.mode : undefined,
      font: isFont(raw.font) ? raw.font : defaultAppearance.font,
      accent: isAccent(raw.accent) ? raw.accent.toLowerCase() : null,
    };
  }
  const state = (stored: Stored): AppearanceState => ({
    ...stored,
    themeFontBytes: fontBytes,
    mode: stored.mode ?? defaultAppearance.mode,
    themes: [...builtInThemes.map(({ id, name }) => ({ id, name, builtIn: true })),
      ...stored.imported.map(({ id, name }) => ({ id, name, builtIn: false }))],
  });
  async function withSettings<T>({ signal, use }: { signal: AbortSignal; use: (stored: Stored) => Promise<T> }) {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    return withFileLock({ lockPath: filePath + '.lock', async run() {
      signal.throwIfAborted();
      return use(await read());
    } });
  }
  async function save(stored: Stored) {
    await writeJsonFileAtomicAsync({ filePath, data: stored }, { mode: 0o600 });
    return state(stored);
  }
  function mutate({ signal, change }: { signal: AbortSignal; change: (stored: Stored) => void | Promise<void> }) {
    return withSettings({ signal, async use(stored) {
      await change(stored);
      signal.throwIfAborted();
      return save(stored);
    } });
  }
  async function addFontRoot() {
    if (!await fontDirectoryExists(fontRoot)) {
      await mkdir(fontRoot, { mode: 0o700 }).catch((error: unknown) => {
        if (!hasCode({ error, code: 'EEXIST' })) throw error;
      });
    }
    if (!await fontDirectoryExists(fontRoot)) fail('Appearance font storage is missing.');
  }
  // Called under the settings lock, for pasted CSS and packages alike.
  async function nextThemeId(stored: Stored, { withFonts = false }: { withFonts?: boolean } = {}): Promise<string> {
    const hasFontRoot = await fontDirectoryExists(fontRoot);
    for (let attempt = 0; attempt < 32; attempt++) {
      const id = 'custom-' + randomUUID().slice(0, 8);
      if (stored.imported.some(theme => theme.id === id)) continue;
      const dir = fontDir(id);
      if (withFonts) {
        try { await mkdir(dir, { mode: 0o700 }); }
        catch (error) { if (hasCode({ error, code: 'EEXIST' })) continue; throw error; }
      } else if (hasFontRoot && await entryInfo(dir)) continue;
      return id;
    }
    return fail('Could not create a unique theme ID. Try importing the theme again.');
  }
  async function deleteFontDir(path: string) {
    if (!await fontDirectoryExists(fontRoot) || !await fontDirectoryExists(path)) return;
    for (const file of await readdir(path)) {
      const info = await entryInfo(join(path, file));
      if (info && !info.isFile()) fail('Invalid appearance font storage. Expected regular files, not symlinks or subdirectories.');
    }
    await rm(path, { recursive: true, force: true });
  }

  async function get() { return state(await read()); }
  function set(input: Record<string, unknown>, signal: AbortSignal) {
    return mutate({ signal, change(stored) {
      const { theme, mode, font, accent } = input;
      if (theme !== undefined) {
        if (!isBuiltInTheme(theme) && !stored.imported.some(item => item.id === theme)) fail('Unknown theme. Use appearance.get to list them.');
        stored.theme = theme as string;
      }
      if (mode !== undefined) stored.mode = isMode(mode) ? mode : fail('Color mode must be light, dark or system.');
      if (font !== undefined) stored.font = isFont(font) ? font : fail('Font must be theme, inter-tight, geist, manrope or dm-sans.');
      if (accent !== undefined) stored.accent = accent === null || accent === '' ? null
        : isAccent(accent) ? accent.toLowerCase() : fail('Accent color must be a hex color such as #c6de4a.');
    } });
  }
  function migrateMode(input: Record<string, unknown>, signal: AbortSignal) {
    const mode = isMode(input.mode) ? input.mode : fail('Invalid legacy color mode.');
    return mutate({ signal, change(stored) { stored.mode ??= mode; } });
  }
  function checkNewTheme({ stored, name }: { stored: Stored; name: string }) {
    if (stored.imported.length >= themeCount) fail('Remove an imported theme before adding another.');
    if (stored.imported.some(item => item.name.toLowerCase() === name.toLowerCase())) fail('A theme with that name already exists. Choose another name.');
  }
  function addTheme({ stored, theme }: { stored: Stored; theme: ImportedTheme }) {
    stored.imported.push(theme);
    stored.theme = theme.id;
  }
  function importTheme(input: Record<string, unknown>, signal: AbortSignal) {
    if (input.package !== undefined) return importPackage(input.package, signal);
    const css = typeof input.css === 'string' ? input.css : '';
    const checked = validateThemeCss(css);
    if (!checked.ok) return fail(checked.error);
    const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 60) : 'Imported theme';
    return mutate({ signal, async change(stored) {
      checkNewTheme({ stored, name });
      const current = stored.imported.find(item => item.id === stored.theme);
      // A pasted theme.css is a layer on the design system that was active when it was imported.
      const base = current?.base ?? (isBuiltInTheme(stored.theme) ? stored.theme : defaultTheme);
      addTheme({ stored, theme: { id: await nextThemeId(stored), name, css, base, layer: true } });
    } });
  }
  /** A whole design system: manifest.json, theme.css and its own WOFF2 fonts and pictures, checked with the same rules as the browser. */
  async function importPackage(upload: unknown, signal: AbortSignal) {
    const raw = (upload && typeof upload === 'object' ? upload : {}) as { manifest?: unknown; css?: unknown; fonts?: unknown; images?: unknown };
    const encoded = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const files = decodeThemeFonts(encoded(raw.fonts), fontBytes);
    for (const [path, data] of decodeThemePictures(encoded(raw.images))) files[path] = data;
    const checked = checkThemePackage({ manifest: raw.manifest, css: raw.css, files }, fontBytes);
    if (!checked.ok) return fail(checked.error);
    const { name, description, preview, css, fonts, images, layout } = checked.value;
    const listed = fonts.map(({ family, weight, style }, index) => ({ family, weight, style, file: index + '.woff2' }));
    const pictures = storedPictures(checked.value.backdrop, images);
    const packed = [...fonts.map(({ data }, index) => ({ file: listed[index].file, data })), ...pictures.files];
    return withSettings({ signal, async use(stored) {
      checkNewTheme({ stored, name });
      let staging: string | undefined, destination: string | undefined;
      try {
        if (packed.length) {
          await addFontRoot();
          staging = await mkdtemp(join(fontRoot, '.staging-'));
          for (const { file, data } of packed) {
            signal.throwIfAborted();
            await writeFile(join(staging, file), data, { flag: 'wx', mode: 0o600 });
          }
        }
        const id = await nextThemeId(stored, { withFonts: !!staging });
        if (staging) {
          const dir = destination = fontDir(id);
          // Windows cannot rename a directory over an existing empty directory.
          // Drop the empty reservation only while holding the settings lock.
          if (process.platform === 'win32') {
            await rmdir(dir);
            destination = undefined;
          }
          await rename(staging, dir);
          staging = undefined;
          destination = dir;
        }
        // A package inherits optional tokens from the default design system.
        addTheme({ stored, theme: { id, name, css, base: defaultTheme,
          ...(description ? { description } : {}), ...(preview ? { preview } : {}), ...(listed.length ? { fonts: listed } : {}),
          ...(pictures.backdrop ? { backdrop: pictures.backdrop } : {}), ...(layout ? { layout } : {}) } });
        signal.throwIfAborted();
        return await save(stored);
      } catch (error) {
        for (const dir of [staging, destination]) {
          if (dir) await deleteFontDir(dir).catch(cleanup => console.error('Could not remove the unfinished theme files.', cleanup));
        }
        throw error;
      }
    } });
  }
  async function storedDir({ id }: ImportedTheme) {
    const dir = fontDir(id);
    if (!await fontDirectoryExists(fontRoot) || !await fontDirectoryExists(dir)) fail('Appearance font storage is missing.');
    return dir;
  }
  /** A package's own pictures as base64, by stored file name. */
  async function loadPictures(theme: ImportedTheme) {
    const images: Record<string, string> = {};
    if (!theme.backdrop) return images;
    const dir = await storedDir(theme);
    for (const file of new Set(Object.values(theme.backdrop))) images[file] = (await readStoredFile({ dir, file, kind: 'picture' })).encoded;
    return images;
  }
  async function loadFonts(theme: ImportedTheme) {
    const entries = theme.fonts ?? [];
    if (!entries.length) return [];
    const dir = await storedDir(theme);
    const fonts = [];
    let remaining = fontBytes;
    for (const font of entries) {
      const { encoded, size } = await readStoredFile({ dir, file: font.file, kind: 'font', remaining, totalLimit: themeFontLimitMessage(fontBytes) });
      remaining -= size;
      fonts.push({ ...font, data: encoded });
    }
    return fonts;
  }
  async function fonts(input: Record<string, unknown>) {
    const theme = (await read()).imported.find(item => item.id === input.id);
    if (!theme) return fail('That theme was removed.');
    return { fonts: (await loadFonts(theme)).map(({ file: _file, ...font }) => font) };
  }
  async function backdrop(input: Record<string, unknown>) {
    const theme = (await read()).imported.find(item => item.id === input.id);
    if (!theme) return fail('That theme was removed.');
    if (!theme.backdrop) return {};
    const images = await loadPictures(theme);
    const url = (file: string) => 'data:image/' + file.split('.').at(-1)!.replace('jpg', 'jpeg') + ';base64,' + images[file];
    return { backdrop: { light: url(theme.backdrop.light), dark: url(theme.backdrop.dark) } };
  }
  /** The active design system as a package, for agents. The browser builds the same package from the same function. */
  async function exportActive() {
    const stored = await read();
    const custom = stored.imported.find(item => item.id === stored.theme);
    const base = custom?.base ?? (isBuiltInTheme(stored.theme) ? stored.theme : defaultTheme);
    const manifest = JSON.parse((await themeFile({ id: base, file: 'manifest.json' })).toString('utf8')) as { name: string; description: string } & Parameters<typeof themeFrame>[1];
    const css = (await themeFile({ id: base, file: 'theme.css' })).toString('utf8');
    const frame = themeFrame(custom, manifest);
    const fonts = (custom?.fonts ?? []).map(font => ({ ...font, file: 'fonts/' + font.file }));
    const build = () => {
      try {
        return exportPackage({ name: custom?.name ?? manifest.name, description: custom ? custom.description : manifest.description,
          sheets: [css, ...(custom ? [custom.css] : [])], look: stored, fonts, ...frame });
      } catch (error) {
        if (error instanceof RangeError) return fail(error.message);
        throw error;
      }
    };
    const pkg = build();
    const bytes = custom ? await loadFonts(custom) : [];
    const images: Record<string, string> = {};
    if (custom?.backdrop) for (const [file, data] of Object.entries(await loadPictures(custom))) images['images/' + file] = data;
    else for (const file of new Set(Object.values(frame.backdrop ?? {}))) images[file] = toBase64(await themeFile({ id: base, file }));
    return { ...pkg, fonts: Object.fromEntries(bytes.map(({ file, data }) => ['fonts/' + file, data])), ...(frame.backdrop ? { images } : {}) };
  }
  function remove(input: Record<string, unknown>, signal: AbortSignal) {
    return withSettings({ signal, async use(stored) {
      const index = stored.imported.findIndex(item => item.id === input.id);
      if (index < 0) fail('That theme was already removed.');
      const removed = stored.imported[index];
      signal.throwIfAborted();
      if (removed.fonts?.length || removed.backdrop) await deleteFontDir(fontDir(removed.id));
      // Once deletion succeeds, finish the settings write even if the request is cancelled.
      stored.imported.splice(index, 1);
      if (stored.theme === removed.id) stored.theme = removed.base;
      return save(stored);
    } });
  }
  return { get, set, migrateMode, importTheme, remove, fonts, backdrop, exportActive };
}
