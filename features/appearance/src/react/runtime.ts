import { subscribeToContentRefresh } from '@jini-ai/admin/shell/lib/content-refresh-bus';
import type { AppearancePort } from './ports';
import {
  accentInk, builtInThemes, defaultAppearance, defaultTheme, fonts, isAccent, isBuiltInTheme, isFont, isMode, splitThemeCss, validateThemeCss,
  type AppearanceSettings, type AppearanceState, type BuiltInThemeId, type ImportedTheme,
} from '../shared/appearance';
import { composeThemeCss } from '../shared/theme-package';
import { themePackages, type ThemeLayout } from '../themes';
import { localFontCss } from '../themes/fonts';
import { jiniFallbackCss } from '../themes/jini-fallback';
import softDay from '../themes/glass/images/day-soft.webp';
import softNight from '../themes/glass/images/night-soft.webp';

declare const __PREBLURRED_WALLPAPER__: boolean;

/**
 * Applies the look outside React so it can paint before the first render, on the preview
 * route too. The built-in theme.css and an imported one each get their own <style> at the
 * end of <head> so their tokens win. Every built-in font is self-hosted (themes/fonts.ts), so
 * nothing here reaches the network. An imported theme's Google Fonts @import loads only after
 * window load. Font and accent choices are inline on <html>, so they beat any theme.
 */
const cacheKey = 'jenzi-appearance';
const legacyModeKey = 'jenzi-shell-color-scheme';
const fallback: AppearanceState = {
  ...defaultAppearance, imported: [],
  themes: builtInThemes.map(({ id, name }) => ({ id, name, builtIn: true })),
};
const listeners = new Set<() => void>();
let state = readCache();
let booted = false;
let transport: Pick<AppearancePort, 'get' | 'migrateMode' | 'fonts' | 'backdrop'>;

function readCache(): AppearanceState {
  try {
    const raw = JSON.parse(localStorage.getItem(cacheKey) ?? 'null') as AppearanceState | null;
    if (raw && isMode(raw.mode) && isFont(raw.font) && Array.isArray(raw.imported) && Array.isArray(raw.themes))
      return { ...raw, accent: isAccent(raw.accent) ? raw.accent : null };
    const legacy = localStorage.getItem(legacyModeKey);
    return isMode(legacy) ? { ...fallback, mode: legacy } : fallback;
  } catch {
    return fallback;
  }
}

function sheet(id: string) {
  let element = document.getElementById(id) as HTMLStyleElement | null;
  if (!element) {
    element = document.createElement('style');
    element.id = id;
  }
  // Re-append so a stylesheet a lazy route added later never lands after the theme.
  if (element !== document.head.lastElementChild) document.head.append(element);
  return element;
}

export function baseTheme(look: AppearanceState): BuiltInThemeId {
  if (isBuiltInTheme(look.theme)) return look.theme;
  return look.imported.find(theme => theme.id === look.theme)?.base ?? defaultTheme;
}

/** The theme folder that is active, when it is one the owner added. It brings its own picture and shell
 *  layout; a theme.css layer keeps its base's. */
function ownPackage(look: AppearanceState) {
  const custom = look.imported.find(theme => theme.id === look.theme);
  return custom?.layer ? undefined : custom;
}

const noLayout: ThemeLayout = {};
export function themeLayout(look: AppearanceState): ThemeLayout {
  const own = ownPackage(look);
  return (own ? own.layout : themePackages[baseTheme(look)].manifest.layout) ?? noLayout;
}

const applyAfterLoad = () => apply(state);

