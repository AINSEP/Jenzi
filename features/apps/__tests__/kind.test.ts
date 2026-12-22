import { describe, expect, it } from 'vitest';
import { appKind, appKindLabels, platformFaces, type AppPlatform } from '../src/contract.ts';

// Spec web-mobile-both v0.2, slice 1: the kind comes from which faces exist, never a stored field.
describe('appKind', () => {
  it('maps today\'s platforms to the faces they ship', () => {
    const cases: [AppPlatform, { web: boolean; mobile: boolean }][] = [
      ['react', { web: true, mobile: false }],
      ['vue', { web: true, mobile: false }],
      ['expo', { web: false, mobile: true }],
      ['linked', { web: true, mobile: true }],
    ];
    for (const [platform, faces] of cases) expect(platformFaces(platform)).toEqual(faces);
  });

  it('reads Web, Mobile or Both from the faces alone', () => {
    expect(appKind({ web: true, mobile: false })).toBe('web');
    expect(appKind({ web: false, mobile: true })).toBe('mobile');
    expect(appKind({ web: true, mobile: true })).toBe('both');
  });

  it('labels each existing app the way the sidebar shows it', () => {
    const label = (platform: AppPlatform) => appKindLabels[appKind(platformFaces(platform))];
    expect(['react', 'vue', 'expo', 'linked'].map(platform => label(platform as AppPlatform)))
      .toEqual(['Web', 'Web', 'Mobile', 'Web and mobile']);
  });

  it('rejects an app with no face, so a broken manifest is never shown as Web', () => {
    expect(() => appKind({ web: false, mobile: false })).toThrow(/no face/i);
  });
});
