import { answerApproval, approvalOption } from './fixtures/chat-approval.mjs';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import assert from 'node:assert/strict';
import { promises as dns } from 'node:dns';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { providerTurnAdapters } from '@jini-ai/agent-runtime/providers/tool-turn';
import { META_TOOLS } from '@jini-ai/mcp';
import * as providers from '@jenzi/ai-providers';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const visible = { timeout: 8_000 };
const name = 'Fixture Sonnet';
const models = [{ id: 'claude-default-fixture', label: 'Fixture Default' }, { id: 'claude-sonnet-fixture', label: name }];
const inventory = async tab => tab.route('**/api/tools/call', route =>
  route.request().postDataJSON()?.tool === 'agent.inventory'
    ? route.fulfill({ json: [{ id: 'claude', name: 'Claude Code', available: true, authStatus: 'ok', models }] })
    : route.fallback());

// The published hosted adapter uses a DNS-pinned HTTP client, not global fetch.
// Keep the real message loop and stop before networking at its own fixture port.
const anthropicFixtureAdapters = {
  ...providerTurnAdapters,
  anthropic: (required, options) => providerTurnAdapters.anthropic(required, {
    ...options,
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: ({ url, init }) => {
      assert.equal(new URL(url).origin, 'https://api.anthropic.com');
      return globalThis.fetch(url, init);
    },
  }),
};

// Model lists and connection tests use Jini's pinned client too, unless given a fetch.
const providerFetch = (url, init) => globalThis.fetch(url, init);

async function settings(tab) {
  await tab.getByRole('tab', { name: 'AI agent' }).waitFor(visible);
  await tab.getByRole('button', { name: /rescan/i }).waitFor(visible);
  return tab;
}

test('BYOK uses the fixed key-bearing Jini presets, including distinct preset and wire ids', () => {
  assert.equal(providers.defaultExecution.localCli.agentId, null);
  for (const id of ['anthropic', 'openai', 'google-gemini', 'openrouter']) {
    const preset = providers.presets.find(candidate => candidate.id === id);
    assert.ok(preset?.fixedOrigin, id);
    assert.ok(Object.hasOwn(providerTurnAdapters, preset.protocol));
    assert.equal(providers.providerIconId(id), preset.id);
    assert.equal(providers.endpoint(preset.protocol, id, preset.baseUrl), preset.baseUrl);
    assert.equal(providers.endpoint(preset.protocol, id, preset.baseUrl + '/other'), undefined);
  }
  assert.ok(!providers.presets.some(preset => !preset.baseUrl.startsWith('https://') || preset.requiresApiKey === false || preset.custom));
  assert.equal(providers.endpoint('openai', 'openrouter', 'https://api.openai.com/v1'), undefined);
  assert.equal(providers.endpoint('openai', 'openai', 'https://openrouter.ai/api/v1'), undefined);
  assert.equal(providers.endpoint('google', 'google', 'https://generativelanguage.googleapis.com'), undefined);
  assert.equal(providers.endpoint('azure', 'azure-openai', ''), undefined);
  assert.equal(providers.endpoint('openai', 'ollama', 'http://localhost:11434/v1'), undefined);
});

test('Settings selects the first usable detection and leaves the default unpinned', { timeout: 90_000 }, async t => {
  const fixture = await actionFixture(t, { scratchRoot, sandbox: true });
  const tab = await fixture.page('/settings?tab=agents');
  await tab.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === 'agent.inventory'
    ? route.fulfill({ json: [
      { id: 'missing', name: 'Absent', available: false },
      { id: 'unready', name: 'Unready CLI', available: true, unsupportedReason: 'No launch adapter' },
      { id: 'hermes', name: 'Hermes', available: true, authStatus: 'ok' },
      { id: 'claude', name: 'Claude Code', available: true, authStatus: 'ok' },
    ] }) : route.fallback());
  await tab.reload();
  await tab.locator('[data-testid="jini-agent-select-hermes"][aria-pressed="true"]').waitFor(visible);
  await tab.getByText(/Unready CLI.*No launch adapter/).first().waitFor(visible);
  assert.equal(await tab.getByTestId('jini-agent-select-claude').getAttribute('aria-pressed'), 'false');
  const config = await tab.evaluate(async () => (await fetch('/api/ai-providers/settings')).json());
  assert.equal(config.localCli.agentId, null);
});

const screenshot = async (tab, filename) => {
  if (process.env.JENZI_E2E_SCREENSHOTS) await tab.screenshot({ path: join(process.env.JENZI_E2E_SCREENSHOTS, filename), fullPage: true });
};

