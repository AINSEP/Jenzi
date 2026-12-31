import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { actionFixture } from './action-fixture.mjs';

async function remove(fx, id, batches) {
  const windowId = randomUUID();
  const target = randomUUID();
  const steps = batches.map(paths => ({ toolId: 'workspace.delete_files', input: { paths } }));
  const prompt = 'Fixture tool roster ' + target + '\nFixture tool calls ' + Buffer.from(JSON.stringify(steps)).toString('base64url');
  const response = await fx.request('agent.reply', {
    id, windowId, windowEvents: true, selection: { agentId: 'codex', model: 'gpt-6.1-sol' }, prompt, preferSubagents: false,
  }, 'text/event-stream', AbortSignal.timeout(45_000));
  assert.equal(response.status, 200);
  let approvals = 0;
  for await (const frame of decodeSseStream({ source: response.body })) {
    const data = JSON.parse(frame.data);
    if (frame.event !== 'window' || data.type !== 'confirmation' || !data.html) continue;
    for (const path of batches[approvals++]) assert.ok(data.html.includes(path), path);
    await fx.call('workspace.confirmation_answer', { token: data.token, windowId, decision: 'approve' });
  }
  assert.equal(approvals, batches.length);
  const launch = (await fx.log()).find(row => row.rosterTarget === target);
  assert.ok(launch);
  return launch.rosterError;
}

test('linked cleanup advances the revision between approved batches of unused designs', { timeout: 135_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true, probeCodex: true });
  const { id } = await fx.call('apps.create', { name: 'Design cleanup', platform: 'linked' });
  const read = () => fx.call('workspace.read_source', { id });
  const batch = ['web/src/designs/archive/theme.css', 'web/src/designs/archive/Card.tsx'];
  const shared = ['mobile/src/designs/palette.ts', 'core/designs/colors.ts'];
  const starter = 'web/src/designs/ledger.css';
  const entry = 'web/src/main.tsx';
  const initial = await read();
  assert.ok(initial.files[starter]);
  assert.ok(initial.files[entry].includes("import './designs/ledger.css';"));
  assert.match(await remove(fx, id, [[starter]]), /ledger\.css/);
  assert.deepEqual((await read()).files, initial.files);

  await fx.call('workspace.write_files', { id, revision: initial.revision, files: {
    [entry]: initial.files[entry].replace("import './designs/ledger.css';", ''),
    [batch[0]]: '.card { color: teal; }',
    [batch[1]]: "import './theme.css'; export const Card = () => null;",
    [shared[0]]: "export { color } from '../../../core/designs/colors';",
    [shared[1]]: "export const color = 'teal';",
  } });
  const expected = (await read()).files;
  const batches = [batch, shared, [starter]];
  for (const path of batches.flat()) {
    assert.ok(expected[path], path);
    delete expected[path];
  }
  assert.equal(await remove(fx, id, batches), undefined);
  assert.deepEqual((await read()).files, expected);
});
