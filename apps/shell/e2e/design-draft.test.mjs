import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('a design draft opened with the dock closed lands after anything typed in the chat box', { timeout: 200_000 }, async t => {
  const { call, page } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Draft fixture', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Draft board' });
  await call('design.screen.add', { id, boardId, title: 'Trail Finder', frame: 'phone', html: '<h1>Trails</h1>' });
  const tab = await page('/design?app=' + id + '&board=' + boardId);
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  const composer = dock.locator('textarea.jini-composer-input');
  const build = tab.getByRole('complementary', { name: 'Design controls' }).getByRole('button', { name: 'Build in app', exact: true });
  await tab.frameLocator('iframe[title="Trail Finder"]').getByRole('heading', { name: 'Trails' }).waitFor();
  assert.equal(await dock.isVisible(), false, 'The draft must open the chat');
  const drafted = count => tab.waitForFunction(count =>
    document.querySelector('textarea.jini-composer-input')?.value.split('Build the Design screen').length === count + 1,
    count, { timeout: 20_000 });

  await build.click();
  await drafted(1);
  assert.ok((await composer.inputValue()).includes('Trail Finder'));

  await composer.fill('My own words');
  await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await tab.goBack();
  await build.click();
  await drafted(1);
  assert.ok((await composer.inputValue()).startsWith('My own words'));
});
