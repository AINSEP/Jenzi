import assert from 'node:assert/strict';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

test('a casual browser request can discover and call browser_open without expanding the initial roster', { timeout: 90_000 }, async t => {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? join(homedir(), '.local/share/jenzi-test-scratch/browser-catalog');
  const { probe, isolated } = await actionFixture(t, { scratchRoot, sandbox: true, probeCodex: true });
  const ainsep = join(isolated.home, '.local/share/ainsep');
  const browserLog = join(ainsep, 'calls.jsonl');
  const entry = join(ainsep, 'stub.mjs');
  await mkdir(ainsep, { recursive: true });
  await writeFile(entry, (await readFile(new URL('./fixtures/ainsep-roster.mjs', import.meta.url), 'utf8'))
    .replace('process.argv[2]', JSON.stringify(browserLog)));
  await writeFile(join(ainsep, 'companion.json'), JSON.stringify({ schema: 1, node: process.execPath, entry }));

  function lean(roster) {
    const names = Object.values(roster).flat();
    assert.ok(names.includes('search_tools') && names.includes('describe_tool'));
    assert.ok(!roster['jenzi-ainsep'] && !names.some(name => name.includes('browser_')), JSON.stringify(roster));
    assert.ok(names.length <= 12, 'The initial roster exceeds its 12-tool budget: ' + JSON.stringify(roster));
    return names.sort();
  }
  const initial = lean(await probe('claude', 'Rename the local app Roadmap.'));
  lean(await probe('codex', 'Work offline. Use only the provided files.'));
  await assert.rejects(readFile(browserLog), { code: 'ENOENT' });
  const browserTurn = lean(await probe('claude', 'can you google the release date real quick?', { openBrowser: true }));
  assert.deepEqual(browserTurn, initial, 'A casual browser request expanded the initial roster');
  assert.deepEqual(JSON.parse((await readFile(browserLog, 'utf8')).trim()),
    { name: 'browser_open', arguments: { url: 'https://example.invalid/releases' } });
  proveTool(t, 'ainsep.browser_open', 'browser add-on');
});
