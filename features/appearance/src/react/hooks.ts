import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type RefObject } from 'react';
import { resolveActiveTabId } from '@jini-ai/core/text';
import { isThemeFont, maxPackageFonts } from '@jini-ai/theming';
import { useNativeDialog } from '@jini-ai/ui-kit/react/native';
import type { AppearancePort } from './ports';
import type { AppearanceSettings, AppearanceState, ColorMode } from '../shared/appearance';
import { defaultTheme, isBuiltInTheme, maxThemeCssBytes, validateThemeCss } from '../shared/appearance';
import {
  checkThemePackage, exportPackage as buildPackage, fromBase64, listedPictures, maxManifestBytes, maxPackageFontBytes, maxPackageImageBytes, defaultThemeFontBytes, themeFontLimitMessage, previewFromCss, templatePackage,
  themeFrame, toBase64, type PackageManifest, type ThemeFont,
} from '../shared/theme-package';
import { themePackages } from '../themes';
import { baseTheme, changeAppearance, exportThemeCss, getAppearance, getReadError, readAccent, subscribeAppearance, themeLayout, themeSheets, updateAppearance } from './runtime';

/** The live look, shared by the shell and the Appearance page. */
export const useAppearanceState = () => useSyncExternalStore(subscribeAppearance, getAppearance);
/** Color mode for AdminShell's colorScheme. */
export const useColorMode = () => useAppearanceState().mode;
/** True when the active theme floats its navigation as an icon pill. */
export const usePillNavigation = () => themeLayout(useAppearanceState()).navigation === 'pill';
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

export const appearanceTabs = [
  { id: 'ui', label: 'UI', icon: 'layout-line' },
  { id: 'themes', label: 'Themes', icon: 'palette-line' },
  { id: 'files', label: 'Theme files', icon: 'file-code-line' },
] as const;

/** The tab named in the page address; the host writes a chosen tab back there. */
export function useAppearanceTabs(requestedTab: string | null | undefined, onTabChange: (tab: string) => void) {
  const tab = resolveActiveTabId({ tabId: requestedTab, validIds: appearanceTabs.map(item => item.id), defaultId: 'ui' });
  const selectTab = (next: string) => { if (next !== tab) onTabChange(next); };
  return { tab, selectTab };
}

