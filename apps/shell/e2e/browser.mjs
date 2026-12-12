import { bindShellSession } from '../server/browser-session.mjs';
export async function launchChromium({ headless = true } = {}) {
  const { chromium } = await import('playwright');
  return chromium.launch({ headless, executablePath: process.env.JENZI_E2E_CHROMIUM });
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
      const browser = await launchChromium();
      t.after(() => browser.close());
      const page = await browser.newPage();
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
