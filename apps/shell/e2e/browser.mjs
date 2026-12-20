// jini-first: glue — Jenzi's Node test lifecycle and Chromium executable override.
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { after } from 'node:test';
import { bindShellSession } from '../server/browser-session.mjs';

// Some cases replace TMPDIR and delete it during teardown. Keep Chromium's
// process profile and artifacts in the batch's original environment.
const browserEnv = { ...process.env };
let browserPromise;

async function openBrowser() {
  const { chromium } = await import('playwright');
  const child = fork(new URL('./browser-process.mjs', import.meta.url), {
    env: browserEnv, execArgv: [], stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  const exited = once(child, 'exit');
  const endpoint = Promise.race([
    once(child, 'message').then(([message]) => {
      if (message.error) throw new Error(message.error);
      return message.endpoint;
    }),
    exited.then(([code, signal]) => { throw new Error(`Chromium launcher exited before startup (${signal ?? code})`); }),
  ]);
  async function stop() {
    if (child.connected) child.disconnect();
    const [code, signal] = await exited;
    if (code !== 0) throw new Error(`Chromium launcher failed to close (${signal ?? code})`);
  }
  try {
    return { browser: await chromium.connect(await endpoint), stop };
  } catch (error) {
    await stop().catch(() => {});
    throw error;
  }
}

// Register before running cases so the browser closes at file or batch teardown.
after(async () => {
  const shared = await browserPromise?.catch(() => undefined);
  await shared?.stop();
});

export async function newCase(options) {
  browserPromise ??= openBrowser().catch(error => {
    browserPromise = undefined;
    throw error;
  });
  return (await browserPromise).browser.newContext(options);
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
