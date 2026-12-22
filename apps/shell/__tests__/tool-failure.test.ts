import { expect, test } from 'vitest';
import { toolFailureMessage } from '../server/tool-failure';

const catalog = [{ tool: 'workspace.build',
  capability: { description: 'Compile the open app and return the build result.\nUse when: checking a change.' } }];

test('names the step that failed, for page calls and assistant tools', () => {
  expect(toolFailureMessage('workspace.preview', catalog).message).toBe('Jenzi could not finish this step: Show the app preview.');
  expect(toolFailureMessage('workspace.build', catalog).message)
    .toBe('Jenzi could not finish this step: Compile the open app and return the build result.');
});

test('never repeats a tool name the server does not know', () => {
  for (const tool of ['/private/tmp/secret', 'toString', undefined, { id: 1 }]) {
    expect(toolFailureMessage(tool, catalog).message).toBe('Jenzi could not finish this action.');
  }
});
