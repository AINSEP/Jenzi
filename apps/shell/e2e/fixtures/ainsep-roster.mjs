import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result;
  if (method === 'initialize') result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake-ainsep', version: '1' } };
  else if (method === 'tools/list') result = { tools: ['browser_snapshot', 'browser_handoff', 'browser_open'].map(name => ({ name, description: name === 'browser_open' ? 'Open a URL in the browser' : 'Inspect or hand off a browser tab', inputSchema: { type: 'object' } })) };
  else if (method === 'tools/call' && ['browser_snapshot', 'browser_open'].includes(params.name)) {
    appendFileSync(process.argv[2], JSON.stringify(params) + '\n');
    result = { content: [{ type: 'text', text: params.name === 'browser_open' ? 'Scratch tab opened' : 'Scratch tab snapshot' }] };
  }
  console.log(JSON.stringify({ jsonrpc: '2.0', id, ...(result ? { result } : { error: { code: -32601, message: 'Not implemented' } }) }));
}
