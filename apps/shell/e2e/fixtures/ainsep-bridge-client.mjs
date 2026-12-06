import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

/** Script the verifier's calls against the actual Jini MCP connection supplied to the engine. */
export async function exercise(servers, prompt) {
  const token = /Bridge audit ([A-Za-z0-9_-]+)/.exec(prompt)?.[1];
  if (!token) return {};
  const { out, operations } = JSON.parse(Buffer.from(token, 'base64url'));
  const bridge = Object.values(servers).find(server => server.args?.some(arg => arg.endsWith('mcp-observer.mjs')));
  const child = spawn(bridge.command, bridge.args, { stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, ...bridge.env } });
  let next = 0;
  const inbox = new Map();
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    const frame = JSON.parse(line);
    inbox.get(frame.id)?.(frame);
  });
  const send = value => child.stdin.write(JSON.stringify(value) + '\n');
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++next;
    const timer = setTimeout(() => {
      inbox.delete(id);
      reject(new Error(method + ' timed out'));
    }, 18_000);
    inbox.set(id, frame => {
      clearTimeout(timer);
      inbox.delete(id);
      resolve(frame.result ?? frame.error);
    });
    send({ jsonrpc: '2.0', id, method, params });
  });
  const replies = [];
  try {
    await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'jenzi-e2e', version: '1' } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    for (const [name, input] of operations) {
      const callName = name === 'use-described' ? JSON.parse(replies[input.from].content[0].text).call : name;
      replies.push(await request('tools/call', { name: callName, arguments: name === 'use-described' ? input.args : input }));
    }
  } catch (error) {
    replies.push({ clientError: error.message });
  } finally {
    lines.close();
    child.stdin.destroy();
    child.kill();
    writeFileSync(out, JSON.stringify(replies, null, 2));
  }
  return {};
}
