import { builtInThemes, type BuiltInThemeId } from '../shared/appearance';
import glideCss from './glide/theme.css?raw';
import glideManifest from './glide/manifest.json';
import monoCss from './mono/theme.css?raw';
import monoManifest from './mono/manifest.json';
import classicCss from './classic/theme.css?raw';
import classicManifest from './classic/manifest.json';
import glassCss from './glass/theme.css?raw';
import glassManifest from './glass/manifest.json';

type Swatch = { bg: string; surface: string; text: string; accent: string; border: string };
export type ThemeManifest = { id: string; name: string; description: string; fonts: string[]; preview: { light: Swatch; dark: Swatch } };
export type ThemePackage = { manifest: ThemeManifest; css: string };

/** Built-in theme packages, one folder each: manifest.json describes it, theme.css holds its tokens. */
export const themePackages: Record<BuiltInThemeId, ThemePackage> = {
  glide: { manifest: glideManifest, css: glideCss },
  mono: { manifest: monoManifest, css: monoCss },
  classic: { manifest: classicManifest, css: classicCss },
  glass: { manifest: glassManifest, css: glassCss },
};
export const themeIds = builtInThemes.map(theme => theme.id);