test('BYOK Save key and Disconnect share an action row', { timeout: 90_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated checkout directory');
  const fixture = await actionFixture(t, { scratchRoot, sandbox: true });
  const tab = await fixture.page('/settings?tab=agents', { waitUntil: 'commit' });
  await tab.route('**/api/ai-providers/credential', route => route.fulfill({ json: {
    data: { isSet: true, masked: '••••7rQx', providerId: 'anthropic', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com' },
  } }));
  await tab.route('**/api/ai-providers/models', route => route.fulfill({ json: { ok: true, models: ['fixture-hosted-sonnet'] } }));
  await tab.reload();
  await tab.getByRole('tab', { name: /^API key/ }).click(visible);
  const save = tab.getByRole('button', { name: 'Save key', exact: true });
  const disconnect = tab.getByRole('button', { name: 'Disconnect', exact: true });
  await save.waitFor(visible);
  await disconnect.waitFor(visible);
  if (process.env.JENZI_E2E_SCREENSHOTS) await mkdir(process.env.JENZI_E2E_SCREENSHOTS, { recursive: true });
  await screenshot(tab, 'settings-connected-provider.png');
  const [saveBox, disconnectBox] = await Promise.all([save.boundingBox(), disconnect.boundingBox()]);
  assert.ok(saveBox && disconnectBox, 'Both credential actions must be visible');
  const gap = Math.abs(saveBox.y - disconnectBox.y);
  assert.ok(gap <= 2, `BYOK action tops are ${gap.toFixed(2)}px apart (maximum 2px).`);
});

const firstLiveModel = 'fixture-hosted-first';
const secondLiveModel = 'fixture-hosted-second';

async function byokDiscovery(t) {
  assert.ok(scratchRoot);
  const fixture = await actionFixture(t, { scratchRoot, sandbox: true });
  const tab = await fixture.page('/settings?tab=agents', { waitUntil: 'commit' });
  await inventory(tab);
  const { promise, resolve: releaseModels } = Promise.withResolvers();
  await tab.route('**/api/ai-providers/models', async route => {
    await promise;
    await route.fulfill({ json: { ok: true, models: [firstLiveModel, secondLiveModel] } });
  });
  // The direct URL already selects AI agent. Wait for BYOK on a cold mount
  // instead of gating this flow on the outer tab and the Local CLI Rescan control.
  await tab.getByRole('tabpanel', { name: 'AI agent', exact: true })
    .getByRole('tab', { name: /^API key/ }).click({ timeout: 30_000 });
  const discovering = tab.waitForRequest(request => request.url().endsWith('/api/ai-providers/models'), visible);
  await tab.locator('.jini-byok-card input[autocomplete="new-password"]').fill('sk-ant-fixture-do-not-send-anywhere-7rQx');
  await tab.getByRole('button', { name: 'Save key', exact: true }).click();
  await discovering;
  return { tab, releaseModels, model: tab.getByTestId('jini-byok-model-select') };
}

test('BYOK starts with the provider’s first model', { timeout: 90_000 }, async t => {
  const { tab, releaseModels, model } = await byokDiscovery(t);
  const modelInput = tab.locator('.jini-byok-model-row input');
  assert.equal(await modelInput.inputValue(), '');
  const pending = await modelInput.evaluate(input => ({
    hint: input.closest('.jini-byok-card').textContent.includes('Pick a model'),
    border: getComputedStyle(input).borderColor,
    neutralBorder: getComputedStyle(input.closest('.jini-byok-card').querySelector('input[type="number"]')).borderColor,
  }));
  await screenshot(tab, `byok-pending-${process.env.JENZI_POLISH_PHASE}.png`);
  releaseModels();
  await model.waitFor(visible);
  await screenshot(tab, `byok-model-${process.env.JENZI_POLISH_PHASE}.png`);
  assert.equal((await model.textContent()).trim(), firstLiveModel, 'BYOK should select the first discovered model instead of Custom…');
  assert.ok(pending.hint, 'An empty model should say “Pick a model” while discovery is pending');
  assert.equal(pending.border, pending.neutralBorder, 'An empty model should not show a red border before submit');
});

test('BYOK never overwrites an owner-picked model when discovery completes', { timeout: 90_000 }, async t => {
  const { tab, releaseModels, model } = await byokDiscovery(t);
  await tab.locator('.jini-byok-model-row input').fill(secondLiveModel);
  releaseModels();
  await model.waitFor(visible);
  assert.equal((await model.textContent()).trim(), secondLiveModel, 'Discovery must preserve the owner-picked model');
});

test('a legacy model and effort keep their inherited engine across the default change exactly once', { timeout: 90_000 }, async t => {
  const f = await actionFixture(t, { scratchRoot, sandbox: true });
  const url = f.url + '/api/ai-providers/settings';
  const headers = () => ({ ...f.sessionHeaders(), origin: f.url, 'content-type': 'application/json' });
  const read = async () => (await (await fetch(url, { headers: headers() })).json()).localCli;
  const db = new DatabaseSync(join(f.profile, 'execution-settings.sqlite'));
  t.after(() => db.close());
  const oldId = 'codex';
  db.prepare(`UPDATE setting_definitions SET default_json = ?
    WHERE namespace = 'core.execution' AND key = 'localCli.agentId' AND status = 'active'`).run(JSON.stringify(oldId));
  // The previous picker only wrote changed fields, so selecting a model on the default CLI
  // wrote the model and effort rows without a user-level agent id.
  const previous = { ...providers.defaultExecution, localCli: { agentId: oldId } };
  const localCli = { agentId: oldId, modelByAgentId: { [oldId]: 'fixture-model' }, reasoningByAgentId: { [oldId]: 'high' } };
  const saved = await fetch(url, { method: 'POST', headers: headers(),
    body: JSON.stringify({ previous, next: { ...previous, localCli } }) });
  assert.equal(saved.status, 200);
  const changes = () => db.prepare(`SELECT count(*) AS n FROM setting_revisions r JOIN setting_definitions d
    ON d.setting_id = r.setting_id WHERE d.namespace = 'core.execution' AND d.key = 'localCli.agentId' AND r.scope = 'user'`).get().n;
  assert.equal(changes(), 0);
  await f.restartShell();
  assert.deepEqual(await read(), localCli);
  assert.equal(changes(), 1);
  await f.restartShell();
  assert.deepEqual(await read(), localCli);
  assert.equal(changes(), 1);
});

test('Settings and dock keep the same Local CLI model after restart', { timeout: 120_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated checkout directory');
  const fixture = await actionFixture(t, { scratchRoot, sandbox: true });
  const tab = await fixture.page('/settings?tab=agents');
  await inventory(tab);
  await tab.reload();
  await settings(tab);
  const model = tab.getByTestId('jini-agent-model-claude');
  await model.waitFor(visible).catch(error => assert.fail('AI agent Settings has no Local CLI model picker: ' + error.message.split('\n')[0]));
  await model.getByRole('combobox').click();
  const saved = tab.waitForResponse(response => response.url().endsWith('/api/ai-providers/settings') &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.next?.localCli?.modelByAgentId?.claude === 'claude-sonnet-fixture');
  await tab.getByRole('option', { name, exact: true }).click();
  await model.getByText(name, { exact: true }).waitFor(visible);
  const savedResponse = await saved;
  assert.equal(savedResponse.status(), 200, await savedResponse.text());
  // Wait for the write, not for a fixed UI debounce duration.
  await tab.waitForFunction(async () => {
    const response = await fetch('/api/ai-providers/settings');
    return response.ok && (await response.json()).localCli.modelByAgentId?.claude === 'claude-sonnet-fixture';
  }, null, visible);
  await screenshot(tab, 'settings-local-cli.png');
  const savedRows = () => {
    const db = new DatabaseSync(join(fixture.profile, 'execution-settings.sqlite'), { readOnly: true });
    try {
      return db.prepare(`SELECT d.setting_id, d.version, d.status, v.value_json, v.def_version,
        (SELECT json_group_array(after_json) FROM setting_revisions r WHERE r.setting_id = d.setting_id) revisions
        FROM setting_definitions d LEFT JOIN setting_values_user v ON d.setting_id = v.setting_id
        WHERE d.namespace = 'core.execution' AND d.key = 'localCli.model' ORDER BY d.version`).all();
    } finally { db.close(); }
  };
  const before = savedRows();
  await tab.close();
  await fixture.restartShell();
  const restored = await fetch(fixture.url + '/api/ai-providers/settings', { headers: { ...fixture.sessionHeaders(), Origin: fixture.url } });
  assert.equal(restored.status, 200);
  assert.equal((await restored.json()).localCli.modelByAgentId?.claude, 'claude-sonnet-fixture',
    `The persisted model did not survive shell restart before a browser mounted. Rows before: ${JSON.stringify(before)}, after: ${JSON.stringify(savedRows())}`);
  const fresh = await fixture.page('/settings?tab=agents');
  await inventory(fresh);
  await fresh.reload();
  await settings(fresh);
  const restoredModel = fresh.getByTestId('jini-agent-model-claude');
  await restoredModel.getByText(name, { exact: true }).waitFor(visible).catch(async error => {
    const response = await fetch(fixture.url + '/api/ai-providers/settings', { headers: { ...fixture.sessionHeaders(), Origin: fixture.url } });
    const persisted = (await response.json()).localCli;
    const displayed = await restoredModel.allTextContents();
    assert.fail(`After the fresh dock mounted, model display was ${JSON.stringify(displayed)} and persisted selection was ${JSON.stringify(persisted)}. ${error.message.split('\n')[0]}`);
  });
  if (!await fresh.getByRole('complementary', { name: 'Assistant' }).isVisible()) {
    await fresh.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  }
  const dock = fresh.getByRole('complementary', { name: 'Assistant' });
  await dock.getByRole('button', { name: 'Choose agent' }).and(dock.getByTitle(new RegExp(name))).waitFor(visible);
  await screenshot(fresh, 'settings-local-cli-dock.png');
});

test('the dock runtime picker persists both execution modes', { timeout: 90_000 }, async t => {
  const fixture = await actionFixture(t, { scratchRoot, sandbox: true });
  const options = { headers: { ...fixture.sessionHeaders(), Origin: fixture.url, 'Content-Type': 'application/json' } };
  const credential = await fetch(fixture.url + '/api/ai-providers/credential', { ...options, method: 'PUT',
    body: JSON.stringify({ protocol: 'anthropic', providerId: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey: 'sk-ant-test-dock-only' }) });
  assert.equal(credential.status, 200);
  const tab = await fixture.page('/agent-chat');
  // Hold discovery at the browser boundary. Changing the runtime should not call a live provider.
  await tab.route('**/api/ai-providers/models', route => route.fulfill({ json: { ok: true, models: [firstLiveModel] } }));
  await inventory(tab);
  await tab.reload();
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  const picker = dock.getByRole('button', { name: 'Choose agent' });
  for (const [label, mode] of [['Use API · BYOK', 'byok'], ['Use Local CLI', 'local-cli']]) {
    if ((await picker.getAttribute('aria-expanded')) !== 'true') await picker.click(visible);
    const saved = tab.waitForResponse(response => response.url().endsWith('/api/ai-providers/settings')
      && response.request().method() === 'POST', visible);
    void saved.catch(() => {});
    await tab.getByRole('button', { name: label, exact: true }).click(visible);
    const response = await saved;
    assert.equal(response.request().postDataJSON().next.mode, mode, 'Dock sent a runtime picker label instead of a persisted execution mode');
    assert.equal(response.status(), 200, await response.text());
    const persisted = await tab.waitForFunction(async expected => {
      const response = await fetch('/api/ai-providers/settings');
      return response.ok && (await response.json()).mode === expected;
    }, mode, visible).then(() => true, () => false);
    assert.equal(persisted, true, `Dock runtime selection did not persist ${mode}`);
  }
});

test('legacy BYOK settings survive the catalog upgrade and credentials stay on the exact preset', { timeout: 90_000 }, async t => {
  const f = await actionFixture(t, { scratchRoot, sandbox: true, shellOptions: { providerFetch } });
  const request = (name, body, method = body ? 'POST' : 'GET') => fetch(f.url + '/api/ai-providers/' + name, {
    method, headers: { ...f.sessionHeaders(), origin: f.url, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const read = async () => (await request('settings')).json();
  async function select(provider) {
    const previous = await read();
    const next = { ...previous, mode: 'byok', byok: { ...provider, model: 'fixture-model', apiKey: '' } };
    assert.equal((await request('settings', { previous, next })).status, 200);
  }
  const openai = { protocol: 'openai', providerId: 'openai', baseUrl: 'https://api.openai.com/v1' };
  const router = { protocol: 'openai', providerId: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' };
  const google = { protocol: 'google', providerId: 'google-gemini', baseUrl: 'https://generativelanguage.googleapis.com' };
  await select(openai);
  const legacyKey = 'fixture-saved-openai-secret';
  assert.equal((await request('credential', { ...openai, apiKey: legacyKey }, 'PUT')).status, 200);
  const db = new DatabaseSync(join(f.profile, 'execution-settings.sqlite'));
  try {
    // Recreate the original constrained table around an actual sealed row in this disposable profile.
    const { sql } = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'secrets_vault'").get();
    const legacy = sql.replace(/CHECK\(provider IN \([^)]+\)\)/, "CHECK(provider IN ('anthropic','openai'))");
    assert.match(legacy, /CHECK\(provider IN \('anthropic','openai'\)\)/);
    db.exec(`ALTER TABLE secrets_vault RENAME TO fixture_vault;
      ${legacy}; INSERT INTO secrets_vault SELECT * FROM fixture_vault; DROP TABLE fixture_vault;`);
    const narrowed = db.prepare(`UPDATE setting_definitions SET schema_json = ?
      WHERE namespace = 'core.execution' AND key IN ('byok.protocol', 'byok.providerId') AND status = 'active'`)
      .run(JSON.stringify({ type: 'enum', values: ['anthropic', 'openai'] }));
    assert.equal(narrowed.changes, 2);
  } finally { db.close(); }
  await f.restartShell();
  assert.equal((await read()).byok.providerId, openai.providerId);
  assert.equal((await (await request('credential')).json()).data.providerId, openai.providerId);
  const lookup = dns.lookup.bind(dns);
  const hosts = [openai, router, google].map(provider => new URL(provider.baseUrl).hostname);
  t.mock.method(dns, 'lookup', (host, options) => hosts.includes(host)
    ? Promise.resolve([{ address: '93.184.216.34', family: 4 }]) : lookup(host, options));
  const upstream = [];
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin === f.url) return nativeFetch(input, init);
    assert.ok(hosts.includes(url.hostname), 'Unexpected probe destination');
    assert.equal(url.search, '', 'Never send the credential in a URL');
    assert.equal(init.redirect, 'error');
    const headers = new Headers(init.headers);
    upstream.push(url.hostname);
    if (url.hostname === 'api.openai.com') {
      assert.equal(url.pathname, '/v1/models');
      assert.equal(headers.get('authorization'), 'Bearer ' + legacyKey);
      return Response.json({ data: [{ id: 'fixture-model' }] });
    }
    if (url.hostname === 'openrouter.ai') {
      assert.equal(url.pathname, '/api/v1/models');
      assert.equal(headers.get('authorization'), 'Bearer fixture-openrouter-secret');
      return Response.json({ data: [{ id: 'fixture-model' }] });
    }
    assert.equal(url.pathname, '/v1beta/models');
    assert.equal(headers.get('x-goog-api-key'), 'fixture-google-gemini-secret');
    return Response.json({ models: [{ name: 'models/fixture-model', supportedGenerationMethods: ['generateContent'] }] });
  });
  const modelsFor = preset => request('models', { ...preset, useAdminStoredCredential: true });
  assert.equal((await modelsFor(openai)).status, 200, 'Existing encrypted credential did not survive upgrade');
  for (const preset of [router, google]) {
    await select(preset);
    assert.equal((await read()).byok.providerId, preset.providerId);
    const apiKey = 'fixture-' + preset.providerId + '-secret';
    assert.equal((await request('credential', { ...preset, apiKey }, 'PUT')).status, 200);
    assert.equal((await modelsFor({ ...openai, baseUrl: preset.baseUrl })).status, 400);
    assert.equal((await modelsFor(openai)).ok, false);
    const response = await modelsFor(preset);
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.match(text, /fixture-model/);
    assert.ok(!text.includes(apiKey));
  }
  assert.deepEqual(upstream, hosts);
  await f.restartShell();
  assert.equal((await read()).byok.providerId, google.providerId);
});

test('Saved provider discovers models without returning its key', { timeout: 120_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated checkout directory');
  // The real provider client validates DNS before reaching the mocked fetch.
  const lookup = dns.lookup.bind(dns);
  t.mock.method(dns, 'lookup', (host, options) => host === 'api.anthropic.com' || host === 'api.openai.com'
    ? Promise.resolve([{ address: '93.184.216.34', family: 4 }])
    : lookup(host, options));
  const key = 'sk-ant-fixture-do-not-send-anywhere-7rQx';
  const modelName = 'fixture-hosted-sonnet';
  const openAiKey = 'sk-fixture-openai-write-only';
  let openAiConnected = false;
  const openAiCalls = [];
  const nativeFetch = globalThis.fetch;
  const upstream = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (url.origin === 'https://api.anthropic.com') {
      upstream.push([url.pathname, headers.get('x-api-key')]);
      if (url.pathname === '/v1/models') return Response.json({ data: [{ id: firstLiveModel }, { id: modelName }] });
      if (url.pathname === '/v1/messages') return Response.json({ content: [{ type: 'text', text: 'ok' }] });
      assert.fail('Unexpected fixture provider request: ' + url.pathname);
    }
    assert.notEqual(headers.get('x-api-key'), key, 'A non-vendor endpoint received the saved key');
    if (url.origin === 'https://api.openai.com') {
      assert.ok(openAiConnected, 'A mismatched provider received a probe');
      assert.equal(headers.get('authorization'), 'Bearer ' + openAiKey);
      assert.equal(url.pathname, '/v1/models');
      openAiCalls.push(url.pathname);
      return Response.json({ data: [{ id: 'fixture-openai-model' }] });
    }
    if (url.hostname === 'unrelated.invalid') assert.fail('An unrelated endpoint received a probe');
    return nativeFetch(input, init);
  };
  t.after(() => { globalThis.fetch = nativeFetch; });
  const fixture = await actionFixture(t, { scratchRoot, sandbox: true, shellOptions: { providerFetch } });
  const tab = await fixture.page('/settings?tab=agents');
  await settings(tab);
  const chooseByok = page => page.getByRole('tab', { name: /^API key/ }).click(visible);
  await chooseByok(tab);
  const save = tab.getByRole('button', { name: 'Save key', exact: true });
  await save.waitFor(visible).catch(error => assert.fail('Provider settings has no explicit Save key control: ' + error.message.split('\n')[0]));
  const draft = tab.locator('.jini-byok-card input[autocomplete="new-password"]');
  const layout = await draft.evaluate(input => {
    const reveal = input.closest('.jini-secret')?.querySelector('.jini-secret-toggle');
    const field = input.getBoundingClientRect();
    const toggle = reveal?.getBoundingClientRect();
    const save = document.querySelector('.assistant-key-actions .btn-primary');
    return { inField: toggle && Math.abs((toggle.top + toggle.bottom - field.top - field.bottom) / 2) < 5 && toggle.left > field.left,
      saveHeight: save?.getBoundingClientRect().height ?? 0 };
  });
  assert.equal(layout.inField, true, 'The key-reveal control fell out of the password field.');
  assert.ok(layout.saveHeight >= 32, 'Save key is an unstyled browser button.');
  await draft.fill(key);
  assert.equal(upstream.length, 0, 'An uncommitted draft was sent to the provider');
  await save.click();
  await tab.waitForFunction(() => document.querySelector('.jini-byok-card input[autocomplete="new-password"]')?.value === '', null, visible);
  assert.equal(await save.isDisabled(), true, 'A blank draft could overwrite the key');

  const request = async (name, body) => nativeFetch(fixture.url + '/api/ai-providers/' + name, body ? {
    method: 'POST', headers: { ...fixture.sessionHeaders(), Origin: fixture.url, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { headers: { ...fixture.sessionHeaders(), Origin: fixture.url } });
  const probe = { protocol: 'anthropic', providerId: 'anthropic', baseUrl: 'https://api.anthropic.com', useAdminStoredCredential: true };
  const invalid = await request('models', { ...probe, baseUrl: 'https://unrelated.invalid' });
  assert.equal(invalid.status, 400);
  const wrong = await request('models', { ...probe, protocol: 'openai', providerId: 'openai', baseUrl: 'https://api.openai.com/v1' });
  assert.equal(wrong.ok, false);
  assert.equal((await request('models', { ...probe, useAdminStoredCredential: false })).ok, false);
  const model = tab.locator('.jini-byok-card .jini-searchable-select');
  await model.getByRole('combobox').click(visible);
  const savedModel = tab.waitForResponse(response => response.url().endsWith('/api/ai-providers/settings') &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.next?.byok?.model === modelName);
  await tab.getByRole('option', { name: modelName, exact: true }).click(visible);
  await tab.getByRole('button', { name: /Test connection/i }).click(visible);
  await tab.locator('.jini-byok-test-status.is-ok').waitFor(visible);
  const savedModelResponse = await savedModel;
  assert.equal(savedModelResponse.status(), 200, await savedModelResponse.text());
  await tab.waitForFunction(async (id) => {
    const response = await fetch('/api/ai-providers/settings');
    return response.ok && (await response.json()).byok.model === id;
  }, modelName, visible);
  assert.ok(upstream.some(([path, supplied]) => path === '/v1/models' && supplied === key));
  assert.ok(upstream.some(([path, supplied]) => path === '/v1/messages' && supplied === key));
  await screenshot(tab, 'settings-connected-provider.png');

  await tab.close();
  await fixture.restartShell();
  const fresh = await fixture.page('/settings?tab=agents');
  await fresh.getByRole('tab', { name: /^API key/, selected: true }).waitFor(visible);
  const status = await request('credential');
  assert.equal(status.status, 200);
  const payload = await status.text();
  assert.doesNotMatch(payload, new RegExp(key));
  assert.equal(JSON.parse(payload).data.isSet, true);
  assert.match(JSON.parse(payload).data.masked, /7rQx$/);
  assert.equal(await fresh.locator('.jini-byok-card input[autocomplete="new-password"]').inputValue(visible), '');
  await fresh.locator('.jini-byok-card .jini-searchable-select').getByText(modelName, { exact: true }).waitFor(visible);
  assert.equal((await request('models', probe)).status, 200, 'The saved credential did not survive restart');
  await fresh.getByRole('button', { name: 'Disconnect', exact: true }).click(visible);
  await fresh.waitForFunction(async () => (await (await fetch('/api/ai-providers/credential')).json()).data?.isSet === false, null, visible);
  const priorProbeCount = upstream.length;
  assert.equal((await request('models', probe)).ok, false);
  assert.equal(upstream.length, priorProbeCount);
  await fresh.getByRole('tab', { name: /^OpenAI/ }).click(visible);
  await fresh.locator('.jini-byok-card input[autocomplete="new-password"]').fill(openAiKey);
  openAiConnected = true;
  await fresh.getByRole('button', { name: 'Save key', exact: true }).click(visible);
  await fresh.waitForFunction(async () => (await (await fetch('/api/ai-providers/credential')).json()).data?.providerId === 'openai', null, visible);
  const second = await request('models', { ...probe, protocol: 'openai', providerId: 'openai', baseUrl: 'https://api.openai.com/v1' });
  assert.equal(second.status, 200);
  assert.match(await second.text(), /fixture-openai-model/);
  assert.ok(openAiCalls.length > 0);
  assert.equal(upstream.length, priorProbeCount);
});

test('Selected model handles the next Jenzi tool turn', { timeout: 120_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated checkout directory');
  const nativeFetch = globalThis.fetch;
  const received = [];
  let secret;
  const providerReply = frames => new Response(frames.map(([event, data]) =>
    'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n').join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  });
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== 'https://api.anthropic.com') return nativeFetch(input, init);
    assert.equal(url.pathname, '/v1/messages');
    const body = JSON.parse(init.body);
    received.push(body);
    if (received.length === 1) {
      assert.deepEqual(body.tools.map(tool => tool.name).sort(), Object.values(META_TOOLS).sort());
      return providerReply([
        ['message_start', { type: 'message_start', message: { id: 'fixture-tool-turn', usage: { input_tokens: 9 } } }],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'This project is now' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'delete_fixture', name: META_TOOLS.execute, input: {} } }],
        ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ toolId: 'secrets.delete', input: { id: secret.id } }) } }],
        ['content_block_stop', { type: 'content_block_stop', index: 1 }],
        ['content_block_start', { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'rename_fixture', name: META_TOOLS.execute, input: {} } }],
        ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ toolId: 'workspace.rename_app', input: { name: 'Updated provider project' } }) } }],
        ['content_block_stop', { type: 'content_block_stop', index: 2 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 3 } }],
        ['message_stop', { type: 'message_stop' }],
      ]);
    }
    assert.match(JSON.stringify(body.messages), /delete_fixture/);
    return providerReply([
      ['message_start', { type: 'message_start', message: { id: 'fixture-tool-complete', usage: { input_tokens: 9 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'called Updated provider project.' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 3 } }],
      ['message_stop', { type: 'message_stop' }],
    ]);
  };
  t.after(() => { globalThis.fetch = nativeFetch; });
  const shellOptions = { providerAdapters: anthropicFixtureAdapters };
  const fixture = await actionFixture(t, { scratchRoot, sandbox: true, shellOptions });
  const { call, page, request, url } = fixture;
  const app = await call('apps.create', { name: 'Provider project', platform: 'react' });
  secret = await call('secrets.save', { appId: app.id, name: 'FIXTURE_TOKEN', value: 'test-only' });
  const provider = { protocol: 'anthropic', providerId: 'anthropic', baseUrl: 'https://api.anthropic.com' };
  const headers = { ...fixture.sessionHeaders(), Origin: url, 'Content-Type': 'application/json' };
  const saved = await nativeFetch(url + '/api/ai-providers/credential', { method: 'PUT', headers,
    body: JSON.stringify({ ...provider, apiKey: 'sk-ant-fixture-tool-use' }) });
  assert.equal(saved.status, 200);
  const config = await (await nativeFetch(url + '/api/ai-providers/settings', { headers })).json();
  const model = 'fixture-model-exact';
  const next = { ...config, mode: 'byok', byok: { ...provider, model, apiKey: '' } };
  const select = (next, previous) => nativeFetch(url + '/api/ai-providers/settings', { method: 'POST', headers,
    body: JSON.stringify({ next, previous }) });
  assert.equal((await select(next, config)).status, 200);
  const tab = await page('/workspace?app=' + app.id);
  await inventory(tab);
  await tab.reload();
  const dock = tab.getByRole('complementary', { name: 'Provider project' }).or(tab.getByRole('complementary', { name: 'Assistant' }));
  if (!await dock.isVisible()) await tab.getByRole('button', { name: 'Toggle assistant', exact: true }).click();
  let replyResponse;
  tab.on('response', response => {
    const request = response.request();
    if (request.method() === 'POST' && request.url().endsWith('/api/tools/call') && request.postDataJSON()?.tool === 'agent.reply.follow') replyResponse = response;
  });
  // Like actionFixture.send, clone before Jini cancels its reader at the terminal frame.
  await tab.evaluate(() => {
    const original = window.fetch;
    window.__fixtureHostedReply = new Promise((resolve, reject) => {
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (response.headers.get('content-type')?.startsWith('text/event-stream')) {
          window.fetch = original;
          response.clone().text().then(resolve, reject);
        }
        return response;
      };
    });
  });
  await dock.locator('textarea.jini-composer-input').fill('Remove the FIXTURE_TOKEN secret after approval and rename this project to Updated provider project.');
  await dock.getByRole('button', { name: 'Send', exact: true }).click(visible);
  const allow = approvalOption(tab, 'Allow once');
  await allow.waitFor(visible).catch(async error => {
    const detail = await Promise.race([replyResponse?.text().catch(() => '') ?? Promise.resolve('No response'),
      new Promise(resolve => setTimeout(() => resolve('Stream still in progress'), 1000))]);
    t.diagnostic(String(detail).slice(-2000));
    assert.fail(received.length ? 'Provider tool turn did not request owner approval: ' + error.message.split('\n')[0]
      : 'The hosted provider fixture received no request for the next Jenzi turn.');
  });
  assert.equal(received[0].model, model);
  assert.equal((await call('secrets.list', { appId: app.id })).some(row => row.id === secret.id), true);
  await screenshot(tab, 'hosted-tool-approval.png');
  await answerApproval(tab, 'Allow once');
  await tab.waitForFunction(async id => {
    const call = async (tool, input) => (await fetch('/api/tools/call', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool, input }) })).json();
    const [apps, secrets] = await Promise.all([call('apps.list', {}), call('secrets.list', { appId: id })]);
    return apps.some(row => row.id === id && row.name === 'Updated provider project') && secrets.length === 0;
  }, app.id, visible);
  assert.match(await tab.evaluate(() => window.__fixtureHostedReply), /event: end\b/, 'The provider turn did not finish');
  assert.ok(received.length >= 2, 'No tool result went back to the hosted model');
  const [thread] = await call('chat.list', { appId: app.id });
  const messages = await call('chat.messages', { appId: app.id, id: thread.id });
  assert.equal(messages.at(-1).content, 'This project is now called Updated provider project.',
    'A tool call in the middle of a sentence must not split it');
  assert.ok(messages.at(-1).events.some(event => event.kind === 'status' && event.code === 'output_limit'),
    'A reply cut off by the model’s length limit looked finished');
  const previousCalls = received.length;
  assert.equal((await select(config, next)).status, 200);
  // Boot with a checkout containing the workspace to exercise the real CLI guard.
  // In repo-local fixture mode the initial boot uses an empty sibling checkout instead.
  await tab.close();
  shellOptions.repoRoot = fixture.scratch;
  await fixture.restartShell();
  const native = await request('agent.reply', {
    id: app.id, selection: { agentId: 'claude', model: 'claude-sonnet-fixture' }, prompt: 'Read this project.',
  });
  assert.match((await native.json()).error, /Move Jenzi workspace data outside its repository/);
  // Run the existing fixture launcher too. Give the restarted fixture its own empty checkout
  // root so the profile is outside that checkout but still inside the required scratch directory.
  shellOptions.repoRoot = join(fixture.profile, 'fixture-checkout');
  await mkdir(shellOptions.repoRoot);
  await fixture.restartShell();
  const read = { toolId: 'workspace.read', input: {}, read: true };
  const { results: [source] } = await fixture.turn([read], app.id);
  assert.ok(Array.isArray(toolOutput(source, read.toolId).files));
  assert.equal(received.length, previousCalls, 'Local CLI still called the hosted provider');
});

