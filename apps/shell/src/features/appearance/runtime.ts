import { subscribeToContentRefresh } from '@jini-ai/admin/shell/lib/content-refresh-bus';
import { invoke } from '../../shared/api';
import {
  accentInk, builtInThemes, defaultAppearance, defaultTheme, fonts, isAccent, isBuiltInTheme, isFont, isMode, splitThemeCss, validateThemeCss,
  type AppearanceState, type BuiltInThemeId,
} from '../../shared/appearance';
import { themePackages } from '../../themes';
import { jiniFallbackCss } from '../../themes/jini-fallback';

/**
 * Applies the look outside React so it can paint before the first render, on the preview
 * route too. The built-in theme.css and an imported one each get their own <style> at the
 * end of <head>, after every bundled stylesheet, so their tokens win and their font
 * @import stays first in its sheet. Font and accent choices are inline on <html>, so they
 * beat any theme.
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

function apply(look: AppearanceState) {
  const root = document.documentElement;
  const custom = look.imported.find(theme => theme.id === look.theme);
  // Jini's default theme sits underneath every theme (themes/jini-fallback.ts), so a missing token falls back to Jini.
  const fallback = sheet('jenzi-theme-jini-default');
  if (fallback.textContent !== jiniFallbackCss) fallback.textContent = jiniFallbackCss;
  const base = sheet('jenzi-theme-base');
  const css = themePackages[baseTheme(look)].css;
  if (base.textContent !== css) base.textContent = css;
  const imported = sheet('jenzi-theme-custom');
  const customCss = custom && validateThemeCss(custom.css).ok ? custom.css : '';
  if (imported.textContent !== customCss) imported.textContent = customCss;
  root.dataset.jenziTheme = look.theme;

  const font = fonts.find(item => item.id === look.font && item.family);
  let link = document.getElementById('jenzi-font') as HTMLLinkElement | null;
  if (font) {
    const href = 'https://fonts.googleapis.com/css2?family=' + font.family.replace(/ /g, '+') + ':wght@300;400;500;600;700&display=swap';
    if (!link) {
      link = document.createElement('link');
      link.id = 'jenzi-font';
      link.rel = 'stylesheet';
      document.head.append(link);
    }
    if (link.href !== href) link.href = href;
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
    const next = isMode(legacy) ? await invoke('appearance.migrate_mode', { mode: legacy })
      : await invoke('appearance.get', {});
    if (isMode(legacy)) {
      try { localStorage.removeItem(legacyModeKey); } catch { /* Migration is idempotent on the server. */ }
    }
    setAppearance(next, { cache });
  } catch { /* Keep the cached look until the server answers. */ }
}

/** Paint the cached look now, then reconcile with the server and follow agent changes. */
export function bootAppearance({ live = true } = {}) {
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
export function exportThemeCss(look: AppearanceState) {
  const custom = look.imported.find(theme => theme.id === look.theme);
  const sheets = [themePackages[baseTheme(look)].css, ...(custom ? [custom.css] : [])].map(splitThemeCss);
  const imports = new Set(sheets.flatMap(sheet => sheet.imports));
  const font = fonts.find(item => item.id === look.font && item.family);
  const overrides = new Map<string, string>();
  if (font) {
    imports.add(`@import url('https://fonts.googleapis.com/css2?family=${font.family.replace(/ /g, '+')}:wght@300;400;500;600;700&display=swap');`);
    const family = `'${font.family}', -apple-system, BlinkMacSystemFont, system-ui, sans-serif`;
    overrides.set('--font-ui', family);
    overrides.set('--font-display', family);
  }
  if (look.accent) {
    overrides.set('--highlight', look.accent);
    overrides.set('--highlight-ink', accentInk(look.accent));
  }
  const selectors = [':root', ':root[data-color-scheme="light"]', ':root[data-color-scheme="dark"]'] as const;
  const declarations = new Map<string, Map<string, string>>(selectors.map(selector => [selector, new Map()]));
  const css = new CSSStyleSheet();
  css.replaceSync(sheets.map(sheet => sheet.rules).join('\n'));
  for (const rule of css.cssRules) {
    if (!(rule instanceof CSSStyleRule)) continue;
    const tokens = declarations.get(rule.selectorText);
    if (!tokens) continue;
    for (const name of rule.style) tokens.set(name, rule.style.getPropertyValue(name).trim());
  }
  // Preserve custom-property expressions, but give both mode snapshots sufficient specificity
  // that the receiving installation's built-in mode blocks cannot change the exported look.
  const root = declarations.get(':root')!;
  const rules = selectors.map(selector => {
    const effective = new Map([...root, ...declarations.get(selector)!, ...overrides]);
    return selector + ' {\n' + Array.from(effective, ([name, value]) => '  ' + name + ': ' + value + ';').join('\n') + '\n}';
  });
  return [...imports, ...rules].join('\n\n') + '\n';
}
