import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { engineToolCatalog } from '../server/project-tools.ts';
import { showPhonePreviewEvent } from '../src/shared/contracts.ts';
import { actionFixture } from './action-fixture.mjs';

test('an unmapped operation or unguided tool fails parity', async () => {
  const { parity, checkParity } = await import('../server/tool-parity.ts').catch(error => {
    if (error.code === 'ERR_MODULE_NOT_FOUND') assert.fail('The shell has no tool parity map or check');
    throw error;
  });
  const fixture = {
    parity: { 'apps.list': { tool: 'apps.list' }, 'apps.open': undefined },
    catalog: ['apps.list', 'workspace.read'],
    guideText: 'Use `apps.list`. Do not mistake `workspace.read_source` for the read tool.',
  };
  assert.deepEqual(checkParity(fixture), [
    { kind: 'unmapped-operation', operation: 'apps.open' },
    { kind: 'unguided-tool', tool: 'workspace.read' },
  ]);
  assert.deepEqual(checkParity({ ...fixture, catalog: [] }), [
    { kind: 'missing-tool', operation: 'apps.list', tool: 'apps.list' },
    { kind: 'unmapped-operation', operation: 'apps.open' },
  ]);
  const root = new URL('../server/guides/how-jenzi-works/skills/how-jenzi-works/', import.meta.url);
  const refs = new URL('references/', root);
  const guideText = (await Promise.all([readFile(new URL('SKILL.md', root), 'utf8'),
    ...(await readdir(refs)).map(file => readFile(new URL(file, refs), 'utf8'))])).join('\n');
  const catalog = [...engineToolCatalog(false), ...engineToolCatalog(true)].map(({ tool }) => tool);
  assert.deepEqual(checkParity({ parity, catalog, guideText }), []);
});

test('the rendered Start phone control has an owner-only parity exemption', { timeout: 120_000 }, async t => {
  const { parity } = await import('../server/tool-parity.ts');
  const { call, page } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Start control parity', platform: 'linked' });
  const tab = await page('/workspace?app=' + id);
  await tab.getByRole('button', { name: 'Open on a real phone', exact: true }).waitFor();
  await tab.evaluate(({ type, id }) => window.dispatchEvent(new CustomEvent(type, { detail: id })),
    { type: showPhonePreviewEvent, id });
  const start = tab.getByRole('button', { name: 'Start phone preview', exact: true });
  let receive;
  const invoked = new Promise(resolve => { receive = resolve; });
  await tab.route('**/api/tools/call', async route => {
    const operation = route.request().postDataJSON()?.tool;
    if (!operation?.startsWith('workspace.phone')) return route.continue();
    receive(operation);
    await route.abort(); // Capture the actual control operation without starting a LAN share.
  });
  await start.click();
  const operation = await invoked;
  assert.deepEqual(parity['workspace.phone_panel'], { tool: 'workspace.phone_qr' });
  assert.ok(![...engineToolCatalog(false), ...engineToolCatalog(true)].some(({ tool }) => tool === operation),
    `${operation} must not be a delegated tool`);
  assert.equal(parity[operation]?.exempt, 'owner-input', `${operation} is missing the owner-only parity exemption`);
});
