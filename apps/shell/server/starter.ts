import { posix } from 'node:path';
import type { Files } from '../src/shared/contracts.ts';
import coreTypes from '../../../examples/linked-task-list/tsconfig.json' with { type: 'json' };
import coreLint from '../../../examples/linked-task-list/oxlint.json' with { type: 'json' };
import shellManifest from '../package.json' with { type: 'json' };

// The same entry is built by managed Preview and by the exported index.html.
const reactEntry = `import React from 'react';
import { createRoot } from 'react-dom/client';
import { KitErrorBoundary } from '@jini-ai/ui';
import App from './App';

createRoot(document.getElementById('root')).render(
  <KitErrorBoundary title="This app could not open. Try again to reopen it."
    onError={error => globalThis.__jenziPreviewRenderFault?.(error)}>
    <App />
  </KitErrorBoundary>,
);
`;

const typedReactEntry = reactEntry
  .replace("getElementById('root'))", "getElementById('root')!)")
  .replace("import App from './App';\n", "import App from './App';\n\ndeclare global {\n  var __jenziPreviewRenderFault: ((error: unknown) => void) | undefined;\n}\n");

export const appFiles: Files = {
  'package.json': JSON.stringify({ name: 'jenzi-react-app', private: true, type: 'module', scripts: { dev: 'vite', build: 'vite build', test: 'node --test' }, dependencies: {
    react: '19.3.0', 'react-dom': '19.3.0', '@jini-ai/ui': shellManifest.dependencies['@jini-ai/ui'],
  }, devDependencies: { vite: '7.3.8' } }, null, 2) + '\n',
  'index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>React app</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
`,
  'src/main.jsx': reactEntry,
};

// Managed Preview compiles this entry directly. Vite is only for standalone development.
export const vueAppFiles: Files = {
  'package.json': JSON.stringify({ name: 'jenzi-vue-app', private: true, type: 'module',
    scripts: { dev: 'vite', build: 'vite build', test: 'node --test' }, dependencies: { vue: '3.5.43' },
    devDependencies: { vite: shellManifest.dependencies.vite } }, null, 2) + '\n',
  'index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Vue app</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.js"></script>
  </body>
</html>
`,
  'src/main.js': `import { createApp, h, ref } from 'vue';

createApp({
  setup() {
    const count = ref(0);
    return () => h('main', [
      h('h1', 'Vue starter'),
      h('button', { type: 'button', onClick: () => count.value++ }, \`Count: \${count.value}\`),
    ]);
  },
}).mount('#root');
`,
  'vite.config.js': `export default {
  server: { host: '127.0.0.1', port: process.env.PORT === undefined ? 5173 : Number(process.env.PORT), strictPort: true },
};
`,
};

// A Mobile app runs only in Expo Go, so it installs no web runtime (react-dom, react-native-web).
export const expoDependencies = {
  expo: '58.1.1', '@expo/metro-runtime': '~58.0.18', react: '19.3.0', 'react-native': '0.88.1',
  // Universal Expo UI, at the version Expo SDK 58's bundledNativeModules names. Expo Go ships its native side.
  '@expo/ui': '~58.1.0',
  // Keeps the starter screen clear of the status bar. Expo Go ships its native side too.
  'react-native-safe-area-context': '~5.11.1',
};

export const expoAppFiles: Files = {
  'package.json': JSON.stringify({ name: 'jenzi-expo-app', private: true, main: 'index.js',
    scripts: { start: 'expo start', test: 'node --test' }, dependencies: expoDependencies }, null, 2) + '\n',
  'app.json': JSON.stringify({ expo: { name: 'Jenzi Expo app', slug: 'jenzi-expo-app' } }, null, 2) + '\n',
  'index.js': "import { registerRootComponent } from 'expo';\nimport App from './src/App';\n\nregisterRootComponent(App);\n",
};

// Share the same no-DOM compiler settings and lint ban as the linked starter.
const coreChecks = {
  'tsconfig.json': JSON.stringify(coreTypes, null, 2) + '\n',
  'oxlint.json': JSON.stringify(coreLint, null, 2) + '\n',
};

// Editable starter code, added only on first save. Each face injects its own adapters.
export const corePorts = `export type KeyValueStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};
export type Navigator<Intent> = { navigate(intent: Intent): void; back(): void };
export type HttpClient = (url: string, options: { method: 'GET' | 'POST'; body?: string }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
`;

