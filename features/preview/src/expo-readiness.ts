type Values = Record<string, unknown>;
const object = (value: unknown): value is Values => !!value && typeof value === 'object' && !Array.isArray(value);
function json(text: string | undefined) {
  if (text === undefined) return;
  try {
    const value: unknown = JSON.parse(text);
    if (object(value)) return value;
  } catch {
    // Invalid owner files are reported as missing or unreadable, never echoed into the UI or draft.
  }
}

export const buildProfiles = {
  development: { developmentClient: true, distribution: 'internal', android: { buildType: 'apk' } },
  preview: { distribution: 'internal', android: { buildType: 'apk' } },
  production: { android: { buildType: 'app-bundle' } },
};
export type ExpoProfile = keyof typeof buildProfiles;
export type ExpoPlatform = 'android' | 'ios';
export type BuildTarget = { platform: ExpoPlatform; profile: ExpoProfile };
export const platformNames: Record<ExpoPlatform, string> = { android: 'Android', ios: 'iPhone (iOS)' };
export const profileNames: Record<ExpoProfile, string> = { development: 'Development build', preview: 'Internal test build', production: 'Store build' };

/** Omitted fields mean the Android development build. Unknown values are not guessed. */
export function buildTarget({ platform = 'android', profile = 'development' }: { platform?: unknown; profile?: unknown }): BuildTarget | undefined {
  if (typeof platform !== 'string' || !Object.hasOwn(platformNames, platform)) return;
  if (typeof profile !== 'string' || !Object.hasOwn(buildProfiles, profile)) return;
  return { platform: platform as ExpoPlatform, profile: profile as ExpoProfile };
}
export const buildTargetChoices = 'Choose platform android or ios, and profile development, preview or production.';

/** What the approval card and the status line call a build. */
export function buildName({ platform, profile }: BuildTarget) {
  if (platform === 'android' && profile === 'development') return 'Development build (APK)';
  const file = platform === 'ios' ? 'device' : profile === 'production' ? 'Android App Bundle' : 'APK';
  return `${profileNames[profile]} (${profile} profile, ${file})`;
}

/** Inspect only static fields. No config evaluation, environment expansion, writes, or secret display. */
export function inspectProfile(text: string, profile: ExpoProfile) {
  const root = json(text);
  if (!root || !object(root.build)) return 'Choose an eas.json file with a build object.';
  const selected = root.build[profile];
  if (selected === undefined) return 'This profile is missing. Add the example under build and keep the other profiles.';
  if (!object(selected)) return 'This profile is invalid. Check its values before building.';
  if (selected.extends !== undefined || selected.android !== undefined && !object(selected.android)) {
    return 'Review the resolved Android settings in EAS before building.';
  }
  const settings = { ...selected, ...(object(selected.android) ? selected.android : {}) };
  if (settings.developmentClient !== undefined && typeof settings.developmentClient !== 'boolean') {
    return 'Check developmentClient before building.';
  }
  if (settings.gradleCommand !== undefined || settings.config !== undefined) return 'Review this custom build in EAS before using it.';
  const internal = settings.distribution === 'internal';
  const client = settings.developmentClient === true;
  const artifact = settings.buildType ?? (internal || client ? 'apk' : 'app-bundle');
  const distribution = settings.distribution ?? 'store';
  const matches = distribution === (profile === 'production' ? 'store' : 'internal')
    && client === (profile === 'development') && artifact === buildProfiles[profile].android.buildType;
  return matches ? 'The Android packaging fields match the example. Signing and account access still need review.'
    : 'The Android packaging fields differ. Review the example before changing your file.';
}

function dependency(manifest: Values | undefined, key: string) {
  const deps = manifest?.dependencies;
  return object(deps) && typeof deps[key] === 'string' && deps[key].length > 0;
}

/** Project files are untrusted. Return only the scaffold location and presence checks for the selected face. */
export function expoReadiness(files: Readonly<Record<string, string>>, packages: Readonly<Record<string, string>> = {}) {
  const root = ['mobile/', 'apps/mobile/', ''].find(path => Object.hasOwn(files, path + 'app.json'));
  if (root === undefined) return;
  const app = json(files[root + 'app.json'])?.expo;
  if (!object(app)) return;
  const local = json(files[root + 'package.json']);
  const shared = json(files['package.json']);
  // The EAS staging copy adds approved direct pins unless the app has its own value.
  const has = (name: string) => dependency(local, name) || dependency(shared, name)
    || (!(object(local?.dependencies) && Object.hasOwn(local.dependencies, name)) && Boolean(packages[name]));
  return {
    root: root || 'project root',
    androidPackage: object(app.android) && typeof app.android.package === 'string' && app.android.package.length > 0,
    iosBundleIdentifier: object(app.ios) && typeof app.ios.bundleIdentifier === 'string' && app.ios.bundleIdentifier.length > 0,
    projectId: object(app.extra) && object(app.extra.eas) && typeof app.extra.eas.projectId === 'string' && app.extra.eas.projectId.length > 0,
    development: has('expo-dev-client'), updates: has('expo-updates'), notifications: has('expo-notifications'),
  };
}
