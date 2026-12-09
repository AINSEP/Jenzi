import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('Design toolbar and inspector follow the shared shell theme', { timeout: 90_000 }, async t => {
  const { call, page } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Field Notes', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Weekend guide' });
  await call('design.screen.add', { id, boardId, title: 'Trail overview', frame: 'phone',
    html: '<style>body { background: #f4efe4; color: #263e30; font: 18px system-ui; padding: 28px } h1 { font: bold 48px Georgia; margin: 32px 0 } p { line-height: 1.55 } hr { border: 0; border-top: 1px solid #879b89 }</style><small>FIELD NOTES / WEEKEND GUIDE</small><h1>Take the long way.</h1><p>A trail, a thermos, and no particular hurry.</p><hr><p>01 · The ridge walk<br>02 · A quieter trail</p>' });
  const tab = await page('/design?app=' + id + '&board=' + boardId);
  await tab.frameLocator('iframe[title="Trail overview"]').getByRole('heading', { name: 'Take the long way.' }).waitFor();
  const dark = tab.getByRole('button', { name: 'Switch to dark mode', exact: true });
  const light = tab.getByRole('button', { name: 'Switch to light mode', exact: true });
  if (await light.isVisible()) await light.click();
  await dark.waitFor();

  const shot = process.env.JENZI_DESIGN_SCREENSHOT;
  if (shot) await tab.screenshot({ path: shot, animations: 'disabled' });

  const controls = [
    ['.design-toolbar', 'dash-panel', 'backgroundColor', '--surface'],
    ['.design-inspector', 'dash-panel', 'backgroundColor', '--surface'],
    ['.design-toolbar input[name=title]', 'jini-input', 'borderTopColor', '--border-strong'],
    ['.design-app-picker', 'design-app-picker', 'backgroundColor', '--surface'],
    ['.design-app-picker select', 'jini-input', 'backgroundColor', 'transparent'],
    ['.design-inspector textarea', 'jini-input', 'backgroundColor', '--surface'],
    ['.design-toolbar button[type=submit]', 'jini-btn-primary', 'backgroundColor', '--primary'],
    ['.design-inspector button[type=submit]', 'jini-btn-primary', 'color', '--primary-ink'],
    ['.design-inspector .design-build', 'jini-btn-secondary', 'borderTopColor', '--border-strong'],
  ];
  for (const scheme of ['light', 'dark']) {
    if (scheme === 'dark') {
      await dark.click();
      await light.waitFor();
    }
    for (const [selector, className, property, token] of controls) {
      const actual = await tab.locator(selector).first().evaluate((element, { className, property, token }) => {
        const probe = document.createElement('span');
        probe.style.color = token.startsWith('--') ? 'var(' + token + ')' : token;
        element.parentElement.append(probe);
        const expected = getComputedStyle(probe).color;
        probe.remove();
        return { sharedClass: element.classList.contains(className), color: getComputedStyle(element)[property], expected };
      }, { className, property, token });
      assert.equal(actual.color, actual.expected, scheme + ': ' + selector + ' must use ' + token);
      assert.ok(actual.sharedClass, selector + ' must use the shared ' + className + ' class');
    }
  }
  if (shot) await tab.screenshot({ path: join(shot, '..', 'design-after-dark.png'), animations: 'disabled' });
});
