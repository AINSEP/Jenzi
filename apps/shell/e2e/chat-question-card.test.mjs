import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { actionFixture } from './action-fixture.mjs';

const longId = 'choice_' + '0123456789abcdef'.repeat(8);
const form = '<question-form id="pick" title="Pick features">' + JSON.stringify({ questions: [
  { id: 'features', label: 'Which features?', type: 'checkbox', options: ['Search', longId] },
  { id: 'name', label: 'Name', type: 'text' },
] }) + '</question-form>';

// The scripted CLI answers with a question card instead of its plain reply.
async function replyWithQuestion(scratch) {
  const cli = join(scratch, 'bin', 'claude');
  const fixture = await readFile(cli, 'utf8');
  const reply = ": 'Fixture engine replied.';";
  assert.equal(fixture.split(reply).length, 2);
  await writeFile(cli, fixture.replace(reply, () => ': ' + JSON.stringify('Choose first. ' + form) + ';'));
}

test('a question card in the chat is drawn as a card and stays inside the panel', { timeout: 90_000 }, async t => {
  const fx = await actionFixture(t, { selectFixtureModel: true });
  await replyWithQuestion(fx.scratch);
  const tab = await fx.page();
  await fx.send(tab, [], 'Ask me first.');
  const card = tab.getByRole('complementary', { name: 'Assistant' }).locator('.question-form');
  await card.waitFor();
  const look = await card.evaluate(node => {
    const style = selector => getComputedStyle(selector ? node.querySelector(selector) : node);
    const panel = node.closest('.jini-message-list').getBoundingClientRect();
    return {
      border: style().borderTopWidth, padding: style().paddingTop,
      icon: style('.jini-question-form-icon').display,
      title: style('.jini-question-form-title').fontWeight,
      choice: style('.qf-chip').borderTopWidth,
      field: style('input.qf-input[aria-label="Name"]').borderTopLeftRadius,
      overflows: [node, ...node.querySelectorAll('*')].filter(item => item.getClientRects().length
        && item.getBoundingClientRect().right > panel.right + 0.5).map(item => item.className),
    };
  });
  assert.deepEqual(look.overflows, [], 'A long choice ran past the chat panel');
  assert.equal(look.border, '1px', 'The question card has no border');
  assert.equal(look.padding, '12px', 'The question card has no padding');
  assert.equal(look.icon, 'none', 'The bare "?" is showing');
  assert.equal(look.title, '600');
  assert.equal(look.choice, '1px', 'The choices are raw checkboxes');
  assert.notEqual(look.field, '0px', 'The text field is a raw input');
});