// Spec web-mobile-both, slice 2b: a new Web or Mobile app has Both's layout, so its shared code is already in core/.
// Apps made before that keep appFiles or expoAppFiles. Vue apps stay on src/.
export const appFacesFiles: Files = {
  ...coreChecks,
  'package.json': JSON.stringify({ ...JSON.parse(appFiles['package.json']!),
    scripts: { dev: 'vite web', build: 'vite build web', test: 'node --test' } }, null, 2) + '\n',
  'jenzi.json': '{"version":1,"faces":["web"]}\n',
  'web/index.html': appFiles['index.html']!.replace('/src/main.jsx', '/src/main.tsx'),
  'web/src/main.tsx': typedReactEntry,
};

/** The faces starter that fits this source: an app already on main.jsx gets no second entry beside it. */
export function webStarter(files: Files): Files {
  if (!Object.hasOwn(files, 'web/src/main.jsx')) return appFacesFiles;
  const { 'web/src/main.tsx': _typed, ...shared } = appFacesFiles;
  return { ...shared, 'web/index.html': appFiles['index.html']!, 'web/src/main.jsx': reactEntry };
}

// The phone face runs from mobile/, like a Both app's. The root package.json holds the dependencies.
export const expoFacesFiles: Files = {
  ...coreChecks,
  'package.json': JSON.stringify({ name: 'jenzi-expo-app', private: true,
    scripts: { start: 'cd mobile && expo start', test: 'node --test' }, dependencies: expoDependencies }, null, 2) + '\n',
  'jenzi.json': '{"version":1,"faces":["mobile"]}\n',
  'mobile/package.json': JSON.stringify({ name: 'jenzi-expo-app-mobile', private: true, main: 'index.js' }, null, 2) + '\n',
  'mobile/app.json': expoAppFiles['app.json']!,
  'mobile/index.js': expoAppFiles['index.js']!,
};

// Keep the editable example separate from the scaffold used for user- and agent-written screens.
export const phoneSwitch = '<Switch label="Quiet mode" value={quiet} onValueChange={setQuiet} />';
// The screen apps were given before it kept clear of the status bar. Those apps still count as holding the sample.
const edgeToEdgeScreen = `import { Column, Host, Switch, Text } from '@expo/ui';
import { useQuietMode } from '../../core/quiet-mode/hooks';

export default function App() {
  const [quiet, setQuiet] = useQuietMode();
  return (
    <Host style={{ flex: 1, padding: 24 }}>
      <Column spacing={12}>
        ${phoneSwitch}
        <Text>{quiet ? 'Sounds off' : 'Sounds on'}</Text>
      </Column>
    </Host>
  );
}
`;
export const phoneStarter: Files = {
  ...expoFacesFiles,
  'core/ports.ts': corePorts,
  'core/quiet-mode/hooks.ts': `import { useState } from 'react';

export function useQuietMode() {
  return useState(false);
}
`,
  'mobile/src/App.tsx': `import { Column, Host, Switch, Text } from '@expo/ui';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useQuietMode } from '../../core/quiet-mode/hooks';

export default function App() {
  const [quiet, setQuiet] = useQuietMode();
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, padding: 24 }}>
        <Host style={{ flex: 1 }}>
          <Column spacing={12}>
            ${phoneSwitch}
            <Text>{quiet ? 'Sounds off' : 'Sounds on'}</Text>
          </Column>
        </Host>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
`,
};

/** The phone starter's sample hooks a write leaves behind: it replaced the sample screen, the hook is still the
 * starter's exact text and no code refers to it. A computed reference keeps it, as in the web ZIP. */
