import { subscribeToContentRefresh } from '@jini-ai/admin/shell/lib/content-refresh-bus';
import type { AppearancePort } from './ports';
import {
  accentInk, builtInThemes, defaultAppearance, defaultTheme, fonts, isAccent, isBuiltInTheme, isFont, isMode, splitThemeCss, validateThemeCss,
  type AppearanceState, type BuiltInThemeId,
} from '../shared/appearance';
import { composeThemeCss } from '../shared/theme-package';
import { themePackages } from '../themes';
import { jiniFallbackCss } from '../themes/jini-fallback';

/**
 * Applies the look outside React so it can paint before the first render, on the preview
 * route too. The built-in theme.css and an imported one each get their own <style> at the
 * end of <head> so their tokens win. Google Fonts load after window load, while the tokens
 * paint immediately with their fallback stacks. Font and accent choices are inline on
 * <html>, so they beat any theme.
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
let transport: Pick<AppearancePort, 'get' | 'migrateMode' | 'fonts'>;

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

const applyAfterLoad = () => apply(state);

function apply(look: AppearanceState) {
  // A remote @import (or the owner's font link) can keep startup at `interactive` offline.
  const loaded = document.readyState === 'complete';
  if (!loaded) window.addEventListener('load', applyAfterLoad, { once: true });
  const startupCss = (css: string) => loaded ? css : splitThemeCss(css).rules;
  const root = document.documentElement;
  const custom = look.imported.find(theme => theme.id === look.theme);
  // Jini's default theme sits underneath every theme (themes/jini-fallback.ts), so a missing token falls back to Jini.
  const fallback = sheet('jenzi-theme-jini-default');
  if (fallback.textContent !== jiniFallbackCss) fallback.textContent = jiniFallbackCss;
  const base = sheet('jenzi-theme-base');
  const css = startupCss(themePackages[baseTheme(look)].css);
  if (base.textContent !== css) base.textContent = css;
  const imported = sheet('jenzi-theme-custom');
  const customCss = custom && validateThemeCss(custom.css).ok ? startupCss(custom.css) : '';
  if (imported.textContent !== customCss) imported.textContent = customCss;
  root.dataset.jenziTheme = look.theme;
  applyFonts(custom?.fonts?.length ? custom.id : '');

  const font = fonts.find(item => item.id === look.font && item.family);
  let link = document.getElementById('jenzi-font') as HTMLLinkElement | null;
  if (font) {
    if (loaded) {
      const href = 'https://fonts.googleapis.com/css2?family=' + font.family.replace(/ /g, '+') + ':wght@300;400;500;600;700&display=swap';
      if (!link) {
        link = document.createElement('link');
        link.id = 'jenzi-font';
        link.rel = 'stylesheet';
        document.head.append(link);
      }
      if (link.href !== href) link.href = href;
    }
    const family = `'${font.family}', -apple-system, BlinkMacSystemFont, system-ui, sans-serif`;
    root.style.setProperty('--font-ui', family);
    root.style.setProperty('--font-display', family);
  } else {
    link?.remove();
    root.style.removeProperty('--font-ui');
    root.style.removeProperty('--font-display');
  }
  if (look.accent) {
    root.style.setProperty('--highlight', look.accent);
    root.style.setProperty('--highlight-ink', accentInk(look.accent));
  } else {
    root.style.removeProperty('--highlight');
    root.style.removeProperty('--highlight-ink');
  }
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

export function setAppearance(next: AppearanceState, { cache = true } = {}) {
  state = next;
  if (cache) {
    try { localStorage.setItem(cacheKey, JSON.stringify(next)); } catch { /* The look still applies for this session. */ }
  }
  apply(next);
  for (const listener of listeners) listener();
}

export const getAppearance = () => state;
export function subscribeAppearance(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function reloadAppearance({ cache = true } = {}) {
  let legacy: string | null = null;
  try { legacy = localStorage.getItem(legacyModeKey); } catch { /* Storage can be unavailable. */ }
  try {
    const next = isMode(legacy) ? await transport.migrateMode(legacy)
      : await transport.get();
    if (isMode(legacy)) {
      try { localStorage.removeItem(legacyModeKey); } catch { /* Migration is idempotent on the server. */ }
    }
    setAppearance(next, { cache });
  } catch { /* Keep the cached look until the server answers. */ }
}

/** Paint the cached look now, then reconcile with the server and follow agent changes. */
export function bootAppearance({ live = true, port }: { live?: boolean; port: typeof transport }) {
  transport = port;
  apply(state);
  if (booted || !live) return;
  booted = true;
  void reloadAppearance();
  window.addEventListener('storage', event => {
    if (event.storageArea === localStorage && event.key === cacheKey) void reloadAppearance({ cache: false });
  });
  subscribeToContentRefresh({ listener: scope => {
    if (!scope || scope.includes('appearance')) void reloadAppearance();
  } });
}

/** The theme.css the owner would get from Export: the active theme plus their font and accent picks. */
export const exportThemeCss = (look: AppearanceState) => composeThemeCss(themeSheets(look), look);
