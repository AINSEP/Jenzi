import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';
import { unseal } from './action-fixture.mjs';

// Spec web-mobile-both, slice 2b: a NEW Web or Mobile app uses the same layout as Both (web/, mobile/, core/).
// Apps made before that keep src/ and still preview (moving them needs the owner's OK).
test('new Web and Mobile apps start on web/, mobile/ and core/, and a src/ app still previews', { timeout: 90_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-source-layout-'));
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await shell?.close(); }
      finally {
        await unseal(data);
        await rm(data, { recursive: true, force: true });
      }
    }
  });
  shell = await startShell({ defaultDataDir: data });
  const request = (tool, input) => fetch(shell.url + '/api/tools/call', {
    method: 'POST', headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' }, body: JSON.stringify({ tool, input }),
  });
  const call = async (tool, input) => {
    const response = await request(tool, input);
    assert.equal(response.status, 200, `${tool}: ${await response.clone().text()}`);
    return response.json();
  };
  const refused = async (tool, input, pattern) => {
    const response = await request(tool, input);
    assert.notEqual(response.status, 200, `${tool} should refuse ${JSON.stringify(Object.keys(input.files ?? {}))}`);
    assert.match(await response.text(), pattern);
  };
  // Source written the way a native editor would, so no Expo SDK is needed to save it.
  const plant = async (id, files) => {
    for (const [path, content] of Object.entries(files)) {
      const target = join(data, id, 'files', path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
    }
  };
  const heading = text => `export default function App() { return <h1>${text}</h1>; }\n`;
  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
  await bindShellSession(page.context(), shell);
  page.setDefaultTimeout(20_000);
  const preview = async (id, text) => {
    await page.goto(`${shell.url}/workspace?app=${id}&tab=preview`);
    await page.frameLocator('iframe[title="React app preview"]').getByRole('heading', { name: text, exact: true }).waitFor();
  };

  // Web: the first save fills in web/index.html and web/src/main.tsx, and shared code in core/ previews too.
  const web = (await call('apps.create', { name: 'Layout Web', platform: 'react' })).id;
  let source = await call('workspace.read_source', { id: web });
  await refused('workspace.write_files', { id: web, revision: source.revision, files: { 'src/App.jsx': heading('Old place') } },
    /outside the editable source paths/);
  source = await call('workspace.write_files', { id: web, revision: source.revision, files: {
    'core/greeting.ts': "export const greeting = 'Hello from core';\n",
    'web/src/App.jsx': "import { greeting } from '../../core/greeting.ts';\nexport default function App() { return <h1>{greeting}</h1>; }\n",
  } });
  assert.deepEqual(Object.keys(source.files).sort(),
    ['__tests__/e2e/README.md', '__tests__/integration/README.md', '__tests__/unit/README.md',
      'core/greeting.ts', 'core/ports.ts', 'jenzi-check.mjs', 'jenzi.json', 'oxlint.json', 'package.json', 'tsconfig.json', 'web/index.html', 'web/src/App.jsx', 'web/src/main.tsx']);
  assert.match(source.files['web/index.html'], /src="\/src\/main\.tsx"/);
  await preview(web, 'Hello from core');
  // core/ is shared with a phone face, so it may not import a browser or phone runtime (agent saves are build-gated).
  await refused('workspace.write_files', { id: web, revision: source.revision, files: {
    'core/greeting.ts': "import 'react-dom/client';\nexport const greeting = 'Nope';\n",
  } }, /core\/ cannot import react-dom\/client/);

  // An app made before slice 2b keeps src/: it previews, saves there, and does not take web/ paths.
  const old = (await call('apps.create', { name: 'Layout Old Web', platform: 'react' })).id;
  await plant(old, {
    'index.html': '<!doctype html><div id="root"></div><script type="module" src="/src/main.jsx"></script>\n',
    'src/main.jsx': "import { createRoot } from 'react-dom/client';\nimport App from './App';\ncreateRoot(document.getElementById('root')).render(<App />);\n",
    'src/App.jsx': heading('Old src app'),
  });
  source = await call('workspace.read_source', { id: old });
  await refused('workspace.write_files', { id: old, revision: source.revision, files: { 'web/src/App.jsx': heading('Wrong place') } },
    /outside the editable source paths/);
  await call('workspace.write_files', { id: old, revision: source.revision, files: { 'src/App.jsx': heading('Old src app saved') } });
  await preview(old, 'Old src app saved');

  // Mobile: the phone face lives in mobile/src and its hooks in core/, and the Code tab opens the phone screen.
  const mobile = (await call('apps.create', { name: 'Layout Mobile', platform: 'expo' })).id;
  await plant(mobile, {
    'mobile/src/App.tsx': "import { Text } from 'react-native';\nimport { useSteps } from '../../core/hooks.ts';\n"
      + 'export default function App() { return <Text>{useSteps()} steps</Text>; }\n',
    'core/hooks.ts': 'export function useSteps() { return 3; }\n',
  });
  source = await call('workspace.read_source', { id: mobile });
  assert.equal(source.platform, 'expo');
  assert.deepEqual(Object.keys(source.files).sort(), ['core/hooks.ts', 'mobile/src/App.tsx']);
  await page.goto(`${shell.url}/workspace?app=${mobile}&tab=code`);
  await page.getByRole('textbox', { name: 'Editor for mobile/src/App.tsx' }).waitFor();

  // The New app form provisions the complete example, with no manual first save.
  await page.goto(shell.url + '/apps');
  await page.getByRole('button', { name: 'New app', exact: true }).click();
  const form = page.getByRole('form', { name: 'New app', exact: true });
  await form.getByRole('textbox', { name: 'App name' }).fill('Switch starter');
  await form.getByRole('radio', { name: 'React Native (Expo)', exact: true }).check();
  await form.getByRole('button', { name: 'Create app', exact: true }).click();
  await page.waitForURL(shell.url + '/workspace?app=*');
  const slug = new URL(page.url()).searchParams.get('app');
  const { id } = (await call('apps.list', {})).find(app => app.slug === slug);
  assert.ok(id && id !== mobile);
  const { files, platform, revision } = await call('workspace.read_source', { id });
  assert.equal(platform, 'expo');
  assert.deepEqual(Object.keys(files).sort(), ['__tests__/e2e/README.md', '__tests__/integration/README.md',
    '__tests__/unit/README.md', 'core/ports.ts', 'core/quiet-mode/hooks.ts', 'jenzi-check.mjs', 'jenzi.json', 'mobile/app.json',
    'mobile/index.js', 'mobile/package.json', 'mobile/src/App.tsx', 'oxlint.json', 'package.json', 'tsconfig.json']);
  const pkg = JSON.parse(files['package.json']);
  assert.equal(pkg.scripts.check, 'node jenzi-check.mjs');
  assert.equal(pkg.dependencies['@expo/ui'], '~58.1.0');
  for (const name of ['eslint', 'oxlint', 'dependency-cruiser']) {
    assert.ok(pkg.devDependencies[name]);
    assert.equal(pkg.dependencies[name], undefined);
  }
  assert.match(files['mobile/index.js'], /import App from '\.\/src\/App'/);
  assert.match(files['core/quiet-mode/hooks.ts'], /useState\(false\)/);
  const screen = files['mobile/src/App.tsx'];
  assert.match(screen, /import \{[^}]*Switch[^}]*\} from '@expo\/ui'/);
  assert.match(screen, /<Host[\s\S]*<Switch label="Quiet mode" value=\{quiet\} onValueChange=\{setQuiet\}/);
  assert.match(screen, /quiet \? 'Sounds off' : 'Sounds on'/);
  const checked = await call('workspace.check_code', { id });
  assert.equal(checked.revision, revision.revisionId);
  assert.equal(checked.ok, true, checked.output);
});
