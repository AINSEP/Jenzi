export const appPlatforms = { react: 'React', vue: 'Vue', expo: 'React Native (Expo)', linked: 'Web + Expo' } as const;
export type AppPlatform = keyof typeof appPlatforms;
export type AppSummary = { id: string; slug?: string; name: string; createdAt: string; platform: AppPlatform; faces?: AppFaces; facesError?: string };
export const appIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function appByRoute(apps: readonly AppSummary[], ref: string | null | undefined) {
  if (!ref) return undefined;
  return appIdPattern.test(ref) ? apps.find(app => app.id === ref) : apps.find(app => app.slug === ref);
}

/** Disambiguate only display labels. Persist the original name and bind actions to the full ID. */
export function appDisplayName(app: AppSummary, apps: readonly AppSummary[]) {
  const key = app.name.trim().toLowerCase();
  const matches = apps.filter(other => other.id !== app.id && other.name.trim().toLowerCase() === key);
  if (!matches.length && !['jenzi (all projects)', 'all apps', 'unavailable app', 'choose a scope'].includes(key)) return app.name;
  let length = 8;
  while (length < app.id.length && matches.some(other => other.id.startsWith(app.id.slice(0, length)))) length++;
  return `${app.name} · ${app.id.slice(0, length)}`;
}

/** Which faces the manifest or legacy platform supplies. */
export type AppFaces = { web: boolean; mobile: boolean };
export type AppKind = 'web' | 'mobile' | 'both';
export const appKindLabels: Record<AppKind, string> = { web: 'Web', mobile: 'Mobile', both: 'Web and mobile' };

export function platformFaces(platform: AppPlatform): AppFaces {
  return { web: platform !== 'expo', mobile: platform === 'expo' || platform === 'linked' };
}

export const facesManifestPath = 'jenzi.json';
export const facesManifestVersion = 1;
export const faceEntryFiles = { web: 'web/index.html', mobile: 'mobile/index.js' } as const satisfies Record<keyof AppFaces, string>;
export type FacesManifest = { version: typeof facesManifestVersion; faces: AppFaces };
export type FacesManifestErrorCode =
  | 'invalid-json' | 'invalid-manifest' | 'unknown-version' | 'empty-faces' | 'missing-face-entry';

/** A jenzi.json that Jenzi cannot use. It never falls back to the platform quietly. */
export class FacesManifestError extends Error {
  readonly code: FacesManifestErrorCode;
  readonly path: string | undefined;
  constructor(code: FacesManifestErrorCode, message: string, options: { path?: string } = {}) {
    super(message);
    this.name = 'FacesManifestError';
    this.code = code;
    this.path = options.path;
  }
}

/** Parse jenzi.json and check that every listed face has its entry file. */
export function parseFacesManifest({ text, entryExists }: {
  text: string; entryExists: (path: string) => boolean;
}): FacesManifest {
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw new FacesManifestError('invalid-json', 'jenzi.json is not valid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new FacesManifestError('invalid-manifest', 'jenzi.json must be a JSON object with a version and faces.');
  }
  const { version, faces } = value as Record<string, unknown>;
  if (version !== facesManifestVersion) {
    throw new FacesManifestError('unknown-version', `jenzi.json version ${JSON.stringify(version)} is not supported.`);
  }
  if (!Array.isArray(faces) || !faces.length) {
    throw new FacesManifestError('empty-faces', 'jenzi.json must list at least one face: web or mobile.');
  }
  const listed = new Set<'web' | 'mobile'>();
  for (const face of faces) {
    if (face !== 'web' && face !== 'mobile') {
      throw new FacesManifestError('invalid-manifest', 'jenzi.json faces must be web or mobile.');
    }
    if (listed.has(face)) throw new FacesManifestError('invalid-manifest', `jenzi.json lists the ${face} face twice.`);
    listed.add(face);
  }
  for (const face of listed) {
    const path = faceEntryFiles[face];
    if (!entryExists(path)) {
      throw new FacesManifestError('missing-face-entry', `jenzi.json lists the ${face} face, but ${path} is missing.`, { path });
    }
  }
  return { version: facesManifestVersion, faces: { web: listed.has('web'), mobile: listed.has('mobile') } };
}

/** The manifest decides when it exists. Otherwise the platform decides exactly as before. */
export function appFaces(platform: AppPlatform, files: Readonly<Record<string, string>>): AppFaces {
  const text = files[facesManifestPath];
  return text === undefined ? platformFaces(platform)
    : parseFacesManifest({ text, entryExists: path => Object.hasOwn(files, path) }).faces;
}

export function summaryFaces(app: Pick<AppSummary, 'platform' | 'faces' | 'facesError'>): AppFaces {
  if (app.facesError) throw new FacesManifestError('invalid-manifest', app.facesError);
  return app.faces ?? platformFaces(app.platform);
}

/** Only the standard React pipeline supports Ship, Admin and packages. */
export function hasReactWeb(app: Pick<AppSummary, 'platform' | 'faces' | 'facesError'>) {
  return !app.facesError && (app.platform === 'react' || app.platform === 'expo') && summaryFaces(app).web;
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
    react: { roots: ['web/src/', 'core/'], app: 'web/src/App.tsx', entry: 'web/src/main.tsx' },
    expo: { roots: ['mobile/src/', 'core/'], app: 'mobile/src/App.tsx', hooks: 'core/hooks.ts' },
  },
} as const;
const facesScaffold = new Set(['web/index.html', 'web/src/main.jsx', 'web/src/main.tsx', 'mobile/app.json', 'mobile/index.js']);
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

/** The web app and entry files this source really has. Faces apps made before TypeScript starters keep their JSX files. */
export function reactSources(paths: Iterable<string>): { app: string; entry: string } {
  const list = [...paths];
  const layout = sourceLayout(list);
  const { app, entry } = sourceLayouts[layout].react;
  if (layout === 'src') return { app, entry };
  const own = (jsx: string, tsx: string) => list.includes(jsx) ? jsx : tsx;
  return { app: own('web/src/App.jsx', app), entry: own('web/src/main.jsx', entry) };
}

/** Whether a path is in one of the app's own source folders for its platform and layout. */
export function inSourceRoots(platform: 'react' | 'expo', layout: SourceLayout, path: string) {
  return sourceLayouts[layout][platform].roots.some(root => path.startsWith(root));
}
