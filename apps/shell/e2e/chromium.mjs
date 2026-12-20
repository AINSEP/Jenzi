// jini-first: glue — keep Jenzi's test executable override in both Chromium launch modes.
export async function launchChromium({ headless = true } = {}) {
  const { chromium } = await import('playwright');
  return chromium.launch({ headless, executablePath: process.env.JENZI_E2E_CHROMIUM });
}

export async function startChromiumServer({ headless }) {
  const { chromium } = await import('playwright');
  return chromium.launchServer({ host: '127.0.0.1', headless, executablePath: process.env.JENZI_E2E_CHROMIUM });
}

// A separately killable browser for long-running checks with a hard deadline.
export async function launchBrowserServer(options) {
  const { chromium } = await import('playwright');
  const server = await startChromiumServer(options);
  try {
    return { server, browser: await chromium.connect(server.wsEndpoint()) };
  } catch (error) {
    server.process().kill('SIGKILL');
    throw error;
  }
}