function apply(look: AppearanceState) {
  // An imported theme's remote @import can keep startup at `interactive` offline.
  const loaded = document.readyState === 'complete';
  if (!loaded) window.addEventListener('load', applyAfterLoad, { once: true });
  const startupCss = (css: string) => loaded ? css : splitThemeCss(css).rules;
  const root = document.documentElement;
  const custom = look.imported.find(theme => theme.id === look.theme);
  // Jini's default theme sits underneath every theme (themes/jini-fallback.ts), so a missing token falls back to Jini.
  const fallback = sheet('jenzi-theme-jini-default');
  if (fallback.textContent !== jiniFallbackCss) fallback.textContent = jiniFallbackCss;
  const faces = sheet('jenzi-local-fonts');
  if (faces.textContent !== localFontCss) faces.textContent = localFontCss;
  const base = sheet('jenzi-theme-base');
  const css = startupCss(themePackages[baseTheme(look)].css);
  if (base.textContent !== css) base.textContent = css;
  const imported = sheet('jenzi-theme-custom');
  const customCss = custom && validateThemeCss(custom.css).ok ? startupCss(custom.css) : '';
  if (imported.textContent !== customCss) imported.textContent = customCss;
  applyBackdrop(ownPackage(look), themePackages[baseTheme(look)].backdrop);
  const { navigation, topbar } = themeLayout(look);
  if (navigation) root.dataset.nav = navigation; else delete root.dataset.nav;
  if (topbar) root.dataset.topbar = topbar; else delete root.dataset.topbar;
  root.dataset.jenziTheme = look.theme;
  applyWallpaperExperiment(look.theme);
  applyFonts(custom?.fonts?.length ? custom.id : '');

  const font = fonts.find(item => item.id === look.font && item.family);
  if (font) {
    const family = `'${font.family}', -apple-system, BlinkMacSystemFont, system-ui, sans-serif`;
    root.style.setProperty('--font-ui', family);
    root.style.setProperty('--font-display', family);
  } else {
    root.style.removeProperty('--font-ui');
    root.style.removeProperty('--font-display');
  }
  if (look.accent) {
    root.style.setProperty('--highlight', look.accent);
    root.style.setProperty('--highlight-ink', accentInk(look.accent));
    root.style.setProperty('--nav-pill-ink', accentInk(look.accent));
  } else {
    root.style.removeProperty('--highlight');
    root.style.removeProperty('--highlight-ink');
    root.style.removeProperty('--nav-pill-ink');
  }
}

const backdropCss = (picture: { light: string; dark: string } | undefined, property = '--canvas-image') => picture
  ? `:root { ${property}: url(${JSON.stringify(picture.light)}); }
:root[data-color-scheme="dark"] { ${property}: url(${JSON.stringify(picture.dark)}); }` : '';

function applyWallpaperExperiment(theme: string) {
  const enabled = typeof __PREBLURRED_WALLPAPER__ !== 'undefined' && __PREBLURRED_WALLPAPER__;
  const element = sheet('shell-wallpaper-experiment');
  // Custom themes can change the source picture and filter values. Only the built-in assets match this raster.
  const css = enabled && theme === 'glass' ? backdropCss({ light: softDay, dark: softNight }, '--preblurred-wallpaper-image') : '';
  if (element.textContent !== css) element.textContent = css;
  document.documentElement.toggleAttribute('data-preblurred-wallpaper', Boolean(css));
}

/** A theme's CSS may not hold url(), so its picture arrives here. A package's own is fetched once per theme. */
const pictures = new Map<string, Promise<string>>();
function applyBackdrop(own: ImportedTheme | undefined, builtIn: { light: string; dark: string } | undefined) {
  const root = document.documentElement;
  const element = sheet('jenzi-theme-backdrop');
  const paint = (css: string) => {
    if (element.textContent !== css) element.textContent = css;
    root.toggleAttribute('data-backdrop', Boolean(css));
  };
  if (!own?.backdrop) return paint(own ? '' : backdropCss(builtIn));
  const { id } = own;
  // Take the previous theme's picture down while this one loads.
  if (root.dataset.jenziTheme !== id) paint('');
  if (!pictures.has(id)) {
    pictures.set(id, transport.backdrop(id).then(({ backdrop }) => backdropCss(backdrop), () => { pictures.delete(id); return ''; }));
  }
  void pictures.get(id)!.then(css => { if (root.dataset.jenziTheme === id) paint(css); });
}

/** A package's own WOFF2 fonts, as @font-face rules Jenzi writes itself. Fetched once per theme. */
const fontFaces = new Map<string, Promise<string>>();
function applyFonts(id: string) {
  const element = sheet('jenzi-theme-fonts');
  if (!id) {
    if (element.textContent) element.textContent = '';
    return;
  }
  if (!fontFaces.has(id)) {
    fontFaces.set(id, transport.fonts(id).then(({ fonts: files }) => files.map(font =>
      `@font-face { font-family: '${font.family}'; src: url(data:font/woff2;base64,${font.data}) format('woff2'); font-weight: ${font.weight}; font-style: ${font.style}; font-display: swap; }`).join('\n'),
    () => { fontFaces.delete(id); return ''; }));
  }
  void fontFaces.get(id)!.then(css => {
    if (document.documentElement.dataset.jenziTheme === id && element.textContent !== css) element.textContent = css;
  });
}

