import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('the shell can load the published Jini agent door with its chat and host peers without mounting it', async () => {
  const shell = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const range = shell.dependencies['@jini-ai/agent-door'];
  assert.match(range, /^\^0\.7\.\d+$/, 'agent door stays on a 0.7 caret range');
  // The package exposes a server entry. Do not open a channel, listener or browser.
  const door = await import('@jini-ai/agent-door');
  for (const name of ['createDoorChannel', 'createRunObserver', 'fromAssistantHost', 'fromChatTransport', 'mountAgentDoor']) {
    assert.equal(typeof door[name], 'function', name);
  }
  const installed = JSON.parse(await readFile(new URL('../package.json', import.meta.resolve('@jini-ai/agent-door')), 'utf8'));
  const [, , floor] = range.slice(1).split('.').map(Number);
  const [major, minor, patch] = installed.version.split('.').map(Number);
  assert.ok(major === 0 && minor === 7 && patch >= floor, `installed ${installed.version} satisfies ${range}`);
  for (const peer of ['@jini-ai/chat', '@jini-ai/mcp', '@jini-ai/daemon', '@jini-ai/sidecar']) {
    assert.equal(installed.peerDependencies[peer], '^' + shell.dependencies[peer], peer);
  }
});
