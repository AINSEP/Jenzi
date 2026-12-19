import { describe, expect, it } from 'vitest';
import { packageRequest, packageRefusal } from '../server/dependencies.ts';

// Owner 2026-12-16: npm and Expo decide versions. The AI may ask for a range, a tag or no version at all; npm resolves
// it and Jenzi saves the exact version npm installed. Only registry names are accepted: no URLs, git or paths.
describe('workspace.add_package requests', () => {
  it.each([['1.2.3'], ['^4.1.0'], ['~58.0.6'], ['>=2 <3'], ['latest'], ['next'], ['1.x']])('accepts version %s', version => {
    expect(packageRequest({ name: 'date-fns', version })).toEqual({ name: 'date-fns', version });
  });

  it('accepts no version, so npm or Expo picks one', () => {
    expect(packageRequest({ name: '@expo/vector-icons' })).toEqual({ name: '@expo/vector-icons', version: undefined });
  });

  it.each([['git+https://github.com/a/b.git'], ['file:../x'], ['https://example.com/x.tgz'], ['npm:other@1'], ['a/b'], [' 1.2.3']])(
    'refuses version %s that is not from the registry', version => {
      expect(() => packageRequest({ name: 'date-fns', version })).toThrow(/version/);
    });

  it('refuses a URL or path as a package name', () => {
    expect(() => packageRequest({ name: '../evil', version: '1.0.0' })).toThrow(/registry package name/);
  });
});

describe('which apps can add a package', () => {
  const mobile = { web: false, mobile: true };
  const web = { web: true, mobile: false };

  it('lets Expo phone apps, Vue apps and React web apps add packages', () => {
    expect(packageRefusal('date-fns', { platform: 'mobile', faces: mobile })).toBeUndefined();
    expect(packageRefusal('expo-camera', { platform: 'mobile', faces: mobile })).toBeUndefined();
    expect(packageRefusal('dayjs', { platform: 'vue', faces: web })).toBeUndefined();
    expect(packageRefusal('zod', { platform: 'react', faces: web })).toBeUndefined();
  });

  it('keeps one React and one Expo in a phone app: those come with the Expo SDK', () => {
    for (const name of ['react', 'react-native', 'expo']) {
      expect(packageRefusal(name, { platform: 'mobile', faces: mobile }), name).toMatch(/comes with the Expo SDK/);
    }
  });
});
