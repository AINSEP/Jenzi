import { expect, it } from 'vitest';
import { appFaces, facesManifestPath, sourceLayout } from '../composition/app-catalog.ts';
import { createFacePlanner } from '../server/add-face.ts';
import { appFacesFiles, appFiles, expoDependencies, expoFacesFiles } from '../server/starter.ts';

const { planFaceAddition, facesScaffold } = createFacePlanner({ appFaces, facesManifestPath, sourceLayout });

it('pins one React in both starters', () => {
  for (const starter of [appFacesFiles, expoFacesFiles]) {
    expect(JSON.parse(starter['package.json']!).dependencies.react).toBe('19.3.0');
  }
});

it.each(['mobile', 'web'] as const)('merges %s without replacing source and rolls back exactly', face => {
  const platform = face === 'mobile' ? 'react' : 'expo';
  const starter = face === 'mobile' ? appFacesFiles : expoFacesFiles;
  const pkg = JSON.parse(starter['package.json']!);
  pkg.dependencies.extra = '1.0.0';
  const previous = { ...starter, 'package.json': JSON.stringify(pkg), 'core/greeting.ts': "export const greeting = 'Hello';" };
  const { patch, rollback } = planFaceAddition(platform, previous, face);
  expect(Object.keys(patch).every(path => ['package.json', 'jenzi.json'].includes(path) || path.startsWith(face + '/'))).toBe(true);
  const merged = JSON.parse(patch['package.json']!);
  const web = JSON.parse(appFacesFiles['package.json']!);
  expect(merged.dependencies).toEqual({ ...web.dependencies, ...expoDependencies, extra: '1.0.0' });
  expect(merged.scripts).toEqual({ ...web.scripts, start: 'cd mobile && expo start' });
  expect(merged.devDependencies).toEqual(web.devDependencies);
  if (face === 'mobile') expect(patch['mobile/src/App.tsx']).toContain('../../core/greeting');
  const restored: Record<string, string> = { ...previous, ...patch, ...rollback.patch };
  for (const path of rollback.deletePaths) delete restored[path];
  expect(restored).toEqual(previous);
});

it('refuses migration, duplicate faces, and clobbering a native file', () => {
  expect(() => planFaceAddition('react', appFiles, 'mobile')).toThrow(/older src/);
  expect(() => planFaceAddition('expo', expoFacesFiles, 'mobile')).toThrow(/already/);
  expect(() => planFaceAddition('react', { ...appFacesFiles, 'mobile/src/App.tsx': 'mine' }, 'mobile')).toThrow(/already/);
});

it.each([['react', 'mobile', appFacesFiles], ['expo', 'web', expoFacesFiles]] as const)('refuses to add a %s app a %s face when it has no core/, and says what to do', (platform, face, starter) => {
  const message = (() => { try { planFaceAddition(platform, { ...starter }, face); return ''; } catch (error) { return (error as Error).message; } })();
  expect(message).toMatch(/no core\/ folder/);
  expect(message).toMatch(/move .*into core\//i);
  expect(message).toMatch(/real .*screens/i);
  expect(message).toMatch(/never import react-dom, react-native or expo/);
});

it('accepts any core source file as the shared layer, so a starter app still adds a face', () => {
  expect(() => planFaceAddition('react', { ...appFacesFiles, 'core/ports.ts': 'export interface P {}' }, 'mobile')).not.toThrow();
});

it.each(['expo', 'react'] as const)('gives new %s projects the shared compiler, lint and adapter boundaries', platform => {
  const scaffold = facesScaffold(platform, {});
  expect(JSON.parse(scaffold['tsconfig.json']!)).toMatchObject({
    include: ['core'], compilerOptions: { types: [], lib: ['ES2022'] },
  });
  const lint = JSON.parse(scaffold['oxlint.json']!);
  const [, rule] = lint.overrides[0].rules['no-restricted-imports'];
  expect(rule.patterns[0].group).toEqual(expect.arrayContaining(['react-dom/*', 'react-native', 'expo', '@expo/*']));
  expect(scaffold['core/ports.ts']).toContain('KeyValueStorage');
  // Deleting or replacing an editable adapter file remains a durable owner choice.
  expect(facesScaffold(platform, scaffold)).not.toHaveProperty(['core/ports.ts']);
});
