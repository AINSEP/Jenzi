#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { listMcpRoster } from './mcp-tool-roster.mjs';
import { serveAppServer } from './codex-live.mjs';

const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('codex-cli 0.172.0'); process.exit(); }
if (args[0] === 'login') { console.log('Logged in using ChatGPT'); process.exit(); }
if (args[0] === 'app-server') { await serveAppServer(args); process.exit(); }
if (!args.includes('exec')) process.exit();
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const prompt = Buffer.concat(chunks).toString();
const rosterTarget = /Fixture tool roster ([\w-]+)/.exec(prompt)?.[1];
const record = row => appendFileSync('__LAUNCH_LOG__', JSON.stringify({ rosterTarget, ...row }) + '\n');
try {
  const config = readFileSync(join(process.env.CODEX_HOME, 'config.toml'), 'utf8');
  const servers = {};
  // Parse just the generated MCP tables and overrides, whose string/array values are JSON literals.
  let table;
  for (const line of config.split('\n')) {
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header) { table = /^mcp_servers\.([\w-]+)(\.env)?$/.exec(header[1]); continue; }
    const field = /^("[^"]+"|\w+)\s*=\s*(.+)$/.exec(line);
    if (!table || !field) continue;
    const server = servers[table[1]] ??= {};
    const key = field[1].replace(/^"|"$/g, '');
    if (table[2]) (server.env ??= {})[key] = JSON.parse(field[2]);
    else if (key === 'command' || key === 'args') server[key] = JSON.parse(field[2]);
  }
  for (const arg of args) {
    const item = /^mcp_servers\.([\w-]+)=\{command=("[^"]+"),args=(\[.*\])\}$/.exec(arg);
    if (item) servers[item[1]] = { command: JSON.parse(item[2]), args: JSON.parse(item[3]) };
  }
  const external = prompt.includes('Fixture delegated MCP lookup')
    ? { name: 'lookup_fixture', query: 'lookup_fixture', input: { item: 'codex' }, result: 'fixture:codex' } : undefined;
  const script = [...prompt.matchAll(/Fixture tool calls ([A-Za-z0-9_-]+)/g)].at(-1);
  const steps = script && JSON.parse(Buffer.from(script[1], 'base64url').toString('utf8'));
  record({ roster: await listMcpRoster(servers, undefined, external, steps), launchArgs: args });
} catch (error) { record({ rosterError: error.message }); }
const scriptedReply = [...prompt.matchAll(/Fixture reply text ([A-Za-z0-9_-]+)( pause)?/g)].at(-1);
const reply = scriptedReply ? Buffer.from(scriptedReply[1], 'base64url').toString('utf8') : 'Fixture engine replied.';
for (const event of [
  { type: 'thread.started', thread_id: (args.includes('resume') && args.find(arg => /^[a-f0-9-]{36}$/.test(arg))) || randomUUID() },
  { type: 'turn.started' },
  { type: 'item.completed', item: { id: 'fixture', type: 'agent_message', text: reply } },
  ...(scriptedReply?.[2] ? [] : [{ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }]),
]) console.log(JSON.stringify(event));
if (scriptedReply?.[2]) await new Promise(resolve => setTimeout(resolve, 60_000));
