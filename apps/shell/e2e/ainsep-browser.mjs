import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ainsepInstall, discoverAinsep } from '../server/ainsep-discovery.mjs';

export async function openAinsep(t, destination) {
  const url = new URL(destination);
  assert.ok(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) &&
    /^541[1-9]$/.test(url.port), 'AINSEP tests must open a scratch loopback Jenzi, not port 5410');
  const spec = await discoverAinsep();
  assert.ok(spec, `AINSEP is not installed. ${ainsepInstall}`);
  const client = new Client({ name: 'Jenzi e2e', version: '1.0.0' });
  const transport = new StdioClientTransport(spec);
  const call = async (name, args, timeout = 15_000) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout });
    const body = result.structuredContent ?? JSON.parse(result.content[0].text);
    assert.ok(!result.isError, `${name}: ${JSON.stringify(body)}`);
    return body;
  };
  let tabId;
  t.after(async () => {
    try {
      if (tabId !== undefined) {
        const closed = await call('browser_tab', { tabId, action: 'close' });
        assert.equal(closed.disposed, true, `AINSEP did not close test tab ${tabId}`);
        t.diagnostic(`AINSEP closed owned Chrome tab ${tabId}`);
      }
    } finally { await transport.close(); }
  });
  await client.connect(transport);
  const { browsers } = await call('list_connected_browsers', {});
  const profile = process.env.JENZI_E2E_AINSEP_PROFILE ?? '';
  assert.ok(browsers.some(target => target.browser === 'chrome' && target.profile === profile),
    'Connect the selected Google Chrome profile in AINSEP Settings → Companion');
  await call('select_browser', { browser: 'chrome', profile });
  const opened = await call('browser_open', { url: url.href });
  if (opened.opened && Number.isInteger(opened.tabId)) tabId = opened.tabId;
  assert.ok(opened.shared && tabId !== undefined, `AINSEP did not share the new test tab: ${JSON.stringify(opened)}`);
  t.diagnostic(`AINSEP opened owned Chrome tab ${tabId} at ${url.href}`);

  async function refFor(role, label) {
    const deadline = Date.now() + 15_000;
    let elements = [];
    while (Date.now() < deadline) {
      const snapshot = await call('browser_snapshot', { tabId });
      elements = snapshot.frames.find(frame => frame.frameId === 0)?.elements ?? [];
      const matches = elements.filter(element => element.role === role && element.label === label && !element.disabled);
      assert.ok(matches.length <= 1, `More than one ${role} named ${label}`);
      if (matches.length === 1) return matches[0].ref;
      await sleep(200);
    }
    assert.fail(`No enabled ${role} named ${label}. Saw ${elements.map(element => `${element.role}: ${element.label}`).join(', ')}`);
  }

  async function act(tool, role, label, extra = {}) {
    const ref = await refFor(role, label);
    const receipt = await call(tool, { tabId, ref, ...extra });
    assert.equal(receipt.dispatched, true, `${tool} on ${label}: ${JSON.stringify(receipt)}`);
  }

  return {
    click: (role, label) => act('browser_click', role, label),
    fill: (label, text) => act('browser_type', 'textbox', label, { text }),
    async see(query, timeoutMs = 15_000) {
      const receipt = await call('browser_wait', { tabId, query, until: 'present', timeoutMs }, timeoutMs + 5_000);
      assert.equal(receipt.conditionMet, true, `Chrome did not show ${query} in the scratch tab`);
    },
  };
}
