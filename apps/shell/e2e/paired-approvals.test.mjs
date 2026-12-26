import assert from 'node:assert/strict';
import test from 'node:test';
import { META_TOOLS } from '@jini-ai/mcp';
import { actionFixture } from './action-fixture.mjs';
import { browserTab } from './browser-tab.mjs';

import { approvalCard } from './fixtures/chat-approval.mjs';

async function configureScriptedProvider(fixture) {
  const provider = { protocol: 'anthropic', providerId: 'anthropic', baseUrl: 'https://api.anthropic.com' };
  const headers = { ...fixture.sessionHeaders(), origin: fixture.url, 'content-type': 'application/json' };
  const url = fixture.url + '/api/ai-providers/';
  const credential = await fetch(url + 'credential', { method: 'PUT', headers,
    body: JSON.stringify({ ...provider, apiKey: 'sk-ant-fixture-approvals' }) });
  assert.equal(credential.status, 200);
  const previous = await (await fetch(url + 'settings', { headers })).json();
  const next = { ...previous, mode: 'byok', byok: { ...provider, model: 'fixture-approvals', apiKey: '' } };
  const saved = await fetch(url + 'settings', { method: 'POST', headers, body: JSON.stringify({ next, previous }) });
  assert.equal(saved.status, 200);
}

test('two pending approvals in one scripted turn settle in either order and after a denial', { timeout: 180_000 }, async t => {
  const testFile = '__tests__/unit/two-reviews.test.mjs';
  const sourceFile = 'web/src/obsolete.css';
  const tools = ['workspace.run_tests', 'workspace.delete_files'];
  let review;

  const fixture = await actionFixture(t, { sandbox: true, shellOptions: { providerAdapters: {
    async anthropic({ onEvent }, { executeTool }) {
      const { firstCard, settledTools } = review;
      const invoke = async (index, input) => {
        const call = { id: 'review-' + index, name: META_TOOLS.execute, input: { toolId: tools[index], input } };
        onEvent({ type: 'tool_use', ...call });
        const result = await executeTool(call);
        onEvent({ type: 'tool_result', toolUseId: call.id, content: JSON.stringify(result.content), isError: Boolean(result.isError) });
        settledTools[index].resolve(result);
        return result;
      };
      const tested = invoke(0, {});
      await firstCard.promise;
      await Promise.all([tested, invoke(1, { paths: [sourceFile] })]);
      onEvent({ type: 'text_delta', delta: 'Both reviews settled.' });
      return { stopReason: 'end_turn', toolTurns: 1 };
    },
  } } });
  await configureScriptedProvider(fixture);
  for (const { order, answers } of [
    { order: [0, 1], answers: ['Allow once', 'Allow once'] },
    { order: [0, 1], answers: ['Deny', 'Allow once'] },
    { order: [1, 0], answers: ['Allow once', 'Allow once'] },
  ]) {
    await t.test(answers.join(', ') + ' in order ' + order.join(', '), async () => {
      const { id } = await fixture.call('apps.create', { name: 'Two reviews', platform: 'react' });
      await fixture.call('workspace.offline_todo', { id });
      const { revision } = await fixture.call('workspace.read_source', { id });
      await fixture.call('workspace.write_files', { id, revision, files: {
        [testFile]: "import assert from 'node:assert/strict'; assert.equal(2 + 2, 4);",
        [sourceFile]: 'p { color: teal; }',
      } });
      const firstCard = Promise.withResolvers();
      const settledTools = tools.map(() => Promise.withResolvers());
      review = { firstCard, settledTools };
      const tab = await browserTab(fixture, '/workspace?app=' + id);
      try {
        const dock = tab.getByRole('complementary', { name: 'Assistant' });
        if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
        await dock.locator('textarea.jini-composer-input').fill('Run the tests and review the obsolete stylesheet for deletion.');
        await dock.getByRole('button', { name: 'Send', exact: true }).click({ timeout: 12_000 });
        const cards = [testFile, sourceFile].map(path => approvalCard(tab).filter({ has: tab.getByText(path, { exact: true }) }));
        await cards[0].waitFor({ timeout: 12_000 });
        firstCard.resolve();
        await cards[1].waitFor({ timeout: 12_000 });
        assert.notEqual(await cards[0].getAttribute('data-card-id'), await cards[1].getAttribute('data-card-id'));
        for (const index of order) {
          const card = cards[index];
          await card.getByRole('radio', { name: answers[index], exact: true }).click();
          await card.getByRole('button', { name: 'Continue', exact: true }).click();
          await card.waitFor({ state: 'detached', timeout: 8_000 });
          // Let one approved action finish before applying the next answer, so
          // a change of source revision has deterministic consequences.
          await Promise.race([settledTools[index].promise, new Promise((_, reject) => {
            const timeout = setTimeout(() => reject(new Error('The answered tool never settled')), 12_000);
            void settledTools[index].promise.then(() => clearTimeout(timeout));
          })]);
        }
        await dock.locator('[data-run-status="succeeded"]').last().waitFor({ timeout: 12_000 });
        await dock.getByRole('button', { name: 'Send', exact: true }).waitFor({ timeout: 8_000 });
        const testAnswer = await settledTools[0].promise;
        assert.ok(!testAnswer.isError, JSON.stringify(testAnswer));
        const expected = order[0] === 0 ? 'passed' : 'stale';
        assert.equal(JSON.parse(testAnswer.content).status, answers[0] === 'Deny' ? 'declined' : expected);
        const { files } = await fixture.call('workspace.read_source', { id });
        assert.equal(files[sourceFile], undefined, 'The approved deletion took effect');
      } finally {
        firstCard.resolve();
        await tab.close();
      }
    });
  }
});
