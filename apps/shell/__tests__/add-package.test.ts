import { describe, expect, it } from 'vitest';
import { packageRequest, packageRefusal, packagePin } from '../server/dependencies.ts';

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

describe('registry compatibility', () => {
  it.each(['@Group/Legacy_Name', 'node_modules', 'Favicon.ico', 'fs', 'x'.repeat(214)])('retains %s', name => {
    expect(packageRequest({ name }).name).toBe(name);
  });

  it.each(['@.group/name', '@group/-name', '@group/_name', 'x!', 'x~', 'x'.repeat(215), '\ud800'])('rejects %s', name => {
    expect(() => packageRequest({ name })).toThrow(/registry package name/);
  });

  it.each(['1.2.3-rc.0+001', '1.0.0-00a', '999999999999999999.0.1', '1.2.3+' + 'a'.repeat(122)])('retains pin %s', version => {
    expect(packagePin({ name: 'example', version }).version).toBe(version);
  });

  it.each(['v1.2.3', '01.2.3', '1.2.3-01', '1.2.3 ', '1.2.3+' + 'a'.repeat(123)])('rejects pin %s', version => {
    expect(() => packagePin({ name: 'example', version })).toThrow(/exact semver/);
  });
});
