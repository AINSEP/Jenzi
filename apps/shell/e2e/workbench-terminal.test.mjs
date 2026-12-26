import { answerApproval, approvalOption } from './fixtures/chat-approval.mjs';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import assert from 'node:assert/strict';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const visible = { timeout: 8_000 };

test('Workbench closes a real shell rooted in the selected app', { timeout: 120_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated checkout directory');
  const { call, url, page, profile, restartShell, sessionHeaders, send: sendTurn } = await actionFixture(t, { scratchRoot, sandbox: true, selectFixtureModel: true });
  const fixturePids = new Set();
  t.after(() => {
    // Clean up only interactive children whose PID this isolated fixture read from its own PTY.
    for (const pid of fixturePids) {
      try { process.kill(pid, 'SIGHUP'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
  });
  async function reaped(pid, action) {
    for (let tries = 0; tries < 40; tries++) {
      try { process.kill(pid, 0); } catch (error) {
        if (error.code !== 'ESRCH') throw error;
        fixturePids.delete(pid);
        return;
      }
      await sleep(100);
    }
    assert.fail(`The Workbench shell process was still alive after ${action}.`);
  }
  const app = await call('apps.create', { name: 'Terminal root', platform: 'react' });
  const other = await call('apps.create', { name: 'Different root', platform: 'react' });
  const tab = await page('/workspace?app=' + app.id);
  const list = async appId => {
    const response = await fetch(url + '/api/terminals?resourceRef=' + appId, { headers: { ...sessionHeaders(), Origin: url } });
    assert.equal(response.status, 200);
    return (await response.json()).terminals;
  };
  const open = tab.getByRole('button', { name: 'Open terminal', exact: true });
  await open.click(visible);
  const log = tab.getByRole('log');
  const seen = text => log.filter({ hasText: text }).waitFor(visible);
  const command = tab.getByRole('textbox', { name: /terminal/i });
  const send = async line => {
    await command.fill(line, visible);
    await command.press('Enter', visible);
  };
  const identify = async () => {
    const marker = /^WORKBENCH_PID=(\d+)$/m;
    await send("printf 'WORKBENCH_%s=%s\\n' 'PID' \"$$\"");
    await seen(marker);
    const pid = Number((await log.textContent()).match(marker)[1]);
    assert.ok(Number.isSafeInteger(pid) && pid > 1 && pid !== process.pid);
    fixturePids.add(pid);
    return pid;
  };
  const root = await realpath(join(profile, app.id, 'files'));
  await send("printf 'WORKBENCH_CWD=%s\\n' \"$PWD\"; printf 'LINE_%s_READY\\n' 'MODE'");
  await seen('WORKBENCH_CWD=' + root);
  await seen('LINE_MODE_READY');
  const firstPid = await identify();
  const running = (await list(app.id)).filter(row => row.status === 'running');
  assert.equal(running.length, 1);
  const action = async (id, name, body = {}) => {
    const response = await fetch(url + '/api/terminals/' + id + '/' + name, { method: 'POST',
      headers: { ...sessionHeaders(), Origin: url, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).ok, true);
  };
  await action(running[0].id, 'resize', { cols: 97, rows: 31 });
  await send("printf 'PTY_%s=%s\\n' 'SIZE' \"$(stty size)\"");
  await seen(/^PTY_SIZE=31 97$/m);
  assert.equal((await list(other.id)).length, 0);
  await send("printf 'INTERRUPT_%s\\n' 'READY'; sleep 30");
  await seen('INTERRUPT_READY');
  await tab.getByRole('button', { name: 'Interrupt', exact: true }).click(visible);
  await send("printf 'INTERRUPT_%s\\n' 'DONE'");
  await seen('INTERRUPT_DONE');
  const wrong = await fetch(url + '/api/terminals', { method: 'POST',
    headers: { ...sessionHeaders(), Origin: 'https://different.invalid', 'Content-Type': 'application/json' },
    body: JSON.stringify({ resourceRef: other.id }) });
  assert.equal(wrong.status, 403);
  const custom = await fetch(url + '/api/terminals', { method: 'POST',
    headers: { ...sessionHeaders(), Origin: url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ resourceRef: other.id, shell: '/bin/sh' }) });
  assert.ok(!custom.ok, 'Workbench allowed a client-supplied shell');
  const close = tab.getByRole('button', { name: 'Close terminal', exact: true });
  await close.waitFor(visible).catch(error => assert.fail('Workbench has no Close terminal control after successful PTY I/O: ' + error.message.split('\n')[0]));
  if (process.env.JENZI_E2E_SCREENSHOTS) await tab.screenshot({ path: join(process.env.JENZI_E2E_SCREENSHOTS, 'workbench-terminal.png'), fullPage: true });
  await close.click(visible);
  await open.waitFor(visible);
  await reaped(firstPid, 'Close');
  const closed = id => tab.waitForFunction(async id => {
    const response = await fetch('/api/terminals?resourceRef=' + id);
    return response.ok && !(await response.json()).terminals.some(row => row.status === 'running');
  }, id, visible);
  await closed(app.id);
  const toolId = 'workspace.terminal';
  const opening = sendTurn(tab, [{ toolId, input: { action: 'open' } }], 'Open the terminal for this app.');
  const allow = approvalOption(tab, 'Allow once');
  await Promise.race([allow.waitFor(), opening.then(() => assert.fail('Terminal request finished without approval'))]);
  assert.equal((await list(app.id)).filter(row => row.status === 'running').length, 0);
  await answerApproval(tab, 'Allow once');
  const { events, results } = await opening;
  assert.deepEqual(toolOutput(results[0], toolId), { requested: true, action: 'open' });
  assert.deepEqual(events.filter(({ kind, data }) => kind === 'window' && data.type === 'terminal').map(row => row.data),
    [{ type: 'terminal', action: 'open', appId: app.id }]);
  const secondPid = await identify();
  assert.equal((await list(app.id)).filter(row => row.status === 'running').length, 1);
  proveTool(t, toolId, 'workspace');
  const tabJenzi = tab.getByRole('tab', { name: 'Jenzi', exact: true });
  if (await tabJenzi.isVisible()) await tabJenzi.click(visible);
  await tab.getByRole('link', { name: 'Apps', exact: true }).first().click(visible);
  await tab.getByRole('link', { name: 'Different root', exact: true }).first().click(visible);
  await open.waitFor(visible);
  await reaped(secondPid, 'changing apps');
  await closed(app.id);
  assert.equal((await list(other.id)).length, 0, 'Changing app silently opened another session');
  await open.click(visible);
  const killedPid = await identify();
  const current = (await list(other.id)).find(row => row.status === 'running');
  assert.ok(current);
  await action(current.id, 'kill');
  await reaped(killedPid, 'kill request');
  await closed(other.id);
  await close.click(visible);
  await open.click(visible);
  const shutdownPid = await identify();
  await restartShell();
  await reaped(shutdownPid, 'shell shutdown');
});
