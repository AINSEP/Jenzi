import { posix } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { buildSync } from 'esbuild';
import { appFacesFiles, corePorts, expoFacesFiles, webStarter } from './starter.ts';

type ExpoProjectPath = (path: string, layout: 'src' | 'faces') => boolean;
type Files = typeof appFacesFiles;
type Face = 'web' | 'mobile';
const coreSource = /^core\/(?:[\w.-]+\/)*[\w.-]+\.[jt]sx?$/;
const notImportable = /\.(?:test|spec|d)\.[jt]sx?$/;
const faceEntry: Record<Face, string> = { mobile: 'mobile/src/App.tsx', web: 'web/src/App.tsx' };
const webScreen = `import React from 'react';

export default function App() {
  return <main><h1>Your web face is ready to build.</h1></main>;
}
`;

function phoneScreen(files: Files) {
  // Load shared code through Metro, without assuming a particular app API or calling an arbitrary hook.
  const shared = Object.keys(files).sort().find(path => coreSource.test(path) && !notImportable.test(path) && /\bexport\s/.test(files[path]!));
  const link = shared ? `import '../../${shared.replace(/\.[^.]+$/, '')}';\n` : '';
  return `import { Host, Text } from '@expo/ui';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
${link}
export default function App() {
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, padding: 24 }}>
        <Host style={{ flex: 1 }}><Text>Your phone face is ready to build.</Text></Host>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
`;
}

function mergePackages(base: string, addition: string) {
  const current = JSON.parse(base);
  const other = JSON.parse(addition);
  // The new scaffold supplies missing defaults without changing existing commands or dependency ranges.
  for (const key of ['dependencies', 'devDependencies', 'scripts']) {
    if (other[key]) current[key] = { ...other[key], ...current[key] };
  }
  return JSON.stringify(current, null, 2) + '\n';
}

// Parse static and dynamic imports as data. No resolver directory, app plugins or host files are available.
function importsCore([path, contents]: [string, string]) {
  if (!/\.(?:[cm]?[jt]s|[jt]sx)$/.test(path)) return false;
  const loader = path.endsWith('.tsx') ? 'tsx' : path.endsWith('ts') ? 'ts' : 'jsx';
  try {
    const { metafile } = buildSync({ stdin: { contents, sourcefile: path, loader },
      tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
      bundle: true, format: 'esm', external: ['*'], write: false, metafile: true, logLevel: 'silent' });
    return Object.values(metafile.inputs).some(input => input.imports.some(edge => {
      const name = edge.original ?? edge.path;
      return name.startsWith('.') && posix.join(posix.dirname(path), name).startsWith('core/');
    }));
  } catch {
    throw new ToolInputError({ message: 'Cannot read the imports in ' + path + '. Check its syntax.' });
  }
}

/** The agent hands over the new face's real screens, so no placeholder is saved over shared logic it never uses. */
function faceScreens(face: Face, screens: Files, isExpoProjectPath: ExpoProjectPath): Files {
  const entry = face === 'web' && Object.hasOwn(screens, 'web/src/App.jsx') ? 'web/src/App.jsx' : faceEntry[face];
  const route = (path: string) => face === 'mobile' && path.startsWith('mobile/app/') && isExpoProjectPath(path, 'faces');
  const stray = Object.keys(screens).find(path => !path.startsWith(face + '/src/') && !route(path));
  if (stray) throw new ToolInputError({ message: `${stray} is outside ${face}/src. A new ${face} face takes only files under ${face}/src${face === 'mobile' ? ' and Expo Router routes under mobile/app' : ''}; shared code stays in core/.` });
  if (!Object.hasOwn(screens, entry)) throw new ToolInputError({ message: `Send ${entry} too: it is the new ${face} face's entry screen.` });
  if (!Object.entries(screens).some(importsCore)) {
    throw new ToolInputError({ message: `None of these screens imports from core/. Build the ${face} face on the shared rules in core/ (for example import from '../../core/...'), not on logic copied into ${face}/src.` });
  }
  return screens;
}

