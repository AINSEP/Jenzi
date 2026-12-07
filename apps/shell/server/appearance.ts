import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import {
  builtInThemes, defaultAppearance, defaultTheme, isAccent, isBuiltInTheme, isFont, isMode, maxImportedThemes, validateThemeCss,
  type AppearanceSettings, type AppearanceState, type ColorMode, type ImportedTheme,
} from '../src/shared/appearance.ts';

type Stored = Omit<AppearanceSettings, 'mode'> & { mode?: ColorMode; imported: ImportedTheme[] };
const fail = (message: string): never => { throw new ToolInputError({ message }); };

/** Per-install look: design system, color mode, font, accent and the owner's imported theme.css files. */
export function createAppearance(dataDir: string) {
  const filePath = join(dataDir, 'appearance.json');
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
      && isBuiltInTheme(theme.base) && validateThemeCss(theme.css).ok);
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
  function importTheme(input: Record<string, unknown>, signal: AbortSignal) {
    const css = typeof input.css === 'string' ? input.css : '';
    const checked = validateThemeCss(css);
    if (!checked.ok) return fail(checked.error);
    const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 60) : 'Imported theme';
    return mutate(signal, stored => {
      if (stored.imported.length >= maxImportedThemes) fail('Remove an imported theme before adding another.');
      if (stored.imported.some(item => item.name.toLowerCase() === name.toLowerCase())) fail('A theme with that name already exists. Choose another name.');
      const current = stored.imported.find(item => item.id === stored.theme);
      const base = current?.base ?? (isBuiltInTheme(stored.theme) ? stored.theme : defaultTheme);
      const id = 'custom-' + randomUUID().slice(0, 8);
      stored.imported.push({ id, name, base, css });
      stored.theme = id;
    });
  }
  function remove(input: Record<string, unknown>, signal: AbortSignal) {
    return mutate(signal, stored => {
      const index = stored.imported.findIndex(item => item.id === input.id);
      if (index < 0) fail('That theme was already removed.');
      const [removed] = stored.imported.splice(index, 1);
      if (stored.theme === removed.id) stored.theme = defaultAppearance.theme;
    });
  }
  return { get, set, migrateMode, importTheme, remove };
}
