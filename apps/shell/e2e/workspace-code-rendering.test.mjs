import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';

test('the source editor aligns its headers and shows scrollable syntax colors in both modes', { timeout: 100_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true });
  const { id } = await fx.call('apps.create', { name: 'Fixture', platform: 'react' });
  const { revision } = await fx.call('workspace.read_source', { id });
  const path = 'web/src/App.jsx';
  const source = 'export default function App() { return "' + 'text '.repeat(220) + '"; }\n';
  await fx.call('workspace.write_files', { id, revision, files: { [path]: source } });

  const tab = await browserTab(fx, '/workspace?app=' + id + '&tab=code');
  const tree = tab.getByRole('tree', { name: 'Project files' });
  await tree.waitFor();
  for (const folder of ['web', 'web/src'].map(path => tree.getByTitle(path, { exact: true }))) {
    if (await folder.count() && (await folder.getAttribute('aria-expanded')) === 'false') await folder.click();
  }
  await tree.getByTitle(path, { exact: true }).click();
  const editor = tab.getByRole('textbox', { name: 'Editor for ' + path });
  assert.equal(await editor.inputValue(), source);

  let previousColors = [];
  for (const mode of ['light', 'dark']) {
    await tab.evaluate(value => { document.documentElement.dataset.colorScheme = value; }, mode);
    const highlighted = await tab.waitForFunction(previous => {
      const spans = document.querySelectorAll('.source-backdrop .lines span[style*="color"]');
      const colors = [...new Set(Array.from(spans, span => span.style.color))];
      return colors.length > 1 && colors.some(color => !previous.includes(color)) && colors;
    }, previousColors);
    previousColors = await highlighted.jsonValue();
    await highlighted.dispose();
  }

  await editor.evaluate(node => { node.scrollLeft = node.scrollWidth; });
  await tab.waitForFunction(() => {
    const editor = document.querySelector('.source-editor textarea');
    return editor.scrollLeft > 0 && editor.scrollLeft === document.querySelector('.source-backdrop').scrollLeft;
  });

  const [files, sourceHeader] = await tab.locator('.file-tree h2, .editor header').evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().bottom));
  assert.equal(files, sourceHeader, 'The file list and source header rules align');
});
