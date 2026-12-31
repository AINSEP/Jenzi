import { renderReactPreview } from '@jenzi/preview/server';
import { expect, it } from 'vitest';
import { createFacePlanner } from '../server/add-face.ts';
import { appFacesFiles, expoFacesFiles, offlineTodoFiles, phoneStarter, prepareWebArchive, unusedPhoneStarterHooks } from '../server/starter.ts';
import { appFaces, facesManifestPath, isExpoProjectPath, reactSources, sourceLayout } from '../src/shared/contracts.ts';

const { planFaceAddition, facesScaffold } = createFacePlanner({ appFaces, facesManifestPath, isExpoProjectPath, sourceLayout });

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

it('previews the entry web/index.html names and resolves a bare import in Vite order', async () => {
  const host = { root: process.cwd(), resolveRuntime: (name: string) => name, errorScript: '', storageScript: '',
    dependencyNames: async () => new Set<string>(), packageNameForImport: () => undefined };
  const html = await renderReactPreview(host, {
    'web/index.html': '<script type="module" src="/src/main.tsx"></script>',
    'web/src/main.jsx': 'document.title = "stale-entry";',
    'web/src/main.tsx': 'import label from "./App"; document.title = label;',
    'web/src/App.jsx': 'export default "jsx-app";',
    'web/src/App.tsx': 'export default "tsx-app";',
  }, undefined, 'faces');
  expect(html).toContain('jsx-app');
  expect(html).not.toContain('tsx-app');
  expect(html).not.toContain('stale-entry');
});

it('reads module attributes from HTML and refuses an incomplete tag before entry fallback', async () => {
  const host = { root: process.cwd(), resolveRuntime: (name: string) => name, errorScript: '', storageScript: '',
    dependencyNames: async () => new Set<string>(), packageNameForImport: () => undefined };
  const preview = (html: string) => renderReactPreview(host, {
    'web/index.html': html, 'web/src/main.jsx': 'document.title = "fallback";',
    'web/src/start.ts': 'document.title = "selected";',
  }, undefined, 'faces');
  expect(await preview('<script data-label="a > b" type=module src="/src/start.ts"></script>')).toContain('selected');
  await expect(preview('<script type=module src="')).rejects.toThrow('Could not parse index.html');
});

it('the web ZIP still prunes the unused starter hooks of an app saved with flat core/hooks.ts', () => {
  const hooks = offlineTodoFiles()['core/tasks/hooks.ts']!;
  for (const used of [false, true]) {
    const files = { 'web/index.html': '', 'package.json': '{"dependencies":{}}',
      'web/src/App.tsx': used ? "import { useTodo } from '../../core/hooks';" : '', 'core/hooks.ts': hooks };
    prepareWebArchive(files, { escapedTitle: 'Old', stem: 'old' }, { generated: true, pinnedUi: false });
    expect(Object.hasOwn(files, 'core/hooks.ts')).toBe(used);
  }
});

it('drops the unused phone starter hook only when its screen is replaced and the hook is untouched', () => {
  const screen = 'mobile/src/App.tsx';
  const next = { [screen]: "import { useTasks } from '../../core/tasks/hooks';", 'core/tasks/hooks.ts': 'export {};' };
  const hook = phoneStarter['core/quiet-mode/hooks.ts']!;
  const old = { ...phoneStarter, 'core/hooks.ts': hook,
    [screen]: phoneStarter[screen]!.replace('core/quiet-mode/hooks', 'core/hooks') };
  delete (old as Record<string, string>)['core/quiet-mode/hooks.ts'];
  expect(unusedPhoneStarterHooks(phoneStarter, next)).toEqual(['core/quiet-mode/hooks.ts']);
  expect(unusedPhoneStarterHooks(old, next)).toEqual(['core/hooks.ts']);
  expect(unusedPhoneStarterHooks({ ...phoneStarter, 'core/quiet-mode/hooks.ts': hook + '// mine' }, next)).toEqual([]);
  expect(unusedPhoneStarterHooks(phoneStarter, { [screen]: "import '../../core/quiet-mode/hooks';" })).toEqual([]);
  expect(unusedPhoneStarterHooks(old, { ...next, 'core/sound/logic.ts': "export * from '../hooks';" })).toEqual([]);
});

it('keeps a new phone screen clear of the status bar', () => {
  const screen = 'mobile/src/App.tsx';
  const added = planFaceAddition('react', { ...appFacesFiles, 'core/a.ts': 'export {};' }, 'mobile').patch;
  for (const text of [phoneStarter[screen]!, added[screen]!]) {
    expect(text).toContain("from 'react-native-safe-area-context'");
    expect(text).toMatch(/<SafeAreaView[\s\S]*<Host/);
  }
  expect(JSON.parse(phoneStarter['package.json']!).dependencies).toHaveProperty('react-native-safe-area-context');
});

it('still counts the screen older apps were given as the sample', () => {
  const screen = 'mobile/src/App.tsx';
  const before = phoneStarter[screen]!
    .replace("import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';\n", '')
    .replace(/  return \([\s\S]*\n  \);\n/, `  return (
    <Host style={{ flex: 1, padding: 24 }}>
      <Column spacing={12}>
        <Switch label="Quiet mode" value={quiet} onValueChange={setQuiet} />
        <Text>{quiet ? 'Sounds off' : 'Sounds on'}</Text>
      </Column>
    </Host>
  );
`);
  const next = { [screen]: "import { useTasks } from '../../core/tasks/hooks';", 'core/tasks/hooks.ts': 'export {};' };
  expect(unusedPhoneStarterHooks({ ...phoneStarter, [screen]: before }, next)).toEqual(['core/quiet-mode/hooks.ts']);
});

it('says so when a long build error is cut', async () => {
  const host = { root: process.cwd(), resolveRuntime: (name: string) => name, errorScript: '', storageScript: '',
    dependencyNames: async () => new Set<string>(), packageNameForImport: () => undefined };
  const imports = Array.from({ length: 80 }, (_, index) => `import './missing-${index}';`).join('\n');
  await expect(renderReactPreview(host, {
    'web/index.html': '<script type="module" src="/src/main.tsx"></script>',
    'web/src/main.tsx': imports,
  }, undefined, 'faces')).rejects.toThrow('The rest is not shown.');
});