/** The theme sheets in cascade order: the design system, then the imported layer. */
export function themeSheets(look: AppearanceState) {
  const custom = look.imported.find(theme => theme.id === look.theme);
  return [themePackages[baseTheme(look)].css, ...(custom ? [custom.css] : [])];
}

/** The accent as painted right now, for the colour well: the owner's pick, else the active theme's, in the active scheme. */
let canvas: CanvasRenderingContext2D | null | undefined;
export function readAccent() {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--highlight').trim();
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  canvas ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  if (!canvas || !value) return '#000000';
  canvas.clearRect(0, 0, 1, 1);
  canvas.fillStyle = '#000000';
  canvas.fillStyle = value;
  canvas.fillRect(0, 0, 1, 1);
  const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
  return '#' + [r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('');
}

// The top bar, Appearance page and storage refreshes share a window, even across route changes.
// Keep their requests in order, including recovery reads after a failed save.
let tail = Promise.resolve();
const pending = new Set<Partial<AppearanceSettings>>();
function enqueue(task: () => Promise<void>) {
  const result = tail.then(task);
  tail = result.catch(() => {}); // A failed import must not poison later saves.
  return result;
}

function setAppearance(next: AppearanceState, { cache = true } = {}) {
  // Other windows get only the server snapshot. Locally paint newer picks in click order.
  state = next;
  for (const patch of pending) state = { ...state, ...patch };
  if (cache) {
    try { localStorage.setItem(cacheKey, JSON.stringify(next)); } catch { /* The look still applies for this session. */ }
  }
  apply(state);
  for (const listener of listeners) listener();
}

export function updateAppearance(action: () => Promise<AppearanceState>) {
  return enqueue(async () => setAppearance(await action()));
}

let cancelAccent: (() => void) | undefined;
export function changeAppearance(port: Pick<AppearancePort, 'get' | 'set'>, patch: Partial<AppearanceSettings>,
  report: (error?: unknown) => void, { debounceAccent = false } = {}) {
  if (patch.accent !== undefined) cancelAccent?.();
  const pick = { ...patch };
  pending.add(pick);
  setAppearance(state, { cache: false });
  const save = () => enqueue(async () => {
    try {
      const saved = await port.set(pick);
      pending.delete(pick);
      setAppearance(saved);
      report();
    } catch (failure) {
      pending.delete(pick);
      report(failure);
      try { setAppearance(await port.get()); } catch { /* Keep what is shown. */ }
    }
  });
  if (!debounceAccent) {
    void save();
    return;
  }
  // Paint every drag step but save only the final colour, even after leaving Appearance.
  const timer = setTimeout(() => { cancelAccent = undefined; void save(); }, 250);
  cancelAccent = () => {
    clearTimeout(timer);
    pending.delete(pick);
    cancelAccent = undefined;
  };
}

export const getAppearance = () => state;
export function subscribeAppearance(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

let readError = '';
export const getReadError = () => readError;
function setReadError(next: string) {
  if (next === readError) return;
  readError = next;
  for (const listener of listeners) listener();
}

async function reloadAppearance({ cache = true } = {}) {
  let legacy: string | null = null;
  try { legacy = localStorage.getItem(legacyModeKey); } catch { /* Storage can be unavailable. */ }
  try {
    const next = isMode(legacy) ? await transport.migrateMode(legacy)
      : await transport.get();
    if (isMode(legacy)) {
      try { localStorage.removeItem(legacyModeKey); } catch { /* Migration is idempotent on the server. */ }
    }
    setReadError('');
    setAppearance(next, { cache });
  } catch (error) {
    // Keep the cached look until the server answers, but say that it may be out of date.
    setReadError('Jenzi could not read your appearance settings, so it kept the last look.' +
      (error instanceof Error ? ' ' + error.message : ''));
  }
}

/** Paint the cached look now, then reconcile with the server and follow agent changes. */
export function bootAppearance({ live = true, port }: { live?: boolean; port: typeof transport }) {
  transport = port;
  apply(state);
  if (booted || !live) return;
  booted = true;
  void enqueue(reloadAppearance);
  window.addEventListener('storage', event => {
    if (event.storageArea === localStorage && event.key === cacheKey) void enqueue(() => reloadAppearance({ cache: false }));
  });
  subscribeToContentRefresh({ listener: scope => {
    if (!scope || scope.includes('appearance')) void enqueue(reloadAppearance);
  } });
}

/** The theme.css the owner would get from Export: the active theme plus their font and accent picks. */
export const exportThemeCss = (look: AppearanceState) => composeThemeCss(themeSheets(look), look);
