import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('the managed browser roster follows current intent and actual use in the previous turn of this chat', { timeout: 90_000 }, async t => {
  const scratchRoot = join(homedir(), '.local/share/jenzi-test-scratch/fix-recent');
  const { probe, isolated } = await actionFixture(t, { scratchRoot, sandbox: true, probeCodex: true });
  const ainsep = join(isolated.home, '.local/share/ainsep');
  const browserLog = join(ainsep, 'calls.jsonl');
  const entry = join(ainsep, 'stub.mjs');
  await mkdir(ainsep, { recursive: true });
  await writeFile(entry, (await readFile(new URL('./fixtures/ainsep-roster.mjs', import.meta.url), 'utf8'))
    .replace('process.argv[2]', JSON.stringify(browserLog)));
  await writeFile(join(ainsep, 'companion.json'), JSON.stringify({ schema: 1, node: process.execPath, entry }));

  const failures = [];
  async function check(message, expected, options, engine = 'claude') {
    const roster = await probe(engine, message, options);
    const offered = roster['jenzi-ainsep']?.includes('browser_handoff') ?? false;
    const names = Object.values(roster).flat();
    assert.ok(names.includes('search_tools') && names.includes('describe_tool'), engine + ' lost its ordinary catalog');
    if (!expected && (roster['jenzi-ainsep'] || names.length > 12) || offered !== expected) {
      failures.push({ message, engine, expected, offered, toolCount: names.length });
    }
  }
  for (const [message, expected] of [
    ['Open the attached browser tab and summarize it.', true],
    ['Continue in the same browser tab and check the second result.', true],
    ['Search the public web for the release notes.', true],
    ['Please inspect my shared Firefox tab.', true],
    ['Look up the release notes online.', true],
    ['Open https://example.org/release-notes.', true],
    ['Do not change any local files, open the attached browser tab instead.', true],
    ['Do not use the browser; just rename the local app.', false],
    ['Please don’t open the attached browser tab.', false],
    ['Rename the local app without using the browser.', false],
    ['Add a browser tab setting to the local app.', false],
    ['Rename the local app to "Browse the web".', false],
    ['Rename the current app Roadmap.', false],
  ]) await check(message, expected);
  await check('Rename the local app.', false, undefined, 'codex');
  await check('Search the public web for the release notes.', true, undefined, 'codex');

  const threadId = randomUUID();
  const replyId = randomUUID();
  const nextReplyId = randomUUID();
  await check('Use Chrome to inspect the result.', true, { threadId, replyId, useConnector: true });
  assert.deepEqual(JSON.parse((await readFile(browserLog, 'utf8')).trim()), { name: 'browser_snapshot', arguments: { tabId: 1 } });
  await check('What about the second result?', false, { threadId: randomUUID(), previousReplyId: replyId });
  await check('What about the second result?', true, { threadId, previousReplyId: replyId, replyId: nextReplyId }, 'codex');
  await check('What about the third result?', false, { threadId, previousReplyId: nextReplyId, replyId: randomUUID() });
  const deniedThread = randomUUID();
  const deniedPrevious = randomUUID();
  await check('Use Chrome to inspect the result.', true, { threadId: deniedThread, replyId: deniedPrevious, useConnector: true });
  await check('Do not use the browser. Answer from what you already saw.', false, { threadId: deniedThread, previousReplyId: deniedPrevious });
  assert.deepEqual(failures, [], 'Managed browser roster did not match the table of user requests');
});
