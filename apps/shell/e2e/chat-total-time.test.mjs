import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as poll } from 'node:timers/promises';
import { actionFixture, toolOutput } from './action-fixture.mjs';

// Use the scripted CLI's existing file gates. Hold one native Read open so Jini changes
// from thinking to running a tool before the turn ends, regardless of machine speed.
async function holdRead(scratch) {
  const cli = join(scratch, 'bin', 'claude');
  const fixture = await readFile(cli, 'utf8');
  const start = 'if (waitForFixture) {';
  const end = "if (direct || toolId === 'search_tools') {";
  for (const marker of [start, end]) assert.equal(fixture.split(marker).length, 2);
  await writeFile(cli, fixture.replace(start, `
    const held = waitForFixture === 'finish-read' && randomUUID();
    if (held) emit({ type: 'assistant', session_id: session, message: {
      id: randomUUID(), role: 'assistant', model: 'claude-sonnet-fixture', stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: held, name: 'Read', input: { file_path: 'notes.txt' } }],
    } });
    ${start}`).replace(end, `
    if (held) emit({ type: 'user', session_id: session, message: { role: 'user',
      content: [{ type: 'tool_result', tool_use_id: held, content: 'Notes', is_error: false }],
    } });
    ${end}`));
}

async function seconds(timer) {
  const text = await timer.innerText({ timeout: 3000 });
  const clock = /(?:(\d+):)?(\d+):(\d{2})\b/.exec(text);
  if (clock) return Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
  const units = /(?:(\d+)\s*m(?:in(?:utes?)?)?\s*)?(\d+)\s*s(?:ec(?:onds?)?)?\b/i.exec(text);
  assert.ok(units, 'Expected a visible elapsed time in the timer, received ' + text);
  return Number(units[1] ?? 0) * 60 + Number(units[2]);
}

async function waitForTicks(timer, count) {
  const start = await seconds(timer);
  let last = start;
  const deadline = performance.now() + (count + 4) * 1000;
  while (last < start + count) {
    assert.ok(performance.now() < deadline, 'The running total stopped at ' + last + ' seconds');
    await poll(125);
    const current = await seconds(timer);
    assert.ok(current >= last, 'Total time went backwards during a running step');
    last = current;
  }
  return last;
}

test('chat total time keeps ticking across activity changes, clears on settlement and restarts for the next reply',
  { timeout: 90_000 }, async t => {
    const fx = await actionFixture(t, { scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT, selectFixtureModel: true });
    await holdRead(fx.scratch);
    const tab = await fx.page();
    const dock = tab.getByRole('complementary', { name: 'Assistant' });
    const activity = dock.locator('[data-agent-element="chat-transcript"] .jini-run-activity');
    const timer = dock.getByRole('timer', { name: /total time/i });
    const step = waitForFixture => ({ toolId: 'apps.list', input: {}, read: true, waitForFixture });
    const release = gate => writeFile(join(fx.scratch, gate), '');

    async function run(gates, inspect) {
      const started = performance.now();
      const pending = fx.send(tab, gates.map(step), 'List my apps.');
      try {
        await Promise.race([activity.filter({ hasText: /thinking|still working/i }).waitFor({ timeout: 20_000 }),
          pending.then(() => assert.fail('The held turn ended before the running activity appeared'))]);
        await timer.waitFor({ timeout: 5000 });
        assert.equal(await timer.count(), 1);
        await inspect(started);
      } finally {
        await Promise.all(gates.map(release));
        const { results } = await pending;
        for (const result of results) toolOutput(result, 'apps.list');
      }
      await activity.waitFor({ state: 'detached' });
      await timer.waitFor({ state: 'detached', timeout: 3000 });
    }

    await run(['begin-read', 'finish-read'], async () => {
      const before = await waitForTicks(timer, 3);
      await release('begin-read');
      await activity.filter({ hasText: /running .*read/i }).waitFor({ timeout: 10_000 });
      assert.ok(await seconds(timer) >= before, 'The total restarted when the tool began');
      await waitForTicks(timer, 1);
    });
    await run(['finish-next'], async started => {
      const elapsed = await seconds(timer);
      assert.ok(elapsed <= (performance.now() - started) / 1000 + 1, 'The previous reply’s time leaked into a new turn');
      await waitForTicks(timer, 1);
    });
  });
