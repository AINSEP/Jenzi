import { describe, expect, it } from 'vitest';
import { expoGoDependencies, expoGoExcluded, isExpoGoImport } from '../src/server/expo-go-modules.ts';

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

  it('allows a module newly added to bundledNativeModules.json with no code change', () => {
    const staged = expoGoDependencies({ ...bundled, 'expo-brand-new': '~58.0.1' }, core);
    expect(staged['expo-brand-new']).toBe('~58.0.1');
    expect(isExpoGoImport(new Set(Object.keys(staged)), 'expo-brand-new')).toBe(true);
  });

  it('keeps Jenzi core pins, the explicit exclusions and the web runtime out of the staged set', () => {
    const staged = expoGoDependencies(bundled, core);
    for (const name of ['expo', '@expo/ui', 'expo-camera', 'jest-expo', 'react-dom']) expect(staged, name).not.toHaveProperty(name);
    expect(expoGoExcluded.has('expo-glass-effect')).toBe(false);
  });

  it('fails loudly when the SDK list is unreadable', () => {
    expect(() => expoGoDependencies(undefined, core)).toThrow(/bundledNativeModules/);
  });

  it('resolves a package or any subpath of it, and nothing the SDK did not stage', () => {
    const staged = new Set(Object.keys(expoGoDependencies(bundled, core)));
    for (const path of ['expo-glass-effect', 'expo-audio', 'expo-file-system', '@expo/vector-icons/Ionicons']) expect(isExpoGoImport(staged, path), path).toBe(true);
    for (const path of ['expo-camera', 'react-dom', 'not-an-expo-package', '@expo']) expect(isExpoGoImport(staged, path), path).toBe(false);
  });
});
