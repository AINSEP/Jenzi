import assert from 'node:assert/strict';
import { launchBrowserServer } from '../../apps/shell/e2e/browser.mjs';
import { observeReply, parseEvents } from '../../apps/shell/e2e/shell-tools.mjs';
import { clickRepair } from '../../apps/shell/e2e/fixtures/preview-repair.mjs';
import { verifyTrace } from './trace.mjs';
import { createEvalLifetime } from './eval-lifetime.mjs';

const dock = page => page.getByRole('complementary', { name: 'Assistant' });

export async function bounded(work, ms, label) {
  let timer;
  try {
    return await Promise.race([work(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} exceeded ${ms / 1000}s`)), ms);
    })]);
  } finally { clearTimeout(timer); }
}

export async function startCheck({ headless, onWatchdog, onWarning = console.warn,
  lifetime = createEvalLifetime() }) {
  let instance, watchdog;
  function arm(seconds) {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      void lifetime.onWatchdog(async () => {
        instance?.server.process().kill('SIGKILL');
        if (!instance) {
          return { hold: true, reason: 'EVAL_TERMINATION_UNCONFIRMED: Browser startup was pending when the watchdog expired.' };
        }
        return onWatchdog?.({ browser: instance.browser });
      });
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
export function watchApprovals(page, approvals, { allowDownloads = false, humanRelease = false } = {}) {
  const failure = Promise.withResolvers();
  const seen = new WeakSet();
  async function inspect(frame) {
    if (frame.parentFrame() !== page.mainFrame() || seen.has(frame)) return;
    const title = await (await frame.frameElement()).getAttribute('title');
    // Phone owns its own cold SDK handshake after the correct face is visible.
    if (title !== 'Confirm action' || seen.has(frame)) return;
    seen.add(frame);
    if (humanRelease) {
      await frame.getByText('Publish this web app on Cloudflare Pages?', { exact: true }).waitFor({ timeout: 10_000 });
      console.log('Inspect the account, disposable project and release in the approval card. Only you can allow this action.');
      // Observe an accepted owner response. Never click or submit approval from the driver.
      const reply = await page.waitForResponse(response => response.url().endsWith('/api/tools/call')
        && response.request().method() === 'POST' && response.request().postDataJSON()?.tool === 'workspace.confirmation_answer',
      { timeout: 90_000 });
      assert.ok(reply.ok() && reply.request().postDataJSON().input.decision === 'approve', 'Owner did not approve the release');
      approvals.push('Owner approved Cloudflare Pages');
      return;
    }
    if (!allowDownloads) throw new Error(`Unexpected approval: ${title}`);
    const button = frame.getByRole('button', { name: /^(Allow once|Download once|Approve|Confirm)$/ });
    const label = await button.innerText({ timeout: 10_000 });
    // The only consequential action the app-building cases need is a package download.
    if (!await frame.getByText('Download this React Preview package?', { exact: true }).isVisible()) {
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

/**
 * Read the execution settings the shell actually persisted.
 * The picker's in-memory choice is not evidence that the save landed.
 */
export async function persistedExecution(page) {
  return page.evaluate(async () => {
    const response = await fetch('/api/ai-providers/settings', { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error('Picker readback HTTP ' + response.status);
    return response.json();
  });
}

function effortPersisted(local, { engine, reasoning }) {
  const effort = local.reasoningByAgentId?.[engine];
  if (reasoning) return effort === reasoning;
  return !['antigravity', 'opencode'].includes(engine) || !effort;
}

/** Require the active local engine and the exact saved model and requested effort. */
export function selectionPersisted(config, selection) {
  const { engine, model } = selection;
  const local = config?.localCli;
  if (config?.mode !== 'local-cli' || local?.agentId !== engine) return false;
  return Boolean(model && local.modelByAgentId?.[engine] === model && effortPersisted(local, selection));
}

/**
 * Wait for the durable picker save. A stale list or failed save fails closed.
 */
export async function waitForPersistedSelection(page, selection, { timeout = 10_000 } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  do {
    last = await persistedExecution(page).catch(error => ({ error: error.message }));
    if (selectionPersisted(last, selection)) return last;
    await page.waitForTimeout(250);
  } while (Date.now() < deadline);
  assert.fail(`EVAL_PICKER_SAVE: Picker did not persist ${selection.engine}/${selection.model} with the requested effort in local CLI mode`);
}

async function openRuntimePicker(page, engine) {
  const assistant = dock(page);
  await page.getByRole('button', { name: 'Toggle assistant', exact: true }).or(assistant).first().waitFor();
  if (!await assistant.isVisible()) await page.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  const picker = assistant.getByRole('button', { name: 'Choose agent' });
  await picker.click();
  await page.getByRole('radio', { name: new RegExp('^' + engine + '\\b', 'i') }).click();
  if (await picker.getAttribute('aria-expanded') === 'true') await picker.click();
  return assistant;
}

async function chooseDifferentClaudeModel(page, { options, index, models, engine, modelButton }) {
  if (models.length < 2 || await options.nth(index).getAttribute('aria-checked') !== 'true') return;
  const { localCli } = await persistedExecution(page);
  if (localCli?.agentId !== engine || localCli.modelByAgentId?.[engine]) return;
  const other = index === 0 ? 1 : 0;
  await options.nth(other).click();
  await waitForPersistedSelection(page, { engine, model: models[other].id });
  await modelButton.click();
}

async function pickEffort(page, { assistant, reasoning, effortLabel }) {
  const choice = effortLabel ?? new RegExp('^' + reasoning + '$', 'i');
  await assistant.getByRole('button', { name: /^Reasoning:/ }).click();
  const menu = page.getByRole('menu', { name: 'Reasoning' });
  await menu.getByRole('menuitemradio', { name: choice, exact: Boolean(effortLabel) }).click();
}

export async function pick(page, { engine, model, models, reasoning, effortLabel, durable = true }) {
  const assistant = await openRuntimePicker(page, engine);
  const modelButton = assistant.getByRole('button', { name: /^Model:/ });
  await modelButton.click();
  const options = page.getByRole('menu', { name: 'Model', exact: true }).getByRole('menuitemradio');
  await options.first().waitFor();
  const index = models.findIndex(option => option.id === model);
  assert.ok(index >= 0, `EVAL_PICKER_MODEL: Model unavailable: ${model}`);
  assert.equal(await options.count(), models.length, 'EVAL_PICKER_INVENTORY: Picker differs from the concrete CLI inventory');
  // A normalized Claude default can require a different pick before the desired model is saved.
  if (durable && engine === 'claude') {
    await chooseDifferentClaudeModel(page, { options, index, models, engine, modelButton });
  }
  await options.nth(index).click();
  if (reasoning) await pickEffort(page, { assistant, reasoning, effortLabel });
  if (durable) return waitForPersistedSelection(page, { engine, model, reasoning });
}

async function chat(page, { say, stopAfter }, afterSend) {
  const assistant = dock(page);
  if (!await assistant.isVisible()) await page.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  await assistant.locator('textarea.jini-composer-input').fill(say);
  await observeReply(page);
  const startedAt = Date.now();
  const [response] = await Promise.all([
    page.waitForResponse(res => res.url().endsWith('/api/tools/call') && res.request().postDataJSON()?.tool === 'agent.reply.start', { timeout: 0 }),
    assistant.getByRole('button', { name: 'Send', exact: true }).click(),
  ]);
  if (response.status() !== 202) throw new Error('Chat admission failed: ' + await response.text());
  const { input } = response.request().postDataJSON();
  if (stopAfter) {
    const reply = assistant.locator('[data-message-id="' + input.replyId + '"] .jini-message-content');
    await reply.filter({ hasText: stopAfter }).waitFor({ timeout: 0 });
    // Jini ignores a mouse press on Stop for half a second after Send; the keyboard has no such wait.
    await assistant.getByRole('button', { name: 'Stop run', exact: true }).press('Enter');
  }
  await afterSend?.();
  const events = parseEvents(await page.evaluate(() => window.__fixtureReply));
  const endedAt = Date.now();
  const end = events.findLast(event => event.kind === 'end');
  if (end?.data.status !== (stopAfter ? 'canceled' : 'succeeded')) throw new Error(JSON.stringify(events.slice(-4)));
  return { input, events, startedAt, endedAt };
}

export async function sendTurn({ page, turn, selection, seconds, trace, afterSend }) {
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
    const originalUrl = page.url();
    const { input, events, startedAt, endedAt } = await bounded(async () => turn.repair
      ? { input: await clickRepair(page), events: [] }
      : chat(page, turn, afterSend), seconds * 1000, 'Chat turn');
    assert.equal(input.selection?.agentId, selection.engine);
    assert.equal(input.selection.model, selection.model, 'The composer dropped the selected model');
    const { runs } = trace.since(mark);
    verifyTrace(runs, selection, turn.stopAfter ? 'cancelled' : 'succeeded');
    return { input, runs, events, startedAt, endedAt, originalUrl };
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
    // The held save is verified from its response below, so skip the durable
    // readback that would otherwise wait on this same request.
    await pick(page, { ...selection, durable: false });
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
    await waitForPersistedSelection(page, selection);
    return { ...result, delayedModel: selection.model };
  } finally {
    release.resolve();
    await page.unroute(path, hold);
  }
}
