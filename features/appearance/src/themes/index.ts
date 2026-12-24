import { builtInThemes, type BuiltInThemeId } from '../shared/appearance';
import glideCss from './glide/theme.css?raw';
import glideManifest from './glide/manifest.json';
import monoCss from './mono/theme.css?raw';
import monoManifest from './mono/manifest.json';
import classicCss from './classic/theme.css?raw';
import classicManifest from './classic/manifest.json';
import glassCss from './glass/theme.css?raw';
import glassManifest from './glass/manifest.json';
import glassDay from './glass/images/day.webp';
import glassNight from './glass/images/night.webp';

type Swatch = { bg: string; surface: string; text: string; accent: string; border: string };
/** Where the shell puts its parts: navigation "pill", topbar "separate" (apps/shell/src/styles/backdrop.css). Absent means the ordinary shell. */
export type ThemeLayout = { navigation?: string; topbar?: string };
export type ThemeManifest = { id: string; name: string; description: string; fonts: string[]; backdrop?: { light: string; dark: string }; layout?: ThemeLayout; preview: { light: Swatch; dark: Swatch } };
/** `backdrop` is the picture behind the whole app, one per scheme: the files the manifest names (apps/shell/src/styles/backdrop.css). */
export type ThemePackage = { manifest: ThemeManifest; css: string; backdrop?: { light: string; dark: string } };

/** Built-in theme packages, one folder each: manifest.json describes it, theme.css holds its tokens. */
export const themePackages: Record<BuiltInThemeId, ThemePackage> = {
  glide: { manifest: glideManifest, css: glideCss },
  mono: { manifest: monoManifest, css: monoCss },
  classic: { manifest: classicManifest, css: classicCss },
  glass: { manifest: glassManifest, css: glassCss, backdrop: { light: glassDay, dark: glassNight } },
};
export const themeIds = builtInThemes.map(theme => theme.id);
