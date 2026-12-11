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

/**
 * Where a Web (React) or Mobile (Expo) app keeps its code. Spec web-mobile-both, slice 2b: new apps use Both's
 * layout, so a later second face reuses core/ as it is. Apps made before that keep src/ until the owner moves them.
 */
export type SourceLayout = 'src' | 'faces';
export const sourceLayouts = {
  src: {
    react: { roots: ['src/'], app: 'src/App.jsx', entry: 'src/main.jsx' },
    expo: { roots: ['src/'], app: 'src/App.tsx', hooks: 'src/hooks.ts' },
  },
  faces: {
    react: { roots: ['web/src/', 'core/'], app: 'web/src/App.jsx', entry: 'web/src/main.jsx' },
    expo: { roots: ['mobile/src/', 'core/'], app: 'mobile/src/App.tsx', hooks: 'core/hooks.ts' },
  },
} as const;
const facesScaffold = new Set(['web/index.html', 'web/src/main.jsx', 'mobile/app.json', 'mobile/index.js']);
const srcScaffold = new Set(['index.html', 'app.json', 'index.js']);

/**
 * Read the layout from the files present, like a Both app's linkedLayout. An empty app is new, so it gets faces.
 * Jenzi's scaffold files decide first, so a stray src/ file can't move a faces app back to src/.
 */
export function sourceLayout(paths: Iterable<string>): SourceLayout {
  const list = [...paths];
  if (list.some(path => facesScaffold.has(path))) return 'faces';
  if (list.some(path => srcScaffold.has(path))) return 'src';
  return list.some(path => path.startsWith('src/')) && !list.some(path => /^(?:web|mobile|core)\//.test(path)) ? 'src' : 'faces';
}

/** Whether a path is in one of the app's own source folders for its platform and layout. */
export function inSourceRoots(platform: 'react' | 'expo', layout: SourceLayout, path: string) {
  return sourceLayouts[layout][platform].roots.some(root => path.startsWith(root));
}
