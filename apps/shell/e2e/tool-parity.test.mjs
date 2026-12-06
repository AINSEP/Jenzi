import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { engineToolCatalog } from '../server/project-tools.ts';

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
  const guideText = await readFile(new URL('../server/guides/how-jenzi-works/skills/how-jenzi-works/SKILL.md', import.meta.url), 'utf8');
  const catalog = [...engineToolCatalog(false), ...engineToolCatalog(true)].map(({ tool }) => tool);
  assert.deepEqual(checkParity({ parity, catalog, guideText }), []);
});
