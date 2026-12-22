import { describe, expect, it } from 'vitest';
import { buildProfiles, expoReadiness, inspectProfile } from '../src/expo-readiness.ts';

describe('saved Expo readiness', () => {
  it.each(['mobile/', 'apps/mobile/', ''])('checks %s and root dependencies without revealing project data', root => {
    const settings = expoReadiness({
      [root + 'app.json']: JSON.stringify({ expo: { android: { package: 'private-package' }, ios: { bundleIdentifier: 'private-bundle' }, extra: { eas: { projectId: 'private-id' } } } }),
      'package.json': JSON.stringify({ dependencies: { 'expo-dev-client': '1.0', 'expo-updates': '1.0' } }),
    });
    expect(settings).toEqual({ root: root || 'project root', androidPackage: true, iosBundleIdentifier: true, projectId: true,
      development: true, updates: true, notifications: false });
  });

  it('does not evaluate dynamic configuration or report malformed files as ready', () => {
    expect(expoReadiness({ 'app.config.js': 'throw new Error()' })).toBeUndefined();
    expect(expoReadiness({ 'mobile/app.json': '{' })).toBeUndefined();
    expect(expoReadiness({ 'mobile/app.json': '{"expo":{}}', 'mobile/package.json': '{"dependencies":{"expo-notifications":"1"}}' }))
      .toMatchObject({ notifications: true, projectId: false, androidPackage: false, iosBundleIdentifier: false });
  });
});

describe('Android EAS profile review', () => {
  it.each(['development', 'preview', 'production'] as const)('checks the %s packaging fields without sending an upload', profile => {
    expect(inspectProfile(JSON.stringify({ build: buildProfiles }), profile)).toContain('fields match');
  });

  it('respects Android overrides, custom workflows and unresolved inheritance', () => {
    const check = (preview: unknown) => inspectProfile(JSON.stringify({ build: { preview } }), 'preview');
    expect(check({ distribution: 'internal', android: { buildType: 'app-bundle' } })).toContain('differ');
    expect(check({ distribution: 'internal', android: { gradleCommand: 'private-value' } })).toContain('custom build');
    expect(check({ extends: 'development' })).toContain('resolved Android settings');
    expect(check(null)).toContain('invalid');
    expect(check(undefined)).toContain('missing');
    expect(inspectProfile('private-value', 'preview')).not.toContain('private-value');
  });
});