/** Every theme as a card: its name, one line about it, and its own light and dark colours. */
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
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'theme';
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
  files.forEach((file, index) => download(file.path.split('/').at(-1)!, file.data, fileTypes[file.path.split('.').at(-1)!], index * 200));
  const folders = Object.entries(folderNotes).flatMap(([folder, note]) => files.some(file => file.path.startsWith(folder)) ? [note] : []);
  return folders.length ? `Downloaded. Put ${folders.join(' and ')} next to manifest.json.` : '';
}
const fileTypes: Record<string, string> = { json: 'application/json', css: 'text/css', woff2: 'font/woff2',
  webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const folderNotes = { 'fonts/': 'the font files in a fonts folder', 'images/': 'the pictures in an images folder' };
const packageFiles = (manifest: PackageManifest, css: string, extra: PackageFile[] = []): PackageFile[] => [
  { path: 'manifest.json', data: JSON.stringify(manifest, null, 2) + '\n' }, { path: 'theme.css', data: css }, ...extra,
];

/** The bytes behind a theme's pictures, under the paths its exported manifest names. */
async function pictureFiles(paths: { light: string; dark: string } | undefined, urls: { light: string; dark: string } | undefined) {
  if (!paths || !urls) return [];
  const sources = new Map([[paths.light, urls.light], [paths.dark, urls.dark]]);
  return Promise.all(Array.from(sources, async ([path, url]): Promise<PackageFile> => {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Jenzi could not read the theme’s pictures. Try again.');
    return { path, data: new Uint8Array(await response.arrayBuffer()) };
  }));
}

function packageUploadPaths(all: File[]) {
  const folder = all.every(file => file.webkitRelativePath);
  const top = folder ? all[0].webkitRelativePath.split('/')[0] + '/' : '';
  const loose = all.filter(file => !file.webkitRelativePath);
  // A picked folder arrives as folder/manifest.json; drop that shared top folder.
  const byPath = new Map(all.map(file => [
    file.webkitRelativePath ? file.webkitRelativePath.slice(top.length) : file.name, file,
  ]));
  return { folder, find: (path: string) => byPath.get(path) ?? loose.find(file => file.name === path.split('/').at(-1)) };
}

function canSkipMissingFont(font: ThemeFont) {
  // Keep malformed entries for the shared validator. Jini accepts the manifest's optional font defaults.
  const weight = font.weight ?? '400';
  return isThemeFont({ ...font, weight: typeof weight === 'number' ? String(weight) : weight, style: font.style ?? 'normal' });
}

async function readPackageFonts(listed: ThemeFont[], find: (path: string) => File | undefined, fontBytes: number, folder: boolean) {
  const files: Record<string, Uint8Array> = {};
  const used = new Set<File>();
  const missing = new Set<ThemeFont>();
  const maySkip = folder && listed.length <= maxPackageFonts;
  let total = 0;
  for (const font of listed) {
    const file = typeof font?.file === 'string' ? find(font.file) : undefined;
    if (!file) {
      if (maySkip && font && canSkipMissingFont(font)) missing.add(font);
      continue;
    }
    used.add(file);
    if (Object.hasOwn(files, font.file)) continue;
    total += file.size;
    if (file.size > maxPackageFontBytes) throw new Error('Font file exceeds ' + maxPackageFontBytes + ' bytes.');
    if (total > fontBytes) throw new Error(themeFontLimitMessage(fontBytes));
    files[font.file] = new Uint8Array(await file.arrayBuffer());
  }
  return { files, used, missing };
}

/** Pictures the package lacks are left out here; the package check names them. */
async function readPackagePictures(manifest: unknown, find: (path: string) => File | undefined) {
  const images: Record<string, Uint8Array> = {};
  const used: File[] = [];
  for (const path of listedPictures(manifest)) {
    const file = find(path);
    if (!file) continue;
    used.push(file);
    if (file.size > maxPackageImageBytes) throw new Error(path + ' exceeds ' + maxPackageImageBytes + ' bytes.');
    images[path] = new Uint8Array(await file.arrayBuffer());
  }
  return { images, used };
}

/** Read a picked folder or set of files into a package: manifest.json, theme.css and the fonts and pictures the manifest lists. */
async function readPackage(list: FileList, fontBytes: number) {
  const all = Array.from(list);
  const { folder, find } = packageUploadPaths(all);
  const manifestFile = find('manifest.json');
  if (!manifestFile) throw new Error('A theme package needs a manifest.json. Open “What a theme needs” for the files.');
  const cssFile = find('theme.css');
  if (!cssFile) throw new Error('A theme package needs a theme.css.');
  if (manifestFile.size > maxManifestBytes) throw new Error('manifest.json can be up to ' + maxManifestBytes + ' bytes.');
  if (cssFile.size > maxThemeCssBytes) throw new Error('theme.css can be up to ' + maxThemeCssBytes + ' bytes.');
  const text = (file: File, label: string) => file.arrayBuffer().then(buffer => {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); } catch { throw new Error(label + ' must be a UTF-8 text file.'); }
  });
  let manifest: unknown;
  try { manifest = JSON.parse(await text(manifestFile, 'manifest.json')); } catch (failure) {
    throw failure instanceof Error && failure.message.includes('UTF-8') ? failure : new Error('manifest.json is not valid JSON.');
  }
  const css = await text(cssFile, 'theme.css');
  const listed = manifest && typeof manifest === 'object' && Array.isArray((manifest as PackageManifest).fonts) ? (manifest as PackageManifest).fonts : [];
  const { files, used, missing } = await readPackageFonts(listed, find, fontBytes, folder);
  const pictures = await readPackagePictures(manifest, find);
  if (missing.size) manifest = { ...manifest as PackageManifest, fonts: listed.filter(font => !missing.has(font)) };
  for (const file of [manifestFile, cssFile, ...pictures.used]) used.add(file);
  const skipped = all.filter(file => !used.has(file) && !/^(?:\.|preview\.)/i.test(file.name)).map(file => file.name);
  skipped.push(...Array.from(missing, font => font.file));
  return { manifest, css, fonts: files, images: pictures.images, skipped };
}

const encodeFiles = (files: Record<string, Uint8Array>) =>
  Object.fromEntries(Object.entries(files).map(([path, data]) => [path, toBase64(data)]));
const message = (error: unknown) => error instanceof Error ? error.message : 'Jenzi could not change the look.';

function useAppearanceChanges(port: Pick<AppearancePort, 'get' | 'set'>) {
  const [error, setError] = useState('');
  const report = (failure?: unknown) => setError(failure === undefined ? '' : message(failure));
  const change = (patch: Partial<AppearanceSettings>) => changeAppearance(port, patch, report);
  const changeAccent = (accent: string) => changeAppearance(port, { accent }, report, { debounceAccent: true });
  return { error, change, changeAccent };
}

