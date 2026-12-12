import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/** Inspect the offered roster and optionally run scripted bridge probes. */
export async function listMcpRoster(servers, onBrowserUse, browse, steps = []) {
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
        if (data.error) reject(new Error(JSON.stringify(data.error)));
        else resolve(data.result);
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
      if (names.includes('execute_delegated_tool')) {
        for (const [index, { read, toolId, input }] of steps.entries()) {
          const result = await request(10 + index, 'tools/call', {
            name: read ? 'execute_readonly_delegated_tool' : 'execute_delegated_tool', arguments: { toolId, input },
          });
          if (result.isError) throw new Error(JSON.stringify(result.content));
        }
      }
      if (names.includes('search_tools') && browse) {
        const call = (id, name, args) => request(id, 'tools/call', { name, arguments: args });
        const output = result => {
          if (result.isError) throw new Error(JSON.stringify(result.content));
          return result.structuredContent ?? JSON.parse(result.content[0].text);
        };
        const hits = output(await call(4, 'search_tools', { query: browse.query }));
        const hit = Array.isArray(hits) ? hits.find(({ id }) => id.endsWith(browse.name)) : undefined;
        if (!hit) throw new Error('search_tools did not find ' + browse.name);
        const descriptor = output(await call(5, 'describe_tool', { id: hit.id }));
        if (descriptor.inputSchema?.type !== 'object') throw new Error('Missing browser tool input schema');
        const result = await call(6, 'execute_delegated_tool', { toolId: hit.id, input: browse.input });
        if (result.isError || !JSON.stringify(result).includes(browse.result)) throw new Error(JSON.stringify(result));
      }
      return [name, names.sort()];
    } finally {
      lines.close();
      child.stdin.destroy();
      child.kill();
    }
  })));
}
