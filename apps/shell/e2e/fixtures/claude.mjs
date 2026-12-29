#!/usr/bin/env node
// Deterministic Claude-compatible fixture. Jenzi still launches its real Jini engine and MCP host.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { ownerTurns } from './claude-live.mjs';

const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('2.1.100 (Claude Code)'); process.exit(); }
if (args.includes('--help')) { console.log('--add-dir --model --effort --mcp-config --name --replay-user-messages'); process.exit(); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true })); process.exit(); }
if (!args.includes('--output-format')) process.exit();
const resumed = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null;
const session = resumed ?? randomUUID();
let turns = 0;
const launchLog = '__LAUNCH_LOG__';
const record = (row) => appendFileSync(launchLog, JSON.stringify(row) + '\n');
const emit = (payload) => console.log(JSON.stringify(payload));
// One iteration per owner turn. The body is not indented: tests patch these lines by their exact text.
for await (const { envelope, servers } of ownerTurns(args, session)) {
const prompt = JSON.stringify(envelope.message);
// A later turn in the same process continues the session it already holds.
const resume = turns++ ? session : resumed;
record({ args, prompt, resume, session, cwd: process.cwd() });
emit({ type: 'system', subtype: 'init', session_id: session });
const current = envelope.message.content;
let subagentTask;
// Run the scripted work inside the stand-in's owner process, as a native subagent would.
if (JSON.stringify(current).includes('Fixture subagent:')) {
  const start = args.indexOf('--disallowedTools');
  const end = args.findIndex((arg, index) => index > start && arg.startsWith('--'));
  const denied = start < 0 ? [] : args.slice(start + 1, end < 0 ? undefined : end);
  if (denied.includes('Agent') || denied.includes('Task')) {
    record({ subagent: 'blocked' });
  } else {
    subagentTask = randomUUID();
    emit({ type: 'assistant', session_id: session, message: {
      id: randomUUID(), role: 'assistant', model: 'claude-sonnet-fixture', stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: subagentTask, name: 'Agent', input: { prompt: 'Run the scripted fixture work.' } }],
    } });
    record({ subagent: 'working', pid: process.pid });
    if (JSON.stringify(current).includes('Fixture subagent: wait for Stop.')) {
      await wait(60_000);
      record({ subagent: 'finished' });
    }
  }
}
const rosterTarget = [...prompt.matchAll(/Fixture tool roster ([\w-]+)/g)].at(-1)?.[1];
if (rosterTarget) {
  try {
    const { listMcpRoster } = await import('./mcp-tool-roster.mjs');
    const onBrowserUse = prompt.includes('Fixture uses connector ' + rosterTarget) ? () => {
      emit({ type: 'assistant', session_id: session, message: {
        id: randomUUID(), role: 'assistant', model: 'claude-sonnet-fixture', stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: randomUUID(), name: 'mcp__jenzi-ainsep__browser_snapshot', input: { tabId: 1 } }],
      } });
    } : undefined;
    const browse = prompt.includes('Fixture delegated browser open ' + rosterTarget)
      ? { name: 'browser_open', query: 'browser_open', input: { url: 'https://example.invalid/releases' }, result: 'Scratch tab opened' }
      : onBrowserUse && !servers['jenzi-ainsep']
        ? { name: 'browser_snapshot', query: 'browser_snapshot', input: { tabId: 1 }, result: 'Scratch tab snapshot' }
        : undefined;
    record({ rosterTarget, roster: await listMcpRoster(servers, onBrowserUse, browse) });
  } catch (error) { record({ rosterTarget, rosterError: error.message }); }
}
const job = [...JSON.stringify(current).matchAll(/Fixture watchdog (disconnect|idle|active|continue)/g)].at(-1)?.[1];
if (job === 'disconnect') process.exit(9);
if (job === 'idle') {
  record({ watchdog: 'idle', pid: process.pid });
  await wait(300_000);
}
if (job === 'active') {
  const checkpoint = (name, file, body) => {
    if (body) writeFileSync(file, body);
    else readFileSync(file);
    record({ watchdog: name, pid: process.pid, at: Date.now() });
    emit({ type: 'assistant', session_id: session, message: {
      id: randomUUID(), role: 'assistant', model: 'claude-sonnet-fixture', stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: randomUUID(), name: body ? 'Write' : 'Read', input: { file_path: file } }],
    } });
  };
  mkdirSync('web/src', { recursive: true });
  checkpoint('first', 'web/src/main.jsx', "import {createRoot} from 'react-dom/client'; createRoot(document.getElementById('root')).render(<p>First checkpoint</p>);");
  for (let step = 0; step < 4; step++) {
    await wait(42_000);
    checkpoint('working', 'web/src/main.jsx');
  }
  await wait(15_000);
  checkpoint('second', 'web/src/checkpoint.js', "export const saved = 'second checkpoint';");
  await wait(95_000);
  checkpoint('too-late', 'web/src/too-late.js', 'export {};');
}
if (job === 'continue') {
  record({ watchdog: 'continued', hasBoth: readFileSync('web/src/main.jsx', 'utf8').includes('First checkpoint')
    && readFileSync('web/src/checkpoint.js', 'utf8').includes('second checkpoint') });
}
// A real button sends the host's prompt, not fixture commands. Supply the script out of band.
let repairSteps;
try {
  const fixture = JSON.parse(readFileSync(join(dirname(launchLog), 'repair-steps.json'), 'utf8'));
  if (fixture.cwd === process.cwd()) repairSteps = fixture.steps;
}
catch (error) { if (error.code !== 'ENOENT') throw error; }
const scripted = [...prompt.matchAll(/Fixture tool calls ([A-Za-z0-9_-]+)/g)].at(-1);
if (scripted || repairSteps) {
  const steps = scripted ? JSON.parse(Buffer.from(scripted[1], 'base64url').toString('utf8')) : repairSteps;
  try {
    const server = Object.values(servers).find(x => x.args?.some(arg => arg.endsWith('mcp-observer.mjs')));
    const mcp = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ['pipe', 'pipe', 'ignore'] });
    try {
      const inbox = new Map();
      createInterface({ input: mcp.stdout }).on('line', line => {
        const message = JSON.parse(line);
        inbox.get(message.id)?.(message);
      });
      let id = 0;
      const request = (method, params) => new Promise((resolve, reject) => {
        const key = ++id;
        const timer = setTimeout(() => { inbox.delete(key); reject(new Error(method + ' timed out')); }, 120_000);
        inbox.set(key, message => { inbox.delete(key); clearTimeout(timer); resolve(message.result ?? message.error); });
        mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: key, method, params }) + '\n');
      });
      await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'jenzi-action-fixture', version: '1' } });
      mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      async function listTools() {
        const tools = [];
        let cursor;
        do {
          const page = await request('tools/list', cursor ? { cursor } : {});
          tools.push(...page.tools);
          cursor = page.nextCursor;
        } while (cursor);
        return tools;
      }
      let advertised = await listTools();
      let readToolResultPages = 0;
      async function readSavedResults(result) {
        readToolResultPages = 0;
        if (result?.isError || !result?.content) return result;
        const content = [];
        for (const block of result.content) {
          const resultId = block.type === 'text' && block.text.startsWith('Saved tool result (')
            ? /"resultId":"([^"]+)"/.exec(block.text)?.[1] : undefined;
          if (!resultId) { content.push(block); continue; }
          // Follow Jini's same-run paging tool, just as a native agent would.
          const pages = [];
          let offset = 0;
          do {
            const page = await request('tools/call', { name: 'read_tool_result', arguments: { resultId, offset } });
            readToolResultPages++;
            const text = page?.content?.[0]?.text;
            const split = typeof text === 'string' ? text.indexOf('\n') : -1;
            if (page?.isError || split < 0) throw new Error('The MCP host did not return a saved result page.');
            const cursor = JSON.parse(text.slice(0, split));
            if (cursor.resultId !== resultId || cursor.offset !== offset ||
                (cursor.nextOffset !== null && (!Number.isSafeInteger(cursor.nextOffset) || cursor.nextOffset <= offset))) {
              throw new Error('The MCP host returned an invalid saved result cursor.');
            }
            pages.push(text.slice(split + 1));
            offset = cursor.nextOffset;
          } while (offset !== null);
          content.push({ ...block, text: pages.join('') });
        }
        return { ...result, content };
      }
      const outputs = [];
      for (const { toolId, input, read, mcp: direct, target, waitForFixture } of steps) {
        if (waitForFixture) {
          const deadline = Date.now() + 15_000;
          while (true) {
            try { readFileSync(join(dirname(launchLog), waitForFixture)); break; }
            catch (error) { if (error.code !== 'ENOENT' || Date.now() >= deadline) throw error; }
            await wait(25);
          }
        }
        if (direct || toolId === 'search_tools') {
          if (!advertised.some(tool => tool.name === toolId)) advertised = await listTools();
          if (!advertised.some(tool => tool.name === toolId)) throw new Error('Missing advertised MCP tool: ' + toolId);
          const result = await readSavedResults(await request('tools/call', { name: toolId, arguments: input }));
          const body = result?.content?.find(block => block.type === 'text')?.text;
          outputs.push(result?.structuredContent ?? (!result?.isError && /^[{[]/.test(body ?? '') ? JSON.parse(body) : undefined));
          record({ target, toolId, input, result, wire: toolId, readToolResultPages });
          continue;
        }
        const resolved = Object.fromEntries(Object.entries(input).map(([key, value]) => [key,
          typeof value === 'string' && /^\$step\d+\./.test(value) ? value.slice(5).split('.').reduce((at, path) => at?.[path], outputs) : value]));
        const name = read ? 'execute_readonly_delegated_tool' : 'execute_delegated_tool';
        const tool = advertised.find(x => x.name === name);
        if (!tool) throw new Error('Missing bridge tool: ' + name);
        const params = Object.fromEntries(Object.keys(tool.inputSchema.properties).flatMap(key =>
          /^(tool|toolId|toolName|tool_id|name)$/.test(key) ? [[key, toolId]]
            : /^(args|arguments|input|tool_input|toolInput)$/.test(key) ? [[key, resolved]] : []));
        if (subagentTask) emit({ type: 'assistant', session_id: session, parent_tool_use_id: subagentTask, message: {
          id: randomUUID(), role: 'assistant', model: 'claude-sonnet-fixture', stop_reason: 'tool_use',
          content: [{ type: 'tool_use', id: randomUUID(), name: 'mcp__jini__' + name, input: params }],
        } });
        const result = await readSavedResults(await request('tools/call', { name, arguments: params }));
        const raw = result?.content?.find(block => block.type === 'text')?.text;
        outputs.push(result?.structuredContent?.output ?? (raw?.startsWith('{') ? JSON.parse(raw).output : undefined));
        record({ target, toolId, input, result, wire: name, readToolResultPages, ...(subagentTask && { subagentTask }) });
      }
    } finally { mcp.kill(); }
  } catch (error) { record({ fixtureError: error.message }); }
}
if (prompt.includes('Fixture call rename tool')) {
  try {
    const server = Object.values(servers).find(x => x.args?.some(arg => arg.endsWith('mcp-observer.mjs')));
    const mcp = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ['pipe', 'pipe', 'ignore'] });
    try {
      const responses = createInterface({ input: mcp.stdout });
      const inbox = new Map();
      responses.on('line', (line) => { const message = JSON.parse(line); inbox.get(message.id)?.(message); });
      const request = (id, method, params) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(method + ' timed out')), 2500);
        inbox.set(id, message => { clearTimeout(timer); resolve(message.result ?? message.error); });
        mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });
      await request(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'dock-fixture', version: '1' } });
      mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      const list = await request(2, 'tools/list', {});
      const tool = list.tools.find(x => x.name === 'execute_delegated_tool');
      if (!tool) throw new Error(JSON.stringify(list));
      const fields = tool.inputSchema.properties;
      const params = Object.fromEntries(Object.keys(fields).flatMap(key =>
        /^(tool|toolId|toolName|tool_id|name)$/.test(key) ? [[key, 'workspace.rename_app']]
          : /^(args|arguments|input|tool_input|toolInput)$/.test(key) ? [[key, { name: 'Renamed by agent tool' }]] : []));
      const result = await request(3, 'tools/call', { name: tool.name, arguments: params });
      record({ renameToolResult: result });
    } finally { mcp.kill(); }
  } catch (error) { record({ renameToolResult: { isError: true, message: error.message } }); }
}
if (JSON.stringify(current).includes('Fixture queue failure.')) {
  await wait(3500);
  process.exit(9);
}
if (prompt.includes('Fixture fail after tools.')) process.exit(9);
const answer = prompt.includes('Fixture long reply') ? 'Fixture long response: ' + 'x'.repeat(70_000)
  : prompt.includes('Fixture cite workspace lines.') ? '[main.jsx](' + pathToFileURL(join(process.cwd(), 'web/src/main.jsx')).href + '#L2-L3) [outside](file:///etc/passwd)'
  : prompt.includes('Fixture markdown depth') ? '#### Before Sending (Checklist)\n\n- Verify the preview'
  : 'Fixture engine replied.';
// The CLI's own turn ceiling, with and without words written before it.
const stepLimit = /Fixture step limit (with|without) text\./.exec(prompt)?.[1];
if (stepLimit === 'without') {
  emit({ type: 'result', subtype: 'error_max_turns', is_error: false, session_id: session });
} else {
  emit({ type: 'assistant', session_id: session, message: {
    id: randomUUID(), role: 'assistant', model: 'claude-sonnet-fixture', stop_reason: 'end_turn',
    content: [{ type: 'text', text: answer }], usage: { input_tokens: 1, output_tokens: 1 },
  } });
  emit({ type: 'result', subtype: stepLimit ? 'error_max_turns' : 'success', is_error: false, session_id: session, result: answer });
}
}
