#!__NODE__
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('agy 1.4.2'); process.exit(); }
if (!args.includes('-p')) process.exit();

const registry = JSON.parse(readFileSync('__REGISTRY__', 'utf8'));
const settings = JSON.parse(readFileSync('__SETTINGS__', 'utf8'));
if (!settings.permissions.allow.includes('mcp(jenzi/*)')) throw new Error('Jenzi MCP is not permitted');
const server = registry.mcpServers.jenzi;
const child = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ['pipe', 'pipe', 'inherit'] });
const lines = createInterface({ input: child.stdout });
const pending = new Map();
lines.on('line', (line) => {
  const { id, result, error } = JSON.parse(line);
  pending.get(id)?.(result ?? error);
});
let id = 0;
function request(method, params) {
  const key = ++id;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(method + ' timed out')), 5000);
    pending.set(key, (value) => { clearTimeout(timer); pending.delete(key); resolve(value); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: key, method, params }) + '\n');
  });
}
try {
  const init = await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'fake-agy', version: '1' } });
  if (!init.protocolVersion) throw new Error('Jenzi MCP did not initialize');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const name = 'execute_readonly_delegated_tool';
  const { tools } = await request('tools/list', {});
  if (!tools.some(tool => tool.name === name)) throw new Error('Jenzi MCP did not expose the read-only gateway');
  const result = await request('tools/call', { name, arguments: { toolId: 'apps.list', input: {} } });
  appendFileSync('__LAUNCH_LOG__', JSON.stringify({ home: process.env.HOME, tool: 'apps.list', error: result.isError === true, result }) + '\n');
  console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'Fixture finished.' } }));
} finally {
  lines.close();
  child.kill();
}
