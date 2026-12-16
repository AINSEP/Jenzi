import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import published from './assets/expo/bundledNativeModules.json' with { type: 'json' };

/**
 * The shared phone SDK cache: every package the SDK's own expo/bundledNativeModules.json lists, at the versions it lists
 * (what `npx expo install` picks). `core` names are already installed by Jenzi at their own pins. The cache is only for
 * speed: an app adds anything else with workspace.add_package, and Metro decides what resolves.
 */
export function expoGoDependencies(bundled: unknown, core: readonly string[]): Record<string, string> {
  const known = bundled && typeof bundled === 'object' && !Array.isArray(bundled) ? bundled as Record<string, unknown> : undefined;
  if (!known) throw new Error('Expo SDK has no readable bundledNativeModules.json.');
  const versions: Record<string, string> = {};
  for (const [name, version] of Object.entries(known)) {
    if (typeof version === 'string' && !core.includes(name)) versions[name] = version;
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

/** A phone may add packages before the owner downloads Expo. The linked-starter CI job checks
 * the offline copy against the exact expo package. After setup the SDK's own catalog wins. */
export async function sdkPackages(nodeModules: string, core: Readonly<Record<string, string>> = {}): Promise<Record<string, string>> {
  const bundled = await readBundledModules(nodeModules);
  return { ...expoGoDependencies(bundled ?? published, Object.keys(core)), ...core };
}

/**
 * Empty since 2026-12-16 (owner: no hand-written package lists). Kept only so development/phone-qa/gate.mts, which
 * another session owns, still loads; it now reports no package as excluded.
 */
export const expoGoExcluded: ReadonlySet<string> = new Set();
