import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readFile, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import {
  builtInThemes, defaultAppearance, defaultTheme, isAccent, isBuiltInTheme, isFont, isMode, maxImportedThemes, validateThemeCss,
  type AppearanceSettings, type AppearanceState, type ColorMode, type ImportedTheme,
} from '../src/shared/appearance.ts';
import { checkThemePackage, cleanPreview, exportPackage, fromBase64, isThemeFont, isWoff2, maxPackageFontBytes, maxPackageFonts, toBase64 } from '../src/shared/theme-package.ts';

const themeFile = (id: string, file: string) => readFile(new URL(`../src/themes/${id}/${file}`, import.meta.url), 'utf8');

type Stored = Omit<AppearanceSettings, 'mode'> & { mode?: ColorMode; imported: ImportedTheme[] };
const fail = (message: string): never => { throw new ToolInputError({ message }); };
const fontLimit = `Font files can add up to ${Math.round(maxPackageFontBytes / 1000)} KB in total.`;
const hasCode = (error: unknown, code: string) => (error as NodeJS.ErrnoException)?.code === code;
const entryInfo = (path: string) => lstat(path).catch((error: unknown) => {
  if (!hasCode(error, 'ENOENT')) throw error;
});
async function fontDirectoryExists(path: string) {
  const info = await entryInfo(path);
  if (info && !info.isDirectory()) fail('Invalid appearance font storage. Expected a real directory, not a symlink.');
  return !!info;
}

