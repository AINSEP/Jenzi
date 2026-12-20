// jini-first: glue — Jenzi's Node test lifecycle and Chromium executable override.
import { after } from 'node:test';
import { bindShellSession } from '../server/browser-session.mjs';
import { launchChromium } from './chromium.mjs';

let browserPromise;

// Register before running cases so the browser closes at file or batch teardown.
after(async () => {
  const browser = await browserPromise?.catch(() => undefined);
  await browser?.close();
});

export async function newCase(options) {
  browserPromise ??= launchChromium().catch(error => {
    browserPromise = undefined;
    throw error;
  });
  return (await browserPromise).newContext(options);
}

export async function casePage(t, options) {
  const context = await newCase(options);
  t.after(() => context.close());
  return context.newPage();
}

export function testBrowser() {
  const kind = process.env.JENZI_E2E_BROWSER || 'playwright';
  if (kind === 'ainsep') return {
    kind,
    async open(t, url) {
      const { openAinsep } = await import('./ainsep-browser.mjs');
      return openAinsep(t, url);
    },
  };
  if (kind !== 'playwright') throw new Error(`Unknown JENZI_E2E_BROWSER ${kind}. Choose playwright or ainsep.`);
  return {
    kind,
    async open(t, url, shell) {
      const page = await casePage(t);
      await bindShellSession(page.context(), shell);
      await page.goto(url);
      const control = (role, name) => page.getByRole(role, { name, exact: true });
      return {
        click: (role, name) => control(role, name).click({ timeout: 15_000 }),
        fill: (name, value) => control('textbox', name).fill(value, { timeout: 15_000 }),
        see: (value, timeout = 15_000) => page.getByText(value, { exact: true }).first().waitFor({ state: 'visible', timeout }),
      };
    },
  };
}
