import { describe, expect, it } from 'vitest';
import { expoGoDependencies } from '../src/server/expo-go-modules.ts';

describe('Expo Go modules staged with the phone SDK', () => {
  const bundled = { 'expo-audio': '~58.0.12', 'expo-file-system': '~58.0.16', 'expo-document-picker': '~58.0.5' };

  it('takes every version from the SDK own bundledNativeModules.json', () => {
    expect(expoGoDependencies(bundled, ['expo-audio', 'expo-file-system', 'expo-document-picker'])).toEqual(bundled);
  });

  it('fails loudly when the SDK does not list a module, never guessing a version', () => {
    expect(() => expoGoDependencies(bundled, ['expo-haptics'])).toThrow(/expo-haptics/);
    expect(() => expoGoDependencies(undefined, ['expo-audio'])).toThrow(/expo-audio/);
  });
});
