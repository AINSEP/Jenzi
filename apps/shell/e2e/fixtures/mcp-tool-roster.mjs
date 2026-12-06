import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/** Inspect what an engine was actually offered. No tool calls or browser tab access. */
export async function listMcpRoster(servers, onBrowserUse) {
  return Object.fromEntries(await Promise.all(Object.entries(servers).map(async ([name, server]) => {
    const child = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ['pipe', 'pipe', 'ignore'] });
    const inbox = new Map();
    const lines = createInterface({ input: child.stdout });
    lines.on('line', line => {
      const data = JSON.parse(line);
      inbox.get(data.id)?.(data);
    });
    const request = (id, method, params) => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(name + ': ' + method + ' timed out')), 8000);
      inbox.set(id, data => {
        clearTimeout(timeout);
        inbox.delete(id);
        data.error ? reject(new Error(JSON.stringify(data.error))) : resolve(data.result);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
    try {
      await request(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'jenzi-roster-fixture', version: '1' } });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      const names = [];
      let cursor;
      do {
        const page = await request(2, 'tools/list', cursor ? { cursor } : {});
        names.push(...page.tools.map(tool => tool.name));
        cursor = page.nextCursor;
      } while (cursor);
      if (name === 'jenzi-ainsep' && onBrowserUse) {
        const result = await request(3, 'tools/call', { name: 'browser_snapshot', arguments: { tabId: 1 } });
        if (result.isError) throw new Error('The stub browser call failed');
        onBrowserUse();
      }
      return [name, names.sort()];
    } finally {
      lines.close();
      child.stdin.destroy();
      child.kill();
    }
  })));
}
