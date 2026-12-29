import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

const timeout = { timeout: 90_000 };
async function fixture(t, platform) {
  useFixturePorts(t, '5760-5769');
  const f = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, sandbox: true, previewListeners: true });
  const { id } = await f.call('apps.create', { name: 'Web inputs', platform });
  const read = () => f.call('workspace.read_source', { id });
  const save = async files => f.call('workspace.write_files', { id, revision: (await read()).revision, files });
  return { ...f, id, read, save, open: () => f.page('/workspace?app=' + id + '&tab=preview') };
}

test('React renders a portal using the root export of its declared react-dom', timeout, async t => {
  const f = await fixture(t, 'react');
  await f.save({ 'web/src/main.jsx': `
    import { createRoot } from 'react-dom/client';
    import { createPortal } from 'react-dom';
    createRoot(document.getElementById('root')).render(createPortal(<h1>Portal open</h1>, document.body));
  ` });
  const frame = (await f.open()).frameLocator('iframe[title="React app preview"]');
  await frame.getByRole('heading', { name: 'Portal open' }).waitFor();
});

test('Vue renders the TypeScript entry selected by the project index.html', timeout, async t => {
  const f = await fixture(t, 'vue');
  // Simulate an existing project with its own Vite entry. Keep the starter main.js as a detectable wrong choice.
  const html = (await f.read()).files['index.html'];
  const custom = html.replace('/src/main.js', '/src/main.ts');
  assert.notEqual(custom, html);
  await writeFile(join(f.profile, f.id, 'files/index.html'), custom);
  await f.save({ 'src/main.ts': `
    import { createApp, h } from 'vue';
    const title: string = 'TypeScript entry';
    createApp({ render: () => h('h1', title) }).mount('#root');
  ` });
  const frame = (await f.open()).frameLocator('iframe[title="Vue app preview"]');
  const heading = frame.getByRole('heading');
  await heading.waitFor();
  assert.equal(await heading.innerText(), 'TypeScript entry');
  assert.equal((await f.read()).files['index.html'], custom);
});

const main = 'web/src/main.tsx';
const mount = `document.getElementById('root')!.textContent = 'Web ready';`;
for (const [title, files] of [
  ['an SDK package name in a comment', { [main]: "// import { Plus } from 'lucide-react';\n" + mount }],
  ['a disabled image reference in a stylesheet', {
    [main]: "import './fixture.css';\n" + mount,
    'web/src/fixture.css': '/* .hero { background: url(./retired.png); } */ #root { color: green; }',
  }],
  ['standalone screens with no sample Board title policy', {
    [main]: "import { greeting } from '../../core/logic'; document.getElementById('root')!.textContent = greeting;",
    'mobile/src/App.tsx': "import { Text } from 'react-native'; import { greeting } from '../../core/logic'; export default () => <Text>{greeting}</Text>;",
    'core/logic.ts': "export const greeting = 'Web ready';",
  }],
  ['a local SVG imported as an image URL', {
    [main]: `import icon from './mark.svg';
      const image = new Image();
      image.onload = () => { if (image.naturalWidth === 18) { ${mount} } };
      image.src = icon;
      document.body.appendChild(image);`,
    'web/src/mark.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="16"><circle r="8" /></svg>',
  }],
]) {
  test('linked Vite preview accepts ' + title, timeout, async t => {
    const f = await fixture(t, 'linked');
    const saved = await f.save(files);
    const view = await f.call('workspace.preview', { id: f.id });
    assert.equal(view.error, undefined);
    assert.equal(view.artifact?.revision, saved.revision.revisionId);
    const tab = await f.page();
    await tab.goto(view.artifact.webUrl);
    await tab.getByText('Web ready', { exact: true }).waitFor();
    if (files['web/src/fixture.css']) assert.equal(await tab.locator('#root').evaluate(el => getComputedStyle(el).color), 'rgb(0, 128, 0)');
  });
}

test('a built app can save a file from the linked preview', timeout, async t => {
  const f = await fixture(t, 'linked');
  await f.save({ [main]: `
    const link = document.createElement('a');
    link.textContent = 'Save card';
    link.download = 'score-card.txt';
    link.href = URL.createObjectURL(new Blob(['82']));
    document.getElementById('root')!.append(link);` });
  const page = await f.open();
  const link = page.frameLocator('iframe[title="React web preview"]').getByText('Save card', { exact: true });
  await link.waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  assert.equal(download.suggestedFilename(), 'score-card.txt');
});
