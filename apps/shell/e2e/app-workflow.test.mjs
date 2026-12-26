import assert from 'node:assert/strict';
import test from 'node:test';
import { appPlatforms, platformFaces } from '../src/shared/contracts.ts';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';

const timeout = { timeout: 120_000 };

test('a newly created app of each offered type accepts assistant test and preview status calls', timeout, async t => {
  const fixture = await actionFixture(t, { sandbox: true });
  for (const platform of Object.keys(appPlatforms)) {
    await t.test(platform, async () => {
      const { id } = await fixture.call('apps.create', { name: 'New ' + platform, platform });
      const tests = 'workspace.run_tests';
      const preview = 'workspace.preview_status';
      const { results } = await fixture.turn([
        { toolId: tests, input: {} }, { toolId: preview, input: {}, read: true },
      ], id);
      assert.deepEqual(toolOutput(results[0], tests), { status: 'empty', message: 'No tests yet' });
      const status = toolOutput(results[1], preview);
      assert.equal(status.lastBuild, null);
      assert.equal(status.observed, false);
      assert.equal(Boolean(status.phone), platformFaces(platform).mobile);
    });
  }
});

test('the microphone, runtime picker and Send keep separate hit areas in the chat footer', timeout, async t => {
  const fixture = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const tab = await browserTab(fixture, '/chat');
  const footer = tab.locator('.jini-composer-footer');
  const mic = footer.locator('.jini-push-to-talk');
  const picker = footer.locator('.jini-runtime-picker');
  const send = footer.getByRole('button', { name: 'Send', exact: true });
  const collisions = [];
  for (const width of [390, 760, 1280]) {
    await tab.setViewportSize({ width, height: 800 });
    const boxes = await Promise.all([mic, picker, send].map(control => control.boundingBox()));
    assert.ok(boxes.every(Boolean), 'All chat footer controls are visible at ' + width);
    t.diagnostic(JSON.stringify({ width, boxes }));
    const [microphone, ...otherControls] = boxes;
    if (otherControls.some(box => microphone.x < box.x + box.width - 1 && box.x < microphone.x + microphone.width - 1
      && microphone.y < box.y + box.height - 1 && box.y < microphone.y + microphone.height - 1)) collisions.push(width);
    assert.ok(boxes[2].x + boxes[2].width <= width, 'Send stays in view at ' + width);
  }
  assert.deepEqual(collisions, [], 'Widths where the microphone overlaps another control');
});

test('generated web starter HTML and JSON open as indented source in Code', timeout, async t => {
  const fixture = await actionFixture(t, { sandbox: true });
  const { id } = await fixture.call('apps.create', { name: 'Readable starter', platform: 'react' });
  await fixture.call('workspace.offline_todo', { id });
  const root = '/workspace?app=' + id + '&tab=code&file=';
  const tab = await browserTab(fixture, root + encodeURIComponent('web/index.html'));
  const html = tab.getByRole('textbox', { name: 'Editor for web/index.html', exact: true });
  await html.waitFor();
  const source = await html.inputValue();
  await tab.goto(fixture.url + root + encodeURIComponent('package.json'));
  const json = tab.getByRole('textbox', { name: 'Editor for package.json', exact: true });
  await json.waitFor();
  const manifest = await json.inputValue();
  assert.match(manifest, /\n  "scripts": \{\n    "dev": /);
  assert.match(source, /\n  <head>\n    <meta charset="utf-8">/);
  assert.match(source, /\n  <body>\n    <div id="root">/);
});
