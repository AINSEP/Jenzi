import { expect, it } from 'vitest';
import catalog from '@jenzi/preview/expo-catalog' with { type: 'json' };
import { expoDependencies } from '../server/starter.ts';

// expo-router, staged from the same list, needs a later Metro runtime patch than an exact pin allows.
it("asks for the Metro runtime range Expo's SDK list names", () => {
  expect(expoDependencies['@expo/metro-runtime']).toBe(catalog['@expo/metro-runtime']);
});

it("asks for the safe-area version Expo's SDK list names", () => {
  expect(expoDependencies['react-native-safe-area-context']).toBe(catalog['react-native-safe-area-context']);
});