test('An agent changes execution settings only after owner approval', { timeout: 120_000 }, async t => {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to an isolated checkout directory');
  const nativeFetch = globalThis.fetch;
  const currentModel = 'fixture-current-model';
  const proposedModel = 'fixture-approved-model';
  let advertised;
  let requests = 0;
  const selectTool = { name: META_TOOLS.execute, args: { toolId: 'settings_set_value',
    input: { namespace: 'core.execution', key: 'byok.model', scope: 'workspace', value: proposedModel } } };
  const openTool = { name: META_TOOLS.execute, args: { toolId: 'shell.open_page', input: { page: 'settings', tab: 'agents' } } };
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== 'https://api.anthropic.com') return nativeFetch(input, init);
    const body = JSON.parse(init.body);
    advertised ??= body.tools.map(tool => tool.name);
    const tool = [selectTool, openTool][requests++];
    const frames = [
      { type: 'message_start', message: { id: 'execution-fixture-' + requests, usage: { input_tokens: 9 } } },
      ...(tool ? [
        { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'fixture_' + requests, name: tool.name, input: {} } },
        { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(tool.args) } },
        { type: 'content_block_stop', index: 0 },
      ] : []),
      { type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 2 } },
      { type: 'message_stop' },
    ];
    return new Response(frames.map(frame => 'event: ' + frame.type + '\ndata: ' + JSON.stringify(frame) + '\n\n').join(''),
      { headers: { 'Content-Type': 'text/event-stream' } });
  };
  t.after(() => { globalThis.fetch = nativeFetch; });
  const fixture = await actionFixture(t, { scratchRoot, sandbox: true, shellOptions: { providerAdapters: anthropicFixtureAdapters } });
  const headers = { ...fixture.sessionHeaders(), Origin: fixture.url, 'Content-Type': 'application/json' };
  const endpoint = fixture.url + '/api/ai-providers/';
  const provider = { protocol: 'anthropic', providerId: 'anthropic', baseUrl: 'https://api.anthropic.com' };
  const put = await nativeFetch(endpoint + 'credential', { method: 'PUT', headers,
    body: JSON.stringify({ ...provider, apiKey: 'sk-ant-fixture-settings-only' }) });
  assert.equal(put.status, 200);
  const read = async () => (await nativeFetch(endpoint + 'settings', { headers })).json();
  const previous = await read();
  const next = { ...previous, mode: 'byok', byok: { ...provider, model: currentModel, apiKey: '' } };
  const set = await nativeFetch(endpoint + 'settings', { method: 'POST', headers, body: JSON.stringify({ next, previous }) });
  assert.equal(set.status, 200);
  assert.equal((await fixture.request('settings_set_value', selectTool.args.input)).ok, false, 'The protected tool was callable outside an active, authorized turn');
  const tab = await fixture.page('/agent-chat');
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  await dock.locator('textarea.jini-composer-input').fill('Switch my hosted model and open AI agent Settings.');
  const start = tab.waitForResponse(response => response.url().endsWith('/api/tools/call')
    && response.request().method() === 'POST' && response.request().postDataJSON()?.tool === 'agent.reply.start', { timeout: 15_000 });
  void start.catch(() => {});
  await dock.getByRole('button', { name: 'Send', exact: true }).click(visible);
  const started = await start.catch(async error => {
    t.diagnostic((await dock.innerText()).slice(-1500));
    throw error;
  });
  assert.equal(started.status(), 202, await started.text());
  const allow = approvalOption(tab, 'Allow once');
  await allow.waitFor(visible).catch(error => {
    assert.ok(advertised, 'The hosted fixture received no request and could not inspect the tool roster.');
    assert.ok(advertised.includes(selectTool.name), 'The hosted tool roster has no protected execution settings action.');
    assert.fail('Changing execution settings did not request approval: ' + error.message.split('\n')[0]);
  });
  assert.deepEqual(advertised.sort(), Object.values(META_TOOLS).sort());
  assert.equal((await read()).byok.model, currentModel);
  await screenshot(tab, 'execution-change-approval.png');
  await answerApproval(tab, 'Allow once');
  await tab.waitForURL('**/settings?tab=agents', visible);
  assert.equal((await read()).byok.model, proposedModel);
  proveTool(t, 'settings_set_value', 'lobby');
  assert.equal((await read()).byok.apiKey, '');
  await tab.getByRole('tab', { name: 'AI agent', selected: true }).waitFor(visible);
});

