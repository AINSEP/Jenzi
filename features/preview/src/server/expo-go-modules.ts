/**
 * Versions for the Expo Go packages, read from the staged SDK's own expo/bundledNativeModules.json.
 * This is the list `npx expo install` uses, so a module never carries a version Jenzi wrote by hand.
 */
export function expoGoDependencies(bundled: unknown, names: readonly string[]): Record<string, string> {
  const known = bundled && typeof bundled === 'object' ? bundled as Record<string, unknown> : {};
  const versions: Record<string, string> = {};
  for (const name of names) {
    const version = known[name];
    if (typeof version !== 'string') throw new Error(`Expo SDK does not list ${name} in bundledNativeModules.json.`);
    versions[name] = version;
  }
  return versions;
}
