import dmSans from '@fontsource-variable/dm-sans/opsz.css?inline';
import geist from '@fontsource-variable/geist/wght.css?inline';
import geistMono from '@fontsource-variable/geist-mono/wght.css?inline';
import interTight from '@fontsource-variable/inter-tight/wght.css?inline';
import jetBrainsMono from '@fontsource-variable/jetbrains-mono/wght.css?inline';
import manrope from '@fontsource-variable/manrope/wght.css?inline';
import spaceGrotesk from '@fontsource-variable/space-grotesk/wght.css?inline';

/**
 * Every font the built-in themes and the Font picker use, served by Jenzi itself, so the shell
 * looks the same offline and never asks Google for a font. Fontsource names each variable face
 * "<Family> Variable"; the rename lets theme.css and the picker keep the real family names.
 * A browser downloads a face only when text uses it.
 */
export const localFontCss = [dmSans, geist, geistMono, interTight, jetBrainsMono, manrope, spaceGrotesk].join('\n')
  .replace(/font-family: '([^']+) Variable';/g, "font-family: '$1';");
