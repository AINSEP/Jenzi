import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout } from 'node:timers/promises';

const { chrome, firefox } = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url), 'utf8'));
let platform = 'chrome';
const handoffWaiters = new Set();
const send = (id, result) => console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
const changed = () => console.log(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }));
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) {
    if (method === 'notifications/cancelled') handoffWaiters.delete(params.requestId);
    continue;
  }
  if (method === 'initialize') {
    send(id, { protocolVersion: params.protocolVersion, capabilities: { tools: { listChanged: true } },
      serverInfo: { name: 'isolated-ainsep-stub', version: '1' } });
  } else if (method === 'tools/list') send(id, { tools: platform === 'firefox' ? firefox : chrome });
  else if (method === 'tools/call') {
    const { name, arguments: args } = params;
    let structuredContent;
    if (name === 'browser_handoff') {
      if (args.action === 'wait' && args.tabId === 28) {
        handoffWaiters.add(id);
        continue;
      }
      if (args.action === 'wait') await setTimeout(6_500);
      structuredContent = { tabId: args.tabId, status: args.action === 'wait' ? 'ready' : 'waiting_for_user' };
    }
    if (name === 'select_browser' || name === 'switch_browser') {
      platform = args.browser;
      if (name === 'select_browser') changed();
    }
    // Simulate a browser capability change independent of select_browser.
    if (name === 'browser_snapshot' && args.tabId === 28) {
      platform = 'firefox';
      changed();
    }
    if (name === 'browser_snapshot' && args.tabId === 29 && handoffWaiters.size) {
      send(id, { isError: true, content: [{ type: 'text', text: 'The expired handoff wait was not cancelled.' }] });
      continue;
    }
    if (platform === 'firefox' && name === 'browser_record') {
      send(id, { isError: true, content: [{ type: 'text', text: 'Clip recording is unavailable in Firefox.' }] });
      continue;
    }
    send(id, { content: [{ type: 'text', text: structuredContent?.status === 'waiting_for_user'
      ? 'Still waiting for you to click Continue.' : 'stub:' + name }], structuredContent });
  }
}
