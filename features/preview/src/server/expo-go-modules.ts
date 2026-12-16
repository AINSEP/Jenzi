import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Packages in expo/bundledNativeModules.json that the phone SDK does not stage. Everything else the file lists is
 * staged and importable, so a package Expo adds to the list needs no code change here.
 * - Needs a build or setup step Expo Go cannot give: expo-dev-client, expo-updates, expo-brownfield, expo-build-properties,
 *   expo-router, expo-widgets, expo-module-template.
 * - Tooling, deprecated or server only: jest-expo, eslint-config-expo, expo-modules-core, expo-server, expo-mcp, sentry-expo,
 *   unimodules-*, expo-analytics-amplitude, expo-app-auth, expo-google-app-auth, expo-app-loader-provider, expo-insights.
 * - Web runtime, which a phone app never installs: react-dom, react-native-web, react-server-dom-webpack.
 * - Heavy, with a lighter alternative in the list: expo-camera, expo-image-manipulator, @shopify/react-native-skia,
 *   @stripe/stripe-react-native, @sentry/react-native, react-native-maps and expo-maps.
 */
export const expoGoExcluded: ReadonlySet<string> = new Set([
  'expo-dev-client', 'expo-updates', 'expo-brownfield', 'expo-build-properties', 'expo-router', 'expo-widgets', 'expo-module-template',
  'jest-expo', 'eslint-config-expo', 'expo-modules-core', 'expo-server', 'expo-mcp', 'sentry-expo', 'expo-analytics-amplitude',
  'expo-app-auth', 'expo-google-app-auth', 'expo-app-loader-provider', 'expo-insights', 'unimodules-app-loader',
  'unimodules-image-loader-interface', 'react-dom', 'react-native-web', 'react-server-dom-webpack',
  'expo-camera', 'expo-image-manipulator', '@shopify/react-native-skia', '@stripe/stripe-react-native', '@sentry/react-native',
  'react-native-maps', 'expo-maps',
]);

/**
 * The Expo Go packages to stage, with versions straight from the SDK's own expo/bundledNativeModules.json (what
 * `npx expo install` uses). `core` names are already installed by Jenzi at their own pins.
 */
export function expoGoDependencies(bundled: unknown, core: readonly string[]): Record<string, string> {
  const known = bundled && typeof bundled === 'object' && !Array.isArray(bundled) ? bundled as Record<string, unknown> : undefined;
  if (!known) throw new Error('Expo SDK has no readable bundledNativeModules.json.');
  const versions: Record<string, string> = {};
  for (const [name, version] of Object.entries(known)) {
    if (typeof version === 'string' && !expoGoExcluded.has(name) && !core.includes(name)) versions[name] = version;
  }
  return versions;
}

/** The staged SDK's bundledNativeModules.json, or undefined before the SDK is installed. */
export async function readBundledModules(nodeModules: string): Promise<unknown> {
  try { return JSON.parse(await readFile(join(nodeModules, 'expo', 'bundledNativeModules.json'), 'utf8')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/** Does this import name a staged Expo Go package? '@expo/vector-icons/Ionicons' names '@expo/vector-icons'. */
export function isExpoGoImport(modules: ReadonlySet<string>, path: string) {
  const parts = path.split('/');
  return modules.has(path.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!);
}
