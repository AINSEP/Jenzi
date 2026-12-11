const phoneBundleCheck = 'The phone preview then checks that the Android and iPhone bundles compile before it shows the QR code (bundle checked, not run on a device).';

/**
 * What the agent is told after a save or build: whether anything compiled, and what was checked.
 * Saves are build-gated only for the web part. Mobile code is not compiled until the owner starts the
 * phone preview, so the reply must not call it built. The phone preview's bundle check compiles it before the QR appears.
 */
export function buildCheck(kind: 'web' | 'mobile' | 'both', fileCount: number): { built: boolean; checked: string } {
  if (!fileCount) return { built: false, checked: 'The app has no files yet, so there was nothing to build.' };
  if (kind === 'mobile') return { built: false, checked: 'Saved. Mobile code is not compiled until the phone preview starts, so it may still have errors. '
    + phoneBundleCheck };
  if (kind === 'both') return { built: true, checked: 'The web part compiled. The phone part is not compiled until the phone preview starts. '
    + phoneBundleCheck };
  return { built: true, checked: 'Preview compiled this revision.' };
}
