import type { AdminThemeColors } from '@jini-ai/ui/theme';
import type { ThemeId } from '../types.ts';

export type Theme = {
  name: string; short: string; scheme: 'dark' | 'light';
  colors: AdminThemeColors;
  glow: string; hero: string; soft: string; card: string; radius: number; outline: number;
};

export const defaultTheme: ThemeId = 'glass';

// Jini's palette contract is the shared portion. Glass, outline and radius are
// generated-app extensions used by both renderers, never by Jenzi Admin.
export const themes: Record<ThemeId, Theme> = {
  glass: {
    name: 'Dark glass', short: 'Glass', scheme: 'dark', radius: 18, outline: 1,
    colors: { bg:'#11111c', surface:'#1c1b2c', text:'#f7f5ff', muted:'#b2adc8', border:'#3c3654', primary:'#c2adff', primaryInk:'#1b1138', danger:'#ffa5b3', success:'#8de4bd', warning:'#f2c487' },
    glow:'#6652aa', hero:'#29204a', card:'rgba(32,29,50,0.83)', soft:'#30264a',
  },
  light: {
    name: 'Clean light', short: 'Light', scheme: 'light', radius: 14, outline: 1,
    colors: { bg:'#eef3f6', surface:'#ffffff', text:'#172b33', muted:'#465c68', border:'#c6d5e0', primary:'#147162', primaryInk:'#ffffff', danger:'#ab263b', success:'#086b49', warning:'#795400' },
    glow:'#c0e6d4', hero:'#e0f2e9', card:'#fcfeff', soft:'#e0efe9',
  },
  bold: {
    name: 'Neo-brutalist', short: 'Bold', scheme: 'light', radius: 4, outline: 2,
    colors: { bg:'#fff6d8', surface:'#fffdf1', text:'#21162b', muted:'#4b3655', border:'#281d2b', primary:'#ffd54b', primaryInk:'#201528', danger:'#a5252d', success:'#135938', warning:'#764505' },
    glow:'#ee815e', hero:'#ffb496', card:'#fffbe6', soft:'#ffe48e',
  },
  pastel: {
    name: 'Soft pastel', short: 'Pastel', scheme: 'light', radius: 24, outline: 1,
    colors: { bg:'#faedf2', surface:'#fff7fb', text:'#382543', muted:'#69516e', border:'#d7bdd4', primary:'#744890', primaryInk:'#ffffff', danger:'#9f2448', success:'#276346', warning:'#795000' },
    glow:'#dec4ef', hero:'#f1dbf3', card:'#fff7fb', soft:'#f2e0f0',
  },
};
export const themeChoices: readonly ThemeId[] = ['glass', 'light', 'bold', 'pastel'];
