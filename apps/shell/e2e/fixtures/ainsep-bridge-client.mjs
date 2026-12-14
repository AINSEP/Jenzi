import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

/** Script the verifier's calls against the actual Jini MCP connection supplied to the engine. */
export async function listMcpRoster(servers) {
  const { out, operations } = JSON.parse(readFileSync(new URL('./bridge-audit.json', import.meta.url), 'utf8'));
  const bridge = Object.values(servers).find(server => server.args?.some(arg => arg.endsWith('mcp-observer.mjs')));
  if (!bridge) throw new Error('The engine did not receive Jenzi’s MCP bridge.');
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
  // Follow Jini's same-run paging tool for oversized results, as a native agent would.
  const unpage = async result => {
    const text = result?.content?.[0]?.text;
    const resultId = typeof text === 'string' && text.startsWith('Saved tool result (')
      ? /"resultId":"([^"]+)"/.exec(text)?.[1] : undefined;
    if (!resultId) return result;
    let whole = '', offset = 0;
    do {
      const page = (await request('tools/call', { name: 'read_tool_result', arguments: { resultId, offset } })).content[0].text;
      const split = page.indexOf('\n');
      whole += page.slice(split + 1);
      offset = JSON.parse(page.slice(0, split)).nextOffset;
    } while (offset !== null);
    return { ...result, paged: true, content: [{ type: 'text', text: whole }, ...result.content.slice(1)] };
  };
  const replies = [];
  try {
    await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'jenzi-e2e', version: '1' } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    for (const [name, input] of operations) {
      const callName = name === 'use-described' ? JSON.parse(replies[input.from].content[0].text).call : name;
      replies.push(await unpage(await request('tools/call', { name: callName, arguments: name === 'use-described' ? input.args : input })));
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
