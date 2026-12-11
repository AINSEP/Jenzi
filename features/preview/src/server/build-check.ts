/**
 * What the agent is told after a save or build: whether anything compiled, and what was checked.
 * Saves are build-gated only for the web part. Mobile code is not compiled until the owner starts the
 * phone preview, so the reply must not call it built (the native bundle check is planned for slice 2).
 */
export function buildCheck(kind: 'web' | 'mobile' | 'both', fileCount: number): { built: boolean; checked: string } {
  if (!fileCount) return { built: false, checked: 'The app has no files yet, so there was nothing to build.' };
  if (kind === 'mobile') return { built: false, checked: 'Saved. Mobile code is not compiled until the owner starts the phone preview, so it may still have errors.' };
  if (kind === 'both') return { built: true, checked: 'The web part compiled. The phone part is not compiled until the owner starts the phone preview.' };
  return { built: true, checked: 'Preview compiled this revision.' };
}
