import { ToolInputError } from '@jini-ai/core';
import { appFacesFiles, corePorts, expoFacesFiles } from './starter.ts';

type Files = typeof appFacesFiles;
type Face = 'web' | 'mobile';
const webScreen = `import React from 'react';

export default function App() {
  return <main><h1>Your web face is ready to build.</h1></main>;
}
`;

function phoneScreen(files: Files) {
  // Load shared code through Metro, without assuming a particular app API or calling an arbitrary hook.
  const shared = Object.keys(files).sort().find(path => /^core\/(?:[\w-]+\/)*[\w-]+\.[jt]sx?$/.test(path) && /\bexport\s/.test(files[path]!));
  const link = shared ? `import '../../${shared.replace(/\.[^.]+$/, '')}';\n` : '';
  return `import { Host, Text } from '@expo/ui';
${link}
export default function App() {
  return <Host style={{ flex: 1 }}><Text>Your phone face is ready to build.</Text></Host>;
}
`;
}

function mergePackages(base: string, addition: string) {
  const current = JSON.parse(base);
  const other = JSON.parse(addition);
  for (const key of ['dependencies', 'devDependencies', 'scripts']) {
    if (other[key]) current[key] = { ...current[key], ...other[key] };
  }
  return JSON.stringify(current, null, 2) + '\n';
}

export function createFacePlanner<Platform extends string>({ appFaces, facesManifestPath, sourceLayout }: {
  appFaces: (platform: Platform, files: Files) => Record<Face, boolean>;
  facesManifestPath: string;
  sourceLayout: (paths: string[]) => string;
}) {
  function facesScaffold(platform: Platform, files: Files): Files {
    const faces = appFaces(platform, files);
    if (!faces.web || !faces.mobile) {
      const starter = faces.mobile ? expoFacesFiles : appFacesFiles;
      return Object.keys(files).length ? starter : { ...starter, 'core/ports.ts': corePorts };
    }
    return { ...appFacesFiles, ...expoFacesFiles,
      'package.json': mergePackages(appFacesFiles['package.json']!, expoFacesFiles['package.json']!),
      [facesManifestPath]: '{"version":1,"faces":["web","mobile"]}\n' };
  }

  /** Compute the inverse from the actual bytes before the write, including absent pre-manifest files. */
  function planFaceAddition(platform: Platform, previous: Files, face: Face) {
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
    if (face === 'mobile') patch['mobile/src/App.tsx'] = phoneScreen(previous);
    else patch['web/src/App.jsx'] = webScreen;
    for (const path of Object.keys(patch)) {
      if (Object.hasOwn(previous, path)) throw new ToolInputError({ message: path + ' already exists. Keep it safe before adding this face.' });
    }
    // A face with nothing shared to import is a placeholder over duplicated logic, and a phone build that cannot resolve core/.
    if (!Object.keys(previous).some(path => /^core\/(?:[\w-]+\/)*[\w-]+\.[jt]sx?$/.test(path))) {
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
