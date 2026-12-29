import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expoGoDependencies, type sdkPackages } from '../src/server/expo-go-modules.ts';

const require = createRequire(import.meta.url);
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

it.each(['missing', 'malformed'])('loads the SDK module with a %s offline catalog', async state => {
  const scratch = mkdtempSync(join(tmpdir(), 'jenzi-expo-catalog-'));
  try {
    const modulePath = join(scratch, 'expo-go-modules.mts');
    copyFileSync(new URL('../src/server/expo-go-modules.ts', import.meta.url), modulePath);
    const installed = join(scratch, 'node_modules');
    mkdirSync(join(installed, 'expo'), { recursive: true });
    writeFileSync(join(installed, 'expo', 'bundledNativeModules.json'), JSON.stringify(bundled));
    if (state === 'malformed') {
      mkdirSync(join(scratch, 'assets', 'expo'), { recursive: true });
      writeFileSync(join(scratch, 'assets', 'expo', 'bundledNativeModules.json'), '{');
    }
    // Use Node's loader on a fixture copy so package damage is isolated from concurrent tests.
    const sdk = require(modulePath) as { sdkPackages: typeof sdkPackages };
    expect((await sdk.sdkPackages(installed))['expo-camera']).toBe('~58.0.14');
    await expect(sdk.sdkPackages(join(scratch, 'not-installed'))).rejects.toThrow('Offline Expo SDK catalog could not be loaded.');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
