// jini-first: glue — picks a Jenzi app's card look from Jini's logo initials and palette hash.
import { fallbackLogoInitials, fallbackLogoPaletteIndex } from '@jini-ai/ui';
import { appKind, appKindLabels, summaryFaces, type AppKind, type AppSummary } from './contract';

const kindIcons: Record<AppKind, string> = { web: 'computer-line', mobile: 'smartphone-line', both: 'layout-2-line' };

/**
 * A look that stays with an app: the initials of its shown name, an icon for its kind, and one of
 * four theme colours in one of four directions picked by its id, so renaming keeps the colour.
 */
export function appLook(app: AppSummary, shownName: string) {
  const kind = appKind(summaryFaces(app));
  // Emoji and punctuation make no initials; a name with nothing else borrows its kind's label.
  const words = shownName.replace(/[^\p{L}\p{M}\p{N}\s]+/gu, '').trim() || appKindLabels[kind].split(' ')[0]!;
  const index = fallbackLogoPaletteIndex({ seed: app.id, paletteSize: 16 });
  return {
    initials: fallbackLogoInitials({ name: words }), icon: kindIcons[kind],
    tone: index % 4, angle: Math.floor(index / 4),
  };
}
