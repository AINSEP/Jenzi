#!/usr/bin/env node
// Deterministic Claude-compatible fixture. Jenzi still launches its real Jini engine and MCP host.
import { appendFileSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('2.1.100 (Claude Code)'); process.exit(); }
if (args.includes('--help')) { console.log('--add-dir --model --effort --mcp-config'); process.exit(); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true })); process.exit(); }
if (!args.includes('--output-format')) process.exit();
const stdin = createInterface({ input: process.stdin });
const line = await new Promise(resolve => stdin.once('line', resolve));
stdin.close();
process.stdin.pause();
const prompt = JSON.stringify(JSON.parse(line).message);
const resume = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null;
const session = resume ?? randomUUID();
const record = (row) => appendFileSync('__LAUNCH_LOG__', JSON.stringify(row) + '\n');
record({ args, prompt, resume, session, cwd: process.cwd() });
const emit = (payload) => console.log(JSON.stringify(payload));
emit({ type: 'system', subtype: 'init', session_id: session });
const requests = prompt.includes('Fixture load design guidance') ? [['ui-ux-design', 'interface-design']]
  : prompt.includes('Fixture load engineering guidance') ? [['expo-rn', 'expo-router']]
  : prompt.includes('Fixture load operations guidance') ? [['operations', 'jini-observability-boundaries']]
  : prompt.includes('Fixture load structure guidance') ? [
    ['react', 'frontend-react-orcbash'], ['expo-rn', 'expo-project-structure'], ['software-engineering', 'orc-bash'],
    ['software-engineering', 'coding-foundations'],
    ...((args.join(' ') + prompt).includes('Available Expo skills: ')
      ? ['expo-dev-client', 'eas-app-stores', 'eas-update-insights', 'eas-workflows'].map(skill => ['expo-rn', skill]) : []),
  ]
  : prompt.includes('Fixture load pinned plugin roster') ? [
    ['software-engineering'], ['react'], ['expo-rn'], ['database'], ['operations', 'jini-observability-boundaries'],
    ['ai-engineering'], ['design-taste'],
  ] : [];
if (requests.length) {
  try {
    const configArg = args[args.indexOf('--mcp-config') + 1];
    const config = JSON.parse(configArg.startsWith('{') ? configArg : readFileSync(configArg, 'utf8'));
    const server = Object.values(config.mcpServers).find(x => x.args?.some(arg => arg.endsWith('mcp-observer.mjs')));
    const mcp = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    mcp.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-1000); });
    try {
      const responses = createInterface({ input: mcp.stdout });
      const inbox = new Map();
      responses.on('line', (line) => { const message = JSON.parse(line); inbox.get(message.id)?.(message); });
      const request = (id, method, params) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(method + ' timed out: ' + stderr)), 15_000);
        inbox.set(id, message => { clearTimeout(timer); resolve(message.result ?? message.error); });
        mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });
      await request(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'dock-fixture', version: '1' } });
      mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      const list = await request(2, 'tools/list', {});
      const tool = list.tools.find(x => x.name === 'execute_readonly_delegated_tool');
      if (!tool) throw new Error(JSON.stringify(list));
      const fields = tool.inputSchema.properties;
      for (const [index, [pluginId, skill]] of requests.entries()) {
        const params = Object.fromEntries(Object.keys(fields).flatMap(key =>
          /^(tool|toolId|toolName|tool_id|name)$/.test(key) ? [[key, `agent_plugin_${pluginId.replaceAll('-', '_')}`]]
            : /^(args|arguments|input|tool_input|toolInput)$/.test(key) ? [[key, skill ? { skill } : {}]] : []));
        const result = await request(3 + index, 'tools/call', { name: tool.name, arguments: params });
        record({ pluginId, skillResult: result });
      }
    } finally { mcp.kill(); }
  } catch (error) { record({ skillResult: { isError: true, message: error.message } }); }
}
const answer = 'Fixture finished.';
emit({ type: 'assistant', session_id: session, message: {
  id: randomUUID(), role: 'assistant', model: 'claude-sonnet-fixture', stop_reason: 'end_turn',
  content: [{ type: 'text', text: answer }], usage: { input_tokens: 1, output_tokens: 1 },
} });
emit({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: answer });
