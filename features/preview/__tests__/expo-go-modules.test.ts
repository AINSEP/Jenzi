import { describe, expect, it } from 'vitest';
import { expoGoDependencies } from '../src/server/expo-go-modules.ts';

const core = ['expo', 'react', 'react-native', '@expo/ui'];
const bundled = {
  expo: '58.1.1', '@expo/ui': '~58.1.0', 'expo-audio': '~58.0.12', 'expo-file-system': '~58.0.16', 'expo-document-picker': '~58.0.5',
  'expo-glass-effect': '~58.0.6', '@expo/vector-icons': '^15.0.2', 'expo-camera': '~58.0.14', 'jest-expo': '~58.0.16', 'react-dom': '19.3.0',
};

describe('Expo Go modules staged with the phone SDK', () => {
  it('stages every package the SDK lists, at the versions the SDK lists', () => {
    const staged = expoGoDependencies(bundled, core);
    expect(staged['expo-glass-effect']).toBe('~58.0.6');
    expect(staged).toMatchObject({ 'expo-audio': '~58.0.12', 'expo-file-system': '~58.0.16', 'expo-document-picker': '~58.0.5', '@expo/vector-icons': '^15.0.2' });
  });

  it('caches a module newly added to bundledNativeModules.json with no code change', () => {
    const staged = expoGoDependencies({ ...bundled, 'expo-brand-new': '~58.0.1' }, core);
    expect(staged['expo-brand-new']).toBe('~58.0.1');
  });

  // Owner 2026-12-16: no hand-written exclusions. Expo's list is the cache; only Jenzi's own core pins are skipped.
  it('caches every listed package, including expo-camera, jest-expo and react-dom, and skips only Jenzi core pins', () => {
    const staged = expoGoDependencies(bundled, core);
    for (const name of ['expo-camera', 'jest-expo', 'react-dom']) expect(staged, name).toHaveProperty([name]);
    for (const name of ['expo', '@expo/ui']) expect(staged, name).not.toHaveProperty([name]);
  });

  it('fails loudly when the SDK list is unreadable', () => {
    expect(() => expoGoDependencies(undefined, core)).toThrow(/bundledNativeModules/);
  });
});
