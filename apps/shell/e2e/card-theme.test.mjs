import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';
import { useFixturePorts } from './sandbox-shell.mjs';

// The framed card is a sandboxed document, so it follows the theme only if the host hands it the colours.
test('a framed approval card takes the dark theme of the app around it', { timeout: 90_000 }, async t => {
  useFixturePorts(t, '5820-5829');
  const { page, call } = await actionFixture(t, { sandbox: true });
  await call('appearance.set', { theme: 'glide', mode: 'dark' });
  const tab = await page('/settings?tab=agents');
  await tab.getByRole('button', { name: 'Lock local access', exact: true }).click({ timeout: 15_000 });
  await tab.getByLabel('MCP token', { exact: true }).waitFor();
  await tab.getByRole('button', { name: 'Unlock local access' }).click();
  const card = tab.frameLocator('iframe[title="Confirm action"]');
  await card.getByRole('button', { name: 'Allow once' }).waitFor();
  const colour = name => tab.evaluate(name => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = `var(${name})`;
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  }, name);
  assert.equal(await card.locator('body').evaluate(node => getComputedStyle(node).color), await colour('--jini-text'));
});