export function useAppearance(port: AppearancePort) {
  const look = useAppearanceState();
  const { error: saveError, change, changeAccent } = useAppearanceChanges(port);
  const readError = useSyncExternalStore(subscribeAppearance, getReadError);
  const error = saveError || readError;
  // An upload names the theme after its file, unless the person has typed a name of their own.
  const [themeName, setThemeName] = useState({ value: '', typed: false });
  const setName = (value: string) => setThemeName({ value, typed: value.trim() !== '' });
  const fillName = (value: string) => setThemeName({ value, typed: false });
  const [css, setCss] = useState('');
  // An upload can finish after another file selection or an edit has replaced it.
  const cssChoice = useRef(0);
  const editCss = (value: string) => { cssChoice.current++; setCss(value); };
  // `badFile` marks a refusal of the theme.css itself, as opposed to a name clash or a failed save.
  const [importError, setImportError] = useState({ detail: '', badFile: false });
  const refuseFile = (detail: string) => setImportError({ detail, badFile: true });
  const reportImport = (detail: string) => setImportError({ detail, badFile: false });
  const [busy, setBusy] = useState(false);
  const [packageError, setPackageError] = useState('');
  const [packageNote, setPackageNote] = useState('');

  async function run(action: () => Promise<AppearanceState>, onDone?: () => void, report = reportImport) {
    if (busy) return;
    setBusy(true);
    try {
      await updateAppearance(action);
      report('');
      onDone?.();
    } catch (failure) {
      report(message(failure));
    } finally {
      setBusy(false);
    }
  }
  function importTheme() {
    const checked = validateThemeCss(css);
    if (!checked.ok) {
      refuseFile(checked.error);
      return;
    }
    void run(() => port.importTheme({ name: themeName.value.trim() || undefined, css }), () => { editCss(''); fillName(''); });
  }
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    const choice = ++cssChoice.current;
    if (file.size > maxThemeCssBytes) {
      refuseFile('Theme CSS can be up to ' + maxThemeCssBytes + ' bytes.');
      return;
    }
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    } catch {
      if (choice === cssChoice.current) refuseFile('Theme CSS must be a valid UTF-8 file.');
      return;
    }
    if (choice !== cssChoice.current) return;
    setCss(text);
    const fileName = file.name.replace(/\.css$/i, '').replace(/^theme$/i, '');
    setThemeName(current => current.typed ? current : { value: fileName, typed: false });
    reportImport('');
  }
  function duplicate() {
    const active = look.themes.find(theme => theme.id === look.theme);
    editCss(exportThemeCss(look));
    fillName((active?.name ?? 'Theme') + ' copy');
    reportImport('');
  }
  function exportTheme() {
    const url = URL.createObjectURL(new Blob([exportThemeCss(look)], { type: 'text/css' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'theme.css';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const remove = (id: string) => run(() => port.remove(id), undefined, setPackageError);

  async function uploadPackage(event: ChangeEvent<HTMLInputElement>) {
    const list = event.currentTarget.files;
    if (!list?.length || busy) return;
    setBusy(true);
    setPackageNote('');
    try {
      const fontBytes = look.themeFontBytes ?? defaultThemeFontBytes;
      const read = await readPackage(list, fontBytes);
      const { manifest, css } = read;
      const checked = checkThemePackage({ manifest, css, files: { ...read.fonts, ...read.images } }, fontBytes);
      if (!checked.ok) throw new Error(checked.error);
      await updateAppearance(() => port.importTheme({ package: { manifest, css, fonts: encodeFiles(read.fonts), images: encodeFiles(read.images) } }));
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
      const base = themePackages[baseTheme(look)];
      const builtIn = base.manifest;
      const frame = themeFrame(custom, builtIn);
      const urls = custom?.backdrop ? (await port.backdrop(custom.id)).backdrop : base.backdrop;
      const fonts = custom?.fonts?.length ? (await port.fonts(custom.id)).fonts : [];
      const listed = (custom?.fonts ?? []).map(font => ({ ...font, file: 'fonts/' + font.file }));
      const { manifest, css } = buildPackage({ name: custom?.name ?? builtIn.name, description: custom ? custom.description : builtIn.description,
        sheets: themeSheets(look), look, fonts: listed, ...frame });
      setPackageNote(await savePackage(manifest.name, packageFiles(manifest, css, [
        ...listed.map((font, index) => ({ path: font.file, data: fromBase64(fonts[index]?.data ?? '') })),
        ...await pictureFiles(frame.backdrop, urls),
      ])));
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
    importer: { name: themeName.value, setName, css, setCss: editCss, error: importError, importTheme, upload, duplicate, exportTheme, remove },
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

export function useThemeGuide() {
  const [guideOpen, setGuideOpen] = useState(false);
  return { guideOpen, openGuide: () => setGuideOpen(true), closeGuide: () => setGuideOpen(false) };
}
