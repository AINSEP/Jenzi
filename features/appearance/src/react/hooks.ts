import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type RefObject } from 'react';
import { useNativeDialog } from '@jini-ai/ui-kit/react/native';
import type { AppearancePort } from './ports';
import type { AppearanceSettings, AppearanceState, ColorMode } from '../shared/appearance';
import { defaultTheme, isBuiltInTheme, maxThemeCssBytes, validateThemeCss } from '../shared/appearance';
import {
  checkThemePackage, exportPackage as buildPackage, fromBase64, maxManifestBytes, maxPackageFontBytes, previewFromCss, templatePackage,
  toBase64, type PackageManifest,
} from '../shared/theme-package';
import { themePackages } from '../themes';
import { baseTheme, exportThemeCss, getAppearance, readAccent, setAppearance, subscribeAppearance, themeSheets } from './runtime';

/** The live look, shared by the shell and the Appearance page. */
export const useAppearanceState = () => useSyncExternalStore(subscribeAppearance, getAppearance);
/** Color mode for AdminShell's colorScheme. */
export const useColorMode = () => useAppearanceState().mode;
export const modeIcons: Record<ColorMode, string> = { light: 'sun-line', dark: 'moon-line', system: 'computer-line' };

// Follow the scheme AdminShell has painted, including OS changes while the preference is System.
function subscribeColorScheme(listener: () => void) {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-scheme'] });
  return () => observer.disconnect();
}
const readColorScheme = () => document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light';

export function useColorModeToggle(port: Pick<AppearancePort, 'get' | 'set'>) {
  const scheme = useSyncExternalStore(subscribeColorScheme, readColorScheme);
  const { change } = useAppearanceChanges(port);
  const mode = scheme === 'dark' ? 'light' : 'dark';
  return {
    icon: modeIcons[mode],
    label: mode === 'light' ? 'Switch to light mode' : 'Switch to dark mode',
    toggle: () => change({ mode }),
  };
}

/** The accent painted right now, in the active scheme: what the colour well shows when the owner has no pick. */
function subscribeAccent(listener: () => void) {
  const stop = subscribeAppearance(listener);
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-scheme', 'data-jenzi-theme', 'style'] });
  return () => { stop(); observer.disconnect(); };
}
export const useEffectiveAccent = () => useSyncExternalStore(subscribeAccent, readAccent);

/** A horizontal row that scrolls by arrow buttons; reports whether either end is reached. */
export function useCarousel(count: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [ends, setEnds] = useState({ start: true, end: true });
  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    const measure = () => {
      const max = row.scrollWidth - row.clientWidth;
      const next = { start: row.scrollLeft <= 2, end: row.scrollLeft >= max - 2 };
      setEnds(current => current.start === next.start && current.end === next.end ? current : next);
    };
    measure();
    row.addEventListener('scroll', measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => { row.removeEventListener('scroll', measure); observer.disconnect(); };
  }, [count]);
  const step = useCallback((direction: 1 | -1) => {
    const row = ref.current;
    if (!row) return;
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    row.scrollBy({ left: direction * row.clientWidth * 0.8, behavior: smooth ? 'smooth' : 'auto' });
  }, []);
  return { ref, ...ends, step };
}

/** Every design system as a card: its name, one line about it, and its own light and dark colours. */
export function useThemeCards(look: AppearanceState) {
  return look.themes.map(theme => {
    const custom = look.imported.find(item => item.id === theme.id);
    const base = custom?.base ?? (isBuiltInTheme(theme.id) ? theme.id : defaultTheme);
    const builtIn = themePackages[base];
    let preview = custom?.preview ?? builtIn.manifest.preview;
    if (custom && !custom.preview) {
      try { preview = previewFromCss([builtIn.css, custom.css]); } catch { /* Keep the base theme's colours. */ }
    }
    const description = custom ? custom.description || 'Imported theme.css, layered on ' + builtIn.manifest.name : builtIn.manifest.description;
    return { id: theme.id, name: theme.name, description, preview, custom };
  });
}