export function createFacePlanner<Platform extends string>({ appFaces, facesManifestPath, isExpoProjectPath, sourceLayout }: {
  appFaces: (platform: Platform, files: Files) => Record<Face, boolean>;
  facesManifestPath: string;
  isExpoProjectPath: ExpoProjectPath;
  sourceLayout: (paths: string[]) => string;
}) {
  function facesScaffold(platform: Platform, files: Files, patch: Files = {}): Files {
    const faces = appFaces(platform, files);
    const web = webStarter({ ...files, ...patch });
    if (!faces.web || !faces.mobile) {
      const starter = faces.mobile ? expoFacesFiles : web;
      return Object.keys(files).length ? starter : { ...starter, 'core/ports.ts': corePorts };
    }
    return { ...web, ...expoFacesFiles,
      'package.json': mergePackages(appFacesFiles['package.json']!, expoFacesFiles['package.json']!),
      [facesManifestPath]: '{"version":1,"faces":["web","mobile"]}\n' };
  }

  /** Compute the inverse from the actual bytes before the write, including absent pre-manifest files. */
  function planFaceAddition(platform: Platform, previous: Files, face: Face, screens?: Files) {
    if (platform === 'linked' || platform === 'vue') throw new ToolInputError({ message: 'This app cannot add another face.' });
    if (sourceLayout(Object.keys(previous)) === 'src') {
      throw new ToolInputError({ message: "This app uses the older src/ layout and has no core/, so it cannot take another face. Moving it onto the faces layout needs the owner's OK: see Moving an older src/ app in the how-jenzi-works guide. Do not try to create core/, web/ or mobile/ in it." });
    }
    const faces = appFaces(platform, previous);
    if (faces[face]) throw new ToolInputError({ message: 'This app already has that face.' });
    const base = faces.web ? appFacesFiles : expoFacesFiles;
    if (!Object.hasOwn(previous, faces.web ? 'web/index.html' : 'mobile/index.js')) {
      throw new ToolInputError({ message: 'Save the first face before adding another.' });
    }
    const starter = face === 'mobile' ? expoFacesFiles : appFacesFiles;
    const patch: Files = Object.fromEntries(Object.entries(starter).filter(([path]) => path.startsWith(face + '/')));
    if (screens) Object.assign(patch, faceScreens(face, screens, isExpoProjectPath));
    else if (face === 'mobile') patch['mobile/src/App.tsx'] = phoneScreen(previous);
    else patch['web/src/App.tsx'] = webScreen;
    for (const path of Object.keys(patch)) {
      if (Object.hasOwn(previous, path)) throw new ToolInputError({ message: path + ' already exists. Keep it safe before adding this face.' });
    }
    // A face with nothing shared to import is a placeholder over duplicated logic, and a phone build that cannot resolve core/.
    if (!Object.keys(previous).some(path => coreSource.test(path))) {
      const name = face === 'mobile' ? 'phone' : 'web';
      throw new ToolInputError({ message: `This app has no core/ folder, so its rules and logic live inside the existing face. A ${name} face cannot share them yet. `
        + `Do this first: move the app's rules, data and logic into core/ (plain TypeScript that must never import react-dom, react-native or expo), `
        + `make the existing screens import from core/, save it, then call apps.add_face again. After that, write real ${face === 'mobile' ? 'React Native' : 'React'} screens in ${face}/src that use core/. `
        + 'core/ was never created for this app; do not try to restore it.' });
    }
    patch['package.json'] = mergePackages(previous['package.json'] ?? base['package.json']!, starter['package.json']!);
    patch[facesManifestPath] = '{"version":1,"faces":["web","mobile"]}\n';
    const rollback = { patch: {} as Files, deletePaths: [] as string[] };
    for (const path of Object.keys(patch)) {
      if (Object.hasOwn(previous, path)) rollback.patch[path] = previous[path]!;
      else rollback.deletePaths.push(path);
    }
    return { patch, rollback };
  }
  return { facesScaffold, planFaceAddition };
}
