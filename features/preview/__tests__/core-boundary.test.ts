import { describe, expect, it } from 'vitest';
import { coreImportError, isCorePlatformImport } from '../src/server/core-boundary.ts';

// Spec web-mobile-both: core/ is shared by the web and phone faces, so it never imports react-dom, react-native or expo.
describe('core boundary', () => {
  it('bans react-dom, React Native and Expo packages from core', () => {
    for (const name of ['react-dom', 'react-dom/client', 'react-native', 'react-native-web', 'react-native-safe-area-context',
      'expo', 'expo-router', 'expo-sqlite/kv-store', '@expo/ui', '@expo/ui/swift-ui', '@react-native/assets-registry']) {
      expect(isCorePlatformImport(name), name).toBe(true);
    }
  });

  it('bans a deep React Native host import from core', () => {
    expect(isCorePlatformImport('react-native/Libraries/Utilities/Platform')).toBe(true);
  });

  it('allows React, relative files and platform-neutral packages', () => {
    for (const name of ['react', 'react/jsx-runtime', './logic.ts', '../types.ts', 'zod', '@jini-ai/ui/theme', 'expose', 'reactive', 'react-domain']) {
      expect(isCorePlatformImport(name), name).toBe(false);
    }
  });

  it('tells the agent where platform code goes', () => {
    expect(coreImportError('react-native')).toMatch(/core\/ cannot import react-native.*web\/ or mobile\/.*port/);
  });
});