type PackageFile = { path: string; text?: string; data: Uint8Array | string };
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'design-system';
function download(name: string, data: Uint8Array | string, type: string, delay: number) {
  setTimeout(() => {
    const url = URL.createObjectURL(new Blob([data as BlobPart], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, delay);
}
type DirectoryHandle = {
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{ createWritable(): Promise<{ write(data: BlobPart): Promise<void>; close(): Promise<void> }> }>;
};
/**
 * Save a package as a folder where the browser can pick one; otherwise download each file.
 * Returns a note for the owner, or '' when there is nothing to add.
 */
async function savePackage(name: string, files: PackageFile[]) {
  const picker = (window as { showDirectoryPicker?: (options?: object) => Promise<DirectoryHandle> }).showDirectoryPicker;
  if (picker) {
    let root: DirectoryHandle;
    try { root = await picker({ mode: 'readwrite', id: 'jenzi-design-system' }); } catch { return ''; }
    const folder = await root.getDirectoryHandle(slug(name), { create: true });
    for (const file of files) {
      const parts = file.path.split('/');
      let dir = folder;
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
      const writable = await (await dir.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
      await writable.write(file.data as BlobPart);
      await writable.close();
    }
    return `Saved to the ${slug(name)} folder.`;
  }
  files.forEach((file, index) => download(file.path.split('/').at(-1)!, file.data,
    file.path.endsWith('.json') ? 'application/json' : file.path.endsWith('.css') ? 'text/css' : 'font/woff2', index * 200));
  return files.length > 2 ? 'Downloaded. Put the font files in a fonts folder next to manifest.json.' : '';
}
const packageFiles = (manifest: PackageManifest, css: string, fonts: PackageFile[] = []): PackageFile[] => [
  { path: 'manifest.json', data: JSON.stringify(manifest, null, 2) + '\n' }, { path: 'theme.css', data: css }, ...fonts,
];

/** Read a picked folder or set of files into a package: manifest.json, theme.css and the fonts the manifest lists. */
async function readPackage(list: FileList) {
  const all = Array.from(list);
  const paths = all.map(file => file.webkitRelativePath || file.name);
  // A picked folder arrives as folder/manifest.json; drop that shared top folder.
  const top = paths.every(path => path.includes('/')) ? paths[0].split('/')[0] + '/' : '';
  const byPath = new Map(all.map((file, index) => [top && paths[index].startsWith(top) ? paths[index].slice(top.length) : paths[index], file]));
  const find = (path: string) => byPath.get(path) ?? all.find(file => file.name === path.split('/').at(-1));
  const manifestFile = find('manifest.json');
  if (!manifestFile) throw new Error('A design system package needs a manifest.json. Open “What a design system needs” for the files.');
  const cssFile = find('theme.css');
  if (!cssFile) throw new Error('A design system package needs a theme.css.');
  if (manifestFile.size > maxManifestBytes) throw new Error('manifest.json can be up to 16 KB.');
  if (cssFile.size > maxThemeCssBytes) throw new Error('theme.css can be up to 32 KB.');
  const text = (file: File, label: string) => file.arrayBuffer().then(buffer => {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); } catch { throw new Error(label + ' must be a UTF-8 text file.'); }
  });
  let manifest: unknown;
  try { manifest = JSON.parse(await text(manifestFile, 'manifest.json')); } catch (failure) {
    throw failure instanceof Error && failure.message.includes('UTF-8') ? failure : new Error('manifest.json is not valid JSON.');
  }
  const css = await text(cssFile, 'theme.css');
  const listed = manifest && typeof manifest === 'object' && Array.isArray((manifest as PackageManifest).fonts) ? (manifest as PackageManifest).fonts : [];
  const files: Record<string, Uint8Array> = {};
  let total = 0;
  for (const font of listed) {
    const file = typeof font?.file === 'string' ? find(font.file) : undefined;
    if (!file || files[font.file]) continue;
    total += file.size;
    if (total > maxPackageFontBytes) throw new Error(`Font files can add up to ${Math.round(maxPackageFontBytes / 1000)} KB in total.`);
    files[font.file] = new Uint8Array(await file.arrayBuffer());
  }
  const used = new Set([manifestFile, cssFile, ...listed.map(font => typeof font?.file === 'string' ? find(font.file) : undefined)]);
  const skipped = all.filter(file => !used.has(file) && !/^(?:\.|preview\.)/i.test(file.name)).map(file => file.name);
  return { manifest, css, files, skipped };
}

const message = (error: unknown) => error instanceof Error ? error.message : 'Jenzi could not change the look.';
// A save belongs to the window, not to the Appearance route that started it.
let accentTimer: ReturnType<typeof setTimeout> | undefined;

function useAppearanceChanges(port: Pick<AppearancePort, 'get' | 'set'>) {
  const [error, setError] = useState('');

  async function persist(patch: Partial<AppearanceSettings>) {
    try {
      setAppearance(await port.set(patch));
      setError('');
    } catch (failure) {
      setError(message(failure));
      try { setAppearance(await port.get()); } catch { /* Keep what is shown. */ }
    }
  }
  /** Apply at once so the change is live, then save it for this install. */
  function change(patch: Partial<AppearanceSettings>) {
    if (patch.accent !== undefined) clearTimeout(accentTimer);
    setAppearance({ ...getAppearance(), ...patch }, { cache: false });
    void persist(patch);
  }
  function changeAccent(accent: string) {
    // A colour picker reports every drag step: paint each one, save only where it settles.
    setAppearance({ ...getAppearance(), accent }, { cache: false });
    clearTimeout(accentTimer);
    accentTimer = setTimeout(() => void persist({ accent }), 250);
  }
  return { error, change, changeAccent };
}

export function useAppearance(port: AppearancePort) {
  const look = useAppearanceState();
  const { error, change, changeAccent } = useAppearanceChanges(port);
  const [name, setName] = useState('');
  const [css, setCss] = useState('');
  const [importError, setImportError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<AppearanceState>, onDone?: () => void) {
    if (busy) return;
    setBusy(true);
    try {
      setAppearance(await action());
      setImportError('');
      onDone?.();
    } catch (failure) {
      setImportError(message(failure));
    } finally {
      setBusy(false);
    }
  }
  function importTheme() {
    const checked = validateThemeCss(css);
    if (!checked.ok) {
      setImportError(checked.error);
      return;
    }
    void run(() => port.importTheme({ name: name.trim() || undefined, css }), () => { setCss(''); setName(''); });
  }
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    if (file.size > maxThemeCssBytes) {
      setImportError('Theme CSS can be up to 32 KB.');
      return;
    }
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    } catch {
      setImportError('Theme CSS must be a valid UTF-8 file.');
      return;
    }
    setCss(text);
    if (!name.trim()) setName(file.name.replace(/\.css$/i, '').replace(/^theme$/i, ''));
    setImportError('');
  }
  function duplicate() {
    const active = look.themes.find(theme => theme.id === look.theme);
    setCss(exportThemeCss(look));
    setName((active?.name ?? 'Theme') + ' copy');
    setImportError('');
  }
  function exportTheme() {
    const url = URL.createObjectURL(new Blob([exportThemeCss(look)], { type: 'text/css' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'theme.css';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const remove = (id: string) => run(() => port.remove(id));

  const [packageError, setPackageError] = useState('');
  const [packageNote, setPackageNote] = useState('');
  async function uploadPackage(event: ChangeEvent<HTMLInputElement>) {
    const list = event.currentTarget.files;
    if (!list?.length || busy) return;
    setBusy(true);
    setPackageNote('');
    try {
      const read = await readPackage(list);
      const checked = checkThemePackage(read);
      if (!checked.ok) throw new Error(checked.error);
      const fonts = Object.fromEntries(Object.entries(read.files).map(([path, data]) => [path, toBase64(data)]));
      setAppearance(await port.importTheme({ package: { manifest: read.manifest, css: read.css, fonts } }));
      setPackageError('');
      setPackageNote(checked.value.name + ' added.' + (read.skipped.length ? ' Not used: ' + read.skipped.join(', ') + '.' : ''));
    } catch (failure) {
      setPackageError(message(failure));
    } finally {
      // Clear after reading: the FileList belongs to the input.
      event.target.value = '';
      setBusy(false);
    }
  }
  async function exportDesignSystem() {
    setPackageError('');
    try {
      const custom = look.imported.find(theme => theme.id === look.theme);
      const builtIn = themePackages[baseTheme(look)].manifest;
      const fonts = custom?.fonts?.length ? (await port.fonts(custom.id)).fonts : [];
      const listed = (custom?.fonts ?? []).map(font => ({ ...font, file: 'fonts/' + font.file }));
      const { manifest, css } = buildPackage({ name: custom?.name ?? builtIn.name, description: custom ? custom.description : builtIn.description,
        sheets: themeSheets(look), look, fonts: listed });
      setPackageNote(await savePackage(manifest.name, packageFiles(manifest, css,
        listed.map((font, index) => ({ path: font.file, data: fromBase64(fonts[index]?.data ?? '') })))));
    } catch (failure) {
      setPackageError(message(failure));
    }
  }
  async function downloadTemplate() {
    try {
      const { manifest, css } = templatePackage([themePackages[defaultTheme].css]);
      setPackageNote(await savePackage(manifest.name, packageFiles(manifest, css)));
    } catch (failure) {
      setPackageError(message(failure));
    }
  }

  return {
    look, error, busy, change, changeAccent,
    importer: { name, setName, css, setCss, error: importError, importTheme, upload, duplicate, exportTheme, remove },
    packages: { error: packageError, note: packageNote, upload: uploadPackage, exportDesignSystem, downloadTemplate },
  };
}

/** The guide's modal lifecycle from Jini's native dialog: showModal, Escape, backdrop click, focus return.
 *  The page renders the <dialog> itself, in place, so it gets Jenzi's button and theme rules; the kit's
 *  Dialog facade portals out of the page and appends a second "Close" button. */
type GuideDialog = ReturnType<typeof useNativeDialog> & { bodyRef: RefObject<HTMLDivElement | null> };

export function useGuideDialog(open: boolean, title: string, onClose: () => void, closeLabel: string): GuideDialog {
  const dialog = useNativeDialog({ open, title, onClose, closeLabel, className: 'appearance-guide' });
  const bodyRef = useRef<HTMLDivElement>(null);
  // The dialog stays mounted, so its body keeps the last scroll position. Runs after showModal above,
  // so every opening starts at the first line.
  useLayoutEffect(() => { if (open && bodyRef.current) bodyRef.current.scrollTop = 0; }, [open]);
  return { ...dialog, bodyRef };
}

/** The guide dialog and the jump from the "Add design system" card to the upload panel. */
export function useAddDesignSystem() {
  const [guideOpen, setGuideOpen] = useState(false);
  function focusAdd() {
    const heading = document.getElementById('appearance-add-title');
    heading?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    heading?.focus({ preventScroll: true });
  }
  return { guideOpen, openGuide: () => setGuideOpen(true), closeGuide: () => setGuideOpen(false), focusAdd };
}
