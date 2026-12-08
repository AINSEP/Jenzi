export const appPlatforms = { react: 'React', vue: 'Vue', expo: 'React Native (Expo)', linked: 'Web + Expo' } as const;
export type AppPlatform = keyof typeof appPlatforms;
export type AppSummary = { id: string; name: string; createdAt: string; platform: AppPlatform };
export const appIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
