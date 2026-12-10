export const appPlatforms = { react: 'React', vue: 'Vue', expo: 'React Native (Expo)', linked: 'Web + Expo' } as const;
export type AppPlatform = keyof typeof appPlatforms;
export type AppSummary = { id: string; name: string; createdAt: string; platform: AppPlatform };
export const appIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Which faces an app has. Slice 2's faces manifest will supply this; today the platform implies it. */
export type AppFaces = { web: boolean; mobile: boolean };
export type AppKind = 'web' | 'mobile' | 'both';
export const appKindLabels: Record<AppKind, string> = { web: 'Web', mobile: 'Mobile', both: 'Both' };

export function platformFaces(platform: AppPlatform): AppFaces {
  return { web: platform !== 'expo', mobile: platform === 'expo' || platform === 'linked' };
}

/** Web, Mobile or Both, read only from the faces that exist. An app with neither is broken, not Web. */
export function appKind({ web, mobile }: AppFaces): AppKind {
  if (web && mobile) return 'both';
  if (web) return 'web';
  if (mobile) return 'mobile';
  throw new Error('This app has no face: it needs a web or a mobile project.');
}
