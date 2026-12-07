import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import {
  builtInThemes, defaultAppearance, defaultTheme, isAccent, isBuiltInTheme, isFont, isMode, maxImportedThemes, validateThemeCss,
  type AppearanceSettings, type AppearanceState, type ColorMode, type ImportedTheme,
} from '../src/shared/appearance.ts';
import { checkThemePackage, exportPackage, fromBase64, isPreview, isThemeFont, maxPackageFontBytes, toBase64 } from '../src/shared/theme-package.ts';

const themeFile = (id: string, file: string) => readFile(new URL(`../src/themes/${id}/${file}`, import.meta.url), 'utf8');

type Stored = Omit<AppearanceSettings, 'mode'> & { mode?: ColorMode; imported: ImportedTheme[] };
const fail = (message: string): never => { throw new ToolInputError({ message }); };

/** Per-install look: design system, color mode, font, accent and the owner's imported theme.css files. */
export function createAppearance(dataDir: string) {
  const filePath = join(dataDir, 'appearance.json');
  // Package fonts live beside the settings file, one folder per imported design system.
  const fontDir = (id: string) => join(dataDir, 'appearance-fonts', id);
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
      .map(theme => ({ id: theme.id, name: theme.name, base: theme.base, css: theme.css,
        ...(typeof theme.description === 'string' && theme.description ? { description: theme.description.slice(0, 200) } : {}),
        ...(isPreview(theme.preview) ? { preview: theme.preview } : {}),
        ...(Array.isArray(theme.fonts) && theme.fonts.length ? { fonts: theme.fonts.filter(font => /^\d{1,2}\.woff2$/.test(font?.file) && isThemeFont({ ...font, file: 'fonts/' + font.file })).slice(0, 8) } : {}) }));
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
  async function mutate(signal: AbortSignal, change: (stored: Stored) => void) {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    return withFileLock({ lockPath: filePath + '.lock', async run() {
      signal.throwIfAborted();
      const stored = await read();
      change(stored);
      signal.throwIfAborted();
      await writeJsonFileAtomicAsync({ filePath, data: stored }, { mode: 0o600 });
      return state(stored);
    } });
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
  function addTheme(stored: Stored, theme: Omit<ImportedTheme, 'id' | 'base'> & { id: string }, base: ImportedTheme['base']) {
    if (stored.imported.length >= maxImportedThemes) fail('Remove an imported theme before adding another.');
    if (stored.imported.some(item => item.name.toLowerCase() === theme.name.toLowerCase())) fail('A theme with that name already exists. Choose another name.');
    stored.imported.push({ ...theme, base });
    stored.theme = theme.id;
  }
  function importTheme(input: Record<string, unknown>, signal: AbortSignal) {
    if (input.package !== undefined) return importPackage(input.package, signal);
    const css = typeof input.css === 'string' ? input.css : '';
    const checked = validateThemeCss(css);
    if (!checked.ok) return fail(checked.error);
    const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 60) : 'Imported theme';
    return mutate(signal, stored => {
      const current = stored.imported.find(item => item.id === stored.theme);
      // A pasted theme.css is a layer on the design system that was active when it was imported.
      addTheme(stored, { id: 'custom-' + randomUUID().slice(0, 8), name, css }, current?.base ?? (isBuiltInTheme(stored.theme) ? stored.theme : defaultTheme));
    });
  }
  /** A whole design system: manifest.json, theme.css and its own WOFF2 fonts, checked with the same rules as the browser. */
  async function importPackage(upload: unknown, signal: AbortSignal) {
    const raw = (upload && typeof upload === 'object' ? upload : {}) as { manifest?: unknown; css?: unknown; fonts?: unknown };
    const encoded = raw.fonts && typeof raw.fonts === 'object' ? raw.fonts as Record<string, unknown> : {};
    const files: Record<string, Uint8Array> = {};
    let total = 0;
    for (const [path, data] of Object.entries(encoded)) {
      if (typeof data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) fail(path + ' is not a readable font file.');
      total += Math.floor((data as string).length * 3 / 4);
      if (total > maxPackageFontBytes + 4) fail(`Font files can add up to ${Math.round(maxPackageFontBytes / 1000)} KB in total.`);
      files[path] = fromBase64(data as string);
    }
    const checked = checkThemePackage({ manifest: raw.manifest, css: raw.css, files });
    if (!checked.ok) return fail(checked.error);
    const { name, description, preview, css, fonts } = checked.value;
    const id = 'custom-' + randomUUID().slice(0, 8);
    const stored = fonts.map((font, index) => ({ family: font.family, weight: font.weight, style: font.style, file: index + '.woff2' }));
    if (fonts.length) {
      await mkdir(fontDir(id), { recursive: true, mode: 0o700 });
      await Promise.all(fonts.map((font, index) => writeFile(join(fontDir(id), stored[index].file), font.data, { mode: 0o600 })));
    }
    try {
      // A package is a whole design system, so anything optional it leaves out comes from the default one.
      return await mutate(signal, current => addTheme(current, { id, name, css,
        ...(description ? { description } : {}), ...(preview ? { preview } : {}), ...(stored.length ? { fonts: stored } : {}) }, defaultTheme));
    } catch (error) {
      await rm(fontDir(id), { recursive: true, force: true });
      throw error;
    }
  }
  async function fonts(input: Record<string, unknown>) {
    const theme = (await read()).imported.find(item => item.id === input.id);
    if (!theme) return fail('That theme was removed.');
    return { fonts: await Promise.all((theme.fonts ?? []).map(async font => ({ family: font.family, weight: font.weight, style: font.style,
      data: toBase64(await readFile(join(fontDir(theme.id), font.file))) }))) };
  }
  /** The active design system as a package, for agents. The browser builds the same package from the same function. */
  async function exportActive() {
    const stored = await read();
    const custom = stored.imported.find(item => item.id === stored.theme);
    const base = custom?.base ?? (isBuiltInTheme(stored.theme) ? stored.theme : defaultTheme);
    const manifest = JSON.parse(await themeFile(base, 'manifest.json')) as { name: string; description: string };
    return exportPackage({ name: custom?.name ?? manifest.name, description: custom ? custom.description : manifest.description,
      sheets: [await themeFile(base, 'theme.css'), ...(custom ? [custom.css] : [])], look: stored,
      fonts: (custom?.fonts ?? []).map(font => ({ ...font, file: 'fonts/' + font.file })) });
  }
  function remove(input: Record<string, unknown>, signal: AbortSignal) {
    return mutate(signal, stored => {
      const index = stored.imported.findIndex(item => item.id === input.id);
      if (index < 0) fail('That theme was already removed.');
      const [removed] = stored.imported.splice(index, 1);
      if (stored.theme === removed.id) stored.theme = defaultAppearance.theme;
    }).then(async next => {
      if (typeof input.id === 'string' && /^custom-[\w-]{1,40}$/.test(input.id)) await rm(fontDir(input.id), { recursive: true, force: true });
      return next;
    });
  }
  return { get, set, migrateMode, importTheme, remove, fonts, exportActive };
}