export function unusedPhoneStarterHooks(previous: Files, patch: Files): string[] {
  const screen = 'mobile/src/App.tsx';
  // core/hooks is where the starter kept its hook before feature folders.
  const samples = [phoneStarter[screen]!, edgeToEdgeScreen]
    .flatMap(sample => [sample, sample.replace('core/quiet-mode/hooks', 'core/hooks')]);
  if (!Object.hasOwn(patch, screen) || samples.includes(patch[screen]!) || !samples.includes(previous[screen]!)) return [];
  const code = Object.entries({ ...previous, ...patch })
    .filter(([path]) => /\.[cm]?[jt]sx?$/.test(path) && path !== 'jenzi-check.mjs');
  if (code.some(([, text]) => /\b(?:import|require)\s*[(.]|\\[ux]/.test(text))) return [];
  return ['core/quiet-mode/hooks', 'core/hooks'].flatMap(stem => {
    const hook = stem + '.ts';
    if (Object.hasOwn(patch, hook) || previous[hook] !== phoneStarter['core/quiet-mode/hooks.ts']) return [];
    const used = code.some(([path, text]) => path !== hook && (text.match(/[\w.@~-]*(?:\/[\w.@~-]+)+/g) ?? []).some(found => {
      const target = (found.startsWith('.') ? posix.join(posix.dirname(path), found) : found).replace(/\.[cm]?[jt]sx?$/, '');
      return target === stem || target.endsWith('/' + stem);
    }));
    return used ? [] : [hook];
  });
}

const todoHooks = `import { useState } from 'react';

type Task = { id: number; title: string; done: boolean };

export function useTodo() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [draft, setDraft] = useState('');
  const remaining = tasks.filter(task => !task.done).length;

  function addTask() {
    if (!draft.trim()) return;
    setTasks([...tasks, { id: Date.now(), title: draft.trim(), done: false }]);
    setDraft('');
  }

  function toggleTask(id: number) {
    setTasks(tasks.map(task => task.id === id ? { ...task, done: !task.done } : task));
  }

  function removeTask(id: number) {
    setTasks(tasks.filter(task => task.id !== id));
  }

  return { tasks, draft, setDraft, remaining, addTask, toggleTask, removeTask };
}
`;

const todoApp = `import React from 'react';
import { useTodo } from '../../core/tasks/hooks';
import './styles.css';

export default function App() {
  const { tasks, draft, setDraft, remaining, addTask, toggleTask, removeTask } = useTodo();

  return <main>
    <h1>Todo list</h1>
    <p>{remaining} {remaining === 1 ? 'task' : 'tasks'} left</p>
    <form onSubmit={event => { event.preventDefault(); addTask(); }}>
      <input aria-label="New task" placeholder="Write a new task…" value={draft} onChange={event => setDraft(event.target.value)} />
      <button>Add task</button>
    </form>
    <ul>{tasks.map(task => <li key={task.id}>
      <label><input type="checkbox" checked={task.done} onChange={() => toggleTask(task.id)} /> {task.title}</label>
      <button type="button" onClick={() => removeTask(task.id)}>Remove</button>
    </li>)}</ul>
  </main>;
}
`;

export function offlineTodoFiles(): Files {
  return {
    'web/src/main.tsx': typedReactEntry,
    'web/src/App.tsx': todoApp,
    'core/tasks/hooks.ts': todoHooks,
    'web/src/styles.css': `* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; padding: clamp(1rem, 6vw, 4rem) 1rem; background: #eef3f8; color: #182838; font: 16px/1.55 system-ui, sans-serif; }
main { max-width: 34rem; margin: 0 auto; padding: clamp(1.25rem, 5vw, 2.25rem); border: 1px solid #d4dfe9; border-radius: 18px; background: white; box-shadow: 0 12px 35px #273a4d15; }
h1 { margin: 0 0 .25rem; line-height: 1.15; letter-spacing: -.035em; }
p { margin: .5rem 0 1.25rem; color: #435a6e; }
form, li { display: flex; gap: .65rem; align-items: center; }
input:not([type=checkbox]) { flex: 1; min-width: 0; padding: .65rem; border: 1px solid #bfcbd6; border-radius: 7px; font: inherit; }
button { padding: .65rem .85rem; border: 0; border-radius: 7px; background: #174c6e; color: white; font: inherit; cursor: pointer; }
ul { padding: 0; list-style: none; }
li { justify-content: space-between; padding: .5rem 0; border-top: 1px solid #dde6ed; }
`,
  };
}

/** Work on the web ZIP copy only. Preserve owner bytes and retain template
 * material whenever a reference could be computed rather than literal. */
export function prepareWebArchive(files: Files, { escapedTitle, stem }: { escapedTitle: string; stem: string },
  { generated, pinnedUi }: { generated: boolean; pinnedUi: boolean }) {
  const index = Object.hasOwn(files, 'web/index.html') ? 'web/index.html' : 'index.html';
  if (files[index] === appFiles['index.html'] || files[index] === appFacesFiles['web/index.html']) {
    files[index] = files[index].replace('<title>React app</title>', () => `<title>${escapedTitle}</title>`);
  }
  if (!generated) return false;
  const manifest = JSON.parse(files['package.json']);
  manifest.name = stem;
  const source = Object.entries(files).filter(([path]) => path !== 'package.json' && path !== 'jenzi-check.mjs');
  const dynamic = source.some(([, text]) => /\b(?:import|require)\s*[(.]|\\[ux]/.test(text));
  if (!dynamic) {
    const used = (token: string) => source.some(([, text]) => text.includes(token));
    if (!pinnedUi && !used('@jini-ai/ui')) delete manifest.dependencies['@jini-ai/ui'];
    // core/hooks.ts is where apps saved before feature folders keep the starter's hooks.
    for (const hooks of index === 'web/index.html' ? ['core/tasks/hooks.ts', 'core/hooks.ts'] : ['src/hooks.ts']) {
      if (files[hooks] === todoHooks && !used('hooks')) delete files[hooks];
    }
    const styles = index === 'web/index.html' ? 'web/src/styles.css' : 'src/styles.css';
    if (files[styles] === offlineTodoFiles()['web/src/styles.css'] && !used('styles.css')) delete files[styles];
  }
  files['package.json'] = JSON.stringify(manifest, null, 2) + '\n';
  return addGeneratedReactChecks(files, index);
}
export const generatedCheckPath = 'check-generated.mjs';

// jini-first: glue — select the exported React source roots and report the shared analyzer's findings.
// Jenzi runs these same bytes on a saved web app, so a finding never waits until after export.
export const generatedChecker = `import { globSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { checkGeneratedApp } from '@jini-ai/devops/generated-app-checks';

const roots = ['web/src', 'src', 'core', 'server'];
const paths = roots.flatMap(root => globSync(root + '/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}', {
  exclude: ['**/node_modules', '**/__tests__', '**/node_modules/**', '**/__tests__/**'],
})).sort();

function readSource(path) {
  // A standalone checkout may contain links. Never read through one.
  if (realpathSync(path) !== resolve(path) || !statSync(path).isFile()) {
    throw new Error('Expected a regular source file: ' + path);
  }
  return [path.split(sep).join('/'), readFileSync(path, 'utf8')];
}

// The shared analyzer has no Vite or React types, and reads files without imports as one scope.
// npm run check knows these forms and still reports the real errors among them.
function missingPlatformType({ path, line, rule }, sources) {
  if (path.startsWith('server/')) return false;
  const text = sources[path].split('\\n')[line - 1] ?? '';
  if (rule === 'TS2339') return /\\bimport\\.meta\\.env\\b|\\bthis\\.(?:props|setState)\\b/.test(text);
  if (rule === 'TS2322' || rule === 'TS2741') return /\\.[jt]sx$/.test(path) && /<[A-Za-z]/.test(text);
  return rule === 'TS2393' || rule === 'TS2451';
}

async function runChecks(sources) {
  const checked = Object.entries(sources).filter(([path]) => !/\\.d\\.[cm]?ts$/.test(path));
  const bytes = checked.reduce((total, [, text]) => total + Buffer.byteLength(text), 0);
  // npm run check has no size limit and covers the same rules.
  if (checked.length > 300 || bytes > 2_000_000) return console.log('Generated app checks skipped: over 300 files or 2 MB.');
  const { findings } = await checkGeneratedApp({ sources }, { browser: true });
  const actionable = findings.filter(finding => !missingPlatformType(finding, sources));
  for (const { path, line, severity, rule } of actionable) console.log(path + ':' + line + ' ' + severity + ' ' + rule);
  if (actionable.some(({ severity }) => severity === 'error')) process.exitCode = 1;
  else console.log('Generated app checks passed.');
}

await runChecks(Object.fromEntries(paths.map(readSource)));
`;

const smokeTestPath = '__tests__/integration/web-entry.test.mjs';

function smokeTest(index: string) {
  return `import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('the web document mounts the app from a saved module', async () => {
  const index = new URL('../../${index}', import.meta.url);
  const html = await readFile(index, 'utf8');
  assert.match(html, /\\bid=["']root["']/);
  const entry = html.match(/<script\\b(?=[^>]*\\btype=["']module["'])[^>]*\\bsrc=["']\\/?(src\\/[\\w./-]+)["']/i);
  assert.ok(entry, 'Expected a local module in src/');
  assert.ok((await readFile(new URL(entry[1], index), 'utf8')).trim(), 'The module is empty');
});
`;
}

/** Add the standalone checks only to a managed export, leaving owner scripts and tests in place. */
function addGeneratedReactChecks(files: Files, index: string) {
  const manifest = JSON.parse(files['package.json']!);
  // The workflow calls the existing code checks as well as the new lane.
  if (!Object.hasOwn(files, 'jenzi-check.mjs') || !manifest.scripts?.check) return false;
  files[generatedCheckPath] = generatedChecker;
  files[smokeTestPath] ??= smokeTest(index);
  manifest.scripts['check:generated'] = 'node --max-old-space-size=512 ' + generatedCheckPath;
  manifest.devDependencies = { ...manifest.devDependencies, '@jini-ai/devops': shellManifest.dependencies['@jini-ai/devops'] };
  files['package.json'] = JSON.stringify(manifest, null, 2) + '\n';
  return true;
}
