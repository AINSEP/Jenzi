import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';
import { phonePng } from './fixtures/phone-runtime.mjs';

test('the assistant saves an attached image byte for byte, and one bad source writes nothing',
  { timeout: 120_000 }, async t => {
    const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
    const { id } = await fx.call('apps.create', { name: 'Attached image', platform: 'react' });
    const tab = await browserTab(fx, '/workspace?app=' + id + '&tab=code');
    const dock = tab.getByRole('complementary', { name: 'Assistant' });
    if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
    const png = Buffer.from(phonePng, 'base64');
    await dock.getByTestId('composer-attachment-input').setInputFiles([{ name: 'holiday.png', mimeType: 'image/png', buffer: png }]);
    await dock.getByRole('button', { name: 'Remove holiday.png', exact: true }).waitFor();

    const good = { attachment: 'holiday.png' };
    const { results } = await fx.send(tab, [
      { toolId: 'workspace.write_files', input: { assets: { 'assets/first.png': good, 'assets/missing.png': { attachment: 'other.png' } } } },
      { toolId: 'workspace.read', input: {} },
      { toolId: 'workspace.write_files', input: { assets: { 'assets/holiday.png': good } } },
      { toolId: 'workspace.read', input: {} },
    ], 'Put the attached photo in the app.');

    assert.equal(results[0].isError, true);
    assert.match(JSON.stringify(results[0]), /assets\/missing\.png: No attached file is named/);
    assert.deepEqual(Object.keys(toolOutput(results[1], 'workspace.read').assets ?? {}), []);
    toolOutput(results[2], 'workspace.write_files');
    assert.deepEqual(toolOutput(results[3], 'workspace.read').assets,
      { 'assets/holiday.png': { sha256: createHash('sha256').update(png).digest('hex'), size: png.byteLength } });
  });
