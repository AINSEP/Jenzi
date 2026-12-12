import assert from 'node:assert/strict';
import { launchBrowserServer } from '../../apps/shell/e2e/browser.mjs';
import { observeReply, parseEvents } from '../../apps/shell/e2e/shell-tools.mjs';
import { clickRepair } from '../../apps/shell/e2e/fixtures/preview-repair.mjs';
import { verifyTrace } from './trace.mjs';

const dock = page => page.getByRole('complementary', { name: 'Assistant' });

export async function bounded(work, ms, label) {
  let timer;
  try {
    return await Promise.race([work(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} exceeded ${ms / 1000}s`)), ms);
    })]);
  } finally { clearTimeout(timer); }
}

export async function startCheck({ headless, onWatchdog, onWarning = console.warn }) {
  let instance, watchdog;
  function arm(seconds) {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      try {
        instance?.server.process().kill('SIGKILL');
        onWatchdog();
      } finally { process.exit(2); }
    }, seconds * 1000);
  }
  arm(120);
  try { instance = await launchBrowserServer({ headless }); }
  catch (error) { clearTimeout(watchdog); throw error; }
  return {
    arm,
    async page() {
      return instance.browser.newPage({ viewport: { width: 1440, height: 950 }, reducedMotion: 'reduce' });
    },
    disarm: () => clearTimeout(watchdog),
    async close({ keepWatchdog = false } = {}) {
      // A heavy Preview can take a while to drain. The case watchdog remains
      // armed until the browser server has actually stopped.
      const slow = setTimeout(() => onWarning('Browser shutdown is taking longer than 5s'), 5000);
      try {
        try {
          for (const context of instance.browser.contexts()) {
            await Promise.all(context.pages().map(page => page.close()));
            await context.close();
          }
          await instance.browser.close();
        } finally { await instance.server.close(); }
      } catch (error) {
        const child = instance.server.process();
        if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
        throw error;
      } finally {
        clearTimeout(slow);
        if (!keepWatchdog) clearTimeout(watchdog);
      }
    },
  };
}

// Listen only to the shell's approval surfaces. Never click a button inside generated app content.
export function watchApprovals(page, approvals, { allowDownloads = false } = {}) {
  const failure = Promise.withResolvers();
  const seen = new WeakSet();
  async function inspect(frame) {
    if (frame.parentFrame() !== page.mainFrame() || seen.has(frame)) return;
    seen.add(frame);
    const title = await (await frame.frameElement()).getAttribute('title');
    if (!['Confirm action', 'Expo download approval'].includes(title)) return;
    // Both also displays an optional SDK offer when only its web face is under test.
    if (title === 'Expo download approval' && !allowDownloads) return;
    if (!allowDownloads) throw new Error(`Unexpected approval: ${title}`);
    const button = frame.getByRole('button', { name: /^(Allow once|Download once|Approve|Confirm)$/ });
    const label = await button.innerText({ timeout: 10_000 });
    // The only consequential action the app-building cases need is a package download.
    if (title === 'Confirm action' && !await frame.getByText('Download this React Preview package?', { exact: true }).isVisible()) {
      throw new Error('Unexpected non-download action');
    }
    await button.click({ timeout: 10_000 });
    approvals.push(label);
  }
  page.on('framenavigated', frame => {
    inspect(frame).catch(error => { if (!frame.isDetached()) failure.reject(error); });
  });
  return failure.promise;
}

export async function pick(page, { engine, model, models, reasoning }) {
  const assistant = dock(page);
  await page.getByRole('button', { name: 'Toggle assistant', exact: true }).or(assistant).first().waitFor();
  if (!await assistant.isVisible()) await page.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  const picker = assistant.getByRole('button', { name: 'Choose AI runtime' });
  await picker.click();
  await page.getByRole('radio', { name: new RegExp('^' + engine + '\\b', 'i') }).click();
  if (await picker.getAttribute('aria-expanded') === 'true') await picker.click();
  await assistant.getByRole('button', { name: /^Model:/ }).click();
  const options = page.getByRole('menu', { name: 'Model', exact: true }).getByRole('menuitemradio');
  await options.first().waitFor();
  const index = models.findIndex(option => option.id === model);
  assert.ok(index >= 0, `Model unavailable: ${model}`);
  assert.equal(await options.count(), models.length, 'Picker differs from the concrete CLI inventory');
  await options.nth(index).click();
  if (reasoning) {
    await assistant.getByRole('button', { name: /^Reasoning:/ }).click();
    await page.getByRole('menu', { name: 'Reasoning' }).getByRole('menuitemradio',
      { name: new RegExp('^' + reasoning + '$', 'i') }).click();
  }
}

async function chat(page, say) {
  const assistant = dock(page);
  if (!await assistant.isVisible()) await page.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await assistant.getByPlaceholder('Message Jenzi…').fill(say);
  await observeReply(page);
  const [response] = await Promise.all([
    page.waitForResponse(res => res.url().endsWith('/api/tools/call') && res.request().postDataJSON()?.tool === 'agent.reply.start'),
    assistant.getByRole('button', { name: 'Send', exact: true }).click(),
  ]);
  if (response.status() !== 202) throw new Error('Chat admission failed: ' + await response.text());
  const events = parseEvents(await page.evaluate(() => window.__fixtureReply));
  const end = events.findLast(event => event.kind === 'end');
  if (end?.data.status !== 'succeeded') throw new Error(JSON.stringify(events.slice(-4)));
  return { input: response.request().postDataJSON().input, events };
}

export async function sendTurn({ page, turn, selection, seconds, trace }) {
  // Fail a dropped UI selection before a different provider can receive the prompt.
  const guard = async route => {
    const { tool, input } = route.request().postDataJSON() ?? {};
    if (['agent.reply.start', 'agent.reply'].includes(tool) &&
        (input.requestedMode !== 'local-cli' || input.selection?.agentId !== selection.engine ||
          input.selection.model !== selection.model || (selection.reasoning && input.selection.reasoning !== selection.reasoning))) {
      return route.fulfill({ status: 409, json: { error: `Picker expected ${selection.engine}/${selection.model} but sent ${input.requestedMode} ${JSON.stringify(input.selection)}` } });
    }
    return route.fallback();
  };
  await page.route('**/api/tools/call', guard);
  try {
    const mark = trace.mark();
    const { input, events } = await bounded(async () => turn.repair
      ? { input: await clickRepair(page), events: [] }
      : chat(page, turn.say), seconds * 1000, 'Chat turn');
    assert.equal(input.selection?.agentId, selection.engine);
    assert.equal(input.selection.model, selection.model, 'The composer dropped the selected model');
    const { runs } = trace.since(mark);
    verifyTrace(runs, selection);
    return { input, runs, events };
  } finally { await page.unroute('**/api/tools/call', guard); }
}

// Hold just the chosen model's write through the click. The UI must wait
// for that commit before it sends a repair to the shell.
export async function pendingPickerRepair(page, selection, send) {
  const path = '**/api/ai-providers/settings';
  const save = Promise.withResolvers();
  const release = Promise.withResolvers();
  let held = false;
  const hold = async route => {
    const request = route.request();
    if (!held && request.method() === 'POST' &&
        request.postDataJSON()?.next?.localCli?.modelByAgentId?.[selection.engine] === selection.model) {
      held = true;
      save.resolve(request);
      await release.promise;
    }
    return route.fallback();
  };
  await page.route(path, hold);
  try {
    await pick(page, selection);
    const request = await bounded(() => save.promise, 8000, 'Picker save');
    const clicked = page.evaluate(() => new Promise(resolve => {
      document.addEventListener('click', function clicked(event) {
        if (event.target.closest('button')?.textContent.trim() !== 'Fix it') return;
        document.removeEventListener('click', clicked);
        resolve();
      }, true);
    }));
    const repair = send();
    try {
      await Promise.race([repair.then(() => assert.fail('Repair finished before picker save')),
        clicked.then(() => page.waitForTimeout(1200))]);
    } finally { release.resolve(); }
    const result = await repair;
    assert.ok((await request.response())?.ok(), 'Picker save failed');
    return { ...result, delayedModel: selection.model };
  } finally {
    release.resolve();
    await page.unroute(path, hold);
  }
}