test('assistant chat behavior writes need no card and use the same saved settings as the dock', { timeout: 120_000 }, async t => {
  const fixture = await actionFixture(t, { scratchRoot, sandbox: true, selectFixtureModel: true });
  const namespace = 'core.chat';
  const read = () => fixture.call('chat.behavior.get', {});
  assert.deepEqual(await read(), { alwaysOn: true, historyCompaction: true, stopOnExit: false });
  const tab = await fixture.page();
  const dock = tab.getByRole('complementary', { name: 'Assistant' });
  await dock.getByRole('button', { name: 'Settings', exact: true }).click(visible);
  await tab.getByRole('menuitem', { name: /More settings/ }).click(visible);
  const dialog = tab.getByRole('dialog', { name: 'Chat settings' });
  await dialog.getByRole('tab', { name: 'Agent behavior' }).click(visible);
  assert.equal(await dialog.getByRole('switch', { name: 'Always on' }).isChecked(), true);
  assert.equal(await dialog.getByRole('switch', { name: 'Compact chat history' }).isChecked(), true);
  const stopOnExit = dialog.getByRole('switch', { name: 'Stop AI chat when you exit chat assistant' });
  assert.equal(await stopOnExit.isChecked(), false);
  const toolResponse = tool => tab.waitForResponse(response => response.url().endsWith('/api/tools/call') &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.tool === tool, visible);
  const saved = toolResponse('chat.behavior.set');
  await stopOnExit.check(visible);
  assert.equal((await saved).status(), 200);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click(visible);
  await dock.locator('textarea.jini-composer-input').fill('Fixture watchdog idle');
  const started = toolResponse('agent.reply.start');
  await dock.getByRole('button', { name: 'Send', exact: true }).click(visible);
  assert.equal((await started).status(), 202);
  await dock.getByRole('button', { name: 'Stop run', exact: true }).waitFor(visible);
  const stopping = toolResponse('agent.reply.stop');
  await dock.getByRole('button', { name: 'Close assistant', exact: true }).click(visible);
  const stopped = await stopping;
  assert.equal(stopped.status(), 200);
  assert.equal((await stopped.json()).status, 'canceled');
  await tab.close();
  const expected = { alwaysOn: false, historyCompaction: false, stopOnExit: true };
  const steps = Object.entries(expected).map(([key, value]) => ({
    toolId: 'settings_set_value', input: { namespace, key, scope: 'user', value },
  }));
  steps.push({ toolId: 'settings_get_effective', input: { namespace } });
  const { results, approvals } = await fixture.turn(steps, undefined, {
    message: 'Change my chat behavior and read it back.',
    onApproval: () => assert.fail('Chat behavior must not request approval'),
  });
  assert.equal(approvals, 0);
  const output = toolOutput(results.at(-1), 'settings_get_effective');
  assert.deepEqual(Object.fromEntries(output.data.map(({ key, value }) => [key, value])), expected);
  assert.deepEqual(await read(), expected);
  await fixture.restartShell();
  assert.deepEqual(await read(), expected);
});
