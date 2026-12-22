import { expect, it } from 'vitest';
import { createFacePlanner } from '../server/add-face.ts';
import { appFacesFiles, expoFacesFiles, offlineTodoFiles } from '../server/starter.ts';
import { appFaces, facesManifestPath, reactSources, sourceLayout } from '../src/shared/contracts.ts';

const { planFaceAddition, facesScaffold } = createFacePlanner({ appFaces, facesManifestPath, sourceLayout });

it('starts new web apps, new web faces and the offline starter in TypeScript', () => {
  expect(facesScaffold('react', {})['web/index.html']).toContain('/src/main.tsx');
  expect(Object.keys(offlineTodoFiles())).toEqual(expect.arrayContaining(['web/src/main.tsx', 'web/src/App.tsx']));
  const added = planFaceAddition('expo', { ...expoFacesFiles, 'core/a.ts': 'export {};' }, 'web').patch;
  expect(Object.keys(added)).toEqual(expect.arrayContaining(['web/src/main.tsx', 'web/src/App.tsx']));
  expect(Object.keys(appFacesFiles).filter(path => path.endsWith('.jsx'))).toEqual([]);
  expect(reactSources(Object.keys(appFacesFiles))).toEqual({ app: 'web/src/App.tsx', entry: 'web/src/main.tsx' });
});

it('leaves a JSX app on its own entry, with no TypeScript entry added beside it', () => {
  const existing = { 'web/index.html': 'mine', 'web/src/main.jsx': 'mine', 'web/src/App.jsx': 'mine' };
  for (const scaffold of [facesScaffold('react', existing), facesScaffold('react', {}, { 'web/src/main.jsx': 'mine' })]) {
    expect(scaffold).not.toHaveProperty(['web/src/main.tsx']);
    expect(scaffold['web/index.html']).toContain('/src/main.jsx');
  }
  expect(reactSources(Object.keys(existing))).toEqual({ app: 'web/src/App.jsx', entry: 'web/src/main.jsx' });
  expect(reactSources(['src/main.jsx', 'src/App.jsx'])).toEqual({ app: 'src/App.jsx', entry: 'src/main.jsx' });
});
