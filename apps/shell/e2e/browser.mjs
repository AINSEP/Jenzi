// jini-first: glue — Jenzi's Node test lifecycle and Chromium executable override.
import { after } from 'node:test';
import { bindShellSession } from '../server/browser-session.mjs';
// The standalone cloud health probe explicitly owns and closes its Chromium.
export async function launchChromium({ headless = true } = {}) {
  const { chromium } = await import('playwright');
  return chromium.launch({ headless, executablePath: process.env.JENZI_E2E_CHROMIUM });
}

let browserPromise;

// Register at module load so the hook belongs to the file or batch, even when
// the first browser case is a nested test. Eval scripts own their own lifecycle.
if (process.env.NODE_TEST_CONTEXT) {
  after(async () => {
    const browser = await browserPromise?.catch(() => undefined);
    await browser?.close();
  });
}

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

// A separately killable browser for long-running checks with a hard deadline.
export async function launchBrowserServer({ headless }) {
  const { chromium } = await import('playwright');
  const server = await chromium.launchServer({ headless, executablePath: process.env.JENZI_E2E_CHROMIUM });
  try {
    return { server, browser: await chromium.connect(server.wsEndpoint()) };
  } catch (error) {
    server.process().kill('SIGKILL');
    throw error;
  }
}
