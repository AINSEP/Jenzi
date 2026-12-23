import { chromium } from 'playwright';
import { bindShellSession, shellWindow } from './browser-session.mjs';
import { startShell } from './start.mjs';

const shell = await startShell();
try {
  const browser = await chromium.launch({ headless: false, executablePath: process.env.JENZI_E2E_CHROMIUM });
  try {
    const context = await browser.newContext(shellWindow);
    await bindShellSession(context, shell);
    const page = await context.newPage();
    await page.goto(shell.url);
    console.log(`Jenzi is running at ${shell.url} (PID ${process.pid})`);
    await new Promise(resolve => {
      context.on('close', resolve);
      context.on('page', tab => tab.once('close', () => { if (!context.pages().length) resolve(undefined); }));
      page.once('close', () => { if (!context.pages().length) resolve(undefined); });
      for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, resolve);
    });
  } finally { await browser.close(); }
} finally { await shell.close(); }
