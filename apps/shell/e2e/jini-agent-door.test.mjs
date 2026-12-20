import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('the shell can load the published Jini agent door with its chat and host peers without mounting it', async () => {
  const shell = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const pin = shell.dependencies['@jini-ai/agent-door'];
  assert.match(pin, /^0\.7\.\d+$/, 'agent door stays pinned to a published 0.7 version');
  // The package exposes a server entry. Do not open a channel, listener or browser.
  const door = await import('@jini-ai/agent-door');
  for (const name of ['createDoorChannel', 'createRunObserver', 'fromAssistantHost', 'fromChatTransport', 'mountAgentDoor']) {
    assert.equal(typeof door[name], 'function', name);
  }
  const installed = JSON.parse(await readFile(new URL('../package.json', import.meta.resolve('@jini-ai/agent-door')), 'utf8'));
  assert.equal(installed.version, pin, 'the loaded agent door matches the shell pin');
  for (const peer of ['@jini-ai/chat', '@jini-ai/mcp', '@jini-ai/daemon', '@jini-ai/sidecar']) {
    assert.equal(installed.peerDependencies[peer], '^' + shell.dependencies[peer], peer);
  }
});