/** Per-install look: design system, color mode, font, accent and the owner's imported theme.css files. */
export function createAppearance(dataDir: string) {
  const filePath = join(dataDir, 'appearance.json');
  // Package fonts live beside the settings file, one folder per imported design system.
  const fontRoot = join(dataDir, 'appearance-fonts');
  const fontDir = (id: string) => join(fontRoot, id);
  async function read(): Promise<Stored> {
    const text = await readFile(filePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return '{}';
    });
    let raw: Partial<Stored> = {};
    try { raw = JSON.parse(text); } catch { /* A damaged file falls back to the defaults below. */ }
    // Re-validate on read so a hand-edited file can never inject non-token CSS.
    const imported = (Array.isArray(raw.imported) ? raw.imported : []).filter((theme): theme is ImportedTheme =>
      typeof theme?.id === 'string' && /^custom-[\w-]{1,40}$/.test(theme.id) && typeof theme.name === 'string'
      && isBuiltInTheme(theme.base) && validateThemeCss(theme.css).ok)
      .map(theme => {
        const preview = cleanPreview(theme.preview);
        const fonts = Array.isArray(theme.fonts) ? theme.fonts
          .filter(font => /^\d{1,2}\.woff2$/.test(font?.file) && isThemeFont({ ...font, file: 'fonts/' + font.file }))
          .slice(0, maxPackageFonts).map(({ family, weight, style, file }) => ({ family, weight, style, file })) : [];
        return { id: theme.id, name: theme.name, base: theme.base, css: theme.css,
          ...(typeof theme.description === 'string' && theme.description ? { description: theme.description.slice(0, 200) } : {}),
          ...(preview ? { preview } : {}), ...(fonts.length ? { fonts } : {}) };
      });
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
    mode: stored.mode ?? defaultAppearance.mode,
    themes: [...builtInThemes.map(({ id, name }) => ({ id, name, builtIn: true })),
      ...stored.imported.map(({ id, name }) => ({ id, name, builtIn: false }))],
  });
  async function withSettings<T>(signal: AbortSignal, use: (stored: Stored) => Promise<T>) {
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
  function mutate(signal: AbortSignal, change: (stored: Stored) => void | Promise<void>) {
    return withSettings(signal, async stored => {
      await change(stored);
      signal.throwIfAborted();
      return save(stored);
    });
  }
  async function addFontRoot() {
    if (!await fontDirectoryExists(fontRoot)) {
      await mkdir(fontRoot, { mode: 0o700 }).catch((error: unknown) => {
        if (!hasCode(error, 'EEXIST')) throw error;
      });
    }
    if (!await fontDirectoryExists(fontRoot)) fail('Appearance font storage is missing.');
  }
  // Called under the settings lock, for pasted CSS and packages alike.
  async function nextThemeId(stored: Stored, withFonts = false): Promise<string> {
    const hasFontRoot = await fontDirectoryExists(fontRoot);
    for (let attempt = 0; attempt < 32; attempt++) {
      const id = 'custom-' + randomUUID().slice(0, 8);
      if (stored.imported.some(theme => theme.id === id)) continue;
      const dir = fontDir(id);
      if (withFonts) {
        try { await mkdir(dir, { mode: 0o700 }); }
        catch (error) { if (hasCode(error, 'EEXIST')) continue; throw error; }
      } else if (hasFontRoot && await entryInfo(dir)) continue;
      return id;
    }
    return fail('Could not create a unique design-system ID. Try importing the theme again.');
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
    return mutate(signal, stored => {
      const { theme, mode, font, accent } = input;
      if (theme !== undefined) {
        if (!isBuiltInTheme(theme) && !stored.imported.some(item => item.id === theme)) fail('Unknown design system. Use appearance.get to list them.');
        stored.theme = theme as string;
      }
      if (mode !== undefined) stored.mode = isMode(mode) ? mode : fail('Color mode must be light, dark or system.');
      if (font !== undefined) stored.font = isFont(font) ? font : fail('Font must be theme, inter-tight, geist, manrope or dm-sans.');
      if (accent !== undefined) stored.accent = accent === null || accent === '' ? null
        : isAccent(accent) ? accent.toLowerCase() : fail('Accent colour must be a hex colour such as #c6de4a.');
    });
  }
  function migrateMode(input: Record<string, unknown>, signal: AbortSignal) {
    const mode = isMode(input.mode) ? input.mode : fail('Invalid legacy color mode.');
    return mutate(signal, stored => { stored.mode ??= mode; });
  }
  function checkNewTheme(stored: Stored, name: string) {
    if (stored.imported.length >= maxImportedThemes) fail('Remove an imported theme before adding another.');
    if (stored.imported.some(item => item.name.toLowerCase() === name.toLowerCase())) fail('A theme with that name already exists. Choose another name.');
  }
  function addTheme(stored: Stored, theme: ImportedTheme) {
    stored.imported.push(theme);
    stored.theme = theme.id;
  }
  function importTheme(input: Record<string, unknown>, signal: AbortSignal) {
    if (input.package !== undefined) return importPackage(input.package, signal);
    const css = typeof input.css === 'string' ? input.css : '';
    const checked = validateThemeCss(css);
    if (!checked.ok) return fail(checked.error);
    const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 60) : 'Imported theme';
    return mutate(signal, async stored => {
      checkNewTheme(stored, name);
      const current = stored.imported.find(item => item.id === stored.theme);
      // A pasted theme.css is a layer on the design system that was active when it was imported.
      const base = current?.base ?? (isBuiltInTheme(stored.theme) ? stored.theme : defaultTheme);
      addTheme(stored, { id: await nextThemeId(stored), name, css, base });
    });
  }
  /** A whole design system: manifest.json, theme.css and its own WOFF2 fonts, checked with the same rules as the browser. */
  async function importPackage(upload: unknown, signal: AbortSignal) {
    const raw = (upload && typeof upload === 'object' ? upload : {}) as { manifest?: unknown; css?: unknown; fonts?: unknown };
    const encoded = raw.fonts && typeof raw.fonts === 'object' ? raw.fonts as Record<string, unknown> : {};
    const files: Record<string, Uint8Array> = Object.create(null);
    let total = 0;
    for (const [path, data] of Object.entries(encoded)) {
      if (typeof data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return fail(path + ' is not a readable font file.');
      const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
      total += Math.floor((data.length - padding) * 3 / 4);
      if (total > maxPackageFontBytes) fail(fontLimit);
      try { files[path] = fromBase64(data); }
      catch { return fail(path + ' is not a readable font file.'); }
    }
    const checked = checkThemePackage({ manifest: raw.manifest, css: raw.css, files });
    if (!checked.ok) return fail(checked.error);
    const { name, description, preview, css, fonts } = checked.value;
    const listed = fonts.map(({ family, weight, style }, index) => ({ family, weight, style, file: index + '.woff2' }));
    return withSettings(signal, async stored => {
      checkNewTheme(stored, name);
      let staging: string | undefined, destination: string | undefined;
      try {
        if (fonts.length) {
          await addFontRoot();
          staging = await mkdtemp(join(fontRoot, '.staging-'));
          for (const [index, font] of fonts.entries()) {
            signal.throwIfAborted();
            await writeFile(join(staging, listed[index].file), font.data, { flag: 'wx', mode: 0o600 });
          }
        }
        const id = await nextThemeId(stored, !!staging);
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
        addTheme(stored, { id, name, css, base: defaultTheme,
          ...(description ? { description } : {}), ...(preview ? { preview } : {}), ...(listed.length ? { fonts: listed } : {}) });
        signal.throwIfAborted();
        return await save(stored);
      } catch (error) {
        try { if (staging) await deleteFontDir(staging); }
        finally { if (destination) await deleteFontDir(destination); }
        throw error;
      }
    });
  }
  async function loadFonts(theme: ImportedTheme) {
    const entries = theme.fonts ?? [];
    if (!entries.length) return [];
    const dir = fontDir(theme.id);
    if (!await fontDirectoryExists(fontRoot) || !await fontDirectoryExists(dir)) fail('Appearance font storage is missing.');
    const fonts = [];
    let remaining = maxPackageFontBytes;
    for (const font of entries) {
      const path = join(dir, font.file);
      const expected = await entryInfo(path);
      if (!expected?.isFile()) return fail('Invalid appearance font storage. Expected a regular font file, not a symlink.');
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch((error: unknown) => {
        if (hasCode(error, 'ELOOP') || hasCode(error, 'ENOENT')) return fail('Appearance font storage changed while reading the font.');
        throw error;
      });
      try {
        const info = await handle.stat();
        if (!info.isFile() || info.ino !== expected.ino || info.dev !== expected.dev) fail('Appearance font storage changed while reading the font.');
        if (info.size > remaining) fail(fontLimit);
        // Read at most one byte past the checked size, so a concurrent edit cannot exceed the cap.
        const data = new Uint8Array(info.size + 1);
        let read = 0;
        while (read < data.length) {
          const { bytesRead } = await handle.read(data, read, data.length - read, read);
          if (!bytesRead) break;
          read += bytesRead;
        }
        if (read > remaining) fail(fontLimit);
        if (read !== info.size || !isWoff2(data.subarray(0, read))) fail(font.file + ' is not a WOFF2 font file.');
        remaining -= read;
        fonts.push({ ...font, data: toBase64(data.subarray(0, read)) });
      } finally { await handle.close(); }
    }
    return fonts;
  }
  async function fonts(input: Record<string, unknown>) {
    const theme = (await read()).imported.find(item => item.id === input.id);
    if (!theme) return fail('That theme was removed.');
    return { fonts: (await loadFonts(theme)).map(({ file: _file, ...font }) => font) };
  }
  /** The active design system as a package, for agents. The browser builds the same package from the same function. */
  async function exportActive() {
    const stored = await read();
    const custom = stored.imported.find(item => item.id === stored.theme);
    const base = custom?.base ?? (isBuiltInTheme(stored.theme) ? stored.theme : defaultTheme);
    const manifest = JSON.parse(await themeFile(base, 'manifest.json')) as { name: string; description: string };
    const css = await themeFile(base, 'theme.css');
    const fonts = (custom?.fonts ?? []).map(font => ({ ...font, file: 'fonts/' + font.file }));
    const build = () => {
      try {
        return exportPackage({ name: custom?.name ?? manifest.name, description: custom ? custom.description : manifest.description,
          sheets: [css, ...(custom ? [custom.css] : [])], look: stored, fonts });
      } catch (error) {
        if (error instanceof RangeError) return fail(error.message);
        throw error;
      }
    };
    const pkg = build();
    const bytes = custom ? await loadFonts(custom) : [];
    return { ...pkg, fonts: Object.fromEntries(bytes.map(({ file, data }) => ['fonts/' + file, data])) };
  }
  function remove(input: Record<string, unknown>, signal: AbortSignal) {
    return withSettings(signal, async stored => {
      const index = stored.imported.findIndex(item => item.id === input.id);
      if (index < 0) fail('That theme was already removed.');
      const removed = stored.imported[index];
      signal.throwIfAborted();
      if (removed.fonts?.length) await deleteFontDir(fontDir(removed.id));
      // Once deletion succeeds, finish the settings write even if the request is cancelled.
      stored.imported.splice(index, 1);
      if (stored.theme === removed.id) stored.theme = defaultAppearance.theme;
      return save(stored);
    });
  }
  return { get, set, migrateMode, importTheme, remove, fonts, exportActive };
}
